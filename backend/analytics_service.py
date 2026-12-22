import os
import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import current_app, has_app_context
from sqlalchemy import case, func

from models import ActionItem, Meeting, MeetingSummary, db
from storage_service import is_audio_reference_available

DEFAULT_APP_TIMEZONE = 'Asia/Kolkata'
_IST_FALLBACK = timezone(timedelta(hours=5, minutes=30), name='Asia/Kolkata')

ALLOWED_STATUS_FILTERS = {'all', 'pending', 'completed'}
ALLOWED_PRIORITY_FILTERS = {'all', 'low', 'medium', 'high'}
ALLOWED_DEADLINE_FILTERS = {'all', 'overdue', 'due_today', 'upcoming'}
ALLOWED_MEETING_ARCHIVED_FILTERS = {'active', 'archived', 'all'}
ALLOWED_MEETING_BOOLEAN_FILTERS = {'all', 'true', 'false'}
ALLOWED_MEETING_STATUS_FILTERS = {
    'all',
    'uploaded',
    'transcribing',
    'transcribed',
    'summarizing',
    'completed',
    'failed',
}
ALLOWED_MEETING_DATE_RANGES = {
    'all',
    'today',
    'yesterday',
    'last_7_days',
    'this_week',
    'last_30_days',
    'this_month',
    'last_month',
    'custom',
}
ISO_DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')

DEFAULT_MEETINGS_PER_PAGE = 20
DEFAULT_ACTION_ITEMS_PER_PAGE = 20
MAX_PAGE_SIZE = 100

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

WEEKDAY_NAMES = (
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
)

UNKNOWN_DEADLINE_TOKENS = {
    'tbd',
    'tba',
    'none',
    'n/a',
    'na',
    'unscheduled',
    'unknown',
    '-',
    'later',
    'soon',
    'asap',
    'when ready',
}


def get_app_timezone(tz_name: str | None = None):
    """
    Resolve the application timezone (default Asia/Kolkata).
    Falls back to fixed UTC+05:30 only if tzdata is missing for Asia/Kolkata.
    """
    configured = (tz_name or os.getenv('APP_TIMEZONE') or DEFAULT_APP_TIMEZONE).strip()
    if not configured:
        configured = DEFAULT_APP_TIMEZONE
    try:
        return ZoneInfo(configured)
    except ZoneInfoNotFoundError as exc:
        if configured in {'Asia/Kolkata', 'Asia/Calcutta', 'IST'}:
            return _IST_FALLBACK
        raise ValueError(f"Unsupported APP_TIMEZONE '{configured}'.") from exc


def get_app_now(now_utc: datetime | None = None, tz_name: str | None = None) -> datetime:
    """Return a timezone-aware datetime in the configured application timezone."""
    tz = get_app_timezone(tz_name)
    if now_utc is None:
        aware_utc = datetime.now(timezone.utc)
    elif now_utc.tzinfo is None:
        aware_utc = now_utc.replace(tzinfo=timezone.utc)
    else:
        aware_utc = now_utc.astimezone(timezone.utc)
    return aware_utc.astimezone(tz)


def get_app_today(now_utc: datetime | None = None, tz_name: str | None = None) -> date:
    """Return today's calendar date in the application timezone (Asia/Kolkata by default)."""
    return get_app_now(now_utc=now_utc, tz_name=tz_name).date()


def _to_app_date(dt: datetime | None, tz_name: str | None = None) -> date | None:
    """Convert a stored UTC datetime (naive or aware) to the application timezone date."""
    if not dt:
        return None
    tz = get_app_timezone(tz_name)
    aware = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    return aware.astimezone(tz).date()


def _to_utc_iso(dt: datetime | None) -> str | None:
    if not dt:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return f'{dt.isoformat()}Z'


def _strip_ordinal_suffixes(text: str) -> str:
    """Convert ordinals like '26th Nov 2026' -> '26 Nov 2026' without touching ordinary words."""
    return re.sub(r'\b(\d{1,2})(?:st|nd|rd|th)\b', r'\1', text, flags=re.IGNORECASE)


