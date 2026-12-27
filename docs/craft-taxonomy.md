# 剪辑手法体系 · 多维度解析与 AE op 映射（craft-taxonomy）

> 目的：把「怎么剪」拆成可枚举、可量化、可映射到具体 AE 操作（op）的体系，用来反向升级 `dsh-adobe-plugin`。
> 反例声明：**不是**「画面 / 音乐 / 卡点 / 文字」四轴。那四轴只是表层，真正拉开差距的是每一轴下面的**粒度、语法与时序**。本文件按 12 个正交维度展开，每一维列出：子手法 → AE 实现要点 → 现插件是否覆盖（✅ 已有 / 🟡 部分 / ❌ 缺） → 拟用/新增 op。

## 0. 为什么四轴不够（用本机实测说明）

对参考片（B站 BV1KYHVz9EY7，72.31s）与本机成片做量化对比：

| 指标 | 参考大片 | 我的成片 | 倍数 |
|---|---|---|---|
| cpm@0.10（每秒切点） | 328.6 | 157.2 | 2.09× |
| cpm@0.20 | 181.7 | 69.1 | 2.63× |
| 最长单镜@0.20 | 2.83s | 9.53s | — |
| 间隔 < 0.075s 的切点数 | 56（占 26%） | 10 | 5.6× |
| mix <1s 占比 | 96% | 71% | — |

结论：差距**不在「有没有卡点/有没有字幕」**，而在：
1. **密度**——他几乎每秒 3 个切点，镜头不停留；
2. **频闪层**——26% 的切点间隔 <75ms，这是「抽帧闪切/闪白」语法，不是普通剪辑；
3. **文字的下沉**——他的「」对白小字幕几乎每镜都有（叙事驱动），不是偶尔来个大标题。

所以体系必须细到「频闪层怎么造」「字幕轨怎么批量生成」，四轴说法对这种颗粒度毫无指导意义。

---

## A. 文字 / 动态排版（typo-kinetics）——最大的缺口

参考片「文字玩出花」的真实构成，按粒度从细到粗：

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| 逐字入场（typewriter/fade/scale/slide） | Text Animator + Range Selector Percent Start 0→100 | ✅ | `text.animator` |
| **逐字高亮（卡拉OK）** | 双 Range Selector：底色扫过 + 高亮色扫过，按音频/时间推进 | ❌ | **`text.karaoke`（新增）** |
| **单层文字样式工艺**：填充/描边/投影/外发光/字距/行距/对齐/大写 | TextDocument.applyStroke/strokeColor/strokeWidth/tracking/leading/justify + Layer Styles dropShadow/outerGlow | 🟡（`text.batch` 只改内容） | **`text.style`（新增）** |
| **底部「」对白字幕轨**（参考片每镜都有） | 按 [{text,t,dur}] 批量建小字居中字幕层 + 可选半透明底条 | ❌ | **`text.caption`（新增）** |
| 文字沿路径运动 | Text on Path（mask path 作为文字路径） | ❌ | `text.path` |
| 逐字抖动/波浪/爆炸/glitch | Text Selector + wiggle/random 表达式 或 Scramble | ❌ | `text.motion`（wave/glitch/scatter） |
| 自动换行 / fit-to-box | boxText + boxTextSize + 自动缩放表达式 | ❌ | `text.box` |
| 数字滚动计数器 | 表达式 `Math.round(effect('滑块').value)` + 逐位 | ❌ | `text.counter` |
| 样式预设库（描边+发光+投影+渐变） | 组合上表样式参数 | ❌ | 收进 `text.style` 的 preset |
| 3D 文字 / 立体挤出 | 3D text + 挤出/倒角（AE 需高级 3D 或 element） | ❌ | 低优先 |
| 音频驱动文字缩放 | audio.keys → 文字 Scale | 🟡（audio.keys 可转关键帧，但无直接接线） | `text.audio` |

## B. 转场语法（transition grammar）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| **闪白 / 闪黑（dip-to-white/black）** | 全屏 solid + 单点 opacity 尖峰（0→峰→0，~4-6 帧） | ❌ | **`transition.flash`（新增）** |
| 频闪/抽帧闪切（strobe cut） | 每 N 帧 opacity 0/100 或 time-remap 跳帧 | ❌ | **`layer.strobe`（新增）** |
| whip pan / zoom blur 甩镜 | Transform + 方向/缩放模糊（Directional / Zoom Blur） | ❌ | `transition.whip` |
| glitch 转场 | 位移切片 + 色差 + 随机帧 | ❌ | `transition.glitch` |
| 遮挡擦除（wipe via shape） | 遮罩/形状层滑过 | 🟡（mask.create 可造，无转场语义） | `transition.wipe` |

