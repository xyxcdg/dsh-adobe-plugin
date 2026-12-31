# @local/adobe — DSH Adobe 全家桶操控插件

在 DSH 里用 AI（或命令行）直接驱动 Adobe 应用：**After Effects / Photoshop / Premiere Pro**。
纯工具插件（**无前端面板**；另有同源 HTTP 入口，默认前缀 `/adobe`，见 `lib/http.js`）：宿主半注册 **20 个工具** —— AE 高层动作库（64 个）/ PR 动作库（29 个）/ PS 动作库（20 个）/ 结构检查 / **复刻引擎** / **GPU 硬件转码** / **跨程序联动（PS↔AE↔PR）** / **类型片导演预设（AI 剪辑师）** / **CEP 扩展管理（在 Adobe 里装插件）** / **导演层（像一个人在剪）** / **能力全景与边界（`adobe_guide`）**。

**设计目标**：让 agent 不必手写几十行 ExtendScript 就能操作真实工程 —— 「打开 .aep → 一批动作 → 保存 → 读回验证」是一条命令的事。

## 一、能力面（对标同类插件的功能矩阵）

| 能力 | AE | PS | PR | 实现方式 |
|---|---|---|---|---|
| 执行任意 ExtendScript | ✅ | ✅ | ✅ | AE: `AfterFX.exe -noui -r`；PS: COM `Photoshop.Application.DoJavaScript`；PR: pymiere CEP 桥 |
| 返回值/结果回传 | ✅ | ✅ | ✅ | ExtendScript `File` 写 UTF-8 JSON 信封 / DoJavaScript 返回串 |
| **AE 高层动作库（64 个，JSON 参数）** | ✅ | — | — | `lib/actions/*.jsx` 模板 + `lib/actions.js` 注册/校验/组装 |
| **PR 高层动作（29 个，JSON 参数）** | — | — | ✅ | `lib/pr-actions/*.jsx` + `lib/pr-actions.js`，pymiere 驱动 |
| **PS 高层动作（20 个，JSON 参数）** | — | ✅ | — | `lib/ps-actions/*.jsx` + `lib/ps-actions.js`，COM DoJavaScript 驱动 |
| **手法复刻（视频 → 反推手法 → 1:1 重建 → 存模板）** | ✅ | — | — | `lib/replicate.js` + `scripts/replicate-analyze.py`（ffmpeg/numpy 量化节奏/卡点/色弧/闪光） |
| **多动作串联（一次 AE 启动跑完整链）** | ✅ | — | — | `steps:[{name,params}]`，每步独立 try + 遇错即停开关 |
| **打开/保存真实工程（.aep）** | ✅ | — | — | 执行前 `app.open(File)`、成功后 `app.project.save(File)`，回报 `project.opened/saved` |
| **结构只读检查（合成/层/关键帧/效果）** | ✅ | — | — | `lib/inspect.jsx`，depth 1/2/3，可直接喂给 AI 当上下文 |
| **失败回滚（undo group）** | ✅ | — | — | `app.beginUndoGroup`/`endUndoGroup` + 失败尽力 `app.undo()`，回报 `undone` |
| 后台渲染出片 | ✅ | — | — | `aerender.exe` 全参数（comp/output/帧范围/模板/续渲） |
| 应用检测 + 版本 | ✅ | ✅ | ✅ | 扫描安装目录，正则识别 `20xx` 版本 |
| **GPU 硬件转码（NVENC h264/hevc/av1）** | ✅ | — | — | `lib/gpu.js`：ffmpeg NVENC 硬编 + 软编回落 + `delogo` 去水印 + 缩放 |
| **跨程序联动（PS→AE / AE→PR / PR→AE）** | ✅ | ✅ | ✅ | `lib/interop.js`：PSD 分层导入 / 渲染中间件 / 导入序列，动态链接无脚本 API 故走中间件 |
| **类型片导演预设（广告/红色宣传/悲剧）** | ✅ | — | — | `lib/genre-presets.js`：按类型给 AE 动作链 + 需人工参数桶，AI 剪辑师分场景出招 |
| 命令行驱动 | ✅ | ✅ | ✅ | `node cli.mjs ...` |
| 自检 | ✅ | ✅ | ✅ | 静态：`node selftest.mjs [--deep] [--run ae\|ps\|pr]` + `node verify-actions.mjs` + `node verify-pr-actions.mjs` + `node verify-ps-actions.mjs` + `node verify-replicate.mjs` + `node verify-index.mjs`；**真机冒烟**：`node verify-live.mjs [--ae\|--ps\|--pr [--start]]` |

### AE 高层动作（64 个，`adobe_ae_action` / `node cli.mjs actions`）

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `comp.create` | 新建合成 | name/width/height/duration/frameRate |
| `layer.stagger` | 批量错帧（序列动画） | frames 或 ms、reverse、unit |
| `layer.offset` | 序列排布（首尾相接） | gap、startAt、useOwnDuration |
| `layer.trim` | 裁剪到区间/工作区/整合成 | in/out、mode |
| `layer.rename` | 批量重命名（正则或模板） | pattern+replacement 或 template |
| `layer.precomp` | 批量预合成 | name、moveAllAttributes |
| `prop.ease` | 批量时间缓动 | props、influence、which |
| `prop.expression` | 批量写/清/读表达式 | props、expression、mode |
| `prop.align` | 关键帧吸附帧/秒网格 | grid、mode、offset |
| `time.remap` | 变速/冻结帧/自定义映射 | mode、speed、freezeAt、custom |
| `asset.replace` | 批量换素材（保留效果动画） | targets 或 layers+path |
| `text.batch` | 批量改文本 | items[{layer,text}] 或 text/find+replace |
| `render.queue` | 加入渲染队列 | outputPath、template、renderNow |
| `marker.add` | 批量加标记 | times 或 markers[{time,comment}] |
| `ease.preset` | 缓动预设（linear/smooth/snappy/easein/easeout/softin/softout/smoothsoft/hold） | props、preset、influence |
| `expression.library` | 表达式预设库（wiggle/loopOut/follow/autoorient/bounceIn 等） | props、preset、options、target |
| `ease.curve` | 关键帧过冲缓动（sine/expo/back/elastic/bounce） | props、curve、overshoot |
| `shape.create` | 形状图层（矩形/椭圆/星形/多边形，填充描边） | shape、size、position、fill、strokeWidth |
| `shape.trimpath` | 描边生长动画（Trim Paths 0→100） | from、to、start、end、reverse |
| `layer.array` | 阵列复制（直线/网格/圆形，可朝外） | count、layout、dx、dy、cols、radius |
| `text.animator` | 文字逐字入场（typewriter/fadeIn/scalePop/slideUp） | preset、start、end、smoothness |
| `data.driven` | 数据驱动批量文字层（rows+template） | rows、template、spacing |
| `null.control` | 空对象控制器（新建 null + 父子绑定） | name、position、threeD |
| `mask.create` | 批量蒙版（矩形/椭圆/路径，羽化/不透明度/模式） | mask、rect、points、feather、opacity |
| `audio.keys` | 音频振幅转关键帧（Convert Audio to Keyframes，需 GUI） | name、targetLayers、targetProp、scale |
| `camera.rig` | 3D 相机 + 空对象控制架（自动 lookAt） | zoom、position、target、controller |

除 `comp.create` 外都要给 `comp`（名或 id），并用 `layers:[...]` 或 `all:true` 指定作用范围 —— **无界面模式没有选中图层，不会替你猜**。参数不全时宿主侧预检直接拒（几十毫秒），不会白等 AE 冷启动。`dryRun:true` 只校验不启动。

### B站/抖音学习批（2026-12-27，动作 46→49）

针对 B 站转场教程的分集内容（3D图片转场 / 旋转扭曲 / 擦除转场 / 镜头拉伸 / 线条 / 图形）与抖音 #ae剪辑教程 话题，补 3 个转场动作：

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `transition.wipe` | 擦除转场：矩形蒙版路径关键帧沿方向扫过 | `times`、`direction`、`duration`、`feather` |
| `transition.flip3d` | 3D 翻转：图层绕 Y/X 轴翻 0→90° 或 90→0° | `times`、`axis`、`angle`、`direction`、`duration` |
| `transition.twist` | 旋转扭曲（替代路线）：旋转+纵向压扁+回弹，可选 Echo 残影 | `times`、`turns`、`squeeze`、`duration`、`echo` |

实测（AE 2025，重开工程回读）：`ballA` 2 个蒙版各 2 个路径关键帧、羽化 10px；`cardB` 三条 3D 旋转 Y 键、1.2s 处 45°；`ballC` 旋转中点缩放 [135,30,100]。液化/网格/贝塞尔扭曲无法脚本写控制网格，`transition.twist` 明确标注为旋转+压扁替代。

### 木偶 / 纸偶动画（cut-out）与逐帧定格（2026-12-27，动作 55→58）

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `rig.cutout` | 纸偶整机装配：已有部件图层 → 关节 null（`setParentWithJump` 保位）+ 父级链 + 姿态关键帧（可 HOLD） | `parts:[{layer,name?,x,y,parent?,rotations?,positions?}]`、`hold` |
| `asset.sequence` | 图片序列导入（逐帧/定格）：序列识别 + `conformFrameRate` 低帧率 + 适配画面 + 可选循环/Posterize | `dir` 或 `path`、`prefix`、`ext`、`frameRate`（默认 12） |
| `anim.step` | 逐格量化（on twos/threes）：关键帧吸附到 N fps 网格并设 HOLD，真改时间线 | `fps`、`hold`、`props`、`offset` |

