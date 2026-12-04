FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FLASK_DEBUG=false \
    PORT=5000 \
    LOG_LEVEL=INFO \
    APP_TIMEZONE=Asia/Kolkata \
    UPLOAD_FOLDER=/app/data/uploads \
    DATABASE_URL=sqlite:////app/data/db/meetings.db

WORKDIR /app

# Install DejaVu Unicode TrueType fonts for ReportLab PDF glyph coverage and create non-root user
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 appgroup \
    && useradd --uid 10001 --gid appgroup --shell /usr/sbin/nologin --create-home appuser \
    && mkdir -p /app/data/db /app/data/uploads \
    && chown -R appuser:appgroup /app

COPY --chown=appuser:appgroup requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt

# Copy only runtime Python backend modules (no .env, venv, tests, backups, or DBs)
COPY --chown=appuser:appgroup app.py models.py migrations.py ai_service.py analytics_service.py export_service.py storage_service.py ./

USER appuser

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.getenv(\"PORT\", \"5000\")}/api/health', timeout=4).read()" || exit 1

# Single worker with multiple threads avoids SQLite write-lock contention and keeps in-memory rate limits consistent
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "1", "--threads", "4", "--timeout", "180", "--graceful-timeout", "30", "--access-logfile", "-", "--error-logfile", "-", "app:app"]
