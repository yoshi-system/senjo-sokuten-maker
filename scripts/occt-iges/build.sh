#!/bin/sh
set -eu

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
if [ "$#" -eq 0 ]; then
    set -- "$script_dir/../../../upstream" "$script_dir/../../../occt-build-work"
fi
sh "$script_dir/fetch-upstream.sh" "$1"
exec sh "$script_dir/build-from-source.sh" "$@"
