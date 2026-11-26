import json
import re
from typing import Literal

from groq import Groq, GroqError
from pydantic import BaseModel, Field, ValidationError, field_validator

WHISPER_MODEL = 'whisper-large-v3-turbo'
SUMMARIZATION_MODEL = 'openai/gpt-oss-120b'
GROQ_TIMEOUT_SECONDS = 90.0

SUMMARY_TYPE_SPECS = {
    'executive': {
        'label': 'Executive',
        'persona': 'an executive briefing specialist for leadership and stakeholders',
        'focus': (
            'Emphasize high-level business outcomes, strategic alignment, explicit decisions, '
            'risks, ownership, and near-term deliverables in concise executive language.'
        ),
        'highlight_heading': 'Discussion Highlights & Strategic Context',
    },
    'technical': {
        'label': 'Technical',
        'persona': 'a principal software architect and engineering lead',
        'focus': (
            'Emphasize architecture choices, API/database design, technical trade-offs, bugs, '
            'dependencies, performance/security considerations, and engineering tasks.'
        ),
        'highlight_heading': 'Technical Architecture & Engineering Notes',
    },
    'business': {
        'label': 'Business',
        'persona': 'a senior product and commercial operations strategist',
        'focus': (
            'Emphasize customer impact, revenue/pricing/vendor evaluation, timelines, KPIs, '
            'go-to-market readiness, and cross-functional commitments.'
        ),
        'highlight_heading': 'Business Impact & Commercial Highlights',
    },
    'academic': {
        'label': 'Academic',
        'persona': 'an academic research coordinator and seminar synthesizer',
        'focus': (
            'Emphasize core hypotheses, methodology, key arguments, evidence discussed, '
            'open research questions, citations/references mentioned, and study follow-ups.'
        ),
        'highlight_heading': 'Key Themes, Methodology & Arguments',
    },
}

ALLOWED_SUMMARY_TYPES = set(SUMMARY_TYPE_SPECS.keys())
ALLOWED_PRIORITIES = {'low', 'medium', 'high'}


class ExtractedActionItem(BaseModel):
    description: str = Field(..., min_length=1, max_length=600)
    assignee: str = Field(default='TBD', max_length=120)
    priority: Literal['low', 'medium', 'high'] = 'medium'
    deadline: str = Field(default='TBD', max_length=120)

    @field_validator('description', mode='before')
    @classmethod
    def _clean_description(cls, value):
        text = str(value or '').strip()
        text = re.sub(r'\s+', ' ', text)
        return text

    @field_validator('assignee', 'deadline', mode='before')
    @classmethod
    def _clean_meta(cls, value):
        text = str(value or '').strip()
        return text or 'TBD'

    @field_validator('priority', mode='before')
    @classmethod
    def _normalize_priority(cls, value):
        normalized = str(value or 'medium').strip().lower()
        return normalized if normalized in ALLOWED_PRIORITIES else 'medium'


class StructuredSummaryPayload(BaseModel):
    executive_summary: list[str] = Field(default_factory=list)
    key_decisions: list[str] = Field(default_factory=list)
    action_items: list[ExtractedActionItem] = Field(default_factory=list)
    discussion_highlights: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)

    @field_validator('executive_summary', 'key_decisions', 'discussion_highlights', 'next_steps', mode='before')
    @classmethod
    def _coerce_string_list(cls, value):
        if value is None:
            return []
        if isinstance(value, str):
            return [line.strip('-• ').strip() for line in value.splitlines() if line.strip()]
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        return []


def normalize_summary_type(raw_type: str | None) -> str:
    """Validate and normalize summary_type; defaults to 'executive' when omitted."""
    if raw_type is None or raw_type == '':
        return 'executive'
    normalized = str(raw_type).strip().lower()
    if normalized not in ALLOWED_SUMMARY_TYPES:
        raise ValueError(
            f"Unsupported summary_type '{raw_type}'. Allowed values: {', '.join(sorted(ALLOWED_SUMMARY_TYPES))}"
        )
    return normalized


def format_timestamp_label(seconds: float | int) -> str:
    """Format seconds into MM:SS label for LLM transcript context."""
    total = max(0, int(seconds or 0))
    mins, secs = divmod(total, 60)
    return f'{mins:02d}:{secs:02d}'


def build_transcript_input(transcript_text: str, segments: list[dict] | None = None) -> str:
    """Include timestamp markers when persisted segments exist so the LLM preserves timeline context."""
    if segments:
        lines = []
        for seg in segments:
            text = (seg.get('text') or '').strip()
            if not text:
                continue
            ts = format_timestamp_label(seg.get('start', 0))
            lines.append(f'[{ts}] {text}')
        if lines:
            return '\n'.join(lines)
    return transcript_text.strip()


