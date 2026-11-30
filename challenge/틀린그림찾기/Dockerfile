FROM python:3.13-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && useradd --no-create-home --uid 10001 --user-group puzzle \
    && install -d -o puzzle -g puzzle /state

COPY app.py .
COPY static ./static

USER puzzle
EXPOSE 8017
CMD ["python", "app.py", "--host", "0.0.0.0"]
