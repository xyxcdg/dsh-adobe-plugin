# examples — 可直接跑的示例

```powershell
# 0) 造一个测试工程（会写到 C:/temp/dsh-demo.aep，目录需存在）
node cli.mjs ae-script examples/make-demo-aep.jsx

# 1) 一次启动跑完三步链，并保存回原工程
node cli.mjs action --steps @examples/chain-demo.json --project C:/temp/dsh-demo.aep --save

# 2) 另存为新工程（原工程不动，适合做"试改"）
node cli.mjs action --steps @examples/chain-demo.json --project C:/temp/dsh-demo.aep --save-as C:/temp/dsh-demo-edited.aep

# 3) 读回结构，确认改动真的落盘
node cli.mjs inspect --project C:/temp/dsh-demo-edited.aep --comp Scene --depth 2
```

要点：

- **链是"按名字找图层"的**：`chain-demo.json` 把 `Red/Blue` 改成 `Bg_1/Bg_2`，所以同一条链对同一个工程跑第二次会失败（找不到 `Red`）。这是有意的严格保护 —— 改名类动作宁可不做，也不要误改别的图层。重复跑要么换回名字，要么显式传 `strict:false`。
- **有步骤失败时不会保存**：返回 `ok:false` + `project.saveSkipped:"有步骤失败，已跳过保存（避免半成品落盘）"`，磁盘上的工程保持原样。
- 单条动作想看参数就 `node cli.mjs actions`；只想校验参数不想等 AE 冷启动就加 `--dry-run`。