def parse_deadline_date(
    deadline_str: str | None,
    reference_date: date | None = None,
    tz_name: str | None = None,
) -> date | None:
    """
    Parse explicit calendar dates from deadline strings.
    Never guesses dates from ambiguous weekday names (e.g. 'Friday') or vague text ('This week').
    """
    if not deadline_str or not isinstance(deadline_str, str):
        return None
    cleaned = re.sub(r'\s+', ' ', deadline_str).strip()
    if not cleaned:
        return None

    ref = reference_date or get_app_today(tz_name=tz_name)

    # Check ISO date anywhere in string (e.g., "2026-11-26 5 PM IST")
    iso_match = re.search(r'\b(\d{4}-\d{2}-\d{2})\b', cleaned)
    if iso_match:
        try:
            return datetime.strptime(iso_match.group(1), '%Y-%m-%d').date()
        except ValueError:
            pass

    normalized = _strip_ordinal_suffixes(cleaned)
    # Remove common trailing time/qualifier clauses only after explicit date matching
    candidates = [normalized]
    stripped_tail = re.sub(
        r'\s+(?:at|by|before|@)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|ist|utc|eod)?\s*$',
        '',
        normalized,
        flags=re.IGNORECASE,
    ).strip()
    if stripped_tail and stripped_tail != normalized:
        candidates.append(stripped_tail)

    for candidate in candidates:
        for fmt in DATE_FORMATS:
            try:
                return datetime.strptime(candidate, fmt).date()
            except ValueError:
                continue

        for fmt in MONTH_DAY_FORMATS:
            try:
                parsed = datetime.strptime(candidate, fmt).date()
                return parsed.replace(year=ref.year)
            except ValueError:
                continue

    return None


def classify_deadline(
    deadline_str: str | None,
    is_completed: bool = False,
    reference_date: date | None = None,
    anchor_date: date | None = None,
    now_utc: datetime | None = None,
    tz_name: str | None = None,
) -> str:
    """
    Classify a deadline string into one of: 'overdue', 'due_today', 'upcoming', or 'none'.
    - Uses Asia/Kolkata as the default application timezone unless reference_date is explicitly given.
    - Completed tasks are never classified as 'overdue'.
    - Unknown deadlines ('TBD', etc.) and ambiguous weekday names without a reliable calendar date
      classify as 'none' rather than being guessed as upcoming or overdue.
    - Never alters the original deadline text.
    """
    if not deadline_str or not isinstance(deadline_str, str):
        return 'none'

    cleaned = re.sub(r'\s+', ' ', deadline_str).strip()
    lower = cleaned.lower()
    if not lower or lower in UNKNOWN_DEADLINE_TOKENS:
        return 'none'

    ref = reference_date or get_app_today(now_utc=now_utc, tz_name=tz_name)

    parsed_date = parse_deadline_date(cleaned, reference_date=ref, tz_name=tz_name)
    if parsed_date is not None:
        if parsed_date < ref:
            return 'none' if is_completed else 'overdue'
        if parsed_date == ref:
            return 'due_today'
        return 'upcoming'

    if any(re.search(rf'\b{re.escape(tok)}\b', lower) for tok in ('overdue', 'past due', 'yesterday')):
        return 'none' if is_completed else 'overdue'

    if lower in {'today', 'eod', 'end of day', 'by eod', 'tonight'} or re.search(r'\bdue\s+today\b', lower):
        return 'due_today'

    if re.search(r'\btomorrow\b', lower):
        if anchor_date is not None:
            target = anchor_date + timedelta(days=1)
            if target < ref:
                return 'none' if is_completed else 'overdue'
            if target == ref:
                return 'due_today'
        return 'upcoming'

    # Handle relative week expressions carefully using anchor_date when available
    if any(phrase in lower for phrase in ('next week', 'early next week', 'next sprint', 'next month')):
        if anchor_date is not None and 'next week' in lower:
            next_week_end = anchor_date + timedelta(days=(13 - anchor_date.weekday()))
            return 'upcoming' if ref <= next_week_end else 'none'
        return 'upcoming'

    if any(phrase in lower for phrase in ('this week', 'end of week')):
        if anchor_date is not None:
            week_end = anchor_date + timedelta(days=(6 - anchor_date.weekday()))
            return 'upcoming' if ref <= week_end else 'none'
        # Unanchored 'this week' is ambiguous without knowing which week was referenced
        return 'none'

    # Bare weekday names (e.g., 'Friday', 'Monday 5 PM') have no unambiguous calendar target
    if any(re.search(rf'\b{day}\b', lower) for day in WEEKDAY_NAMES):
        return 'none'

    return 'none'


def parse_pagination_params(
    args,
    default_per_page: int = DEFAULT_ACTION_ITEMS_PER_PAGE,
    max_per_page: int = MAX_PAGE_SIZE,
) -> tuple[int, int]:
    """Parse and strictly validate `page` and `per_page` query parameters."""
    raw_page = args.get('page', '1')
    raw_per_page = args.get('per_page', str(default_per_page))

    try:
        page = int(str(raw_page).strip())
    except (ValueError, TypeError) as exc:
        raise ValueError('page must be a positive integer.') from exc
    if page < 1:
        raise ValueError('page must be at least 1.')

    try:
        per_page = int(str(raw_per_page).strip())
    except (ValueError, TypeError) as exc:
        raise ValueError('per_page must be a positive integer.') from exc
    if per_page < 1 or per_page > max_per_page:
        raise ValueError(f'per_page must be between 1 and {max_per_page}.')

    return page, per_page