实测（AE 2025，2026-12-27）：8 帧 `h_00001..08` → 一个素材项，`conformFrameRate=12` 生效（0.267s→0.667s）；
部件 `body` 绑定 → `J_body_j`、`arm` 绑定 → `J_arm_j`（parent=`J_body_j`），arm 旋转 3 键 `[0,35,-20]`，HOLD 后中点值为 0（校验通过）。

**边界（2026-12-28 补实测，绑定层已封死）**：
- **Puppet Pin 建得出来、绑不上去**：`ADBE FreePin3` 能 `addProperty`，`Mesh Atom` / `PosPin Atom` 也能建（`meshTriCount=350` 正常），但 pin 的 `Vtx Index` 恒为 `-1`，`Vtx Offset` / `Type` 写值一律报「属性或父级属性被隐藏」。引擎 1/2 × Outlines 0/1 六组全矩阵、改 pin 位置、写后再读 idx，全部不变；`-aepx` 里只序列化 pin 的归一化 `Position`，顶点绑定不在 XML（属 ARAP 内部二进制）。唯一入口仍是 GUI 手点。
- **可脚本的木偶路线 A —— 剪纸木偶 FK**：部件层用 `anchorPoint` 钉旋转轴，逐帧 `setValueAtTime` 写髋/膝/肩/肘角度（`ADBE Rotate Z`），父子用位置+旋转复算而非 `parent`，头部/吊线同链。实测 640×640/24fps/72 帧成片，循环校验 `f0→f24` 差 **0.02%**（相位闭合）、半周期 1.67%、最大摆幅 11.82%。
- **可脚本的木偶路线 B —— Corner Pin 网格**：`ADBE Corner Pin` 四角（`ADBE Corner Pin-0001..0004`）可写可打键，九块铺 3×3 网格 = 连续软体变形；单块验证 `f0→f30` 像素差 **64.1%**、网格版 `f0→f15` 差 **25.47%**。坑：效果组上 `fx.property(matchName)` 会抛错，必须索引枚举；未打键时读四角 `.value` 会抛「数字结果无效（除以零？）」，验收只能走渲染抽帧。
- 单张合并图做不出部件级木偶，必须先分层（PS 拆部件 → 分层 PSD → `adobe_interop.psd2ae` 进 AE）。
- 定格感 = 低 conform 帧率 + 关键帧 HOLD，不是位置抖动凑出来的。
- **默认规格 1920×1080 / 60fps**（`comp.create` 不传尺寸与帧率就用它）；只有做定格逐帧时才显式降帧。

### 表达式 / 路径 / 残影批（2026-12-28，动作 58→64）

**素材来源（实抓，非编造）**：B 站搜索接口 `api.bilibili.com/x/web-interface/search/type` 按 5 组关键词
（AE表达式技巧 / AE转场 / AE文字动画 / AE形状动画 / AE调色）各抓 20 条，共 100 条，落盘 `tmp_bili_learn.json`。
按播放量取前 40 条归类，敲定本批 6 个动作对应的真实高频需求：表达式（一个视频带你学会AE表达式）、
文字动效（文字逐个出现 / 弹开 / 融化 / 飞入）、形状（路径动画 / 变形 / 修剪路径）、转场（湍流 / 切屏）。
抖音 `aweme/v1/web/general/search/single` 返回 `status_code=0` 但 `data=[]`（需 X-Bogus 签名 + 登录态），
本次未取到抖音数据 —— 不拿空结果充数。

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `text.scramble` | 文字乱码解码：未解码的字符位随机抖字符，从左到右逐个定格成真文字 | `duration`、`start`、`chars`、`seedRate` |
| `text.box` | 文字自适应底框：`sourceRectAtTime` 驱动底板尺寸与位置，文字改了框自己跟 | `pad`、`color`、`opacity`、`radius` |
| `path.follow` | 沿蒙版路径运动 + 切线朝向（改路径即改轨迹，不用重打键） | `guide` 或 `points`、`maskIndex`、`orient`、`offset` |
| `anim.onion` | 洋葱皮残影：复制 N 份用 `valueAtTime` 逐份回溯 + 衰减不透明度 | `count`、`offset`、`decay`、`props` |
| `expr.bake` | 表达式烘焙成关键帧：逐帧采样 → 清表达式 → 写死键（交付不再依赖引用层） | `props`、`step`、`maxKeys`、`keepExpression` |
| `shape.morph` | 形状路径形变：两端顶点集补间，两端缓动 | `from`、`to`、`start`、`end`、`ease` |

**四个顺序/坐标系陷阱（已写进模板注释，踩过才知道）**：
- `text.scramble` 的 `sourceText` 表达式里 `value.text` 就是原始文本，不会自我递归；但**先清表达式再采样**会读到静态值，烘出来全一样。
- `path.follow` 的 `pointOnPath(p, false)` 返回**图层空间**坐标，必须 `toComp()` 换到合成空间 —— 否则引导层一移位/缩放，物体就飘走。朝向用相邻两点差算比 `tangentOnPath` 抗变形。
- `expr.bake` 必须**先采样完再清表达式**；顺序反了，`valueAtTime` 读到的全是清空后的静态值。
- `shape.morph` 的 `inTangents` / `outTangents` 必须与 `vertices` **等长**（每顶点一对），否则 `setValue` 直接抛错；两端顶点数不一致会打十字，模板里直接拒绝执行。

静态自测：`node verify-actions.mjs` → `PASS 411/411`（含 64 个动作每条模板可解析 + 参数预检正负例 + 回读断言接线）。

真机实测（AE 2025，2026-12-28，`cli.mjs action --steps` 在真工程 `tmp/t64.aep` 上跑完整条链，`failed=0`）：
- `text.scramble`：txtA 写入 379 字符表达式，回读 `readback=true`。
- `text.box`：`BOX_txtB` 纯色层，**Scale 与 Position 两条表达式都写入成功**（`scaleExpr=true, posExpr=true`）。
- `path.follow`：生成 `PATH_GUIDE` 引导层，ball 的 `posReadback=true / rotReadback=true`（位置+切线朝向都真写上了）。
- `anim.onion`：ball 复制 4 份，每份 Position/Scale/Rotation/Opacity 四属性表达式全部生效，透明度系数 0.7/0.49/0.343/0.2401。
- `expr.bake`：bakeMe 的 Rotation 由表达式烘成 **46 个关键帧**（3s @30fps、step=2），表达式已清空，回读 `numKeys=46`。
- `shape.morph`：morphMe 路径 2 个关键帧、每帧 4 顶点、缓动已设，回读 `numKeys=2 / key1Vertices=4`。

真机又踩到两个坑（已修进模板）：① 形状层 `addShape()` 的 matchName 是 `ADBE Vector Layer`，不是 `ADBE Shape Layer`（按后者判断会把形状层全部跳过）；② 给 Rectangle 的 `ADBE Vector Rect Size` 写 expression 会抛「对象无效」——自适应底框正解是**纯色层 + Scale 表达式**；纯色层也不支持 `ADBE Round Corners` 效果，圆角只能退回直角（`roundNote` 会如实说明）。

### Adobe 联合使用规则（写进 lib/rules.js，`adobe_interop{action:'plan'}` 会一并返回）

| 软件 | 角色 | 干什么 |
|---|---|---|
| Photoshop | 素材生产层 | 分层抠图/拆部件、色彩质感、文字排版稿、逐帧单帧 |
| After Effects | 动画合成层 | 关键帧/表达式、木偶关节与父子链、摄像机与 3D、粒子光效调色 |
| Premiere Pro | 剪辑时间线层 | 多机位/长片剪辑、音频对轨混音、卡点排片、字幕 |
| Media Encoder | 交付编码层 | 批量转码、多平台版本导出 |

- 跨程序一律以「分层 PSD / 渲染中间件 / 序列帧」为桥；Dynamic Link 没有脚本接口。
- 长片剪辑不进 AE：AE 只出「镜头件」，PR 负责时间线与音频。
- 木偶动画链：PS 拆部件 → PSD 进 AE → AE 建关节与父子 → 姿态关键帧（可 HOLD）→ AE 渲染 → PR 排片 → 导出。

### 学习批（2026-12-27，动作 42→46）

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `text.wave` | 逐字动态：波浪 / 抖动 / 弹跳（Text Animator + `textIndex` 表达式） | `preset`、`amp`、`freq`、`stagger` |
| `time.ramp` | 速度坡道（快-慢-快）：速度点积分成时间重映射关键帧 | `speeds:[{t,speed}]`，或 `fast/slow/rampSec` |
| `transition.whip` | 甩镜：位移冲刺 + 定向模糊脉冲 + 两端淡出 | `times`、`direction`、`distance`、`duration`、`peakBlur` |
| `rig.joints` | 木偶关节 rig：null 关节链 + 父子绑定 + 姿态关键帧 | `joints:[{name,x,y,parent?,rotations?}]`、`attach` |

