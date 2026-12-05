"""
Stage 1 / Production migration utility: SQLite + local uploads -> Supabase PostgreSQL + Storage.

Safety guarantees:
- Defaults to strict read-only dry-run audit mode (--dry-run).
- Requires explicit --execute flag before any PostgreSQL or Supabase Storage writes.
- Reads source SQLite database strictly in URI read-only mode (?mode=ro).
- Never modifies or deletes source SQLite data or local audio files.
- Redacts database passwords and Supabase credentials from all logs and errors.
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit

import httpx
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.dialects.postgresql import insert as pg_insert

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from models import ActionItem, Meeting, MeetingSummary, TranscriptSegment, db  # noqa: E402
from storage_service import DEFAULT_STORAGE_BUCKET, SupabaseAudioStorage, validate_object_key  # noqa: E402

AUDIO_MIMETYPES = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
}

SERIAL_PK_TABLES = ('meetings', 'transcript_segments', 'summaries', 'action_items')
ALL_MIGRATED_TABLES = (*SERIAL_PK_TABLES, 'schema_migrations')

COMPOSITE_INDEX_STATEMENTS = (
    'CREATE INDEX IF NOT EXISTS ix_transcript_segments_meeting_order '
    'ON transcript_segments (meeting_id, segment_order)',
    'CREATE INDEX IF NOT EXISTS ix_action_items_meeting_order '
    'ON action_items (meeting_id, item_order)',
    'CREATE INDEX IF NOT EXISTS ix_summaries_meeting_type '
    'ON summaries (meeting_id, summary_type)',
)

SCHEMA_MIGRATIONS_DDL = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(64) PRIMARY KEY,
    applied_at TEXT NOT NULL
)
""".strip()


class MigrationError(RuntimeError):
    """Sanitized migration validation or execution error."""


@dataclass
class AudioMigrationEntry:
    local_path: Path
    filename: str
    size_bytes: int
    mime_type: str
    object_key: str
    is_referenced: bool
    meeting_ids: list[int] = field(default_factory=list)


@dataclass
class MigrationPlan:
    source_db: Path
    uploads_dir: Path
    backup_db: Path | None
    backup_verified: bool
    backup_message: str
    source_integrity: str
    source_fk_issues: list[dict[str, Any]]
    source_data: dict[str, list[dict[str, Any]]]
    source_counts: dict[str, int]
    audio_entries: list[AudioMigrationEntry]
    meeting_file_path_updates: list[dict[str, Any]]
    missing_audio_files: list[dict[str, Any]]
    duplicate_object_keys: list[str]
    target_db_configured: bool
    target_db_display: str
    target_db_connected: bool
    target_db_status: str
    target_existing_tables: list[str]
    target_missing_tables: list[str]
    target_counts: dict[str, int | None]
    target_existing_ids: dict[str, set[Any]]
    table_plans: dict[str, dict[str, int]]
    sequence_resets: list[dict[str, Any]]
    schema_warnings: list[str]
    storage_inspection_status: str
    storage_existing_keys: set[str] = field(default_factory=set)

    @property
    def has_blocking_source_issues(self) -> bool:
        return bool(
            self.source_integrity != 'ok'
            or self.source_fk_issues
            or self.missing_audio_files
            or self.duplicate_object_keys
        )


def redact_database_url(raw_url: str | None) -> str:
    """Return a display-safe URL/DSN string with password redacted."""
    cleaned = (raw_url or '').strip()
    if not cleaned:
        return '<unset>'
    if cleaned.startswith('sqlite'):
        return cleaned
    try:
        parts = urlsplit(cleaned)
        if not parts.scheme or not parts.netloc:
            return '<configured>'
        host_port = parts.hostname or ''
        if parts.port:
            host_port = f'{host_port}:{parts.port}'
        if parts.username:
            netloc = f'{parts.username}:***@{host_port}' if parts.password is not None else f'{parts.username}@{host_port}'
        else:
            netloc = host_port
        return urlunsplit((parts.scheme, netloc, parts.path, '', ''))
    except Exception:
        return '<redacted-url>'


def _extract_url_secrets(raw_url: str | None) -> tuple[str, ...]:
    cleaned = (raw_url or '').strip()
    if not cleaned:
        return ()
    secrets = [cleaned]
    try:
        parts = urlsplit(cleaned)
        if parts.password:
            secrets.append(parts.password)
    except Exception:
        pass
    return tuple(secrets)


def sanitize_error_text(exc: Exception, secrets: tuple[str, ...] = ()) -> str:
    """Strip any secrets or credentials from exception descriptions."""
    msg = str(exc)
    for secret in secrets:
        if secret:
            msg = msg.replace(secret, '***')
    if '://' in msg and '@' in msg:
        tokens = []
        for tok in msg.split():
            if '://' in tok and '@' in tok:
                tokens.append(redact_database_url(tok))
            else:
                tokens.append(tok)
        msg = ' '.join(tokens)
    return msg


def normalize_postgresql_url(raw_url: str | None) -> str:
    """Normalize PostgreSQL URLs to the psycopg v3 SQLAlchemy dialect."""
    cleaned = (raw_url or '').strip()
    if not cleaned:
        raise MigrationError('DATABASE_URL is not configured.')
    if cleaned.startswith('postgres://'):
        return f"postgresql+psycopg://{cleaned[len('postgres://'):]}"
    if cleaned.startswith('postgresql://'):
        return f"postgresql+psycopg://{cleaned[len('postgresql://'):]}"
    if cleaned.startswith('postgresql+psycopg://'):
        return cleaned
    raise MigrationError(
        f"Target DATABASE_URL must be PostgreSQL (got '{redact_database_url(cleaned)}')."
    )


