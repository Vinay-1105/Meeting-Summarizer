from datetime import datetime, timezone
import json
import logging
import os
import re
import uuid
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, redirect, request, send_file
from flask_cors import CORS
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from groq import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AuthenticationError,
    BadRequestError,
    Groq,
    GroqError,
    RateLimitError,
)
from sqlalchemy import func
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import selectinload
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge
from werkzeug.utils import secure_filename

from ai_service import (
    ALLOWED_PRIORITIES,
    GROQ_TIMEOUT_SECONDS,
    MAX_QA_HISTORY_ANSWER_CHARS,
    MAX_QA_HISTORY_TOTAL_CHARS,
    MAX_QA_HISTORY_TURNS,
    MAX_QA_QUESTION_CHARS,
    SUMMARIZATION_MODEL,
    WHISPER_MODEL,
    answer_meeting_question,
    generate_followup_email,
    generate_meeting_intelligence,
    generate_structured_summary,
    normalize_summary_type,
)
from analytics_service import (
    ALLOWED_DEADLINE_FILTERS,
    ALLOWED_MEETING_ARCHIVED_FILTERS,
    ALLOWED_MEETING_BOOLEAN_FILTERS,
    ALLOWED_MEETING_DATE_RANGES,
    ALLOWED_MEETING_STATUS_FILTERS,
    ALLOWED_PRIORITY_FILTERS,
    ALLOWED_STATUS_FILTERS,
    DEFAULT_ACTION_ITEMS_PER_PAGE,
    DEFAULT_MEETINGS_PER_PAGE,
    MAX_PAGE_SIZE,
    _to_app_date,
    build_analytics_payload,
    classify_deadline,
    compute_task_metrics,
    count_active_pending_action_items,
    get_app_timezone,
    list_paginated_meetings,
    parse_pagination_params,
    query_global_action_items,
)
from export_service import (
    ExportDataError,
    build_export_filename,
    generate_action_items_csv,
    generate_meeting_docx,
    generate_meeting_pdf,
    resolve_meeting_summary_data,
)
from migrations import run_schema_migrations
from models import ActionItem, Meeting, MeetingSummary, TranscriptSegment, db
from storage_service import (
    DEFAULT_SIGNED_URL_TTL,
    DEFAULT_STORAGE_BUCKET,
    StorageError,
    build_audio_storage,
    resolve_local_upload_path,
)

