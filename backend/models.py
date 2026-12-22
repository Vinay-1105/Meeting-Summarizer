import json
from datetime import datetime, timezone
from flask import current_app, has_app_context
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event
from sqlalchemy.engine import Engine

from storage_service import is_audio_reference_available

# Initialize SQLAlchemy instance
db = SQLAlchemy()


def utc_now():
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


@event.listens_for(Engine, 'connect')
def _set_sqlite_pragma(dbapi_connection, _connection_record):
    """Ensure SQLite enforces foreign key constraints and cascade deletes."""
    module_name = type(dbapi_connection).__module__
    if 'sqlite3' in module_name:
        cursor = dbapi_connection.cursor()
        cursor.execute('PRAGMA foreign_keys=ON')
        cursor.close()


class Meeting(db.Model):
    """
    Meeting database model representing an uploaded recording,
    its transcribed text, timestamped segments, generated summaries, and action items.
    """
    __tablename__ = 'meetings'

    id = db.Column(db.Integer, primary_key=True)
    filename = db.Column(db.String(255), nullable=False)
    title = db.Column(db.String(150), nullable=True)
    file_path = db.Column(db.String(512), nullable=False)
    transcript = db.Column(db.Text, nullable=True)
    summary = db.Column(db.Text, nullable=True)
    summary_type = db.Column(db.String(32), nullable=True, default='executive')
    language = db.Column(db.String(32), nullable=True)
    duration = db.Column(db.Float, nullable=True)
    is_pinned = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    is_favorite = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    is_archived = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    intelligence_json = db.Column(db.Text, nullable=True)
    intelligence_updated_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), default=utc_now)
    status = db.Column(db.String(50), default='uploaded')  # uploaded, transcribing, transcribed, summarizing, completed, failed

    @property
    def display_title(self) -> str:
        """Return trimmed custom title if set, otherwise fall back to original filename."""
        custom = (self.title or '').strip()
        return custom or self.filename

    segments = db.relationship(
        'TranscriptSegment',
        back_populates='meeting',
        cascade='all, delete-orphan',
        order_by='TranscriptSegment.segment_order.asc()',
        lazy='select',
    )
    action_items = db.relationship(
        'ActionItem',
        back_populates='meeting',
        cascade='all, delete-orphan',
        order_by='ActionItem.item_order.asc()',
        lazy='select',
    )
    summaries = db.relationship(
        'MeetingSummary',
        back_populates='meeting',
        cascade='all, delete-orphan',
        order_by='MeetingSummary.updated_at.desc()',
        lazy='select',
    )

    def _has_audio_file(self) -> bool:
        backend_name = current_app.config.get('STORAGE_BACKEND') if has_app_context() else None
        return is_audio_reference_available(self.file_path, backend_name=backend_name)

    def parsed_intelligence(self) -> dict | None:
        """Safely deserialize cached Phase 8 intelligence JSON with normalized updated_at."""
        if not self.intelligence_json:
            return None
        try:
            data = json.loads(self.intelligence_json)
        except (json.JSONDecodeError, TypeError):
            return None
        if not isinstance(data, dict):
            return None

        updated_iso = None
        if self.intelligence_updated_at:
            dt = self.intelligence_updated_at
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
            updated_iso = f"{dt.isoformat()}Z"

        return {
            'decisions': data.get('decisions') if isinstance(data.get('decisions'), list) else [],
            'blockers': data.get('blockers') if isinstance(data.get('blockers'), list) else [],
            'unresolved_questions': (
                data.get('unresolved_questions')
                if isinstance(data.get('unresolved_questions'), list)
                else []
            ),
            'actionable_insights': (
                data.get('actionable_insights')
                if isinstance(data.get('actionable_insights'), list)
                else []
            ),
            'context_truncated': bool(data.get('context_truncated', False)),
            'updated_at': updated_iso,
        }

    def to_dict(self, include_details: bool = False):
        """Serialize Meeting record to dictionary format for JSON responses."""
        created_at_iso = None
        if self.created_at:
            dt = self.created_at
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
            created_at_iso = f"{dt.isoformat()}Z"

        payload = {
            'id': self.id,
            'filename': self.filename,
            'title': self.title,
            'display_title': self.display_title,
            'transcript': self.transcript,
            'summary': self.summary,
            'summary_type': self.summary_type or 'executive',
            'language': self.language,
            'duration': self.duration,
            'is_pinned': bool(self.is_pinned),
            'is_favorite': bool(self.is_favorite),
            'is_archived': bool(self.is_archived),
            'has_audio': self._has_audio_file(),
            'status': self.status,
            'created_at': created_at_iso,
        }

        if include_details:
            payload['segments'] = [seg.to_dict() for seg in self.segments]
            payload['action_items'] = [item.to_dict() for item in self.action_items]
            payload['summaries'] = {
                summary_rec.summary_type: summary_rec.to_dict()
                for summary_rec in self.summaries
            }
            payload['intelligence'] = self.parsed_intelligence()

        return payload


