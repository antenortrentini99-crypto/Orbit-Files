$keys = @(
  'HKCU:\Software\Classes\Directory\shell\OrbitFiles',
  'HKCU:\Software\Classes\Directory\Background\shell\OrbitFiles'
)
foreach ($key in $keys) {
  if (Test-Path $key) { Remove-Item -Path $key -Recurse -Force }
}
Write-Host 'Menu de contexto do Orbit Files removido.' -ForegroundColor Green
