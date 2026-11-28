"""Build the patched npm facade with the flags from occt-wasm v5.18.3."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import subprocess


def run(*args):
    subprocess.run(args, check=True)


def build_object(source):
    target = Path("build") / f"{source.parent.name}-{source.stem}.o"
    print(f"Compiling {source}", flush=True)
    run(
        "em++", "-std=c++17", "-fwasm-exceptions", "-O3", "-msimd128",
        "-DIGNORE_NO_ATOMICS=1", "-DOCCT_NO_PLUGINS", "-w",
        "-Iocct/build/include/opencascade", "-Ifacade/include",
        "-c", source, "-o", target,
    )
    return target


def main():
    source_groups = [Path("facade/src"), Path("facade/generated")]
    sources = sorted(path for group in source_groups for path in group.glob("*.cpp")
                     if not path.name.startswith("wasi_"))
    Path("build").mkdir(exist_ok=True)
    Path("dist").mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        objects = list(pool.map(build_object, sources))

    build_flags = Path("xtask/src/build.rs").read_text()
    exclude_block = re.search(r'const EXCLUDED_LIBS: .*?= &\[(.*?)\];', build_flags, re.S)
    excluded = set(re.findall(r'"([^"]+\.a)"', exclude_block.group(1)))
    library_dir = Path("occt/build/lin32/clang/lib")
    libraries = sorted(path for path in library_dir.glob("*.a") if path.name not in excluded)
    if not any(path.name == "libTKDEIGES.a" for path in libraries):
        raise RuntimeError("The builder does not contain the OCCT IGES archive")

    print("Linking the offline STEP and IGES kernel", flush=True)
    run(
        "em++", "-lembind", "-fwasm-exceptions", "-msimd128", "-mtail-call", "-O3",
        "-sINITIAL_MEMORY=134217728", "-sMAXIMUM_MEMORY=4294967296", "-sALLOW_MEMORY_GROWTH=1",
        "-sSTACK_SIZE=8388608", "-sEXPORT_ES6=1", "-sEVAL_CTORS=2", "-sWASM_BIGINT",
        "-sMODULARIZE=1", "-sEXPORT_NAME=createOcctWasm",
        '-sEXPORTED_RUNTIME_METHODS=["FS","HEAP32","HEAPF32","HEAPU32","stackSave","stackRestore"]',
        "-sEXPORT_EXCEPTION_HANDLING_HELPERS=1", "--no-entry",
        "--pre-js=facade/js/exception_boundary.js", "--post-js=facade/js/symbol_dispose.js",
        *objects, *libraries, "-o", "dist/occt-wasm.js",
    )


if __name__ == "__main__":
    main()
