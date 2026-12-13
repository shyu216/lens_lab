# 薄透镜成像 + 眼睛调节网页模拟器

**Live demo (GitHub Pages):** https://shyu216.dpdns.org/lens_lab/ （`https://shyu216.github.io/lens_lab/` 会自动跳转到此地址）

纯前端、无外网依赖。主页 `index.html` 是模式路由，四个模式各自独立成页：

1. **薄透镜成像**（`pages/image.html`）：导入图片，设置焦距 f、半径 R、厚度 t、物距 a、观察距离 D，生成 3D 摆放图与眼端观察图（CPU 反向光线追迹）；观察图可点击选中心做局部放大。
2. **单目调节 Accommodation**（`pages/model.html`）：与双目视差共用一套场景——距眼 300–2000 mm 每 30 cm 一张 Tumbling E 视力表，另有 3 个几何体在 750 / 1250 / 1750 mm；所有目标按视角等大排布，逐档对焦时只改变离焦程度。投影视图支持点击局部放大，不需要导入模型。
3. **边缘畸变与模糊**（`pages/dist.html`）：Abbe 正弦条件非近轴反追迹，输出畸变视图、可视范围叠加图与 FOV / 畸变率读数。
4. **双目视差**（`pages/binocular.html`）：与单目调节共用同一场景；人体俯视图拖动对焦点自动生成双眼视线与焦平面线，并逐一画出场景物体的 X/Z 投影；右侧渲染左右眼画面，带正确的离焦模糊与双目视差，可点击画面在下方两个视图里局部放大；按人眼默认（瞳距 64 mm），不需要导入模型。

依赖已本地化在 `vendor/`（three.js r128 + OrbitControls + OBJLoader + GLTFLoader）。

## 运行

```powershell
cd C:\Users\LMAPA\Documents\GitHub\lens_lab
python -m http.server 8765
# 浏览器打开 http://localhost:8765/ （主页路由）
```

也可以直接双击任一 HTML 文件离线打开：所有脚本都是普通 `<script>`（非 ES module），因此 `file://` 下同样可用。

调试用 URL 参数：

- 旧链接兼容：`index.html?mode=model&focus=5` → 自动跳转到 `pages/model.html?focus=5`（其余参数保留）。
- 畸变模式：`pages/dist.html?diameter=20&gain=8`；完整键：`dw` `dh` `diameter` `df` `da` `dd` `gain`。
- 各模式原生键也可直接用，例如 `pages/binocular.html?focusZ=300&pupil=4&samples=25&invertFlip=0`；布尔开关接受 `1/0`、`true/false`、`on/off`。
- 参数会写入 `localStorage`，跨页保留（例如图像模式导入的照片几何量可供畸变模式「从图像模式复制参数」使用）。

![image mode](preview_image_mode.png)
![model mode](preview_model_mode.png)
![distortion mode](preview_dist_mode.png)
![distortion mode, 20 mm aperture](preview_dist_partial.png)
![binocular mode](preview_binocular_mode.png)
![guide panel](preview_guide.png)

## 仓库架构

```
index.html                 路由主页（模式卡片 + ?mode= 旧链接重定向）
pages/
  image.html               薄透镜成像页
  model.html               单目调节页
  dist.html                边缘畸变与模糊页
  binocular.html           双目视差页
app.js                     极薄 bootstrap：读取 <body data-mode> 并调用 LL.boot()
js/
  core.js                  window.LL 命名空间：参数状态、SPEC 驱动的控件系统、
                           联动锁定、localStorage 持久化、统一 bootstrap
  optics.js                薄透镜公式、图像采样、瞳孔采样、非近轴反追迹
  three-utils.js           共用 Three.js 设施：摆放场景、离屏渲染、高频视标纹理、RAF 循环、文件导入
  scene-model.js           单目 / 双目共用场景：7 张等视角视力表 + 3 个跨深度几何体
  zoom-views.js            可复用局部放大单元：自动生成工具栏 / 放大画布，绑定点击选中心与倍率控制
  modes/image.js           薄透镜成像 SPEC / defaults / render / setup
  modes/model.js           单目调节 SPEC / defaults / render / setup
  modes/dist.js            边缘畸变 SPEC / defaults / render / setup
  modes/binocular.js       双目视差 SPEC / defaults / render / setup
css/
  router.css               主页卡片样式
  binocular.css            双目视差左右分栏布局
  zoom.css                 三个模式共用的局部放大面板样式
styles.css                 四种模式共用的基础样式（亮色主题、滑块 / 数字框）
vendor/                     three.js r128 + OrbitControls + OBJLoader + GLTFLoader
```