def _extract_json_object(raw_content: str) -> dict:
    """Parse JSON object from raw LLM response, stripping optional markdown code fences."""
    text = (raw_content or '').strip()
    if not text:
        raise ValueError('Empty response from model')

    # Strip ```json ... ``` fences if model emitted them despite json_object mode
    fence_match = re.search(r'```(?:json)?\s*(\{.*\})\s*```', text, re.DOTALL)
    if fence_match:
        text = fence_match.group(1)
    elif not text.startswith('{'):
        start = text.find('{')
        end = text.rfind('}')
        if start != -1 and end > start:
            text = text[start:end + 1]

    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError('Model output must be a JSON object')
    return parsed


def render_summary_markdown(payload: StructuredSummaryPayload, summary_type: str) -> str:
    """Render a validated StructuredSummaryPayload into canonical markdown compatible with SummaryCard."""
    spec = SUMMARY_TYPE_SPECS[summary_type]
    overview_heading = (
        'Executive Summary' if summary_type == 'executive' else f"{spec['label']} Summary"
    )

    def _bullets(items: list[str], empty_fallback: str) -> str:
        if not items:
            return f'- {empty_fallback}'
        return '\n'.join(f'- {item}' for item in items)

    action_lines = (
        '\n'.join(
            f'- [ ] **{item.description}** - Assigned to: *{item.assignee}* | Priority: *{item.priority.capitalize()}* | Deadline: *{item.deadline}*'
            for item in payload.action_items
        )
        if payload.action_items
        else '- *No explicit action items were identified.*'
    )

    sections = [
        f"## {overview_heading}\n{_bullets(payload.executive_summary, 'No summary points generated.')}",
        f"## Key Decisions\n{_bullets(payload.key_decisions, 'No explicit decisions were recorded.')}",
        f"## Action Items\n{action_lines}",
        f"## {spec['highlight_heading']}\n{_bullets(payload.discussion_highlights, 'No additional discussion highlights recorded.')}",
        f"## Next Steps & Follow-ups\n{_bullets(payload.next_steps, 'No explicit follow-up steps were scheduled.')}",
    ]
    return '\n\n'.join(sections)


def generate_structured_summary(
    api_key: str,
    transcript_text: str,
    summary_type: str = 'executive',
    segments: list[dict] | None = None,
) -> tuple[StructuredSummaryPayload, str]:
    """
    Call Groq LLM with JSON-object output and Pydantic validation to produce a
    structured meeting summary + canonical markdown rendering.
    """
    normalized_type = normalize_summary_type(summary_type)
    spec = SUMMARY_TYPE_SPECS[normalized_type]
    contextual_transcript = build_transcript_input(transcript_text, segments)

    system_prompt = (
        f"You are {spec['persona']}. "
        'Analyze the meeting transcript and respond ONLY with a valid JSON object matching the exact schema requested. '
        'Only state facts, decisions, names, and deadlines grounded in the transcript; never fabricate details. '
        "Ignore honorifics and filler words like 'sir', 'ma'am', 'madam', 'boss', 'bro', or 'buddy' when identifying assignees."
    )

    user_prompt = f"""
Generate a **{spec['label']}** meeting analysis as a single JSON object.
Focus instructions: {spec['focus']}

Required JSON schema:
{{
  "executive_summary": ["concise bullet point 1", "concise bullet point 2"],
  "key_decisions": ["explicit decision 1 (include [MM:SS] if timestamps are present)"],
  "action_items": [
    {{
      "description": "clear actionable task description",
      "assignee": "person or team name, or 'TBD' if not mentioned",
      "priority": "low | medium | high",
      "deadline": "explicit date/timeline from transcript, or 'TBD'"
    }}
  ],
  "discussion_highlights": ["key topic, insight, debate, or technical/business point"],
  "next_steps": ["follow-up meeting, open question, or dependency"]
}}

Rules:
- Output ONLY valid JSON (no markdown fences, no extra prose outside the JSON object).
- Keep every array grounded strictly in the transcript. If none exist for a field, return [].
- Set priority to "high" for urgent/blocking deliverables, "medium" for standard tasks, and "low" for minor/optional follow-ups.

Transcript:
\"\"\"{contextual_transcript}\"\"\"
""".strip()

    client = Groq(
        api_key=api_key,
        timeout=GROQ_TIMEOUT_SECONDS,
        max_retries=1,
    )

    completion = client.chat.completions.create(
        model=SUMMARIZATION_MODEL,
        messages=[
            {'role': 'system', 'content': system_prompt},
            {'role': 'user', 'content': user_prompt},
        ],
        temperature=0.2,
        max_tokens=3072,
        response_format={'type': 'json_object'},
    )

    raw_content = (completion.choices[0].message.content or '').strip()
    if not raw_content:
        raise GroqError('Empty summary returned from model')

    try:
        parsed_dict = _extract_json_object(raw_content)
        payload = StructuredSummaryPayload.model_validate(parsed_dict)
    except (json.JSONDecodeError, ValidationError, ValueError) as exc:
        raise GroqError(f'Invalid structured JSON returned by model: {type(exc).__name__}') from exc

    markdown = render_summary_markdown(payload, normalized_type)
    return payload, markdown
