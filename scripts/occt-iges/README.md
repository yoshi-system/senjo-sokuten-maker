# OCCT WASM のビルドと再リンク

## 対応ソース

| コンポーネント | 固定リビジョン |
| --- | --- |
| OCCT 8.0.1 | [09983262f098f05ffe1e77e126f13ea3cbc173e8](https://github.com/andymai/OCCT/tree/09983262f098f05ffe1e77e126f13ea3cbc173e8) |
| occt-wasm 5.18.3 | [3c2c862be55db0dbb6cc157296f1018418ed31b2](https://github.com/andymai/occt-wasm/tree/3c2c862be55db0dbb6cc157296f1018418ed31b2) |
| RapidJSON 1.1.0 | [f54b0e47a08782a6131cc3d60f94d038fa6e0a51](https://github.com/Tencent/rapidjson/tree/f54b0e47a08782a6131cc3d60f94d038fa6e0a51) |
| Emscripten 5.0.3 | [285c424dfa9e83b03cf8490c65ceadb7c45f28eb](https://github.com/emscripten-core/emscripten/tree/285c424dfa9e83b03cf8490c65ceadb7c45f28eb) |

OCCTの上流コミットは公式 `V8_0_1` の8コミット先です。[reader.patch](reader.patch) はラッパーの IGESControl_Reader 呼び出しとバインディングを追加し、[rapidjson.patch](rapidjson.patch) は上流のビルダーが適用する修正を再現します。[link.py](link.py) は `TKDEIGES` を含む OCCT アーカイブをリンクします。[HTML生成処理](../build.mjs) はローダーの参照先を変換し、同じHTMLに埋め込んだ WASM を使用します。

## ソースからビルド

Git、Python 3、CMake、Ninja、Emscripten **5.0.3**、Node.js 22以降とnpmを使います。以下は macOS・Linux のコマンドです。[emsdk のセットアップ](https://emscripten.org/docs/getting_started/downloads.html)

ソースキットの各アーカイブを展開するか、上表のリビジョンを取得します。`../upstream/occt`、`../upstream/wrapper`、`../upstream/rapidjson` の各ディレクトリにソースを置き、アプリのルートで実行します。新しいRapidJSONのソースや設定でビルドする場合は、新しいビルドディレクトリを指定します。

```sh
sh scripts/occt-iges/build-from-source.sh ../upstream ../occt-build-work
npm ci
npm run check
npm run test:iges
```

ソースビルドはOCCTの静的アーカイブとラッパーをコンパイルし、ローダーとWASMを `vendor/occt-iges/` に生成して、対応するSHA-256を同フォルダの `checksums.json` に記録します。`npm run check` は実ファイルのハッシュを照合してから `dist/senjo-sokuten-maker.html` に埋め込みます。WASM・生成ローダー・HTMLはGit管理外です。

従来の [Docker ビルダーでのリンク手順](build.sh) は、固定イメージ内のビルド済みOCCTアーカイブを使います。[上流のビルダー定義](https://github.com/andymai/occt-wasm/blob/3c2c862be55db0dbb6cc157296f1018418ed31b2/Dockerfile.builder)

## 改変した OCCT での検証

ソースを変更してから上のコマンドを再実行します。診断用の [relink-probe.patch](relink-probe.patch) を適用した場合は、以下のコマンドで、HTMLに埋め込まれたWASMから `senjo_occt_relink_probe` を呼び、変更が反映されたことを確認できます。

```sh
senjo_probe_patch="$PWD/scripts/occt-iges/relink-probe.patch"
(cd ../upstream/occt && git apply "$senjo_probe_patch")
SENJO_OCCT_RELINK_PROBE=1 sh scripts/occt-iges/build-from-source.sh ../upstream ../occt-build-work
npm run check
npm run verify -- --relink-probe
```

診断パッチだけを検証する場合は、同じバージョンで構築済みのアーカイブがあるディレクトリを `SENJO_OCCT_PROBE_BASE_LIBS` に指定できます。変更対象の `TKernel` をソースからビルドし、指定のアーカイブのコピーに差し替えてリンクします。ソースの変更箇所に応じた全体のビルドにはこの変数を指定せず実行します。 [第三者ライセンスと配布時の確認事項](../../THIRD_PARTY_NOTICES.md)