设计取舍：

- **不用 ES module**。四页均可 `file://` 双击打开；共用代码通过全局 `window.LL` 单入口装配，加载顺序固定为 `vendor → core → optics → three-utils → scene-model → zoom-views → modes/<mode> → app.js`。
- **一个模式一个模块**。`LL.modes[name]` 暴露 `spec / defaults / constrain / onParam / setup / render`，core 只负责通用控件与调度，不再出现模式间 `if/else` 堆叠。
- **参数来源唯一**。每个模式的默认值只在 `modes/*.js` 定义一次；控件由 SPEC 表生成；读数值统一走 `P(mode)`；持久化集中在 `core.js`。
- **按需初始化**。3D 离屏渲染器只在存在 `#modelCanvas` 时创建；双目视差自己持有独立的渲染器与场景，不与其他模式共享 GPU 资源。
- **统一交互循环**。所有 OrbitControls 视图由 `three-utils.js` 中一个共享 RAF 循环逐帧 `update()` + 渲染，拖拽 / 滚轮缩放实时响应。
- **放大视图单一实现**。`LL.zoomViews.create({ mount, sources })` 自动生成工具栏、放大画布与点击绑定；薄透镜、单目调节、双目视差只传入各自的主画布，三页共用同一套 1/2/3/4/6/8/12× 倍率与复位逻辑。
- **眼端场景单一定义**。`LL.scene.build()` 同时供单目调节与双目视差使用；目标以 `(u, v, s)` 的视角坐标定义，单目页用 `z → -z` 映射到 `s − D`，双目页直接用 `z = −s`，因此两页看到的物体布局完全一致。

## 界面说明

| 区域 | 内容 |
|---|---|
| 薄透镜成像左栏 | 图片导入、物面宽度 W、f/R/t/a/D、移除透镜开关、一键对焦、采样点数 |
| 单目调节左栏 | 共享场景说明、7 档距眼对焦按钮（300–2000 mm，每 30 cm）、晶状体屈光力 P、瞳孔、FOV、采样点数（人眼默认，无模型导入） |
| 边缘畸变左栏 | 物面宽/高、透镜直径 Ø、f、a、D、gain、从图像模式复制参数 |
| 双目视差左栏 | 共享场景说明、整套场景平移（tx/ty/tz 深度偏移）/旋转/等比缩放、瞳距、对焦点 XYZ、FOV、瞳孔采样、倒像翻转（人眼默认，无模型导入） |
| 通用右上 | Three.js 光路摆放（模式不同内容不同），鼠标可旋转缩放（已接入逐帧 RAF 循环，拖拽 / 滚轮实时响应） |
| 通用右下 | 薄透镜成像 CPU 反向追迹；单目调节 GPU 自定义投影；边缘畸变反追迹；双目视差左右眼画面 |
| 双目视差左侧下 | 人体俯视图：两个眼睛、可拖动绿色对焦点、双眼视线（虚线）、焦平面线（实线）；逐一画出 7 张视力表（蓝色矩形）与 3 个几何体（橙 / 绿 / 红圆点）的实际 X/Z 投影，坐标范围随场景缩放自动调整 |
| 双目视差右侧上 | 当前对焦点读数：IPD、F 坐标、左右眼聚焦距离、汇聚角、等效屈光度、场景深度范围、对焦偏移 Δz |
| 通用局部放大 | 薄透镜 / 单目调节各 1 个、双目视差 2 个放大视图：点击主图选放大中心，`− / +` 在 1/2/3/4/6/8/12× 间调倍率，「复位」恢复居中与 3×；放大图直接裁剪主图已渲染像素，随参数变化同步刷新 |

## 光学模型

所有长度单位为 mm。薄透镜成像设物体平面 z=0，透镜 z=−a，眼睛 z=−D，则 `e = D − a`；单目调节 / 双目视差按人眼晶状体建模，无外部透镜。

### 1. 薄透镜主公式

```
1/f = 1/a + 1/b        b = f·a/(a−f)
M = −b/a               e = D − a
```

`b > 0` 实像，`b < 0` 虚像；`b = ∞`（a=f）时界面给出警告。默认 `a=300, f=450 → b=−900 mm, M=+3.00, e=60 mm`，眼到虚像 960 mm（≈1.04 D）。

