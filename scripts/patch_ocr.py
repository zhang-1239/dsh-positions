# -*- coding: utf-8 -*-
p = r"D:\PositionsWorkbench\plugin\index.js"
s = open(p, encoding="utf-8").read()

# imports
old = "import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'"
new = "import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'\nimport { execFileSync } from 'node:child_process'"
assert old in s
s = s.replace(old, new)
old2 = "import { homedir } from 'node:os'"
new2 = "import { homedir, tmpdir } from 'node:os'"
assert old2 in s
s = s.replace(old2, new2)

# OCR helper
anchor = "async function askHarnessText(ctx, prompt) {"
ocr = '''const OCR_SCRIPT = [
  'param([string]$Path)',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]',
  '$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]',
  '$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType=WindowsRuntime]',
  '$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1" })[0]',
  'function Await($op, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; return $task.Result }',
  '$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])',
  '$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
  'if (-not $engine) { $lang = New-Object Windows.Globalization.Language -ArgumentList "zh-Hans"; $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) }',
  'if (-not $engine) { Write-Output "NO_ENGINE"; exit 1 }',
  '$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  'foreach ($line in $result.Lines) { Write-Output $line.Text }'
].join('\\n')

function ocrImage(dataUrl) {
  const m = /^data:image\\/(png|jpeg|jpg|webp);base64,([\\s\\S]+)$/i.exec(String(dataUrl || ''))
  if (!m) throw bad('图片格式不支持')
  const ext = /jpe?g/i.test(m[1]) ? '.jpg' : '.png'
  const stamp = Date.now() + '-' + Math.random().toString(16).slice(2, 8)
  const imgPath = join(tmpdir(), 'positions-ocr-' + stamp + ext)
  const psPath = join(tmpdir(), 'positions-ocr-' + stamp + '.ps1')
  writeFileSync(imgPath, Buffer.from(m[2], 'base64'))
  writeFileSync(psPath, OCR_SCRIPT, 'utf8')
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-Path', imgPath], {
      encoding: 'utf8',
      timeout: 60000,
      windowsHide: true
    })
    return String(out || '').split(/\\r?\\n/).map((line) => line.trim()).filter(Boolean)
  } finally {
    try { unlinkSync(imgPath) } catch { /* ignore */ }
    try { unlinkSync(psPath) } catch { /* ignore */ }
  }
}

''' + anchor
assert anchor in s
s = s.replace(anchor, ocr)

# /recognize：先 OCR + 文本模型，再回退视觉接口
old3 = """        let rows = []
        let source = 'harness'
        let harnessError = ''
        let harnessText = ''
        try {
          const viaHarness = await recognizeViaHarness(ctx, image, prompt)"""
new3 = """        let rows = []
        let source = 'harness'
        let harnessError = ''
        let harnessText = ''

        // 1) 先用 Windows 本地 OCR 把图转文字，再让文本模型整理（不需要视觉模型）
        let ocrLines = []
        try {
          ocrLines = ocrImage(image)
        } catch (error) {
          harnessError = '本地 OCR 失败：' + (error?.message || String(error))
        }
        if (ocrLines.length) {
          const ocrPrompt = [
            prompt,
            '下面是 OCR 从图片里读出的文字行（可能有空格、错字、顺序按位置）：',
            ocrLines.join('\\n'),
            '请把这些文字整理成成交记录 JSON 数组。'
          ].join('\\n')
          try {
            const viaText = await askHarnessText(ctx, ocrPrompt)
            if (viaText.ok) {
              harnessText = String(viaText.text || '')
              const match = harnessText.match(/\\[[\\s\\S]*\\]/)
              if (match) {
                try { rows = JSON.parse(match[0]) } catch { rows = [] }
              }
              if (!Array.isArray(rows)) rows = []
              if (rows.length) source = 'ocr'
            } else {
              harnessError = viaText.error || '模型不可用'
            }
          } catch (error) {
            harnessError = error?.message || String(error)
          }
        }

        // 2) OCR 没结果时，回退到视觉模型
        if (rows.length === 0) try {
          const viaHarness = await recognizeViaHarness(ctx, image, prompt)"""
assert old3 in s
s = s.replace(old3, new3)

open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ocr pipeline patched")
