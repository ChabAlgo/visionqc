# SDK interfaces are simulated. Real-model parity needs a workspace, license and device.
$ErrorActionPreference = 'Stop'
$taskStage = Join-Path ([IO.Path]::GetTempPath()) ('VisionQC-runtime-log-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskStage | Out-Null
$taskCompiler = & (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe') -latest -products * -requires Microsoft.Component.MSBuild -find 'MSBuild\Current\Bin\Roslyn\csc.exe' | Select-Object -First 1
$taskStudio = $env:COGNEX_VPDL_DLL_DIR
if ([string]::IsNullOrWhiteSpace($taskStudio)) { $taskStudio = 'C:\Program Files\Cognex\VisionPro Deep Learning\4.2\Cognex Deep Learning Studio' }
$taskReferences = @('System.Core.dll','System.Drawing.dll','System.Web.Extensions.dll','Microsoft.CSharp.dll') | ForEach-Object { '/r:' + $_ }
$taskReferences += '/r:' + (Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies\Microsoft\Framework\.NETFramework\v4.8\Facades\netstandard.dll')
foreach ($taskDll in @('ViDi.NET','ViDi.NET.Base','ViDi.NET.Common','ViDi.NET.Interfaces')) {
  $taskReferences += '/r:' + (Join-Path $taskStudio ($taskDll + '.dll'))
  Copy-Item -LiteralPath (Join-Path $taskStudio ($taskDll + '.dll')) -Destination $taskStage
}
$taskTarget = Join-Path $taskStage 'RuntimeLogTests.exe'
$taskSources = @('../Services/RuntimeLog.cs','../Services/RuntimeLogCapture.cs','../Services/ResultCsv.cs','../Services/PartitionedCsvWriter.cs','fixtures/RuntimeLogTests.cs') | ForEach-Object { Join-Path $PSScriptRoot $_ }
& $taskCompiler /nologo /target:exe /platform:x64 /langversion:7.3 ("/out:$taskTarget") $taskReferences $taskSources
if ($LASTEXITCODE -ne 0) { throw 'Runtime log test compilation failed' }
& $taskTarget (Join-Path $taskStage 'output')
if ($LASTEXITCODE -ne 0) { throw 'Runtime log tests failed' }
