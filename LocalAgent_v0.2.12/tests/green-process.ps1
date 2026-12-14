# Optional parameters; without them the legacy defaults apply (Cognex 4.0 Studio, system temp folder).
#   -StudioPath : Cognex Deep Learning Studio folder with the ViDi.NET*.dll references,
#                 e.g. 'C:\Program Files\Cognex\VisionPro Deep Learning\4.2\Cognex Deep Learning Studio'.
#   -ScratchRoot: folder for the build output and the fixture's own temp files (the fixture uses Path.GetTempPath()).
param(
  [string]$StudioPath = 'C:\Program Files\Cognex\VisionPro Deep Learning\4.0\Cognex Deep Learning Studio',
  [string]$ScratchRoot = ''
)
$ErrorActionPreference = 'Stop'
$taskStudio = [IO.Path]::GetFullPath($StudioPath)
$taskScratch = if ($ScratchRoot) { [IO.Path]::GetFullPath($ScratchRoot) } else { [IO.Path]::GetTempPath() }
$taskStage = Join-Path $taskScratch ('VisionQC-pipe-build-' + [guid]::NewGuid().ToString('N'))
$taskDlls = @('ViDi.NET','ViDi.NET.Base','ViDi.NET.Common','ViDi.NET.Interfaces','ViDi.NET.Local')
foreach ($taskDll in $taskDlls) {
  if (!(Test-Path -LiteralPath (Join-Path $taskStudio ($taskDll + '.dll')) -PathType Leaf)) { throw "Cognex Studio DLL not found: $taskDll.dll in $taskStudio (use -StudioPath)" }
}
New-Item -ItemType Directory -Path $taskStage -Force | Out-Null
$taskVsWhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$taskCompiler = & $taskVsWhere -latest -products * -requires Microsoft.Component.MSBuild -find 'MSBuild\Current\Bin\Roslyn\csc.exe' | Select-Object -First 1
$taskReferences = @('System.Core.dll','System.Drawing.dll','System.Web.Extensions.dll') | ForEach-Object { '/r:' + $_ }
$taskReferences += '/r:' + (Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies\Microsoft\Framework\.NETFramework\v4.8\Facades\netstandard.dll')
foreach ($taskDll in $taskDlls) {
  $taskReferences += '/r:' + (Join-Path $taskStudio ($taskDll + '.dll'))
  Copy-Item -LiteralPath (Join-Path $taskStudio ($taskDll + '.dll')) -Destination $taskStage
}
Write-Output "Green process tests | Studio=$taskStudio | Scratch=$taskStage"
$taskTarget = Join-Path $taskStage 'GreenProcessTests.exe'
$taskSources = @('../Services/AgentDiagnostics.cs','../Services/InspectionPower.cs','../Services/GreenProcessHost.cs','../Services/GreenProcessProtocol.cs','../Engine/Models.cs','../Domain/NamingProfile.cs','fixtures/GreenProcessTests.cs') | ForEach-Object { Join-Path $PSScriptRoot $_ }
& $taskCompiler /nologo /target:exe /platform:x64 /langversion:7.3 ("/out:$taskTarget") $taskReferences $taskSources
if ($LASTEXITCODE -ne 0) { throw 'Green process test compilation failed' }
# With -ScratchRoot the fixture's temp home goes there too; the caller's TEMP/TMP are restored afterwards.
$taskTemp = $env:TEMP; $taskTmp = $env:TMP
try {
  if ($ScratchRoot) { $env:TEMP = $taskStage; $env:TMP = $taskStage }
  & $taskTarget
  if ($LASTEXITCODE -ne 0) { throw 'Green process tests failed' }
}
finally { $env:TEMP = $taskTemp; $env:TMP = $taskTmp }
