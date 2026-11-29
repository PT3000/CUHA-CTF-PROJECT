FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv/challenge

COPY requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY app.py index.html ./

USER 10001:10001
EXPOSE 8080
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--threads", "4", "app:app"]
