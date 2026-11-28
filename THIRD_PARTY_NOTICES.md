# 第三者ライセンス

線上測点メーカーは CAD データの読込と形状計算に **Open CASCADE Technology (OCCT)** を使用しています。自作部分の公開ライセンスは選定中です。

| コンポーネント | バージョン・条件 |
| --- | --- |
| Open CASCADE Technology | 8.0.1。 [GNU LGPL 2.1](licenses/LICENSE_LGPL_21.txt) と [Open CASCADE 例外文](licenses/OCCT_LGPL_EXCEPTION.txt) |
| occt-wasm | 5.18.3。上流のラッパーは MIT または Apache-2.0。このアプリで組み込むラッパーには [MIT](licenses/occt-wasm-MIT.txt) を適用 |

IGES対応の変更はラッパー、Emscriptenバインディング、リンク対象に加えています。`TKDEIGES` を含む OCCT の静的アーカイブをラッパーとリンクし、ローダーと WASM を HTML に埋め込みます。 [固定ソースと変更内容](scripts/occt-iges/README.md)

上流のビルダー定義は Emscripten 5.0.3 と RapidJSON 1.1.0 を指定し、RapidJSON のヘッダーに修正を加えています。再配布に使うビルドでは、これらの依存が出力に含まれる範囲と対応する通知も確認します。 [Emscripten のライセンス](https://github.com/emscripten-core/emscripten/blob/5.0.3/LICENSE) · [RapidJSON のライセンス](https://github.com/Tencent/rapidjson/blob/f54b0e47a08782a6131cc3d60f94d038fa6e0a51/license.txt)

## 生成HTMLの配布を準備する場合

- 配布物と利用画面で OCCT の利用を明示し、著作権表示、ライセンス本文と例外文を同梱する。
- 配布する WASM に対応する OCCT とラッパーのソース、適用済みの変更、設定、コンパイルとリンクに必要なスクリプトを特定する。HTMLの配布場所からこれらの資料と再組み立てに必要なアプリ側のソースまたはオブジェクトを同等に取得できるようにする方針で、LGPL 2.1 第4条と第6条の条件を確認する。
- 改変したライブラリを再リンクして、動作する単一HTMLに再組み立てできることを配布前に検証する。利用条件は利用者自身のための改変と、その改変をデバッグするためのリバースエンジニアリングを認める。Pro版にも同じ確認が必要。
- Open CASCADE の例外は、ヘッダー由来の内容を含むオブジェクトコードの配布に関するもの。WASMと組み合わせた配布については LGPL 2.1 の条件も確認する。

[GNU LGPL 2.1 原文](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) · [Open CASCADE のライセンス](https://dev.opencascade.org/resources/licensing)
