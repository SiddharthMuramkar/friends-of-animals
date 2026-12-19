# Minimal Debian Bookworm image with FFmpeg and Poppler, pinned to Linux/amd64.
FROM debian:bookworm-slim@sha256:89752e4ca018819124905ecbc6990f385c0e2aab3b7cf7ccb104d7ad3fc5ab5b
USER root
RUN apt-get update -qq && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
      ffmpeg \
      poppler-utils \
      python3 && \
    rm -rf /var/lib/apt/lists/* && \
    command -v ffmpeg && \
    command -v ffprobe && \
    command -v pdftoppm && \
    command -v pdfinfo && \
    command -v python3 && \
    useradd --system --create-home --uid 1001 --shell /usr/sbin/nologin media && \
    install -d -m 0700 -o media -g media /vercel/sandbox
COPY --chmod=755 render-essay-pdf /usr/local/bin/foa-render-essay-pdf
WORKDIR /vercel/sandbox
USER media