实测边界（AE 2025，headless）：
- **Puppet Pin 不能由脚本创建、也绑不上顶点**：`ADBE FreePin3` 可加进效果栈，pin 原子也能建，但 `Vtx Index` 恒 `-1`、`Vtx Offset`/`Type` 报「属性被隐藏」，引擎/Outlines 全矩阵无效。替代两条：剪纸木偶 FK（`anchorPoint` 定轴 + 逐帧 `ADBE Rotate Z`）、Corner Pin 网格（四角可打键，3×3 铺网格）。`rig.joints` 是 null 关节 + 父子链，不冒充网格变形。详见木偶专节。
- 2D 图层旋转 matchName 是 `ADBE Rotate Z`（`ADBE Rotation` 不存在）；`aerender` 无 `-increment`，抽帧只能整段渲染后 ffmpeg 取。
- 定向模糊在本机的 matchName 是 `ADBE Motion Blur`（`ADBE Directional Blur` 不存在）。
- 时间重映射只对预合成/素材层可开（纯色/文字/空对象 `canSetTimeRemapEnabled=false`）；先保留原有首尾键、追加新键后再删多余键。
- `time.ramp` 的关键帧回读需在保存工程重开后读 `ADBE Time Remapping`；引擎自带的 verify 快照现已纳入 timeRemap。



### PR 高层动作（29 个，`adobe_pr_action` / `node cli.mjs pr-action`）

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `pr.seq.info` | 只读检视活动序列：轨道数、每段剪辑起止/时长/素材路径、序列标记（改之前先看） | — |
| `pr.seq.build` | 导入素材并按顺序建成序列（尊重每段 in/out；最可靠的一条装配路） | name、clips[{file,in,out}] |
| `pr.seq.place` | 把素材按显式 start 秒放到指定视频轨（卡点装配核心） | clips[{file,start,track}]、mode=insert\|overwrite |
| `pr.seq.new` | 新建序列（**必须给 clips**，从素材建序列并继承其分辨率/帧率） | name、clips、width/height? |
| `pr.seq.open` | 按名字或索引打开工程里的序列并设为活动序列 | name 或 index |
| `pr.seq.import` | 批量导入素材到工程/指定 bin，逐条回读是否真进工程 | files[]、bin? |
| `pr.seq.settings` | 读/改序列设置（宽高、最大渲染质量、位深），回读并列出没改上去的字段 | width/height/… |
| `pr.seq.markers` | 批量打序列标记（卡点/段落锚点） | times 或 markers[{time,name,comment,color}] |
| `pr.beat.markers` | 按 BPM/偏移自动铺节拍标记 | bpm、offset、duration |
| `pr.seq.autocut` | 在给定时间点 razor 切分（自动粗剪第一步） | times、track? |
| `pr.seq.transition` | 批量加默认视频转场（qe DOM，版本敏感，逐点回报成败） | times、kind、duration |
| `pr.seq.caption` | 从 SRT 建字幕轨（createCaptionTrack） | srt、offset、format? |
| `pr.seq.export` | 导出活动序列（exportAsMediaDirect 优先，回落 encoder） | output、preset? |
| `pr.seq.exportPresets` | 列本机可用导出预设（.epr 路径）：别猜预设，先跑它 | — |
| `pr.seq.exportFrame` | 导出某一时刻单帧 PNG（封面/对比图/取色） | output、atSec |
| `pr.seq.xml` | 导出 FCP XML（给达芬奇/AE 互通，或当结构快照） | output |
| `pr.clip.trim` | 精修片段：改素材侧入出点或按 moveSec 位移，前后都回读 | edits[{track,atSec/index,inSec,outSec,moveSec}] |
| `pr.clip.remove` | 删片段（可 ripple 合拢），逐条回报删了哪段 | targets 或 times、ripple |
| `pr.clip.speed` | 变速（qe DOM，版本敏感，逐条回读 getSpeed） | targets[{index/atSec,speed}] |
| `pr.clip.disable` | 启用/禁用片段（对比版本、临时屏蔽） | targets[{index/atSec,disabled}] |
| `pr.audio.gain` | 音频增益与淡入淡出（dB→线性写 Volume 关键帧） | track、db、fadeInSec、fadeOutSec |
| `pr.project.save` | 保存工程（save 或 saveAs），回读真实路径 | saveAs? |
| `pr.project.info` | 工程只读总览：路径/活动序列/全部序列/素材与 bin 树（先看结构再改） | maxItems? |
| `pr.clip.inspect` | 片段只读检视：组件（matchName）、参数值/是否带关键帧/关键帧列表（改之前先看） | track、media、index/atSec、includeKeys? |
| `pr.clip.transform` | 改片段基础变换并逐条回读：不透明度/位置/缩放(含等比)/旋转/锚点（对标 AE 图层变换） | edits[{index/atSec,opacity,position,anchor,scale,scaleX,uniform,rotation}] |
| `pr.clip.prop` | 通用组件参数静态写入（内置变换或任意已加效果参数），按组件/参数名定位并回读校验 | component?、property、value |
| `pr.clip.keyframes` | 通用参数关键帧：任意组件参数打 key（淡入淡出/位移动画/效果参数），逐键回读 | property、keys[{atSec\|relSec,value,interp}]、interpolation、clear? |
| `pr.effect.list` | 列本机 qe 可添加的视频/音频效果名（可关键词过滤；`pr.effect.add` 的 name 来源） | media、match?、limit? |
| `pr.effect.add` | 给片段添加视频/音频效果（qe 路径），回读组件数量/名称 | name、track、media、index/atSec |

### PS 高层动作（20 个，`adobe_ps_action` / `node cli.mjs ps-action`）

| 动作 | 作用 | 关键参数 |
|---|---|---|
| `ps.doc.create` | 新建文档（宽高/分辨率/背景 white\|transparent\|black） | width、height、resolution、background |
| `ps.doc.open` | 打开图片/PSD 并设为活动文档 | path |
| `ps.doc.info` | 只读检视：尺寸/模式/分辨率/图层树（改之前先看） | — |
| `ps.doc.resize` | 缩放文档（只给宽或高则等比），回读真实尺寸 | width/height/resolution、resample |
| `ps.doc.crop` | 按左上角原点矩形裁剪 | x、y、w、h |
| `ps.doc.flatten` | 拼合图层（会丢图层，先另存 PSD） | — |
| `ps.doc.save` | 按扩展名另存 PSD 或导出 PNG/JPG/WEBP，回读字节数 | path、quality、layers |
| `ps.layer.list` | 列图层树（类型/可见/不透明度/边界/文本） | — |
| `ps.layer.create` | 新建图层（可进组、整层填色、不透明度、混合模式） | name、group、color、opacity、blendMode |
| `ps.layer.text` | 建/改文本图层（内容/字号/字体/颜色/位置/对齐） | contents、layer、size、font、color、x、y、align |
| `ps.layer.style` | 套图层样式（本机样式面板里的名字，如 Drop Shadow） | layer、styleName |
| `ps.select.subject` | 一键「选择主体」（PS 2020+ autoCutout），返回选区边界 | — |
| `ps.adjust.basic` | 基础调色（亮度/对比度、色相/饱和度/明度），直接改像素 | layer、brightness、contrast、hue、saturation、lightness |
| `ps.export.png` | 导出 PNG（带透明度，SaveForWeb 无损） | path |
| `ps.export.jpg` | 导出 JPG（质量可调） | path、quality |
| `ps.export.webp` | 导出 WEBP（PS 2022+） | path、quality |
| `ps.export.psd` | 另存 PSD（保留或合并图层） | path、layers |
| `ps.batch.export` | 批量：目录逐图打开→可选等比缩放→导出→关闭不保存，逐条回报 | dir、outDir、format、maxWidth、quality、prefix、limit |
| `ps.action.play` | 播放本机已录的 PS「动作」（动作名+组名） | action、set |
| `ps.smart.replace` | 替换智能对象内容（换图不换版式） | layer、file |

静态自测：`node verify-pr-actions.mjs` → PASS 202/202；`node verify-ps-actions.mjs` → PASS 169/169
（每条模板可解析为函数体、参数预检正负例、steps 串联、工具表 enum 长度对齐）。两库的真机实测待跑（本轮未启动 Premiere/Photoshop）。

### 手法复刻（`adobe_replicate`）

把一条参考视频交给 agent，反推出它的**可量化手法档案**，再在 AE 里 1:1 搭成合成，并把档案存成可复用模板：

```
# 1) 分析：反推节奏/卡点/闪光/色弧/镜头表 → 手法档案 profile.json
adobe_replicate({ action: 'analyze', video: 'D:/ref/REF.mp4', out: 'D:/work/ref_profile.json' })

# 2) 重建：按档案 + 一组原始素材，在 AE 里搭出 1:1 合成（生成独立 build.jsx，可直接跑）
adobe_replicate({ action: 'rebuild', profilePath: 'D:/work/ref_profile.json',
                  clipsDir: 'D:/素材/raw', compName: '复刻_REF', grade: true, vibrance: 25 })

# 3) 存模板：档案 + README + build.jsx 落到 state/replicate-templates/<label>_<stamp>/
adobe_replicate({ action: 'save', profilePath: 'D:/work/ref_profile.json' })

# 4) 列模板
adobe_replicate({ action: 'list' })
```

