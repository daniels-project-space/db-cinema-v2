FROM node:22-alpine3.22@sha256:cd7807368cf24826297cbad5dca1a44972ccfd770647db52a8c7589eb4599ac8 AS qpdf-builder
RUN apk add --no-cache build-base cmake curl libjpeg-turbo-dev zlib-dev
WORKDIR /build
RUN curl --fail --show-error --location --max-time 120 https://github.com/qpdf/qpdf/releases/download/v12.4.3/qpdf-12.4.3.tar.gz --output qpdf.tar.gz \
    && echo 'c65364f01a47bdbbe3347288fcb47974138192b780827ef815fc677429733563  qpdf.tar.gz' | sha256sum -c \
    && tar -xzf qpdf.tar.gz \
    && cmake -S qpdf-12.4.3 -B out -DCMAKE_BUILD_TYPE=Release -DBUILD_DOC=OFF -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DUSE_IMPLICIT_CRYPTO=OFF -DREQUIRE_CRYPTO_NATIVE=ON \
    && cmake --build out --target qpdf --parallel 2 \
    && mkdir -p /artifacts \
    && cp out/qpdf/qpdf qpdf-12.4.3/LICENSE.txt /artifacts/ \
    && strip /artifacts/qpdf

FROM node:22-alpine3.22@sha256:cd7807368cf24826297cbad5dca1a44972ccfd770647db52a8c7589eb4599ac8
WORKDIR /app
RUN apk add --no-cache libjpeg-turbo zlib
COPY --from=qpdf-builder /artifacts/qpdf /usr/local/bin/qpdf
COPY --from=qpdf-builder /artifacts/LICENSE.txt /usr/local/share/licenses/qpdf/LICENSE.txt
RUN /usr/local/bin/qpdf --version
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY scanner.cjs passive-pdf.cjs config.cjs healthcheck.cjs ./
USER 1000:101
ENV CLAMD_SOCKET=/run/clamav/clamd.sock CHAT_SCANNER_TMPDIR=/run/scanner-tmp PORT=8787 CHAT_SCANNER_BIND_HOST=0.0.0.0
EXPOSE 8787
HEALTHCHECK --interval=5m --timeout=10s --start-period=30m --retries=2 CMD ["node","healthcheck.cjs"]
CMD ["node","scanner.cjs"]
