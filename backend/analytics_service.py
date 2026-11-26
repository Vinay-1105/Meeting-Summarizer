import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func
from sqlalchemy.orm import selectinload

from models import ActionItem, Meeting, db

ALLOWED_STATUS_FILTERS = {'all', 'pending', 'completed'}
ALLOWED_PRIORITY_FILTERS = {'all', 'low', 'medium', 'high'}
ALLOWED_DEADLINE_FILTERS = {'all', 'overdue', 'due_today', 'upcoming'}

DATE_FORMATS = (
    '%Y-%m-%d',
    '%Y/%m/%d',
    '%d-%m-%Y',
    '%d/%m/%Y',
    '%m/%d/%Y',
    '%b %d, %Y',
    '%B %d, %Y',
    '%d %b %Y',
    '%d %B %Y',
    '%b %d %Y',
    '%B %d %Y',
)

MONTH_DAY_FORMATS = (
    '%b %d',
    '%B %d',
    '%d %b',
    '%d %B',
)

UPCOMING_KEYWORDS = (
    'tomorrow',
    'next week',
    'this week',
    'next sprint',
    'next month',
    'early next week',
    'end of week',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
)


def _utc_today() -> date:
    return datetime.now(timezone.utc).date()


def parse_deadline_date(deadline_str: str | None, reference_date: date | None = None) -> date | None:
    """Best-effort parser for explicit calendar dates in deadline strings."""
    if not deadline_str or not isinstance(deadline_str, str):
        return None
    cleaned = re.sub(r'\s+', ' ', deadline_str).strip()
    if not cleaned:
        return None

    ref = reference_date or _utc_today()

    # Check ISO date prefix anywhere in string (e.g., "2026-11-20 5 PM")
    iso_match = re.search(r'\b(\d{4}-\d{2}-\d{2})\b', cleaned)
    if iso_match:
        try:
            return datetime.strptime(iso_match.group(1), '%Y-%m-%d').date()
        except ValueError:
            pass

    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue

    for fmt in MONTH_DAY_FORMATS:
        try:
            parsed = datetime.strptime(cleaned, fmt).date()
            return parsed.replace(year=ref.year)
        except ValueError:
            continue

    return None


def classify_deadline(
    deadline_str: str | None,
    is_completed: bool = False,
    reference_date: date | None = None,
) -> str:
    """
    Classify a deadline string into one of: 'overdue', 'due_today', 'upcoming', or 'none'.
    Completed items are never classified as overdue.
    """
    if not deadline_str or not isinstance(deadline_str, str):
        return 'none'

    cleaned = re.sub(r'\s+', ' ', deadline_str).strip()
    lower = cleaned.lower()
    if not lower or lower in {'tbd', 'none', 'n/a', 'na', 'unscheduled', '-'}:
        return 'none'

    ref = reference_date or _utc_today()

    if any(tok in lower for tok in ('overdue', 'past due', 'yesterday')):
        return 'none' if is_completed else 'overdue'

    if lower in {'today', 'eod', 'end of day'} or 'due today' in lower:
        return 'due_today'

    parsed_date = parse_deadline_date(cleaned, reference_date=ref)
    if parsed_date is not None:
        if parsed_date < ref:
            return 'none' if is_completed else 'overdue'
        if parsed_date == ref:
            return 'due_today'
        return 'upcoming'

    if 'tomorrow' in lower or any(kw in lower for kw in UPCOMING_KEYWORDS):
        return 'upcoming'

    return 'none'


def compute_task_metrics(action_items, reference_date: date | None = None) -> dict:
    """Compute task counts, overdue count, and completion percentage for a collection of ActionItem rows."""
    items = list(action_items or [])
    total = len(items)
    completed = sum(1 for item in items if bool(item.is_completed))
    pending = total - completed
    overdue = sum(
        1
        for item in items
        if not bool(item.is_completed)
        and classify_deadline(item.deadline, is_completed=False, reference_date=reference_date) == 'overdue'
    )
    completion_pct = round((completed / total) * 100.0, 1) if total > 0 else 0.0

    return {
        'total': total,
        'completed': completed,
        'pending': pending,
        'overdue': overdue,
        'completion_percentage': completion_pct,
    }


def _to_utc_iso(dt: datetime | None) -> str | None:
    if not dt:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return f'{dt.isoformat()}Z'