档案包含：`media`（时长/帧率/分辨率）、`rhythm`（cpm@{0.10/0.20/0.30/0.40}、镜头间隔分布、频闪比、最长镜、镜头时长直方）、`audio`（BPM、8 段能量）、`beatAlign`（节拍命中率与周期）、`color`（亮度/饱和/色相 8 段弧、白闪时刻、黑白段）、`technique`（节奏标签、剪辑风格、能量曲线、色彩基调、建议切镜间隔）、`shotPlan`（逐镜 start/end/dur）。重建时自动铺镜头、加白闪转场、「」底部字幕、Vibrance 调色层。




## 一之二、GPU 硬件转码 / 跨程序联动 / 类型片预设

### 在 Adobe 里装插件：CEP 扩展管理（`adobe_cep`，2026-12-28 新增，工具 15→16）

`adobe_cep` 管的是「装进 Adobe 自己扩展目录、出现在 AE/PS/PR 的「窗口 > 扩展」菜单里的 CEP 面板插件」——
与「从外面遥控 Adobe」是两回事。全部只动用户级目录（`%APPDATA%\Adobe\CEP\extensions`），不碰 Program Files。

| action | 作用 | 关键参数 |
|---|---|---|
| `list` | 列出用户 + 系统 CEP 扩展（解析 `CSXS/manifest.xml`：id/名称/宿主/版本/是否合法） | — |
| `status` | 当前 CEP 调试开关（各 `CSXS.n` 的 `PlayerDebugMode`）+ 扩展目录是否存在 | — |
| `debug` | `apply=true` 把 HKCU 下 `CSXS.6–13` 的 `PlayerDebugMode` 写成 1（未签名扩展必须） | `apply` |
| `scaffold` | 生成最小可加载 CEP 面板骨架（`CSXS/manifest.xml` + `index.html` + `host.jsx`） | `id`、`name`、`hosts`、`menu`、`size`、`outDir` |
| `install` | 把本地目录或 `.zip` 装进用户扩展目录（校验 manifest，同名先备份可回滚） | `source`、`id`、`apply:false` 干跑 |
| `uninstall` | 把扩展移到 `state/cep-backups/<时间戳>/`（`apply=true` 才真移） | `id`、`apply` |
| `restore` | 把备份目录还原回用户扩展目录 | `backup` |

实现：`lib/cep.js`（纯 Node + `reg.exe` + 系统自带 `tar.exe` 解 zip）。命令行：`node cli.mjs cep <action> [选项]`；
HTTP：`POST /adobe/tool {name:'adobe_cep', args:{action:'list'}}`（带 `x-adobe: 1` 头）。

**本机实测（2026-12-28）**：
- `cep list` → 4 个扩展（用户 1 个 PymiereLink + 系统 3 个 Adobe CCX），全部 `valid:true`；
- `cep status` → 调试开关 8/8 已开（CSXS.6–13 = 1）；
- `scaffold` → 生成 `com.dsh.adobepanel`（宿主 AEFT/PHXS/PPRO）；`install --apply` → 装到
  `%APPDATA%\Adobe\CEP\extensions\com.dsh.adobepanel`（3 个文件：manifest 1705B / index.html 1614B / host.jsx 287B）；
- `uninstall --apply` → 原目录消失、备份落 `state/cep-backups/com.dsh.adobepanel-*`；`restore` → 文件原样回来；
- `verify-actions.mjs` 601/601、`selftest.mjs` 73/73。

**边界**：CEP 面板要出现在菜单里，需要**重开 Adobe 应用**（扩展在启动时扫描）；未签名扩展依赖 `PlayerDebugMode=1`（已开），
正式分发可打成 `.zxp` 用扩展管理器安装（未做签名打包）。`install` 只接受带 `CSXS/manifest.xml` 的目录或 zip，
id 只允许 `[A-Za-z0-9._-]`（拒绝路径穿越）。

这三块是「AI 剪辑师」在工具层的延伸：不只摆图层，还会用显卡、会跨程序搬素材、会按类型出招。

### GPU 硬件转码（`adobe_gpu`）

- `adobe_gpu({action:'status'})` 探测本机 GPU 与 NVENC 编码器支持（h264 / hevc / av1）。
- `adobe_gpu({action:'remux', input, output, encoder:'hevc', quality:21, delogo:{x,y,w,h}, scale:1.0})` 走 ffmpeg NVENC 硬编；硬件不可用时自动回落 libx264 / libx265（不报错，但会标明用了软编）。
- **去水印**：`delogo` 在源画面级抹除角标（必须满足 `x+w<宽`、`y+h<高`）。注意 ffmpeg 的 Padding / Offset / Tile 滤镜是环形位移，靠裁切去不掉被环绕进画面的角标 —— 去角标只能在源级 delogo。

### 跨程序联动（`adobe_interop`）

- `plan` 返回能力矩阵。动态链接（Dynamic Link）**没有可脚本化的 API**，所以 AE↔PR 的自动搬运一律走**渲染中间件**。
- `psd2ae`：把分层 PSD 以 `ImportAsType.COMP_CROPPED_LAYERS` 导入 AE 合成（最可靠的跨程序分层路径）。
- `ae2pr`：把 AE 渲染出的中间件导入 PR，用 `createNewSequenceFromClips` 建序列。
- `pr2ae`：把 PR 导出的素材回灌 AE。

### 类型片导演预设（`adobe_genre`）

- `list` 列可用类型：`ad`（广告创意）/ `red_promo`（红色宣传）/ `tragedy`（悲剧）。
- `preset({genre, comp, intensity})` 返回三段：
  - `plan` —— 可直接进 `adobe_ae_action.steps` 的动作链；
  - `manual` —— **必须人工补参数**的步骤（如 `beat.sync` 要 times、`text.style` 要图层名；这些进 plan 会让整链在组装期抛错，故单独隔离）；
  - `checks` —— 该类型质检要点。
- `intensity`（0~1）线性缩放色彩/强度类参数。

## 一之三、原生素材剪辑（`adobe_native`）

Adobe 这一层吃**两类素材**：①**一手原始素材**（动画原片帧 / 漫画原页 / 游戏 CG / 影视源）；②**经授权的他人剪辑成品**（`licensed` / `authorized_derivative`）。**未授权**的二次加工成品（带平台角标、汉化组嵌字、多格拼接、烧伤字幕的搬运视频）仍判 `suspect` / `rejected`。`adobe_native` 就是这条纪律的代码化：先体检素材「是不是原生」或「有没有授权」，再用它产出的节拍切点直接驱动 PR/AE 剪辑。

授权是**显式声明维度**（不从像素推断，只记录声明并留痕）：`verify` / `scan` 传 `license=<授权清单.json>` 或 `allowEdited=true` 即把文件判为 `licensed`，并在结果的 `license:{authorized,matched,note}` 里留下命中依据；检测到的扣分项照常列出（不掩盖），只是结论改为「已授权」。

四个动作：

| action | 作用 | 关键参数 |
|---|---|---|
| `probe` | 单文件技术规格（ffprobe：分辨率/帧率/时长/码率/编码/音频） | `target` |
| `scan` | 目录级原始性+授权体检 + 汇总（raw / licensed / suspect / rejected 计数） | `dir`（或 `target`）、`recursive`、`max`、`strict`、`license`/`allowEdited` |
| `verify` | 判定一个或多个文件 raw / licensed / suspect / rejected，返回可解释扣分项 | `paths`（或 `target`）、`strict`、`license`/`allowEdited`、`authNote` |
| `plan` | BPM → beat 网格切点，产出 `cutTimes`（可直喂 `pr.seq.autocut`）与逐镜 `clips`（喂 `pr.seq.place`） | `bpm`、`offset`、`duration`、`beatStep`、`sources` |

判级公式：`score = 100 - Σpenalty`（high=35 / medium=18 / low=6，clamp 0..100）。阈值：`raw ≥ 85`、`suspect ≥ 60`、`rejected < 60`；`strict` 档 `raw ≥ 92`、`rejected < 80`。**授权命中（manifest 路径或 sha256 匹配，或 `allowEdited`）→ verdict=`licensed`、`source_type=authorized_derivative`**；未授权时 `source_type` = raw→`raw`、suspect→`unverified`、rejected→`processed_unlicensed`。

授权清单 `license.json` 格式（两种都支持）：

```json
{ "note": "客户A 2026 授权片段", "files": [
  { "path": "D:\\素材\\客户A\\cut01.mp4", "note": "微信授权截图 2026-06" },
  { "sha256": "9f2c…（64位十六进制）", "note": "按哈希授权" }
] }
```

检测维度（`tools/raw-audit/raw_audit.py`，纯 python+numpy+Pillow+ffprobe，无外部服务）：