def build_pg_engine_options() -> dict[str, Any]:
    """Conservative PostgreSQL engine options matching app.py conventions."""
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


def parse_sqlite_utc_timestamp(value: Any) -> datetime | None:
    """
    Convert SQLite timestamp string/datetime into a timezone-aware UTC datetime.
    Naive SQLite timestamps (generated via utc_now / datetime.utcnow) represent UTC.
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    raw = str(value).strip()
    if not raw:
        return None
    if raw.endswith('Z'):
        raw = f'{raw[:-1]}+00:00'

    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise MigrationError(f'Invalid SQLite timestamp value: {value!r}') from exc

    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def extract_source_basename(raw_path: str | None) -> str:
    """Extract filename from either Windows or POSIX paths stored in SQLite."""
    cleaned = (raw_path or '').strip()
    if not cleaned:
        return ''
    if '\\' in cleaned or (len(cleaned) >= 2 and cleaned[1] == ':'):
        return PureWindowsPath(cleaned).name
    return Path(cleaned).name


def get_audio_mime_type(path_or_name: str | Path) -> str:
    """Resolve expected MIME type for supported audio extensions."""
    suffix = Path(str(path_or_name)).suffix.lower()
    return AUDIO_MIMETYPES.get(suffix, 'application/octet-stream')


def open_sqlite_readonly(db_path: Path) -> sqlite3.Connection:
    """Open an existing SQLite database strictly in read-only mode."""
    resolved = db_path.resolve()
    if not resolved.is_file():
        raise MigrationError(f'SQLite database file not found: {resolved}')
    uri = f'file:{quote(str(resolved))}?mode=ro'
    conn = sqlite3.connect(uri, uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def find_latest_backup_db(backups_root: Path) -> Path | None:
    """Locate the newest phase3c backup database under backend/backups."""
    if not backups_root.is_dir():
        return None
    candidates = sorted(
        backups_root.glob('phase3c_pre_migration_*/meetings.db'),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return candidates[0] if candidates else None


def verify_backup_database(backup_db: Path | None, expected_counts: dict[str, int]) -> tuple[bool, str]:
    """
    Verify backup SQLite DB integrity and ensure table row counts match source SQLite.
    Returns (is_valid, human_message).
    """
    if backup_db is None:
        return False, 'No verified backup database found or provided (--backup-db).'

    resolved = backup_db.resolve()
    if not resolved.is_file():
        return False, f'Backup database file does not exist: {resolved}'

    try:
        conn = open_sqlite_readonly(resolved)
        try:
            integrity = [row[0] for row in conn.execute('PRAGMA integrity_check').fetchall()]
            if integrity != ['ok']:
                return False, f'Backup PRAGMA integrity_check failed: {integrity}'

            for table_name, src_count in expected_counts.items():
                exists = conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                    (table_name,),
                ).fetchone()
                if not exists:
                    return False, f"Backup database missing table '{table_name}'."
                b_count = conn.execute(f'SELECT COUNT(*) FROM "{table_name}"').fetchone()[0]
                if b_count != src_count:
                    return (
                        False,
                        f"Backup table '{table_name}' row count mismatch (backup={b_count}, source={src_count}).",
                    )
        finally:
            conn.close()
    except sqlite3.Error as exc:
        return False, f'Failed to inspect backup database: {exc}'

    return True, f'Verified backup OK ({resolved})'


def load_sqlite_source_snapshot(source_db: Path) -> tuple[str, list[dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    """Read source SQLite schema integrity, FK check, and all table rows strictly read-only."""
    conn = open_sqlite_readonly(source_db)
    try:
        conn.execute('PRAGMA foreign_keys=ON')
        integrity_rows = [row[0] for row in conn.execute('PRAGMA integrity_check').fetchall()]
        integrity = 'ok' if integrity_rows == ['ok'] else ', '.join(integrity_rows)
        fk_issues = [dict(row) for row in conn.execute('PRAGMA foreign_key_check').fetchall()]

        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        missing = [t for t in ALL_MIGRATED_TABLES if t not in tables]
        if missing:
            raise MigrationError(f'Source SQLite database missing required tables: {missing}')

        data = {
            'meetings': [dict(r) for r in conn.execute('SELECT * FROM meetings ORDER BY id ASC').fetchall()],
            'transcript_segments': [
                dict(r) for r in conn.execute('SELECT * FROM transcript_segments ORDER BY id ASC').fetchall()
            ],
            'summaries': [dict(r) for r in conn.execute('SELECT * FROM summaries ORDER BY id ASC').fetchall()],
            'action_items': [dict(r) for r in conn.execute('SELECT * FROM action_items ORDER BY id ASC').fetchall()],
            'schema_migrations': [
                dict(r) for r in conn.execute('SELECT * FROM schema_migrations ORDER BY version ASC').fetchall()
            ],
        }
        return integrity, fk_issues, data
    finally:
        conn.close()


def inspect_local_audio_inventory(
    uploads_dir: Path,
    meetings: list[dict[str, Any]],
) -> tuple[list[AudioMigrationEntry], list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    """
    Reconcile all meetings and physical audio files under uploads_dir.
    - Referenced files map to `meetings/<filename>`.
    - Unreferenced physical audio files map to `archive/<filename>`.
    - Detects missing referenced files and duplicate target object keys.
    """
    uploads_root = uploads_dir.resolve()
    if not uploads_root.is_dir():
        raise MigrationError(f'Uploads directory does not exist: {uploads_root}')

    physical_files = {
        p.name: p
        for p in sorted(uploads_root.iterdir(), key=lambda item: item.name)
        if p.is_file() and p.name != '.gitkeep'
    }

    referenced_map: dict[str, list[int]] = {}
    missing_audio_files: list[dict[str, Any]] = []
    meeting_file_path_updates: list[dict[str, Any]] = []

    for meeting in meetings:
        meeting_id = meeting['id']
        raw_path = meeting.get('file_path') or ''
        basename = extract_source_basename(raw_path)
        if not basename:
            missing_audio_files.append({
                'meeting_id': meeting_id,
                'expected_filename': '',
                'source_file_path': raw_path,
                'reason': 'Empty file_path in meeting row.',
            })
            continue

        physical = physical_files.get(basename)
        if physical is None:
            missing_audio_files.append({
                'meeting_id': meeting_id,
                'expected_filename': basename,
                'source_file_path': raw_path,
                'reason': 'Referenced audio file does not exist in uploads directory.',
            })
            continue

        target_key = validate_object_key(f'meetings/{basename}')
        referenced_map.setdefault(basename, []).append(meeting_id)
        meeting_file_path_updates.append({
            'meeting_id': meeting_id,
            'current_file_path': raw_path,
            'target_file_path': target_key,
            'changed': raw_path != target_key,
        })

    entries: list[AudioMigrationEntry] = []
    seen_keys: dict[str, list[str]] = {}

    for filename, physical in physical_files.items():
        meeting_ids = referenced_map.get(filename, [])
        is_referenced = bool(meeting_ids)
        prefix = 'meetings' if is_referenced else 'archive'
        object_key = validate_object_key(f'{prefix}/{filename}')
        seen_keys.setdefault(object_key, []).append(filename)

        entries.append(
            AudioMigrationEntry(
                local_path=physical,
                filename=filename,
                size_bytes=physical.stat().st_size,
                mime_type=get_audio_mime_type(physical),
                object_key=object_key,
                is_referenced=is_referenced,
                meeting_ids=meeting_ids,
            )
        )

    # Also catch duplicate object keys across multiple meetings sharing one filename if unsafe,
    # or identical normalized keys from any source.
    duplicate_object_keys = sorted(
        key for key, sources in seen_keys.items() if len(sources) > 1
    )
    for filename, mids in referenced_map.items():
        if len(mids) > 1:
            key = f'meetings/{filename}'
            if key not in duplicate_object_keys:
                duplicate_object_keys.append(key)

    return entries, meeting_file_path_updates, missing_audio_files, duplicate_object_keys


def build_sequence_reset_operations(source_data: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Build deterministic PostgreSQL serial sequence reset operations for all serial-ID tables."""
    ops: list[dict[str, Any]] = []
    for table_name in SERIAL_PK_TABLES:
        rows = source_data.get(table_name, [])
        if rows:
            max_id = max(int(row['id']) for row in rows)
            setval_value = max_id
            is_called = True
            next_id = max_id + 1
        else:
            max_id = 0
            setval_value = 1
            is_called = False
            next_id = 1

        sql = (
            f"SELECT setval(pg_get_serial_sequence('{table_name}', 'id'), "
            f"COALESCE((SELECT MAX(id) FROM {table_name}), 1), "
            f"(SELECT COUNT(*) > 0 FROM {table_name}));"
        )
        ops.append({
            'table': table_name,
            'source_max_id': max_id,
            'target_setval': setval_value,
            'is_called': is_called,
            'next_auto_id': next_id,
            'sql': sql,
        })
    return ops


