FROM python:3.12-slim
WORKDIR /app
COPY app.py .
COPY public ./public
ENV PORT=8016
ENV PYTHONUTF8=1
USER 65534:65534
EXPOSE 8016
CMD ["python", "-u", "app.py"]
