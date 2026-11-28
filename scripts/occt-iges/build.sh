#!/bin/sh
set -eu

repo_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
upstream_commit=3c2c862be55db0dbb6cc157296f1018418ed31b2
builder_image=ghcr.io/andymai/occt-wasm-builder@sha256:4016445cb9d45a076685cd162094eb13693c8a4bce2d212316a47ec962f56d83
scratch_dir=$(mktemp -d)
container_id=

cleanup() {
    if [ -n "$container_id" ]; then
        docker rm -f "$container_id" >/dev/null
    fi
    rm -rf "$scratch_dir"
}
trap cleanup EXIT

git -c advice.detachedHead=false clone --quiet --depth=1 --branch v5.18.3 https://github.com/andymai/occt-wasm.git "$scratch_dir/source"
test "$(git -C "$scratch_dir/source" rev-parse HEAD)" = "$upstream_commit"
git -C "$scratch_dir/source" apply "$repo_dir/scripts/occt-iges/reader.patch"
rm -rf "$scratch_dir/source/.git"

container_id=$(docker create --network none --platform linux/amd64 "$builder_image" sh -eu -c '
    cd /tmp/senjo-occt
    ln -s /workspace/occt/build occt/build
    ln -s /workspace/3rdparty 3rdparty
    test -f occt/build/lin32/clang/lib/libTKDEIGES.a
    python3 /tmp/senjo-link.py
')
docker cp "$scratch_dir/source" "$container_id:/tmp/senjo-occt"
docker cp "$repo_dir/scripts/occt-iges/link.py" "$container_id:/tmp/senjo-link.py"
docker start -a "$container_id"
docker cp "$container_id:/tmp/senjo-occt/dist/occt-wasm.js" "$scratch_dir/occt-wasm.mjs"
docker cp "$container_id:/tmp/senjo-occt/dist/occt-wasm.wasm" "$scratch_dir/occt-wasm.wasm"

mkdir -p "$repo_dir/vendor/occt-iges"
gzip -n -9 -c "$scratch_dir/occt-wasm.wasm" > "$scratch_dir/occt-wasm.wasm.gz"
cp "$scratch_dir/occt-wasm.mjs" "$scratch_dir/occt-wasm.wasm.gz" "$repo_dir/vendor/occt-iges/"
node --input-type=module - "$scratch_dir" <<'JS' > "$repo_dir/vendor/occt-iges/checksums.json"
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const hash = filename => createHash('sha256').update(readFileSync(join(process.argv[2], filename))).digest('hex');
console.log(JSON.stringify({ wasm: hash('occt-wasm.wasm'), loader: hash('occt-wasm.mjs') }, null, 2));
JS
cat "$repo_dir/vendor/occt-iges/checksums.json"