# Load environment variables from .env file
load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
ALLOWED_EXTENSIONS = {'mp3', 'wav', 'm4a'}
AUDIO_MIMETYPES = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
}
ALLOWED_UPLOAD_MIMETYPES = {
    'mp3': {'audio/mpeg', 'audio/mp3', 'audio/x-mpeg', 'audio/x-mp3', 'audio/mpeg3', 'audio/x-mpeg3'},
    'wav': {'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'},
    'm4a': {'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'audio/mp4a-latm', 'video/mp4'},
}
GENERIC_UPLOAD_MIMETYPES = {'', 'application/octet-stream', 'binary/octet-stream'}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25MB limit aligned with Groq Whisper API
MAX_TRANSCRIPT_CHARS = 500_000
MAX_SEARCH_QUERY_CHARS = 200
MAX_MEETING_TITLE_CHARS = 150
ALLOWED_MEETING_ORGANIZATION_FIELDS = {'title', 'is_pinned', 'is_favorite', 'is_archived'}
ALLOWED_BULK_MEETING_ACTIONS = {'pin', 'unpin', 'favorite', 'unfavorite', 'archive', 'restore'}
DEFAULT_CORS_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000']
VALID_RANGE_HEADER_RE = re.compile(r'^bytes=(\d+-\d*|-\d+)(\s*,\s*(\d+-\d*|-\d+))*$')


def _parse_bool_env(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {'1', 'true', 'yes', 'on'}


def _parse_positive_int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        parsed = int(raw.strip())
    except ValueError as exc:
        raise RuntimeError(f'{name} must be a positive integer.') from exc
    if parsed <= 0:
        raise RuntimeError(f'{name} must be greater than zero.')
    return parsed


def _ensure_sqlite_parent_dir(db_uri: str) -> None:
    """Create parent directory for file-backed SQLite URIs if needed without touching existing DB files."""
    if not db_uri.startswith('sqlite:///'):
        return
    raw_path = db_uri[len('sqlite:///'):]
    if not raw_path or raw_path == ':memory:' or raw_path.startswith('file:'):
        return
    sqlite_path = Path(raw_path)
    # Only auto-create directories when an explicit nested or absolute directory was specified
    if sqlite_path.is_absolute() or len(sqlite_path.parts) > 1:
        sqlite_path.parent.mkdir(parents=True, exist_ok=True)


def normalize_database_url(raw_url: str | None) -> str:
    """
    Normalize PostgreSQL URIs to use the psycopg v3 SQLAlchemy dialect while
    leaving sqlite:/// URIs untouched.
    """
    cleaned = (raw_url or '').strip()
    if not cleaned:
        raise RuntimeError('DATABASE_URL configuration cannot be empty.')
    if cleaned.startswith('postgres://'):
        return f"postgresql+psycopg://{cleaned[len('postgres://'):]}"
    if cleaned.startswith('postgresql://'):
        return f"postgresql+psycopg://{cleaned[len('postgresql://'):]}"
    return cleaned


def build_sqlalchemy_engine_options(db_uri: str) -> dict:
    """
    Build conservative PostgreSQL connection pool and SSL engine options for
    Render + Supabase deployments. Returns {} for SQLite URIs.
    """
    if not (db_uri or '').startswith('postgresql'):
        return {}
    ssl_mode = (os.getenv('DB_SSLMODE') or 'require').strip() or 'require'
    return {
        'pool_pre_ping': True,
        'pool_recycle': 300,
        'pool_size': 5,
        'max_overflow': 5,
        'pool_timeout': 15,
        'connect_args': {
            'sslmode': ssl_mode,
            'connect_timeout': 10,
        },
    }


def _is_debug_mode() -> bool:
    """Keep Flask debug mode disabled by default unless FLASK_DEBUG is explicitly true."""
    return _parse_bool_env('FLASK_DEBUG', default=False)


def _configure_logging(flask_app: Flask) -> None:
    """Configure structured server logging driven by LOG_LEVEL without duplicating handlers."""
    raw_level = str(flask_app.config.get('LOG_LEVEL') or os.getenv('LOG_LEVEL', 'INFO')).strip().upper()
    resolved_level = getattr(logging, raw_level, None)
    if not isinstance(resolved_level, int):
        resolved_level = logging.INFO

    formatter = logging.Formatter(
        fmt='%(asctime)s | %(levelname)s | %(name)s | %(message)s',
        datefmt='%Y-%m-%dT%H:%M:%SZ',
    )

    root_logger = logging.getLogger()
    root_logger.setLevel(resolved_level)

    tagged = [h for h in root_logger.handlers if getattr(h, '_meeting_assistant_handler', False)]
    if not tagged:
        handler = logging.StreamHandler()
        handler._meeting_assistant_handler = True  # type: ignore[attr-defined]
        handler.setFormatter(formatter)
        root_logger.addHandler(handler)
    else:
        tagged[0].setFormatter(formatter)

    flask_app.logger.setLevel(resolved_level)


def _parse_cors_origins() -> list[str]:
    """Parse explicit allowed CORS origins from CORS_ORIGINS env var (rejecting wildcards)."""
    raw = os.getenv('CORS_ORIGINS', '')
    origins = [
        origin.strip().rstrip('/')
        for origin in raw.split(',')
        if origin.strip() and origin.strip() != '*'
    ]
    return origins or list(DEFAULT_CORS_ORIGINS)


def extract_allowed_extension(raw_filename: str | None) -> str | None:
    """Return validated lowercase audio extension without dot, or None if invalid."""
    if not raw_filename or not isinstance(raw_filename, str):
        return None
    basename = Path(raw_filename.replace('\\', '/')).name.strip()
    if '.' not in basename:
        return None
    ext = Path(basename).suffix.lower().lstrip('.')
    return ext if ext in ALLOWED_EXTENSIONS else None


def validate_audio_mimetype(ext: str, raw_mimetype: str | None) -> bool:
    """Validate uploaded MIME type, allowing generic octet-stream fallback to magic-byte inspection."""
    normalized = (raw_mimetype or '').split(';', 1)[0].strip().lower()
    if normalized in GENERIC_UPLOAD_MIMETYPES:
        return True
    return normalized in ALLOWED_UPLOAD_MIMETYPES.get(ext, set())


def validate_audio_signature(ext: str, header: bytes) -> bool:
    """Inspect magic bytes of the uploaded audio stream to verify it matches the declared format."""
    if not header:
        return False

    if ext == 'mp3':
        # ID3v2 container tag or MPEG ADTS/frame sync word
        if header.startswith(b'ID3'):
            return True
        return len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xE0) == 0xE0

    if ext == 'wav':
        return len(header) >= 12 and header[:4] == b'RIFF' and header[8:12] == b'WAVE'

    if ext == 'm4a':
        # ISO Base Media File Format container ('ftyp' box at offset 4)
        return len(header) >= 12 and header[4:8] == b'ftyp'

    return False


def sanitize_display_filename(raw_filename: str, ext: str) -> str:
    """
    Produce a safe display filename that preserves Unicode characters while stripping
    directory traversal tokens and control characters, retaining the validated extension.
    """
    basename = Path(raw_filename.replace('\\', '/')).name
    cleaned = re.sub(r'[\x00-\x1f\x7f]', '', basename).strip().lstrip('.')
    stem = Path(cleaned).stem.strip().rstrip('.')
    if not stem:
        stem = 'recording'

    max_stem_len = 255 - len(ext) - 1
    stem = stem[:max_stem_len].strip() or 'recording'
    return f'{stem}.{ext}'


def build_storage_filename(display_filename: str, ext: str) -> str:
    """Generate a unique, ASCII-safe server-side filename preserving the extension."""
    ascii_stem = secure_filename(Path(display_filename).stem) or 'audio'
    ascii_stem = ascii_stem[:180]
    return f'{uuid.uuid4().hex}_{ascii_stem}.{ext}'


def resolve_upload_path(stored_path: str | None, upload_folder: Path) -> Path:
    """Resolve and strictly contain a local upload path inside upload_folder."""
    return resolve_local_upload_path(stored_path, upload_folder)


def _parse_positive_int(value) -> int | None:
    """Validate that a JSON value is a positive integer (excluding booleans)."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        return None
    return value


def _parse_positive_route_id(raw_value: str, label: str = 'meeting_id') -> int | None:
    """Strictly validate a URL path parameter as a positive integer."""
    if not isinstance(raw_value, str) or not re.fullmatch(r'\d+', raw_value):
        return None
    parsed = int(raw_value)
    return parsed if parsed > 0 else None


def _parse_json_dict(allow_empty: bool = False) -> tuple[dict | None, str | None]:
    """
    Strictly parse JSON request payloads:
    - Distinguishes empty bodies from malformed JSON (returning a 400 error on syntax errors).
    - Requires top-level JSON objects (dict).
    """
    raw_bytes = request.get_data(cache=True)
    if not raw_bytes or not raw_bytes.strip():
        if allow_empty:
            return {}, None
        return None, 'JSON request body is required.'

    try:
        parsed = json.loads(raw_bytes.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, 'Malformed JSON request body.'

    if not isinstance(parsed, dict):
        return None, 'JSON request body must be a JSON object.'

    return parsed, None


def _validate_range_header(range_header: str, file_size: int) -> bool:
    """Validate HTTP Range header syntax and byte bounds against actual file_size."""
    cleaned = range_header.strip()
    if not VALID_RANGE_HEADER_RE.match(cleaned):
        return False
    if file_size <= 0:
        return False

    spec_list = cleaned[len('bytes='):].split(',')
    for part in spec_list:
        token = part.strip()
        start_str, end_str = token.split('-', 1)
        if not start_str and not end_str:
            return False
        if not start_str:
            # Suffix byte range: bytes=-N
            suffix_len = int(end_str)
            if suffix_len <= 0:
                return False
        else:
            start = int(start_str)
            if start >= file_size:
                return False
            if end_str:
                end = int(end_str)
                if end < start:
                    return False
    return True


def _validate_action_item_payload(data: dict, partial: bool = False) -> tuple[dict | None, str | None]:
    """Validate and normalize action-item fields for create (partial=False) or patch (partial=True)."""
    if not isinstance(data, dict):
        return None, 'Invalid JSON request body.'

    allowed_keys = {'description', 'assignee', 'priority', 'deadline', 'is_completed'}
    unknown_keys = set(data.keys()) - allowed_keys
    if unknown_keys:
        return None, f"Unsupported field(s): {', '.join(sorted(unknown_keys))}."

    provided_keys = set(data.keys()) & allowed_keys
    if partial and not provided_keys:
        return None, 'At least one updatable field (description, assignee, priority, deadline, is_completed) is required.'

    cleaned: dict = {}

    if not partial or 'description' in data:
        raw_desc = data.get('description')
        if not isinstance(raw_desc, str) or not raw_desc.strip():
            return None, 'Action item description must be a non-empty string.'
        desc = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', '', raw_desc).strip()
        if not desc:
            return None, 'Action item description must be a non-empty string.'
        if len(desc) > 600:
            return None, 'Action item description cannot exceed 600 characters.'
        cleaned['description'] = desc

    if 'assignee' in data or not partial:
        raw_assignee = data.get('assignee', 'TBD')
        if raw_assignee is None:
            raw_assignee = 'TBD'
        if not isinstance(raw_assignee, str):
            return None, 'Assignee must be a string.'
        assignee = re.sub(r'[\x00-\x1f\x7f]', ' ', raw_assignee).strip() or 'TBD'
        if len(assignee) > 120:
            return None, 'Assignee cannot exceed 120 characters.'
        cleaned['assignee'] = assignee

    if 'priority' in data or not partial:
        raw_priority = data.get('priority', 'medium')
        if not isinstance(raw_priority, str):
            return None, 'Priority must be low, medium, or high.'
        norm_priority = raw_priority.strip().lower()
        if norm_priority not in ALLOWED_PRIORITIES:
            return None, 'Priority must be one of: low, medium, high.'
        cleaned['priority'] = norm_priority

    if 'deadline' in data or not partial:
        raw_deadline = data.get('deadline', 'TBD')
        if raw_deadline is None:
            raw_deadline = 'TBD'
        if not isinstance(raw_deadline, str):
            return None, 'Deadline must be a string.'
        deadline = re.sub(r'[\x00-\x1f\x7f]', ' ', raw_deadline).strip() or 'TBD'
        if len(deadline) > 120:
            return None, 'Deadline cannot exceed 120 characters.'
        cleaned['deadline'] = deadline

    if 'is_completed' in data or not partial:
        raw_completed = data.get('is_completed', False)
        if not isinstance(raw_completed, bool):
            return None, 'is_completed must be a boolean.'
        cleaned['is_completed'] = raw_completed

    return cleaned, None


def _get_configured_groq_key() -> str | None:
    """Return configured Groq API key if non-empty and not a template placeholder."""
    key = os.getenv('GROQ_API_KEY', '').strip()
    if not key or key == 'your_groq_api_key_here':
        return None
    return key


def _commit_or_rollback() -> bool:
    """Commit the current SQLAlchemy session, rolling back cleanly on failure."""
    try:
        db.session.commit()
        return True
    except SQLAlchemyError:
        db.session.rollback()
        return False


def _clear_meeting_intelligence_cache(meeting: Meeting) -> None:
    """Clear persisted intelligence cache when underlying meeting summaries or task descriptions change."""
    meeting.intelligence_json = None
    meeting.intelligence_updated_at = None


def _validate_qa_history(raw_history) -> tuple[list[dict] | None, str | None]:
    """Validate optional Q&A conversation history structure, turn cap, and character budgets."""
    if raw_history is None:
        return [], None

    if not isinstance(raw_history, list):
        return None, 'history must be an array of Q&A turns.'

    if len(raw_history) > MAX_QA_HISTORY_TURNS:
        return None, f'history cannot exceed {MAX_QA_HISTORY_TURNS} turns.'

    normalized_history: list[dict] = []
    total_chars = 0

    for idx, turn in enumerate(raw_history):
        if not isinstance(turn, dict):
            return None, f'history[{idx}] must be a JSON object.'

        if 'question' not in turn or 'answer' not in turn:
            return None, f'history[{idx}] must contain both question and answer strings.'

        q_val = turn.get('question')
        a_val = turn.get('answer')
        if not isinstance(q_val, str) or not isinstance(a_val, str):
            return None, f'history[{idx}] question and answer must be strings.'

        q_clean = q_val.strip()
        a_clean = a_val.strip()
        if not q_clean or not a_clean:
            return None, f'history[{idx}] question and answer must be non-empty strings.'

        if len(q_clean) > MAX_QA_QUESTION_CHARS:
            return None, f'history[{idx}].question cannot exceed {MAX_QA_QUESTION_CHARS} characters.'

        if len(a_clean) > MAX_QA_HISTORY_ANSWER_CHARS:
            return None, f'history[{idx}].answer cannot exceed {MAX_QA_HISTORY_ANSWER_CHARS} characters.'

        total_chars += len(q_clean) + len(a_clean)
        if total_chars > MAX_QA_HISTORY_TOTAL_CHARS:
            return None, f'history total length cannot exceed {MAX_QA_HISTORY_TOTAL_CHARS} characters.'

        normalized_history.append({'question': q_clean, 'answer': a_clean})

    return normalized_history, None


def _enrich_action_item_dict(item: ActionItem, meeting_created_at=None) -> dict:
    payload = item.to_dict()
    anchor_date = _to_app_date(meeting_created_at or item.created_at)
    d_status = classify_deadline(
        item.deadline,
        is_completed=bool(item.is_completed),
        anchor_date=anchor_date,
    )
    payload['deadline_status'] = d_status
    payload['is_overdue'] = d_status == 'overdue'
    return payload


def _serialize_meeting_details(meeting: Meeting) -> dict:
    payload = meeting.to_dict(include_details=True)
    payload['has_transcript'] = bool(meeting.transcript and meeting.transcript.strip())
    payload['has_summary'] = bool(meeting.summary and meeting.summary.strip())
    payload['action_items'] = [
        _enrich_action_item_dict(item, meeting.created_at)
        for item in (meeting.action_items or [])
    ]
    payload['task_insights'] = compute_task_metrics(
        meeting.action_items,
        meeting_created_at=meeting.created_at,
    )
    return payload


def _map_groq_error(
    exc: Exception,
    operation: str,
    logger: logging.Logger,
    meeting_id: int | None = None,
) -> tuple[str, int]:
    """Log Groq failures server-side with safe context without leaking secrets or transcripts."""
    ctx = f'meeting_id={meeting_id}' if meeting_id is not None else 'meeting_id=none'
    if isinstance(exc, AuthenticationError):
        logger.warning('Groq authentication failed during %s (%s)', operation, ctx)
        return 'AI service authentication failed. Please verify GROQ_API_KEY configuration.', 500
    if isinstance(exc, RateLimitError):
        logger.warning('Groq rate limit hit during %s (%s)', operation, ctx)
        return 'AI service rate limit exceeded. Please wait a moment and retry.', 429
    if isinstance(exc, APITimeoutError):
        logger.warning('Groq request timed out during %s (%s)', operation, ctx)
        return 'AI service request timed out. Please retry shortly.', 504
    if isinstance(exc, APIConnectionError):
        logger.warning('Groq connection failed during %s (%s)', operation, ctx)
        return 'Unable to reach the AI service. Please check connectivity and retry.', 502
    if isinstance(exc, BadRequestError):
        logger.warning('Groq rejected request during %s (%s): %s', operation, ctx, type(exc).__name__)
        return 'Audio or transcript input could not be processed by the AI service.', 400
    if isinstance(exc, (APIStatusError, GroqError)):
        logger.error(
            'Groq API error during %s (%s): status=%s',
            operation,
            ctx,
            getattr(exc, 'status_code', 'unknown'),
        )
        return 'AI service returned an unexpected error. Please retry.', 502

    logger.error('Unexpected %s during %s (%s)', type(exc).__name__, operation, ctx)
    return f'An unexpected error occurred during {operation}. Please retry.', 500


def create_app(test_config: dict | None = None) -> Flask:
    """Application factory for the Meeting Summarizer backend."""
    flask_app = Flask(__name__)

    upload_folder = Path(os.getenv('UPLOAD_FOLDER', str(BASE_DIR / 'uploads')))
    max_upload_bytes = _parse_positive_int_env('MAX_UPLOAD_BYTES', MAX_UPLOAD_BYTES)
    raw_db_uri = (
        test_config.get('SQLALCHEMY_DATABASE_URI')
        if test_config and 'SQLALCHEMY_DATABASE_URI' in test_config
        else os.getenv('DATABASE_URL', f"sqlite:///{BASE_DIR / 'meetings.db'}")
    )
    db_uri = normalize_database_url(raw_db_uri)
    engine_options = build_sqlalchemy_engine_options(db_uri)

    flask_app.config['DEBUG'] = False
    flask_app.config['UPLOAD_FOLDER'] = str(upload_folder)
    flask_app.config['MAX_CONTENT_LENGTH'] = max_upload_bytes
    flask_app.config['SQLALCHEMY_DATABASE_URI'] = db_uri
    flask_app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
    if engine_options:
        flask_app.config['SQLALCHEMY_ENGINE_OPTIONS'] = engine_options
    flask_app.config['LOG_LEVEL'] = os.getenv('LOG_LEVEL', 'INFO')

    # Storage defaults (local by default; supabase for production Render deployments)
    flask_app.config['STORAGE_BACKEND'] = os.getenv('STORAGE_BACKEND', 'local')
    flask_app.config['SUPABASE_URL'] = os.getenv('SUPABASE_URL', '')
    flask_app.config['SUPABASE_SERVICE_ROLE_KEY'] = os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')
    flask_app.config['SUPABASE_STORAGE_BUCKET'] = os.getenv('SUPABASE_STORAGE_BUCKET', DEFAULT_STORAGE_BUCKET)
    flask_app.config['SUPABASE_SIGNED_URL_TTL'] = os.getenv('SUPABASE_SIGNED_URL_TTL', str(DEFAULT_SIGNED_URL_TTL))

    # Rate limit defaults (overridable via env or test_config)
    flask_app.config['RATELIMIT_STORAGE_URI'] = os.getenv('RATELIMIT_STORAGE_URI', 'memory://')
    flask_app.config['RATELIMIT_DEFAULT'] = os.getenv('RATE_LIMIT_DEFAULT', '120 per minute')
    flask_app.config['RATE_LIMIT_UPLOAD'] = os.getenv('RATE_LIMIT_UPLOAD', '15 per minute')
    flask_app.config['RATE_LIMIT_TRANSCRIBE'] = os.getenv('RATE_LIMIT_TRANSCRIBE', '10 per minute')
    flask_app.config['RATE_LIMIT_SUMMARIZE'] = os.getenv('RATE_LIMIT_SUMMARIZE', '15 per minute')
    flask_app.config['RATE_LIMIT_FOLLOWUP_EMAIL'] = os.getenv('RATE_LIMIT_FOLLOWUP_EMAIL', '15 per minute')
    flask_app.config['RATE_LIMIT_ASK'] = os.getenv('RATE_LIMIT_ASK', '20 per minute')
    flask_app.config['RATE_LIMIT_INTELLIGENCE'] = os.getenv('RATE_LIMIT_INTELLIGENCE', '15 per minute')

    if test_config:
        test_overrides = dict(test_config)
        if 'SQLALCHEMY_DATABASE_URI' in test_overrides:
            test_overrides['SQLALCHEMY_DATABASE_URI'] = db_uri
        flask_app.config.update(test_overrides)

    if 'RATELIMIT_ENABLED' not in (test_config or {}):
        if flask_app.config.get('TESTING'):
            flask_app.config['RATELIMIT_ENABLED'] = False
        else:
            flask_app.config['RATELIMIT_ENABLED'] = _parse_bool_env('RATELIMIT_ENABLED', default=True)

    _configure_logging(flask_app)

    # Validate application timezone cleanly at startup
    try:
        get_app_timezone(flask_app.config.get('APP_TIMEZONE'))
    except ValueError as exc:
        flask_app.logger.error('Invalid APP_TIMEZONE configuration: %s', exc)
        raise RuntimeError(str(exc)) from exc

    if _parse_bool_env('REQUIRE_GROQ_KEY', default=False) and not _get_configured_groq_key():
        flask_app.logger.error('Missing GROQ_API_KEY while REQUIRE_GROQ_KEY=true')
        raise RuntimeError('GROQ_API_KEY must be configured when REQUIRE_GROQ_KEY=true.')

    if not flask_app.config.get('TESTING') and not _get_configured_groq_key():
        flask_app.logger.warning('GROQ_API_KEY is not configured; transcription and AI summary endpoints will return HTTP 500 until set.')

    _ensure_sqlite_parent_dir(flask_app.config['SQLALCHEMY_DATABASE_URI'])
    audio_storage = build_audio_storage(flask_app.config)
    flask_app.config['_AUDIO_STORAGE'] = audio_storage

    cors_origins = flask_app.config.get('CORS_ORIGINS') or _parse_cors_origins()
    CORS(
        flask_app,
        resources={r'/api/*': {'origins': cors_origins}},
        methods=['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        allow_headers=['Content-Type'],
        expose_headers=['Content-Disposition'],
    )

    app_limiter = Limiter(
        key_func=get_remote_address,
        app=flask_app,
        storage_uri=flask_app.config['RATELIMIT_STORAGE_URI'],
        default_limits=[flask_app.config['RATELIMIT_DEFAULT']],
        enabled=bool(flask_app.config.get('RATELIMIT_ENABLED', True)),
        strategy='fixed-window',
        headers_enabled=True,
    )
    flask_app.config['_LIMITER_REF'] = app_limiter
    db.init_app(flask_app)
    with flask_app.app_context():
        run_schema_migrations()

    _register_error_handlers(flask_app)
    _register_routes(flask_app, app_limiter)

    flask_app.logger.info(
        'Backend initialized (debug=%s, rate_limit=%s, tz=%s, db=%s, storage=%s)',
        bool(flask_app.config.get('DEBUG')),
        bool(flask_app.config.get('RATELIMIT_ENABLED')),
        flask_app.config.get('APP_TIMEZONE') or os.getenv('APP_TIMEZONE', 'Asia/Kolkata'),
        'postgresql' if db_uri.startswith('postgresql') else 'sqlite',
        audio_storage.mode,
    )
    return flask_app


def _register_error_handlers(flask_app: Flask) -> None:
    """Register consistent JSON error handlers without exposing internals."""

    @flask_app.errorhandler(400)
    def handle_bad_request(err):
        msg = getattr(err, 'description', None) or 'Bad request.'
        return jsonify({'error': msg}), 400

    @flask_app.errorhandler(401)
    def handle_unauthorized(_err):
        return jsonify({'error': 'Unauthorized request.'}), 401

    @flask_app.errorhandler(404)
    def handle_not_found(_err):
        return jsonify({'error': 'Requested resource was not found.'}), 404

    @flask_app.errorhandler(405)
    def handle_method_not_allowed(_err):
        return jsonify({'error': 'HTTP method not allowed for this endpoint.'}), 405

    @flask_app.errorhandler(RequestEntityTooLarge)
    @flask_app.errorhandler(413)
    def handle_payload_too_large(_err):
        return jsonify({'error': 'File is too large. Maximum supported upload size is 25MB.'}), 413

    @flask_app.errorhandler(415)
    def handle_unsupported_media_type(err):
        msg = getattr(err, 'description', None) or 'Unsupported media type.'
        return jsonify({'error': msg}), 415

    @flask_app.errorhandler(416)
    def handle_range_not_satisfiable(_err):
        return jsonify({'error': 'Requested byte range is invalid or unsatisfiable.'}), 416

    @flask_app.errorhandler(422)
    def handle_unprocessable_entity(err):
        msg = getattr(err, 'description', None) or 'Validation error.'
        return jsonify({'error': msg}), 422

    @flask_app.errorhandler(429)
    def handle_rate_limit_exceeded(_err):
        flask_app.logger.warning('Rate limit exceeded on endpoint=%s', request.path)
        return jsonify({'error': 'Too many requests. Please wait before retrying.'}), 429

    @flask_app.errorhandler(502)
    def handle_bad_gateway(_err):
        return jsonify({'error': 'Upstream AI service returned an invalid response.'}), 502

    @flask_app.errorhandler(503)
    def handle_service_unavailable(_err):
        return jsonify({'error': 'Service temporarily unavailable. Please try again shortly.'}), 503

    @flask_app.errorhandler(HTTPException)
    def handle_http_exception(err):
        return jsonify({'error': err.description or 'Request failed.'}), err.code or 500

    @flask_app.errorhandler(Exception)
    def handle_unexpected_exception(err):
        flask_app.logger.error('Unhandled %s on endpoint=%s', type(err).__name__, request.path)
        return jsonify({'error': 'An internal server error occurred.'}), 500


def _register_routes(flask_app: Flask, app_limiter: Limiter) -> None:
    """Register REST API endpoints on the Flask application."""

    def _get_audio_storage():
        return flask_app.config['_AUDIO_STORAGE']

    @flask_app.route('/api/health', methods=['GET'])
    def health_check():
        """Health check endpoint reporting non-sensitive runtime status."""
        max_bytes = int(flask_app.config.get('MAX_CONTENT_LENGTH') or MAX_UPLOAD_BYTES)
        db_uri_val = str(flask_app.config.get('SQLALCHEMY_DATABASE_URI') or '')
        return jsonify({
            'status': 'healthy',
            'service': 'Meeting Summarizer Backend',
            'transcription_engine': 'Groq Whisper API',
            'whisper_model': WHISPER_MODEL,
            'groq_model': SUMMARIZATION_MODEL,
            'groq_configured': bool(_get_configured_groq_key()),
            'database_backend': 'postgresql' if db_uri_val.startswith('postgresql') else 'sqlite',
            'storage_backend': _get_audio_storage().mode,
            'timezone': os.getenv('APP_TIMEZONE', 'Asia/Kolkata'),
            'max_upload_mb': max_bytes // (1024 * 1024),
        }), 200

    @flask_app.route('/api/upload', methods=['POST'])
    @app_limiter.limit(lambda: flask_app.config['RATE_LIMIT_UPLOAD'])
    def upload_audio():
        """
        Validate an uploaded audio file (<=25MB, mp3/wav/m4a extension, MIME type,
        and magic-byte signature), store it under a safe server filename, and persist Meeting.
        """
        if 'file' not in request.files:
            flask_app.logger.warning('Upload rejected: missing file part')
            return jsonify({'error': 'No file part in the request.'}), 400

        file = request.files['file']
        if not file or not file.filename or not file.filename.strip():
            flask_app.logger.warning('Upload rejected: empty filename')
            return jsonify({'error': 'No selected file.'}), 400

        ext = extract_allowed_extension(file.filename)
        if not ext:
            flask_app.logger.warning('Upload rejected: unsupported extension')
            return jsonify({
                'error': f'Unsupported file format. Allowed formats: {", ".join(sorted(ALLOWED_EXTENSIONS))}'
            }), 415

        if not validate_audio_mimetype(ext, getattr(file, 'mimetype', None)):
            flask_app.logger.warning('Upload rejected: invalid MIME type for ext=%s', ext)
            return jsonify({
                'error': f'Invalid MIME type for .{ext} audio upload.'
            }), 415

        try:
            file.stream.seek(0, os.SEEK_END)
            file_size = file.stream.tell()
            file.stream.seek(0)
        except OSError:
            flask_app.logger.warning('Upload rejected: unreadable stream')
            return jsonify({'error': 'Unable to read uploaded file stream.'}), 400

        if file_size <= 0:
            flask_app.logger.warning('Upload rejected: empty audio payload')
            return jsonify({'error': 'Uploaded audio file is empty.'}), 400

        if file_size > MAX_UPLOAD_BYTES:
            flask_app.logger.warning('Upload rejected: oversized payload (%s bytes)', file_size)
            return jsonify({
                'error': 'File is too large. Maximum supported upload size is 25MB.'
            }), 413

        try:
            header = file.stream.read(64)
            file.stream.seek(0)
        except OSError:
            return jsonify({'error': 'Unable to inspect uploaded file stream.'}), 400

        if not validate_audio_signature(ext, header):
            flask_app.logger.warning('Upload rejected: signature mismatch for ext=%s', ext)
            return jsonify({
                'error': f'File content does not match a valid .{ext} audio signature.'
            }), 415

        try:
            audio_bytes = file.stream.read()
        except OSError:
            return jsonify({'error': 'Unable to read uploaded file stream.'}), 400

        display_filename = sanitize_display_filename(file.filename, ext)
        storage_filename = build_storage_filename(display_filename, ext)
        object_key = f'meetings/{storage_filename}'
        upload_mimetype = AUDIO_MIMETYPES.get(f'.{ext}', 'application/octet-stream')
        audio_storage = _get_audio_storage()

        try:
            stored_ref = audio_storage.upload_bytes(object_key, audio_bytes, content_type=upload_mimetype)
        except StorageError as exc:
            return jsonify({'error': str(exc)}), exc.status_code

        meeting = Meeting(
            filename=display_filename,
            file_path=stored_ref,
            status='uploaded',
        )

        try:
            db.session.add(meeting)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            audio_storage.delete(stored_ref)
            flask_app.logger.error('Database error while creating meeting record')
            return jsonify({'error': 'Failed to save meeting record.'}), 500

        flask_app.logger.info('Uploaded audio successfully for meeting_id=%s (%s bytes)', meeting.id, file_size)
        return jsonify({
            'message': 'File successfully uploaded',
            'meeting_id': meeting.id,
            'filename': display_filename,
            'saved_filename': storage_filename,
            'meeting': meeting.to_dict(),
        }), 201

    @flask_app.route('/api/transcribe', methods=['POST'])
    @app_limiter.limit(lambda: flask_app.config['RATE_LIMIT_TRANSCRIBE'])
    def transcribe_audio():
        """
        Transcribe an uploaded meeting recording referenced strictly by meeting_id.
        Validates that the stored path remains strictly within UPLOAD_FOLDER.
        """
        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        meeting_id = _parse_positive_int(data.get('meeting_id'))
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        audio_storage = _get_audio_storage()
        try:
            audio_filename, audio_bytes = audio_storage.read_bytes(meeting.file_path)
        except StorageError as exc:
            if exc.status_code == 400:
                flask_app.logger.warning('Rejected unsafe file path on /api/transcribe meeting_id=%s', meeting_id)
            return jsonify({'error': str(exc)}), exc.status_code

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            flask_app.logger.error('Missing GROQ_API_KEY configuration on /api/transcribe meeting_id=%s', meeting_id)
            meeting.status = 'failed'
            _commit_or_rollback()
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        max_upload_bytes = int(flask_app.config.get('MAX_CONTENT_LENGTH') or MAX_UPLOAD_BYTES)
        file_size = len(audio_bytes)
        if file_size <= 0:
            meeting.status = 'failed'
            _commit_or_rollback()
            return jsonify({'error': 'Audio file is empty and cannot be transcribed.'}), 400

        if file_size > max_upload_bytes:
            meeting.status = 'failed'
            _commit_or_rollback()
            return jsonify({
                'error': (
                    f'Audio file size ({file_size / (1024 * 1024):.1f} MB) exceeds the '
                    '25MB transcription limit.'
                )
            }), 413

        try:
            meeting.status = 'transcribing'
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error setting transcribing state meeting_id=%s', meeting_id)
            return jsonify({'error': 'Database error updating meeting status.'}), 500

        try:
            client = Groq(
                api_key=groq_api_key,
                timeout=GROQ_TIMEOUT_SECONDS,
                max_retries=1,
            )

            transcription = client.audio.transcriptions.create(
                file=(audio_filename, audio_bytes),
                model=WHISPER_MODEL,
                response_format='verbose_json',
            )

            if hasattr(transcription, 'text'):
                full_transcript = (transcription.text or '').strip()
            elif isinstance(transcription, dict):
                full_transcript = (transcription.get('text') or '').strip()
            else:
                full_transcript = str(transcription).strip()

            segment_list = []
            raw_segments = getattr(transcription, 'segments', None) or (
                transcription.get('segments') if isinstance(transcription, dict) else []
            )
            if raw_segments:
                for seg in raw_segments:
                    if isinstance(seg, dict):
                        segment_list.append({
                            'start': seg.get('start', 0),
                            'end': seg.get('end', 0),
                            'text': (seg.get('text') or '').strip(),
                        })
                    else:
                        segment_list.append({
                            'start': getattr(seg, 'start', 0),
                            'end': getattr(seg, 'end', 0),
                            'text': (getattr(seg, 'text', '') or '').strip(),
                        })

            language = getattr(transcription, 'language', None) or (
                transcription.get('language') if isinstance(transcription, dict) else None
            ) or 'en'
            duration = getattr(transcription, 'duration', None) or (
                transcription.get('duration') if isinstance(transcription, dict) else None
            )

            meeting.transcript = full_transcript
            meeting.language = language
            meeting.duration = float(duration) if duration is not None else None
            meeting.status = 'transcribed'
            meeting.intelligence_json = None
            meeting.intelligence_updated_at = None

            db.session.execute(
                db.delete(TranscriptSegment).where(TranscriptSegment.meeting_id == meeting.id)
            )
            for idx, seg in enumerate(segment_list):
                seg_text = (seg.get('text') or '').strip()
                if not seg_text:
                    continue
                db.session.add(
                    TranscriptSegment(
                        meeting_id=meeting.id,
                        segment_order=idx,
                        start_time=float(seg.get('start') or 0.0),
                        end_time=float(seg.get('end') or 0.0),
                        text=seg_text,
                    )
                )

            db.session.commit()
            db.session.refresh(meeting)
            flask_app.logger.info('Transcription completed for meeting_id=%s segments=%s', meeting.id, len(meeting.segments))

            return jsonify({
                'message': 'Transcription completed successfully',
                'meeting_id': meeting.id,
                'filename': meeting.filename,
                'transcript': full_transcript,
                'language': language,
                'language_probability': 1.0,
                'duration': duration,
                'segments': [seg.to_dict() for seg in meeting.segments],
                'meeting': _serialize_meeting_details(meeting),
            }), 200

        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error saving transcript for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to save transcription result to database.'}), 500
        except Exception as exc:
            db.session.rollback()
            meeting.status = 'failed'
            _commit_or_rollback()
            user_msg, status_code = _map_groq_error(exc, 'transcription', flask_app.logger, meeting_id=meeting_id)
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/summarize', methods=['POST'])
    @app_limiter.limit(lambda: flask_app.config['RATE_LIMIT_SUMMARIZE'])
    def summarize_transcript():
        """
        Generate a structured JSON-validated summary for a transcript in the requested
        style (executive, technical, business, academic) using Groq LLM.
        """
        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        raw_summary_type = data.get('summary_type')
        if raw_summary_type is not None and not isinstance(raw_summary_type, str):
            return jsonify({'error': 'summary_type must be a string.'}), 400

        try:
            summary_type = normalize_summary_type(raw_summary_type)
        except ValueError as exc:
            return jsonify({'error': str(exc)}), 400

        replace_action_items = data.get('replace_action_items')
        if replace_action_items is not None and not isinstance(replace_action_items, bool):
            return jsonify({'error': 'replace_action_items must be a boolean.'}), 400

        transcript_text = data.get('transcript')
        if transcript_text is not None and not isinstance(transcript_text, str):
            return jsonify({'error': 'transcript must be a string.'}), 400
        if isinstance(transcript_text, str) and len(transcript_text) > MAX_TRANSCRIPT_CHARS:
            return jsonify({'error': f'Transcript cannot exceed {MAX_TRANSCRIPT_CHARS} characters.'}), 400

        raw_meeting_id = data.get('meeting_id')
        meeting = None
        segments_for_prompt = None

        if raw_meeting_id is not None:
            meeting_id = _parse_positive_int(raw_meeting_id)
            if meeting_id is None:
                return jsonify({'error': 'meeting_id must be a positive integer.'}), 400
            meeting = db.session.get(Meeting, meeting_id)
            if not meeting:
                return jsonify({'error': 'Meeting not found.'}), 404
            if not transcript_text:
                transcript_text = meeting.transcript
            if meeting.segments:
                segments_for_prompt = [seg.to_dict() for seg in meeting.segments]

        if not isinstance(transcript_text, str) or not transcript_text.strip():
            return jsonify({'error': 'Transcript text is required for summarization.'}), 400

        if len(transcript_text) > MAX_TRANSCRIPT_CHARS:
            return jsonify({'error': f'Transcript cannot exceed {MAX_TRANSCRIPT_CHARS} characters.'}), 400

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            flask_app.logger.error('Missing GROQ_API_KEY configuration on /api/summarize')
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        try:
            if meeting:
                meeting.status = 'summarizing'
                db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error setting summarizing status for meeting_id=%s', meeting.id)
            return jsonify({'error': 'Database error updating meeting status.'}), 500

        try:
            payload, markdown_summary = generate_structured_summary(
                api_key=groq_api_key,
                transcript_text=transcript_text,
                summary_type=summary_type,
                segments=segments_for_prompt,
            )

            structured_json_str = payload.model_dump_json()

            if meeting:
                meeting.summary = markdown_summary
                meeting.summary_type = summary_type
                meeting.status = 'completed'

                existing_summary = db.session.execute(
                    db.select(MeetingSummary).where(
                        MeetingSummary.meeting_id == meeting.id,
                        MeetingSummary.summary_type == summary_type,
                    )
                ).scalar_one_or_none()

                if existing_summary:
                    existing_summary.content_markdown = markdown_summary
                    existing_summary.structured_json = structured_json_str
                    existing_summary.model_name = SUMMARIZATION_MODEL
                else:
                    db.session.add(
                        MeetingSummary(
                            meeting_id=meeting.id,
                            summary_type=summary_type,
                            content_markdown=markdown_summary,
                            structured_json=structured_json_str,
                            model_name=SUMMARIZATION_MODEL,
                        )
                    )

                existing_items_count = db.session.execute(
                    db.select(func.count(ActionItem.id)).where(ActionItem.meeting_id == meeting.id)
                ).scalar_one()

                should_replace_items = existing_items_count == 0 or replace_action_items is True
                if should_replace_items:
                    db.session.execute(
                        db.delete(ActionItem).where(ActionItem.meeting_id == meeting.id)
                    )
                    for idx, extracted in enumerate(payload.action_items):
                        db.session.add(
                            ActionItem(
                                meeting_id=meeting.id,
                                item_order=idx,
                                description=extracted.description,
                                assignee=extracted.assignee,
                                priority=extracted.priority,
                                deadline=extracted.deadline,
                                is_completed=False,
                            )
                        )

                _clear_meeting_intelligence_cache(meeting)
                db.session.commit()
                db.session.refresh(meeting)
                flask_app.logger.info('Summary generated for meeting_id=%s style=%s', meeting.id, summary_type)

            response_payload = {
                'message': 'Summary generated successfully',
                'meeting_id': meeting.id if meeting else None,
                'summary': markdown_summary,
                'summary_type': summary_type,
                'structured_data': payload.model_dump(),
                'model': SUMMARIZATION_MODEL,
                'action_items': (
                    [_enrich_action_item_dict(item, meeting.created_at) for item in meeting.action_items]
                    if meeting
                    else [
                        {
                            'id': idx,
                            'item_order': idx,
                            'description': item.description,
                            'assignee': item.assignee,
                            'priority': item.priority,
                            'deadline': item.deadline,
                            'is_completed': False,
                            'deadline_status': classify_deadline(item.deadline, is_completed=False),
                            'is_overdue': classify_deadline(item.deadline, is_completed=False) == 'overdue',
                        }
                        for idx, item in enumerate(payload.action_items)
                    ]
                ),
            }
            if meeting:
                meeting_dict = _serialize_meeting_details(meeting)
                response_payload['meeting'] = meeting_dict
                response_payload['task_insights'] = meeting_dict['task_insights']

            return jsonify(response_payload), 200

        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error saving summary (meeting_id=%s)', meeting.id if meeting else None)
            return jsonify({'error': 'Failed to save summary to database.'}), 500
        except Exception as exc:
            db.session.rollback()
            if meeting:
                meeting.status = 'completed' if meeting.summary else ('transcribed' if meeting.transcript else 'failed')
                _commit_or_rollback()
            user_msg, status_code = _map_groq_error(
                exc,
                'summarization',
                flask_app.logger,
                meeting_id=meeting.id if meeting else None,
            )
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/meetings', methods=['GET'])
    def list_meetings():
        """Retrieve paginated lightweight meeting history metadata with search, filters, and organization."""
        search_query = (request.args.get('q') or '').strip()
        status = (request.args.get('status') or 'all').strip().lower()
        archived = (request.args.get('archived') or 'active').strip().lower()
        favorite = (request.args.get('favorite') or 'all').strip().lower()
        pinned = (request.args.get('pinned') or 'all').strip().lower()
        date_range = (request.args.get('date_range') or 'all').strip().lower()
        date_from = (request.args.get('date_from') or '').strip()
        date_to = (request.args.get('date_to') or '').strip()

        if len(search_query) > MAX_SEARCH_QUERY_CHARS:
            return jsonify({'error': f'Search query cannot exceed {MAX_SEARCH_QUERY_CHARS} characters.'}), 400
        if status not in ALLOWED_MEETING_STATUS_FILTERS:
            return jsonify({
                'error': (
                    f"Invalid status filter '{status}'. Allowed: all, uploaded, "
                    "transcribing, transcribed, summarizing, completed, failed."
                )
            }), 400
        if archived not in ALLOWED_MEETING_ARCHIVED_FILTERS:
            return jsonify({'error': f"Invalid archived filter '{archived}'. Allowed: active, archived, all."}), 400
        if favorite not in ALLOWED_MEETING_BOOLEAN_FILTERS:
            return jsonify({'error': f"Invalid favorite filter '{favorite}'. Allowed: all, true, false."}), 400
        if pinned not in ALLOWED_MEETING_BOOLEAN_FILTERS:
            return jsonify({'error': f"Invalid pinned filter '{pinned}'. Allowed: all, true, false."}), 400
        if date_range not in ALLOWED_MEETING_DATE_RANGES:
            return jsonify({
                'error': (
                    f"Invalid date_range filter '{date_range}'. Allowed: all, today, yesterday, "
                    "last_7_days, this_week, last_30_days, this_month, last_month, custom."
                )
            }), 400

        try:
            page, per_page = parse_pagination_params(
                request.args,
                default_per_page=DEFAULT_MEETINGS_PER_PAGE,
                max_per_page=MAX_PAGE_SIZE,
            )
            payload = list_paginated_meetings(
                page=page,
                per_page=per_page,
                search_query=search_query,
                status=status,
                archived=archived,
                favorite=favorite,
                pinned=pinned,
                date_range=date_range,
                date_from=date_from or None,
                date_to=date_to or None,
            )
            return jsonify(payload), 200
        except ValueError as exc:
            return jsonify({'error': str(exc)}), 400
        except SQLAlchemyError:
            flask_app.logger.error('Database error listing paginated meetings')
            return jsonify({'error': 'Failed to load meeting history.'}), 500

    def _validate_meeting_title_value(raw_title) -> tuple[str | None, str | None]:
        """Validate and normalize a custom meeting title."""
        if not isinstance(raw_title, str):
            return None, 'Meeting title must be a string.'
        collapsed = re.sub(r'[\r\n\t]+', ' ', raw_title).strip()
        if not collapsed:
            return None, 'Meeting title cannot be blank.'
        if len(collapsed) > MAX_MEETING_TITLE_CHARS:
            return None, f'Meeting title cannot exceed {MAX_MEETING_TITLE_CHARS} characters.'
        return collapsed, None

    def _serialize_meeting_org_summary(meeting: Meeting) -> dict:
        payload = meeting.to_dict(include_details=False)
        payload['has_transcript'] = bool(meeting.transcript and meeting.transcript.strip())
        payload['has_summary'] = bool(meeting.summary and meeting.summary.strip())
        payload['task_insights'] = compute_task_metrics(
            meeting.action_items,
            meeting_created_at=meeting.created_at,
        )
        return payload

    def _update_meeting_organization(raw_meeting_id: str, *, rename_only: bool = False):
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        allowed_fields = {'title'} if rename_only else ALLOWED_MEETING_ORGANIZATION_FIELDS
        unknown_fields = set(data.keys()) - allowed_fields
        if unknown_fields:
            return jsonify({
                'error': f"Unsupported field(s): {', '.join(sorted(unknown_fields))}."
            }), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(selectinload(Meeting.action_items))
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        if 'title' in data:
            normalized_title, title_err = _validate_meeting_title_value(data['title'])
            if title_err:
                return jsonify({'error': title_err}), 400
            meeting.title = normalized_title

        for bool_field in ('is_pinned', 'is_favorite', 'is_archived'):
            if bool_field in data:
                val = data[bool_field]
                if not isinstance(val, bool):
                    return jsonify({'error': f'{bool_field} must be a boolean.'}), 400
                setattr(meeting, bool_field, val)

        try:
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error updating meeting_id=%s organization', meeting_id)
            return jsonify({'error': 'Failed to update meeting.'}), 500

        flask_app.logger.info('Updated organization/title for meeting_id=%s', meeting_id)
        return jsonify({
            'message': 'Meeting updated successfully',
            'meeting': _serialize_meeting_org_summary(meeting),
            'total_pending_action_items': count_active_pending_action_items(),
        }), 200

    @flask_app.route('/api/meetings/<raw_meeting_id>', methods=['PATCH'])
    def patch_meeting(raw_meeting_id: str):
        """Update meeting title or organization flags (is_pinned, is_favorite, is_archived)."""
        return _update_meeting_organization(raw_meeting_id, rename_only=False)

    @flask_app.route('/api/meetings/<raw_meeting_id>/rename', methods=['PATCH'])
    def rename_meeting(raw_meeting_id: str):
        """Rename a meeting with a validated custom title while preserving its filename."""
        return _update_meeting_organization(raw_meeting_id, rename_only=True)

    @flask_app.route('/api/meetings/bulk', methods=['POST'])
    def bulk_update_meetings():
        """Atomically apply a bulk organization action across a validated list of meeting IDs."""
        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        raw_action = data.get('action')
        if not isinstance(raw_action, str) or raw_action.strip().lower() not in ALLOWED_BULK_MEETING_ACTIONS:
            return jsonify({
                'error': (
                    'Invalid bulk action. Allowed: pin, unpin, favorite, '
                    'unfavorite, archive, restore.'
                )
            }), 400
        action = raw_action.strip().lower()

        raw_ids = data.get('meeting_ids')
        if not isinstance(raw_ids, list) or len(raw_ids) == 0:
            return jsonify({'error': 'meeting_ids must be a non-empty list of positive integers.'}), 400
        if len(raw_ids) > MAX_PAGE_SIZE:
            return jsonify({'error': f'Cannot process more than {MAX_PAGE_SIZE} meetings in one batch.'}), 400

        unique_ids: list[int] = []
        seen_ids: set[int] = set()
        for entry in raw_ids:
            if isinstance(entry, bool) or not isinstance(entry, int) or entry <= 0:
                return jsonify({'error': 'All meeting_ids entries must be positive integers.'}), 400
            if entry not in seen_ids:
                seen_ids.add(entry)
                unique_ids.append(entry)

        meetings_list = db.session.execute(
            db.select(Meeting)
            .options(selectinload(Meeting.action_items))
            .where(Meeting.id.in_(unique_ids))
        ).scalars().all()

        found_by_id = {m.id: m for m in meetings_list}
        missing_ids = [mid for mid in unique_ids if mid not in found_by_id]
        if missing_ids:
            return jsonify({
                'error': f"One or more meetings were not found: {', '.join(map(str, missing_ids))}.",
                'missing_ids': missing_ids,
            }), 404

        for meeting in meetings_list:
            if action == 'pin':
                meeting.is_pinned = True
            elif action == 'unpin':
                meeting.is_pinned = False
            elif action == 'favorite':
                meeting.is_favorite = True
            elif action == 'unfavorite':
                meeting.is_favorite = False
            elif action == 'archive':
                meeting.is_archived = True
            elif action == 'restore':
                meeting.is_archived = False

        try:
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error during bulk meeting action=%s', action)
            return jsonify({'error': 'Failed to apply bulk meeting action.'}), 500

        ordered_updated = [
            _serialize_meeting_org_summary(found_by_id[mid])
            for mid in unique_ids
        ]
        flask_app.logger.info('Applied bulk action=%s count=%s', action, len(ordered_updated))
        return jsonify({
            'message': f"Updated {len(ordered_updated)} meeting(s) ({action}).",
            'action': action,
            'updated_count': len(ordered_updated),
            'meeting_ids': unique_ids,
            'meetings': ordered_updated,
            'total_pending_action_items': count_active_pending_action_items(),
        }), 200

    @flask_app.route('/api/meetings/<raw_meeting_id>', methods=['GET'])
    def get_meeting(raw_meeting_id: str):
        """Retrieve complete meeting details with eager-loaded segments, summaries, and action items."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(
                selectinload(Meeting.segments),
                selectinload(Meeting.action_items),
                selectinload(Meeting.summaries),
            )
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404
        return jsonify(_serialize_meeting_details(meeting)), 200

    @flask_app.route('/api/analytics', methods=['GET'])
    def get_analytics():
        """Return backend-computed meeting and action-item analytics across SQLite records."""
        try:
            payload = build_analytics_payload()
            return jsonify(payload), 200
        except SQLAlchemyError:
            flask_app.logger.error('Database error computing analytics')
            return jsonify({'error': 'Failed to compute meeting analytics.'}), 500

    @flask_app.route('/api/action-items', methods=['GET'])
    def list_global_action_items():
        """Retrieve paginated action items across all meetings with filtering and search."""
        status = (request.args.get('status') or 'all').strip().lower()
        priority = (request.args.get('priority') or 'all').strip().lower()
        assignee = (request.args.get('assignee') or 'all').strip()
        deadline = (request.args.get('deadline') or 'all').strip().lower()
        search_query = (request.args.get('q') or '').strip()
        raw_meeting_id = request.args.get('meeting_id')

        if status not in ALLOWED_STATUS_FILTERS:
            return jsonify({'error': f"Invalid status filter '{status}'. Allowed: all, pending, completed."}), 400
        if priority not in ALLOWED_PRIORITY_FILTERS:
            return jsonify({'error': f"Invalid priority filter '{priority}'. Allowed: all, low, medium, high."}), 400
        if deadline not in ALLOWED_DEADLINE_FILTERS:
            return jsonify({'error': f"Invalid deadline filter '{deadline}'. Allowed: all, overdue, due_today, upcoming."}), 400
        if len(search_query) > MAX_SEARCH_QUERY_CHARS:
            return jsonify({'error': f'Search query cannot exceed {MAX_SEARCH_QUERY_CHARS} characters.'}), 400
        if len(assignee) > 120:
            return jsonify({'error': 'Assignee filter cannot exceed 120 characters.'}), 400

        meeting_id = None
        if raw_meeting_id not in (None, ''):
            meeting_id = _parse_positive_route_id(raw_meeting_id)
            if meeting_id is None:
                return jsonify({'error': 'meeting_id must be a positive integer.'}), 400

        try:
            page, per_page = parse_pagination_params(
                request.args,
                default_per_page=DEFAULT_ACTION_ITEMS_PER_PAGE,
                max_per_page=MAX_PAGE_SIZE,
            )
        except ValueError as exc:
            return jsonify({'error': str(exc)}), 400

        try:
            payload = query_global_action_items(
                status=status,
                priority=priority,
                assignee=assignee,
                deadline=deadline,
                search_query=search_query,
                meeting_id=meeting_id,
                page=page,
                per_page=per_page,
            )
            return jsonify(payload), 200
        except SQLAlchemyError:
            flask_app.logger.error('Database error listing global action items')
            return jsonify({'error': 'Failed to load action items.'}), 500

    @flask_app.route('/api/meetings/<raw_meeting_id>/audio', methods=['GET'])
    def stream_meeting_audio(raw_meeting_id: str):
        """Safely stream stored meeting audio with validated Range-request support for seeking."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        audio_storage = _get_audio_storage()
        range_header = request.headers.get('Range')
        try:
            stream_target = audio_storage.get_audio_stream_target(meeting.file_path)
        except StorageError as exc:
            if exc.status_code == 400:
                flask_app.logger.warning('Rejected unsafe audio stream path for meeting_id=%s', meeting_id)
            return jsonify({'error': str(exc)}), exc.status_code

        if stream_target['mode'] == 'redirect':
            if range_header is not None and not VALID_RANGE_HEADER_RE.match(range_header.strip()):
                return Response(
                    json.dumps({'error': 'Requested byte range is invalid or unsatisfiable.'}),
                    status=416,
                    mimetype='application/json',
                )
            resp = redirect(stream_target['signed_url'], code=302)
            resp.headers['Cache-Control'] = 'no-store'
            return resp

        resolved_path = stream_target['path']
        file_size = stream_target['size']
        if range_header is not None and not _validate_range_header(range_header, file_size):
            flask_app.logger.warning('Invalid Range header on audio stream meeting_id=%s', meeting_id)
            return Response(
                json.dumps({'error': 'Requested byte range is invalid or unsatisfiable.'}),
                status=416,
                mimetype='application/json',
                headers={'Content-Range': f'bytes */{file_size}'},
            )

        ext = resolved_path.suffix.lower().lstrip('.')
        mimetype = AUDIO_MIMETYPES.get(resolved_path.suffix.lower(), 'application/octet-stream')
        safe_inline_name = build_export_filename(meeting.filename, 'audio', ext or 'bin')

        response = send_file(
            resolved_path,
            mimetype=mimetype,
            conditional=True,
            as_attachment=False,
        )
        response.headers['Content-Disposition'] = f'inline; filename="{safe_inline_name}"'
        response.headers['Accept-Ranges'] = 'bytes'
        return response

    @flask_app.route('/api/meetings/<raw_meeting_id>/action-items', methods=['POST'])
    def create_action_item(raw_meeting_id: str):
        """Create a new manual action item for a meeting."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        cleaned, err_msg = _validate_action_item_payload(data, partial=False)
        if err_msg:
            return jsonify({'error': err_msg}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        max_order = db.session.execute(
            db.select(func.coalesce(func.max(ActionItem.item_order), -1)).where(
                ActionItem.meeting_id == meeting_id
            )
        ).scalar_one()

        item = ActionItem(
            meeting_id=meeting_id,
            item_order=int(max_order) + 1,
            description=cleaned['description'],
            assignee=cleaned['assignee'],
            priority=cleaned['priority'],
            deadline=cleaned['deadline'],
            is_completed=cleaned['is_completed'],
        )
        try:
            db.session.add(item)
            _clear_meeting_intelligence_cache(meeting)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error creating action item for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to create action item.'}), 500

        db.session.refresh(meeting)
        item_payload = _enrich_action_item_dict(item, meeting.created_at)

        return jsonify({
            'message': 'Action item created successfully',
            'action_item': item_payload,
            'task_insights': compute_task_metrics(meeting.action_items, meeting_created_at=meeting.created_at),
        }), 201

    @flask_app.route('/api/meetings/<raw_meeting_id>/action-items/<raw_item_id>', methods=['PATCH'])
    def update_action_item(raw_meeting_id: str, raw_item_id: str):
        """Update fields or completion status for a meeting's action item."""
        meeting_id = _parse_positive_route_id(raw_meeting_id, 'meeting_id')
        item_id = _parse_positive_route_id(raw_item_id, 'item_id')
        if meeting_id is None or item_id is None:
            return jsonify({'error': 'Valid positive integer meeting_id and item_id are required.'}), 400

        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        cleaned, err_msg = _validate_action_item_payload(data, partial=True)
        if err_msg:
            return jsonify({'error': err_msg}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        item = db.session.execute(
            db.select(ActionItem).where(
                ActionItem.id == item_id,
                ActionItem.meeting_id == meeting_id,
            )
        ).scalar_one_or_none()

        if not item:
            return jsonify({'error': 'Action item not found for this meeting.'}), 404

        description_changed = (
            'description' in cleaned and cleaned['description'] != item.description
        )
        for field, value in cleaned.items():
            setattr(item, field, value)
        if description_changed:
            _clear_meeting_intelligence_cache(meeting)

        try:
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error updating action_item=%s', item_id)
            return jsonify({'error': 'Failed to update action item.'}), 500

        db.session.refresh(meeting)
        item_payload = _enrich_action_item_dict(item, meeting.created_at)

        return jsonify({
            'message': 'Action item updated successfully',
            'action_item': item_payload,
            'task_insights': compute_task_metrics(meeting.action_items, meeting_created_at=meeting.created_at),
        }), 200

    @flask_app.route('/api/meetings/<raw_meeting_id>/action-items/<raw_item_id>', methods=['DELETE'])
    def delete_action_item(raw_meeting_id: str, raw_item_id: str):
        """Delete an action item belonging to the specified meeting."""
        meeting_id = _parse_positive_route_id(raw_meeting_id, 'meeting_id')
        item_id = _parse_positive_route_id(raw_item_id, 'item_id')
        if meeting_id is None or item_id is None:
            return jsonify({'error': 'Valid positive integer meeting_id and item_id are required.'}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        item = db.session.execute(
            db.select(ActionItem).where(
                ActionItem.id == item_id,
                ActionItem.meeting_id == meeting_id,
            )
        ).scalar_one_or_none()

        if not item:
            return jsonify({'error': 'Action item not found for this meeting.'}), 404

        try:
            db.session.delete(item)
            _clear_meeting_intelligence_cache(meeting)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error deleting action_item=%s', item_id)
            return jsonify({'error': 'Failed to delete action item.'}), 500

        db.session.refresh(meeting)
        return jsonify({
            'message': 'Action item deleted successfully',
            'task_insights': compute_task_metrics(meeting.action_items, meeting_created_at=meeting.created_at),
        }), 200

    @flask_app.route('/api/meetings/<raw_meeting_id>/export/pdf', methods=['GET'])
    def export_meeting_pdf(raw_meeting_id: str):
        """Export a meeting summary and action items as a formatted PDF document."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(selectinload(Meeting.summaries), selectinload(Meeting.action_items))
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        summary_type = request.args.get('summary_type')
        try:
            pdf_bytes, download_name = generate_meeting_pdf(meeting, summary_type)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code
        except Exception:
            flask_app.logger.error('Failed to generate PDF export for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to generate PDF export.'}), 500

        return Response(
            pdf_bytes,
            mimetype='application/pdf',
            headers={
                'Content-Disposition': f'attachment; filename="{download_name}"',
                'Cache-Control': 'no-store',
            },
        )

    @flask_app.route('/api/meetings/<raw_meeting_id>/export/docx', methods=['GET'])
    def export_meeting_docx(raw_meeting_id: str):
        """Export a meeting summary and action items as an editable Word (.docx) document."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(selectinload(Meeting.summaries), selectinload(Meeting.action_items))
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        summary_type = request.args.get('summary_type')
        try:
            docx_bytes, download_name = generate_meeting_docx(meeting, summary_type)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code
        except Exception:
            flask_app.logger.error('Failed to generate DOCX export for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to generate DOCX export.'}), 500

        return Response(
            docx_bytes,
            mimetype='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            headers={
                'Content-Disposition': f'attachment; filename="{download_name}"',
                'Cache-Control': 'no-store',
            },
        )

    @flask_app.route('/api/meetings/<raw_meeting_id>/export/csv', methods=['GET'])
    def export_meeting_csv(raw_meeting_id: str):
        """Export action items belonging strictly to this meeting as UTF-8 BOM CSV."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(selectinload(Meeting.action_items))
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        try:
            csv_bytes, download_name = generate_action_items_csv(meeting)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code
        except Exception:
            flask_app.logger.error('Failed to generate CSV export for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to generate CSV export.'}), 500

        return Response(
            csv_bytes,
            mimetype='text/csv; charset=utf-8',
            headers={
                'Content-Disposition': f'attachment; filename="{download_name}"',
                'Cache-Control': 'no-store',
            },
        )

    @flask_app.route('/api/meetings/<raw_meeting_id>/follow-up-email', methods=['POST'])
    @app_limiter.limit(lambda: flask_app.config['RATE_LIMIT_FOLLOWUP_EMAIL'])
    def generate_meeting_followup_email(raw_meeting_id: str):
        """Generate a grounded, structured follow-up email draft using Groq LLM."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        data, json_err = _parse_json_dict(allow_empty=True)
        if json_err:
            return jsonify({'error': json_err}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(
                selectinload(Meeting.summaries),
                selectinload(Meeting.action_items),
                selectinload(Meeting.segments),
            )
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        raw_type = data.get('summary_type')
        if raw_type is not None and not isinstance(raw_type, str):
            return jsonify({'error': 'summary_type must be a string.'}), 400

        requested_type = raw_type or meeting.summary_type or 'executive'
        try:
            resolved = resolve_meeting_summary_data(meeting, requested_type)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            flask_app.logger.error('Missing GROQ_API_KEY configuration on /api/follow-up-email meeting_id=%s', meeting_id)
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        try:
            payload, email_body = generate_followup_email(
                api_key=groq_api_key,
                meeting_title=meeting.display_title,
                summary_markdown=resolved['markdown'],
                action_items=[item.to_dict() for item in meeting.action_items],
                transcript_text=meeting.transcript,
                segments=[seg.to_dict() for seg in meeting.segments],
                summary_type=resolved['summary_type'],
            )
            flask_app.logger.info(
                'Follow-up email generated for meeting_id=%s style=%s',
                meeting.id,
                resolved['summary_type'],
            )
            return jsonify({
                'message': 'Follow-up email generated successfully',
                'meeting_id': meeting.id,
                'summary_type': resolved['summary_type'],
                'model': SUMMARIZATION_MODEL,
                'email': payload.model_dump(),
                'subject': payload.subject,
                'email_body': email_body,
            }), 200
        except Exception as exc:
            user_msg, status_code = _map_groq_error(
                exc,
                'follow-up email generation',
                flask_app.logger,
                meeting_id=meeting_id,
            )
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/meetings/<raw_meeting_id>/ask', methods=['POST'])
    @app_limiter.limit(lambda: flask_app.config['RATE_LIMIT_ASK'])
    def ask_meeting_question(raw_meeting_id: str):
        """Answer a user question grounded strictly in a meeting's transcript and records."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        data, json_err = _parse_json_dict(allow_empty=False)
        if json_err:
            return jsonify({'error': json_err}), 400

        raw_question = data.get('question')
        if not isinstance(raw_question, str):
            return jsonify({'error': 'question must be a non-empty string.'}), 400
        question = raw_question.strip()
        if not question:
            return jsonify({'error': 'question must be a non-empty string.'}), 400
        if len(question) > MAX_QA_QUESTION_CHARS:
            return jsonify({
                'error': f'question cannot exceed {MAX_QA_QUESTION_CHARS} characters.'
            }), 400

        normalized_history, history_err = _validate_qa_history(data.get('history'))
        if history_err:
            return jsonify({'error': history_err}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(
                selectinload(Meeting.segments),
                selectinload(Meeting.summaries),
                selectinload(Meeting.action_items),
            )
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        if not (meeting.transcript or '').strip():
            return jsonify({
                'error': 'Meeting has not been transcribed yet. Please transcribe the meeting first.'
            }), 400

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            flask_app.logger.error('Missing GROQ_API_KEY configuration on /ask meeting_id=%s', meeting_id)
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        try:
            qa_result = answer_meeting_question(
                api_key=groq_api_key,
                question=question,
                transcript_text=meeting.transcript,
                segments=[seg.to_dict() for seg in meeting.segments],
                duration=meeting.duration,
                summaries=[
                    {'summary_type': s.summary_type, 'content': s.content_markdown}
                    for s in meeting.summaries
                ],
                action_items=[item.to_dict() for item in meeting.action_items],
                history=normalized_history,
            )
            flask_app.logger.info(
                'Meeting Q&A completed for meeting_id=%s found=%s confidence=%s citations=%s',
                meeting.id,
                qa_result.get('found_in_meeting'),
                qa_result.get('confidence'),
                len(qa_result.get('citations') or []),
            )
            return jsonify({
                'meeting_id': meeting.id,
                'question': question,
                'model': SUMMARIZATION_MODEL,
                **qa_result,
            }), 200
        except Exception as exc:
            user_msg, status_code = _map_groq_error(
                exc,
                'meeting Q&A',
                flask_app.logger,
                meeting_id=meeting_id,
            )
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/meetings/<raw_meeting_id>/intelligence', methods=['POST'])
    @app_limiter.limit(lambda: flask_app.config['RATE_LIMIT_INTELLIGENCE'])
    def extract_meeting_intelligence(raw_meeting_id: str):
        """
        Return cached or freshly extracted structured intelligence (decisions, blockers,
        unresolved questions, and AI actionable insights) for a transcribed meeting.
        """
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        data, json_err = _parse_json_dict(allow_empty=True)
        if json_err:
            return jsonify({'error': json_err}), 400

        refresh = data.get('refresh', False)
        if not isinstance(refresh, bool):
            return jsonify({'error': 'refresh must be a boolean.'}), 400

        meeting = db.session.execute(
            db.select(Meeting)
            .options(
                selectinload(Meeting.segments),
                selectinload(Meeting.summaries),
                selectinload(Meeting.action_items),
            )
            .where(Meeting.id == meeting_id)
        ).scalar_one_or_none()
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        if not (meeting.transcript or '').strip():
            return jsonify({
                'error': 'Meeting has not been transcribed yet. Please transcribe the meeting first.'
            }), 400

        if not refresh:
            cached = meeting.parsed_intelligence()
            if cached is not None:
                return jsonify({
                    'meeting_id': meeting.id,
                    'model': SUMMARIZATION_MODEL,
                    'cached': True,
                    'intelligence': cached,
                }), 200

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            flask_app.logger.error('Missing GROQ_API_KEY configuration on /intelligence meeting_id=%s', meeting_id)
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        existing_summaries = [s.content_markdown for s in meeting.summaries if (s.content_markdown or '').strip()]
        if not existing_summaries and (meeting.summary or '').strip():
            existing_summaries = [meeting.summary]

        try:
            intelligence_data = generate_meeting_intelligence(
                api_key=groq_api_key,
                transcript_text=meeting.transcript,
                segments=[seg.to_dict() for seg in meeting.segments],
                duration=meeting.duration,
                existing_summaries=existing_summaries,
                existing_action_items=[item.to_dict() for item in meeting.action_items],
            )
        except Exception as exc:
            user_msg, status_code = _map_groq_error(
                exc,
                'meeting intelligence extraction',
                flask_app.logger,
                meeting_id=meeting_id,
            )
            return jsonify({'error': user_msg}), status_code

        now_utc = datetime.now(timezone.utc)
        try:
            meeting.intelligence_json = json.dumps(intelligence_data, ensure_ascii=False)
            meeting.intelligence_updated_at = now_utc
            db.session.commit()
            db.session.refresh(meeting)
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Failed to persist intelligence for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to save meeting intelligence to the database.'}), 500

        flask_app.logger.info(
            'Meeting intelligence generated for meeting_id=%s decisions=%s blockers=%s insights=%s',
            meeting.id,
            len(intelligence_data.get('decisions') or []),
            len(intelligence_data.get('blockers') or []),
            len(intelligence_data.get('actionable_insights') or []),
        )
        return jsonify({
            'message': 'Meeting intelligence generated successfully',
            'meeting_id': meeting.id,
            'model': SUMMARIZATION_MODEL,
            'cached': False,
            'intelligence': meeting.parsed_intelligence(),
        }), 200

    @flask_app.route('/api/meetings/<raw_meeting_id>', methods=['DELETE'])
    def delete_meeting(raw_meeting_id: str):
        """Delete a meeting record and its associated audio file if safely inside uploads."""
        meeting_id = _parse_positive_route_id(raw_meeting_id)
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        stored_ref = meeting.file_path

        try:
            db.session.delete(meeting)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.error('Database error deleting meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to delete meeting record.'}), 500

        _get_audio_storage().delete(stored_ref)

        flask_app.logger.info('Deleted meeting_id=%s', meeting_id)
        return jsonify({'message': f'Meeting {meeting_id} deleted successfully'}), 200


app = create_app()

if __name__ == '__main__':
    port = int(os.getenv('PORT', 5000))
    app.run(host='0.0.0.0', port=port, debug=_is_debug_mode())
