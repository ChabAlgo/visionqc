param([Parameter(Mandatory=$true)][string]$ScratchRoot)
$ErrorActionPreference='Stop'
$taskRoot=[IO.Path]::GetFullPath($ScratchRoot)
$taskAllowed=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../Temp')).TrimEnd('\')+'\'
if(!$taskRoot.StartsWith($taskAllowed,[StringComparison]::OrdinalIgnoreCase)){throw 'Tests must stay within project Temp'}
New-Item -ItemType Directory -Path $taskRoot -Force | Out-Null
$finder=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$compiler=& $finder -latest -products * -find 'MSBuild\**\Bin\Roslyn\csc.exe' | Select-Object -First 1
$fixture=Join-Path $taskRoot 'PowerLifecycleTests.exe'
$sources=@('../Services/AgentDiagnostics.cs','../Services/InspectionPower.cs','fixtures/PowerLifecycleTests.cs') | ForEach-Object { Join-Path $PSScriptRoot $_ }
& $compiler /nologo /target:exe /platform:x64 /langversion:7.3 ("/out:"+$fixture) $sources
if($LASTEXITCODE -ne 0){throw 'Power fixture build failed'}
& $fixture (Join-Path $taskRoot 'power')
if($LASTEXITCODE -ne 0){throw 'Power lifecycle tests failed'}
