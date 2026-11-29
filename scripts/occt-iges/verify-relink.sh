#!/bin/sh
set -eu

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo_dir=$(CDPATH='' cd -- "$script_dir/../.." && pwd)
upstream=${1:-"$repo_dir/../upstream"}
build_dir=${2:-volume:senjo-occt-build-work}
jobs=${3:-4}
vendor_dir="$repo_dir/vendor/occt-iges"
html_file="$repo_dir/dist/senjo-sokuten-maker.html"
image=${SENJO_OCCT_BUILD_IMAGE:-senjo-occt-builder:5.0.3}
host_uid=$(id -u 2>/dev/null || echo 0)
host_gid=$(id -g 2>/dev/null || echo 0)

upstream=$(CDPATH='' cd -- "$upstream" && pwd)
occt_git() {
    docker run --rm \
        -v "$repo_dir:/src/repo" \
        -v "$upstream:/src/upstream" \
        -w /src/repo \
        "$image" \
        git -c safe.directory=/src/upstream/occt -C /src/upstream/occt "$@"
}

case "$jobs" in
    ''|*[!0-9]*) echo "Jobs must be a positive integer." >&2; exit 2 ;;
esac
if [ ! -d "$vendor_dir" ] || [ ! -f "$html_file" ]; then
    echo "Build the normal kernel and HTML before running the relink probe." >&2
    exit 2
fi

sh "$repo_dir/scripts/occt-iges/ensure-builder-image.sh"

if occt_git apply --reverse --check /src/repo/scripts/occt-iges/relink-probe.patch 2>/dev/null; then
    echo "The relink probe patch is already applied; revert it before running this check." >&2
    exit 2
fi

backup=$(mktemp -d)
mkdir -p "$backup/vendor" "$backup/dist"
cp -R "$vendor_dir" "$backup/vendor/"
cp "$html_file" "$backup/dist/"

cleanup() {
    status=$?
    trap - EXIT INT TERM
    set +e
    patch_state=unknown
    if occt_git apply --reverse --check /src/repo/scripts/occt-iges/relink-probe.patch >/dev/null 2>&1; then
        patch_state=applied
    elif occt_git apply --check /src/repo/scripts/occt-iges/relink-probe.patch >/dev/null 2>&1; then
        patch_state=clean
    fi
    if [ "$patch_state" = applied ]; then
        if ! occt_git apply --reverse /src/repo/scripts/occt-iges/relink-probe.patch; then
            echo "Could not revert the relink probe patch in $upstream/occt." >&2
            status=1
        fi
    elif [ "$patch_state" = unknown ]; then
        echo "Could not determine whether the relink probe patch is applied in $upstream/occt." >&2
        status=1
    fi
    if ! docker run --rm \
        -v "$repo_dir:/src/repo" \
        -v "$backup:/backup" \
        -e "HOST_UID=$host_uid" \
        -e "HOST_GID=$host_gid" \
        "$image" \
        sh -c 'rm -rf /src/repo/vendor/occt-iges && cp -R /backup/vendor/occt-iges /src/repo/vendor/occt-iges && chown -R "$HOST_UID:$HOST_GID" /src/repo/vendor/occt-iges'; then
        echo "Could not restore the normal OCCT kernel artifacts." >&2
        status=1
    fi
    mkdir -p "$repo_dir/dist"
    if ! cp "$backup/dist/senjo-sokuten-maker.html" "$html_file"; then
        echo "Could not restore the normal HTML artifact." >&2
        status=1
    fi
    rm -rf "$backup"
    exit "$status"
}
handle_int() { exit 130; }
handle_term() { exit 143; }
trap handle_int INT
trap handle_term TERM
trap cleanup EXIT

occt_git apply /src/repo/scripts/occt-iges/relink-probe.patch
SENJO_OCCT_RELINK_PROBE=1 sh "$repo_dir/scripts/occt-iges/build-with-docker.sh" "$upstream" "$build_dir" "$jobs"
(
    cd "$repo_dir"
    npm run check
    npm run verify -- --relink-probe
)
echo "Relink probe passed; restoring normal kernel artifacts."