def build_analytics_payload(reference_date: date | None = None) -> dict:
    """Compute platform-wide meeting and action-item analytics directly from SQLite records."""
    ref = reference_date or _utc_today()
    meetings = db.session.execute(
        db.select(Meeting)
        .options(selectinload(Meeting.action_items))
        .order_by(Meeting.created_at.desc())
    ).scalars().all()

    all_items: list[ActionItem] = []
    activity_counts: dict[str, dict] = defaultdict(lambda: {'count': 0, 'completed_meetings': 0})
    per_meeting_insights: list[dict] = []

    for meeting in meetings:
        items = list(meeting.action_items or [])
        all_items.extend(items)

        metrics = compute_task_metrics(items, reference_date=ref)
        per_meeting_insights.append({
            'meeting_id': meeting.id,
            'meeting_title': meeting.filename,
            'status': meeting.status,
            'created_at': _to_utc_iso(meeting.created_at),
            **metrics,
        })

        if meeting.created_at:
            dt = meeting.created_at
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc)
            date_key = dt.strftime('%Y-%m-%d')
            activity_counts[date_key]['count'] += 1
            if meeting.status == 'completed':
                activity_counts[date_key]['completed_meetings'] += 1

    summary_metrics = compute_task_metrics(all_items, reference_date=ref)
    total_meetings = len(meetings)
    completed_count = summary_metrics['completed']
    overdue_count = summary_metrics['overdue']
    on_track_pending_count = max(0, summary_metrics['pending'] - overdue_count)

    priority_counts = {'high': 0, 'medium': 0, 'low': 0}
    for item in all_items:
        p = (item.priority or 'medium').strip().lower()
        if p not in priority_counts:
            p = 'medium'
        priority_counts[p] += 1

    meeting_activity = [
        {
            'date': day_key,
            'count': activity_counts[day_key]['count'],
            'completed_meetings': activity_counts[day_key]['completed_meetings'],
        }
        for day_key in sorted(activity_counts.keys())
    ]

    return {
        'summary': {
            'total_meetings': total_meetings,
            'total_action_items': summary_metrics['total'],
            'completed_action_items': summary_metrics['completed'],
            'pending_action_items': summary_metrics['pending'],
            'overdue_action_items': overdue_count,
            'completion_percentage': summary_metrics['completion_percentage'],
        },
        'status_distribution': [
            {'status': 'completed', 'label': 'Completed', 'count': completed_count},
            {'status': 'pending', 'label': 'Pending (On Track)', 'count': on_track_pending_count},
            {'status': 'overdue', 'label': 'Overdue', 'count': overdue_count},
        ],
        'priority_distribution': [
            {'priority': 'high', 'label': 'High', 'count': priority_counts['high']},
            {'priority': 'medium', 'label': 'Medium', 'count': priority_counts['medium']},
            {'priority': 'low', 'label': 'Low', 'count': priority_counts['low']},
        ],
        'meeting_activity': meeting_activity,
        'per_meeting_insights': per_meeting_insights,
    }


def query_global_action_items(
    status: str = 'all',
    priority: str = 'all',
    assignee: str = 'all',
    deadline: str = 'all',
    search_query: str = '',
    meeting_id: int | None = None,
    reference_date: date | None = None,
) -> dict:
    """
    Query action items across all meetings with validated filters and search.
    """
    ref = reference_date or _utc_today()

    # Collect distinct assignees across all items for the filter dropdown
    all_assignees_raw = db.session.execute(
        db.select(ActionItem.assignee).distinct()
    ).scalars().all()
    assignees = sorted(
        {(a or 'TBD').strip() or 'TBD' for a in all_assignees_raw},
        key=lambda val: (val.lower() == 'tbd', val.lower()),
    )

    total_count = int(db.session.execute(db.select(func.count(ActionItem.id))).scalar_one() or 0)

    stmt = (
        db.select(ActionItem, Meeting.filename, Meeting.created_at)
        .join(Meeting, ActionItem.meeting_id == Meeting.id)
    )

    if meeting_id is not None:
        stmt = stmt.where(ActionItem.meeting_id == meeting_id)

    if status == 'completed':
        stmt = stmt.where(ActionItem.is_completed.is_(True))
    elif status == 'pending':
        stmt = stmt.where(ActionItem.is_completed.is_(False))

    if priority != 'all':
        stmt = stmt.where(func.lower(ActionItem.priority) == priority)

    if assignee and assignee.lower() != 'all':
        stmt = stmt.where(func.lower(func.trim(ActionItem.assignee)) == assignee.strip().lower())

    if search_query:
        escaped = (
            search_query.strip()
            .replace('\\', '\\\\')
            .replace('%', '\\%')
            .replace('_', '\\_')
        )
        pattern = f'%{escaped}%'
        stmt = stmt.where(
            ActionItem.description.ilike(pattern, escape='\\')
            | Meeting.filename.ilike(pattern, escape='\\')
        )

    stmt = stmt.order_by(
        ActionItem.is_completed.asc(),
        Meeting.created_at.desc(),
        ActionItem.item_order.asc(),
        ActionItem.id.asc(),
    )

    rows = db.session.execute(stmt).all()

    items_payload: list[dict] = []
    for item, meeting_title, meeting_created_at in rows:
        deadline_status = classify_deadline(
            item.deadline,
            is_completed=bool(item.is_completed),
            reference_date=ref,
        )
        if deadline != 'all' and deadline_status != deadline:
            continue

        item_dict = item.to_dict()
        item_dict['meeting_title'] = meeting_title
        item_dict['meeting_created_at'] = _to_utc_iso(meeting_created_at)
        item_dict['deadline_status'] = deadline_status
        item_dict['is_overdue'] = deadline_status == 'overdue'
        items_payload.append(item_dict)

    return {
        'items': items_payload,
        'total_count': total_count,
        'filtered_count': len(items_payload),
        'assignees': assignees,
    }
