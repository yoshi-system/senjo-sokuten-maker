#!/bin/sh
set -eu

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo_dir=$(CDPATH='' cd -- "$script_dir/../.." && pwd)
image=${SENJO_OCCT_BUILD_IMAGE:-senjo-occt-builder:5.0.3}

if [ -z "${SENJO_OCCT_BUILD_IMAGE:-}" ]; then
    docker build -q -t "$image" -f "$repo_dir/scripts/occt-iges/Dockerfile" "$repo_dir/scripts/occt-iges" >/dev/null
fi
