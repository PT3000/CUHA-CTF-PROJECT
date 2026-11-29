FROM python:3.13-alpine

WORKDIR /app

COPY app.py .
COPY templates/index.html public/index.html
COPY static/ public/static/

USER 65534:65534
EXPOSE 8011

CMD ["python", "-u", "app.py"]
