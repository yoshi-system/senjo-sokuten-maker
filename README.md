# senjo-sokuten-maker

[![Verify](https://github.com/yoshi-system/senjo-sokuten-maker/actions/workflows/verify.yml/badge.svg)](https://github.com/yoshi-system/senjo-sokuten-maker/actions/workflows/verify.yml)

線上測点メーカーは、STEPとIGESのモデルの線上に3D測定点を作成するオフラインHTMLソフトです。
線上に任意の数、任意のピッチで点をプロットし、.csvとして座標値を出力します。
出力された座標値を用いることで非接触測定で得られたデータを毎回同じ位置で測定することができます。

開発元はヨシ！システムです。 [ヨシ！システム](https://yoshi-system.childsdaysmemory.com)

## 使い方

[GitHub Releases](https://github.com/yoshi-system/senjo-sokuten-maker/releases) から `senjo-sokuten-maker.html` をダウンロードし、EdgeまたはChromeなどの最新のChromium系ブラウザーで直接開きます。Webサーバーとインターネット接続は不要です。利用前にRelease記載のSHA-256とファイルのハッシュを照合してください。

```sh
# macOS
shasum -a 256 senjo-sokuten-maker.html

# Linux
sha256sum senjo-sokuten-maker.html
```

```powershell
# Windows PowerShell
Get-FileHash .\senjo-sokuten-maker.html -Algorithm SHA256
```

アプリケーション自体に利用状況の送信機能はありません。STEP、IGES、CSV、プロジェクトJSONはブラウザー内で処理します。プロジェクトJSONには元モデルのSHA-256、線ID、座標、点名が残るため、社外へ共有するときは内容を確認してください。

正式な配布物の作成方法と公開設定は [公開とRelease手順](docs/release.md) に記載しています。

## 開発とビルド

Node.js 22以降、npm、Dockerを使用します。CADカーネルは `occt-wasm` 5.18.3（Open CASCADE Technology 8.0.1）を基に、IGES読込を追加した構成です。初回は固定ソースからカーネルを生成します。 [カーネルのビルド手順](scripts/occt-iges/README.md)

```sh
sh scripts/occt-iges/build-with-docker.sh
npm ci
npm run check
```

Windowsでは `scripts\occt-iges\build-with-docker.ps1` を使えます。Dockerを使わない場合の手順もカーネルのビルド手順に記載しています。

`npm run check` は `dist/senjo-sokuten-maker.html` を生成し、画面とCAD処理ワーカーの両方について、外部リソース参照、JavaScriptのモジュール参照と通信API、CSP、同梱WASMのSHA-256を検査します。ビルドだけを行う場合は `npm run build`、生成済みHTMLの検査だけを行う場合は `npm run verify` を実行します。

生成HTMLのCSPは画面のスクリプトをハッシュで指定し、`connect-src 'none'` で通信を禁止します。CAD処理ワーカーは同じHTMLに埋め込まれたコードから `blob:` URLで起動します。`occt-wasm` のEmbindが初期化時にJavaScript関数を生成するため、`script-src` に `unsafe-eval` を含めています。

Edge開発者ツールのNetworkに `blob:null/…` が表示される場合があります。この項目は、HTMLに同梱したCAD処理コードをブラウザー内で起動するための参照です。HTTP(S)要求の有無はNetworkで、OS側の外部・localhost宛てTCP／UDP通信はOS監視でそれぞれ確認します。

生成したHTMLをブラウザーで直接開き、`examples/step/wireframe-curves.step` または `examples/iges/mm-curves.igs` を選択します。直線・円弧・B-splineが表示され、一覧と3Dプレビューのどちらからも選択できます。選択した線の始点・終点はmmのワールド座標で表示します。JavaScript、CSS、WASMはHTMLに埋め込まれています。Webサーバーは不要です。

- `src/` に画面、STEPメタデータの検証、OCCTによるSTEP・IGESの形状読込があります。始点・終点の向きを確定した独立した線を点配置の対象とします。
- `scripts/` に単一HTMLの生成・検査スクリプトがあります。
- `examples/step/` に[合成STEPフィクスチャと期待値](examples/step/README.md)があります。

### STEP・IGESを開く・中止する

STEP（`.step`、`.stp`）またはIGES（`.igs`、`.iges`）を選ぶと、現在の読込工程が表示されます。「読込を中止」を押すと、ファイルを選び直せます。壊れたファイルや対応外の形式では、表示された理由を確認してください。

線が多いモデルでは、線一覧を100行ずつ表示します。ページを移動しても選択状態は保持されます。

### 測点を配置する

1. 一覧または3Dプレビューで測定線を選び、「設定する線」から線ごとに点数またはピッチを指定します。ピッチ指定では始点・終点を含めるか選べます。
2. 「測点を計算」を押すと、選択した線をまとめて計算します。測点は3Dプレビューのモデル上にピンク色で表示されます。線ごとの点数・余り距離と、測点一覧にmmのXYZ座標も表示されます。
3. 点名は `P0001` からファイル全体で連番になり、編集できます。測点一覧の中で同じ名前が使われていると警告します。

計算中は処理中の線と測点数が表示されます。「計算を中止」を押すと、その回の途中結果を破棄します。

再計算では、同じ線の同じ位置に残る点の名前を引き継ぎ、新しい位置にだけ連番を追加します。線を選択解除すると、その線の測点は一覧から外れます。同じ線を再選択すると設定と結果が戻ります。モデルを読み直すと新しい作業状態になります。[配置ルールと精度検証](docs/point-placement-verification.md)

### 測点をCSVで保存する

計算後に「点CSVを保存」を押すと、選択中の線の計算結果を保存します。初期値はUTF-8のBOM付きです。BOMを受け付けないCAD向けには、「UTF-8 BOM付き」のチェックを外します。

点レコードは `POINT`、0点の線は `LINE_SUMMARY` です。XYZと余り距離はmmで小数6桁です。0点の線は点名とXYZを空欄にして余り距離を残します。[Excel・CAD確認用のサンプルCSV](examples/csv/measurement-points.csv)

点名が `=`、`+`、`-`、`@` で始まる場合、Excelなどの表計算ソフトはCSVの文字列を式や数値として扱う可能性があります。CAD側の点名を変えないよう、出力CSVの文字列は自動で変更せず、画面に警告を表示します。Excelで開くCSVでは、先頭がこれらの文字の点名を使わないでください。

### 点CSVを確認・修正して統合する

対応するモデルを先に開き、「点CSVファイル」を選びます。UTF-8のヘッダーに `point_name`（または `name`、`点名`）と `X`・`Y`・`Z` を指定します。座標はmmです。取込点はすべての測定対象線と照合され、最寄りの照合線と距離が表示されます。許容値の初期値は0.001 mmです。

線端の範囲外や許容値を超えた点は、3Dプレビューに赤点で、一覧に赤い行で表示します。「位置を表示」でその点をプレビューの中央に表示できます。異常点は「削除」で一覧から除けます。

座標を直すには「異常点の座標をロック」のチェックを外し、異常行のXYZを入力して「座標を反映」を押します。入力した座標をそのまま再照合し、有効になった点をCSV出力に含めます。点名も編集できます。

1. モデルの線を選んで測点を計算し、「計算した測点を追加」で取込点と一緒に表示します。
2. 区間に追加する場合は、有効な2点を選び、追加点数かピッチを指定して「2点間に配置」を押します。両端の内側に、線に沿った実長で配置します。許容値内の点は線への投影位置で区間を定めます。閉曲線では線の始点をまたがない区間を使います。
3. 「統合CSVを保存」で、取込・修正・追加した有効点をまとめた新しいCSVを保存します。修正した取込点のみを保存する場合は「有効点をCSVに保存」を使います。

モデルを開き直すと2点間配置の選択を解除し、点数指定・1点・ピッチ10 mmの初期値に戻ります。

出力時の小数6桁に丸めた線端と一致する点は、丸め前の線端への距離で判定します。

### プロジェクトを保存・復元する

モデルを開いた状態で「作業状態を保存」を押すと、線IDの接頭辞、線の選択、線ごとの配置設定、計算結果の点名を `.senjo-project.json` に保存します。再開時は同じ内容のモデルを先に開き、「プロジェクトを開く」から保存したJSONを選びます。

元モデルはバイト数とSHA-256で確認します。同じ内容のモデルはファイル名が変わっていても照合できます。線ID・線種・始終点・長さで線を一意に照合し、再計算した測点位置と保存時の弧長が一致した場合に点名を復元します。照合できなかった線や点名は理由を表示します。

### Chromiumでの動作確認

```sh
npm run test:step
npm run test:iges
npm run test:points
npm run test:csv
npm run test:project
npm run test:catia
npx playwright-core install chromium
npm run test:browser
```

`npm run test:step` は合成STEPの単位換算、座標、向き、対象線の分類とWASMハンドルの解放を検証します。`npm run test:points` は独立参照値による位置と弧長の精度、配置の境界条件、再計算時の命名を検証します。`npm run test:catia` はCATIA参照CSVとの照合ツールについて、0.001 mm境界、誤差超過、欠落、点名重複、空の参照CSVを検証します。`npm run test:iges` は合成IGESの曲線、トリム、単位・配置変換、面境界の除外、測点座標と余り距離を検証します。ブラウザーテストは生成済みHTMLのオフライン起動、STEP・IGESの読込・選択、8,000エッジの解析中止・再試行、測点、CSV、作業状態の復元、追加リクエストとCSP違反を確認します。`CHROMIUM_PATH` に実行ファイルのパスを指定すると、インストール済みChromiumを使用できます。

### Windows Edgeでの確認

Windowsで生成HTMLを直接開き、合成STEP・IGESの読込、3Dプレビュー、測点配置とCSV保存を確認します。インストール済みのEdgeを自動テストで使う場合は `CHROMIUM_PATH` にEdgeの実行ファイルを指定します。

合成データで、STEP AP203・AP214・AP242とIGESの対応範囲を検証しています。組立配置やマッピングを含むSTEPは、診断を表示して読込を停止します。始終点の向きや幾何を確認できない個々の線は一覧で理由を示し、選択対象から外します。

## セキュリティ

脆弱性は公開Issueではなく [セキュリティ方針](SECURITY.md) にしたがって報告してください。

## ライセンス

公開版の自作コード・資料・合成サンプルには [MIT License](LICENSE) を適用します。著作権表記は `ヨシ！システム and Child's Days Memory` です。

`assets/yoshisystem-logo.webp` はMIT Licenseの対象外です。未改変の配布物への埋込み以外の利用条件は [ロゴの利用条件](assets/README.md) をご覧ください。

このアプリケーションは Open CASCADE Technology を使用しています。第三者コードの条件は [第三者ライセンス](THIRD_PARTY_NOTICES.md) と、生成HTMLのライセンス欄をご覧ください。`package.json` の `private: true` はnpmパッケージとして公開しないための設定で、ソースリポジトリの公開範囲を制限するものではありません。
