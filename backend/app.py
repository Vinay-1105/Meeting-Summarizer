import logging
import os
import re
import uuid
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, send_file
from flask_cors import CORS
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
    SUMMARIZATION_MODEL,
    WHISPER_MODEL,
    generate_followup_email,
    generate_structured_summary,
    normalize_summary_type,
)
from analytics_service import (
    ALLOWED_DEADLINE_FILTERS,
    ALLOWED_PRIORITY_FILTERS,
    ALLOWED_STATUS_FILTERS,
    build_analytics_payload,
    classify_deadline,
    compute_task_metrics,
    query_global_action_items,
)
from export_service import (
    ExportDataError,
    generate_action_items_csv,
    generate_meeting_docx,
    generate_meeting_pdf,
    resolve_meeting_summary_data,
)
from migrations import run_schema_migrations
from models import ActionItem, Meeting, MeetingSummary, TranscriptSegment, db

# Load environment variables from .env file
load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
ALLOWED_EXTENSIONS = {'mp3', 'wav', 'm4a'}
AUDIO_MIMETYPES = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25MB limit aligned with Groq Whisper API
DEFAULT_CORS_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000']


def _is_debug_mode() -> bool:
    """Determine Flask debug mode strictly from environment variables."""
    raw = os.getenv('FLASK_DEBUG')
    if raw is not None:
        return raw.strip().lower() in {'1', 'true', 'yes'}
    return os.getenv('FLASK_ENV', '').strip().lower() == 'development'


def _parse_cors_origins() -> list[str]:
    """Parse explicit allowed CORS origins from CORS_ORIGINS env var."""
    raw = os.getenv('CORS_ORIGINS', '')
    origins = [origin.strip() for origin in raw.split(',') if origin.strip()]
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


def sanitize_display_filename(raw_filename: str, ext: str) -> str:
    """
    Produce a safe display filename that preserves Unicode characters (e.g., Hindi,
    Chinese) and guarantees the validated extension is retained.
    """
    basename = Path(raw_filename.replace('\\', '/')).name
    # Remove null bytes and ASCII control characters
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
    max_stem_len = 180
    ascii_stem = ascii_stem[:max_stem_len]
    return f'{uuid.uuid4().hex}_{ascii_stem}.{ext}'


def resolve_upload_path(stored_path: str | None, upload_folder: Path) -> Path:
    """
    Resolve a stored file path and verify it is strictly contained within upload_folder.
    Raises ValueError if the path is empty, invalid, or escapes upload_folder.
    """
    if not stored_path or not isinstance(stored_path, str):
        raise ValueError('Missing file path')

    upload_root = upload_folder.resolve()
    candidate = Path(stored_path).resolve()

    if candidate == upload_root or not candidate.is_relative_to(upload_root):
        raise ValueError('File path escapes upload directory')

    return candidate


