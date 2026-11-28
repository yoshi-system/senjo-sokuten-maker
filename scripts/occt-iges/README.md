# IGES対応 OCCT WASM のビルド

Git、Docker、Node.js 22以降、gzip を利用します。リポジトリのルートで実行してください。初回は固定版の公開ビルダーイメージを取得します。Linux amd64 のコンテナを使用します。

```sh
sh scripts/occt-iges/build.sh
npm ci
npm run check
npm run test:iges
```

カーネルのビルドは `vendor/occt-iges/` にローダーと圧縮 WASM を生成し、`checksums.json` にローダーと展開後 WASM の SHA-256 を記録します。`npm run check` はこれらの値を照合してから HTML に埋め込みます。生成したバイナリとローダーは Git の管理対象外です。

## 固定ソースと変更

- ラッパーは [occt-wasm 5.18.3](https://github.com/andymai/occt-wasm/tree/3c2c862be55db0dbb6cc157296f1018418ed31b2) を使用します。
- OCCT 8.0.1 は [ラッパーが参照する固定コミット](https://github.com/andymai/OCCT/tree/09983262f098f05ffe1e77e126f13ea3cbc173e8) にあります。
- [reader.patch](reader.patch) が IGESControl_Reader の呼び出しとバインディングを追加し、[link.py](link.py) がビルド済みの `TKDEIGES` をリンクします。ビルダーイメージのダイジェストは [build.sh](build.sh) に固定しています。 [上流のビルダー定義](https://github.com/andymai/occt-wasm/blob/3c2c862be55db0dbb6cc157296f1018418ed31b2/Dockerfile.builder)
- [HTML生成処理](../build.mjs) はブラウザー内の埋込み WASM を使用するよう、生成ローダーを変換します。

この手順のリンク処理では、ビルダーイメージ内のビルド済み OCCT 静的アーカイブを使用します。OCCT 自体を修正して再リンクする際は、同じツールチェーンと設定で作り直したアーカイブとヘッダーをリンク処理へ渡す必要があります。 [第三者ライセンスと配布時の確認事項](../../THIRD_PARTY_NOTICES.md)