## C. 速度 / 时间空间（time sculpting）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| 整段匀速变速/冻结 | Time Remap speed/freeze | ✅ | `time.remap` |
| **多点速度坡道（快-慢-快）** | Time Remap 多关键帧 + 缓动 | 🟡（custom 模式可，缺坡道语义/缓动） | `time.ramp` |
| 光流 / 帧混合变速 | Time Remap + frameBlending / 光流 | ❌ | `time.remap` 扩展 |
| 按音频卡点变速 | audio.keys → time remap | ❌ | `time.beatsync` |
| **抽帧（drop every N frames）** | time remap 量化到秒表 或 Posterize Time 效果 | ❌ | `layer.strobe` 的 decimate 模式 |

## D. 抽帧 / 频闪（strobe & flicker）——参考片 26% 切点来源

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| **opacity 频闪**（每 N 帧亮/暗） | opacity hold 关键帧交替 | ❌ | **`layer.strobe`（新增）** |
| **闪白/闪黑叠层** | solid opacity 尖峰 | ❌ | **`transition.flash`（新增）** |
| 抽帧（Posterize Time） | 加 Posterize Time 效果，frameRate=N | ❌ | `layer.strobe` decimate |
| 单帧闪回插切（flashback insert） | 短层 + 频闪 | 🟡（可手搭，无语义） | `transition.flash` + `layer.strobe` |

## E. 运镜（camera & transform motion）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| 3D 相机架 | Camera + null 控制 | ✅ | `camera.rig` |
| **punch-in（急速推近）** | Scale 100→110 快进 + 缓出 | ❌ | **`transform.motion`（新增）** |
| **shake（抖动）** | Position wiggle + 随机 | 🟡（expression.library wiggle 可代） | `transform.motion` |
| whip-pan / 甩 | Position 大幅位移 + 运动模糊 | ❌ | `transform.motion` |
| dutch angle（荷兰角） | Rotation ±偏移 | ❌ | `transform.motion` |
| **视差 2.5D（parallax）** | 分层 + 不同 z/位移速度 | ❌ | `parallax.rig` |
| handheld（手持微抖） | 低频 wiggle 表达式 | 🟡 | `transform.motion` |

## F. 遮罩 / 合成（mask & compositing）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| 矩形/椭圆/路径蒙版 | Mask | ✅ | `mask.create` |
| **遮罩揭示（wipe/iris/gradient）** | mask path 关键帧 或 形状层扫过 | ❌ | `mask.reveal` |
| **Luma Matte（亮度遮罩）** | Track Matte = Luma，上层做亮度图 | ❌ | `matte.luma` |
| Alpha Matte | Track Matte = Alpha | ❌ | `matte.alpha` |
| 暗角 vignette | 椭圆蒙版羽化 / 径向渐变 | ❌ | `mask.reveal` vignette |
| garbage matte（垃圾遮罩） | 手绘蒙版剔除 | 🟡 | `mask.create` |

## G. 色彩 / 影调（color grading）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| **调色预设（teal-orange / 冷 / 暖 / 黑白 / 高对比）** | Lumetri Color 或 Curves/Hue-Sat | ❌ | **`color.grade`（新增）** |
| 调色弧（白→紫→红，参考片有此弧） | 关键帧调色参数随时间 | 🟡（可手搭） | `color.grade` + keyframes |
| 色差 / 抽色 / 色调分离 | Channel Blur / Black&White tint / Posterize | ❌ | `color.grade` preset |
| 胶片颗粒 / 暗角 | Noise + 径向渐变 | ❌ | `color.grade` preset |

## H. 光效 / 氛围（light & atmosphere）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| glow（辉光） | Glow 效果 | ❌ | `fx.glow` |
| light leak（漏光） | 素材叠层 + screen 混合 | ❌ | `fx.lightleak` |
| lens flare（镜头光斑） | Lens Flare 效果 | ❌ | `fx.flare` |
| god rays（体积光） | 径向模糊 + 亮度键控 | ❌ | `fx.godrays` |
| 方向 / 径向 / zoom 模糊 | Directional/Radial/Zoom Blur | 🟡（Radial Blur 在某些版本属性不可用于脚本） | `fx.blur` |

