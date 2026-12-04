import contextlib
import io
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from sqlalchemy.dialects import postgresql

BACKEND_DIR = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = BACKEND_DIR / 'scripts'
for path_entry in (BACKEND_DIR, SCRIPTS_DIR):
    if str(path_entry) not in sys.path:
        sys.path.insert(0, str(path_entry))

import migrate_sqlite_to_supabase as mig  # noqa: E402
from models import ActionItem, Meeting, MeetingSummary, TranscriptSegment  # noqa: E402


def _create_sample_sqlite_db(db_path: Path, uploads_dir: Path, *, corrupt_backup: bool = False) -> dict:
    """Create a realistic sample SQLite DB mirroring production tables and edge cases."""
    uploads_dir.mkdir(parents=True, exist_ok=True)
    (uploads_dir / '.gitkeep').write_text('keep', encoding='utf-8')

    ref_m4a = uploads_dir / 'aaa111_Sync.m4a'
    ref_m4a.write_bytes(b'\x00\x00\x00\x18ftypM4A mock-sync-audio')

    ref_mp3 = uploads_dir / 'bbb222_Quote.mp3'
    ref_mp3.write_bytes(b'ID3\x04\x00\x00mock-quote-mp3')

    orphan_m4a = uploads_dir / 'ccc333_Orphan.m4a'
    orphan_m4a.write_bytes(b'\x00\x00\x00\x18ftypM4A orphan-audio')

    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(
            """
            CREATE TABLE meetings (
                id INTEGER PRIMARY KEY,
                filename VARCHAR(255) NOT NULL,
                file_path VARCHAR(512) NOT NULL,
                transcript TEXT,
                summary TEXT,
                created_at DATETIME,
                status VARCHAR(50),
                language VARCHAR(32),
                duration FLOAT,
                summary_type VARCHAR(32) DEFAULT 'executive'
            );
            CREATE TABLE transcript_segments (
                id INTEGER PRIMARY KEY,
                meeting_id INTEGER NOT NULL,
                segment_order INTEGER NOT NULL,
                start_time FLOAT NOT NULL,
                end_time FLOAT NOT NULL,
                text TEXT NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
            );
            CREATE TABLE summaries (
                id INTEGER PRIMARY KEY,
                meeting_id INTEGER NOT NULL,
                summary_type VARCHAR(32) NOT NULL,
                content_markdown TEXT NOT NULL,
                structured_json TEXT,
                model_name VARCHAR(120),
                created_at DATETIME,
                updated_at DATETIME,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
            );
            CREATE TABLE action_items (
                id INTEGER PRIMARY KEY,
                meeting_id INTEGER NOT NULL,
                item_order INTEGER NOT NULL,
                description TEXT NOT NULL,
                is_completed BOOLEAN NOT NULL,
                created_at DATETIME,
                updated_at DATETIME,
                assignee VARCHAR(120) NOT NULL DEFAULT 'TBD',
                priority VARCHAR(20) NOT NULL DEFAULT 'medium',
                deadline VARCHAR(120) NOT NULL DEFAULT 'TBD',
                FOREIGN KEY(meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
            );
            CREATE TABLE schema_migrations (
                version VARCHAR(64) PRIMARY KEY,
                applied_at TEXT NOT NULL
            );
            """
        )

        # Preserve sparse IDs (1 and 6)
        conn.execute(
            """
            INSERT INTO meetings (id, filename, file_path, transcript, summary, created_at, status, language, duration, summary_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                1,
                'Sync.m4a',
                rf'C:\Users\HP\Meeting Summarizer\backend\uploads\{ref_m4a.name}',
                'Hello world transcript.',
                '## Executive Summary\nSynced.',
                '2026-08-22 05:18:23.840239',
                'completed',
                'en',
                12.5,
                'executive',
            ),
        )
        conn.execute(
            """
            INSERT INTO meetings (id, filename, file_path, transcript, summary, created_at, status, language, duration, summary_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                6,
                'Quote.mp3',
                str(ref_mp3),
                'Quote transcript.',
                '## Executive Summary\nQuoted.',
                '2026-08-22 10:15:30.615938',
                'completed',
                None,
                None,
                'executive',
            ),
        )
        conn.execute(
            """
            INSERT INTO transcript_segments (id, meeting_id, segment_order, start_time, end_time, text)
            VALUES (9, 6, 0, 0.0, 2.5, 'Quote transcript.')
            """
        )
        conn.execute(
            """
            INSERT INTO summaries (id, meeting_id, summary_type, content_markdown, structured_json, model_name, created_at, updated_at)
            VALUES (4, 1, 'executive', '## Executive Summary\nSynced.', NULL, 'openai/gpt-oss-120b', '2026-11-25 16:44:33.115768', '2026-11-25 16:44:33.115768')
            """
        )
        conn.execute(
            """
            INSERT INTO action_items (id, meeting_id, item_order, description, is_completed, created_at, updated_at, assignee, priority, deadline)
            VALUES (7, 1, 0, 'Ship Stage 1', 0, '2026-11-25 16:25:07.839841', '2026-11-25 16:44:33.105059', 'Mira', 'high', '2026-11-30')
            """
        )
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES ('phase1a_backfill_action_items_v1', '2026-11-25T16:25:07.850808+00:00')"
        )
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES ('phase1b_backfill_summaries_and_task_meta_v1', '2026-11-25T16:44:33.119976+00:00')"
        )
        conn.commit()
    finally:
        conn.close()

    return {
        'ref_m4a': ref_m4a,
        'ref_mp3': ref_mp3,
        'orphan_m4a': orphan_m4a,
    }


