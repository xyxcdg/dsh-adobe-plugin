# @local/adobe — DSH Adobe 全家桶操控插件

在 DSH 里用 AI（或命令行）直接驱动 Adobe 应用：**After Effects / Photoshop / Premiere Pro**。
宿主半注册 6 个工具 + `/adobe/api/*` 路由，客户端半提供侧边栏面板（状态 / AE 脚本 / PS 脚本 / PR 脚本 / AE 渲染 / 设置）。

## 一、能力面（对标同类插件的功能矩阵）

| 能力 | AE | PS | PR | 实现方式 |
|---|---|---|---|---|
| 执行任意 ExtendScript | ✅ | ✅ | ✅ | AE: `AfterFX.exe -noui -r`；PS: COM `Photoshop.Application.DoJavaScript`；PR: pymiere CEP 桥 |
| 返回值/结果回传 | ✅ | ✅ | ✅ | ExtendScript `File` 写 UTF-8 JSON 信封 / DoJavaScript 返回串 |
| 后台渲染出片 | ✅ | — | — | `aerender.exe` 全参数（comp/output/帧范围/模板/续渲） |
| 应用检测 + 版本 | ✅ | ✅ | ✅ | 扫描安装目录，正则识别 `20xx` 版本 |
| 面板交互 | ✅ | ✅ | ✅ | client.js 侧边栏面板（6 个 tab） |
| 命令行驱动 | ✅ | ✅ | ✅ | `node cli.mjs ...` |
| 自检 | ✅ | ✅ | ✅ | `node selftest.mjs [--deep] [--run ae\|ps\|pr]` |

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

或手动：`package.json` 的 `dsh` 键已声明 `bundle.patch` 与 `client`，DSH 启动时自动挂载。
**注意**：工具的 `lib/*.js` 在进程启动时静态注册，改代码后需重启 DSH 桌面端才进工具表；不想重启就用 `cli.mjs`（与插件共用 `lib/core.js`，改动立刻可用）。

## 四、使用

### 1) 面板
DSH 侧边栏 →「Adobe 操控」→ 选 tab。

### 2) AI 工具（宿主注册的 6 个）
- `adobe_status { deep? }` — 检测 AE/PS/PR（`deep=true` 附带 exe 大小/mtime）
- `adobe_ae_script { code, timeoutMs?, quit? }` — 跑 ExtendScript
- `adobe_ae_render { project, comp?, compIndex?, output?, startFrame?, endFrame?, frameStep?, omTemplate?, rsTemplate?, continueRender?, timeoutMs? }` — 后台渲染
- `adobe_ps_script { code, timeoutMs?, quit? }` — 跑 JSX（COM）
- `adobe_pr_script { code, timeoutMs?, python? }` — 跑 JSX（pymiere）
- `adobe_run { app: 'ae'|'ps'|'pr', code, timeoutMs?, quit? }` — 通用入口

示例（AI 直接调用）：
```
adobe_ps_script({ code: 'app.activeDocument.title' })
adobe_ae_render({ project: 'D:/work/a.aep', comp: 'Main', output: 'D:/out/main.mp4' })
```

### 3) 命令行
```powershell
node cli.mjs status --deep
node cli.mjs ae-script D:\work\hello.jsx --quit
node cli.mjs ps-script D:\work\hello.jsx
node cli.mjs ae-render D:\work\a.aep --comp Main --output D:\out\main.mp4
node cli.mjs run pr D:\work\hello.jsx
```

### 4) 自检
```powershell
node selftest.mjs           # 文件完整性 + 工具形状 + 应用检测
node selftest.mjs --deep    # 额外 stat 各 exe
node selftest.mjs --run ps  # 真跑一次（会启动 Photoshop）
```

## 五、ExtendScript 注意事项

- **ES3 语法**：没有原生 `JSON`、`Array.map/filter/reduce` 有限、无 `let/const`、无箭头函数。脚本里自己拼 JSON 字符串（插件内部封装已处理结果信封，用户脚本只需 `return` 一个可序列化值或字符串）。
- **路径用正斜杠**：Windows 路径在 ExtendScript 里要写 `D:/x/y`（反斜杠是转义符）。插件对传入的文件路径已做 `\`→`/` 规范化。
- **AE 的 `-r` 是同步的**：`AfterFX -noui -r script.jsx` 会跑到脚本 `app.quit()` 或被 `-exit` 结束；`quit:true` 时插件让脚本末尾自动 `app.quit()`。
- **PS 的 `DoJavaScript`** 返回脚本最后一个表达式的字符串值；插件把结果包成 `{"ok":true,"result":...}`。
- **PR 需要 CEP 桥**：见下节。

## 六、Premiere Pro（pymiere）一次性配置

PR 没有像 AE/PS 那样轻量的命令行入口，走 **pymiere**（CEP 扩展桥）：

```bash
pip install pymiere
python -c "import pymiere; pymiere.install()"
```

然后**启动 Premiere Pro**（首次会提示允许 CEP 扩展）。之后 `adobe_pr_script` / `node cli.mjs pr-script` 即可用。
未安装 pymiere 时插件会优雅降级（返回 `ok:false` + 安装提示，不会卡死）。`scripts/pr-runner.py` 会尝试多种 pymiere API 入口（`execute_script` / `evalScript` / bridge），兼容不同 pymiere 版本。

## 七、安全与开关

- 所有写操作 HTTP 路由要求请求头 `X-Adobe: 1`，挡掉任意网页的跨站请求。
- 脚本通过临时文件传入（`state/tmp/`），避免命令行长度与转义问题；执行完保留日志在 `logs/`。
- 超时：AE/PS/PR 默认 180s，渲染默认 3600s（可在 `state/config.json` 改）。
- 超时会 SIGKILL 子进程并返回 `{ok:false, error:"超时"}`。

## 八、目录结构

```
dsh-adobe-plugin/
├─ package.json            # dsh.bundle.patch / dsh.client 清单
├─ cordis.patch.yml        # 挂载点
├─ index.js                # 宿主半：工具注册 + /adobe/api 路由
├─ client.js               # 客户端半：侧边栏面板
├─ icon.svg
├─ lib/core.js             # 全部宿主逻辑（检测/执行/渲染/工具定义）
├─ scripts/ps-runner.ps1   # PS COM 执行器
├─ scripts/pr-runner.py    # PR pymiere 执行器
├─ cli.mjs                 # 命令行入口
├─ selftest.mjs            # 自检
└─ locale/{zh,en}.json     # 面板文案
```

## 九、已知边界

- PS 自动化要求 Photoshop 允许「脚本事件」且没有模态对话框卡住；`DisplayDialogs=3` 已设（不弹窗）。
- AE `-r` 需要 AE 未被另一个交互实例独占（同时开 GUI 跑 `-r` 可能排队）。
- PR 依赖 CEP 桥，pymiere 与 PR 版本需匹配；PR 升级后若桥失效，重跑 `pymiere.install()`。
- 本插件的检测以「本机安装目录」为准；无 Adobe 的机器上 `adobe_status` 会返回各 app `found:false`，属正常。