def compute_task_metrics(
    action_items,
    reference_date: date | None = None,
    meeting_created_at: datetime | None = None,
    now_utc: datetime | None = None,
    tz_name: str | None = None,
) -> dict:
    """Compute task counts, overdue count, and completion percentage for ActionItem records."""
    ref = reference_date or get_app_today(now_utc=now_utc, tz_name=tz_name)
    items = list(action_items or [])
    total = len(items)
    completed = sum(1 for item in items if bool(item.is_completed))
    pending = total - completed
    overdue = 0
    for item in items:
        if bool(item.is_completed):
            continue
        anchor_dt = meeting_created_at or getattr(item, 'created_at', None)
        anchor_date = _to_app_date(anchor_dt, tz_name=tz_name)
        if classify_deadline(
            item.deadline,
            is_completed=False,
            reference_date=ref,
            anchor_date=anchor_date,
            tz_name=tz_name,
        ) == 'overdue':
            overdue += 1

    completion_pct = round((completed / total) * 100.0, 1) if total > 0 else 0.0

    return {
        'total': total,
        'completed': completed,
        'pending': pending,
        'overdue': overdue,
        'completion_percentage': completion_pct,
    }


def _file_exists_safe(file_path: str | None) -> bool:
    backend_name = current_app.config.get('STORAGE_BACKEND') if has_app_context() else None
    return is_audio_reference_available(file_path, backend_name=backend_name)


def resolve_meeting_date_window(
    date_range: str = 'all',
    date_from: str | None = None,
    date_to: str | None = None,
    reference_date: date | None = None,
    tz_name: str | None = None,
) -> tuple[datetime | None, datetime | None, date | None, date | None]:
    """
    Validate and resolve meeting date-range filters in the configured application
    timezone (Asia/Kolkata by default) and convert bounds to UTC half-open
    [utc_start, utc_end) datetimes without altering stored timestamps.
    """
    normalized_range = (date_range or 'all').strip().lower()
    if normalized_range not in ALLOWED_MEETING_DATE_RANGES:
        raise ValueError(
            "Invalid date_range filter. Allowed: all, today, yesterday, last_7_days, "
            "this_week, last_30_days, this_month, last_month, custom."
        )

    raw_from = (date_from or '').strip()
    raw_to = (date_to or '').strip()
    has_explicit = bool(raw_from or raw_to)

    if has_explicit and normalized_range not in {'all', 'custom'}:
        raise ValueError('Cannot combine preset date_range with explicit date_from/date_to.')

    start_day: date | None = None
    end_day: date | None = None
    ref = reference_date or get_app_today(tz_name=tz_name)

    if has_explicit:
        if raw_from:
            if not ISO_DATE_RE.match(raw_from):
                raise ValueError('date_from must use YYYY-MM-DD format.')
            try:
                start_day = date.fromisoformat(raw_from)
            except ValueError as exc:
                raise ValueError('date_from is not a valid calendar date.') from exc
        if raw_to:
            if not ISO_DATE_RE.match(raw_to):
                raise ValueError('date_to must use YYYY-MM-DD format.')
            try:
                end_day = date.fromisoformat(raw_to)
            except ValueError as exc:
                raise ValueError('date_to is not a valid calendar date.') from exc
        if start_day and end_day and start_day > end_day:
            raise ValueError('date_from cannot be after date_to.')
    elif normalized_range not in {'all', 'custom'}:
        if normalized_range == 'today':
            start_day = ref
            end_day = ref
        elif normalized_range == 'yesterday':
            start_day = ref - timedelta(days=1)
            end_day = start_day
        elif normalized_range == 'last_7_days':
            start_day = ref - timedelta(days=6)
            end_day = ref
        elif normalized_range == 'this_week':
            # Monday (0) through Sunday (6) / ref in IST
            start_day = ref - timedelta(days=ref.weekday())
            end_day = ref
        elif normalized_range == 'last_30_days':
            start_day = ref - timedelta(days=29)
            end_day = ref
        elif normalized_range == 'this_month':
            start_day = ref.replace(day=1)
            end_day = ref
        elif normalized_range == 'last_month':
            first_of_this_month = ref.replace(day=1)
            end_day = first_of_this_month - timedelta(days=1)
            start_day = end_day.replace(day=1)

    tz = get_app_timezone(tz_name)
    utc_start = (
        datetime(start_day.year, start_day.month, start_day.day, 0, 0, 0, tzinfo=tz).astimezone(timezone.utc)
        if start_day is not None
        else None
    )
    utc_end = (
        datetime(end_day.year, end_day.month, end_day.day, 0, 0, 0, tzinfo=tz)
        .astimezone(timezone.utc) + timedelta(days=1)
        if end_day is not None
        else None
    )
    return utc_start, utc_end, start_day, end_day


