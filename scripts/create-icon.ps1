# Rebuild the original, code-drawn desktop icon with Windows' System.Drawing.
# Run from any working directory: powershell -File scripts/create-icon.ps1
# No downloaded artwork, external tools, or extra packages are required.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assetDirectory = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../desktop/assets'))
[System.IO.Directory]::CreateDirectory($assetDirectory) | Out-Null

function Fill-Facet {
    param([System.Drawing.Graphics]$Graphics, [string]$Color, [float[]]$Coordinates)
    $points = [System.Drawing.PointF[]]::new($Coordinates.Length / 2)
    for ($index = 0; $index -lt $points.Length; $index++) {
        $points[$index] = [System.Drawing.PointF]::new($Coordinates[$index * 2], $Coordinates[$index * 2 + 1])
    }
    $brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($Color))
    try { $Graphics.FillPolygon($brush, $points) } finally { $brush.Dispose() }
}

$bitmap = [System.Drawing.Bitmap]::new(1024, 1024, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
try {
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.ScaleTransform(4, 4)
    $outline = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $background = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#121018'))
    $border = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml('#302a3a'), 2)
    try {
        $outline.AddArc(4, 4, 108, 108, 180, 90)
        $outline.AddArc(144, 4, 108, 108, 270, 90)
        $outline.AddArc(144, 144, 108, 108, 0, 90)
        $outline.AddArc(4, 144, 108, 108, 90, 90)
        $outline.CloseFigure()
        $graphics.FillPath($background, $outline)
        $graphics.DrawPath($border, $outline)
    } finally { $outline.Dispose(); $background.Dispose(); $border.Dispose() }

    Fill-Facet $graphics '#c3a0ed' @(128,38, 189,101, 128,213, 67,101)
    Fill-Facet $graphics '#dec9f7' @(128,38, 128,104, 67,101)
    Fill-Facet $graphics '#c3a0ed' @(128,38, 189,101, 128,104)
    Fill-Facet $graphics '#a27bcc' @(67,101, 128,104, 128,213)
    Fill-Facet $graphics '#78539e' @(128,104, 189,101, 128,213)
    $facetPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(89, 238, 233, 243), 1.5)
    try {
        $graphics.DrawLine($facetPen, 128, 38, 128, 213)
        $graphics.DrawLine($facetPen, 67, 101, 128, 104)
        $graphics.DrawLine($facetPen, 128, 104, 189, 101)
    } finally { $facetPen.Dispose() }
    Fill-Facet $graphics '#eee9f3' @(201,54, 204,63, 213,66, 204,69, 201,78, 198,69, 189,66, 198,63)
} finally { $graphics.Dispose() }

$images = [System.Collections.Generic.List[object]]::new()
try {
    foreach ($size in @(16, 24, 32, 48, 64, 128, 256)) {
        $resized = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $canvas = [System.Drawing.Graphics]::FromImage($resized)
        $stream = [System.IO.MemoryStream]::new()
        try {
            $canvas.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
            $canvas.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $canvas.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $canvas.DrawImage($bitmap, 0, 0, $size, $size)
            $resized.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
            $bytes = $stream.ToArray()
            $images.Add(@{ Size = $size; Bytes = $bytes })
            if ($size -eq 256) { [System.IO.File]::WriteAllBytes((Join-Path $assetDirectory 'icon.png'), $bytes) }
        } finally { $canvas.Dispose(); $resized.Dispose(); $stream.Dispose() }
    }
} finally { $bitmap.Dispose() }

# ICO directory entries point to embedded PNG images, supported since Windows Vista.
$iconStream = [System.IO.MemoryStream]::new()
$writer = [System.IO.BinaryWriter]::new($iconStream)
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$images.Count)
    $offset = 6 + 16 * $images.Count
    foreach ($image in $images) {
        $dimension = if ($image.Size -eq 256) { 0 } else { $image.Size }
        $writer.Write([byte]$dimension)
        $writer.Write([byte]$dimension)
        $writer.Write([byte]0)
        $writer.Write([byte]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$image.Bytes.Length)
        $writer.Write([uint32]$offset)
        $offset += $image.Bytes.Length
    }
    foreach ($image in $images) { $writer.Write([byte[]]$image.Bytes) }
    $writer.Flush()
    [System.IO.File]::WriteAllBytes((Join-Path $assetDirectory 'icon.ico'), $iconStream.ToArray())
} finally { $writer.Dispose(); $iconStream.Dispose() }

Write-Output 'Generated desktop/assets/icon.png and icon.ico (16, 24, 32, 48, 64, 128, 256 px).'