- `_check_bars` 黑边/白框（letterbox/pillarbox 记 low）
- `_check_corner` 四角 Sobel 边缘 p99>200 → `corner_watermark`（high）：平台角标/搬运水印的典型特征
- `_check_subtitle` 底部字幕带边缘密度 > 1.6×baseline 且更亮 → `burnin_subtitle`（medium）：烧伤字幕
- `_check_panels` 贯穿竖/横线列/行边缘峰 > 6×中位 → `vertical_gutter`/`horizontal_gutter`（low）：多格拼接
- `_video_checks` 3×3 网格时间 std：局部静止 + 整体在动 → `static_overlay`（high）；整体不动 → `still_sequence`（medium）；重复帧占比高 → `freeze_frames`（medium）

> 实测（`node verify-native.mjs`）：干净渐变图无授权判 raw；同一文件加 `--allow-edited` 或清单命中（path/sha256）→ licensed；加白角标图在**未授权**时被扣分、命中 `corner_watermark`、不判 raw；已授权时结论为 licensed 但扣分项仍如实列出。

用法：

```powershell
# 单文件规格
node cli.mjs native probe --target D:\素材\shot01.mp4
# 目录体检（递归、严格档）
node cli.mjs native scan --dir D:\素材\动画原帧 --recursive --strict
# 判定一批原生文件
node cli.mjs native verify --paths a.mp4,b.png
# 判定一批「含已授权成品」：给授权清单或全局声明
node cli.mjs native verify --paths cut01.mp4,cut02.mp4 --license D:\素材\license.json
node cli.mjs native verify --paths cut01.mp4 --allow-edited --auth-note "客户微信授权 2026-06"
# BPM→切点（120BPM、2拍一刀、60s、两路素材轮转）
node cli.mjs native plan --bpm 120 --beat-step 2 --duration 60 --sources a.mp4,b.mp4
```

`plan` 的 `cutTimes` 直接作 `pr.seq.autocut` 的切点数组；`clips` 逐条 `{source,start,duration}` 喂 `pr.seq.place`。这样「原生素材 / 已授权成品 → 体检 → 按 BPM 卡点剪辑」是一条闭环，既不引入未授权成品，也能合规复用客户授权素材。

## 二、版本兼容

本机实测安装（检测按安装目录名里的 `20xx` 自动识别版本，互不干扰）：

| 应用 | 版本 | 可执行文件 |
|---|---|---|
| After Effects | 2025 | `D:\Program Files\Adobe\Adobe After Effects 2025\Support Files\AfterFX.exe`（`aerender.exe` 同目录） |
| Photoshop | 2027 | `D:\Program Files\Adobe\Adobe Photoshop 2027\Photoshop.exe` |
| Premiere Pro | 2026 | `D:\Program Files\Adobe\Adobe Premiere Pro 2026\Adobe Premiere Pro.exe` |

- 默认搜索根：`D:\Program Files\Adobe`、`C:\Program Files\Adobe`、`C:\Program Files (x86)\Adobe`。
- 找不到时可在设置里手动指定（`state/config.json` 的 `apps.ae/ps/pr.exe`，或 `aerender` 单独指定）。
- 多版本共存：同一台机器装了多个年份，按 `searchRoots` 顺序取第一个命中的版本；要指定某版本就在 `apps.*.exe` 写死路径。

## 三、安装与启用

```powershell
# 在 DSH 桌面端 profile 里以 bundle 形式装（作者目录= 本目录）
dsh plugin --profile desktop install-bundle C:\Users\33848\.deepseekharness\dsh-adobe-plugin
```

或手动：`package.json` 的 `dsh.bundle.patch` 已声明挂载点，DSH 启动时自动挂载。
**注意**：工具的 `lib/*.js` 在进程启动时静态注册，改代码后需重启 DSH 桌面端才进工具表；不想重启就用 `cli.mjs`（与插件共用 `lib/core.js`，改动立刻可用）。

## 四、使用

### 1) AI 工具（宿主注册的 20 个）
- `adobe_status { deep? }` — 检测 AE/PS/PR（`deep=true` 附带 exe 大小/mtime）
- `adobe_ae_script { code, project?, save?, timeoutMs?, quit? }` — 跑 ExtendScript
- `adobe_ae_render { project, comp?, compIndex?, output?, startFrame?, endFrame?, frameStep?, omTemplate?, rsTemplate?, continueRender?, timeoutMs? }` — 后台渲染
- `adobe_ae_action { name?, params?, steps?, project?, save?, saveAs?, dryRun?, noUndo?, undoLabel?, timeoutMs?, quit? }` — **高层动作 / 多步链**
- `adobe_ae_inspect { comp?, depth?, maxLayers?, props?, keyframes?, project?, timeoutMs? }` — **结构只读检查**
- `adobe_ps_script { code, timeoutMs?, quit? }` — 跑 JSX（COM）
- `adobe_pr_script { code, timeoutMs?, python? }` — 跑 JSX（pymiere）
- `adobe_pr_action { action?, params?, steps?, python?, timeoutMs? }` — **PR 高层动作 / 多步链**（29 个：建/开/导入/设置序列、字幕轨、XML/单帧/预设导出、片段修剪/删除/变速/禁用、音频增益、保存工程、工程与片段只读检视、片段变换/参数/关键帧、效果清单与添加）
- `adobe_ps_action { action?, params?, steps?, dryRun?, timeoutMs? }` — **PS 高层动作 / 多步链**（20 个：建/开/缩放/裁剪/拼合文档、图层树/新建/文本/样式、选择主体、基础调色、PNG/JPG/WEBP/PSD 导出、批量导出、动作播放、智能对象换图）
- `adobe_replicate { action: 'analyze'|'rebuild'|'save'|'list', video?, profile?, profilePath?, clipsDir?, compName?, width?, height?, fps?, duration?, texts?, flashes?, grade?, vibrance?, templateId?, outDir? }` — **手法复刻**：analyze=把视频反推成手法档案；rebuild=按档案在 AE 里 1:1 搭出合成；save=把档案存成可复用模板；list=列已有模板
- `adobe_run { app: 'ae'|'ps'|'pr', code, timeoutMs?, quit? }` — 通用入口
- `adobe_gpu { action: 'status'|'remux', input?, output?, encoder?: 'h264'|'hevc'|'av1', quality?, delogo?: {x,y,w,h}, scale? }` — **GPU 硬件转码**：status=探测本机 GPU 与 NVENC 支持；remux=用显卡硬编转封装/压缩，可挂 `delogo` 去水印，硬编不可用时自动回落 libx264/libx265
- `adobe_interop { action: 'plan'|'psd2ae'|'ae2pr'|'pr2ae', psdPath?, mediaPath?, seqName?, project?, save? }` — **跨程序联动**：plan=返回能力矩阵；psd2ae=PSD 分层导入 AE 合成；ae2pr=把渲染中间件导入 PR 建序列；pr2ae=PR 导出素材回 AE（动态链接无脚本 API，故走渲染中间件）
- `adobe_genre { action: 'list'|'preset', genre?: 'ad'|'red_promo'|'tragedy', comp?, intensity? }` — **类型片导演预设（AI 剪辑师）**：list=列可用类型；preset=按类型（广告创意/红色宣传/悲剧）给出 AE 动作链 `plan` + 需人工补参数的 `manual` 桶 + 质检 `checks`
- `adobe_ae_qc { project?, video?, comp?, compIndex?, startFrame?, endFrame?, frameStep?, omTemplate?, timeoutMs?, roi?: {x,y,w,h}, samples?: (number | {t,label})[] }` — **成片闭环质检**：`project` 现渲→分析；`video` 直接质检已有成片（不启动 AE）。返回黑帧/冻帧/亮度/饱和度/字幕带 + `analysis.motion`（全画幅逐帧差分）与可选 `analysis.roi_motion`、`issues` 分级、`source.sha256`/`bytes` 交付证据、`artifacts`（联系表/等距帧/指定时间带标签帧）。详见下方「成片质检」
- `adobe_native { action: 'probe'|'scan'|'verify'|'plan', target?, paths?, dir?, strict?, recursive?, max?, bpm?, offset?, duration?, beatStep?, sources?, license?, allowEdited?, authNote? }` — **原生+已授权成品剪辑**：probe=ffprobe 规格；scan=目录原始性+授权体检+汇总；verify=判定 raw/licensed/suspect/rejected 并给可解释扣分；plan=BPM→beat 网格切点（`cutTimes` 直喂 `pr.seq.autocut`、`clips` 喂 `pr.seq.place`）。授权用 `license`（清单 json 路径）或 `allowEdited` 显式声明，命中→`licensed`/`authorized_derivative` 并在 `license:{authorized,matched,note}` 留痕
- `adobe_guide { action?: 'overview'|'boundaries'|'ensure'|'index', detail?: 'brief'|'full', app?: 'ae'|'ps'|'pr', actionsFor?: ['ae','ps','pr'], query?, limit?, waitMs?, autoStart? }` — **能力全景与硬边界**：overview=三软件分工 + 动作计数 + 推荐流水线 + 边界清单 + 不该用 Adobe 做的事 + 判断口诀（附本机安装版本）；boundaries=只看硬边界；ensure=确保 PR 在运行且桥可用；**index=只读检索索引（v1.16 新增）**：按 app/query/limit 检索 113 个动作的名称/参数键/必需参数 + 边界 + 流派，不启动 Adobe、不写盘。overview/boundaries/index 纯静态。详见下方「能力全景与边界」

