import csv
import io
import json
import re
from datetime import timezone
from pathlib import Path
from xml.sax.saxutils import escape

from docx import Document
from docx.shared import Inches, Pt, RGBColor
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from ai_service import SUMMARY_TYPE_SPECS, normalize_summary_type
from models import MeetingSummary


class ExportDataError(ValueError):
    """Raised when required meeting export data is missing or invalid."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


def _strip_markdown_inline(text: str) -> str:
    """Convert inline markdown formatting into clean plain text."""
    cleaned = (text or '').strip()
    cleaned = re.sub(r'\*\*(.+?)\*\*', r'\1', cleaned)
    cleaned = re.sub(r'__(.+?)__', r'\1', cleaned)
    cleaned = re.sub(r'(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)', r'\1', cleaned)
    cleaned = re.sub(r'`([^`]+)`', r'\1', cleaned)
    return re.sub(r'\s+', ' ', cleaned).strip()


def _parse_markdown_sections(markdown_text: str) -> dict[str, list[str]]:
    """Extract normalized section lists from stored markdown summary text."""
    sections: dict[str, list[str]] = {
        'overview': [],
        'key_decisions': [],
        'discussion_highlights': [],
        'next_steps': [],
    }
    if not markdown_text:
        return sections

    current_bucket = 'overview'
    for raw_line in markdown_text.splitlines():
        stripped = raw_line.strip()
        if not stripped or re.match(r'^[-*_]{3,}$', stripped):
            continue

        if stripped.startswith('## ') or stripped.startswith('### '):
            heading = stripped.lstrip('#').strip().lower()
            if 'decision' in heading:
                current_bucket = 'key_decisions'
            elif 'action' in heading or 'task' in heading:
                current_bucket = '_skip_action'
            elif 'next step' in heading or 'follow' in heading:
                current_bucket = 'next_steps'
            elif 'discussion' in heading or 'highlight' in heading or 'architecture' in heading or 'impact' in heading or 'theme' in heading:
                current_bucket = 'discussion_highlights'
            else:
                current_bucket = 'overview'
            continue

        if current_bucket == '_skip_action':
            continue

        bullet_text = re.sub(r'^[-*•]\s+', '', stripped)
        bullet_text = _strip_markdown_inline(bullet_text)
        if bullet_text:
            sections[current_bucket].append(bullet_text)

    return sections


def resolve_meeting_summary_data(meeting, raw_summary_type: str | None) -> dict:
    """
    Resolve the requested summary perspective and persisted action items for a meeting.
    Raises ExportDataError if summary_type is invalid or that perspective has no summary.
    """
    try:
        summary_type = normalize_summary_type(raw_summary_type)
    except ValueError as exc:
        raise ExportDataError(str(exc), status_code=400) from exc

    spec = SUMMARY_TYPE_SPECS[summary_type]
    summary_record = next(
        (rec for rec in (meeting.summaries or []) if rec.summary_type == summary_type),
        None,
    )

    markdown_text = None
    structured_data = None
    if summary_record:
        markdown_text = summary_record.content_markdown
        if summary_record.structured_json:
            try:
                structured_data = json.loads(summary_record.structured_json)
            except (json.JSONDecodeError, TypeError):
                structured_data = None
    elif meeting.summary and (meeting.summary_type or 'executive') == summary_type:
        markdown_text = meeting.summary

    if not markdown_text or not markdown_text.strip():
        raise ExportDataError(
            f"No {spec['label']} summary is available for this meeting yet. Please generate it before exporting.",
            status_code=400,
        )

    if isinstance(structured_data, dict):
        sections = {
            'overview': [str(x).strip() for x in (structured_data.get('executive_summary') or []) if str(x).strip()],
            'key_decisions': [str(x).strip() for x in (structured_data.get('key_decisions') or []) if str(x).strip()],
            'discussion_highlights': [str(x).strip() for x in (structured_data.get('discussion_highlights') or []) if str(x).strip()],
            'next_steps': [str(x).strip() for x in (structured_data.get('next_steps') or []) if str(x).strip()],
        }
    else:
        sections = _parse_markdown_sections(markdown_text)

    return {
        'summary_type': summary_type,
        'summary_label': spec['label'],
        'highlight_heading': spec['highlight_heading'],
        'markdown': markdown_text,
        'sections': sections,
        'action_items': list(meeting.action_items or []),
    }


def format_meeting_date(dt) -> str:
    """Format meeting datetime consistently in UTC ISO-readable format."""
    if not dt:
        return 'N/A'
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime('%Y-%m-%d %H:%M UTC')


def build_export_filename(raw_title: str | None, suffix: str, ext: str) -> str:
    """Create a safe Content-Disposition filename without path traversal or header injection."""
    stem = Path((raw_title or 'meeting').replace('\\', '/')).stem
    safe_stem = re.sub(r'[^A-Za-z0-9._-]+', '_', stem).strip('._-') or 'meeting'
    safe_stem = safe_stem[:100]
    return f'{safe_stem}_{suffix}.{ext}'


UNICODE_DIRECT_NORMALIZATION = {
    '\u2010': '-',   # Hyphen
    '\u2011': '-',   # Non-breaking hyphen (frequently missing in Arial/Calibri, causes square boxes)
    '\u2012': '-',   # Figure dash
    '\u2212': '-',   # Minus sign
    '\u2043': '-',   # Hyphen bullet
    '\u00a0': ' ',   # No-break space
    '\u2002': ' ',   # En space
    '\u2003': ' ',   # Em space
    '\u2004': ' ',
    '\u2005': ' ',
    '\u2006': ' ',
    '\u2007': ' ',   # Figure space
    '\u2008': ' ',
    '\u2009': ' ',   # Thin space
    '\u200a': ' ',   # Hair space
    '\u202f': ' ',   # Narrow no-break space (e.g., "6–8\u202fp.m.")
    '\u205f': ' ',   # Medium mathematical space
    '\u200b': '',    # Zero-width space
    '\u200c': '',    # Zero-width non-joiner
    '\u200d': '',    # Zero-width joiner
    '\ufeff': '',    # BOM / ZWNBSP
    '\ufe0e': '',    # Variation selector
    '\ufe0f': '',    # Emoji variation selector
}

UNICODE_GLYPH_FALLBACKS = {
    '\u2013': '-',     # En dash
    '\u2014': '--',    # Em dash
    '\u2015': '--',    # Horizontal bar
    '\u2018': "'",     # Left single quote
    '\u2019': "'",     # Right single quote
    '\u201a': ',',     # Single low-9 quote
    '\u201c': '"',     # Left double quote
    '\u201d': '"',     # Right double quote
    '\u201e': '"',     # Double low-9 quote
    '\u2022': '-',     # Bullet
    '\u2026': '...',   # Ellipsis
    '\u2705': '[Done]',
    '\u2713': '[x]',
    '\u2714': '[x]',
    '\u2717': '[ ]',
    '\u2610': '[ ]',
    '\u2611': '[x]',
    '\u2192': '->',
    '\u2190': '<-',
    '\u2264': '<=',
    '\u2265': '>=',
    '\u00b7': '-',
}

_FONT_SUPPORTED_CODEPOINTS: dict[str, set[int]] = {}


def _register_pdf_fonts() -> tuple[str, str]:
    """
    Register a Unicode-capable TrueType font pair when available on the host OS,
    preferring fonts with broad punctuation/symbol coverage (DejaVuSans, SegoeUI)
    before Arial, and falling back safely to Helvetica.
    """
    candidates = [
        ('DejaVuSans', 'DejaVuSans-Bold', [
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        ]),
        ('SegoeUI', 'SegoeUI-Bold', [
            'C:/Windows/Fonts/segoeui.ttf',
            'C:/Windows/Fonts/segoeuib.ttf',
        ]),
        ('ArialUnicode', 'ArialUnicode-Bold', [
            'C:/Windows/Fonts/arial.ttf',
            'C:/Windows/Fonts/arialbd.ttf',
        ]),
    ]

    registered = set(pdfmetrics.getRegisteredFontNames())
    for regular_name, bold_name, paths in candidates:
        reg_path, bold_path = Path(paths[0]), Path(paths[1])
        if reg_path.is_file() and bold_path.is_file():
            try:
                if regular_name not in registered:
                    reg_font = TTFont(regular_name, str(reg_path))
                    pdfmetrics.registerFont(reg_font)
                    _FONT_SUPPORTED_CODEPOINTS[regular_name] = set(reg_font.face.charToGlyph.keys())
                elif regular_name not in _FONT_SUPPORTED_CODEPOINTS:
                    _FONT_SUPPORTED_CODEPOINTS[regular_name] = set(
                        pdfmetrics.getFont(regular_name).face.charToGlyph.keys()
                    )

                if bold_name not in registered:
                    bold_font = TTFont(bold_name, str(bold_path))
                    pdfmetrics.registerFont(bold_font)
                    _FONT_SUPPORTED_CODEPOINTS[bold_name] = set(bold_font.face.charToGlyph.keys())
                elif bold_name not in _FONT_SUPPORTED_CODEPOINTS:
                    _FONT_SUPPORTED_CODEPOINTS[bold_name] = set(
                        pdfmetrics.getFont(bold_name).face.charToGlyph.keys()
                    )
                return regular_name, bold_name
            except Exception:
                continue

    return 'Helvetica', 'Helvetica-Bold'


def normalize_pdf_text(text: str, font_name: str = 'Helvetica') -> str:
    """
    Normalize invisible/non-breaking punctuation (such as U+2011 non-breaking hyphen
    and U+202F narrow space) and map any character missing from the selected PDF
    font's glyph table to a readable ASCII equivalent without altering ordinary text.
    """
    raw = str(text or '')
    out_chars: list[str] = []
    supported_cps = _FONT_SUPPORTED_CODEPOINTS.get(font_name)

    for ch in raw:
        if ch in UNICODE_DIRECT_NORMALIZATION:
            out_chars.append(UNICODE_DIRECT_NORMALIZATION[ch])
            continue

        if supported_cps is not None:
            if ord(ch) < 32 and ch not in ('\n', '\t'):
                continue
            if ch in ('\n', '\t') or ord(ch) in supported_cps:
                out_chars.append(ch)
            elif ch in UNICODE_GLYPH_FALLBACKS:
                out_chars.append(UNICODE_GLYPH_FALLBACKS[ch])
            else:
                out_chars.append('?')
        else:
            # Built-in Type1 Helvetica fallback (WinAnsi/Latin-1)
            if ch in UNICODE_GLYPH_FALLBACKS:
                out_chars.append(UNICODE_GLYPH_FALLBACKS[ch])
            else:
                try:
                    ch.encode('latin-1')
                    out_chars.append(ch)
                except UnicodeEncodeError:
                    out_chars.append('?')

    return ''.join(out_chars)


def _safe_pdf_text(text: str, font_name: str) -> str:
    """Normalize unsupported PDF glyphs and escape XML entities for ReportLab Paragraphs."""
    return escape(normalize_pdf_text(text, font_name))


def generate_meeting_pdf(meeting, raw_summary_type: str | None = 'executive') -> tuple[bytes, str]:
    """Build a multi-page ReportLab PDF report for the requested meeting summary perspective."""
    resolved = resolve_meeting_summary_data(meeting, raw_summary_type)
    regular_font, bold_font = _register_pdf_fonts()

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        leftMargin=0.65 * inch,
        rightMargin=0.65 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
        title=f"Meeting Assistant - {meeting.filename}",
    )

    base_styles = getSampleStyleSheet()
    styles = {
        'brand': ParagraphStyle(
            'Brand',
            parent=base_styles['Normal'],
            fontName=bold_font,
            fontSize=10,
            textColor=colors.HexColor('#4F46E5'),
            spaceAfter=4,
        ),
        'title': ParagraphStyle(
            'DocTitle',
            parent=base_styles['Title'],
            fontName=bold_font,
            fontSize=18,
            leading=22,
            textColor=colors.HexColor('#0F172A'),
            alignment=0,
            spaceAfter=6,
        ),
        'meta': ParagraphStyle(
            'Meta',
            parent=base_styles['Normal'],
            fontName=regular_font,
            fontSize=9.5,
            leading=13,
            textColor=colors.HexColor('#475569'),
            spaceAfter=10,
        ),
        'h2': ParagraphStyle(
            'SectionHeading',
            parent=base_styles['Heading2'],
            fontName=bold_font,
            fontSize=12.5,
            leading=16,
            textColor=colors.HexColor('#1E1B4B'),
            spaceBefore=12,
            spaceAfter=6,
            keepWithNext=True,
        ),
        'body': ParagraphStyle(
            'BodyText',
            parent=base_styles['Normal'],
            fontName=regular_font,
            fontSize=10,
            leading=14,
            textColor=colors.HexColor('#1E293B'),
            spaceAfter=4,
        ),
        'bullet': ParagraphStyle(
            'BulletItem',
            parent=base_styles['Normal'],
            fontName=regular_font,
            fontSize=10,
            leading=14,
            leftIndent=14,
            firstLineIndent=-8,
            textColor=colors.HexColor('#1E293B'),
            spaceAfter=4,
        ),
        'cell': ParagraphStyle(
            'TableCell',
            parent=base_styles['Normal'],
            fontName=regular_font,
            fontSize=8.8,
            leading=12,
            textColor=colors.HexColor('#1E293B'),
        ),
        'cell_header': ParagraphStyle(
            'TableHeader',
            parent=base_styles['Normal'],
            fontName=bold_font,
            fontSize=9,
            leading=12,
            textColor=colors.white,
        ),
    }

    story = [
        Paragraph(_safe_pdf_text('MEETING ASSISTANT', bold_font), styles['brand']),
        Paragraph(_safe_pdf_text(meeting.filename, bold_font), styles['title']),
        Paragraph(
            _safe_pdf_text(
                f"Date: {format_meeting_date(meeting.created_at)}   |   Perspective: {resolved['summary_label']} Summary",
                regular_font,
            ),
            styles['meta'],
        ),
        HRFlowable(width='100%', thickness=1, color=colors.HexColor('#CBD5E1'), spaceAfter=10),
    ]

    overview_title = (
        'Executive Summary'
        if resolved['summary_type'] == 'executive'
        else f"{resolved['summary_label']} Summary"
    )
    section_blocks = [
        (overview_title, resolved['sections']['overview'], 'No summary overview recorded.'),
        ('Key Decisions', resolved['sections']['key_decisions'], 'No explicit decisions recorded.'),
        (resolved['highlight_heading'], resolved['sections']['discussion_highlights'], 'No discussion highlights recorded.'),
        ('Next Steps & Follow-ups', resolved['sections']['next_steps'], 'No follow-up steps recorded.'),
    ]

    for heading, items, empty_msg in section_blocks:
        story.append(Paragraph(_safe_pdf_text(heading, bold_font), styles['h2']))
        if not items:
            story.append(Paragraph(_safe_pdf_text(empty_msg, regular_font), styles['body']))
        else:
            bullet_prefix = _safe_pdf_text('• ', regular_font)
            for item in items:
                story.append(Paragraph(f"{bullet_prefix}{_safe_pdf_text(item, regular_font)}", styles['bullet']))

    story.append(Paragraph(_safe_pdf_text('Action Items', bold_font), styles['h2']))
    action_items = resolved['action_items']
    if not action_items:
        story.append(Paragraph(_safe_pdf_text('No action items recorded for this meeting.', regular_font), styles['body']))
    else:
        table_rows = [[
            Paragraph(_safe_pdf_text('Task Description', bold_font), styles['cell_header']),
            Paragraph(_safe_pdf_text('Assignee', bold_font), styles['cell_header']),
            Paragraph(_safe_pdf_text('Priority', bold_font), styles['cell_header']),
            Paragraph(_safe_pdf_text('Deadline', bold_font), styles['cell_header']),
            Paragraph(_safe_pdf_text('Status', bold_font), styles['cell_header']),
        ]]

        for item in action_items:
            status_label = 'Completed' if item.is_completed else 'Open'
            priority_label = (item.priority or 'medium').capitalize()
            table_rows.append([
                Paragraph(_safe_pdf_text(item.description, regular_font), styles['cell']),
                Paragraph(_safe_pdf_text(item.assignee or 'TBD', regular_font), styles['cell']),
                Paragraph(_safe_pdf_text(priority_label, regular_font), styles['cell']),
                Paragraph(_safe_pdf_text(item.deadline or 'TBD', regular_font), styles['cell']),
                Paragraph(_safe_pdf_text(status_label, regular_font), styles['cell']),
            ])

        col_widths = [2.8 * inch, 1.15 * inch, 0.75 * inch, 1.15 * inch, 0.85 * inch]
        table = Table(table_rows, colWidths=col_widths, repeatRows=1)
        table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#312E81')),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')]),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('TOPPADDING', (0, 0), (-1, -1), 6),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
            ('LEFTPADDING', (0, 0), (-1, -1), 6),
            ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ]))
        story.append(table)

    story.append(Spacer(1, 10))
    doc.build(story)
    filename = build_export_filename(meeting.filename, f"{resolved['summary_type']}_summary", 'pdf')
    return buffer.getvalue(), filename


def generate_meeting_docx(meeting, raw_summary_type: str | None = 'executive') -> tuple[bytes, str]:
    """Build an editable Microsoft Word (.docx) report for the requested meeting perspective."""
    resolved = resolve_meeting_summary_data(meeting, raw_summary_type)
    doc = Document()

    brand_para = doc.add_paragraph()
    brand_run = brand_para.add_run('MEETING ASSISTANT')
    brand_run.bold = True
    brand_run.font.size = Pt(10)
    brand_run.font.color.rgb = RGBColor(0x4F, 0x46, 0xE5)

    doc.add_heading(meeting.filename, level=0)

    meta_para = doc.add_paragraph()
    meta_run = meta_para.add_run(
        f"Date: {format_meeting_date(meeting.created_at)}  |  Perspective: {resolved['summary_label']} Summary"
    )
    meta_run.font.size = Pt(10)
    meta_run.font.color.rgb = RGBColor(0x47, 0x55, 0x69)

    overview_title = (
        'Executive Summary'
        if resolved['summary_type'] == 'executive'
        else f"{resolved['summary_label']} Summary"
    )
    section_blocks = [
        (overview_title, resolved['sections']['overview'], 'No summary overview recorded.'),
        ('Key Decisions', resolved['sections']['key_decisions'], 'No explicit decisions recorded.'),
        (resolved['highlight_heading'], resolved['sections']['discussion_highlights'], 'No discussion highlights recorded.'),
        ('Next Steps & Follow-ups', resolved['sections']['next_steps'], 'No follow-up steps recorded.'),
    ]

    for heading, items, empty_msg in section_blocks:
        doc.add_heading(heading, level=1)
        if not items:
            doc.add_paragraph(empty_msg)
        else:
            for item in items:
                doc.add_paragraph(item, style='List Bullet')

    doc.add_heading('Action Items', level=1)
    action_items = resolved['action_items']
    if not action_items:
        doc.add_paragraph('No action items recorded for this meeting.')
    else:
        headers = ['Task Description', 'Assignee', 'Priority', 'Deadline', 'Status']
        table = doc.add_table(rows=1, cols=len(headers))
        table.style = 'Table Grid'

        header_cells = table.rows[0].cells
        for idx, title in enumerate(headers):
            header_cells[idx].text = ''
            run = header_cells[idx].paragraphs[0].add_run(title)
            run.bold = True

        for item in action_items:
            row_cells = table.add_row().cells
            row_cells[0].text = item.description or ''
            row_cells[1].text = item.assignee or 'TBD'
            row_cells[2].text = (item.priority or 'medium').capitalize()
            row_cells[3].text = item.deadline or 'TBD'
            row_cells[4].text = 'Completed' if item.is_completed else 'Open'

        widths = [Inches(2.9), Inches(1.1), Inches(0.8), Inches(1.1), Inches(0.8)]
        for row in table.rows:
            for idx, width in enumerate(widths):
                row.cells[idx].width = width

    buffer = io.BytesIO()
    doc.save(buffer)
    filename = build_export_filename(meeting.filename, f"{resolved['summary_type']}_summary", 'docx')
    return buffer.getvalue(), filename


def generate_action_items_csv(meeting) -> tuple[bytes, str]:
    """Export action items belonging strictly to the selected meeting as UTF-8 BOM CSV."""
    action_items = list(meeting.action_items or [])
    if not action_items:
        raise ExportDataError(
            'This meeting has no action items to export.',
            status_code=400,
        )

    output = io.StringIO(newline='')
    writer = csv.writer(output)
    writer.writerow([
        'Meeting ID',
        'Meeting Title',
        'Task ID',
        'Task Description',
        'Assignee',
        'Priority',
        'Deadline',
        'Completion Status',
        'Created At',
        'Updated At',
    ])

    for item in action_items:
        writer.writerow([
            meeting.id,
            meeting.filename,
            item.id,
            item.description,
            item.assignee or 'TBD',
            (item.priority or 'medium').capitalize(),
            item.deadline or 'TBD',
            'Completed' if item.is_completed else 'Open',
            format_meeting_date(item.created_at),
            format_meeting_date(item.updated_at),
        ])

    csv_bytes = output.getvalue().encode('utf-8-sig')
    filename = build_export_filename(meeting.filename, 'action_items', 'csv')
    return csv_bytes, filename