## I. 音频驱动增强（audio-reactive）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| 音频振幅转关键帧 | Convert Audio to Keyframes | ✅ | `audio.keys` |
| **按 BPM 自动排标记 + 卡点表** | BPM → 等间隔 marker | ❌ | **`beat.sync`（新增，纯计算 + marker）** |
| 音频频谱可视化 | Audio Spectrum 效果 | ❌ | `fx.spectrum` |
| 音频驱动缩放/位移 | audio keys → transform | 🟡 | `transform.motion` + audio.keys |

## J. 结构 / 节奏（structural rhythm）——把指标反向当 build 输入

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| **节奏表（BPM+能量曲线 → 切点时间表）** | 纯计算：BPM/能量 → shots 列表 | ❌ | **`rhythm.map`（新增，纯 JS 计算）** |
| **素材池按节奏表自动上轨** | shots 列表 → 各素材层 trim/offset | 🟡（layer.offset 可排，缺自动匹配） | `shot.plan` |
| 分镜密度控制（避免长镜头） | 按 longest 阈值切分 | ❌ | `shot.plan` |
| 段落结构（铺垫→抬升→高点→收） | 能量分段 → 段落模板 | ❌ | `rhythm.map` 扩展 |

## K. 图层 / 工程管理（layer management）

| 子手法 | AE 实现要点 | 现覆盖 | op |
|---|---|---|---|
| 空对象控制 | null + parent | ✅ | `null.control` |
| 预合成 | precompose | ✅ | `layer.precomp` |
| **调整层（adjustment layer）** | addSolid + adjustmentLayer=true | ❌ | `layer.adjust` |
| 纯色层 | addSolid | ❌ | `layer.solid` |
| 图层分组 / 拆分 | parent / splitLayer | ❌ | `layer.group` |

## L. QC / 检视（verification）

| 子手法 | AE/外部实现要点 | 现覆盖 | op |
|---|---|---|---|
| 黑帧 / 静帧重复检测 | 抽样帧哈希 | ❌ | `qc.blackframes`（外部） |
| 镜头密度 / 最长镜统计 | 帧差切点检测（已有 fingerprint.py） | 🟡（外部脚本） | `qc.rhythm` |
| 联系人表导出 | 抽帧拼图 | 🟡（外部 montage.py） | `qc.contactsheet` |

---

## Gap 矩阵汇总（对现有 26 op）

- **已有 ✅（9）**：comp.create / layer.*(stagger/offset/trim/rename/precomp) / prop.*(ease/expression/align) / time.remap / text.animator / shape.*(create/trimpath) / layer.array / data.driven / null.control / mask.create / audio.keys / camera.rig / marker.add / ease.* / expression.library / asset.replace / render.queue
- **缺且高价值 ❌（本批及后续要补）**：
  - 文字：`text.style`、`text.karaoke`、`text.caption`、`text.motion`、`text.path`、`text.counter`
  - 转场/频闪：`transition.flash`、`layer.strobe`、`transition.whip`、`transition.glitch`
  - 运镜：`transform.motion`、`parallax.rig`
  - 调色/光效：`color.grade`、`fx.glow`
  - 节奏：`beat.sync`、`rhythm.map`、`shot.plan`
  - 合成：`matte.luma`、`mask.reveal`、`layer.adjust`

## 分批实现路线

- **批次 1（本轮，5 个，全部真建 comp + 回读验收）**：`text.style`、`text.karaoke`、`text.caption`、`layer.strobe`、`transition.flash`
  —— 覆盖「文字玩出花」的核心三件套 + 参考片最大的量化差异（频闪/闪切）。
- **批次 2**：`transform.motion`、`color.grade`、`beat.sync`、`rhythm.map`（把 fingerprint 指标反向当 build 输入）
- **批次 3**：`text.motion`、`text.path`、`mask.reveal`、`matte.luma`、`layer.adjust`
- **批次 4**：`shot.plan`、`transition.whip/glitch`、`parallax.rig`、`fx.glow`、`text.counter`

每个 op 的验收判据：①宿主侧 dryRun 预检通过；②真 AE 建 comp 执行不抛错；③动作返回结构里带**回读值**（关键帧数、设定后的属性值、创建层数）；④`verify-actions.mjs` 静态自测全绿。

