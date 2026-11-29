FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .
COPY templates/ templates/
COPY static/ static/

EXPOSE 8007

# Default flag; override in docker-compose.yml or at runtime.
ENV FLAG=xmas{Home_a10ne}

CMD ["gunicorn", "--bind", "0.0.0.0:8007", "--workers", "2", "app:app"]
