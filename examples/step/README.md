# 合成STEPフィクスチャ

回帰テスト用の合成STEPです。ヘッダーは共通形式に揃え、形状データを使って読込と計算を検証します。

| ファイル | 内容と期待値 |
| --- | --- |
| `wireframe-curves.step` | AP214。100 mmの直線、半径10 mmの四分円、3次B-spline。直線の中点は `(50, 0, 0)` mm。円弧長は `5π` mmで、中点は `(120 + 10/√2, 10/√2, 0)` mm。 |
| `ap203-line.step`、`ap214-line.step`、`ap242-line.step` | 各AP形式の100 mmの直線1本。 |
| `inch-units.step` | インチ単位で記録された25.4 mmの直線。両端は `(10, 20, 30)` と `(35.4, 20, 30)` mm。 |
| `translated-line.step` | ワールド座標に配置された100 mmの直線。両端は `(10, 20, 30)` と `(110, 20, 30)` mm。 |
| `mixed-solid-and-wire.step` | 20 mmの立方体と独立した50 mmの直線。エッジ13本のうち12本が面境界で、1本が独立線。 |
| `closed-circle.step` | 半径10 mm、周長 `20π` mmの閉じた円1本。 |
| `multispan-bspline.step`、`rational-multispan-bspline.step` | 非有理と有理の2区間3次B-spline。 |
| `reversed-topological-wire.step`、`reversed-trimmed-curve.step`、`reversed-trimmed-spline.step` | STEP上で向きが反転したトポロジー線、トリム直線、トリムB-spline。 |
| `writer-normalized-wire.step` | STEPへの再書き出しで向きが正規化されたトポロジー線。 |

`npm run test:step` で単位換算、始終点、向き、面境界の除外を検証します。`npm run test:browser` で合成STEPの読込、エッジ数と測定対象数、一覧と3Dプレビューからの選択を確認します。
