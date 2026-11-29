#!/bin/sh
set -eu

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo_dir=$(CDPATH='' cd -- "$script_dir/../.." && pwd)
upstream=${1:-"$repo_dir/../upstream"}
build_dir=${2:-volume:senjo-occt-build-work}
jobs=${3:-4}
image=${SENJO_OCCT_BUILD_IMAGE:-senjo-occt-builder:5.0.3}
case "$jobs" in
    ''|*[!0-9]*) echo "Jobs must be a positive integer." >&2; exit 2 ;;
esac
test "$jobs" -gt 0

mkdir -p "$upstream"
upstream=$(CDPATH='' cd -- "$upstream" && pwd)
case "$build_dir" in
    volume:*)
        build_mount=${build_dir#volume:}
        case "$build_mount" in
            ''|*[!A-Za-z0-9_.-]*) echo "Invalid Docker volume name: $build_mount" >&2; exit 2 ;;
        esac
        ;;
    *)
        mkdir -p "$build_dir"
        build_mount=$(CDPATH='' cd -- "$build_dir" && pwd)
        ;;
esac

if [ -z "${SENJO_OCCT_BUILD_IMAGE:-}" ]; then
    docker build -q -t "$image" -f "$repo_dir/scripts/occt-iges/Dockerfile" "$repo_dir/scripts/occt-iges" >/dev/null
fi

docker run --rm \
    -v "$repo_dir:/src/repo" \
    -v "$upstream:/src/upstream" \
    -v "$build_mount:/src/build" \
    -w /src/repo \
    -e "SENJO_OCCT_RELINK_PROBE=${SENJO_OCCT_RELINK_PROBE:-0}" \
    "$image" \
    sh -lc "sh scripts/occt-iges/fetch-upstream.sh /src/upstream && sh scripts/occt-iges/build-from-source.sh /src/upstream /src/build $jobs"
