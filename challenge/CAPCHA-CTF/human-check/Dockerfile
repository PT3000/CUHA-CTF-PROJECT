FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PHOTO_DATA_DIR=/app/dynamic-jigsaw/photo-data \
    STATE_DB_PATH=/app/human-check/runtime/state.sqlite3

WORKDIR /app/human-check
COPY human-check/app.py ./app.py
COPY human-check/behavior.py ./behavior.py
COPY human-check/robots.txt ./robots.txt
COPY human-check/templates ./templates
COPY human-check/static ./static
COPY human-check/public ./public
COPY human-check/private/challenges.json ./private/challenges.json
COPY human-check/private/archive ./private/archive
COPY dynamic-jigsaw/photo-data/private/puzzle.json /app/dynamic-jigsaw/photo-data/private/puzzle.json
COPY dynamic-jigsaw/photo-data/public /app/dynamic-jigsaw/photo-data/public

RUN useradd --uid 10001 --create-home challenge \
    && mkdir -p /app/human-check/runtime \
    && chown -R challenge:challenge /app/human-check/runtime
USER challenge
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health',timeout=2)"
CMD ["python", "app.py", "--host", "0.0.0.0", "--port", "8765"]