### 2. 薄透镜成像的观察图像

对每个输出像素先得到焦平面上的点 `F=(X_f,Y_f)`，再对每个瞳孔采样点 `p=(p_x,p_y)` 反向追迹：

```
α = e / d_f
L = (1−α)·p + α·F                    # 光线与透镜平面的交点
k = 1 + a/e − a/f                    # 无透镜时 k = 1 + a/e
x_obj = k·L_x − (a/e)·p_x
```

双线性采样回源图并对所有瞳孔采样求平均，同时给出放大 / 倒像、口径 vignette 与离焦模糊。

### 3. 单目调节的自定义投影

记 `s = −z`，`β = 1 − e/f`，`δ = β(1 − d_f/e) + d_f/e`，对每个瞳孔采样各渲染一次再平均：

```
den   = β(a−s) + e
X_out = [δ·p_x·(a−s) + p_x(e−d_f) + d_f·X] / (d_f·den)
```

焦平面上的点对所有采样收敛，因此变锐。共享场景的 7 张视力表位于距眼 300 / 600 / 900 / 1200 / 1500 / 1800 / 2000 mm，按人眼晶状体默认值建模（无外部透镜，β = 1）。人眼景深约 0.3 D，读数中的 ΔP = |1000/s − P| 小于约 0.15 D 的视标仍清晰，其余明显糊掉。视标按视角错开排布，因此可以在一幅画面中同时比较。

### 4. 边缘畸变与可视范围

设视网膜出射方向参数 `r = tanφ`，透镜上径向高度 `y = e·r`：

```
sinθ = y/f − sinφ,    sinφ = r/√(1+r²)
h(r) = y − a·tanθ
h_par(r) = r·e·(1 + a/e − a/f)
r_max = R/e
```

边缘畸变率 `(h_max − h_par_max)/h_par_max`：负为桶形，正为枕形。默认 Ø=50, f=450, a=300, D=360 → 边缘畸变 −2.85%，100 mm 图片全部可见；Ø=20 时降到 −0.45%，出现明显圆形裁切。

### 5. 双目视差的离焦投影与视差

坐标：x 向右、y 向上、−z 为注视方向。左眼 `L=(−IPD/2,0,0)`，右眼 `R=(+IPD/2,0,0)`，对焦点 `F=(focusX,focusY,−focusZ)`。每只眼朝向 F 汇聚，因此 F 落在两幅画面的中心，两眼站位差自然产生视差。

对瞳孔采样点 `p=(p_x,p_y)`、场景点在眼坐标中的深度 `s`、该眼到 F 的距离 `d_f`，视网膜横坐标为：

```
u = X/s + p·(1/d_f − 1/s)
```

`s = d_f` 时所有瞳孔采样给出同一 u → 锐利；否则发散成模糊圆，多采样求平均得到平滑 PSF。写成齐次矩阵（单眼画面，半视角正切 `t = tan(FOV/2)`，宽高比 `A = W/H`）：

```
clip_x = (1/(t·A))·(X − p_x − p_x·Z/d_f)
clip_y = (1/t)·(Y − p_y − p_y·Z/d_f)
clip_w = −Z
```

`Z = −s`。倒像翻转开关只对最终画面做 180° 旋转，模拟视网膜倒像；不改变任何几何量。俯视图里的焦平面线过 F、垂直于各自视线，与 eye view 里使用的 `d_f` 一一对应。

### 6. 共享场景：等视角排布

`js/scene-model.js` 用眼中心坐标 `(u, v, s)` 定义每个目标：世界位置 `x = u·s, y = v·s, z = −s`，物理尺寸 `w ∝ s`。因此投影后 `x/s = u`、`w/s = 常数`，所有目标在眼端看起来一样大，只有离焦模糊随 `s` 改变。

- 7 张视力表按 3×3 视觉网格的 7 个槽位放置：左上 / 中上 / 右上 / 左下 / 中下 / 右下 / 正中，深度依次 300–2000 mm（每 30 cm）。
- 3 个几何体（橙色环面结 750 mm、绿色线框球 1250 mm、红色柱 1750 mm）插在视标深度之间，几何尺寸同样按 `s` 归一化到 900 mm 基准，扩展了覆盖深度。
- 单目页把场景整体 `scale.z = −1` 并平移到 `z = −D`，使目标落在 `z = s − D`；双目页直接用 `z = −s`，并用 `tx/ty/tz/scale` 做整体变换。两页渲染的是同一份定义。
- 双目俯视图按 `scene.footprints()` 把每个目标的实际 X/Z 投影画出来，而不是只画一个大包围盒；深度范围随 `scale/tz` 自动扩展。