示例（AI 直接调用）：
```
adobe_ps_script({ code: 'app.activeDocument.title' })
adobe_ae_inspect({ project: 'D:/work/a.aep', comp: 'Main', depth: 2 })
adobe_ae_action({
  project: 'D:/work/a.aep', save: true,
  steps: [
    { name: 'layer.rename', params: { comp: 'Main', layers: ['Red','Blue'], template: 'Bg_{i}' } },
    { name: 'marker.add',   params: { comp: 'Main', times: [0.5, 1.5], comment: 'beat' } },
    { name: 'prop.ease',    params: { comp: 'Main', all: true, props: ['Position','Scale'], influence: 35 } }
  ]
})
adobe_ae_render({ project: 'D:/work/a.aep', comp: 'Main', output: 'D:/out/main.mp4' })
```

### 2) 命令行
```powershell
node cli.mjs status --deep
node cli.mjs ae-script D:\work\hello.jsx --quit
node cli.mjs ps-script D:\work\hello.jsx
node cli.mjs ae-render D:\work\a.aep --comp Main --output D:\out\main.mp4
node cli.mjs run pr D:\work\hello.jsx

node cli.mjs actions                                  # 列 64 个动作与参数
node cli.mjs action comp.create --params '{"name":"T","width":1920,"height":1080}'
node cli.mjs action --steps @chain.json --project D:\work\a.aep --save
node cli.mjs inspect --project D:\work\a.aep --comp Main --depth 3
node cli.mjs action prop.ease --params @p.json --dry-run   # 只校验，不启动 AE
node cli.mjs native plan --bpm 120 --beat-step 2 --duration 60 --sources a.mp4,b.mp4
node cli.mjs native scan --dir D:\素材\动画原帧 --recursive --strict

# 成片质检：已有成片直接验（不启动 AE），ROI 为归一化 x,y,w,h，samples 可带标签
node cli.mjs qc D:\out\main.mp4 --roi 0.58,0.10,0.12,0.10 `
  --samples "1.60:open,1.63:half,1.70:closed,1.80:half,1.86:open" --out report.json