class TranscriptSegment(db.Model):
    """Persisted Whisper transcript segment with timestamps and ordering."""
    __tablename__ = 'transcript_segments'

    id = db.Column(db.Integer, primary_key=True)
    meeting_id = db.Column(
        db.Integer,
        db.ForeignKey('meetings.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    segment_order = db.Column(db.Integer, nullable=False)
    start_time = db.Column(db.Float, nullable=False, default=0.0)
    end_time = db.Column(db.Float, nullable=False, default=0.0)
    text = db.Column(db.Text, nullable=False)

    meeting = db.relationship('Meeting', back_populates='segments')

    def to_dict(self):
        return {
            'id': self.id,
            'meeting_id': self.meeting_id,
            'segment_order': self.segment_order,
            'start': self.start_time,
            'end': self.end_time,
            'text': self.text,
        }


class MeetingSummary(db.Model):
    """Persisted typed summary (Executive, Technical, Business, Academic) for a meeting."""
    __tablename__ = 'summaries'
    __table_args__ = (
        db.UniqueConstraint('meeting_id', 'summary_type', name='uq_meeting_summary_type'),
    )

    id = db.Column(db.Integer, primary_key=True)
    meeting_id = db.Column(
        db.Integer,
        db.ForeignKey('meetings.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    summary_type = db.Column(db.String(32), nullable=False, default='executive')
    content_markdown = db.Column(db.Text, nullable=False)
    structured_json = db.Column(db.Text, nullable=True)
    model_name = db.Column(db.String(120), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    meeting = db.relationship('Meeting', back_populates='summaries')

    def to_dict(self):
        structured_data = None
        if self.structured_json:
            try:
                structured_data = json.loads(self.structured_json)
            except (json.JSONDecodeError, TypeError):
                structured_data = None

        updated_iso = None
        if self.updated_at:
            dt = self.updated_at
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
            updated_iso = f"{dt.isoformat()}Z"

        return {
            'id': self.id,
            'meeting_id': self.meeting_id,
            'summary_type': self.summary_type,
            'content_markdown': self.content_markdown,
            'structured_data': structured_data,
            'model_name': self.model_name,
            'updated_at': updated_iso,
        }


class ActionItem(db.Model):
    """Persisted structured action item extracted from a meeting summary or added manually."""
    __tablename__ = 'action_items'

    id = db.Column(db.Integer, primary_key=True)
    meeting_id = db.Column(
        db.Integer,
        db.ForeignKey('meetings.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    item_order = db.Column(db.Integer, nullable=False)
    description = db.Column(db.Text, nullable=False)
    assignee = db.Column(db.String(120), nullable=False, default='TBD', server_default='TBD')
    priority = db.Column(db.String(20), nullable=False, default='medium', server_default='medium')
    deadline = db.Column(db.String(120), nullable=False, default='TBD', server_default='TBD')
    is_completed = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    meeting = db.relationship('Meeting', back_populates='action_items')

    def to_dict(self):
        created_iso = None
        if self.created_at:
            dt = self.created_at
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
            created_iso = f"{dt.isoformat()}Z"

        updated_iso = None
        if self.updated_at:
            dt = self.updated_at
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
            updated_iso = f"{dt.isoformat()}Z"

        return {
            'id': self.id,
            'meeting_id': self.meeting_id,
            'item_order': self.item_order,
            'description': self.description,
            'assignee': self.assignee or 'TBD',
            'priority': (self.priority or 'medium').lower(),
            'deadline': self.deadline or 'TBD',
            'is_completed': bool(self.is_completed),
            'created_at': created_iso,
            'updated_at': updated_iso,
        }
