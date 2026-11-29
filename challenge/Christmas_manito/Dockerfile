FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

COPY app/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./

# 비루트 사용자로 실행
RUN useradd -m appuser
USER appuser

EXPOSE 5000

# gunicorn으로 서비스. app.py 안의 Flask 인스턴스명은 app.
# --preload: 앱을 마스터에서 한 번만 로드해 모든 워커가 같은 secret_key 를 공유하도록 한다.
#            (이게 없으면 SECRET_KEY 미지정 시 워커마다 랜덤 키가 달라 세션이 간헐적으로 풀린다)
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "2", "--preload", "app:app"]