# 现渲再质检
node cli.mjs qc --project D:\work\a.aep --comp Main --roi 0.25,0.15,0.5,0.4 --out report.json
```

### 成片质检（`adobe_ae_qc` / `node cli.mjs qc`）

- **两种输入**：`project`（.aep，经 aerender 渲染后分析）或 `video`（已有视频直接分析，机器没装 AE 也能用）。两者同时给时以 `video` 为准，不启动 AE。
- **报告结构**：`source { video, sha256, bytes, rendered }`、`render { avi, bytes, elapsedS, args }`、`analysis { frames, fps, duration, width, height, black_segments, frozen_segments, luma, saturation, motion, roi_motion, bottom_band, issues, degraded, degraded_reasons }`、`artifacts { contactSheet, frames, samples, workDir }`、`summary { verdict, high, medium, low, line }`。`source.sha256` 按分块流式计算，可直接对交付文件 `sha256sum` 复核。
- **静态背景 + 局部动作 ≠ 冻帧**：`blackdetect` / `freezedetect` 只给初筛；`issues` 里每条 `frozen_frame` 会用 `tblend=difference` 的逐帧亮度差分复核该时间段。传了 `roi`（归一化 `{x,y,w,h}`，左上角起点）时用 ROI 时间段内的差分最大值复核（更容易看见脸上/手部的小动作），否则用全画幅；最大值超过 `0.8` 判为 local motion，`frozen_frame` 降为 `low` 并在 `note` 注明「freezedetect 误报」。真死帧 `duration > 1s` 记 `high`、≤1s 记 `medium`。`freezedetect` 对一直冻到片尾的段只报 `freeze_start`，报告会用探针时长补齐 `freeze_end` / `duration`。
- **阈值口径**：`0.8` 是 8bit `YAVG` 差分经验阈值。画面大面积不动、只有很小区域在眨眼/动嘴时，全画幅的 `motion.max` 可能远小于 0.8（实测素材全画幅 max 0.25、ROI max 2.49）——这时要看 `roi_motion.max` / `roi_motion.active_ratio` 或传紧贴动作区域的 `roi`，不要只凭全画幅 `active_ratio` 下结论。`active_threshold` 字段随报告返回。
- **指定时间带标签抽帧**：`samples` 最多 12 项，元素可为秒数（标签默认为 `<t>s`）或 `{t, label}`。优先用 drawtext 把标签烧进左上角（`labeled:true`）；字体全部不可用或 drawtext 失败时回退为无标注抽帧，并如实记 `labeled:false` 与 `label_error`。抽帧本身已缓存到本次 `artifacts.workDir`，不会因为要看中间帧而重渲染。
- **退化不判绿**：饱和、字幕带、联系表、运动画像（及已请求的 ROI 动作）任一项缺失都会进 `degraded_reasons`，此时 `summary.verdict` 不会给出「通过」。
- **回归自检**：`node verify-qc.mjs` 会用 ffmpeg 生成两段小夹具（全静止灰屏 vs 静态背景 + 移动小块）并核对真冻帧高严重度、ROI 局部动作检出、带标签抽帧与 `source.sha256` 一致性。需要本机 ffmpeg。

### 3) 自检
```powershell
node selftest.mjs                                  # 文件完整性 + 工具形状 + 应用检测
node selftest.mjs --deep                           # 额外 stat 各 exe
node selftest.mjs --run ps                         # 真跑一次（会启动 Photoshop）
node verify-actions.mjs                            # AE 动作库静态自检（380 项，不需要 AE 在跑）
node verify-index.mjs                              # v1.16.0 adobe_guide action=index 只读索引离线自测（26 项；含生产数据哈希未变断言）
node verify-pr-actions.mjs                         # PR 动作库静态自检（268 项）
node verify-replicate.mjs                          # 复刻引擎静态自检（26 项）
node verify-native.mjs                             # 原生素材审计静态自检（28 项，合成图夹具）
node verify-qc.mjs                                 # 成片质检回归自检（真冻帧/ROI 局部动作/带标签抽帧/sha256，需要 ffmpeg）
```

## 五、ExtendScript 注意事项

- **ES3 语法**：没有原生 `JSON`、`Array.map/filter/reduce` 有限、无 `let/const`、无箭头函数。脚本里自己拼 JSON 字符串（插件内部封装已处理结果信封，用户脚本只需 `return` 一个可序列化值或字符串）。
- **路径用正斜杠**：Windows 路径在 ExtendScript 里要写 `D:/x/y`（反斜杠是转义符）。插件对传入的文件路径已做 `\`→`/` 规范化。
- **AE 的 `-r` 是同步的**：`AfterFX -noui -r script.jsx` 会跑到脚本 `app.quit()` 或被 `-exit` 结束；`quit:true` 时插件让脚本末尾自动 `app.quit()`。
- **PS 的 `DoJavaScript`** 返回脚本最后一个表达式的字符串值；插件把结果包成 `{"ok":true,"result":...}`。
- **PR 需要 CEP 桥**：见下节。
- **AE 2025 文本 animator 白名单**：`ADBE Text Position` / `ADBE Text Scale` / `ADBE Text Alignment Option` 在 2025 上会抛异常；可用的是 `Text Opacity` / `Text Tracking Amount` / `Text Rotation` / `Text Fill Color` / `Text Character Offset`。逐字/故障感动画优先用 Character Offset + Rotation。
- **打关键帧用 `setValueAtTime`**：AE 脚本里 `prop.addKey(t)` 是空操作（不报错但不落帧），必须 `prop.setValueAtTime(t, v)`。
- **合成图层顺序**：`comp.layer(1)` 是**最上层**。要背景在最底，就先把 BG 实体加进去，最后再加字/条/转场层。

## 六、Premiere Pro（pymiere）一次性配置

PR 没有像 AE/PS 那样轻量的命令行入口，走 **pymiere**（CEP 扩展桥）：

```bash
pip install pymiere
python -c "import pymiere; pymiere.install()"
```

然后**启动 Premiere Pro**（首次会提示允许 CEP 扩展）。之后 `adobe_pr_script` / `node cli.mjs pr-script` 即可用。
未安装 pymiere 时插件会优雅降级（返回 `ok:false` + 安装提示，不会卡死）。`scripts/pr-runner.py` 会尝试多种 pymiere API 入口（`execute_script` / `evalScript` / bridge），兼容不同 pymiere 版本。

## 七、安全与开关

- 插件不暴露任何 HTTP 路由（无前端 / 无 Web 面板），只能在 DSH 宿主内经 AI 工具或 `cli.mjs` 调用，不存在跨站请求面。
- 脚本通过临时文件传入（`state/tmp/`），避免命令行长度与转义问题；执行完保留日志在 `logs/`。
- 超时：AE/PS/PR 默认 180s，渲染默认 3600s（可在 `state/config.json` 改）。
- 超时会 SIGKILL 子进程并返回 `{ok:false, error:"超时"}`。

## 八、目录结构

```
dsh-adobe-plugin/
├─ package.json            # dsh.bundle.patch 挂载清单（无 dsh.client）
├─ cordis.patch.yml        # 挂载点
├─ index.js                # 宿主半：仅注册工具（无 HTTP 路由）
├─ lib/core.js             # 全部宿主逻辑（检测/执行/动作/检查/渲染/工具定义）
├─ lib/actions.js          # 动作注册表 + 参数校验 + 脚本体组装 + ExtendScript 助手
├─ lib/actions/*.jsx       # 64 个 AE 动作模板（可直接编辑，按 mtime 热读）
├─ lib/pr-actions.js       # PR 动作注册表 + 校验 + 脚本体组装
├─ lib/pr-actions/*.jsx    # 29 个 PR 动作模板（pymiere 内执行）
├─ lib/ps-actions.js       # PS 动作注册表 + 校验 + 脚本体组装
├─ lib/ps-actions/*.jsx    # 20 个 PS 动作模板（COM DoJavaScript 内执行）
├─ lib/replicate.js        # 复刻引擎（analyze/rebuild/save/list）
├─ lib/gpu.js              # GPU 硬编转码 + delogo 去水印 + 软编回落
├─ lib/interop.js          # 跨程序联动（PS↔AE↔PR 中间件方案）
├─ lib/genre-presets.js    # 类型片导演预设（ad / red_promo / tragedy）
├─ lib/native.js           # 原生素材审计工具封装（probe/scan/verify/plan）
├─ tools/raw-audit/raw_audit.py  # 原生性检测器（ffprobe+numpy+Pillow：角标/字幕/多格/静止/冻帧）
├─ scripts/replicate-analyze.py  # 复刻分析器（ffmpeg+numpy：卡点/节拍/色弧/闪光/镜头表）
├─ lib/inspect.jsx         # 结构只读检查脚本
├─ scripts/ps-runner.ps1   # PS COM 执行器
├─ scripts/pr-runner.py    # PR pymiere 执行器
├─ cli.mjs                 # 命令行入口
├─ selftest.mjs            # 自检（环境/工具形状）
├─ verify-actions.mjs      # AE 动作库静态自检（274 项）
├─ verify-pr-actions.mjs   # PR 动作库静态自检（268 项）
├─ verify-ps-actions.mjs   # PS 动作库静态自检（169 项）
├─ verify-replicate.mjs    # 复刻引擎静态自检（26 项）
├─ verify-native.mjs       # 原生素材审计静态自检（28 项）
└─ examples/               # 可跑示例（造工程 / 多步链 / 另存 / 读回）
```

## 九、已知边界

- **AE 每次 `-noui -r` 都是独立进程 + 空工程**：分步调用之间状态不保留。所以真实工作流必须写成 `steps`（一次启动跑完整链）+ `project`（打开磁盘上的 .aep）+ `save`（落盘）。这是本插件的核心用法，不是可选项。已实测：打开 aep → 3 步动作 → 保存 → 重新 inspect 读回，改名/标记/文本全部落盘可见。
- **`app.newProject()` 在 `-noui` 命令行模式下会让 AE 崩溃（0xC0000005）**：新建工程请另存 `app.project.save(new File(path))`（AE 启动时本就是空工程），不要在脚本里调 `newProject`。
- **`-noui` 下 `app.project.activeItem` 通常为空**：所以每个动作都要求显式 `comp`，别指望"当前合成"。
- **有步骤失败时不保存**：`steps` 链里任一步失败（`failedSteps>0`）时，即使传了 `save`/`saveAs` 也**不落盘**，返回 `ok:false` + `project.saveSkipped:"有步骤失败，已跳过保存（避免半成品落盘）"`。改了一半就保存等于把工程改坏，这条是硬的。
- **链是按名字定位图层的，重复跑同名改名会失败**：第二次跑同一条「Red→Bg_1」的链会报「有 2 个图层没找到（可用 strict:false 忽略）」。这是有意的严格保护，见 `examples/README.md`。
- **undo 回滚是尽力而为**：`-noui` 模式下 AE 未必维护撤销栈，`undone` 只如实回报"试过且没报错"，不承诺一定回滚成功。要硬回滚请先 `saveAs` 另存或备份 .aep。
- PS 自动化要求 Photoshop 允许「脚本事件」且没有模态对话框卡住；`DisplayDialogs=3` 已设（不弹窗）。
- AE `-r` 需要 AE 未被另一个交互实例独占（同时开 GUI 跑 `-r` 可能排队）。首次冷启动约 50 秒，热启动约 13–17 秒。
- PR 依赖 CEP 桥，pymiere 与 PR 版本需匹配；PR 升级后若桥失效，重跑 `pymiere.install()`。
- 本插件的检测以「本机安装目录」为准；无 Adobe 的机器上 `adobe_status` 会返回各 app `found:false`，属正常。
- AE 的 C++ 效果插件（AE SDK）不在本插件范围内：本机没有 AE SDK 头文件，且那属于编译期 SDK 工程，不是脚本层能覆盖的能力。
- **`audio.keys` 需 GUI**：Convert Audio to Keyframes 是菜单命令，无界面 `-noui` 模式下 `app.findMenuCommandId` 返回 0、无法执行；请在 AE 图形界面里跑，或改用表达式/手动打关键帧。

## 十、剪辑质量量尺（clip-quality）

一把**可测量、可对比、可回归**的剪辑质检尺。回答「这条片子剪得好不好、跟大佬差在哪」，不靠肉眼印象。

```bash
# 一体入口（测量 + 打分）
node cli.mjs clip-quality <video.mp4> \
  [--audio-json audio_analysis.json] [--wav song.wav] \
  [--max 秒] [--ref ref_reference.json] [--out result.json] [--python py.exe]

# 也可直接跑（不走插件）
python tools/clip-quality/clip_quality.py <video.mp4> [max_sec] [audio_json] [wav] [out_json]
python tools/clip-quality/score.py <report.json> [ref_reference.json]
```

### 量什么（四层 + 依据）

| 维度 | 原始量 | 依据 / 限制 |
|---|---|---|
| 卡点 | 切点对齐拍网格的命中率(50/100ms) + 中位偏差 + **chance 基线** | 必须按**半拍网格**比（整拍会把上限压到 ~50%）；必须同时报随机命中率，否则密集切点下的命中率没意义 |
| 密度 | cpm（cut per minute）@ 0.10 / 0.20 / 0.30 / 0.40 多个帧差阈值 | 唯一**可与参考片直接比**的轴（两边同一套阈值计数）；单阈值会严重误判 |
| 运镜 | Farneback 中位光流的 `pan_jitter`（二阶/一阶差分比） | 只能**相对另一条片**比较：无 homography 分不开相机运动与主体运动 |
| 调色 | 平均亮度/对比/饱和、暗部比例、暖冷偏置 | 必须**先扣黑边**（2.39 画幅在 1080p 里有 25% 黑边，不扣会把 crushed_black 虚报 5 倍） |
| 情绪弧 | 切点密度随时间分布、峰值位置 `peak_at_frac`、音画相关 | `peak_at_frac` 只对「先抑后爆」题材成立 |

### 四个必须知道的坑（已写进代码注释）

1. **偏移**：`audio_analysis.json.beat_times` 常在整首歌时间轴，成片只是片段 → 用 RMS 包络互相关实测偏移（本机 v2 实测 163.98s = `EX_START 164.0`）。
2. **黑边**：先探测并裁掉上下黑边再算亮度/暗部，否则暗部比例被黑边灌水。
3. **光流混流**：`motion` 混了相机运动与主体运动，`jitter` 只做相对比较。
4. **宏观去相关**：细尺度切点跟拍网格，但宏观画面能流与音频能量是解耦的（本机实测 `corr_motion_audio≈0.08`），这是真实发现，不是 bug。

### rubric_v1 权重

`beat_lock 0.25 · density_vs_ref 0.20 · camera 0.15 · grading 0.20 · emotion 0.20` → `overall`。仅 `density_vs_ref` 与参考片是同口径可比，其余为绝对档位（透明边界）。

### 本机实测基线（v2 成片 76s）

- **卡点 100**：半拍网格 `th0.20` 命中 80% vs 随机 36%（2.2×），中位偏差 **12.0ms ≈ 0.4 帧** → 强锁。
- **密度 78**：cpm 逐阈值与参考片平均相对误差 22%（接近）。
- **运镜 80**：`pan_jitter 3.08`（适度）。
- **调色 81**：扣黑边后暗部 17.3%、饱和 0.236、对比 39 → 电影感。
- **情绪 51**：峰值落在 **45%** 处，理想 ≈70% → 高潮偏早（真实改进点：把最密/最烈的段往后挪到 65~75%）。

总分 **79/100**。参考片档案见 `tools/clip-quality/ref_reference.json`。

## 十一、踩过的坑（AE / PR / ffmpeg 实机）

- **音轨映射**：`aerender` 的「无损」OM 模板出的是未压缩 AVI，本身已内嵌正确音频；remux 用 `-map 0:v:0 -map 0:a:0`。写成 `-map 1:a:0` 会把另一条音轨接进来，成片音画错位（评分直接掉一档）。
- **`newProject()` 在 `-noui` 下会崩**：新建工程用 `app.project.save(new File(path))`（见第九节）。
- **文本 animator 白名单 / `setValueAtTime` / 图层顺序**：见第五节。
- **去水印只能在源级做**：用 `delogo` 或换干净素材；裁切 + 环形位移滤镜无法真正去掉角落 UP 主水印。
- **验收判据**：`ffprobe` 读规格（时长 / 分辨率 / 帧率 / 音轨）+ 抽帧拼 contact sheet 人眼核，缺一不算通过；命令行退出码、页面 200 都不能当成片合格的证据。


## 一之四、素材价值认定与用法决策（`adobe_source`，2026-12-28 新增，工具 16→17）

老爹的要求（2026-12-28）：**「对素材本身的价值认定也要，不是随便拿视频图片等等来剪辑」**——《你的名字》这类动漫剪辑，素材要**干净原片**、要选**哪个片段**（不是乱来）、BGM 用哪首/哪一段适配度最高（如片尾「你的名字是……」落《take me hand》高潮之后）。

新增 `adobe_source`（`lib/source.js` + `tools/source-value/source_value.py`）把这件事做成可验证的四层：

| action | 作用 | 关键参数 |
|---|---|---|
| `guide` | 素材够格标准：gold（干净原片）/usable/weak/reject 四档判据 + 选段规则 + 「台词+BGM」方法示例 | — |
| `probe` | 单文件技术规格（ffprobe：分辨率/帧率/码率/编码/音轨）+ 初判 flags | `file` |
| `value` | 素材池扫描 + 价值分（100 起扣：分辨率<1280 −25、720p −10、1080p 码率<3Mbps（疑似二压）−20 等），输出 verdict 与逐条理由 | `dir` 或 `file`、`max` |
| `measure` | BGM：1s 平滑 RMS 包络 → `energyPeakSec`（能量峰）、`afterPeak`（**高潮之后段**）、`sections`；台词：字幕 srt 时间码或音频 VAD → `firstLineSec/lastLineSec/segments` | `bgm`、`line` |
| `align` | 台词落点与 BGM 段对齐 → 给出 `bgmStartSec`（BGM 从第几秒起播，使台词首现落在能量峰之后的高潮段内）与理由 | `bgm`、`line`、`breathSec` |

**本机实测**（合成夹具，非猜）：
- BGM 夹具（4s 低能量 + 6s 高能量）→ `energyPeakSec=4.5`、`afterPeak 4.50–9.82s`、sections `3.94–9.6s high`；
- 台词 srt（含「你的名字是」12.0–13.0s）→ `firstLineSec=3`（首条）、query 可筛到该条；
- `align` → `bgmStartSec=2`、`lineAtInBgmSec=5.0`（台词首现落在 4.50s 起的高潮段内）；
- 音频 VAD 夹具 → 两段语音 `0–1.2s / 2.66–3.66s` 正确切出；
- `verify-actions.mjs` 601/601、`selftest.mjs` 73/73。

**边界（实话）**：
- BGM 的「能量峰 / 高潮之后」用 **RMS 能量包络** 近似（1s 平滑、afterPeak = 峰后持续 ≥30% 峰值的区间），不是乐理级段落分析（不做和弦/结构标注）；`bpmEst` 只是粗估参考。
- 台词时间码来自字幕 srt 时最准；只有音频时用 VAD（阈值 = max(噪声底×4, 峰值×6%)），静音/纯音乐的「段」不等于「台词」。
- 语义适配（「这首歌配这句台词」）仍是人/模型判断，工具只给可量化的时间与能量事实。
- 价值分主要是**技术规格扣分**（分辨率/码率），水印/角标/字幕烧伤的像素级检测交给 `adobe_native verify`（已有），两者互补。

## 一之五、导演层：像一个人在剪（`adobe_director`，2026-12-29 新增，工具 17→18）

素材价值认定（`adobe_source`）回答「这个镜头配不配用」；导演层回答「整支片怎么想、怎么取、怎么排、哪里不像人」。四个动作都是纯函数（只在需要测 BGM 时调 ffmpeg/Python），不启动 Adobe：

| action | 作用 | 关键参数 |
|---|---|---|
| `brief` | 从一句想法展开剪辑构思：四段情绪弧（起/承/转/合，各带「要靠什么镜头」的话）+ 时长预算（20/30/30/20%）+ 必须找到的镜头清单 + 音频方案 + 禁忌 | `idea`、`targetDuration` |
| `pick` | 对候选素材取舍：按角色（establish/build/climax/afterglow）选分最高的、未用过的，输出入选/淘汰与逐条理由；带水印/字幕烧伤直接扣 35 分；检查情绪弧缺口与重复 | `candidates`、`needs` |
| `assemble` | 把选定镜头排成 EDL：每镜 in/out/时长/作用/转场/为什么这样切；有 BGM 时算 lead-in 让台词落在高潮段内、把高潮镜切点压到能量峰后 0.15s；按目标时长或 BGM 时长铺满/压缩，素材不够如实报缺口 | `picks`、`bgm`、`line`、`targetDurationSec`、`breathSec` |
| `critique` | 像审片挑毛病：等长切片（标准差/均值 <0.12）、尾镜不比前面长、同一素材重复、情绪弧缺段、高潮早于能量峰、切点盖台词 | `shots` 或直接传 `assemble` 的计划 JSON |

**本机实测（合成夹具）**：`brief` 目标 40s → 时长预算 8/12/12/8；`pick` 5 个候选 → 4 段各入选 1 个、带水印的被淘汰；`assemble` 5 镜 + 10s 夹具 BGM + 台词 srt → 台词首现 3s 早于高潮段，整体后置 2s 后落在 5s，画面内容压缩 20% 收进 10s，尾镜 2.32s 溶接；`critique` 抓到「台词落在第 3 镜内部」并给修法。`verify-actions.mjs` 601/601。

**边界（实话）**：`brief` 的「情绪弧分配」和「禁忌」是通用的剪辑经验（节点式规则），不是对某一部片的专属判断；`pick` 的 `quality` 分要由人/上游给（`source value` 可给分辨率/码率技术分），工具只做排序与缺口检查；`critique` 抓的是结构性机械感（等长/重复/缺段/错位），抓不到「审美不好」。

## 一之六、能力全景与边界（`adobe_guide`，2026-12-28 新增，工具 19→20；2026-12-31 v1.16 增 `action=index`）

动作库只回答「能做什么动作」，不回答另外三件同样重要的事：①这台机器上装了什么、能不能用；②哪些动作有实测过的硬边界（比如 Puppet Pin 不能脚本建、`audio.keys` 需要 GUI）；③一件事该怎么拆到多个软件。agent 查不到这些，就会在 AE 里硬造本该由 PS 做的分层、在 AE 里硬拼本该由 PR 做的长片时间线。

| action | 作用 | 关键参数 |
|---|---|---|
| `overview` | 三软件分工（PS 素材生产 / AE 动画合成 / PR 剪辑交付）+ 动作计数 + 4 条推荐流水线 + 20 条硬边界 + 5 条「不该用 Adobe 做的事」+ 4 条判断口诀；附本机各应用版本与 exe | `detail`（brief/full）、`app`、`actionsFor` |
| `boundaries` | 只看硬边界（每条带 `apps` 与 `verified`） | `detail` |
| `ensure` | 确保 PR 在运行且 pymiere 桥可用（必要时拉起） | `waitMs`、`autoStart` |
| `index`（v1.16 新增） | **只读检索索引**：AE/PR/PS 113 个动作（名称/说明/参数键/必需参数）+ 硬边界 + 类型片流派 + 工具名；不启动任何 Adobe 应用、不写盘 | `app`（ae/ps/pr）、`query`（关键词）、`limit`（默认 50，上限 200）、`detail`（brief/full 边界文本） |

**本机实测（2026-12-28）**：`overview` → apps 三个全 found（AE 2025 / PS 2027 / PR 2026）、counts `ae:64 / pr:29 / ps:20`、pipelines 4 条（木偶·逐帧·宣传片·漫画动态化）、boundaries 29 条（27 条 `verified:true`）、outOfScope 5 条（AI/AU/ID/AME/其他）；`detail:"full"` 给每条边界的完整上下文（例：`ae-headless-empty-project` = 每次 `-noui -r` 都是独立进程 + 空工程，分步调用状态不保留，必须写成 `steps` + `project` + `save`）。

**v1.16.0 新增 `action=index`（2026-12-31）**：把「113 个动作 + 29 条硬边界 + 3 个类型片流派 + 20 个工具名」做成可检索的只读索引。返回 `{ok, action:"index", app, query, detail, counts:{actions, matchedActions, boundaries, genres}, total, shown, truncated, items:[{app,name,summary,params:[参数键],required}], boundaries:[{id,apps,verified,text}], genres, tools}`；`query` 大小写不敏感，匹配动作名/说明/参数名与边界文本；`brief` 下边界文本截到 180 字，`detail:"full"` 给全文；非法 `app` 返回 `ok:false`。离线自测 `node verify-index.mjs` → PASS 26 / FAIL 0（不启动 Adobe，前后对 `state/` 与 `logs/` 做 sha256 快照断言未变）。

**边界（实话）**：这是静态知识 + 实测结论的快照，不含实时工程状态；动作是否真能跑仍要靠只读检视（`adobe_ae_inspect` / `pr.seq.info` / `ps.doc.info`）；标 `verified:false` 的条目是文档或推测，不当实测用。
