import re
from datetime import datetime, timezone
from sqlalchemy import inspect, text

from models import ActionItem, Meeting, MeetingSummary, db

NO_ACTION_ITEMS_RE = re.compile(
    r'^(no (explicit )?(action items|tasks)( were| have been)? (identified|detected|found|mentioned|discussed|assigned)\.?|none\.?|n/a\.?)$',
    re.IGNORECASE,
)

STRUCTURED_TASK_META_RE = re.compile(
    r'^(?P<desc>.+?)\s*[-–—]+\s*Assigned to:?\s*\*?(?P<assignee>[^|*]+?)\*?(?:\s*\|\s*(?:Priority:?\s*\*?(?P<priority>[^|*]+?)\*?\s*\|\s*)?Deadline:?\s*\*?(?P<deadline>[^*]+?)\*?)?\s*$',
    re.IGNORECASE,
)


def extract_action_item_metadata(raw_desc: str) -> tuple[str, str, str, str]:
    """
    Extract (description, assignee, priority, deadline) from legacy formatted
    markdown action item lines when backfilling existing records.
    """
    text_val = (raw_desc or '').strip()
    match = STRUCTURED_TASK_META_RE.match(text_val)
    if not match:
        clean_desc = re.sub(r'^\*\*(.+)\*\*$', r'\1', text_val).strip()
        return clean_desc or text_val, 'TBD', 'medium', 'TBD'

    desc = re.sub(r'^\*\*(.+)\*\*$', r'\1', match.group('desc').strip()).strip()
    assignee = (match.group('assignee') or 'TBD').strip().strip('*') or 'TBD'
    raw_priority = (match.group('priority') or 'medium').strip().strip('*').lower()
    priority = raw_priority if raw_priority in {'low', 'medium', 'high'} else 'medium'
    deadline = (match.group('deadline') or 'TBD').strip().strip('*') or 'TBD'
    return desc or text_val, assignee, priority, deadline


def _sanitize_markdown_text(raw: str) -> str:
    """Balance stray markdown markers and trim trailing separators."""
    if not raw:
        return ''
    cleaned = raw.strip()
    cleaned = re.sub(r'\s+\*\*+$', '', cleaned)
    cleaned = re.sub(r'\s+\*+$', '', cleaned)

    double_asterisks = re.findall(r'\*\*', cleaned)
    if len(double_asterisks) % 2 != 0:
        if cleaned.endswith('**'):
            cleaned = cleaned[:-2].strip()
        elif cleaned.startswith('**'):
            cleaned = cleaned[2:].strip()
        else:
            last_idx = cleaned.rfind('**')
            if last_idx != -1:
                cleaned = (cleaned[:last_idx] + cleaned[last_idx + 2:]).strip()

    single_asterisks = re.findall(r'(?<!\*)\*(?!\*)', cleaned)
    if len(single_asterisks) % 2 != 0:
        if cleaned.endswith('*'):
            cleaned = cleaned[:-1].strip()
        elif cleaned.startswith('*'):
            cleaned = cleaned[1:].strip()

    cleaned = re.sub(r'\s+[-—–]+$', '', cleaned)
    cleaned = re.sub(r'^[-—–]+\s+', '', cleaned)
    return cleaned.strip()


def clean_action_item_line(raw_line: str) -> str:
    """Clean a single markdown action-item bullet into a normalized description."""
    if not raw_line:
        return ''
    line = raw_line.strip()
    line = re.sub(r'^[-*•\s]*\[[ xX]\]\s*', '', line)
    line = re.sub(r'^[-*•\s]+', '', line).strip()

    if not line or re.match(r'^[-*—–_~`•\s]+$', line):
        return ''

    line = _sanitize_markdown_text(line)
    if not line or re.match(r'^[-*—–_~`•\s]+$', line):
        return ''

    plain_for_empty_check = line.strip('*_` ').strip()
    if NO_ACTION_ITEMS_RE.match(plain_for_empty_check):
        return ''

    return line


def parse_action_items_from_summary(summary: str | None) -> list[str]:
    """Extract ordered action item descriptions from a structured markdown summary."""
    if not summary or not isinstance(summary, str):
        return []

    lines = summary.splitlines()
    inside_action_section = False
    items: list[str] = []

    for line in lines:
        stripped = line.lstrip()
        if stripped.startswith('## ') or stripped.startswith('### '):
            title_lower = stripped.lower()
            if 'action' in title_lower or 'task' in title_lower:
                inside_action_section = True
                continue
            if inside_action_section:
                break

        if inside_action_section:
            cleaned = clean_action_item_line(line)
            if cleaned:
                items.append(cleaned)

    return items


