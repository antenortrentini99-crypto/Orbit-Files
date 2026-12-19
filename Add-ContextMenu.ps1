param(
  [Parameter(Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$ExePath
)

$resolved = (Resolve-Path -LiteralPath $ExePath -ErrorAction Stop).Path
if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
  throw "Executável não encontrado: $resolved"
}

$menuKey = 'HKCU:\Software\Classes\Directory\shell\OrbitFiles'
$backgroundKey = 'HKCU:\Software\Classes\Directory\Background\shell\OrbitFiles'
$menuCommand = Join-Path $menuKey 'command'
$backgroundCommand = Join-Path $backgroundKey 'command'

New-Item -Path $menuCommand -Force | Out-Null
New-Item -Path $backgroundCommand -Force | Out-Null
Set-Item -Path $menuKey -Value 'Abrir no Orbit Files'
Set-Item -Path $backgroundKey -Value 'Abrir no Orbit Files'
New-ItemProperty -Path $menuKey -Name 'Icon' -Value "`"$resolved`",0" -PropertyType String -Force | Out-Null
New-ItemProperty -Path $backgroundKey -Name 'Icon' -Value "`"$resolved`",0" -PropertyType String -Force | Out-Null
Set-Item -Path $menuCommand -Value "`"$resolved`" `"%1`""
Set-Item -Path $backgroundCommand -Value "`"$resolved`" `"%V`""

Write-Host 'Menu de contexto instalado para o usuário atual.' -ForegroundColor Green
Write-Host 'Reabra o Explorador do Windows para visualizar a opção.'
