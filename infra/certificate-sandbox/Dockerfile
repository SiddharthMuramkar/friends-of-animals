# Chromium-only Gotenberg 9.0.0, pinned to the Linux/amd64 image.
FROM gotenberg/gotenberg:9.0.0-chromium@sha256:aee453b70b48da4238c0fa713f303d926801166b8be8667b6b10d307b71d00c1
USER root
RUN command -v curl && \
    fc-match --format='%{family}\n' 'Noto Sans' | grep -Fx 'Noto Sans' && \
    fc-match --format='%{family}\n' 'Noto Sans Devanagari' | grep -Fx 'Noto Sans Devanagari' && \
    install -d -o gotenberg -g gotenberg /vercel/sandbox
COPY --chmod=755 render-certificate /usr/local/bin/foa-render-certificate
WORKDIR /vercel/sandbox
USER gotenberg
