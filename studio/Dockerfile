# VisQuery Studio: picture processing with no machine-learning models (image maths only).
#   docker compose build studio        or        docker build studio

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt && useradd --system --uid 10001 studio
COPY app ./app
USER studio
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=4).status != 200)"
# One process on purpose: batch jobs live in this process's memory. Concurrency comes from
# STUDIO_WORKERS threads, so memory stays at about STUDIO_WORKERS x 600 MB at the largest sizes.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*", "--no-server-header"]
