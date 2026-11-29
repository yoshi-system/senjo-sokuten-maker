#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    echo "Usage: sh $0 <upstream-source-directory>" >&2
    exit 2
fi

root=$1
mkdir -p "$root"

fetch_revision() {
    name=$1
    url=$2
    revision=$3
    directory="$root/$name"
    git_repo() {
        git -c core.autocrlf=false -c core.filemode=false -c "safe.directory=$directory" -C "$directory" "$@"
    }

    if [ -e "$directory" ] && [ ! -d "$directory/.git" ]; then
        echo "$directory exists but is not a Git checkout." >&2
        exit 1
    fi
    if [ ! -d "$directory/.git" ]; then
        mkdir -p "$directory"
        git_repo init -q
        git_repo remote add origin "$url"
    fi
    if [ "$name" != occt ] || [ "${SENJO_OCCT_RELINK_PROBE:-0}" != 1 ]; then
        if ! status_output=$(git_repo status --porcelain 2>/dev/null); then
            echo "Could not check the state of $directory; use a clean checkout." >&2
            exit 1
        fi
        if [ -n "$status_output" ]; then
            echo "$directory has uncommitted or untracked changes; use a clean checkout." >&2
            exit 1
        fi
    fi

    current=$(git_repo rev-parse HEAD 2>/dev/null || true)
    if [ "$current" != "$revision" ]; then
        if git_repo cat-file -e "$revision^{commit}" 2>/dev/null; then
            git_repo checkout -q --detach "$revision"
        else
            git_repo fetch -q --depth 1 origin "$revision"
            git_repo checkout -q --detach FETCH_HEAD
        fi
    fi

    actual=$(git_repo rev-parse HEAD)
    if [ "$actual" != "$revision" ]; then
        echo "$directory is at $actual, expected $revision." >&2
        exit 1
    fi
    echo "$name $actual"
}

fetch_revision occt https://github.com/Open-Cascade-SAS/OCCT.git 09983262f098f05ffe1e77e126f13ea3cbc173e8
fetch_revision wrapper https://github.com/andymai/occt-wasm.git 3c2c862be55db0dbb6cc157296f1018418ed31b2
fetch_revision rapidjson https://github.com/Tencent/rapidjson.git f54b0e47a08782a6131cc3d60f94d038fa6e0a51
