import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import httpx
from groq import APITimeoutError, AuthenticationError, RateLimitError

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ai_service  # noqa: E402
import app as backend_app  # noqa: E402
from migrations import run_schema_migrations  # noqa: E402
from models import ActionItem, Meeting, MeetingSummary, TranscriptSegment, db  # noqa: E402


def _make_summary_json(overview='Summary point.', decisions=None, action_items=None, highlights=None, next_steps=None):
    return json.dumps({
        'executive_summary': [overview] if isinstance(overview, str) else overview,
        'key_decisions': decisions or [],
        'action_items': action_items or [],
        'discussion_highlights': highlights or [],
        'next_steps': next_steps or [],
    })


class MeetingSummarizerBackendTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.upload_dir = Path(self.temp_dir.name) / 'uploads'
        self.db_path = Path(self.temp_dir.name) / 'test_meetings.db'

        self.flask_app = backend_app.create_app({
            'TESTING': True,
            'UPLOAD_FOLDER': str(self.upload_dir),
            'SQLALCHEMY_DATABASE_URI': f'sqlite:///{self.db_path}',
            'CORS_ORIGINS': ['http://localhost:3000'],
        })
        self.client = self.flask_app.test_client()

    def tearDown(self):
        with self.flask_app.app_context():
            db.session.remove()
            db.engine.dispose()
        self.temp_dir.cleanup()

    def _upload_sample(self, filename='sample.mp3', content=b'fake-mp3-audio-bytes'):
        return self.client.post(
            '/api/upload',
            data={'file': (io.BytesIO(content), filename)},
            content_type='multipart/form-data',
        )

    def test_upload_validation_and_size_limit(self):
        # Missing file part
        res = self.client.post('/api/upload', data={}, content_type='multipart/form-data')
        self.assertEqual(res.status_code, 400)
        self.assertIn('error', res.get_json())

        # Unsupported extension
        res = self._upload_sample('notes.txt', b'plain text')
        self.assertEqual(res.status_code, 400)

        # Empty 0-byte audio
        res = self._upload_sample('empty.mp3', b'')
        self.assertEqual(res.status_code, 400)

        # Verify no orphaned files or DB records were created
        self.assertEqual(list(self.upload_dir.iterdir()), [])
        with self.flask_app.app_context():
            self.assertEqual(db.session.query(Meeting).count(), 0)

    def test_oversized_upload_returns_413_json_without_orphans(self):
        oversized = b'a' * (25 * 1024 * 1024 + 1)
        res = self._upload_sample('too_big.mp3', oversized)
        self.assertEqual(res.status_code, 413)
        data = res.get_json()
        self.assertIsNotNone(data)
        self.assertIn('25MB', data['error'])
        self.assertEqual(list(self.upload_dir.iterdir()), [])
        with self.flask_app.app_context():
            self.assertEqual(db.session.query(Meeting).count(), 0)

    def test_upload_cleans_up_file_if_db_commit_fails(self):
        with patch.object(db.session, 'commit', side_effect=backend_app.SQLAlchemyError('db write failed')):
            res = self._upload_sample('rollback_test.wav', b'wav-bytes')
        self.assertEqual(res.status_code, 500)
        self.assertIn('error', res.get_json())
        self.assertEqual(list(self.upload_dir.iterdir()), [])

    def test_unicode_filenames_preserve_extension_and_safe_storage_name(self):
        for unicode_name in ['मीटिंग_नोट्स.mp3', '会议记录.m4a']:
            res = self._upload_sample(unicode_name, b'audio-content')
            self.assertEqual(res.status_code, 201)
            payload = res.get_json()
            expected_ext = Path(unicode_name).suffix.lower()
            self.assertEqual(payload['filename'], unicode_name)
            self.assertTrue(payload['saved_filename'].endswith(expected_ext))
            self.assertNotIn(unicode_name, payload['saved_filename'])
            self.assertTrue((self.upload_dir / payload['saved_filename']).is_file())
            self.assertNotIn('file_path', payload['meeting'])

    def test_transcribe_blocks_path_traversal_and_filename_only_requests(self):
        # Filename-only request without valid meeting_id must be rejected
        res = self.client.post('/api/transcribe', json={'filename': '../../app.py'})
        self.assertEqual(res.status_code, 400)

        # Invalid meeting_id types
        for bad_id in [None, '1', True, 0, -5]:
            res = self.client.post('/api/transcribe', json={'meeting_id': bad_id})
            self.assertEqual(res.status_code, 400)

        # Missing meeting_id
        res = self.client.post('/api/transcribe', json={'meeting_id': 9999})
        self.assertEqual(res.status_code, 404)

        # Tampered DB record pointing outside UPLOAD_FOLDER must be blocked before reading file
        outside_file = Path(self.temp_dir.name) / 'secret.txt'
        outside_file.write_text('top-secret', encoding='utf-8')
        with self.flask_app.app_context():
            tampered = Meeting(
                filename='secret.mp3',
                file_path=str(outside_file),
                status='uploaded',
            )
            db.session.add(tampered)
            db.session.commit()
            tampered_id = tampered.id

        with patch.object(backend_app, 'Groq') as mock_groq:
            res = self.client.post('/api/transcribe', json={'meeting_id': tampered_id})
            self.assertEqual(res.status_code, 400)
            self.assertIn('Invalid audio file path', res.get_json()['error'])
            mock_groq.assert_not_called()

    def test_transcribe_error_handling_and_retry_without_reupload(self):
        upload_res = self._upload_sample('team_sync.mp3', b'audio-data')
        self.assertEqual(upload_res.status_code, 201)
        meeting_id = upload_res.get_json()['meeting_id']

        # Missing/placeholder API key
        with patch.dict(os.environ, {'GROQ_API_KEY': 'your_groq_api_key_here'}):
            res = self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            self.assertEqual(res.status_code, 500)
            self.assertIn('GROQ_API_KEY', res.get_json()['error'])

        # Simulated Groq timeout followed by successful retry using same meeting_id
        mock_client = MagicMock()
        mock_req = httpx.Request('POST', 'https://api.groq.com/openai/v1/audio/transcriptions')
        mock_client.audio.transcriptions.create.side_effect = [
            APITimeoutError(request=mock_req),
            SimpleNamespace(
                text='Hello team, let us ship Phase 0.',
                segments=[SimpleNamespace(start=0.0, end=2.5, text='Hello team, let us ship Phase 0.')],
                language='en',
                duration=2.5,
            ),
        ]

        with patch.dict(os.environ, {'GROQ_API_KEY': 'gsk_test_key_only'}), \
                patch.object(backend_app, 'Groq', return_value=mock_client):
            fail_res = self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            self.assertEqual(fail_res.status_code, 504)
            self.assertIn('timed out', fail_res.get_json()['error'])

            retry_res = self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            self.assertEqual(retry_res.status_code, 200)
            retry_data = retry_res.get_json()
            self.assertEqual(retry_data['transcript'], 'Hello team, let us ship Phase 0.')
            self.assertEqual(retry_data['meeting']['status'], 'transcribed')
            self.assertEqual(len(retry_data['segments']), 1)

    def test_transcribe_sanitizes_auth_and_rate_limit_errors(self):
        upload_res = self._upload_sample('sync.wav', b'audio-data')
        meeting_id = upload_res.get_json()['meeting_id']

        mock_req = httpx.Request('POST', 'https://api.groq.com/openai/v1/audio/transcriptions')
        auth_resp = httpx.Response(401, request=mock_req)
        rate_resp = httpx.Response(429, request=mock_req)

        mock_client = MagicMock()
        mock_client.audio.transcriptions.create.side_effect = [
            AuthenticationError('Invalid key gsk_secret_123', response=auth_resp, body=None),
            RateLimitError('Rate limited', response=rate_resp, body=None),
        ]

        with patch.dict(os.environ, {'GROQ_API_KEY': 'gsk_secret_123'}), \
                patch.object(backend_app, 'Groq', return_value=mock_client):
            res_auth = self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            self.assertEqual(res_auth.status_code, 500)
            self.assertNotIn('gsk_secret_123', res_auth.get_json()['error'])

            res_rate = self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            self.assertEqual(res_rate.status_code, 429)

    def test_summarize_and_history_crud_and_json_404(self):
        upload_res = self._upload_sample('planning.mp3', b'audio-bytes')
        meeting_id = upload_res.get_json()['meeting_id']

        mock_client = MagicMock()
        mock_client.audio.transcriptions.create.return_value = SimpleNamespace(
            text='Alice will finalize the release checklist by Friday.',
            segments=[],
            language='en',
            duration=3.0,
        )
        mock_client.chat.completions.create.return_value = SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content=_make_summary_json(
                            overview='Release planning.',
                            action_items=[
                                {
                                    'description': 'Finalize release checklist',
                                    'assignee': 'Alice',
                                    'priority': 'high',
                                    'deadline': 'Friday',
                                }
                            ],
                        )
                    )
                )
            ]
        )

        with patch.dict(os.environ, {'GROQ_API_KEY': 'gsk_test_key_only'}), \
                patch.object(backend_app, 'Groq', return_value=mock_client), \
                patch.object(ai_service, 'Groq', return_value=mock_client):
            tr_res = self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            self.assertEqual(tr_res.status_code, 200)

            sum_res = self.client.post('/api/summarize', json={'meeting_id': meeting_id})
            self.assertEqual(sum_res.status_code, 200)
            sum_data = sum_res.get_json()
            self.assertEqual(sum_data['meeting']['status'], 'completed')
            self.assertEqual(sum_data['summary_type'], 'executive')
            self.assertIn('Executive Summary', sum_data['summary'])
            self.assertEqual(sum_data['action_items'][0]['assignee'], 'Alice')
            self.assertEqual(sum_data['action_items'][0]['priority'], 'high')

        # List and get
        list_res = self.client.get('/api/meetings')
        self.assertEqual(list_res.status_code, 200)
        self.assertEqual(len(list_res.get_json()), 1)

        get_res = self.client.get(f'/api/meetings/{meeting_id}')
        self.assertEqual(get_res.status_code, 200)

        # Delete removes DB row and file
        self.assertEqual(len(list(self.upload_dir.iterdir())), 1)
        del_res = self.client.delete(f'/api/meetings/{meeting_id}')
        self.assertEqual(del_res.status_code, 200)
        self.assertEqual(list(self.upload_dir.iterdir()), [])

        # Missing meeting returns JSON 404 (not HTML)
        not_found = self.client.get(f'/api/meetings/{meeting_id}')
        self.assertEqual(not_found.status_code, 404)
        self.assertIn('error', not_found.get_json())

    def test_cors_and_debug_mode_configuration(self):
        # Allowed origin gets CORS header
        res_ok = self.client.get('/api/health', headers={'Origin': 'http://localhost:3000'})
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000')

        # Disallowed origin does not receive wildcard or reflected origin
        res_bad = self.client.get('/api/health', headers={'Origin': 'https://evil.example.com'})
        self.assertIsNone(res_bad.headers.get('Access-Control-Allow-Origin'))

        # Debug mode controlled by environment
        with patch.dict(os.environ, {'FLASK_ENV': 'production'}, clear=True):
            self.assertFalse(backend_app._is_debug_mode())
        with patch.dict(os.environ, {'FLASK_ENV': 'development', 'FLASK_DEBUG': 'false'}, clear=True):
            self.assertFalse(backend_app._is_debug_mode())
        with patch.dict(os.environ, {'FLASK_DEBUG': 'true'}, clear=True):
            self.assertTrue(backend_app._is_debug_mode())

    def test_segments_and_action_items_persist_and_avoid_duplicates_on_regenerate(self):
        upload_res = self._upload_sample('persist_sync.mp3', b'audio-bytes')
        meeting_id = upload_res.get_json()['meeting_id']

        mock_client = MagicMock()
        mock_client.audio.transcriptions.create.side_effect = [
            SimpleNamespace(
                text='First pass segment one. First pass segment two.',
                segments=[
                    SimpleNamespace(start=0.0, end=1.5, text='First pass segment one.'),
                    SimpleNamespace(start=1.5, end=3.2, text='First pass segment two.'),
                ],
                language='en',
                duration=3.2,
            ),
            SimpleNamespace(
                text='Retry segment one.',
                segments=[
                    SimpleNamespace(start=0.0, end=2.0, text='Retry segment one.'),
                ],
                language='en',
                duration=2.0,
            ),
        ]
        mock_client.chat.completions.create.side_effect = [
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=_make_summary_json(
                                overview='Initial summary.',
                                action_items=[
                                    {'description': 'Draft RFC', 'assignee': 'Bob', 'priority': 'medium', 'deadline': 'Monday'},
                                    {'description': 'Review PR', 'assignee': 'Alice', 'priority': 'low', 'deadline': 'Tuesday'},
                                ],
                            )
                        )
                    )
                ]
            ),
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=_make_summary_json(
                                overview='Regenerated summary.',
                                action_items=[
                                    {'description': 'Ship release', 'assignee': 'Carol', 'priority': 'high', 'deadline': 'Friday'},
                                ],
                            )
                        )
                    )
                ]
            ),
        ]

        with patch.dict(os.environ, {'GROQ_API_KEY': 'gsk_test_key_only'}), \
                patch.object(backend_app, 'Groq', return_value=mock_client), \
                patch.object(ai_service, 'Groq', return_value=mock_client):
            self.client.post('/api/transcribe', json={'meeting_id': meeting_id})
            # Re-transcribe should replace segments without duplicates
            self.client.post('/api/transcribe', json={'meeting_id': meeting_id})

            detail_after_tr = self.client.get(f'/api/meetings/{meeting_id}').get_json()
            self.assertEqual(len(detail_after_tr['segments']), 1)
            self.assertEqual(detail_after_tr['segments'][0]['text'], 'Retry segment one.')
            self.assertEqual(detail_after_tr['segments'][0]['start'], 0.0)
            self.assertEqual(detail_after_tr['segments'][0]['end'], 2.0)

            # First summary creates 2 action items
            sum_1 = self.client.post('/api/summarize', json={'meeting_id': meeting_id}).get_json()
            self.assertEqual(len(sum_1['action_items']), 2)
            first_item_id = sum_1['action_items'][0]['id']

            # Toggle first item completed and verify persisted via GET /api/meetings/<id>
            patch_res = self.client.patch(
                f'/api/meetings/{meeting_id}/action-items/{first_item_id}',
                json={'is_completed': True},
            )
            self.assertEqual(patch_res.status_code, 200)
            self.assertTrue(patch_res.get_json()['action_item']['is_completed'])

            detail_res = self.client.get(f'/api/meetings/{meeting_id}').get_json()
            self.assertTrue(detail_res['action_items'][0]['is_completed'])
            self.assertFalse(detail_res['action_items'][1]['is_completed'])

            # Uncheck item and verify persisted
            patch_uncheck = self.client.patch(
                f'/api/meetings/{meeting_id}/action-items/{first_item_id}',
                json={'is_completed': False},
            )
            self.assertEqual(patch_uncheck.status_code, 200)
            self.assertFalse(patch_uncheck.get_json()['action_item']['is_completed'])

            # Regenerate summary with replace_action_items=True replaces old action items without duplicates
            sum_2 = self.client.post(
                '/api/summarize',
                json={'meeting_id': meeting_id, 'replace_action_items': True},
            ).get_json()
            self.assertEqual(len(sum_2['action_items']), 1)
            self.assertEqual(sum_2['action_items'][0]['description'], 'Ship release')
            self.assertEqual(sum_2['action_items'][0]['assignee'], 'Carol')
            self.assertEqual(sum_2['action_items'][0]['priority'], 'high')

            detail_final = self.client.get(f'/api/meetings/{meeting_id}').get_json()
            self.assertEqual(len(detail_final['action_items']), 1)

    def test_two_meetings_maintain_independent_segments_and_action_items(self):
        id_a = self._upload_sample('meeting_a.mp3', b'audio-a').get_json()['meeting_id']
        id_b = self._upload_sample('meeting_b.mp3', b'audio-b').get_json()['meeting_id']

        mock_client = MagicMock()
        mock_client.audio.transcriptions.create.side_effect = [
            SimpleNamespace(
                text='Meeting A transcript',
                segments=[SimpleNamespace(start=0.0, end=1.0, text='Seg A1')],
                language='en',
                duration=1.0,
            ),
            SimpleNamespace(
                text='Meeting B transcript',
                segments=[
                    SimpleNamespace(start=0.0, end=2.0, text='Seg B1'),
                    SimpleNamespace(start=2.0, end=4.0, text='Seg B2'),
                ],
                language='en',
                duration=4.0,
            ),
        ]
        mock_client.chat.completions.create.side_effect = [
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=_make_summary_json(
                                overview='A',
                                action_items=[{'description': 'Task A', 'assignee': 'Alice', 'priority': 'medium', 'deadline': 'TBD'}],
                            )
                        )
                    )
                ]
            ),
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=_make_summary_json(
                                overview='B',
                                action_items=[
                                    {'description': 'Task B1', 'assignee': 'Bob', 'priority': 'low', 'deadline': 'TBD'},
                                    {'description': 'Task B2', 'assignee': 'Carol', 'priority': 'high', 'deadline': 'Friday'},
                                ],
                            )
                        )
                    )
                ]
            ),
        ]

        with patch.dict(os.environ, {'GROQ_API_KEY': 'gsk_test_key_only'}), \
                patch.object(backend_app, 'Groq', return_value=mock_client), \
                patch.object(ai_service, 'Groq', return_value=mock_client):
            self.client.post('/api/transcribe', json={'meeting_id': id_a})
            self.client.post('/api/transcribe', json={'meeting_id': id_b})
            res_a = self.client.post('/api/summarize', json={'meeting_id': id_a}).get_json()
            res_b = self.client.post('/api/summarize', json={'meeting_id': id_b}).get_json()

        item_a_id = res_a['action_items'][0]['id']
        item_b_id = res_b['action_items'][0]['id']

        # Toggle Task A complete; Task B must stay untouched
        self.client.patch(
            f'/api/meetings/{id_a}/action-items/{item_a_id}',
            json={'is_completed': True},
        )

        # Cross-meeting PATCH must be rejected with 404
        cross_res = self.client.patch(
            f'/api/meetings/{id_a}/action-items/{item_b_id}',
            json={'is_completed': True},
        )
        self.assertEqual(cross_res.status_code, 404)

        # Invalid boolean PATCH must be rejected with 400
        bad_patch = self.client.patch(
            f'/api/meetings/{id_a}/action-items/{item_a_id}',
            json={'is_completed': 'yes'},
        )
        self.assertEqual(bad_patch.status_code, 400)

        detail_a = self.client.get(f'/api/meetings/{id_a}').get_json()
        detail_b = self.client.get(f'/api/meetings/{id_b}').get_json()
        self.assertEqual([s['text'] for s in detail_a['segments']], ['Seg A1'])
        self.assertEqual([s['text'] for s in detail_b['segments']], ['Seg B1', 'Seg B2'])
        self.assertTrue(detail_a['action_items'][0]['is_completed'])
        self.assertFalse(detail_b['action_items'][0]['is_completed'])
        self.assertFalse(detail_b['action_items'][1]['is_completed'])

        # Deleting Meeting A cascades only Meeting A's segments & items
        self.assertEqual(self.client.delete(f'/api/meetings/{id_a}').status_code, 200)
        with self.flask_app.app_context():
            self.assertEqual(db.session.query(TranscriptSegment).filter_by(meeting_id=id_a).count(), 0)
            self.assertEqual(db.session.query(ActionItem).filter_by(meeting_id=id_a).count(), 0)
            self.assertEqual(db.session.query(TranscriptSegment).filter_by(meeting_id=id_b).count(), 2)
            self.assertEqual(db.session.query(ActionItem).filter_by(meeting_id=id_b).count(), 2)

    def test_migration_preserves_existing_sqlite_records_and_is_idempotent(self):
        legacy_db = Path(self.temp_dir.name) / 'legacy_meetings.db'
        legacy_uploads = Path(self.temp_dir.name) / 'legacy_uploads'
        legacy_uploads.mkdir(parents=True, exist_ok=True)

        # Build a pre-Phase-1A SQLite database with the old single-table schema
        conn = sqlite3.connect(str(legacy_db))
        conn.execute(
            """
            CREATE TABLE meetings (
                id INTEGER NOT NULL PRIMARY KEY,
                filename VARCHAR(255) NOT NULL,
                file_path VARCHAR(512) NOT NULL,
                transcript TEXT,
                summary TEXT,
                created_at DATETIME,
                status VARCHAR(50)
            )
            """
        )
        conn.execute(
            """
            INSERT INTO meetings (id, filename, file_path, transcript, summary, created_at, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                1,
                'Weekly_Sync.m4a',
                str(legacy_uploads / 'legacy.m4a'),
                'Legacy transcript',
                '## Executive Summary\nSync.\n\n## Action Items\n- [ ] **Prepare slides** - Assigned to: *Mira* | Deadline: *Friday*\n---',
                '2026-08-22 05:18:23.840239',
                'completed',
            ),
        )
        conn.execute(
            """
            INSERT INTO meetings (id, filename, file_path, transcript, summary, created_at, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                2,
                'Quote.mp3',
                str(legacy_uploads / 'quote.mp3'),
                'Short quote',
                '## Executive Summary\nQuote.\n\n## Action Items\n- *No action items were identified.*',
                '2026-08-22 10:15:30.615938',
                'completed',
            ),
        )
        conn.commit()
        conn.close()

        migrated_app = backend_app.create_app({
            'TESTING': True,
            'UPLOAD_FOLDER': str(legacy_uploads),
            'SQLALCHEMY_DATABASE_URI': f'sqlite:///{legacy_db}',
            'CORS_ORIGINS': ['http://localhost:3000'],
        })

        try:
            # Re-running migration manually must remain safe & idempotent
            with migrated_app.app_context():
                run_schema_migrations()

                meetings = db.session.execute(db.select(Meeting).order_by(Meeting.id)).scalars().all()
                self.assertEqual(len(meetings), 2)
                self.assertEqual(meetings[0].filename, 'Weekly_Sync.m4a')
                self.assertEqual(meetings[0].transcript, 'Legacy transcript')

                # Action items backfilled cleanly with structured metadata without adding placeholder row
                items_1 = db.session.execute(
                    db.select(ActionItem).where(ActionItem.meeting_id == 1)
                ).scalars().all()
                items_2 = db.session.execute(
                    db.select(ActionItem).where(ActionItem.meeting_id == 2)
                ).scalars().all()
                self.assertEqual(len(items_1), 1)
                self.assertEqual(items_1[0].description, 'Prepare slides')
                self.assertEqual(items_1[0].assignee, 'Mira')
                self.assertEqual(items_1[0].deadline, 'Friday')
                self.assertEqual(len(items_2), 0)

                # Summaries table seeded for pre-existing meetings
                seeded_summaries = db.session.execute(
                    db.select(MeetingSummary).where(MeetingSummary.meeting_id == 1)
                ).scalars().all()
                self.assertEqual(len(seeded_summaries), 1)
                self.assertEqual(seeded_summaries[0].summary_type, 'executive')

                db.session.remove()
                db.engine.dispose()
        finally:
            pass

    def test_custom_summary_types_and_invalid_json_handling(self):
        upload_res = self._upload_sample('arch_sync.mp3', b'audio-bytes')
        meeting_id = upload_res.get_json()['meeting_id']

        mock_client = MagicMock()
        mock_client.audio.transcriptions.create.return_value = SimpleNamespace(
            text='We will migrate to structured JSON outputs and edit tasks.',
            segments=[SimpleNamespace(start=0.0, end=3.0, text='We will migrate to structured JSON outputs.')],
            language='en',
            duration=3.0,
        )
        mock_client.chat.completions.create.side_effect = [
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=_make_summary_json(
                                overview='Exec overview.',
                                action_items=[{'description': 'Approve scope', 'assignee': 'Lead', 'priority': 'high', 'deadline': 'Tomorrow'}],
                            )
                        )
                    )
                ]
            ),
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=_make_summary_json(
                                overview='Tech architecture overview.',
                                decisions=['Use Pydantic validation [00:00]'],
                                action_items=[{'description': 'Different task', 'assignee': 'Dev', 'priority': 'low', 'deadline': 'Next week'}],
                            )
                        )
                    )
                ]
            ),
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content='not valid json at all')
                    )
                ]
            ),
        ]

        with patch.dict(os.environ, {'GROQ_API_KEY': 'gsk_test_key_only'}), \
                patch.object(backend_app, 'Groq', return_value=mock_client), \
                patch.object(ai_service, 'Groq', return_value=mock_client):
            self.client.post('/api/transcribe', json={'meeting_id': meeting_id})

            # Invalid summary_type rejected with 400
            bad_type = self.client.post('/api/summarize', json={'meeting_id': meeting_id, 'summary_type': 'casual'})
            self.assertEqual(bad_type.status_code, 400)

            # Generate Executive summary
            exec_res = self.client.post('/api/summarize', json={'meeting_id': meeting_id, 'summary_type': 'executive'})
            self.assertEqual(exec_res.status_code, 200)
            item_id = exec_res.get_json()['action_items'][0]['id']

            # Mark executive action item completed
            self.client.patch(f'/api/meetings/{meeting_id}/action-items/{item_id}', json={'is_completed': True})

            # Generate Technical summary without replacing curated action items
            tech_res = self.client.post('/api/summarize', json={'meeting_id': meeting_id, 'summary_type': 'technical'})
            self.assertEqual(tech_res.status_code, 200)
            tech_data = tech_res.get_json()
            self.assertEqual(tech_data['summary_type'], 'technical')
            self.assertIn('Technical Summary', tech_data['summary'])
            self.assertIn('executive', tech_data['meeting']['summaries'])
            self.assertIn('technical', tech_data['meeting']['summaries'])
            # Existing edited/completed action item was preserved
            self.assertEqual(tech_data['meeting']['action_items'][0]['description'], 'Approve scope')
            self.assertTrue(tech_data['meeting']['action_items'][0]['is_completed'])

            # Malformed LLM JSON returns 502 error and preserves meeting's 'completed' status
            bad_json_res = self.client.post('/api/summarize', json={'meeting_id': meeting_id, 'summary_type': 'business'})
            self.assertEqual(bad_json_res.status_code, 502)
            meeting_after = self.client.get(f'/api/meetings/{meeting_id}').get_json()
            self.assertEqual(meeting_after['status'], 'completed')

    def test_action_items_full_crud_and_audio_streaming(self):
        audio_payload = b'ID3-mock-mp3-payload-bytes'
        upload_res = self._upload_sample('audio_stream.mp3', audio_payload)
        meeting_id = upload_res.get_json()['meeting_id']

        # Create manual action item
        create_res = self.client.post(
            f'/api/meetings/{meeting_id}/action-items',
            json={
                'description': 'Publish release notes',
                'assignee': 'Karan',
                'priority': 'high',
                'deadline': 'Friday 5 PM',
            },
        )
        self.assertEqual(create_res.status_code, 201)
        created_item = create_res.get_json()['action_item']
        item_id = created_item['id']
        self.assertEqual(created_item['assignee'], 'Karan')
        self.assertEqual(created_item['priority'], 'high')

        # Edit all structured fields via PATCH
        edit_res = self.client.patch(
            f'/api/meetings/{meeting_id}/action-items/{item_id}',
            json={
                'description': 'Publish v1.2 release notes',
                'assignee': 'Meera',
                'priority': 'low',
                'deadline': 'Monday',
                'is_completed': True,
            },
        )
        self.assertEqual(edit_res.status_code, 200)
        edited = edit_res.get_json()['action_item']
        self.assertEqual(edited['description'], 'Publish v1.2 release notes')
        self.assertEqual(edited['assignee'], 'Meera')
        self.assertEqual(edited['priority'], 'low')
        self.assertEqual(edited['deadline'], 'Monday')
        self.assertTrue(edited['is_completed'])

        # Validation guards
        self.assertEqual(
            self.client.post(f'/api/meetings/{meeting_id}/action-items', json={'description': ''}).status_code,
            400,
        )
        self.assertEqual(
            self.client.patch(
                f'/api/meetings/{meeting_id}/action-items/{item_id}',
                json={'priority': 'urgent'},
            ).status_code,
            400,
        )

        # Stream audio (full + Range request for seeking)
        audio_res = self.client.get(f'/api/meetings/{meeting_id}/audio')
        self.assertEqual(audio_res.status_code, 200)
        self.assertEqual(audio_res.data, audio_payload)
        self.assertEqual(audio_res.mimetype, 'audio/mpeg')
        audio_res.close()

        range_res = self.client.get(
            f'/api/meetings/{meeting_id}/audio',
            headers={'Range': 'bytes=0-3'},
        )
        self.assertEqual(range_res.status_code, 206)
        self.assertEqual(range_res.data, b'ID3-')
        range_res.close()

        # Delete action item
        del_res = self.client.delete(f'/api/meetings/{meeting_id}/action-items/{item_id}')
        self.assertEqual(del_res.status_code, 200)
        detail = self.client.get(f'/api/meetings/{meeting_id}').get_json()
        self.assertEqual(detail['action_items'], [])
        self.assertTrue(detail['has_audio'])


if __name__ == '__main__':
    unittest.main()
