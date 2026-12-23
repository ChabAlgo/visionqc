param([Parameter(Mandatory=$true)][string]$Agent)
$ErrorActionPreference='Stop'
$Agent=(Resolve-Path $Agent).Path
$root=Split-Path $Agent
$env:PATH="$root\x64;$root;$env:PATH"
[void][Reflection.Assembly]::LoadFrom("$root\System.Data.SQLite.dll")
$assembly=[Reflection.Assembly]::LoadFrom($Agent)
$type=$assembly.GetType('VisionQC.LocalAgent.Persistence.SqliteRunStore',$true)
$flags=[Reflection.BindingFlags]'NonPublic,Instance,Static,Public'
$tmp=New-Item -ItemType Directory (Join-Path ([IO.Path]::GetTempPath()) ("vq-runtime-"+[Guid]::NewGuid()))
function New-TestStore([string]$path) {
  [Activator]::CreateInstance($type,$flags,$null,@($path),$null)
}
function Invoke-TestSql([string]$file,[string]$sql) {
  $db=New-Object System.Data.SQLite.SQLiteConnection("Data Source=$tmp\$file.db;Version=3;Foreign Keys=True;")
  $db.Open()
  try {
    $cmd=$db.CreateCommand()
    $cmd.CommandText=$sql
    [void]$cmd.Parameters.AddWithValue('@id',$id)
    [void]$cmd.ExecuteNonQuery()
  } finally {$cmd.Dispose();$db.Dispose()}
}
$src=New-TestStore "$tmp\pending.db"
$dst=New-TestStore "$tmp\history.db"
try {
  $session=$type.GetMethod("Start",$flags).Invoke($src,[object[]]@( $null ))
  $id=$session.GetType().GetField("RunId",$flags).GetValue($session)
  $path="$tmp\rows.jsonl"
  [IO.File]::WriteAllLines($path,[string[]]@('{"ordinal":1}','{"ordinal":2}'))
  $sha=[Security.Cryptography.SHA256]::Create()
  $digest=$sha.ComputeHash([IO.File]::ReadAllBytes($path))
  $sha.Dispose()
  $append=$type.GetMethod("AppendRuntimeLog",$flags)
  $blocked=$false
  try {$append.Invoke($null,@($session,$path,[byte[]]@(1,2),2))} catch {$blocked=$true}
  if(!$blocked){throw 'incorrect digest accepted'}
  $blocked=$false
  try {$append.Invoke($null,@($session,$path,$digest,3))} catch {$blocked=$true}
  if(!$blocked){throw 'incorrect count accepted'}
  $count=$append.Invoke($null,@($session,$path,$digest,2))
  if($count -ne 2){throw 'stage count'}
  $type.GetMethod("Complete",$flags).Invoke($src,@($session,"completed",""))
  Invoke-TestSql pending @"
INSERT INTO images(run_id,sequence_no,inspected_at_utc) VALUES(@id,1,'t1'),(@id,2,'t2');
INSERT INTO tool_results(run_id,image_id,tool_name,score) SELECT run_id,image_id,'Red',sequence_no*0.1 FROM images;
UPDATE runs SET record_count=2 WHERE run_id=@id;
"@
  $read=$type.GetMethod("RuntimeRows",$flags)
  if($read.Invoke($dst,@($id,0)).Length -ne 0){throw 'premature persistence'}
  $copy=$type.GetMethod("CopyCompletedRunFrom",$flags)
  # Exercise the actual decision methods without starting GPU detection, network or production stores.
  $serverType=$assembly.GetType('VisionQC.LocalAgent.AgentServer',$true)
  $server=[Runtime.Serialization.FormatterServices]::GetUninitializedObject($serverType)
  function Set-TestField($name,$value) { $serverType.GetField($name,$flags).SetValue($server,$value) }
  Set-TestField _sync (New-Object object)
  Set-TestField _historyWriteSync (New-Object object)
  Set-TestField _state ($serverType.GetMethod('NewIdleState',$flags).Invoke($null,$null))
  Set-TestField _json ([Activator]::CreateInstance($serverType.GetField('_json',$flags).FieldType))
  $workspace="$tmp\model.vrws"
  [IO.File]::WriteAllText($workspace,'A')
  $stamp=$serverType.GetMethod('RuntimeFingerprint',$flags).Invoke($null,@($workspace))
  if(!$stamp){throw 'missing fingerprint'}
  $plan=[Activator]::CreateInstance($assembly.GetType('VisionQC.LocalAgent.AgentStartRequest'))
  $plan.mode='green'
  $plan.positions=[Activator]::CreateInstance($plan.GetType().GetProperty('positions').PropertyType)
  $position=[Activator]::CreateInstance($assembly.GetType('VisionQC.LocalAgent.AgentPositionRequest'))
  $position.enabled=$true
  $position.key='P'
  $position.greenWorkspacePath=$workspace
  $position.greenStreamName='S'
  $plan.positions.Add($position)
  $selection=@{position='P';kind='green';workspacePath=$workspace;stream='s';fingerprint=$stamp;fields=@(@{path='Inspect';type='RedStandard';metric='count'})}
  $plan.runtimeLogJson=ConvertTo-Json -InputObject @($selection) -Depth 5 -Compress
  $check=$serverType.GetMethod('CheckRuntimePlan',$flags)
  $check.Invoke($server,@($plan))
  $mtime=[IO.File]::GetLastWriteTimeUtc($workspace)
  [IO.File]::WriteAllText($workspace,'B')
  [IO.File]::SetLastWriteTimeUtc($workspace,$mtime)
  $blocked=$false
  try {$check.Invoke($server,@($plan))} catch {$blocked=$_.Exception.GetBaseException() -is [IO.InvalidDataException]}
  if(!$blocked){throw 'workspace replacement accepted'}
  'PASS Stream case and workspace replacement with identical timestamp and length'
  Set-TestField _simulationStore $src
  Set-TestField _historyStore $dst
  Set-TestField _lastSimulationRunId $id
  Set-TestField _simulationHistoryDecision 'pending'
  Set-TestField _runtimeLogRows 2
  $decide=$serverType.GetMethod('DecideSimulationHistory',$flags)
  $decline=$decide.Invoke($server,@([string](@{runId=$id;decision='discard'}|ConvertTo-Json)))
  if(!$decline.ok -or $decline.historyDecision -ne 'declined' -or $read.Invoke($dst,@($id,0)).Length){throw 'discard persisted data'}
  $blocked=$false
  try {$copy.Invoke($dst,@("$tmp\pending.db",$id,$null,2,$true))} catch {$blocked=$_.Exception.GetBaseException() -is [IO.InvalidDataException]}
  if(!$blocked -or $read.Invoke($dst,@($id,0)).Length){throw 'verifyOnly restored missing history'}
  $copy.Invoke($dst,@("$tmp\pending.db",$id,"baseline",2,$false))
  foreach($n in 1..2){$copy.Invoke($dst,@("$tmp\pending.db",$id,$null,2,$false))}
  if($read.Invoke($dst,@($id,0)).Length -ne 2 -or $read.Invoke($dst,@($id,1))[0] -ne '{"ordinal":2}'){throw 'invalid replay'}
  $saveBody=[string](@{runId=$id;decision='save'}|ConvertTo-Json)
  if($decide.Invoke($server,@($saveBody)).historyDecision -ne 'saved'){throw 'save after decline failed'}
  function Assert-ReplayRejected([string]$reason) {
    $rejected=$false
    try {[void]$decide.Invoke($server,@($saveBody))} catch {$rejected=$_.Exception.GetBaseException() -is [IO.InvalidDataException]}
    if(!$rejected){throw "saved shortcut accepted $reason"}
  }
  Invoke-TestSql history 'INSERT INTO tool_results(run_id,image_id,tool_name,score) SELECT run_id,image_id,tool_name,score FROM tool_results WHERE run_id=@id LIMIT 1'
  Assert-ReplayRejected 'duplicate tool'
  Invoke-TestSql history 'DELETE FROM tool_results WHERE tool_result_id=(SELECT MAX(tool_result_id) FROM tool_results WHERE run_id=@id)'
  Invoke-TestSql history 'UPDATE tool_results SET image_id=1 WHERE run_id=@id AND image_id=3'
  Assert-ReplayRejected 'cross-run image'
  Invoke-TestSql history 'UPDATE tool_results SET image_id=3 WHERE run_id=@id AND image_id=1'
  if(!$decide.Invoke($server,@($saveBody)).ok){throw 'valid saved replay failed'}
  $swap='UPDATE tool_results SET image_id=7-image_id WHERE run_id=@id'
  Invoke-TestSql history $swap
  $blocked=$false
  try {$copy.Invoke($dst,@("$tmp\pending.db",$id,$null,2,$true))} catch {$blocked=$_.Exception.GetBaseException() -is [IO.InvalidDataException]}
  if(!$blocked){throw 'swapped references accepted'}
  Invoke-TestSql history $swap
  $copy.Invoke($dst,@("$tmp\pending.db",$id,$null,2,$true))
  Invoke-TestSql history 'DELETE FROM runtime_log WHERE run_id=@id AND row_no=2'
  $blocked=$false
  try {$copy.Invoke($dst,@("$tmp\pending.db",$id,$null,2,$false))} catch {$blocked=$true}
  if(!$blocked){throw 'incomplete duplicate accepted'}
  Assert-ReplayRejected 'missing log row'
  $normal=$type.GetMethod("Start",$flags).Invoke($src,[object[]]@( $null ))
  $normalId=$normal.GetType().GetField("RunId",$flags).GetValue($normal)
  $type.GetMethod("Complete",$flags).Invoke($src,@($normal,"completed",""))
  $copy.Invoke($dst,@("$tmp\pending.db",$normalId,$null,-1,$false))
  if($read.Invoke($dst,@($normalId,0)).Length -ne 0){throw 'log leaked into legacy run'}
  $zero=$type.GetMethod("Start",$flags).Invoke($src,[object[]]@( $null ))
  [IO.File]::WriteAllBytes($path,[byte[]]@())
  $sha=[Security.Cryptography.SHA256]::Create()
  $emptyDigest=$sha.ComputeHash([byte[]]@())
  $sha.Dispose()
  if($append.Invoke($null,@($zero,$path,$emptyDigest,0)) -ne 0){throw 'zero rows'}
  $type.GetMethod("Complete",$flags).Invoke($src,@($zero,"completed",""))
  $zeroId=$zero.GetType().GetField("RunId",$flags).GetValue($zero)
  $copy.Invoke($dst,@("$tmp\pending.db",$zeroId,$null,0,$false))
  $ns='VisionQC.LocalAgent.Services.RuntimeLog'
  $slotType=$assembly.GetType($ns+'Slot',$true)
  $slot=[Activator]::CreateInstance($slotType)
  $slot.Kind='green';$slot.Key='P';$slot.WorkspacePath='C:/test.vrws';$slot.Stream='s'
  $slots=[Array]::CreateInstance($slotType,1);$slots[0]=$slot
  $json='[{"kind":"green","position":"P","workspacePath":"C:/test.vrws","stream":"s","fields":[{"path":"Inspect","type":"RedStandard","metric":"count"}]}]'
  $binding=$assembly.GetType($ns+'Binding').GetMethod('Create',$flags).Invoke($null,@($json,$slots,$false))
  $sinkType=$assembly.GetType($ns+'Sink')
  $header=[Collections.Generic.List[string]]::new();$header.Add('file')
  $sink=[Activator]::CreateInstance($sinkType,$flags,$null,@($binding,"$tmp\bridge","run",$null,100,$false,$header,$null),$null)
  try {
    $row=[Activator]::CreateInstance($assembly.GetType($ns+'Row'))
    $row.Ordinal=1;$row.Position='P';$row.SlotKey='P';$row.SourcePath='한글.jpg';$row.Time=[DateTime]::Now;$row.BaseValues=$header
    $sinkType.GetMethod('Write',$flags).Invoke($sink,@($row))
    $sinkType.GetMethod('Complete',$flags).Invoke($sink,$null)
    $log=$sinkType.GetProperty('JsonlPath',$flags).GetValue($sink)
    $hash=$sinkType.GetProperty('Digest',$flags).GetValue($sink)
  } finally {$sink.Dispose()}
  $request=[Activator]::CreateInstance($assembly.GetType('VisionQC.LocalAgent.AgentStartRequest'))
  $request.runtimeLogJson=$json
  $serverType.GetMethod('StartSimulationHistory',$flags).Invoke($server,@($request))
  $bridgeId=$serverType.GetField('_lastSimulationRunId',$flags).GetValue($server)
  $serverType.GetMethod('StageRuntimeLog',$flags).Invoke($server,@($request,$log,$null,$hash,1))
  $serverType.GetMethod('CompleteSimulationHistory',$flags).Invoke($server,@('completed',''))
  $saved=$decide.Invoke($server,@([string](@{runId=$bridgeId;decision='save'}|ConvertTo-Json)))
  if(!$saved.ok -or $read.Invoke($dst,@($bridgeId,0))[0] -cne [IO.File]::ReadAllText($log).TrimEnd()){throw 'bridge mismatch'}
  'PASS actual sink -> StageRuntimeLog -> Complete -> save -> SQLite readback'
  $serverType.GetMethod('StartSimulationHistory',$flags).Invoke($server,@($request))
  $mid=$serverType.GetField('_lastSimulationRunId',$flags).GetValue($server)
  $serverType.GetMethod('CompleteSimulationHistory',$flags).Invoke($server,@('completed',''))
  "probe: decision with missing stage = "+$serverType.GetField('_simulationHistoryDecision',$flags).GetValue($server)
  $missingSave=$decide.Invoke($server,@([string](@{runId=$mid;decision='save'}|ConvertTo-Json)))
  if($missingSave.ok -or $serverType.GetField('_simulationHistoryDecision',$flags).GetValue($server)){throw 'missing stage saved'}
  $serverType.GetMethod('StartSimulationHistory',$flags).Invoke($server,@($request))
  $emptyId=$serverType.GetField('_lastSimulationRunId',$flags).GetValue($server)
  $serverType.GetMethod('StageRuntimeLog',$flags).Invoke($server,@($request,$path,$null,$emptyDigest,0))
  $serverType.GetMethod('CompleteSimulationHistory',$flags).Invoke($server,@('completed',''))
  if(!$decide.Invoke($server,@([string](@{runId=$emptyId;decision='save'}|ConvertTo-Json))).ok){throw 'valid zero blocked'}
  $legacy=[Activator]::CreateInstance($assembly.GetType('VisionQC.LocalAgent.AgentStartRequest'))
  $serverType.GetMethod('StartSimulationHistory',$flags).Invoke($server,@($legacy))
  $legacyId=$serverType.GetField('_lastSimulationRunId',$flags).GetValue($server)
  if($serverType.GetField('_runtimeLogRows',$flags).GetValue($server) -ne -1){throw 'legacy state'}
  $serverType.GetMethod('CompleteSimulationHistory',$flags).Invoke($server,@('completed',''))
  if(!$decide.Invoke($server,@([string](@{runId=$legacyId;decision='save'}|ConvertTo-Json))).ok){throw 'legacy save'}
  $bad=$type.GetMethod("Start",$flags).Invoke($src,[object[]]@( $null ))
  $badId=$bad.GetType().GetField("RunId",$flags).GetValue($bad)
  Set-TestField _simulationHistorySession $bad
  Set-TestField _simulationNeedsHistoryChoice $true
  Set-TestField _lastSimulationRunId $badId
  Set-TestField _runtimeLogRows 0
  $req=[Activator]::CreateInstance($assembly.GetType('VisionQC.LocalAgent.AgentStartRequest'))
  $req.runtimeLogJson='[]'
  # Suppress only the duplicate diagnostic broadcast in this headless fixture.
  Set-TestField _lastAgentLogKey 'WARN|추가 기록 실패 · 이력 저장 보류 · injected'
  Set-TestField _lastAgentLogUtc ([DateTime]::MaxValue)
  $serverType.GetMethod('StageRuntimeLog',$flags).Invoke($server,@($req,$null,'injected',$null,1))
  $serverType.GetMethod('CompleteSimulationHistory',$flags).Invoke($server,@('completed',''))
  $refused=$decide.Invoke($server,@([string](@{runId=$badId;decision='save'}|ConvertTo-Json)))
  if($refused.ok -or !$serverType.GetField('_simulationHistoryWriteFailed',$flags).GetValue($server) -or $serverType.GetField('_simulationHistorySession',$flags).GetValue($server)){throw 'failed staging allowed save'}
  Invoke-TestSql pending 'DROP TABLE runtime_log'
  $copy.Invoke($dst,@("$tmp\pending.db",$legacyId,'old-schema',-1,$false))
  'PASS legacy disabled, old schema, saved shortcut, duplicate tool, cross-run image, zero rows, discard, verifyOnly, failed staging, digest, count rollback, stage, pre-save isolation, offset, swapped references, save, replay, pagination, tamper rejection, subsequent legacy run'
} finally {
  $src.Dispose()
  $dst.Dispose()
  [System.Data.SQLite.SQLiteConnection]::ClearAllPools()
  [GC]::Collect();[GC]::WaitForPendingFinalizers()
  if($tmp.Parent.FullName -eq (Get-Item ([IO.Path]::GetTempPath())).FullName.TrimEnd('\') -and $tmp.Name -match '^vq-runtime-[0-9a-f-]{36}$'){Remove-Item -LiteralPath $tmp.FullName -Recurse -Force}
}
