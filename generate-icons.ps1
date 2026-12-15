#requires -Version 5.1

[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [ValidateRange(16, 1024)]
    [int[]]$Sizes = @(16, 32, 48, 128)
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

# Locate the extension root, supporting both root and scripts/ layouts.
if (-not $OutputDirectory) {
    $projectRoot = $PSScriptRoot
    $parent = Split-Path -Parent $PSScriptRoot
    if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'manifest.json')) -and
        $parent -and (Test-Path -LiteralPath (Join-Path $parent 'manifest.json'))) {
        $projectRoot = $parent
    }
    $OutputDirectory = Join-Path $projectRoot 'icons'
}
$iconsDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
[System.IO.Directory]::CreateDirectory($iconsDir) | Out-Null

# Rounded rectangle helper
function New-RoundedPath {
    param(
        [float]$X,
        [float]$Y,
        [float]$Width,
        [float]$Height,
        [float]$Radius
    )

    $path = [System.Drawing.Drawing2D.GraphicsPath]::new()

    $diameter = [Math]::Min(
        $Radius * 2,
        [Math]::Min($Width, $Height)
    )

    $path.AddArc($X, $Y, $diameter, $diameter, 180, 90)
    $path.AddArc($X + $Width - $diameter, $Y, $diameter, $diameter, 270, 90)
    $path.AddArc($X + $Width - $diameter, $Y + $Height - $diameter, $diameter, $diameter, 0, 90)
    $path.AddArc($X, $Y + $Height - $diameter, $diameter, $diameter, 90, 90)
    $path.CloseFigure()

    return $path
}

function New-PipIcon {
    param(
        [Parameter(Mandatory)]
        [ValidateRange(16, 1024)]
        [int]$Size,

        [Parameter(Mandatory)]
        [string]$Path
    )

    $bitmap = $null
    $graphics = $null
    $backgroundPath = $null
    $mainPath = $null
    $pipPath = $null
    $backgroundBrush = $null
    $whiteBrush = $null
    $mainPen = $null
    $playBrush = $null
    $verification = $null
    $tempPath = $null

    try {
        $bitmap = [System.Drawing.Bitmap]::new(
            $Size,
            $Size,
            [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
        )

        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)

        # High-quality rendering
        $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

        $graphics.Clear([System.Drawing.Color]::Transparent)

        $scale = [float]$Size

        # Background
        $backgroundPath = New-RoundedPath `
            ($scale * 0.025) `
            ($scale * 0.025) `
            ($scale * 0.95) `
            ($scale * 0.95) `
            ($scale * 0.22)

        $backgroundBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
            [System.Drawing.PointF]::new(0, 0),
            [System.Drawing.PointF]::new($scale, $scale),
            [System.Drawing.Color]::FromArgb(255, 30, 136, 229),
            [System.Drawing.Color]::FromArgb(255, 8, 66, 180)
        )

        $graphics.FillPath($backgroundBrush, $backgroundPath)

        # Main screen
        $mainPath = New-RoundedPath `
            ($scale * 0.14) `
            ($scale * 0.19) `
            ($scale * 0.62) `
            ($scale * 0.49) `
            ($scale * 0.055)

        $mainPen = [System.Drawing.Pen]::new(
            [System.Drawing.Color]::White,
            [Math]::Max(1.15, $scale * 0.075)
        )

        $mainPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
        $mainPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $mainPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round

        $graphics.DrawPath($mainPen, $mainPath)

        # Picture-in-Picture window
        $pipPath = New-RoundedPath `
            ($scale * 0.49) `
            ($scale * 0.46) `
            ($scale * 0.38) `
            ($scale * 0.34) `
            ($scale * 0.055)

        $whiteBrush = [System.Drawing.SolidBrush]::new(
            [System.Drawing.Color]::White
        )

        $graphics.FillPath($whiteBrush, $pipPath)

        # Play symbol
        $playBrush = [System.Drawing.SolidBrush]::new(
            [System.Drawing.Color]::FromArgb(255, 11, 87, 208)
        )

        $triangle = [System.Drawing.PointF[]]@(
            [System.Drawing.PointF]::new($scale * 0.625, $scale * 0.535),
            [System.Drawing.PointF]::new($scale * 0.625, $scale * 0.725),
            [System.Drawing.PointF]::new($scale * 0.765, $scale * 0.630)
        )

        if ($Size -ge 32) {
            $graphics.FillPolygon($playBrush, $triangle)
        }

        # Save PNG
        $fullPath = [System.IO.Path]::GetFullPath($Path)

        $tempPath = Join-Path ([System.IO.Path]::GetDirectoryName($fullPath)) ([Guid]::NewGuid().ToString('N') + '.png')
        $bitmap.Save($tempPath, [System.Drawing.Imaging.ImageFormat]::Png)

        # Verify the actual PNG before replacing an existing icon.
        $verification = [System.Drawing.Image]::FromFile($tempPath)
        if ($verification.Width -ne $Size -or $verification.Height -ne $Size -or
            $verification.RawFormat.Guid -ne [System.Drawing.Imaging.ImageFormat]::Png.Guid) {
            throw "Invalid PNG output: $tempPath"
        }
        $verification.Dispose()
        $verification = $null
        if ([System.IO.File]::Exists($fullPath)) {
            [System.IO.File]::Replace($tempPath, $fullPath, $null)
        } else {
            [System.IO.File]::Move($tempPath, $fullPath)
        }

        Write-Host "Created: $fullPath ($Size x $Size)" -ForegroundColor Green
    }
    catch {
        throw "Failed to generate ${Size}x${Size} icon: $($_.Exception.Message)"
    }
    finally {
        foreach ($resource in @(
            $verification,
            $playBrush,
            $mainPen,
            $whiteBrush,
            $backgroundBrush,
            $pipPath,
            $mainPath,
            $backgroundPath,
            $graphics,
            $bitmap
        )) {
            if ($null -ne $resource) {
                $resource.Dispose()
            }
        }
        if ($tempPath -and [System.IO.File]::Exists($tempPath)) {
            [System.IO.File]::Delete($tempPath)
        }
    }
}

# Generate all icon sizes
foreach ($size in ($Sizes | Sort-Object -Unique)) {
    $iconPath = Join-Path $iconsDir "icon$size.png"

    New-PipIcon -Size $size -Path $iconPath
}

Write-Host ""
Write-Host "All icons generated successfully!" -ForegroundColor Cyan
Write-Host "Output: $iconsDir" -ForegroundColor Gray