def _apply_meeting_list_filters(
    stmt,
    search_query: str = '',
    status: str = 'all',
    archived: str = 'active',
    favorite: str = 'all',
    pinned: str = 'all',
    utc_start: datetime | None = None,
    utc_end: datetime | None = None,
):
    """Apply consistent search, status, organization, and date-window predicates to meeting queries."""
    normalized_archived = (archived or 'active').strip().lower()
    if normalized_archived == 'active':
        stmt = stmt.where(Meeting.is_archived.is_(False))
    elif normalized_archived == 'archived':
        stmt = stmt.where(Meeting.is_archived.is_(True))

    normalized_favorite = (favorite or 'all').strip().lower()
    if normalized_favorite == 'true':
        stmt = stmt.where(Meeting.is_favorite.is_(True))
    elif normalized_favorite == 'false':
        stmt = stmt.where(Meeting.is_favorite.is_(False))

    normalized_pinned = (pinned or 'all').strip().lower()
    if normalized_pinned == 'true':
        stmt = stmt.where(Meeting.is_pinned.is_(True))
    elif normalized_pinned == 'false':
        stmt = stmt.where(Meeting.is_pinned.is_(False))

    normalized_status = (status or 'all').strip().lower()
    if normalized_status and normalized_status != 'all':
        stmt = stmt.where(func.lower(Meeting.status) == normalized_status)

    trimmed_q = (search_query or '').strip()
    if trimmed_q:
        escaped = (
            trimmed_q
            .replace('/', '//')
            .replace('%', '/%')
            .replace('_', '/_')
        )
        pattern = f'%{escaped}%'
        stmt = stmt.where(
            Meeting.filename.ilike(pattern, escape='/')
            | Meeting.title.ilike(pattern, escape='/')
            | Meeting.language.ilike(pattern, escape='/')
            | Meeting.summary_type.ilike(pattern, escape='/')
            | Meeting.status.ilike(pattern, escape='/')
            | Meeting.summaries.any(MeetingSummary.summary_type.ilike(pattern, escape='/'))
        )

    if utc_start is not None:
        stmt = stmt.where(Meeting.created_at >= utc_start)
    if utc_end is not None:
        stmt = stmt.where(Meeting.created_at < utc_end)

    return stmt


def count_active_pending_action_items() -> int:
    """Count pending action items belonging to active (non-archived) meetings."""
    return int(
        db.session.execute(
            db.select(func.count(ActionItem.id))
            .join(Meeting, ActionItem.meeting_id == Meeting.id)
            .where(ActionItem.is_completed.is_(False), Meeting.is_archived.is_(False))
        ).scalar_one()
        or 0
    )


