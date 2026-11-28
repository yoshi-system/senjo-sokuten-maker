#!/bin/sh
set -eu

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
    echo "Usage: sh $0 <upstream-source-directory> <build-directory> [jobs]" >&2
    exit 2
fi

repo_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
source_dir=$(CDPATH='' cd -- "$1" && pwd)
mkdir -p "$2"
build_dir=$(CDPATH='' cd -- "$2" && pwd)
jobs=${3:-4}
case "$jobs" in
    ''|*[!0-9]*) echo "Jobs must be a positive integer." >&2; exit 2 ;;
esac
test "$jobs" -gt 0
if ! emcc --version | sed -n '1p' | grep -Eq '(^|[[:space:]])5\.0\.3([[:space:]]|$)'; then
    echo "Activate Emscripten 5.0.3 before building." >&2
    exit 2
fi

test -f "$source_dir/occt/CMakeLists.txt"
test -f "$source_dir/wrapper/LICENSE-MIT"
test -f "$source_dir/rapidjson/include/rapidjson/document.h"

# Compile against a path stable across incremental builds. A different RapidJSON
# snapshot requires a fresh build directory.
thirdparty="$build_dir/thirdparty"
if [ ! -d "$thirdparty/rapidjson" ]; then
    mkdir -p "$thirdparty"
    cp -R "$source_dir/rapidjson/include" "$thirdparty/rapidjson"
fi
rapidjson_patch="$repo_dir/scripts/occt-iges/rapidjson.patch"
(
    cd "$thirdparty/rapidjson"
    if ! git apply --reverse --check "$rapidjson_patch"; then
        git apply "$rapidjson_patch"
    fi
)

occt_build="$build_dir/occt-build"
flags='-fwasm-exceptions -O3 -msimd128 -DIGNORE_NO_ATOMICS=1 -DOCCT_NO_PLUGINS'
emcmake cmake -S "$source_dir/occt" -B "$occt_build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_MODULE_FoundationClasses=ON \
    -DBUILD_MODULE_ModelingData=ON \
    -DBUILD_MODULE_ModelingAlgorithms=ON \
    -DBUILD_MODULE_DataExchange=ON \
    -DBUILD_MODULE_ApplicationFramework=ON \
    -DBUILD_MODULE_Visualization=OFF -DBUILD_MODULE_Draw=OFF \
    -DBUILD_LIBRARY_TYPE=Static -DUSE_FREETYPE=OFF -DUSE_RAPIDJSON=ON \
    "-D3RDPARTY_RAPIDJSON_INCLUDE_DIR=$thirdparty/rapidjson" \
    "-DCMAKE_C_FLAGS=$flags" "-DCMAKE_CXX_FLAGS=$flags" -Wno-dev

libraries="$occt_build/lin32/clang/lib"
set --
if [ "${SENJO_OCCT_RELINK_PROBE:-0}" = 1 ]; then
    set -- --relink-probe
fi
if [ -n "${SENJO_OCCT_PROBE_BASE_LIBS:-}" ]; then
    # Only the diagnostic patch touches TKernel. This option is for that test.
    test "$#" -eq 1
    cmake --build "$occt_build" --target TKernel --parallel "$jobs"
    mkdir -p "$build_dir/probe-libraries"
    cp "$SENJO_OCCT_PROBE_BASE_LIBS/"*.a "$build_dir/probe-libraries/"
    cp "$libraries/libTKernel.a" "$build_dir/probe-libraries/"
    libraries="$build_dir/probe-libraries"
else
    cmake --build "$occt_build" --parallel "$jobs"
fi

wrapper_build=$(mktemp -d "$build_dir/wrapper-build.XXXXXXXX")
trap 'rm -rf "$wrapper_build"' EXIT
cp -R "$source_dir/wrapper/." "$wrapper_build"
(
    cd "$wrapper_build"
    git apply "$repo_dir/scripts/occt-iges/reader.patch"
    python3 "$repo_dir/scripts/occt-iges/link.py" \
        --headers "$occt_build/include/opencascade" --libraries "$libraries" --jobs "$jobs" "$@"
)
node "$repo_dir/scripts/occt-iges/install-kernel.mjs" "$wrapper_build/dist"
