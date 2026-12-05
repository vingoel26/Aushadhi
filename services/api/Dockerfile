# Owner: Vaidik (P3 / API deployment; build from repository root)
FROM python:3.12-slim
WORKDIR /srv
COPY services/api /srv/services/api
RUN pip install --no-cache-dir /srv/services/api
ENV APP_ENV=production PYTHONUNBUFFERED=1
USER 65534:65534
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