def list_paginated_meetings(
    page: int = 1,
    per_page: int = DEFAULT_MEETINGS_PER_PAGE,
    search_query: str = '',
    status: str = 'all',
    archived: str = 'active',
    favorite: str = 'all',
    pinned: str = 'all',
    date_range: str = 'all',
    date_from: str | None = None,
    date_to: str | None = None,
    reference_date: date | None = None,
    tz_name: str | None = None,
) -> dict:
    """
    Fetch paginated lightweight meeting metadata across the database with
    server-side search, status, organization (pinned/favorite/archived), and
    timezone-aware date range filtering, keeping pinned meetings first across pages.
    """
    ref = reference_date or get_app_today(tz_name=tz_name)
    normalized_status = (status or 'all').strip().lower()
    if normalized_status not in ALLOWED_MEETING_STATUS_FILTERS:
        raise ValueError(
            "Invalid status filter. Allowed: all, uploaded, transcribing, "
            "transcribed, summarizing, completed, failed."
        )
    normalized_archived = (archived or 'active').strip().lower()
    if normalized_archived not in ALLOWED_MEETING_ARCHIVED_FILTERS:
        raise ValueError("Invalid archived filter. Allowed: active, archived, all.")
    normalized_favorite = (favorite or 'all').strip().lower()
    if normalized_favorite not in ALLOWED_MEETING_BOOLEAN_FILTERS:
        raise ValueError("Invalid favorite filter. Allowed: all, true, false.")
    normalized_pinned = (pinned or 'all').strip().lower()
    if normalized_pinned not in ALLOWED_MEETING_BOOLEAN_FILTERS:
        raise ValueError("Invalid pinned filter. Allowed: all, true, false.")

    trimmed_q = (search_query or '').strip()
    normalized_range = (date_range or 'all').strip().lower()
    utc_start, utc_end, resolved_from, resolved_to = resolve_meeting_date_window(
        date_range=normalized_range,
        date_from=date_from,
        date_to=date_to,
        reference_date=ref,
        tz_name=tz_name,
    )

    active_total = int(
        db.session.execute(
            db.select(func.count(Meeting.id)).where(Meeting.is_archived.is_(False))
        ).scalar_one()
        or 0
    )
    archived_total = int(
        db.session.execute(
            db.select(func.count(Meeting.id)).where(Meeting.is_archived.is_(True))
        ).scalar_one()
        or 0
    )
    favorites_total = int(
        db.session.execute(
            db.select(func.count(Meeting.id)).where(
                Meeting.is_archived.is_(False), Meeting.is_favorite.is_(True)
            )
        ).scalar_one()
        or 0
    )
    pinned_total = int(
        db.session.execute(
            db.select(func.count(Meeting.id)).where(
                Meeting.is_archived.is_(False), Meeting.is_pinned.is_(True)
            )
        ).scalar_one()
        or 0
    )

    if normalized_archived == 'archived':
        total_unfiltered = archived_total
    elif normalized_archived == 'all':
        total_unfiltered = active_total + archived_total
    else:
        total_unfiltered = active_total

    count_stmt = _apply_meeting_list_filters(
        db.select(func.count(Meeting.id)),
        search_query=trimmed_q,
        status=normalized_status,
        archived=normalized_archived,
        favorite=normalized_favorite,
        pinned=normalized_pinned,
        utc_start=utc_start,
        utc_end=utc_end,
    )
    total = int(db.session.execute(count_stmt).scalar_one() or 0)
    pages = max(1, (total + per_page - 1) // per_page) if total > 0 else 0

    total_pending_action_items = count_active_pending_action_items()

    filters_meta = {
        'q': trimmed_q,
        'status': normalized_status,
        'archived': normalized_archived,
        'favorite': normalized_favorite,
        'pinned': normalized_pinned,
        'date_range': normalized_range,
        'date_from': resolved_from.isoformat() if resolved_from else None,
        'date_to': resolved_to.isoformat() if resolved_to else None,
    }

    if total == 0 or (pages > 0 and page > pages):
        return {
            'items': [],
            'total': total,
            'total_unfiltered': total_unfiltered,
            'active_total': active_total,
            'archived_total': archived_total,
            'favorites_total': favorites_total,
            'pinned_total': pinned_total,
            'page': page,
            'per_page': per_page,
            'pages': pages,
            'has_next': False,
            'has_prev': page > 1 and total > 0,
            'total_pending_action_items': total_pending_action_items,
            'filters': filters_meta,
        }

    has_transcript_col = (
        Meeting.transcript.is_not(None) & (func.length(func.trim(Meeting.transcript)) > 0)
    ).label('has_transcript')
    has_summary_col = (
        Meeting.summary.is_not(None) & (func.length(func.trim(Meeting.summary)) > 0)
    ).label('has_summary')

    stmt = _apply_meeting_list_filters(
        db.select(
            Meeting.id,
            Meeting.filename,
            Meeting.title,
            Meeting.file_path,
            Meeting.summary_type,
            Meeting.language,
            Meeting.duration,
            Meeting.is_pinned,
            Meeting.is_favorite,
            Meeting.is_archived,
            Meeting.status,
            Meeting.created_at,
            has_transcript_col,
            has_summary_col,
        ),
        search_query=trimmed_q,
        status=normalized_status,
        archived=normalized_archived,
        favorite=normalized_favorite,
        pinned=normalized_pinned,
        utc_start=utc_start,
        utc_end=utc_end,
    ).order_by(Meeting.is_pinned.desc(), Meeting.created_at.desc(), Meeting.id.desc()).offset((page - 1) * per_page).limit(per_page)
    rows = db.session.execute(stmt).all()
    meeting_ids = [row.id for row in rows]

    items_by_meeting: dict[int, list] = defaultdict(list)
    if meeting_ids:
        item_rows = db.session.execute(
            db.select(
                ActionItem.meeting_id,
                ActionItem.is_completed,
                ActionItem.deadline,
                ActionItem.created_at,
            ).where(ActionItem.meeting_id.in_(meeting_ids))
        ).all()
        for item_row in item_rows:
            items_by_meeting[item_row.meeting_id].append(
                SimpleNamespace(
                    is_completed=item_row.is_completed,
                    deadline=item_row.deadline,
                    created_at=item_row.created_at,
                )
            )

    items_payload = []
    for row in rows:
        custom_title = (row.title or '').strip() or None
        items_payload.append({
            'id': row.id,
            'filename': row.filename,
            'title': custom_title,
            'display_title': custom_title or row.filename,
            'summary_type': row.summary_type or 'executive',
            'language': row.language,
            'duration': row.duration,
            'is_pinned': bool(row.is_pinned),
            'is_favorite': bool(row.is_favorite),
            'is_archived': bool(row.is_archived),
            'has_audio': _file_exists_safe(row.file_path),
            'has_transcript': bool(row.has_transcript),
            'has_summary': bool(row.has_summary),
            'status': row.status,
            'created_at': _to_utc_iso(row.created_at),
            'task_insights': compute_task_metrics(
                items_by_meeting.get(row.id, []),
                reference_date=ref,
                meeting_created_at=row.created_at,
                tz_name=tz_name,
            ),
        })

    return {
        'items': items_payload,
        'total': total,
        'total_unfiltered': total_unfiltered,
        'active_total': active_total,
        'archived_total': archived_total,
        'favorites_total': favorites_total,
        'pinned_total': pinned_total,
        'page': page,
        'per_page': per_page,
        'pages': pages,
        'has_next': page < pages,
        'has_prev': page > 1,
        'total_pending_action_items': total_pending_action_items,
        'filters': filters_meta,
    }


def build_analytics_payload(
    reference_date: date | None = None,
    now_utc: datetime | None = None,
    tz_name: str | None = None,
) -> dict:
    """
    Compute platform-wide active meeting and action-item analytics via SQL aggregations
    (excluding archived meetings) without loading transcript or summary text blobs into memory.
    """
    ref = reference_date or get_app_today(now_utc=now_utc, tz_name=tz_name)

    meeting_rows = db.session.execute(
        db.select(
            Meeting.id,
            Meeting.filename,
            Meeting.title,
            Meeting.status,
            Meeting.created_at,
        )
        .where(Meeting.is_archived.is_(False))
        .order_by(Meeting.created_at.desc(), Meeting.id.desc())
    ).all()

    archived_meetings_count = int(
        db.session.execute(
            db.select(func.count(Meeting.id)).where(Meeting.is_archived.is_(True))
        ).scalar_one()
        or 0
    )

    total_meetings = len(meeting_rows)
    meeting_created_map = {row.id: row.created_at for row in meeting_rows}

    # Aggregate daily activity in configured application timezone (Asia/Kolkata by default)
    activity_counts: dict[str, dict] = defaultdict(lambda: {'count': 0, 'completed_meetings': 0})
    for row in meeting_rows:
        if row.created_at:
            app_date = _to_app_date(row.created_at, tz_name=tz_name)
            if app_date is not None:
                date_key = app_date.isoformat()
                activity_counts[date_key]['count'] += 1
                if row.status == 'completed':
                    activity_counts[date_key]['completed_meetings'] += 1

    # SQL aggregation: global and per-meeting task totals & completions for active meetings
    per_meeting_agg_rows = db.session.execute(
        db.select(
            ActionItem.meeting_id,
            func.count(ActionItem.id).label('total'),
            func.coalesce(
                func.sum(case((ActionItem.is_completed.is_(True), 1), else_=0)),
                0,
            ).label('completed'),
        )
        .join(Meeting, ActionItem.meeting_id == Meeting.id)
        .where(Meeting.is_archived.is_(False))
        .group_by(ActionItem.meeting_id)
    ).all()
    counts_by_meeting = {
        row.meeting_id: (int(row.total or 0), int(row.completed or 0))
        for row in per_meeting_agg_rows
    }

    # SQL aggregation: priority distribution for active meetings
    normalized_priority = func.lower(
        func.coalesce(ActionItem.priority, 'medium')
    )
    priority_rows = db.session.execute(
        db.select(
            normalized_priority.label('norm_priority'),
            func.count(ActionItem.id).label('cnt'),
        )
        .join(Meeting, ActionItem.meeting_id == Meeting.id)
        .where(Meeting.is_archived.is_(False))
        .group_by(normalized_priority)
    ).all()

    priority_counts = {'high': 0, 'medium': 0, 'low': 0}
    for row in priority_rows:
        p = (row.norm_priority or 'medium').strip().lower()
        if p not in priority_counts:
            p = 'medium'
        priority_counts[p] += int(row.cnt or 0)

    # Fetch only pending deadlines from active meetings to compute overdue status accurately in Asia/Kolkata
    pending_deadline_rows = db.session.execute(
        db.select(
            ActionItem.meeting_id,
            ActionItem.deadline,
            ActionItem.created_at,
        )
        .join(Meeting, ActionItem.meeting_id == Meeting.id)
        .where(ActionItem.is_completed.is_(False), Meeting.is_archived.is_(False))
    ).all()

    overdue_by_meeting: dict[int, int] = defaultdict(int)
    for item_row in pending_deadline_rows:
        anchor_dt = meeting_created_map.get(item_row.meeting_id) or item_row.created_at
        anchor_date = _to_app_date(anchor_dt, tz_name=tz_name)
        if classify_deadline(
            item_row.deadline,
            is_completed=False,
            reference_date=ref,
            anchor_date=anchor_date,
            tz_name=tz_name,
        ) == 'overdue':
            overdue_by_meeting[item_row.meeting_id] += 1

    per_meeting_insights: list[dict] = []
    total_tasks = 0
    completed_tasks = 0
    total_overdue = 0

    for row in meeting_rows:
        m_total, m_completed = counts_by_meeting.get(row.id, (0, 0))
        m_pending = max(0, m_total - m_completed)
        m_overdue = overdue_by_meeting.get(row.id, 0)
        m_pct = round((m_completed / m_total) * 100.0, 1) if m_total > 0 else 0.0

        total_tasks += m_total
        completed_tasks += m_completed
        total_overdue += m_overdue

        per_meeting_insights.append({
            'meeting_id': row.id,
            'meeting_title': (row.title or '').strip() or row.filename,
            'status': row.status,
            'created_at': _to_utc_iso(row.created_at),
            'total': m_total,
            'completed': m_completed,
            'pending': m_pending,
            'overdue': m_overdue,
            'completion_percentage': m_pct,
        })

    pending_tasks = max(0, total_tasks - completed_tasks)
    on_track_pending_count = max(0, pending_tasks - total_overdue)
    completion_pct = round((completed_tasks / total_tasks) * 100.0, 1) if total_tasks > 0 else 0.0

    meeting_activity = [
        {
            'date': day_key,
            'count': activity_counts[day_key]['count'],
            'completed_meetings': activity_counts[day_key]['completed_meetings'],
        }
        for day_key in sorted(activity_counts.keys())
    ]

    return {
        'timezone': (tz_name or os.getenv('APP_TIMEZONE') or DEFAULT_APP_TIMEZONE).strip() or DEFAULT_APP_TIMEZONE,
        'archived_meetings': archived_meetings_count,
        'summary': {
            'total_meetings': total_meetings,
            'total_action_items': total_tasks,
            'completed_action_items': completed_tasks,
            'pending_action_items': pending_tasks,
            'overdue_action_items': total_overdue,
            'completion_percentage': completion_pct,
        },
        'status_distribution': [
            {'status': 'completed', 'label': 'Completed', 'count': completed_tasks},
            {'status': 'pending', 'label': 'Pending (On Track)', 'count': on_track_pending_count},
            {'status': 'overdue', 'label': 'Overdue', 'count': total_overdue},
        ],
        'priority_distribution': [
            {'priority': 'high', 'label': 'High', 'count': priority_counts['high']},
            {'priority': 'medium', 'label': 'Medium', 'count': priority_counts['medium']},
            {'priority': 'low', 'label': 'Low', 'count': priority_counts['low']},
        ],
        'meeting_activity': meeting_activity,
        'per_meeting_insights': per_meeting_insights,
    }


def _apply_global_action_item_filters(
    stmt,
    status: str,
    priority: str,
    assignee: str,
    search_query: str,
    meeting_id: int | None,
):
    stmt = stmt.where(Meeting.is_archived.is_(False))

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
            .replace('/', '//')
            .replace('%', '/%')
            .replace('_', '/_')
        )
        pattern = f'%{escaped}%'
        stmt = stmt.where(
            ActionItem.description.ilike(pattern, escape='/')
            | Meeting.filename.ilike(pattern, escape='/')
            | Meeting.title.ilike(pattern, escape='/')
        )

    return stmt


