#requires -version 5
<#
  Adobe Photoshop one-shot runner.
  Reads a JSX file, executes it inside the running Photoshop via COM
  (Photoshop.Application.DoJavaScript), and writes a UTF-8 (no BOM) JSON
  envelope { ok, result, error } to the output path.

  The JSX given here is produced by lib/core.js buildReturnWrapper(), whose
  last expression evaluates to a JSON string like:
      {"ok":true,"result":...,"error":null}
  DoJavaScript returns that string; we forward it verbatim.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$JsxPath,
  [Parameter(Mandatory=$true)][string]$OutPath,
  [switch]$Quit,
  [switch]$NoHide
)

$ErrorActionPreference = 'Stop'

function Write-Payload([string]$json) {
  try {
    $enc = New-Object System.Text.UTF8Encoding($false)
    $dir = [System.IO.Path]::GetDirectoryName($OutPath)
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    [System.IO.File]::WriteAllText($OutPath, $json, $enc)
  } catch {
    # last resort: let the caller see the failure on stderr
    [Console]::Error.WriteLine("Write-Payload failed: " + $_.Exception.Message)
  }
}

function Escape-Json([string]$s) {
  if ($null -eq $s) { return '' }
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $s.ToCharArray()) {
    switch ($ch) {
      '"'  { [void]$sb.Append('\"'); continue }
      '\'  { [void]$sb.Append('\\'); continue }
      "`b" { [void]$sb.Append('\b'); continue }
      "`f" { [void]$sb.Append('\f'); continue }
      "`n" { [void]$sb.Append('\n'); continue }
      "`r" { [void]$sb.Append('\r'); continue }
      "`t" { [void]$sb.Append('\t'); continue }
      default {
        $code = [int]$ch
        if ($code -lt 32) {
          [void]$sb.Append(('\u{0:x4}' -f $code))
        } else {
          [void]$sb.Append($ch)
        }
      }
    }
  }
  return $sb.ToString()
}

function Fail([string]$msg) {
  $payload = '{"ok":false,"result":null,"error":"' + (Escape-Json $msg) + '"}'
  Write-Payload $payload
  exit 0
}

try {
  if (-not (Test-Path -LiteralPath $JsxPath)) {
    Fail ("JSX 文件不存在: " + $JsxPath)
  }

  $jsx = [System.IO.File]::ReadAllText($JsxPath, [System.Text.Encoding]::UTF8)

  # 判断 PS 是不是我们拉起来的：已在运行就不去动用户的窗口（改 Visible 会把他正在
  # 看的 PS 藏掉）。我们自己起的才隐藏，避免抢前台。
  $pre = @(Get-Process -Name Photoshop -ErrorAction SilentlyContinue)
  $weStarted = ($pre.Count -eq 0)

  $ps = New-Object -ComObject Photoshop.Application
  try { $ps.DisplayDialogs = 3 } catch { }  # psDisplayNoDialogs, best-effort
  if ($weStarted -and -not $NoHide) {
    try { $ps.Visible = $false } catch { }  # 启动瞬间会闪一下，之后隐藏
  }

  $res = $ps.DoJavaScript($jsx)

  $text = ''
  if ($null -ne $res) { $text = [string]$res }

  if ([string]::IsNullOrWhiteSpace($text)) {
    # JSX produced nothing; treat as an empty success
    Write-Payload '{"ok":true,"result":null,"error":null}'
  } elseif ($text.TrimStart().StartsWith('{')) {
    # already a JSON envelope from buildReturnWrapper
    Write-Payload $text
  } else {
    # plain string result -> wrap it
    $wrapped = '{"ok":true,"result":"' + (Escape-Json $text) + '","error":null}'
    Write-Payload $wrapped
  }

  if ($Quit) {
    try { $ps.Quit() } catch { }
  }

  exit 0
} catch {
  Fail ("PS 执行异常: " + $_.Exception.Message)
}
