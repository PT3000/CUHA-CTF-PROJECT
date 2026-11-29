FROM python:3.12-slim
WORKDIR /app
COPY app.py .
COPY public ./public
COPY vault ./vault
ENV PORT=8015
ENV PYTHONUTF8=1
USER 65534:65534
EXPOSE 8015
CMD ["python", "-u", "app.py"]