## 实测结论 · 文字层「图层样式」在 AE 2025 不可脚本化（2026-11-29 七轮取证定案）

逐层下钻探针（真实 AE 2025 headless，`ADBE Layer Styles`）：
- 组存在：`groupName="图层样式"`、`matchName="ADBE Layer Styles"`，`numProperties` 里确有 `dropShadow` 子组（10 个子属性：混合模式/颜色/不透明度/使用全局光/角度/距离/扩展/大小/杂色/图层镂空投影）。
- 但组本身**不可启用**：`canSetEnabled=false`，`enabled=true` 抛「canSetEnabled 为 false」。
- 子属性**读得到、写不进**：`Color/Opacity/Distance/Size/Angle` 都能 get，但任何 `setValue` 抛「无法将 set value 与此属性一起使用，因为属性或父级属性被隐藏」。即子组 `dEnabled=false` 且无法打开。
- `addProperty("dropShadow")` 也失败：「此 propertyGroup 既不是 INDEXED_GROUP 也不是文本动画制作器属性组」。

⇒ **结论**：AE 2025 的文字图层样式（投影/外发光）本质上无法用脚本物化并设值；`text.style` 保留逐项 try 只记不抛，实际对比度由**描边(stroke 6)+ fauxBold** 承担。样板片的「重描边+深色衬底」效果可 100% 复刻，但「柔和投影/外发光」只能靠预合成垫一层深色底或 UI 手调。

## 实测结论 · `color.grade` 的饱和度必须走 ADBE Vibrance，不能用 Hue/Sat 主饱和度（2026-11-29 定案）

背景：AE 生产链是 **build（写参数 → `project.save` 存 .aep）→ aerender（另起进程 open .aep 渲染）** 两段式，任何「只在当前进程内存里生效、不随 .aep 落盘」的效果参数，到渲染时都会**静默丢失**（画面看起来没调色，且全程不报错）。

四组 headless AE 2025 探针（设置 → `save` → `open` 重开 → 回读）：

| 效果 / 属性 | 内存值 | 重开后回读 | 结论 |
|---|---|---|---|
| `ADBE HUE SATURATION` 主饱和度（property 4，matchName `-0005`）| 50 / -100 | **0** | ❌ 不落盘，仅当前会话有效 |
| `ADBE HUE SATURATION` 着色饱和度（property 8）| — | 25 | 是默认值，从未被写入 |
| `ADBE Vibrance` 饱和度（property 2，matchName `ADBE Vibrance-0002`）| 40 / -60 | **40 / -60** | ✅ 落盘 |
| `ADBE Color Balance (HLS)` 饱和度（property 3，`-0003`）| 35 | **35** | ✅ 落盘（备选） |

⇒ **定案**：`color.grade` 的 `saturation` 一律通过新加 `ADBE Vibrance` 的 property 2（饱和度）实现，matchName `ADBE Vibrance-0002` 兜底；`ADBE HUE SATURATION` 主饱和度**从生产路径移除**（保留的只可能是同会话内兜底，且已不使用）。
端到端验收（走真实 `buildStepsCode` 管线）：build→save→open 重开后 `ADBE Vibrance {1:0, 2:35}`、`Brightness&Contrast {1:5,2:10}`、`Tint {3:30}` 全部保持原值，`failed=0`。
`ADBE Brightness & Contrast`(1 亮度/2 对比度) 与 `ADBE Tint`(2 映射色/3 数量) 本就落盘，实测一致。


## Bilibili / Douyin 学习记录（2026-12-27）
- B 站 BV1By4y1B7R4 视频 9 集：3D图片转场 / 粒子科技转场 / 三种创意转场 / AE旋转扭曲转场 / AE炫酷转场 / 擦除转场 / AE线条转场 / 镜头拉伸转场 / 图形转场（tags: AE教程/转场）
- B 站 BV1dt4y1V7zm 平滑过渡拉镜；BV1k84y1y77z 常见转场保姆教程；BV1RJxf69EwC 剪辑必学三大转场
- 抖音 #ae剪辑教程 话题：969.7 万次播放 / 1092 人参与（页面数据）
- 落地：transition.wipe / transition.flip3d / transition.twist（46→49）；真实 AE 链 failed=0，工程重开回读蒙版/旋转/缩放关键帧
- 边界：B 站这些视频无 CC 字幕（字幕接口返 0），内容来自分 P 标题+标签；没有下载/转存视频