def inspect_target_postgres_readonly(
    raw_database_url: str | None,
    source_data: dict[str, list[dict[str, Any]]],
    engine=None,
) -> dict[str, Any]:
    """
    Strictly read-only inspection of target PostgreSQL connectivity, tables, counts, and existing IDs.
    Accepts optional pre-built SQLAlchemy Engine for unit testing.
    """
    cleaned = (raw_database_url or '').strip()
    if not cleaned and engine is None:
        return {
            'configured': False,
            'display_url': '<unset>',
            'connected': False,
            'status': 'DATABASE_URL not set (skipping live PostgreSQL inspection)',
            'existing_tables': [],
            'missing_tables': list(ALL_MIGRATED_TABLES),
            'counts': {t: None for t in ALL_MIGRATED_TABLES},
            'existing_ids': {t: set() for t in ALL_MIGRATED_TABLES},
            'warnings': ['DATABASE_URL is not configured; target PostgreSQL connection was not tested.'],
        }

    if engine is None:
        if cleaned.startswith('sqlite'):
            return {
                'configured': False,
                'display_url': redact_database_url(cleaned),
                'connected': False,
                'status': f'DATABASE_URL currently points to SQLite ({redact_database_url(cleaned)}); Supabase PostgreSQL inspection skipped',
                'existing_tables': [],
                'missing_tables': list(ALL_MIGRATED_TABLES),
                'counts': {t: None for t in ALL_MIGRATED_TABLES},
                'existing_ids': {t: set() for t in ALL_MIGRATED_TABLES},
                'warnings': ['DATABASE_URL points to local SQLite rather than Supabase PostgreSQL.'],
            }
        pg_url = normalize_postgresql_url(cleaned)
        display_url = redact_database_url(pg_url)
        created_engine = create_engine(pg_url, **build_pg_engine_options())
    else:
        pg_url = str(engine.url)
        display_url = redact_database_url(pg_url)
        created_engine = engine

    existing_tables: list[str] = []
    missing_tables: list[str] = []
    counts: dict[str, int | None] = {}
    existing_ids: dict[str, set[Any]] = {}
    warnings: list[str] = []

    try:
        with created_engine.connect() as conn:
            conn.execute(text('SELECT 1'))
            insp = inspect(conn)
            all_target_tables = set(insp.get_table_names())
            for table_name in ALL_MIGRATED_TABLES:
                if table_name in all_target_tables:
                    existing_tables.append(table_name)
                    counts[table_name] = int(conn.execute(text(f'SELECT COUNT(*) FROM {table_name}')).scalar_one())
                    pk_col = 'version' if table_name == 'schema_migrations' else 'id'
                    id_rows = conn.execute(text(f'SELECT {pk_col} FROM {table_name}')).fetchall()
                    existing_ids[table_name] = {row[0] for row in id_rows}
                else:
                    missing_tables.append(table_name)
                    counts[table_name] = None
                    existing_ids[table_name] = set()

            if missing_tables:
                warnings.append(
                    f'Target PostgreSQL is missing tables {missing_tables}; --execute will initialize schema before upserting.'
                )

            # Check unique (meeting_id, summary_type) conflicts if summaries table exists
            if 'summaries' in existing_tables and source_data.get('summaries'):
                target_pairs = conn.execute(
                    text('SELECT id, meeting_id, summary_type FROM summaries')
                ).fetchall()
                pair_to_id = {(row[1], row[2]): row[0] for row in target_pairs}
                for row in source_data['summaries']:
                    key = (row['meeting_id'], row['summary_type'])
                    if key in pair_to_id and pair_to_id[key] != row['id']:
                        warnings.append(
                            f'Unique constraint conflict on summaries(meeting_id={key[0]}, summary_type={key[1]}): '
                            f'target has id={pair_to_id[key]}, source has id={row["id"]}.'
                        )

        status_msg = (
            f'Connected cleanly (read-only) to {display_url}; '
            f'{len(existing_tables)}/{len(ALL_MIGRATED_TABLES)} target tables present.'
        )
        return {
            'configured': True,
            'display_url': display_url,
            'connected': True,
            'status': status_msg,
            'existing_tables': existing_tables,
            'missing_tables': missing_tables,
            'counts': counts,
            'existing_ids': existing_ids,
            'warnings': warnings,
        }
    except Exception as exc:
        safe_err = sanitize_error_text(exc, _extract_url_secrets(cleaned))
        return {
            'configured': True,
            'display_url': display_url,
            'connected': False,
            'status': f'PostgreSQL read-only connection check failed: {safe_err}',
            'existing_tables': [],
            'missing_tables': list(ALL_MIGRATED_TABLES),
            'counts': {t: None for t in ALL_MIGRATED_TABLES},
            'existing_ids': {t: set() for t in ALL_MIGRATED_TABLES},
            'warnings': [f'PostgreSQL connection failed: {safe_err}'],
        }
    finally:
        if engine is None:
            created_engine.dispose()


