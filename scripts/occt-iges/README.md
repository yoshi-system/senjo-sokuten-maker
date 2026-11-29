# OCCT WASM のビルドと再リンク

## 対応ソース

| コンポーネント | 固定リビジョン |
| --- | --- |
| OCCT 8.0.1 | [09983262f098f05ffe1e77e126f13ea3cbc173e8](https://github.com/Open-Cascade-SAS/OCCT/tree/09983262f098f05ffe1e77e126f13ea3cbc173e8) |
| occt-wasm 5.18.3 | [3c2c862be55db0dbb6cc157296f1018418ed31b2](https://github.com/andymai/occt-wasm/tree/3c2c862be55db0dbb6cc157296f1018418ed31b2) |
| RapidJSON 1.1.0 | [f54b0e47a08782a6131cc3d60f94d038fa6e0a51](https://github.com/Tencent/rapidjson/tree/f54b0e47a08782a6131cc3d60f94d038fa6e0a51) |
| Emscripten 5.0.3 | [285c424dfa9e83b03cf8490c65ceadb7c45f28eb](https://github.com/emscripten-core/emscripten/tree/285c424dfa9e83b03cf8490c65ceadb7c45f28eb) |

OCCTの上流コミットは公式 `V8_0_1` の8コミット先です。[reader.patch](reader.patch) はラッパーの IGESControl_Reader 呼び出しとバインディングを追加し、[rapidjson.patch](rapidjson.patch) は上流のビルダーが適用する修正を再現します。[link.py](link.py) は `TKDEIGES` を含む OCCT アーカイブをリンクします。[HTML生成処理](../build.mjs) はローダーの参照先を変換し、同じHTMLに埋め込んだ WASM を使用します。

## Dockerでソースからビルド

推奨方法です。Dockerとネットワーク接続を使います。ビルダーイメージは Emscripten 5.0.3 のdigestを固定し、Ninja 1.11.1-2を加えます。upstreamソースは [fetch-upstream.sh](fetch-upstream.sh) が固定リビジョンを取得して検証します。

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\occt-iges\build-with-docker.ps1
```

macOS・Linux:

```sh
sh scripts/occt-iges/build-with-docker.sh
```

既定では `../upstream` にソース、Docker volume `senjo-occt-build-work` に中間ファイルを置き、4並列でコンパイルします。WindowsではDocker volumeを使うことで、bind mountより高速にビルドします。引数は `<upstream> <build> <jobs>` です。中間ファイルをホスト側へ置く場合は `<build>` に `./occt-build-work` のようなパスを指定します。ビルドを最初からやり直す場合は `docker volume rm senjo-occt-build-work` で中間ファイルを消去できます。ビルド後はアプリのルートで以下を実行します。

```sh
npm install
npm run check
npm run test:iges
```

## Dockerを使わないビルド

Git、Python 3、CMake、Ninja、Emscripten **5.0.3**、Node.js 22以降とnpmを使います。macOS・Linuxではアプリのルートで以下を実行します。[emsdk のセットアップ](https://emscripten.org/docs/getting_started/downloads.html)

```sh
sh scripts/occt-iges/fetch-upstream.sh ../upstream
sh scripts/occt-iges/build-from-source.sh ../upstream ../occt-build-work
```

`fetch-upstream.sh` は既存チェックアウトのHEADが固定リビジョンと一致することを確認し、一致しない場合は浅いfetchで取得します。未コミットの変更があるソースでは停止します。

## 生成物と検査

ソースビルドはOCCTの静的アーカイブとラッパーをコンパイルし、ローダーとWASMを `vendor/occt-iges/` に生成して、対応するSHA-256を同フォルダの `checksums.json` に記録します。`npm run check` は実ファイルのハッシュを照合してから `dist/senjo-sokuten-maker.html` に埋め込みます。WASM、生成ローダー、生成済みハッシュ、HTMLはGit管理外です。

## 再リンク検証

LGPLの利用者差替え条件を確認するため、公開用HTMLの配布前に診断用の [relink-probe.patch](relink-probe.patch) を適用したOCCTで再リンクし、HTMLへ埋め込まれたWASMから `senjo_occt_relink_probe` を呼べることを確認します。診断用パッチを適用したOCCTファイルは、変更日を記載し、OCCTと同じライセンスで扱います。

検証は通常の配布候補とは分けて行います。通常ビルドと `npm run check` が済んだ状態で以下を実行します。

```sh
sh scripts/occt-iges/verify-relink.sh
```

Windows PowerShellでは以下を実行します。

```powershell
powershell -ExecutionPolicy Bypass -File scripts\occt-iges\verify-relink.ps1
```

このスクリプトは通常の `vendor/occt-iges/` と `dist/senjo-sokuten-maker.html` を一時退避し、`../upstream/occt` へ診断パッチを適用して再リンク、`npm run check`、`npm run verify -- --relink-probe` を実行します。終了時に診断パッチと通常生成物を元へ戻します。診断用の生成物は配布しないでください。

[第三者ライセンスと配布時の確認事項](../../THIRD_PARTY_NOTICES.md)
