FROM emscripten/emsdk:5.0.3@sha256:7b5d14203bb4ef20da6f5b71b90c8f37ec09c2776d342efff3bc989ebf1aa873

RUN apt-get update \
    && apt-get install -y --no-install-recommends ninja-build=1.11.1-2 \
    && rm -rf /var/lib/apt/lists/*
