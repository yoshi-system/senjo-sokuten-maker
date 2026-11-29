# 第三者ライセンス

線上測点メーカーは CAD データの読込と形状計算に **Open CASCADE Technology (OCCT)** を使用しています。自作部分のMITライセンスの適用範囲は [README](README.md#ライセンス) に記載しています。

| コンポーネント | バージョン・条件 |
| --- | --- |
| Open CASCADE Technology | 8.0.1。 [GNU LGPL 2.1](licenses/LICENSE_LGPL_21.txt) と [Open CASCADE 例外文](licenses/OCCT_LGPL_EXCEPTION.txt) |
| occt-wasm | 5.18.3。上流のラッパーは MIT または Apache-2.0。このアプリで組み込むラッパーには [MIT](licenses/occt-wasm-MIT.txt) を適用 |
| RapidJSON 1.1.0 | [上流の通知](licenses/RapidJSON.txt)。ビルドのためヘッダーを修正 |
| Emscripten 5.0.3 | [Emscripten](licenses/Emscripten.txt)、[musl](licenses/musl.txt)、[libc++](licenses/libcxx.txt)、[libc++abi](licenses/libcxxabi.txt)、[libunwind](licenses/libunwind.txt)、[compiler-rt](licenses/compiler-rt.txt)、[LLVM libc](licenses/llvm-libc.txt)、[mimalloc](licenses/mimalloc.txt) の通知を収録 |

IGES対応の変更はラッパー、Emscriptenバインディング、リンク対象に加えています。`TKDEIGES` を含む OCCT の静的アーカイブをラッパーとリンクし、ローダーと WASM を HTML に埋め込みます。対応するアプリ側のソース、固定ソースのリビジョン、変更内容、コンパイルと再リンクの手順は <https://github.com/yoshi-system/senjo-sokuten-maker> の `scripts/occt-iges/README.md` にあります。検証用の診断パッチを適用したOCCTファイルは、変更日を記載し、OCCTと同じライセンスで扱います。

## 生成HTMLの配布を準備する場合

- 配布物と利用画面で OCCT の利用を明示し、著作権表示、ライセンス本文と例外文を同梱する。
- 配布する WASM に対応する OCCT とラッパーのソース、適用済みの変更、設定、コンパイルとリンクに必要なスクリプトを特定する。HTMLの配布場所からこれらの資料と再組み立てに必要なアプリ側のソースまたはオブジェクトを同等に取得できるようにする方針で、LGPL 2.1 第4条と第6条の条件を確認する。
- 改変したライブラリを再リンクして、動作する単一HTMLに再組み立てできることを配布前に検証する。利用条件は利用者自身のための改変と、その改変をデバッグするためのリバースエンジニアリングを認める。Pro版にも同じ確認が必要。
- Open CASCADE の例外は、ヘッダー由来の内容を含むオブジェクトコードの配布に関するもの。WASMと組み合わせた配布については LGPL 2.1 の条件も確認する。

[GNU LGPL 2.1 原文](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) · [Open CASCADE のライセンス](https://dev.opencascade.org/resources/licensing)