def run_schema_migrations() -> None:
    """
    Safely and idempotently migrate an existing SQLite database through Phase 1A & 1B:
    1. Create missing tables (`transcript_segments`, `action_items`, `summaries`, `schema_migrations`).
    2. Add missing columns on `meetings` and `action_items` without duplicating columns.
    3. Run tracked one-time data backfills for pre-existing records.
    """
    engine = db.engine
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())

    # Ensure core & new tables exist (safe when tables already exist)
    db.create_all()
    default_false_sql = 'FALSE' if engine.dialect.name == 'postgresql' else '0'
    datetime_col_type = 'TIMESTAMP WITH TIME ZONE' if engine.dialect.name == 'postgresql' else 'DATETIME'

    with engine.begin() as conn:
        conn.execute(text(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version VARCHAR(64) PRIMARY KEY,
                applied_at TEXT NOT NULL
            )
            """
        ))

        if 'meetings' in existing_tables:
            existing_cols = {col['name'] for col in inspector.get_columns('meetings')}
            if 'language' not in existing_cols:
                conn.execute(text('ALTER TABLE meetings ADD COLUMN language VARCHAR(32)'))
            if 'duration' not in existing_cols:
                conn.execute(text('ALTER TABLE meetings ADD COLUMN duration FLOAT'))
            if 'summary_type' not in existing_cols:
                conn.execute(text("ALTER TABLE meetings ADD COLUMN summary_type VARCHAR(32) DEFAULT 'executive'"))
            if 'title' not in existing_cols:
                conn.execute(text('ALTER TABLE meetings ADD COLUMN title VARCHAR(150)'))
            if 'is_pinned' not in existing_cols:
                conn.execute(text(
                    f'ALTER TABLE meetings ADD COLUMN is_pinned BOOLEAN NOT NULL DEFAULT {default_false_sql}'
                ))
            if 'is_favorite' not in existing_cols:
                conn.execute(text(
                    f'ALTER TABLE meetings ADD COLUMN is_favorite BOOLEAN NOT NULL DEFAULT {default_false_sql}'
                ))
            if 'is_archived' not in existing_cols:
                conn.execute(text(
                    f'ALTER TABLE meetings ADD COLUMN is_archived BOOLEAN NOT NULL DEFAULT {default_false_sql}'
                ))
            if 'intelligence_json' not in existing_cols:
                conn.execute(text('ALTER TABLE meetings ADD COLUMN intelligence_json TEXT'))
            if 'intelligence_updated_at' not in existing_cols:
                conn.execute(text(f'ALTER TABLE meetings ADD COLUMN intelligence_updated_at {datetime_col_type}'))

        if 'action_items' in existing_tables:
            ai_cols = {col['name'] for col in inspector.get_columns('action_items')}
            if 'assignee' not in ai_cols:
                conn.execute(text("ALTER TABLE action_items ADD COLUMN assignee VARCHAR(120) NOT NULL DEFAULT 'TBD'"))
            if 'priority' not in ai_cols:
                conn.execute(text("ALTER TABLE action_items ADD COLUMN priority VARCHAR(20) NOT NULL DEFAULT 'medium'"))
            if 'deadline' not in ai_cols:
                conn.execute(text("ALTER TABLE action_items ADD COLUMN deadline VARCHAR(120) NOT NULL DEFAULT 'TBD'"))

        # Composite ordering indexes (idempotent)
        conn.execute(text(
            'CREATE INDEX IF NOT EXISTS ix_transcript_segments_meeting_order '
            'ON transcript_segments (meeting_id, segment_order)'
        ))
        conn.execute(text(
            'CREATE INDEX IF NOT EXISTS ix_action_items_meeting_order '
            'ON action_items (meeting_id, item_order)'
        ))
        conn.execute(text(
            'CREATE INDEX IF NOT EXISTS ix_summaries_meeting_type '
            'ON summaries (meeting_id, summary_type)'
        ))
        conn.execute(text(
            'CREATE INDEX IF NOT EXISTS ix_meetings_archived_pinned_created '
            'ON meetings (is_archived, is_pinned, created_at, id)'
        ))

    # Phase 1A backfill (for fresh legacy DBs)
    migration_1a = 'phase1a_backfill_action_items_v1'
    applied_1a = db.session.execute(
        text('SELECT 1 FROM schema_migrations WHERE version = :v'),
        {'v': migration_1a},
    ).fetchone()

    if not applied_1a:
        try:
            meetings_with_summaries = db.session.execute(
                db.select(Meeting).where(Meeting.summary.is_not(None))
            ).scalars().all()

            for meeting in meetings_with_summaries:
                has_items = db.session.execute(
                    db.select(ActionItem.id).where(ActionItem.meeting_id == meeting.id).limit(1)
                ).first()
                if has_items:
                    continue

                parsed = parse_action_items_from_summary(meeting.summary)
                for idx, raw_desc in enumerate(parsed):
                    desc, assignee, priority, deadline = extract_action_item_metadata(raw_desc)
                    db.session.add(
                        ActionItem(
                            meeting_id=meeting.id,
                            item_order=idx,
                            description=desc,
                            assignee=assignee,
                            priority=priority,
                            deadline=deadline,
                            is_completed=False,
                        )
                    )

            db.session.execute(
                text('INSERT INTO schema_migrations (version, applied_at) VALUES (:v, :ts)'),
                {'v': migration_1a, 'ts': datetime.now(timezone.utc).isoformat()},
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise

    # Phase 1B backfill: extract structured task metadata & seed executive MeetingSummary rows
    migration_1b = 'phase1b_backfill_summaries_and_task_meta_v1'
    applied_1b = db.session.execute(
        text('SELECT 1 FROM schema_migrations WHERE version = :v'),
        {'v': migration_1b},
    ).fetchone()

    if not applied_1b:
        try:
            existing_items = db.session.execute(db.select(ActionItem)).scalars().all()
            for item in existing_items:
                if item.assignee == 'TBD' and item.deadline == 'TBD' and 'Assigned to' in (item.description or ''):
                    desc, assignee, priority, deadline = extract_action_item_metadata(item.description)
                    item.description = desc
                    item.assignee = assignee
                    item.priority = priority
                    item.deadline = deadline

            meetings_with_summaries = db.session.execute(
                db.select(Meeting).where(Meeting.summary.is_not(None))
            ).scalars().all()
            for meeting in meetings_with_summaries:
                if not meeting.summary_type:
                    meeting.summary_type = 'executive'
                has_summary_row = db.session.execute(
                    db.select(MeetingSummary.id).where(
                        MeetingSummary.meeting_id == meeting.id,
                        MeetingSummary.summary_type == (meeting.summary_type or 'executive'),
                    ).limit(1)
                ).first()
                if not has_summary_row and meeting.summary:
                    db.session.add(
                        MeetingSummary(
                            meeting_id=meeting.id,
                            summary_type=meeting.summary_type or 'executive',
                            content_markdown=meeting.summary,
                            structured_json=None,
                            model_name='openai/gpt-oss-120b',
                        )
                    )

            db.session.execute(
                text('INSERT INTO schema_migrations (version, applied_at) VALUES (:v, :ts)'),
                {'v': migration_1b, 'ts': datetime.now(timezone.utc).isoformat()},
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise

    # Phase 7: normalize organization booleans for pre-existing rows
    migration_7 = 'phase7_meeting_organization_v1'
    applied_7 = db.session.execute(
        text('SELECT 1 FROM schema_migrations WHERE version = :v'),
        {'v': migration_7},
    ).fetchone()

    if not applied_7:
        try:
            db.session.execute(
                db.update(Meeting).where(Meeting.is_pinned.is_(None)).values(is_pinned=False)
            )
            db.session.execute(
                db.update(Meeting).where(Meeting.is_favorite.is_(None)).values(is_favorite=False)
            )
            db.session.execute(
                db.update(Meeting).where(Meeting.is_archived.is_(None)).values(is_archived=False)
            )
            db.session.execute(
                text('INSERT INTO schema_migrations (version, applied_at) VALUES (:v, :ts)'),
                {'v': migration_7, 'ts': datetime.now(timezone.utc).isoformat()},
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise

    # Phase 8: record meeting intelligence schema rollout
    migration_8 = 'phase8_meeting_intelligence_v1'
    applied_8 = db.session.execute(
        text('SELECT 1 FROM schema_migrations WHERE version = :v'),
        {'v': migration_8},
    ).fetchone()

    if not applied_8:
        try:
            db.session.execute(
                text('INSERT INTO schema_migrations (version, applied_at) VALUES (:v, :ts)'),
                {'v': migration_8, 'ts': datetime.now(timezone.utc).isoformat()},
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise
