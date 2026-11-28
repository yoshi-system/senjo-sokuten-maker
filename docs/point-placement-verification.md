# 測点の配置ルールと精度検証

距離と座標の単位はmm。直線は端点間の実長、円弧は半径と掃引角、B-splineは各ノット区間で速度を積分して弧長を求める。B-splineではOCCTから得た制御点・ノット・重みを使い、弧長を積分して求めたパラメーターでOCCTの正確な曲線座標を評価する。周期B-spline、評価できない形状や精度不足は、該当線の計算結果に理由を表示する。

- 点数指定では、開曲線は両端を含む2点以上、閉曲線は閉じ目を重複させず周長上に1点以上を置く。
- ピッチ指定では始点を基準に整数倍の距離を取り、始点と終点は指定された場合に含める。閉曲線の両端を指定した場合は始点側の閉じ目に1点を置く。
- 余りは始点から最初の点までと、最後の点から終点まで。点が0個なら始点側を0、終点側を線の全長とする。たとえば100 mmの直線を30 mmピッチで両端なしにすると、30、60、90 mmに点を置き、余りは30 mmと10 mmになる。

## 精度の判定

`npm run test:points` で、弧長とXYZのユークリッド距離を合成STEPから導いた独立参照値と比較する。判定は各ケースで0.001 mm以内。検証対象は直線、インチ換算後の直線、四分円、閉じた円、単一区間・複数区間・有理B-spline、逆向きと部分トリムを含む。

代表ケースの最大位置誤差は `4.495e-8 mm`、最大弧長誤差は `7.650e-11 mm` で、全ケースが基準を満たした。線一覧の「概算長さ」はOCCTの表示用の値で、測点のB-spline弧長は独立積分の結果を使用する。

| 合成曲線 | 独立参照全長 (mm) | 始点から全長の1/4でのXYZ (mm) |
| --- | ---: | --- |
| 100 mmの直線 | 100 | `(25, 0, 0)` |
| `wireframe-curves.step` の四分円 | 15.707963267949 | `(129.238795325113, 3.826834323651, 0)` |
| `wireframe-curves.step` のB-spline | 107.695728738501 | `(24.510601823063, 28.385118115501, 0)` |
| `multispan-bspline.step` | 113.774586899852 | `(22.056714010861, 15.403845796656, 0)` |
| `rational-multispan-bspline.step` | 109.355707143539 | `(26.034806679582, -0.140424495391, 0)` |
| 部分トリムのB-spline（パラメーター0.2〜0.8） | 64.812382023344 | `(34.932964151957, 25.944723442127, 0)` |

直線と円の参照値は解析式、B-splineの参照値はSTEPの制御点とノットをSciPy 1.17.0で独立に評価して算出した。以下は有理B-splineの再現手順。単純B-splineには各制御点に重み1を使い、部分トリムでは積分と求根の両端を0.2と0.8とする。逆向きの曲線では全長の1/4と3/4の座標が入れ替わる。

```python
import numpy as np
from scipy.integrate import quad
from scipy.interpolate import BSpline
from scipy.optimize import brentq

p = np.array([(0, 0, 0), (20, 30, 0), (40, -15, 0), (60, 30, 0), (100, 0, 0)])
w = np.array([1, 0.3, 2, 0.7, 1])
knots = [0, 0, 0, 0, 0.5, 1, 1, 1, 1]
curve = BSpline(knots, np.column_stack((p * w[:, None], w)), 3)
derivative = curve.derivative()
start, end = 0, 1

def speed(u):
    h, d = curve(u), derivative(u)
    return np.linalg.norm((d[:3] - h[:3] * d[3] / h[3]) / h[3])

def arc(u):
    cuts = sorted({k for k in knots if start < k < u})
    return quad(speed, start, u, epsabs=1e-11, epsrel=1e-13, points=cuts)[0]

length = arc(end)
print(length)
for fraction in (0.25, 0.5, 0.75):
    u = brentq(lambda u: arc(u) - fraction * length, start, end, xtol=1e-14)
    h = curve(u)
    print(fraction, h[:3] / h[3])
```

ブラウザー検証では、複数線で異なる配置条件、0点、閉じ目、点名の編集と重複警告、再計算、選択変更、ページをまたぐ重複を確認する。`npm run check` で生成し、`npm run test:browser` でオフラインのChromiumから確認できる。
