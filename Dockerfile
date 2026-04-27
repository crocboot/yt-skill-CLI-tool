FROM node:20-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    python3 \
    python3-venv \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir yt-dlp \
    && /opt/venv/bin/pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.5.1+cpu \
    && /opt/venv/bin/pip install --no-cache-dir \
      numpy \
      numba \
      tiktoken \
      more-itertools \
      tqdm \
      regex \
      requests \
    && /opt/venv/bin/pip install --no-cache-dir --no-deps openai-whisper
ENV PATH="/opt/venv/bin:${PATH}"

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY --chmod=755 src ./src
COPY --chmod=644 README.md ./README.md

RUN chmod -R a+rX /app /opt/venv \
    && chmod +x /app/src/cli.js

ENTRYPOINT ["node", "/app/src/cli.js"]