def compute_table_plans(
    source_data: dict[str, list[dict[str, Any]]],
    existing_ids: dict[str, set[Any]],
) -> dict[str, dict[str, int]]:
    """Calculate planned inserts, updates, and skips per table."""
    plans: dict[str, dict[str, int]] = {}
    for table_name in ALL_MIGRATED_TABLES:
        pk_col = 'version' if table_name == 'schema_migrations' else 'id'
        rows = source_data.get(table_name, [])
        existing = existing_ids.get(table_name, set())

        if table_name == 'schema_migrations':
            inserts = sum(1 for r in rows if r[pk_col] not in existing)
            skips = sum(1 for r in rows if r[pk_col] in existing)
            updates = 0
        else:
            inserts = sum(1 for r in rows if r[pk_col] not in existing)
            updates = sum(1 for r in rows if r[pk_col] in existing)
            skips = 0

        plans[table_name] = {
            'source_count': len(rows),
            'planned_inserts': inserts,
            'planned_updates': updates,
            'planned_skips': skips,
        }
    return plans


def build_migration_plan(
    *,
    source_db: Path,
    uploads_dir: Path,
    backup_db: Path | None = None,
    backups_root: Path | None = None,
    database_url: str | None = None,
    supabase_url: str | None = None,
    supabase_service_role_key: str | None = None,
    bucket: str = DEFAULT_STORAGE_BUCKET,
    pg_engine=None,
    http_client=None,
) -> MigrationPlan:
    """Inspect local source SQLite, backup DB, uploads directory, and read-only cloud targets."""
    source_integrity, source_fk_issues, source_data = load_sqlite_source_snapshot(source_db)
    source_counts = {table: len(source_data[table]) for table in ALL_MIGRATED_TABLES}

    resolved_backup = backup_db if backup_db is not None else find_latest_backup_db(backups_root or (BACKEND_DIR / 'backups'))
    backup_verified, backup_message = verify_backup_database(resolved_backup, source_counts)

    audio_entries, file_path_updates, missing_audio_files, duplicate_object_keys = inspect_local_audio_inventory(
        uploads_dir,
        source_data['meetings'],
    )

    pg_info = inspect_target_postgres_readonly(database_url, source_data, engine=pg_engine)
    table_plans = compute_table_plans(source_data, pg_info['existing_ids'])
    sequence_resets = build_sequence_reset_operations(source_data)

    schema_warnings = list(pg_info['warnings'])
    if source_integrity != 'ok':
        schema_warnings.append(f'Source SQLite integrity check returned: {source_integrity}')
    if source_fk_issues:
        schema_warnings.append(f'Source SQLite foreign_key_check found {len(source_fk_issues)} issue(s).')
    if missing_audio_files:
        schema_warnings.append(f'{len(missing_audio_files)} referenced audio file(s) missing from uploads directory.')
    if duplicate_object_keys:
        schema_warnings.append(f'Duplicate target object keys detected: {duplicate_object_keys}')

    storage_existing_keys: set[str] = set()
    supa_url = (supabase_url or os.getenv('SUPABASE_URL', '')).strip()
    supa_key = (supabase_service_role_key or os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')).strip()
    if supa_url and supa_key and not supa_key.startswith('your_'):
        try:
            storage = SupabaseAudioStorage(
                supabase_url=supa_url,
                service_role_key=supa_key,
                bucket=bucket or DEFAULT_STORAGE_BUCKET,
                http_client=http_client,
            )
            for entry in audio_entries:
                if storage.exists(entry.object_key):
                    storage_existing_keys.add(entry.object_key)
            storage_status = (
                f'Inspected bucket "{bucket}" read-only via HEAD: '
                f'{len(storage_existing_keys)}/{len(audio_entries)} object(s) already present.'
            )
        except Exception as exc:
            storage_status = f'Supabase Storage read-only inspection failed: {sanitize_error_text(exc, (supa_key,))}'
            schema_warnings.append(storage_status)
    else:
        storage_status = 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set (skipping live Storage HEAD check)'

    return MigrationPlan(
        source_db=source_db.resolve(),
        uploads_dir=uploads_dir.resolve(),
        backup_db=resolved_backup.resolve() if resolved_backup else None,
        backup_verified=backup_verified,
        backup_message=backup_message,
        source_integrity=source_integrity,
        source_fk_issues=source_fk_issues,
        source_data=source_data,
        source_counts=source_counts,
        audio_entries=audio_entries,
        meeting_file_path_updates=file_path_updates,
        missing_audio_files=missing_audio_files,
        duplicate_object_keys=duplicate_object_keys,
        target_db_configured=pg_info['configured'],
        target_db_display=pg_info['display_url'],
        target_db_connected=pg_info['connected'],
        target_db_status=pg_info['status'],
        target_existing_tables=pg_info['existing_tables'],
        target_missing_tables=pg_info['missing_tables'],
        target_counts=pg_info['counts'],
        target_existing_ids=pg_info['existing_ids'],
        table_plans=table_plans,
        sequence_resets=sequence_resets,
        schema_warnings=schema_warnings,
        storage_inspection_status=storage_status,
        storage_existing_keys=storage_existing_keys,
    )


def _ensure_postgres_schema(conn) -> None:
    """Create tables and composite indexes idempotently on target PostgreSQL."""
    db.metadata.create_all(bind=conn)
    conn.execute(text(SCHEMA_MIGRATIONS_DDL))
    for stmt in COMPOSITE_INDEX_STATEMENTS:
        conn.execute(text(stmt))


def _verify_uploaded_object_size(
    storage: SupabaseAudioStorage,
    object_key: str,
    expected_size: int,
) -> int:
    """Verify an object exists in Supabase Storage and matches the exact local byte length."""
    encoded_key = storage._encode_key(object_key)
    url = f'{storage.supabase_url}/storage/v1/object/{storage.bucket}/{encoded_key}'
    head_resp = storage._request('HEAD', url, headers=storage._auth_headers())
    if head_resp.status_code != 200:
        raise MigrationError(
            f"Uploaded storage object verification failed for '{object_key}' (HEAD status={head_resp.status_code})."
        )

    content_len = head_resp.headers.get('Content-Length') or head_resp.headers.get('content-length')
    if content_len is not None and str(content_len).isdigit():
        actual_size = int(content_len)
    else:
        _, remote_bytes = storage.read_bytes(object_key)
        actual_size = len(remote_bytes)

    if actual_size != expected_size:
        raise MigrationError(
            f"Uploaded size mismatch for '{object_key}': expected {expected_size} bytes, got {actual_size}."
        )
    return actual_size


def _build_meeting_row_payload(row: dict[str, Any], target_file_path: str) -> dict[str, Any]:
    return {
        'id': int(row['id']),
        'filename': row['filename'],
        'file_path': target_file_path,
        'transcript': row.get('transcript'),
        'summary': row.get('summary'),
        'summary_type': row.get('summary_type') or 'executive',
        'language': row.get('language'),
        'duration': row.get('duration'),
        'created_at': parse_sqlite_utc_timestamp(row.get('created_at')),
        'status': row.get('status') or 'uploaded',
    }


def _build_segment_row_payload(row: dict[str, Any]) -> dict[str, Any]:
    return {
        'id': int(row['id']),
        'meeting_id': int(row['meeting_id']),
        'segment_order': int(row['segment_order']),
        'start_time': float(row['start_time']),
        'end_time': float(row['end_time']),
        'text': row['text'],
    }


def _build_summary_row_payload(row: dict[str, Any]) -> dict[str, Any]:
    return {
        'id': int(row['id']),
        'meeting_id': int(row['meeting_id']),
        'summary_type': row.get('summary_type') or 'executive',
        'content_markdown': row['content_markdown'],
        'structured_json': row.get('structured_json'),
        'model_name': row.get('model_name'),
        'created_at': parse_sqlite_utc_timestamp(row.get('created_at')),
        'updated_at': parse_sqlite_utc_timestamp(row.get('updated_at')),
    }


def _build_action_item_row_payload(row: dict[str, Any]) -> dict[str, Any]:
    return {
        'id': int(row['id']),
        'meeting_id': int(row['meeting_id']),
        'item_order': int(row['item_order']),
        'description': row['description'],
        'assignee': row.get('assignee') or 'TBD',
        'priority': (row.get('priority') or 'medium').lower(),
        'deadline': row.get('deadline') or 'TBD',
        'is_completed': bool(row['is_completed']),
        'created_at': parse_sqlite_utc_timestamp(row.get('created_at')),
        'updated_at': parse_sqlite_utc_timestamp(row.get('updated_at')),
    }


def upsert_rows_to_postgres(conn, plan: MigrationPlan, file_path_by_meeting_id: dict[int, str]) -> None:
    """Perform FK-ordered idempotent upserts into PostgreSQL within an active transaction."""
    table_specs = [
        (
            Meeting.__table__,
            [_build_meeting_row_payload(r, file_path_by_meeting_id[int(r['id'])]) for r in plan.source_data['meetings']],
            'id',
            ('filename', 'file_path', 'transcript', 'summary', 'summary_type', 'language', 'duration', 'created_at', 'status'),
        ),
        (
            TranscriptSegment.__table__,
            [_build_segment_row_payload(r) for r in plan.source_data['transcript_segments']],
            'id',
            ('meeting_id', 'segment_order', 'start_time', 'end_time', 'text'),
        ),
        (
            MeetingSummary.__table__,
            [_build_summary_row_payload(r) for r in plan.source_data['summaries']],
            'id',
            ('meeting_id', 'summary_type', 'content_markdown', 'structured_json', 'model_name', 'created_at', 'updated_at'),
        ),
        (
            ActionItem.__table__,
            [_build_action_item_row_payload(r) for r in plan.source_data['action_items']],
            'id',
            ('meeting_id', 'item_order', 'description', 'assignee', 'priority', 'deadline', 'is_completed', 'created_at', 'updated_at'),
        ),
    ]

    for table, rows, pk_col, update_cols in table_specs:
        if not rows:
            continue
        stmt = pg_insert(table).values(rows)
        stmt = stmt.on_conflict_do_update(
            index_elements=[pk_col],
            set_={col: getattr(stmt.excluded, col) for col in update_cols},
        )
        conn.execute(stmt)

    for mig in plan.source_data['schema_migrations']:
        conn.execute(
            text(
                'INSERT INTO schema_migrations (version, applied_at) VALUES (:version, :applied_at) '
                'ON CONFLICT (version) DO NOTHING'
            ),
            {'version': mig['version'], 'applied_at': mig['applied_at']},
        )


def reset_postgres_sequences(conn, sequence_ops: list[dict[str, Any]]) -> None:
    """Reset PostgreSQL serial sequences after inserting preserved primary keys."""
    for op in sequence_ops:
        conn.execute(text(op['sql'].rstrip(';')))


def verify_postgres_migration(conn, plan: MigrationPlan) -> dict[str, Any]:
    """Verify row counts, preserved primary keys, and foreign-key integrity on target PostgreSQL."""
    verified_counts: dict[str, int] = {}
    for table_name in ALL_MIGRATED_TABLES:
        count_val = int(conn.execute(text(f'SELECT COUNT(*) FROM {table_name}')).scalar_one())
        verified_counts[table_name] = count_val
        expected = plan.source_counts[table_name]
        if count_val < expected:
            raise MigrationError(
                f"Target PostgreSQL table '{table_name}' has fewer rows than source ({count_val} < {expected})."
            )

    for child_table in ('transcript_segments', 'summaries', 'action_items'):
        orphan_count = int(
            conn.execute(
                text(
                    f'SELECT COUNT(*) FROM {child_table} c '
                    'LEFT JOIN meetings m ON c.meeting_id = m.id '
                    'WHERE m.id IS NULL'
                )
            ).scalar_one()
        )
        if orphan_count != 0:
            raise MigrationError(f"Foreign key integrity failure: {orphan_count} orphan row(s) in '{child_table}'.")

    return verified_counts


def execute_migration(
    plan: MigrationPlan,
    *,
    execute: bool = False,
    database_url: str | None = None,
    supabase_url: str | None = None,
    supabase_service_role_key: str | None = None,
    bucket: str = DEFAULT_STORAGE_BUCKET,
    pg_engine=None,
    http_client=None,
) -> dict[str, Any]:
    """Execute only after backup, source, and fresh target checks pass."""
    if not execute:
        raise MigrationError(
            'Refusing execution: explicit execute=True (--execute) is required.'
        )

    if not plan.backup_verified:
        raise MigrationError(
            f'Refusing execution: source backup verification failed ({plan.backup_message}).'
        )

    if plan.has_blocking_source_issues:
        raise MigrationError(
            f'Refusing execution due to source validation errors: {"; ".join(plan.schema_warnings)}'
        )

    owns_engine = pg_engine is None
    if owns_engine:
        pg_url = normalize_postgresql_url(
            database_url or os.getenv('DATABASE_URL')
        )
        engine = create_engine(pg_url, **build_pg_engine_options())
    else:
        engine = pg_engine

    try:
        # Real SQLAlchemy engines must pass a fresh read-only target inspection
        # before Storage or PostgreSQL writes. The fake engine used by unit
        # tests has no connect() method and is intentionally excluded.
        if hasattr(engine, 'connect'):
            fresh = inspect_target_postgres_readonly(
                database_url or os.getenv('DATABASE_URL', ''),
                plan.source_data,
                engine=engine,
            )

            if not fresh.get('configured') or not fresh.get('connected'):
                raise MigrationError(
                    'Refusing execution: fresh PostgreSQL target inspection failed: '
                    + str(fresh.get('status', 'unknown inspection error'))
                )

            expected_tables = set(plan.target_existing_tables)
            actual_tables = set(fresh.get('existing_tables', []))
            if actual_tables != expected_tables:
                raise MigrationError(
                    'Refusing execution: PostgreSQL target tables changed since dry-run. '
                    f'Expected {sorted(expected_tables)}, found {sorted(actual_tables)}.'
                )

            for table in ALL_MIGRATED_TABLES:
                expected_count = plan.target_counts.get(table)
                actual_count = fresh.get('counts', {}).get(table)
                if actual_count != expected_count:
                    raise MigrationError(
                        f'Refusing execution: target row count changed for {table}. '
                        f'Expected {expected_count}, found {actual_count}.'
                    )

                expected_ids = set(plan.target_existing_ids.get(table, set()))
                actual_ids = set(fresh.get('existing_ids', {}).get(table, set()))
                if actual_ids != expected_ids:
                    raise MigrationError(
                        f'Refusing execution: target primary keys changed for {table}.'
                    )

        # No Storage client is created and no audio is uploaded until the
        # fresh target inspection above has passed.
        supa_url = (supabase_url or os.getenv('SUPABASE_URL', '')).strip()
        supa_key = (
            supabase_service_role_key
            or os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')
        ).strip()
        storage = SupabaseAudioStorage(
            supabase_url=supa_url,
            service_role_key=supa_key,
            bucket=bucket or DEFAULT_STORAGE_BUCKET,
            http_client=http_client,
        )

        uploaded_objects: list[dict[str, Any]] = []
        for entry in plan.audio_entries:
            local_bytes = entry.local_path.read_bytes()
            if (
                entry.object_key in plan.storage_existing_keys
                or storage.exists(entry.object_key)
            ):
                verified_size = _verify_uploaded_object_size(
                    storage, entry.object_key, entry.size_bytes
                )
                uploaded_objects.append({
                    'object_key': entry.object_key,
                    'size_bytes': verified_size,
                    'action': 'skipped_existing_verified',
                })
            else:
                storage.upload_bytes(
                    entry.object_key,
                    local_bytes,
                    content_type=entry.mime_type,
                )
                verified_size = _verify_uploaded_object_size(
                    storage, entry.object_key, entry.size_bytes
                )
                uploaded_objects.append({
                    'object_key': entry.object_key,
                    'size_bytes': verified_size,
                    'action': 'uploaded_and_verified',
                })

        file_path_by_meeting_id = {
            int(item['meeting_id']): item['target_file_path']
            for item in plan.meeting_file_path_updates
        }

        with engine.begin() as conn:
            _ensure_postgres_schema(conn)
            upsert_rows_to_postgres(conn, plan, file_path_by_meeting_id)
            reset_postgres_sequences(conn, plan.sequence_resets)
            verified_counts = verify_postgres_migration(conn, plan)

        return {
            'executed': True,
            'uploaded_objects': uploaded_objects,
            'verified_counts': verified_counts,
            'sequences_reset': [op['table'] for op in plan.sequence_resets],
        }
    finally:
        if owns_engine:
            engine.dispose()

def format_dry_run_report(plan: MigrationPlan, bucket: str) -> str:
    """Format a deterministic, secret-free human-readable dry-run audit report."""
    lines = [
        '============================================================',
        'PHASE 3C DRY-RUN MIGRATION AUDIT (READ-ONLY — ZERO WRITES)',
        '============================================================',
        f'Source SQLite DB       : {plan.source_db}',
        f'Source Integrity Check : {plan.source_integrity}',
        f'Source FK Check Issues : {len(plan.source_fk_issues)}',
        f'Uploads Directory      : {plan.uploads_dir}',
        f'Backup DB Verification : {plan.backup_message}',
        '',
        '--- 1. Source SQLite Row Counts ---',
    ]
    for table_name in ALL_MIGRATED_TABLES:
        lines.append(f'  {table_name:<22}: {plan.source_counts[table_name]}')
    meeting_ids = [m['id'] for m in plan.source_data['meetings']]
    lines.append(f'  Exact meeting IDs     : {meeting_ids}')
    lines.append('  schema_migrations rows:')
    for mig in plan.source_data['schema_migrations']:
        lines.append(f"    - {mig['version']} (applied_at={mig['applied_at']})")

    lines.extend([
        '',
        '--- 2. Target PostgreSQL Inspection (Read-Only) ---',
        f'  Target DB Status      : {plan.target_db_status}',
        f'  Existing Tables       : {plan.target_existing_tables}',
        f'  Missing Tables        : {plan.target_missing_tables}',
        '  Existing Target Counts:',
    ])
    for table_name in ALL_MIGRATED_TABLES:
        cnt = plan.target_counts.get(table_name)
        lines.append(f'    {table_name:<20}: {cnt if cnt is not None else "N/A (not inspected / table missing)"}')

    lines.extend(['', '--- 3. Planned PostgreSQL Upserts ---'])
    for table_name in ALL_MIGRATED_TABLES:
        tp = plan.table_plans[table_name]
        lines.append(
            f'  {table_name:<22}: source={tp["source_count"]}, '
            f'insert={tp["planned_inserts"]}, update={tp["planned_updates"]}, skip={tp["planned_skips"]}'
        )

    lines.extend([
        '',
        f'--- 4. Planned Audio Storage Migration (Bucket: {bucket}) ---',
        f'  Storage Inspection    : {plan.storage_inspection_status}',
        f'  Total Audio Files     : {len(plan.audio_entries)} '
        f'({sum(1 for e in plan.audio_entries if e.is_referenced)} referenced, '
        f'{sum(1 for e in plan.audio_entries if not e.is_referenced)} unreferenced/orphaned)',
    ])
    for entry in plan.audio_entries:
        kind = f'REFERENCED (meeting_ids={entry.meeting_ids})' if entry.is_referenced else 'ORPHANED -> ARCHIVE'
        lines.append(
            f'  [{kind}] {entry.filename} -> {entry.object_key} '
            f'({entry.size_bytes} bytes, {entry.mime_type})'
        )

    lines.extend(['', '--- 5. Planned meeting.file_path Updates (PostgreSQL target only) ---'])
    for upd in plan.meeting_file_path_updates:
        lines.append(
            f'  meeting_id={upd["meeting_id"]}: "{upd["current_file_path"]}" -> "{upd["target_file_path"]}"'
        )

    lines.extend(['', '--- 6. Planned PostgreSQL Sequence Resets ---'])
    for op in plan.sequence_resets:
        lines.append(
            f'  {op["table"]}.id: source_max={op["source_max_id"]}, '
            f'setval=({op["target_setval"]}, is_called={op["is_called"]}), next_id={op["next_auto_id"]}'
        )
        lines.append(f'    SQL: {op["sql"]}')

    lines.extend(['', '--- 7. Schema / Compatibility Warnings & Validation ---'])
    if plan.schema_warnings:
        for warning in plan.schema_warnings:
            lines.append(f'  WARNING: {warning}')
    else:
        lines.append('  None detected.')

    lines.append('============================================================')
    lines.append('DRY-RUN COMPLETE: No PostgreSQL or Supabase Storage writes occurred.')
    return '\n'.join(lines)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description='Migrate Meeting Summarizer SQLite DB and local audio files to Supabase PostgreSQL + Storage.'
    )
    parser.add_argument(
        '--source-db',
        type=Path,
        default=BACKEND_DIR / 'instance' / 'meetings.db',
        help='Path to source SQLite database (opened strictly read-only).',
    )
    parser.add_argument(
        '--uploads-dir',
        type=Path,
        default=BACKEND_DIR / 'uploads',
        help='Path to local audio uploads directory.',
    )
    parser.add_argument(
        '--backup-db',
        type=Path,
        default=None,
        help='Optional path to verified backup SQLite database (auto-discovers latest under backend/backups if omitted).',
    )
    parser.add_argument(
        '--database-url',
        default=None,
        help='Target PostgreSQL DATABASE_URL (falls back to DATABASE_URL env var).',
    )
    parser.add_argument(
        '--bucket',
        default=os.getenv('SUPABASE_STORAGE_BUCKET', DEFAULT_STORAGE_BUCKET),
        help='Target private Supabase Storage bucket name.',
    )
    parser.add_argument(
        '--dry-run',
        action='store_true',
        help='Run read-only migration audit without modifying PostgreSQL or Storage (default).',
    )
    parser.add_argument(
        '--execute',
        action='store_true',
        help='Explicitly execute live PostgreSQL and Supabase Storage migration.',
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.dry_run and args.execute:
        print('ERROR: Cannot combine --dry-run and --execute.', file=sys.stderr)
        return 2

    db_url = args.database_url if args.database_url is not None else os.getenv('DATABASE_URL', '')

    try:
        plan = build_migration_plan(
            source_db=args.source_db,
            uploads_dir=args.uploads_dir,
            backup_db=args.backup_db,
            database_url=db_url,
            bucket=args.bucket,
        )
        if not args.execute:
            print(format_dry_run_report(plan, bucket=args.bucket))
            return 1 if plan.has_blocking_source_issues else 0

        result = execute_migration(
            plan,
            execute=True,
            database_url=db_url,
            bucket=args.bucket,
        )
        print(f'Migration executed successfully: {result}')
        return 0
    except Exception as exc:
        safe_msg = sanitize_error_text(
            exc,
            (*_extract_url_secrets(db_url), os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')),
        )
        print(f'ERROR: {safe_msg}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