## 实测验证

- 无头 Chrome（SwiftShader）逐页截图，四个页面控制台均无 JS 错误；`index.html?mode=model&focus=5` 能正确跳转并把屈光度设为 5 D。
- 薄透镜成像：默认参数虚像面 960 mm，观察图完整可见，瞳孔采样 9 点、通过率 96%。
- 单目调节：共享场景含 10 个目标（7 张视力表 + 3 个几何体），默认焦平面约 1176 mm（P=0.85 D），最接近 1200 mm 视标；逐档对焦按钮可把 300–2000 mm 任一视标设为焦平面，画布像素哈希随之改变。
- 边缘畸变：默认可视物面半径 129.5 mm（近轴 133.3 mm），边缘畸变 −2.85%，与 README 的独立复算一致。
- 双目视差：默认 IPD 64 mm、F=(0,0,1150)，左右眼聚焦距离均约 1150.4 mm，汇聚角约 3.2°；场景深度读数 300–2000 mm，对焦偏移 Δz 初始为 0。
- 双目视差拖动手验证：俯视图拖动到约 62% / 42% 处使 `focusX` 0→220 mm、`focusZ` 1150→1160 mm，俯视图画布哈希随之改变，说明对焦点交互与重绘有效。
- 双目视差倒像开关验证：`invertFlip=1` 时地网在画面上方（倒像），`invertFlip=0` 时地网在下方（正立像），两幅画面截图哈希不同。
- 共享场景验证：headless Chrome 中两页均报告 `sceneItems=10 / charts=7 / solids=3 / distances=300,600,900,1200,1500,1800,2000 / center=1150`；截图确认 7 张视标与 3 个几何体在两页眼端画面中同时可见，远处面板物理尺寸更大而视角大小一致。
- 3D 视图交互验证：模拟拖拽后 image / model 相机位置从 `[360,260,320]` 变到约 `[-128,619,-284]`；双目视差摆放画布在旋转 / 滚轮后哈希均改变。
- 局部放大单元验证：image / model / binocular 三页均自动生成放大画布与控制条；点击主图改变放大中心，`− / +` 改变倍率标签及裁剪区尺寸，「复位」恢复 3× 居中；参数变化后放大画布与主画布同步刷新。

## 已知限制

- 近轴薄透镜模型；不含球差、色差、像散，透镜厚度只影响 3D 摆放显示。
- 单目调节 / 双目视差用「焦平面 + 瞳孔积分」近似人眼晶状体，没有建模晶状体真实折射率分布与视网膜尺度。
- 瞳孔采样是离散的（1 / 5×5 / 9 / 25），采样少时离焦会呈现多个重影而非平滑 PSF。
- `.gltf` 若引用外部贴图 / 二进制资源，单文件导入不会自动加载依赖；推荐用贴图内嵌的 `.glb` 或无贴图 `.obj`。
- 边缘畸变用 Abbe 正弦条件（假设透镜满足正弦条件且无像差），不是真实镜头的 Seidel 畸变系数。
- 双目视差没有建模辐辏反射的时间动态、binocular rivalry 或视网膜对应点映射；左右眼画面是各自独立的透视渲染，倒像翻转只是显示选项。
- 共享场景的等视角排布使用近轴 `tan` 映射；极端 FOV 或 `scale/tz` 下目标可能被画面裁切，但同一深度内的相对视角大小仍保持一致。

## 文件

```
index.html                 路由主页
pages/*.html               四个模式页
app.js                     bootstrap
js/core.js                 状态 / 控件 / 持久化 / bootstrap
js/optics.js               光学公式与采样
js/three-utils.js          共用 Three.js 设施
js/scene-model.js          单目 / 双目共用眼端场景
js/zoom-views.js           共用局部放大单元
js/modes/*.js              模式逻辑
css/*.css                  主页 / 双目视差 / 局部放大样式
styles.css                 共用基础样式
vendor/                    three.js r128 + OrbitControls + OBJLoader + GLTFLoader
preview_*.png              各模式截图
README.md                  本说明
```