def _create_valid_backup(src_db: Path, backup_db: Path) -> None:
    backup_db.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(str(src_db))
    dst = sqlite3.connect(str(backup_db))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


class _FakeBeginConn:
    """Recording connection that captures compiled PostgreSQL SQL and scalar verification counts."""

    def __init__(self, verified_counts: dict[str, int]):
        self.executed: list[tuple[str, dict]] = []
        self.verified_counts = verified_counts

    def execute(self, stmt, params=None):
        if isinstance(stmt, str):
            sql_text = stmt
        else:
            sql_text = str(stmt.compile(dialect=postgresql.dialect()))
        self.executed.append((sql_text, params or {}))

        class _Result:
            def __init__(self, scalar_val=0):
                self._val = scalar_val

            def scalar_one(self):
                return self._val

        lower_sql = sql_text.lower()
        if 'left join meetings' in lower_sql:
            return _Result(0)
        if 'select count(*) from ' in lower_sql:
            for tbl, count_val in self.verified_counts.items():
                if f'from {tbl}' in lower_sql:
                    return _Result(count_val)
        return _Result(0)


class _FakePgEngine:
    def __init__(self, verified_counts: dict[str, int]):
        self.url = 'postgresql+psycopg://postgres:***@db.example.supabase.co:5432/postgres'
        self.conn = _FakeBeginConn(verified_counts)
        self.begin_entered = False

    @contextlib.contextmanager
    def begin(self):
        self.begin_entered = True
        yield self.conn

    def dispose(self):
        pass


class SqliteToSupabaseMigrationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.db_path = self.root / 'meetings.db'
        self.backup_db = self.root / 'backups' / 'phase3c_pre_migration_20261127_000000' / 'meetings.db'
        self.uploads_dir = self.root / 'uploads'
        self.files = _create_sample_sqlite_db(self.db_path, self.uploads_dir)
        _create_valid_backup(self.db_path, self.backup_db)

    def tearDown(self):
        self.tmp.cleanup()

    def test_dry_run_never_writes_to_postgresql_or_storage(self):
        fake_http = MagicMock()
        fake_http.request.return_value = httpx.Response(404, json={'error': 'not_found'})

        plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
            supabase_url='https://demo.supabase.co',
            supabase_service_role_key='service_role_test_secret',
            bucket='meeting-audio',
            http_client=fake_http,
        )

        # Only read-only HEAD checks are permitted against Storage
        methods = [call.args[0] for call in fake_http.request.call_args_list]
        self.assertTrue(methods)
        self.assertTrue(all(m == 'HEAD' for m in methods))

        # Live Supabase Storage returns empty-body HEAD 400 + metadata GET 400 not_found for unuploaded objects
        def _live_missing_storage(method, url, **kwargs):
            if method == 'HEAD':
                return httpx.Response(400)
            if method == 'GET' and '/storage/v1/object/info/authenticated/' in url:
                return httpx.Response(
                    400,
                    json={'statusCode': '404', 'error': 'not_found', 'message': 'Object not found', 'code': 'NoSuchKey'},
                )
            raise AssertionError(f'Unexpected write/request in dry-run: {method} {url}')

        fake_http.request.reset_mock()
        fake_http.request.side_effect = _live_missing_storage
        live_like_plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
            supabase_url='https://demo.supabase.co',
            supabase_service_role_key='service_role_test_secret',
            bucket='meeting-audio',
            http_client=fake_http,
        )
        self.assertEqual(live_like_plan.storage_existing_keys, set())
        self.assertIn('0/3 object(s) already present', live_like_plan.storage_inspection_status)
        self.assertTrue(
            all(call.args[0] in ('HEAD', 'GET') for call in fake_http.request.call_args_list)
        )

        # CLI dry-run default never invokes execute_migration
        buf = io.StringIO()
        with patch.object(mig, 'execute_migration') as mock_exec, \
                patch.dict(os.environ, {'DATABASE_URL': ''}, clear=False), \
                contextlib.redirect_stdout(buf):
            rc = mig.main([
                '--source-db', str(self.db_path),
                '--uploads-dir', str(self.uploads_dir),
                '--backup-db', str(self.backup_db),
                '--dry-run',
            ])
        self.assertEqual(rc, 0)
        mock_exec.assert_not_called()
        output = buf.getvalue()
        self.assertIn('DRY-RUN COMPLETE: No PostgreSQL or Supabase Storage writes occurred.', output)
        self.assertIn('Exact meeting IDs     : [1, 6]', output)

    def test_refuses_execution_without_explicit_execute_flag(self):
        plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
        )
        with self.assertRaises(mig.MigrationError) as ctx:
            mig.execute_migration(
                plan,
                execute=False,
                supabase_url='https://demo.supabase.co',
                supabase_service_role_key='service_role_test_secret',
            )
        self.assertIn('--execute', str(ctx.exception))

        # Combining --dry-run and --execute is rejected
        err_buf = io.StringIO()
        with contextlib.redirect_stderr(err_buf):
            rc = mig.main(['--dry-run', '--execute'])
        self.assertEqual(rc, 2)

        # Default CLI without --execute runs dry-run and never calls execute_migration
        with patch.object(mig, 'execute_migration') as mock_exec, contextlib.redirect_stdout(io.StringIO()):
            rc_default = mig.main([
                '--source-db', str(self.db_path),
                '--uploads-dir', str(self.uploads_dir),
                '--backup-db', str(self.backup_db),
            ])
        self.assertEqual(rc_default, 0)
        mock_exec.assert_not_called()

    def test_backup_integrity_validation_and_execution_guard(self):
        expected = {
            'meetings': 2,
            'transcript_segments': 1,
            'summaries': 1,
            'action_items': 1,
            'schema_migrations': 2,
        }
        # Missing backup
        ok_missing, msg_missing = mig.verify_backup_database(self.root / 'nonexistent.db', expected)
        self.assertFalse(ok_missing)
        self.assertIn('does not exist', msg_missing)

        # Count mismatch backup
        bad_backup = self.root / 'bad_backup.db'
        _create_valid_backup(self.db_path, bad_backup)
        b_conn = sqlite3.connect(str(bad_backup))
        b_conn.execute('DELETE FROM action_items')
        b_conn.commit()
        b_conn.close()
        ok_mismatch, msg_mismatch = mig.verify_backup_database(bad_backup, expected)
        self.assertFalse(ok_mismatch)
        self.assertIn('mismatch', msg_mismatch)

        # Corrupt backup
        corrupt_backup = self.root / 'corrupt_backup.db'
        corrupt_backup.write_bytes(b'not-a-valid-sqlite-db')
        ok_corrupt, _ = mig.verify_backup_database(corrupt_backup, expected)
        self.assertFalse(ok_corrupt)

        # Execution must refuse if backup verification failed
        plan_bad_backup = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=corrupt_backup,
        )
        self.assertFalse(plan_bad_backup.backup_verified)
        with self.assertRaises(mig.MigrationError) as ctx:
            mig.execute_migration(
                plan_bad_backup,
                execute=True,
                supabase_url='https://demo.supabase.co',
                supabase_service_role_key='service_role_test_secret',
            )
        self.assertIn('backup verification failed', str(ctx.exception))

    def test_primary_key_preservation_idempotent_upserts_and_sequence_reset_sql(self):
        plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
        )

        # Sparse IDs [1, 6] => MAX(id)=6, next_auto_id=7
        seq_by_table = {op['table']: op for op in plan.sequence_resets}
        self.assertEqual(seq_by_table['meetings']['source_max_id'], 6)
        self.assertEqual(seq_by_table['meetings']['target_setval'], 6)
        self.assertTrue(seq_by_table['meetings']['is_called'])
        self.assertEqual(seq_by_table['meetings']['next_auto_id'], 7)
        self.assertIn("pg_get_serial_sequence('meetings', 'id')", seq_by_table['meetings']['sql'])
        self.assertEqual(seq_by_table['transcript_segments']['source_max_id'], 9)
        self.assertEqual(seq_by_table['summaries']['source_max_id'], 4)
        self.assertEqual(seq_by_table['action_items']['source_max_id'], 7)

        # Empty table sequence rule
        empty_seq = mig.build_sequence_reset_operations({'meetings': [], 'transcript_segments': [], 'summaries': [], 'action_items': []})
        self.assertFalse(empty_seq[0]['is_called'])
        self.assertEqual(empty_seq[0]['target_setval'], 1)
        self.assertEqual(empty_seq[0]['next_auto_id'], 1)

        # Mocked Storage & PostgreSQL execution verifying PK preservation & ON CONFLICT upserts
        expected_sizes = {e.object_key: e.size_bytes for e in plan.audio_entries}
        fake_http = MagicMock()

        def _storage_side_effect(method, url, **kwargs):
            key_part = url.split('/meeting-audio/')[-1]
            if method == 'HEAD':
                # First call (exists check) -> 404, subsequent HEAD verify calls -> 200 with Content-Length
                seen = getattr(_storage_side_effect, 'uploaded', set())
                if key_part in seen:
                    return httpx.Response(200, headers={'Content-Length': str(expected_sizes[key_part])})
                return httpx.Response(404, json={'error': 'not_found'})
            if method == 'POST':
                seen = getattr(_storage_side_effect, 'uploaded', set())
                seen.add(key_part)
                _storage_side_effect.uploaded = seen
                return httpx.Response(200, json={'Key': f'meeting-audio/{key_part}'})
            raise AssertionError(f'Unexpected storage HTTP call: {method} {url}')

        fake_http.request.side_effect = _storage_side_effect
        fake_engine = _FakePgEngine(plan.source_counts)

        with patch.object(mig.db.metadata, 'create_all') as mock_create_all:
            result = mig.execute_migration(
                plan,
                execute=True,
                supabase_url='https://demo.supabase.co',
                supabase_service_role_key='service_role_test_secret',
                bucket='meeting-audio',
                pg_engine=fake_engine,
                http_client=fake_http,
            )

        self.assertTrue(result['executed'])
        self.assertTrue(fake_engine.begin_entered)
        mock_create_all.assert_called_once()

        all_sql = '\n'.join(sql for sql, _ in fake_engine.conn.executed)
        self.assertIn('INSERT INTO meetings', all_sql)
        self.assertIn('ON CONFLICT (id) DO UPDATE SET', all_sql)
        self.assertIn('INSERT INTO schema_migrations', all_sql)
        self.assertIn('ON CONFLICT (version) DO NOTHING', all_sql)
        self.assertIn("pg_get_serial_sequence('meetings', 'id')", all_sql)

        # Verify Meeting rows preserved PKs and relative object keys in payloads
        m1_payload = mig._build_meeting_row_payload(plan.source_data['meetings'][0], f"meetings/{self.files['ref_m4a'].name}")
        m6_payload = mig._build_meeting_row_payload(plan.source_data['meetings'][1], f"meetings/{self.files['ref_mp3'].name}")
        self.assertEqual(m1_payload['id'], 1)
        self.assertEqual(m1_payload['file_path'], f"meetings/{self.files['ref_m4a'].name}")
        self.assertEqual(m6_payload['id'], 6)
        self.assertEqual(m6_payload['file_path'], f"meetings/{self.files['ref_mp3'].name}")

        # Idempotent table planning check when rows already exist
        plans_existing = mig.compute_table_plans(
            plan.source_data,
            {
                'meetings': {1, 6},
                'transcript_segments': {9},
                'summaries': {4},
                'action_items': set(),
                'schema_migrations': {'phase1a_backfill_action_items_v1'},
            },
        )
        self.assertEqual(plans_existing['meetings'], {'source_count': 2, 'planned_inserts': 0, 'planned_updates': 2, 'planned_skips': 0})
        self.assertEqual(plans_existing['action_items'], {'source_count': 1, 'planned_inserts': 1, 'planned_updates': 0, 'planned_skips': 0})
        self.assertEqual(plans_existing['schema_migrations'], {'source_count': 2, 'planned_inserts': 1, 'planned_updates': 0, 'planned_skips': 1})

    def test_orphaned_audio_preservation_and_idempotent_storage_skip(self):
        plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
        )
        by_name = {entry.filename: entry for entry in plan.audio_entries}
        self.assertEqual(len(by_name), 3)  # excludes .gitkeep
        self.assertNotIn('.gitkeep', by_name)

        self.assertTrue(by_name[self.files['ref_m4a'].name].is_referenced)
        self.assertEqual(by_name[self.files['ref_m4a'].name].object_key, f"meetings/{self.files['ref_m4a'].name}")
        self.assertEqual(by_name[self.files['ref_m4a'].name].mime_type, 'audio/mp4')

        orphan = by_name[self.files['orphan_m4a'].name]
        self.assertFalse(orphan.is_referenced)
        self.assertEqual(orphan.meeting_ids, [])
        self.assertEqual(orphan.object_key, f"archive/{self.files['orphan_m4a'].name}")
        # Never creates fake meeting rows for orphaned audio
        self.assertEqual(len(plan.source_data['meetings']), 2)

        # If all objects already exist with matching size, execute skips re-upload without failing
        fake_http = MagicMock()
        size_by_key = {e.object_key: e.size_bytes for e in plan.audio_entries}

        def _existing_head(method, url, **kwargs):
            self.assertEqual(method, 'HEAD')
            key_part = url.split('/meeting-audio/')[-1]
            return httpx.Response(200, headers={'Content-Length': str(size_by_key[key_part])})

        fake_http.request.side_effect = _existing_head
        fake_engine = _FakePgEngine(plan.source_counts)

        with patch.object(mig.db.metadata, 'create_all'):
            res = mig.execute_migration(
                plan,
                execute=True,
                supabase_url='https://demo.supabase.co',
                supabase_service_role_key='service_role_test_secret',
                pg_engine=fake_engine,
                http_client=fake_http,
            )

        self.assertEqual(len(res['uploaded_objects']), 3)
        self.assertTrue(all(o['action'] == 'skipped_existing_verified' for o in res['uploaded_objects']))
        self.assertIn(f"archive/{self.files['orphan_m4a'].name}", [o['object_key'] for o in res['uploaded_objects']])

    def test_utc_timestamp_handling(self):
        naive_sqlite = mig.parse_sqlite_utc_timestamp('2026-08-22 05:18:23.840239')
        self.assertEqual(naive_sqlite, datetime(2026, 8, 22, 5, 18, 23, 840239, tzinfo=timezone.utc))

        z_iso = mig.parse_sqlite_utc_timestamp('2026-11-25T16:25:07Z')
        self.assertEqual(z_iso, datetime(2026, 11, 25, 16, 25, 7, tzinfo=timezone.utc))

        ist_iso = mig.parse_sqlite_utc_timestamp('2026-11-25T21:55:07+05:30')
        self.assertEqual(ist_iso, datetime(2026, 11, 25, 16, 25, 7, tzinfo=timezone.utc))

        self.assertIsNone(mig.parse_sqlite_utc_timestamp(None))
        self.assertIsNone(mig.parse_sqlite_utc_timestamp(''))

    def test_missing_audio_file_detection_blocks_execution(self):
        self.files['ref_mp3'].unlink()
        plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
        )
        self.assertEqual(len(plan.missing_audio_files), 1)
        self.assertEqual(plan.missing_audio_files[0]['meeting_id'], 6)
        self.assertTrue(plan.has_blocking_source_issues)

        with self.assertRaises(mig.MigrationError) as ctx:
            mig.execute_migration(
                plan,
                execute=True,
                supabase_url='https://demo.supabase.co',
                supabase_service_role_key='service_role_test_secret',
            )
        self.assertIn('missing', str(ctx.exception).lower())

    def test_duplicate_object_keys_detection_blocks_execution(self):
        # Point meeting 6 at the same filename as meeting 1 via a different directory prefix
        conn = sqlite3.connect(str(self.db_path))
        conn.execute(
            "UPDATE meetings SET file_path = ? WHERE id = 6",
            (f"/tmp/other/{self.files['ref_m4a'].name}",),
        )
        conn.commit()
        conn.close()
        _create_valid_backup(self.db_path, self.backup_db)

        plan = mig.build_migration_plan(
            source_db=self.db_path,
            uploads_dir=self.uploads_dir,
            backup_db=self.backup_db,
        )
        self.assertEqual(plan.duplicate_object_keys, [f"meetings/{self.files['ref_m4a'].name}"])
        self.assertTrue(plan.has_blocking_source_issues)

        with self.assertRaises(mig.MigrationError) as ctx:
            mig.execute_migration(
                plan,
                execute=True,
                supabase_url='https://demo.supabase.co',
                supabase_service_role_key='service_role_test_secret',
            )
        self.assertIn('Duplicate', str(ctx.exception))

    def test_secret_redaction_in_urls_and_errors(self):
        redacted = mig.redact_database_url('postgresql://postgres:SuperSecretPass99@db.proj.supabase.co:5432/postgres')
        self.assertEqual(redacted, 'postgresql://postgres:***@db.proj.supabase.co:5432/postgres')
        self.assertNotIn('SuperSecretPass99', redacted)

        msg = mig.sanitize_error_text(
            RuntimeError('Failed connecting postgresql://postgres:SuperSecretPass99@db.proj.supabase.co:5432/postgres with key srv_secret_123'),
            mig._extract_url_secrets('postgresql://postgres:SuperSecretPass99@db.proj.supabase.co:5432/postgres') + ('srv_secret_123',),
        )
        self.assertNotIn('SuperSecretPass99', msg)
        self.assertNotIn('srv_secret_123', msg)


if __name__ == '__main__':
    unittest.main()
