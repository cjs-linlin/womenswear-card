# 生图工作台云端镜像（构建上下文 = 项目根）
# 构建：docker compose -f deploy/cloud/docker-compose.yml build
# 国内镜像：docker compose ... build --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
FROM python:3.14-slim

ARG PIP_INDEX_URL=https://pypi.org/simple

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    ST_DATA_DIR=/data

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --uid 1000 --create-home --shell /usr/sbin/nologin studio \
    && mkdir -p /data/tmp \
    && chown -R 1000:1000 /data

COPY requirements.txt ./requirements.txt
RUN python -m pip install --no-cache-dir -i "$PIP_INDEX_URL" -r requirements.txt

COPY --chown=1000:1000 src ./src

USER 1000:1000
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os,sys,urllib.request; base=os.environ.get('ST_BASE_PATH','').rstrip('/'); sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000'+base+'/healthz', timeout=3).status == 200 else 1)"

CMD ["python", "-m", "uvicorn", "--factory", "server.app:create_app", "--app-dir", "src", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
