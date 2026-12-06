# 由皮肤 PNG 生成多尺寸 .ico（透明底，按内容外接框裁切 + 补边居中）
param(
  [Parameter(Mandatory=$true)][string]$Source,
  [Parameter(Mandatory=$true)][string]$Out,
  [int[]]$Sizes = @(256,128,64,48,32,16),
  [double]$PadRatio = 0.06
)
Add-Type -AssemblyName System.Drawing

function New-SquareBitmap([System.Drawing.Bitmap]$src, [int]$target) {
  $bmp = New-Object System.Drawing.Bitmap($target, $target, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $dest = New-Object System.Drawing.Rectangle(0,0,$target,$target)
  $g.DrawImage($src, $dest)
  $g.Dispose()
  return $bmp
}

# 1. 读入并统一成 32bppArgb
$img = [System.Drawing.Image]::FromFile($Source)
$flat = New-Object System.Drawing.Bitmap($img.Width, $img.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g0 = [System.Drawing.Graphics]::FromImage($flat)
$g0.DrawImage($img, 0, 0, $img.Width, $img.Height)
$g0.Dispose()
$img.Dispose()

# 2. 扫描 alpha 求内容外接框
$rect = New-Object System.Drawing.Rectangle(0,0,$flat.Width,$flat.Height)
$data = $flat.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$buf = New-Object byte[] ($data.Stride * $data.Height)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $buf.Length)
$flat.UnlockBits($data)

$minX = $flat.Width; $minY = $flat.Height; $maxX = -1; $maxY = -1
for ($y = 0; $y -lt $flat.Height; $y++) {
  $row = $y * $data.Stride
  for ($x = 0; $x -lt $flat.Width; $x++) {
    if ($buf[$row + $x * 4 + 3] -gt 8) {
      if ($x -lt $minX) { $minX = $x }
      if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }
      if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
if ($maxX -lt 0) { throw "源图全透明：$Source" }
$cw = $maxX - $minX + 1
$ch = $maxY - $minY + 1

# 3. 补白成正方形（含 PadRatio 边距），按原始宽高比缩放居中，绝不拉伸
$canvasSide = [int][Math]::Ceiling([Math]::Max($cw, $ch) * (1 + $PadRatio * 2))
$scale = $canvasSide / [double][Math]::Max($cw, $ch)
$dw = [int][Math]::Round($cw * $scale)
$dh = [int][Math]::Round($ch * $scale)
$dx = [int][Math]::Round(($canvasSide - $dw) / 2)
$dy = [int][Math]::Round(($canvasSide - $dh) / 2)
$canvas = New-Object System.Drawing.Bitmap($canvasSide, $canvasSide, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gc = [System.Drawing.Graphics]::FromImage($canvas)
$gc.Clear([System.Drawing.Color]::Transparent)
$gc.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gc.DrawImage($flat, (New-Object System.Drawing.Rectangle($dx,$dy,$dw,$dh)), (New-Object System.Drawing.Rectangle($minX,$minY,$cw,$ch)), [System.Drawing.GraphicsUnit]::Pixel)
$gc.Dispose()

# 4. 各尺寸渲染成 PNG 字节
$pngs = @()
foreach ($s in $Sizes) {
  $b = New-SquareBitmap $canvas $s
  $ms = New-Object System.IO.MemoryStream
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += ,@($s, $ms.ToArray())
  $ms.Dispose(); $b.Dispose()
}
$canvas.Dispose(); $flat.Dispose()

# 5. 组装 ICO
$outMs = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($outMs)
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$pngs.Count)
$offset = 6 + 16 * $pngs.Count
foreach ($p in $pngs) {
  $sz = [int]$p[0]; $bytes = $p[1]
  $bw.Write([byte]($(if ($sz -ge 256) { 0 } else { $sz })))
  $bw.Write([byte]($(if ($sz -ge 256) { 0 } else { $sz })))
  $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([UInt16]1); $bw.Write([UInt16]32)
  $bw.Write([UInt32]$bytes.Length); $bw.Write([UInt32]$offset)
  $offset += $bytes.Length
}
foreach ($p in $pngs) { $bw.Write($p[1]) }
$bw.Flush()
[System.IO.File]::WriteAllBytes($Out, $outMs.ToArray())
$bw.Dispose(); $outMs.Dispose()

Write-Output ("ICO={0} sizes={1} bytes={2}" -f $Out, ($Sizes -join '/'), (Get-Item -LiteralPath $Out).Length)