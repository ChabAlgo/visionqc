param([Parameter(Mandatory=$true)][string]$ScratchRoot,[string]$SdkRoot,[string]$WorkerPath)
$ErrorActionPreference='Stop'
$taskRoot=[IO.Path]::GetFullPath($ScratchRoot)
$taskAllowed=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../Temp')).TrimEnd('\')+'\'
if(!$taskRoot.StartsWith($taskAllowed,[StringComparison]::OrdinalIgnoreCase)){throw 'Tests must stay within project Temp'}
New-Item -ItemType Directory -Path $taskRoot -Force | Out-Null
$finder=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$compiler=& $finder -latest -products * -find 'MSBuild\**\Bin\Roslyn\csc.exe' | Select-Object -First 1
$fixture=Join-Path $taskRoot 'NeurocleServiceTests.exe'
& $compiler /nologo /target:exe /platform:x64 /r:System.Web.Extensions.dll /r:System.Drawing.dll ("/out:"+$fixture) (Join-Path $PSScriptRoot 'fixtures/NeurocleServiceTests.cs')
if($LASTEXITCODE -ne 0){throw 'Fixture build failed'}
if(!$WorkerPath){$WorkerPath=Join-Path $PSScriptRoot '../Launcher/bin/x64/Release/Workers/Core/VisionQC.CoreWorker.exe'}
$taskArguments=@((Join-Path $taskRoot 'fixtures'),$WorkerPath,(Join-Path $PSScriptRoot 'fixtures/NeurocleFakeBinding.cs.txt'),(Join-Path $PSScriptRoot 'fixtures/NeurocleFakeFlowchartBinding.cs.txt'))
if($SdkRoot){$taskArguments+=$SdkRoot}
& $fixture @taskArguments
if($LASTEXITCODE -ne 0){throw 'Neurocle service tests failed'}
