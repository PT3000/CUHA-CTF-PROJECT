FROM python:3.13-slim

WORKDIR /app
ENV HOST=0.0.0.0 PORT=8011 PYTHONUNBUFFERED=1

COPY app.py ./
COPY static/ ./static/

USER 10001:10001
EXPOSE 8011
CMD ["python", "app.py"]