def query_global_action_items(
    status: str = 'all',
    priority: str = 'all',
    assignee: str = 'all',
    deadline: str = 'all',
    search_query: str = '',
    meeting_id: int | None = None,
    page: int = 1,
    per_page: int = DEFAULT_ACTION_ITEMS_PER_PAGE,
    reference_date: date | None = None,
    now_utc: datetime | None = None,
    tz_name: str | None = None,
) -> dict:
    """
    Query action items across all active (non-archived) meetings with validated SQL filters,
    search, Asia/Kolkata deadline classification, and pagination.
    """
    ref = reference_date or get_app_today(now_utc=now_utc, tz_name=tz_name)

    all_assignees_raw = db.session.execute(
        db.select(ActionItem.assignee)
        .join(Meeting, ActionItem.meeting_id == Meeting.id)
        .where(Meeting.is_archived.is_(False))
        .distinct()
    ).scalars().all()
    assignees = sorted(
        {(a or 'TBD').strip() or 'TBD' for a in all_assignees_raw},
        key=lambda val: (val.lower() == 'tbd', val.lower()),
    )

    total_count = int(
        db.session.execute(
            db.select(func.count(ActionItem.id))
            .select_from(ActionItem)
            .join(Meeting, ActionItem.meeting_id == Meeting.id)
            .where(Meeting.is_archived.is_(False))
        ).scalar_one()
        or 0
    )

    order_clauses = (
        ActionItem.is_completed.asc(),
        Meeting.created_at.desc(),
        ActionItem.item_order.asc(),
        ActionItem.id.asc(),
    )

    if deadline == 'all':
        count_stmt = (
            db.select(func.count(ActionItem.id))
            .select_from(ActionItem)
            .join(Meeting, ActionItem.meeting_id == Meeting.id)
        )
        count_stmt = _apply_global_action_item_filters(
            count_stmt, status, priority, assignee, search_query, meeting_id
        )
        filtered_count = int(db.session.execute(count_stmt).scalar_one() or 0)

        data_stmt = (
            db.select(ActionItem, Meeting.filename, Meeting.title, Meeting.created_at)
            .join(Meeting, ActionItem.meeting_id == Meeting.id)
        )
        data_stmt = _apply_global_action_item_filters(
            data_stmt, status, priority, assignee, search_query, meeting_id
        )
        data_stmt = (
            data_stmt.order_by(*order_clauses)
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
        rows = db.session.execute(data_stmt).all()
    else:
        # Filter lightweight deadline columns first, then hydrate only the active page
        candidate_stmt = (
            db.select(
                ActionItem.id,
                ActionItem.deadline,
                ActionItem.is_completed,
                ActionItem.created_at,
                Meeting.created_at.label('meeting_created_at'),
            )
            .join(Meeting, ActionItem.meeting_id == Meeting.id)
        )
        candidate_stmt = _apply_global_action_item_filters(
            candidate_stmt, status, priority, assignee, search_query, meeting_id
        )
        candidate_stmt = candidate_stmt.order_by(*order_clauses)
        candidates = db.session.execute(candidate_stmt).all()

        matched_ids: list[int] = []
        for cand in candidates:
            anchor_date = _to_app_date(cand.meeting_created_at or cand.created_at, tz_name=tz_name)
            d_status = classify_deadline(
                cand.deadline,
                is_completed=bool(cand.is_completed),
                reference_date=ref,
                anchor_date=anchor_date,
                tz_name=tz_name,
            )
            if d_status == deadline:
                matched_ids.append(cand.id)

        filtered_count = len(matched_ids)
        start_idx = (page - 1) * per_page
        page_ids = matched_ids[start_idx:start_idx + per_page]

        if page_ids:
            row_map = {
                row[0].id: row
                for row in db.session.execute(
                    db.select(ActionItem, Meeting.filename, Meeting.title, Meeting.created_at)
                    .join(Meeting, ActionItem.meeting_id == Meeting.id)
                    .where(ActionItem.id.in_(page_ids))
                ).all()
            }
            rows = [row_map[item_id] for item_id in page_ids if item_id in row_map]
        else:
            rows = []

    pages = max(1, (filtered_count + per_page - 1) // per_page) if filtered_count > 0 else 0

    items_payload: list[dict] = []
    for item, meeting_filename, meeting_custom_title, meeting_created_at in rows:
        anchor_date = _to_app_date(meeting_created_at or item.created_at, tz_name=tz_name)
        deadline_status = classify_deadline(
            item.deadline,
            is_completed=bool(item.is_completed),
            reference_date=ref,
            anchor_date=anchor_date,
            tz_name=tz_name,
        )
        item_dict = item.to_dict()
        item_dict['meeting_title'] = (meeting_custom_title or '').strip() or meeting_filename
        item_dict['meeting_created_at'] = _to_utc_iso(meeting_created_at)
        item_dict['deadline_status'] = deadline_status
        item_dict['is_overdue'] = deadline_status == 'overdue'
        items_payload.append(item_dict)

    return {
        'items': items_payload,
        'total_count': total_count,
        'filtered_count': filtered_count,
        'total': filtered_count,
        'page': page,
        'per_page': per_page,
        'pages': pages,
        'has_next': page < pages,
        'has_prev': page > 1 and filtered_count > 0,
        'assignees': assignees,
        'timezone': (tz_name or os.getenv('APP_TIMEZONE') or DEFAULT_APP_TIMEZONE).strip() or DEFAULT_APP_TIMEZONE,
    }