def _parse_positive_int(value) -> int | None:
    """Validate that a JSON value is a positive integer (excluding booleans)."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        return None
    return value


def _validate_action_item_payload(data: dict, partial: bool = False) -> tuple[dict | None, str | None]:
    """Validate and normalize action-item fields for create (partial=False) or patch (partial=True)."""
    if not isinstance(data, dict):
        return None, 'Invalid JSON request body.'

    allowed_keys = {'description', 'assignee', 'priority', 'deadline', 'is_completed'}
    provided_keys = set(data.keys()) & allowed_keys

    if partial and not provided_keys:
        return None, 'At least one updatable field (description, assignee, priority, deadline, is_completed) is required.'

    cleaned: dict = {}

    if not partial or 'description' in data:
        raw_desc = data.get('description')
        if not isinstance(raw_desc, str) or not raw_desc.strip():
            return None, 'Action item description must be a non-empty string.'
        desc = raw_desc.strip()
        if len(desc) > 600:
            return None, 'Action item description cannot exceed 600 characters.'
        cleaned['description'] = desc

    if 'assignee' in data or not partial:
        raw_assignee = data.get('assignee', 'TBD')
        if raw_assignee is None:
            raw_assignee = 'TBD'
        if not isinstance(raw_assignee, str):
            return None, 'Assignee must be a string.'
        cleaned['assignee'] = (raw_assignee.strip() or 'TBD')[:120]

    if 'priority' in data or not partial:
        raw_priority = data.get('priority', 'medium')
        if not isinstance(raw_priority, str):
            return None, 'Priority must be low, medium, or high.'
        norm_priority = raw_priority.strip().lower()
        if norm_priority not in ALLOWED_PRIORITIES:
            return None, "Priority must be one of: low, medium, high."
        cleaned['priority'] = norm_priority

    if 'deadline' in data or not partial:
        raw_deadline = data.get('deadline', 'TBD')
        if raw_deadline is None:
            raw_deadline = 'TBD'
        if not isinstance(raw_deadline, str):
            return None, 'Deadline must be a string.'
        cleaned['deadline'] = (raw_deadline.strip() or 'TBD')[:120]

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


def _map_groq_error(exc: Exception, operation: str, logger: logging.Logger) -> tuple[str, int]:
    """Log Groq failures server-side without leaking secrets and return safe client error."""
    if isinstance(exc, AuthenticationError):
        logger.warning('Groq authentication failed during %s', operation)
        return 'AI service authentication failed. Please verify GROQ_API_KEY configuration.', 500
    if isinstance(exc, RateLimitError):
        logger.warning('Groq rate limit hit during %s', operation)
        return 'AI service rate limit exceeded. Please wait a moment and retry.', 429
    if isinstance(exc, APITimeoutError):
        logger.warning('Groq request timed out during %s', operation)
        return 'AI service request timed out. Please retry shortly.', 504
    if isinstance(exc, APIConnectionError):
        logger.warning('Groq connection failed during %s', operation)
        return 'Unable to reach the AI service. Please check connectivity and retry.', 502
    if isinstance(exc, BadRequestError):
        logger.warning('Groq rejected request during %s: %s', operation, type(exc).__name__)
        return 'Audio or transcript input could not be processed by the AI service.', 400
    if isinstance(exc, (APIStatusError, GroqError)):
        logger.error('Groq API error during %s: status=%s', operation, getattr(exc, 'status_code', 'unknown'))
        return 'AI service returned an unexpected error. Please retry.', 502

    logger.exception('Unexpected error during %s', operation)
    return f'An unexpected error occurred during {operation}. Please retry.', 500


def create_app(test_config: dict | None = None) -> Flask:
    """Application factory for the Meeting Summarizer backend."""
    flask_app = Flask(__name__)

    upload_folder = BASE_DIR / 'uploads'
    flask_app.config['UPLOAD_FOLDER'] = str(upload_folder)
    flask_app.config['MAX_CONTENT_LENGTH'] = MAX_UPLOAD_BYTES
    flask_app.config['SQLALCHEMY_DATABASE_URI'] = os.getenv(
        'DATABASE_URL',
        f"sqlite:///{BASE_DIR / 'meetings.db'}",
    )
    flask_app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False

    if test_config:
        flask_app.config.update(test_config)

    Path(flask_app.config['UPLOAD_FOLDER']).mkdir(parents=True, exist_ok=True)

    cors_origins = flask_app.config.get('CORS_ORIGINS') or _parse_cors_origins()
    CORS(
        flask_app,
        resources={r'/api/*': {'origins': cors_origins}},
        expose_headers=['Content-Disposition'],
    )

    db.init_app(flask_app)
    with flask_app.app_context():
        run_schema_migrations()

    _register_error_handlers(flask_app)
    _register_routes(flask_app)

    return flask_app


def _register_error_handlers(flask_app: Flask) -> None:
    """Register consistent JSON error handlers for HTTP and server errors."""

    @flask_app.errorhandler(400)
    def handle_bad_request(err):
        msg = getattr(err, 'description', None) or 'Bad request.'
        return jsonify({'error': msg}), 400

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

    @flask_app.errorhandler(HTTPException)
    def handle_http_exception(err):
        return jsonify({'error': err.description or 'Request failed.'}), err.code or 500

    @flask_app.errorhandler(Exception)
    def handle_unexpected_exception(err):
        flask_app.logger.exception('Unhandled server exception: %s', type(err).__name__)
        return jsonify({'error': 'An internal server error occurred.'}), 500


def _register_routes(flask_app: Flask) -> None:
    """Register REST API endpoints on the Flask application."""

    @flask_app.route('/api/health', methods=['GET'])
    def health_check():
        """Health check endpoint to verify backend status."""
        return jsonify({
            'status': 'healthy',
            'service': 'Meeting Summarizer Backend',
            'transcription_engine': 'Groq Whisper API',
            'whisper_model': WHISPER_MODEL,
            'groq_model': SUMMARIZATION_MODEL,
            'max_upload_mb': MAX_UPLOAD_BYTES // (1024 * 1024),
        }), 200

    @flask_app.route('/api/upload', methods=['POST'])
    def upload_audio():
        """
        Validate an uploaded audio file (<=25MB, mp3/wav/m4a), store it under a
        unique server-generated filename, and create a Meeting database record.
        """
        if 'file' not in request.files:
            return jsonify({'error': 'No file part in the request.'}), 400

        file = request.files['file']
        if not file or not file.filename or not file.filename.strip():
            return jsonify({'error': 'No selected file.'}), 400

        ext = extract_allowed_extension(file.filename)
        if not ext:
            return jsonify({
                'error': f'Unsupported file format. Allowed formats: {", ".join(sorted(ALLOWED_EXTENSIONS))}'
            }), 400

        # Validate exact payload byte length before writing to disk or DB
        try:
            file.stream.seek(0, os.SEEK_END)
            file_size = file.stream.tell()
            file.stream.seek(0)
        except OSError:
            return jsonify({'error': 'Unable to read uploaded file stream.'}), 400

        if file_size <= 0:
            return jsonify({'error': 'Uploaded audio file is empty.'}), 400

        if file_size > MAX_UPLOAD_BYTES:
            return jsonify({
                'error': 'File is too large. Maximum supported upload size is 25MB.'
            }), 413

        display_filename = sanitize_display_filename(file.filename, ext)
        storage_filename = build_storage_filename(display_filename, ext)
        upload_root = Path(flask_app.config['UPLOAD_FOLDER']).resolve()
        saved_path = (upload_root / storage_filename).resolve()

        if not saved_path.is_relative_to(upload_root):
            return jsonify({'error': 'Invalid upload destination.'}), 400

        try:
            file.save(str(saved_path))
        except OSError:
            flask_app.logger.exception('Failed to write uploaded audio file')
            return jsonify({'error': 'Failed to save uploaded audio file.'}), 500

        meeting = Meeting(
            filename=display_filename,
            file_path=str(saved_path),
            status='uploaded',
        )

        try:
            db.session.add(meeting)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            if saved_path.exists():
                try:
                    saved_path.unlink()
                except OSError:
                    flask_app.logger.warning('Failed to clean up orphaned upload after DB rollback')
            flask_app.logger.exception('Database error while creating meeting record')
            return jsonify({'error': 'Failed to save meeting record.'}), 500

        return jsonify({
            'message': 'File successfully uploaded',
            'meeting_id': meeting.id,
            'filename': display_filename,
            'saved_filename': storage_filename,
            'meeting': meeting.to_dict(),
        }), 201

    @flask_app.route('/api/transcribe', methods=['POST'])
    def transcribe_audio():
        """
        Transcribe an uploaded meeting recording referenced strictly by meeting_id.
        Validates that the stored path remains strictly within UPLOAD_FOLDER.
        """
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({'error': 'Invalid JSON request body.'}), 400

        meeting_id = _parse_positive_int(data.get('meeting_id'))
        if meeting_id is None:
            return jsonify({'error': 'A valid positive integer meeting_id is required.'}), 400

        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        upload_root = Path(flask_app.config['UPLOAD_FOLDER'])
        try:
            resolved_path = resolve_upload_path(meeting.file_path, upload_root)
        except ValueError:
            flask_app.logger.warning('Rejected unsafe file path for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Invalid audio file path for this meeting.'}), 400

        if not resolved_path.is_file():
            return jsonify({'error': 'Audio file for this meeting was not found on server.'}), 404

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            meeting.status = 'failed'
            _commit_or_rollback()
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        file_size = resolved_path.stat().st_size
        if file_size <= 0:
            meeting.status = 'failed'
            _commit_or_rollback()
            return jsonify({'error': 'Audio file is empty and cannot be transcribed.'}), 400

        if file_size > MAX_UPLOAD_BYTES:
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
            return jsonify({'error': 'Database error updating meeting status.'}), 500

        try:
            client = Groq(
                api_key=groq_api_key,
                timeout=GROQ_TIMEOUT_SECONDS,
                max_retries=1,
            )

            with open(resolved_path, 'rb') as audio_file:
                audio_bytes = audio_file.read()

            transcription = client.audio.transcriptions.create(
                file=(resolved_path.name, audio_bytes),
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

            # Replace any prior segments atomically so retries never create duplicates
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

            return jsonify({
                'message': 'Transcription completed successfully',
                'meeting_id': meeting.id,
                'filename': meeting.filename,
                'transcript': full_transcript,
                'language': language,
                'language_probability': 1.0,
                'duration': duration,
                'segments': [seg.to_dict() for seg in meeting.segments],
                'meeting': meeting.to_dict(include_details=True),
            }), 200

        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.exception('Database error saving transcript for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to save transcription result to database.'}), 500
        except Exception as exc:
            db.session.rollback()
            meeting.status = 'failed'
            _commit_or_rollback()
            user_msg, status_code = _map_groq_error(exc, 'transcription', flask_app.logger)
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/summarize', methods=['POST'])
    def summarize_transcript():
        """
        Generate a structured JSON-validated summary for a transcript in the requested
        style (executive, technical, business, academic) using Groq LLM.
        """
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({'error': 'Invalid JSON request body.'}), 400

        try:
            summary_type = normalize_summary_type(data.get('summary_type'))
        except ValueError as exc:
            return jsonify({'error': str(exc)}), 400

        transcript_text = data.get('transcript')
        raw_meeting_id = data.get('meeting_id')
        replace_action_items = data.get('replace_action_items')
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

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        try:
            if meeting:
                meeting.status = 'summarizing'
                db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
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

                should_replace_items = (
                    existing_items_count == 0
                    or replace_action_items is True
                )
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

                db.session.commit()
                db.session.refresh(meeting)

            response_payload = {
                'message': 'Summary generated successfully',
                'meeting_id': meeting.id if meeting else None,
                'summary': markdown_summary,
                'summary_type': summary_type,
                'structured_data': payload.model_dump(),
                'model': SUMMARIZATION_MODEL,
                'action_items': (
                    [item.to_dict() for item in meeting.action_items]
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
                        }
                        for idx, item in enumerate(payload.action_items)
                    ]
                ),
            }
            if meeting:
                meeting_dict = meeting.to_dict(include_details=True)
                meeting_dict['task_insights'] = compute_task_metrics(meeting.action_items)
                response_payload['meeting'] = meeting_dict
                response_payload['task_insights'] = meeting_dict['task_insights']

            return jsonify(response_payload), 200

        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.exception('Database error saving summary')
            return jsonify({'error': 'Failed to save summary to database.'}), 500
        except Exception as exc:
            db.session.rollback()
            if meeting:
                # Preserve prior status cleanly if transcript or summary already existed
                meeting.status = 'completed' if meeting.summary else ('transcribed' if meeting.transcript else 'failed')
                _commit_or_rollback()
            user_msg, status_code = _map_groq_error(exc, 'summarization', flask_app.logger)
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/meetings', methods=['GET'])
    def list_meetings():
        """Retrieve list of all meetings recorded in the SQLite database with task insights."""
        stmt = (
            db.select(Meeting)
            .options(selectinload(Meeting.action_items))
            .order_by(Meeting.created_at.desc())
        )
        meetings = db.session.execute(stmt).scalars().all()
        results = []
        for meeting in meetings:
            item = meeting.to_dict()
            item['task_insights'] = compute_task_metrics(meeting.action_items)
            results.append(item)
        return jsonify(results), 200

    @flask_app.route('/api/meetings/<int:meeting_id>', methods=['GET'])
    def get_meeting(meeting_id: int):
        """Retrieve complete details (including segments, summaries, action items, and insights) for a meeting."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404
        payload = meeting.to_dict(include_details=True)
        payload['task_insights'] = compute_task_metrics(meeting.action_items)
        return jsonify(payload), 200

    @flask_app.route('/api/analytics', methods=['GET'])
    def get_analytics():
        """Return backend-computed meeting and action-item analytics across SQLite records."""
        try:
            payload = build_analytics_payload()
            return jsonify(payload), 200
        except SQLAlchemyError:
            flask_app.logger.exception('Database error computing analytics')
            return jsonify({'error': 'Failed to compute meeting analytics.'}), 500

    @flask_app.route('/api/action-items', methods=['GET'])
    def list_global_action_items():
        """Retrieve action items across all meetings with filtering and search."""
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

        meeting_id = None
        if raw_meeting_id not in (None, ''):
            try:
                meeting_id = int(raw_meeting_id)
                if meeting_id <= 0:
                    raise ValueError
            except ValueError:
                return jsonify({'error': 'meeting_id must be a positive integer.'}), 400

        try:
            payload = query_global_action_items(
                status=status,
                priority=priority,
                assignee=assignee,
                deadline=deadline,
                search_query=search_query,
                meeting_id=meeting_id,
            )
            return jsonify(payload), 200
        except SQLAlchemyError:
            flask_app.logger.exception('Database error listing global action items')
            return jsonify({'error': 'Failed to load action items.'}), 500

    @flask_app.route('/api/meetings/<int:meeting_id>/audio', methods=['GET'])
    def stream_meeting_audio(meeting_id: int):
        """Safely stream stored meeting audio with Range-request support for seeking."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        upload_root = Path(flask_app.config['UPLOAD_FOLDER'])
        try:
            resolved_path = resolve_upload_path(meeting.file_path, upload_root)
        except ValueError:
            return jsonify({'error': 'Invalid audio file path for this meeting.'}), 400

        if not resolved_path.is_file():
            return jsonify({'error': 'Audio file for this meeting was not found on server.'}), 404

        mimetype = AUDIO_MIMETYPES.get(resolved_path.suffix.lower(), 'application/octet-stream')
        return send_file(
            resolved_path,
            mimetype=mimetype,
            conditional=True,
            as_attachment=False,
        )

    @flask_app.route('/api/meetings/<int:meeting_id>/action-items', methods=['POST'])
    def create_action_item(meeting_id: int):
        """Create a new manual action item for a meeting."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        data = request.get_json(silent=True)
        cleaned, err_msg = _validate_action_item_payload(data, partial=False)
        if err_msg:
            return jsonify({'error': err_msg}), 400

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
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.exception('Database error creating action item for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to create action item.'}), 500

        db.session.refresh(meeting)
        item_payload = item.to_dict()
        d_status = classify_deadline(item.deadline, is_completed=bool(item.is_completed))
        item_payload['deadline_status'] = d_status
        item_payload['is_overdue'] = d_status == 'overdue'

        return jsonify({
            'message': 'Action item created successfully',
            'action_item': item_payload,
            'task_insights': compute_task_metrics(meeting.action_items),
        }), 201

    @flask_app.route('/api/meetings/<int:meeting_id>/action-items/<int:item_id>', methods=['PATCH'])
    def update_action_item(meeting_id: int, item_id: int):
        """Update fields or completion status for a meeting's action item."""
        data = request.get_json(silent=True)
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

        for field, value in cleaned.items():
            setattr(item, field, value)

        try:
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.exception('Database error updating action_item=%s', item_id)
            return jsonify({'error': 'Failed to update action item.'}), 500

        db.session.refresh(meeting)
        item_payload = item.to_dict()
        d_status = classify_deadline(item.deadline, is_completed=bool(item.is_completed))
        item_payload['deadline_status'] = d_status
        item_payload['is_overdue'] = d_status == 'overdue'

        return jsonify({
            'message': 'Action item updated successfully',
            'action_item': item_payload,
            'task_insights': compute_task_metrics(meeting.action_items),
        }), 200

    @flask_app.route('/api/meetings/<int:meeting_id>/action-items/<int:item_id>', methods=['DELETE'])
    def delete_action_item(meeting_id: int, item_id: int):
        """Delete an action item belonging to the specified meeting."""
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
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.exception('Database error deleting action_item=%s', item_id)
            return jsonify({'error': 'Failed to delete action item.'}), 500

        db.session.refresh(meeting)
        return jsonify({
            'message': 'Action item deleted successfully',
            'task_insights': compute_task_metrics(meeting.action_items),
        }), 200

    @flask_app.route('/api/meetings/<int:meeting_id>/export/pdf', methods=['GET'])
    def export_meeting_pdf(meeting_id: int):
        """Export a meeting summary and action items as a formatted PDF document."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        summary_type = request.args.get('summary_type')
        try:
            pdf_bytes, download_name = generate_meeting_pdf(meeting, summary_type)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code
        except Exception:
            flask_app.logger.exception('Failed to generate PDF export for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to generate PDF export.'}), 500

        return Response(
            pdf_bytes,
            mimetype='application/pdf',
            headers={
                'Content-Disposition': f'attachment; filename="{download_name}"',
                'Cache-Control': 'no-store',
            },
        )

    @flask_app.route('/api/meetings/<int:meeting_id>/export/docx', methods=['GET'])
    def export_meeting_docx(meeting_id: int):
        """Export a meeting summary and action items as an editable Word (.docx) document."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        summary_type = request.args.get('summary_type')
        try:
            docx_bytes, download_name = generate_meeting_docx(meeting, summary_type)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code
        except Exception:
            flask_app.logger.exception('Failed to generate DOCX export for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to generate DOCX export.'}), 500

        return Response(
            docx_bytes,
            mimetype='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            headers={
                'Content-Disposition': f'attachment; filename="{download_name}"',
                'Cache-Control': 'no-store',
            },
        )

    @flask_app.route('/api/meetings/<int:meeting_id>/export/csv', methods=['GET'])
    def export_meeting_csv(meeting_id: int):
        """Export action items belonging strictly to this meeting as UTF-8 BOM CSV."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        try:
            csv_bytes, download_name = generate_action_items_csv(meeting)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code
        except Exception:
            flask_app.logger.exception('Failed to generate CSV export for meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to generate CSV export.'}), 500

        return Response(
            csv_bytes,
            mimetype='text/csv; charset=utf-8',
            headers={
                'Content-Disposition': f'attachment; filename="{download_name}"',
                'Cache-Control': 'no-store',
            },
        )

    @flask_app.route('/api/meetings/<int:meeting_id>/follow-up-email', methods=['POST'])
    def generate_meeting_followup_email(meeting_id: int):
        """Generate a grounded, structured follow-up email draft using Groq LLM."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        data = request.get_json(silent=True)
        if data is None:
            data = {}
        elif not isinstance(data, dict):
            return jsonify({'error': 'Invalid JSON request body.'}), 400

        requested_type = data.get('summary_type') or meeting.summary_type or 'executive'
        try:
            resolved = resolve_meeting_summary_data(meeting, requested_type)
        except ExportDataError as exc:
            return jsonify({'error': str(exc)}), exc.status_code

        groq_api_key = _get_configured_groq_key()
        if not groq_api_key:
            return jsonify({
                'error': 'GROQ_API_KEY is not configured. Please set a valid Groq API key in backend/.env.'
            }), 500

        try:
            payload, email_body = generate_followup_email(
                api_key=groq_api_key,
                meeting_title=meeting.filename,
                summary_markdown=resolved['markdown'],
                action_items=[item.to_dict() for item in meeting.action_items],
                transcript_text=meeting.transcript,
                segments=[seg.to_dict() for seg in meeting.segments],
                summary_type=resolved['summary_type'],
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
            user_msg, status_code = _map_groq_error(exc, 'follow-up email generation', flask_app.logger)
            return jsonify({'error': user_msg}), status_code

    @flask_app.route('/api/meetings/<int:meeting_id>', methods=['DELETE'])
    def delete_meeting(meeting_id: int):
        """Delete a meeting record and its associated audio file if safely inside uploads."""
        meeting = db.session.get(Meeting, meeting_id)
        if not meeting:
            return jsonify({'error': 'Meeting not found.'}), 404

        upload_root = Path(flask_app.config['UPLOAD_FOLDER'])
        file_to_delete = None
        if meeting.file_path:
            try:
                candidate = resolve_upload_path(meeting.file_path, upload_root)
                if candidate.is_file():
                    file_to_delete = candidate
            except ValueError:
                flask_app.logger.warning('Skipping file removal for out-of-bounds path on meeting_id=%s', meeting_id)

        try:
            db.session.delete(meeting)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            flask_app.logger.exception('Database error deleting meeting_id=%s', meeting_id)
            return jsonify({'error': 'Failed to delete meeting record.'}), 500

        if file_to_delete is not None:
            try:
                file_to_delete.unlink()
            except OSError:
                flask_app.logger.warning('Failed to remove audio file for deleted meeting_id=%s', meeting_id)

        return jsonify({'message': f'Meeting {meeting_id} deleted successfully'}), 200


app = create_app()

if __name__ == '__main__':
    port = int(os.getenv('PORT', 5000))
    app.run(host='0.0.0.0', port=port, debug=_is_debug_mode())
