$files = Get-ChildItem public\products\*.jpeg
foreach ($f in $files) {
    $img = [System.Drawing.Image]::FromFile($f.FullName)
    '{0} - {1}x{2} - {3}KB' -f $f.Name, $img.Width, $img.Height, [math]::Round($f.Length/1KB,1)
    $img.Dispose()
}