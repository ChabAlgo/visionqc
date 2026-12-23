# VisionQC Local Agent API 현행 명세

Web 4.8.31 · Agent 1.4.31 · main 7744cbb · 2026-12-18

[요구·검수 표](#요구검수-표) · [요청 자료형](LocalAgent_v0.2.12/AgentDtos.cs) · [분석](LocalAgent_v0.2.12/Services/AnalysisService.cs) · [이력](LocalAgent_v0.2.12/Services/HistoryService.cs) · [Neurocle](LocalAgent_v0.2.12/Services/NeurocleService.cs)

## 적용 범위

- 사용자 요청에 따라 현행 구현을 역추적했다. 기존 v0.2.3 요약과 초안보다 현재 소스의 처리 분기를 우선했다. 제품 동작과 공개 인터페이스 변경은 없다. 입력과 응답은 주요 필드 중심이며 전체 선택 필드는 연결한 자료형과 처리 함수에서 확인한다.
- 기준은 [AgentServer](LocalAgent_v0.2.12/AgentServer.cs)의 고정 분기 65개와 별도 GET 이벤트 스트림이다. [Core](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs)는 표의 C 열에서 분기 존재 여부를 구분한다. 공통은 동일 경로를 처리한다는 뜻이다. 동작 일치까지 보장하지 않는다. Core의 simulation/state와 최초 이벤트는 IdleState, stop은 유휴 상태를 돌려준다. 병렬 경로는 Worker 간 내부용, pick/file과 pick/folder는 동기 호환용이다.
- 기본 주소 `http://127.0.0.1:17891`. 표의 메서드는 호출 권장 방식이다. Web POST는 JSON 문자열을 UTF-8 text/plain으로 보낼 수 있다. 일반 switch는 메서드를 강제하지 않는다. 일반 API의 ok는 성공 여부, SimulationState 내부 ok는 양품 수다. 허용되지 않은 Origin은 403, OPTIONS는 사전 요청, 미등록 경로는 404, 처리되지 않은 예외는 500 응답을 시도한다. VPDL 서버에서 Content-Length가 잘못되거나 128 MiB를 초과하면 연결이 닫힐 수 있다. HTTP 200에서도 ok=false, busy, error와 작업 상태를 확인한다.
- 취소 항목이 없는 행은 전용 취소 경로를 확인하지 못했다. 연결 종료나 취소 접수만으로 작업 중단·파일 복구를 가정하지 않는다. 삭제·정리·종료는 운영 데이터로 검수하지 않는다.

### 서버별 위임과 데이터 보호

- 09~13은 VPDL의 [래퍼](LocalAgent_v0.2.12/AgentServer.cs#L1550)와 Core가 같은 [PickerService](LocalAgent_v0.2.12/Services/PickerService.cs#L25)의 Start, Status, PickFolder, PickFile, Cancel로 연결된다. 비동기 상태 조회는 두 ID가 모두 일치해야 한다. 비동기 취소 시 requestId 생략이 가능하므로 같은 창의 후속 요청을 잘못 취소하지 않도록 두 ID를 보낸다. multiple은 폴더 또는 csv/result 파일 선택에만 적용된다.
- 47·55는 양쪽 모두 HistoryService의 [ImportBrowserRows](LocalAgent_v0.2.12/Services/HistoryService.cs#L89)와 [DeleteAll](LocalAgent_v0.2.12/Services/HistoryService.cs#L163)을 호출한다. 삭제는 confirm을 Trim한 뒤 대소문자를 구분하며 CSV 이력 저장 중이면 거절한다. [VPDL 래퍼](LocalAgent_v0.2.12/AgentServer.cs#L458)는 시뮬레이션 실행·이력 기록 중에도 차단한다.
- 23은 [SaveHistory](LocalAgent_v0.2.12/Services/NeurocleService.cs#L177)에서 유효한 실행 건의 decision 누락·오타도 저장으로 이어질 수 있다. 39는 [Clean](LocalAgent_v0.2.12/Services/LogMaintenance.cs#L166)에서 계획의 존재·일치·만료를 확인한다.

## 호출 순서와 공통 형식

1. **VPDL** — status → vpdl/versions → 필요 시 vpdl/select 후 재접속 → workspace/inspect → runtime/preload → simulation/start. S는 AgentStartRequest로 mode, positions, green/blue/integrated 옵션, namingProfile, outputRoot 등을 담는다. events의 첫 status와 progress, completed, stopped, error는 실행 상태를 전달하고 analysis는 records와 state 등을 보낸다. VPDL의 log는 time, level, message, state를 포함한다. 끊기면 simulation/state와 results로 재확인한다. 완료한 runId의 history-decision을 처리한 뒤 다음 실행을 시작한다.
2. **Neurocle** — N은 NeurocleService.Config로 positions와 각 models, 장치 설정 device·deviceIndex, parallelism, namingProfile 등을 담는다. load → status에서 ready 확인 → 같은 설정으로 start → status에서 stage와 runId 확인 → analysis 또는 save-history. decision은 명시적으로 save 또는 discard만 보낸다.
3. **분석** — I는 analysisId(GUID N)다. A는 analysis/status로 추적하는 작업 상태다. running이 끝난 뒤 completed와 error를 확인하고 result를 읽는다. 데이터 조회도 준비 전에는 page 대신 작업 상태나 busy가 올 수 있다. 일반 작업은 analysis/cancel로 중단을 요청한다. export의 kind는 all, score, misses, selection, tool-ng이며 tool-ng에는 position과 tool이 필요하다. independent=true이면 E(독립 저장 상태, running·completed·error·result)를 받아 exportId로 analysis/export/status와 analysis/export/cancel을 쓴다. 이력 내보내기는 별도 jobId를 쓴다.
4. **단일 이미지 저장** — pick/start에 kind=save-image와 suggestedName을 보낸다. 같은 clientId와 requestId로 pick/status를 조회하고 취소·오류 시 중단한다. 선택 성공 시 image/copy-single에 원본과 목적지 절대 경로를 보낸다. overwrite=true는 덮어쓰기 승인 후에만 사용한다. [파일 처리](LocalAgent_v0.2.12/Services/ExportSupport.cs#L86)는 임시 파일을 거쳐 교체하거나 이동한다.

5. **실제 NG 갱신** — [StageActualNg](LocalAgent_v0.2.12/Persistence/AnalysisProjection.cs#L354)는 같은 batchId(GUID N, 하이픈 없는 32자리)로 action을 begin → append → commit 순서로 받는다. 누락·미지원 action은 오류다. begin은 이전 임시 입력을 대체하며 append와 commit은 현재 배치만 허용한다. append의 각 항목에는 cell과 position이 필요하다. commit은 기존 실제 NG를 임시 목록으로 교체하므로 빈 배치 확정 시에도 기존 값이 지워진다.

**경로·정리 주의** — 48은 Path.IsPathRooted 확인 후 GetFullPath로 변환한다. Windows의 `C:foo` 같은 드라이브 상대 경로까지 거절하는 검사는 아니다. 39는 대기 작업이 생기거나 파일 접근이 실패하면 일부를 건너뛴다. 사용한 계획은 폐기되므로 재시도 전에 대상을 다시 확인한다.

## 요구·검수 표

행 번호 NN은 REQ-NN과 VER-NN의 공통 키다. 입력으로 호출해 정상 출력을 확인한 뒤 경계·취소 조건을 별도로 검사한다. 마지막 열은 경로 문자열이 등장하는 시험 소스 예시이며 통과 증거와 구분한다. ‘동적’은 경로 일부를 비교하는 모의 시험이다. 36은 공통 모의 분기이며 status 단독 검증은 미확인이다. ‘수동’은 직접 경로가 검색되지 않은 검수 항목이다. V와 C의 숫자는 각 서버 소스 줄이다. C의 불가는 VpdlUnavailable, 없음은 switch 미등록이다. —는 요청 본문 없음이다.



### 상태와 런타임

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|01|GET /api/status|BuildStatus [272](LocalAgent_v0.2.12/AgentServer.cs#L272) / [162](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L162)|—|agentVersion, analysisApiVersion, 라이선스·GPU·실행 상태|연결 성공과 검사 준비 구분|[analysis-native-lifecycle.mjs:30](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L30)|
|02|GET /api/vpdl/versions|BuildVpdlVersions [275](LocalAgent_v0.2.12/AgentServer.cs#L275) / [163](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L163)|—|activeApiVersion, selectedApiVersion, available[]|workerInstalled도 확인|수동|
|03|POST /api/vpdl/select|SelectVpdlWorker [278](LocalAgent_v0.2.12/AgentServer.cs#L278) / [164](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L164)|apiVersion 또는 version|전환 시 restarting, selectedApiVersion, selectedVpdlVersion. VPDL 동일 버전은 restarted=false, activeApiVersion|미설치·실행·사전 로드 중 거절, 전환 후 상태 재조회|[browser-regression.spec.mjs:110](tests/browser-regression.spec.mjs#L110)|
|04|POST /api/runtime/check|RuntimeCheck [281](LocalAgent_v0.2.12/AgentServer.cs#L281) / 불가 [165](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L165)|{}|license, gpu 및 busy/preloaded/deferred 분기|deferred이면 라이선스 검증 미완료|[green-native-smoke.mjs:85](LocalAgent_v0.2.12/tests/green-native-smoke.mjs#L85)|
|05|POST /api/runtime/preload|PreloadRuntime [284](LocalAgent_v0.2.12/AgentServer.cs#L284) / 불가 [166](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L166)|S|token, signature, items|실패한 설정으로 시작 금지|[analysis-native-lifecycle.mjs:38](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L38)|
|06|POST /api/parallel/progress|ReceiveParallelWorkerProgress [287](LocalAgent_v0.2.12/AgentServer.cs#L287) / 없음|token, positionKey, progress|진행 반영 ok|내부용, 토큰·대상 불일치 거절|수동|
|07|POST /api/parallel/configure|ConfigureParallelWorkerForwarding [290](LocalAgent_v0.2.12/AgentServer.cs#L290) / 없음|coordinatorUrl, token, positionKey|전달 설정 ok|내부용, URL·토큰 공백 실패|수동|
|08|POST /api/workspace/inspect|InspectWorkspace [293](LocalAgent_v0.2.12/AgentServer.cs#L293) / 불가 [167](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L167)|path, useGpu, gpuDevices|WorkspaceInspectionResponse 구조 정보|파일·런타임 오류 확인|[green-native-smoke.mjs:92](LocalAgent_v0.2.12/tests/green-native-smoke.mjs#L92)|

### 선택과 미리보기

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|09|POST /api/pick/start|StartPicker [296](LocalAgent_v0.2.12/AgentServer.cs#L296) / [174](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L174)|clientId, requestId, kind, initialPath, fileType, multiple, suggestedName|pending, requestId|clientId 필수, requestId 생략 시 자동 생성, kind 기본 folder. file/folder/save-image 외 거절 → pick/cancel|[neurocle-browser.spec.mjs:16](tests/neurocle-browser.spec.mjs#L16)|
|10|POST /api/pick/status|PickerStatus [299](LocalAgent_v0.2.12/AgentServer.cs#L299) / [175](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L175)|clientId, requestId|pending, 완료 시 path, paths, overwrite, cancelled, error|다른 세션·요청 거절, 취소 시 복사 금지|수동|
|11|POST /api/pick/folder|PickFolder [302](LocalAgent_v0.2.12/AgentServer.cs#L302) / [176](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L176)|initialPath, clientId|ok, path|사용자 취소와 선택 구분|수동|
|12|POST /api/pick/file|PickFile [305](LocalAgent_v0.2.12/AgentServer.cs#L305) / [177](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L177)|initialPath, clientId, fileType|ok, path|사용자 취소와 선택 구분|수동|
|13|POST /api/pick/cancel|CancelPicker [308](LocalAgent_v0.2.12/AgentServer.cs#L308) / [178](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L178)|clientId, requestId|ok, cancelled|다른 세션에 영향 없는지 확인|수동|
|14|POST /api/blue/fallback/preview|PreviewBlueFallback [311](LocalAgent_v0.2.12/AgentServer.cs#L311) / 불가 [168](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L168)|sampleImagePath, cropWidth/Height, fallbackShiftX/Y, previewRoiX/Y/W/H|original, crop, roi 데이터 URL|없는 샘플 거절|[ui-release-simulation.spec.mjs:80](tests/ui-release-simulation.spec.mjs#L80)|
|15|POST /api/naming/preview|PreviewNamingProfile [314](LocalAgent_v0.2.12/AgentServer.cs#L314) / [179](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L179)|fileNames, profile|NamingPreviewResponse 해석 결과|VPDL 서버는 앞 200개로 제한|[core-smoke.mjs:50](LocalAgent_v0.2.12/tests/core-smoke.mjs#L50)|
|16|POST /api/image/preview|PreviewImage [317](LocalAgent_v0.2.12/AgentServer.cs#L317) / [180](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L180)|imagePath, maxDimension|dataUrl 축소 이미지|읽기 실패 시 error|[v4714-browser.spec.mjs:48](tests/v4714-browser.spec.mjs#L48)|

### Neurocle

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|17|GET /api/neurocle/status|_neurocle.Status [320](LocalAgent_v0.2.12/AgentServer.cs#L320) / [181](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L181)|—|stage, busy, ready, jobId, runId, errorKind|ok만으로 완료 판단 금지|수동|
|18|POST /api/neurocle/load|NeurocleRequest [321](LocalAgent_v0.2.12/AgentServer.cs#L321) / [182](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L182)|N|jobId, busy → status|구성 오류·진행 중 거절 → neurocle/stop|[neurocle-browser.spec.mjs:17](tests/neurocle-browser.spec.mjs#L17)|
|19|POST /api/neurocle/start|NeurocleRequest [322](LocalAgent_v0.2.12/AgentServer.cs#L322) / [183](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L183)|N|jobId, busy → status|로드 서명 불일치 거절 → neurocle/stop|[neurocle-browser.spec.mjs:23](tests/neurocle-browser.spec.mjs#L23)|
|20|POST /api/neurocle/stop|_neurocle.Stop [323](LocalAgent_v0.2.12/AgentServer.cs#L323) / [184](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L184)|{}|ok 취소 요청|status에서 종료 확인|[neurocle-browser.spec.mjs:24](tests/neurocle-browser.spec.mjs#L24)|
|21|POST /api/neurocle/unload|_neurocle.Unload [324](LocalAgent_v0.2.12/AgentServer.cs#L324) / [185](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L185)|{}|ok, 이후 idle|_busy일 때 거절. status.busy에는 이력 저장도 포함되지만 저장만 진행 중이면 해제 가능. 저장 중 호출과 idle 전환 검수|수동|
|22|POST /api/neurocle/analysis|_neurocle.Bind [325](LocalAgent_v0.2.12/AgentServer.cs#L325) / [186](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L186)|runId|분석 연결 상태|현재 결과 ID 불일치 거절|[neurocle-browser.spec.mjs:298](tests/neurocle-browser.spec.mjs#L298)|
|23|POST /api/neurocle/save-history|_neurocle.SaveHistory [326](LocalAgent_v0.2.12/AgentServer.cs#L326) / [187](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L187)|runId, decision|historyDecision saved/discarded|완료된 현재 결과만, discard 외 저장 주의. 저장 뒤 discard는 표시만 discarded로 변경하며 기존 이력 유지|[neurocle-browser.spec.mjs:334](tests/neurocle-browser.spec.mjs#L334)|

### 분석 작업과 내보내기

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|24|POST /api/analysis/import/start|_analysis.StartImport [327](LocalAgent_v0.2.12/AgentServer.cs#L327) / [188](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L188)|filePaths[], fileAssignments, importRequestId, analysisId|A 신규 또는 Position 추가|파일 1~10000, fileAssignments 별도 최대 10000, 요청 ID 지정 시 GUID N → analysis/cancel|[analysis-native-lifecycle.mjs:60](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L60)|
|25|POST /api/analysis/remove-position|_analysis.RemovePosition [328](LocalAgent_v0.2.12/AgentServer.cs#L328) / [189](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L189)|I, position, importRequestId|A 변경 작업|중복 요청 ID와 처리 중 상태 확인 → analysis/cancel|[independent-export-rpc.mjs:49](LocalAgent_v0.2.12/tests/independent-export-rpc.mjs#L49)|
|26|POST /api/analysis/status|_analysis.Status [329](LocalAgent_v0.2.12/AgentServer.cs#L329) / [190](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L190)|I, action 선택|A 진행률·오류·결과|없는 ID 오류. restore는 유휴 상태에서 분석 투영이 있고 미완료 또는 오류이면 처리 재개|[analysis-native-lifecycle.mjs:28](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L28)|
|27|POST /api/analysis/summary|_analysis.Summary [330](LocalAgent_v0.2.12/AgentServer.cs#L330) / [191](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L191)|I, date, dateOffset|summary, runId|분석 갱신 중 재조회|수동|
|28|POST /api/analysis/dashboard|_analysis.Dashboard [331](LocalAgent_v0.2.12/AgentServer.cs#L331) / [192](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L192)|I, positionDefinitions, date, exclusionThreshold|A → result 대시보드|갱신 중 중복 금지 → analysis/cancel|[analysis-native-lifecycle.mjs:50](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L50)|
|29|POST /api/analysis/dates|_analysis.Dates [332](LocalAgent_v0.2.12/AgentServer.cs#L332) / [193](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L193)|I, dateStart, dateAnchor, positions, date, allDates|page 날짜 구간|빈 구간 확인|[image-copy-native.mjs:42](LocalAgent_v0.2.12/tests/image-copy-native.mjs#L42)|
|30|POST /api/analysis/export|_analysis.Export [333](LocalAgent_v0.2.12/AgentServer.cs#L333) / [194](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L194)|I, kind, outputDirectory, maxRows, independent|일반 A 또는 독립 E|양수 행 수 필수, 중복 저장 거절, 아래 취소 구분|[analysis-native-lifecycle.mjs:57](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L57)|
|31|POST /api/analysis/export/status|_analysis.ExportStatus [334](LocalAgent_v0.2.12/AgentServer.cs#L334) / [195](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L195)|exportId, analysisId 선택|E 진행 상태|없는 ID·분석 불일치 오류|[independent-export-rpc.mjs:14](LocalAgent_v0.2.12/tests/independent-export-rpc.mjs#L14)|
|32|POST /api/analysis/export/cancel|_analysis.ExportStatus [335](LocalAgent_v0.2.12/AgentServer.cs#L335) / [196](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L196)|exportId, analysisId 선택|E 취소 요청 후 상태|실행 중에만 취소, 종료 재조회|[independent-export-rpc.mjs:33](LocalAgent_v0.2.12/tests/independent-export-rpc.mjs#L33)|
|33|POST /api/analysis/save-history|_analysis.SaveHistory [336](LocalAgent_v0.2.12/AgentServer.cs#L336) / [197](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L197)|I|A → result.saved, runId|미완료·실행 중 거절 → analysis/cancel|[analysis-native-lifecycle.mjs:63](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L63)|
|34|POST /api/analysis/scores|_analysis.Scores [337](LocalAgent_v0.2.12/AgentServer.cs#L337) / [198](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L198)|I, tool, position, scope, afterScore, afterId, pageSize|page 점수 목록|동점 커서 중복 확인|수동|
|35|POST /api/analysis/tool-images|_analysis.ToolImages [338](LocalAgent_v0.2.12/AgentServer.cs#L338) / [199](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L199)|I, date, position, tool, afterId, pageSize, previous|page 이미지 목록|이전·다음 페이지 경계 확인|[동적 v4817:56](tests/v4817-browser.spec.mjs#L56)|

### 유지관리

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|36|POST /api/maintenance/status|Maintenance [339](LocalAgent_v0.2.12/AgentServer.cs#L339) / [200](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L200)|{}|settings, busy, lastCleanup, lastFreedBytes|정리 가능 여부 확인|[동적 v4817:25](tests/v4817-browser.spec.mjs#L25)|
|37|POST /api/maintenance/settings|Maintenance [340](LocalAgent_v0.2.12/AgentServer.cs#L340) / [201](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L201)|automatic, retentionDays, maxMegabytes|변경 후 상태|1~3650일, 64~102400 MB. 기존 정리 계획 무효화, 작업 중 거절|[동적 v4817:97](tests/v4817-browser.spec.mjs#L97)|
|38|POST /api/maintenance/preview|Maintenance [341](LocalAgent_v0.2.12/AgentServer.cs#L341) / [202](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L202)|{}|planId, 전체 fileCount·totalBytes, 삭제 예정 reclaimableFiles·reclaimableBytes|계획 유효기간 5분, 삭제 전 예정량 확인, 작업 중 거절|[동적 v4817:87](tests/v4817-browser.spec.mjs#L87)|
|39|POST /api/maintenance/clean|Maintenance [342](LocalAgent_v0.2.12/AgentServer.cs#L342) / [203](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L203)|planId|deletedFiles, skippedFiles, freedBytes|만료·불일치 거절. 일부 건너뛰어도 ok=true 가능, skippedFiles 확인 후 preview 재실행|[동적 v4817:90](tests/v4817-browser.spec.mjs#L90)|

### 분석 조회와 갱신

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|40|POST /api/analysis/score-window|_analysis.ScoreWindow [343](LocalAgent_v0.2.12/AgentServer.cs#L343) / [204](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L204)|I, tool, position, scope, excludeOtherToolNg, exclusionThreshold, afterScore, afterId, pageSize, previous|page 점수 구간|역방향 경계 확인|[v481-browser.spec.mjs:35](tests/v481-browser.spec.mjs#L35)|
|41|POST /api/analysis/statistics|_analysis.Statistics [344](LocalAgent_v0.2.12/AgentServer.cs#L344) / [205](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L205)|I, tool, position, scope, excludeOtherToolNg, exclusionThreshold|A → result 통계|갱신 중 중복 금지 → analysis/cancel|[v481-browser.spec.mjs:12](tests/v481-browser.spec.mjs#L12)|
|42|POST /api/analysis/misses|_analysis.Misses [345](LocalAgent_v0.2.12/AgentServer.cs#L345) / [206](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L206)|I, date, position, afterDay, afterCell, pageSize|page 미검 목록|날짜·셀 경계 확인|수동|
|43|POST /api/analysis/actual-ng|_analysis.ActualNg [346](LocalAgent_v0.2.12/AgentServer.cs#L346) / [207](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L207)|I, batchId, action, actualNg[]|analysisId, batchId|action 필수, 요청당 최대 1000개, 미완료 시 busy|[image-copy-native.mjs:38](LocalAgent_v0.2.12/tests/image-copy-native.mjs#L38)|
|44|POST /api/analysis/detail|_analysis.Detail [347](LocalAgent_v0.2.12/AgentServer.cs#L347) / [208](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L208)|I, day, cellId, position, afterId, pageSize|page 셀 상세|빈 결과 확인|[inspection-images-native.mjs:38](LocalAgent_v0.2.12/tests/inspection-images-native.mjs#L38)|
|45|POST /api/analysis/thresholds|_analysis.Thresholds [348](LocalAgent_v0.2.12/AgentServer.cs#L348) / [209](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L209)|I, thresholds[]|A 갱신|null 또는 10000개 초과 오류 → analysis/cancel|[image-copy-native.mjs:33](LocalAgent_v0.2.12/tests/image-copy-native.mjs#L33)|
|46|POST /api/analysis/cancel|_analysis.Cancel [349](LocalAgent_v0.2.12/AgentServer.cs#L349) / [210](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L210)|I|A 취소 요청 후 상태|실행 중만 취소, 종료 상태 재조회|[v481-browser.spec.mjs:314](tests/v481-browser.spec.mjs#L314)|

### 이력과 복사

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|47|POST /api/history/import|ImportHistory [350](LocalAgent_v0.2.12/AgentServer.cs#L350) / [211](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L211)|importId, begin, records[], complete, mode, namingProfile|saved, completed, databasePath|요청당 최대 250행, 시작·종료 순서 확인|[core-smoke.mjs:52](LocalAgent_v0.2.12/tests/core-smoke.mjs#L52)|
|48|POST /api/image/copy-single|_history.CopySingleImage [353](LocalAgent_v0.2.12/AgentServer.cs#L353) / [212](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L212)|sourcePath, targetPath, overwrite|path 저장 경로|완전한 절대 경로 권장, 정규화한 동일 경로 거절, 덮어쓰기 미허용 시 기존 파일 보존|[image-copy-native.mjs:71](LocalAgent_v0.2.12/tests/image-copy-native.mjs#L71)|
|49|POST /api/history/export/start|_history.StartExport [354](LocalAgent_v0.2.12/AgentServer.cs#L354) / [213](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L213)|outputDirectory, maxRows, filters, splitByDate, imagePaths, copyImages|jobId|폴더 존재·maxRows 1~2,147,483,647 확인 → history/export/cancel|[image-copy-native.mjs:57](LocalAgent_v0.2.12/tests/image-copy-native.mjs#L57)|
|50|POST /api/history/export/status|_history.ExportStatus [355](LocalAgent_v0.2.12/AgentServer.cs#L355) / [214](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L214)|jobId|running, completed, copyProcessed, copyTotal, result, error|다른 작업 ID 거절|[image-copy-native.mjs:58](LocalAgent_v0.2.12/tests/image-copy-native.mjs#L58)|
|51|POST /api/history/export/cancel|_history.CancelExport [356](LocalAgent_v0.2.12/AgentServer.cs#L356) / [215](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L215)|jobId|ok 취소 요청|ID 불일치 실패, status 재확인|수동|
|52|POST /api/history/search|_history.Search [357](LocalAgent_v0.2.12/AgentServer.cs#L357) / [216](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L216)|fromDate, toDate, positions, cellId, tool, page, pageSize|items, totalCount|기본 1페이지 50건, 빈 결과 확인|[analysis-native-lifecycle.mjs:65](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L65)|
|53|POST /api/history/import-file/start|_history.StartFileImport [360](LocalAgent_v0.2.12/AgentServer.cs#L360) / [217](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L217)|filePath, defaultPosition, namingProfile, positionDefinitions|jobId 및 가져오기 상태|기존 CSV 파일만 허용, 다른 대용량 CSV 가져오기 실행 중이면 기존 작업 상태 반환, 전용 취소 없음|[ui-release-dashboard.spec.mjs:154](tests/ui-release-dashboard.spec.mjs#L154)|
|54|POST /api/history/import-file/status|_history.FileImportStatus [363](LocalAgent_v0.2.12/AgentServer.cs#L363) / [218](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L218)|jobId|AgentHistoryFileImportStatus|없는 작업 ID 거절|[ui-release-dashboard.spec.mjs:155](tests/ui-release-dashboard.spec.mjs#L155)|
|55|POST /api/history/delete|DeleteHistory [366](LocalAgent_v0.2.12/AgentServer.cs#L366) / [219](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L219)|confirm = DELETE_ALL_HISTORY|deletedRuns, deletedImages, deletedToolResults|이력 가져오기·내보내기 중 또는 확인 문자열 불일치 거절, 전체 삭제 취소 없음|[v4725-browser.spec.mjs:83](tests/v4725-browser.spec.mjs#L83)|

### 분류와 시뮬레이션

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|56|POST /api/classification/inspect|InspectSingleGreenImage [369](LocalAgent_v0.2.12/AgentServer.cs#L369) / 불가 [169](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L169)|S, imagePath|position, key, record|현재 사전 로드 사용, 이력 미저장|수동|
|57|POST /api/classification/inspect-upload|InspectUploadedGreenImage [372](LocalAgent_v0.2.12/AgentServer.cs#L372) / 불가 [170](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L170)|S, imageBase64, fileName, mimeType|position, key, record|Base64 문자열 최대 110×1024²자, 디코딩 후 1바이트~80 MiB. 임시 파일 삭제 시도|[green-native-smoke.mjs:145](LocalAgent_v0.2.12/tests/green-native-smoke.mjs#L145)|
|58|POST /api/simulation/start|StartSimulation [375](LocalAgent_v0.2.12/AgentServer.cs#L375) / 불가 [171](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L171)|S|state → SSE 또는 state|이전 저장 결정 대기·중복·사전 로드 불일치 거절 → simulation/stop|[analysis-native-lifecycle.mjs:39](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L39)|
|59|POST /api/simulation/stop|StopSimulation [378](LocalAgent_v0.2.12/AgentServer.cs#L378) / [172](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L172)|{}|ok 중지 요청|VPDL 실행 중이면 stopped 확인, 미실행도 성공 가능. Core는 즉시 IdleState|[ui-release-simulation.spec.mjs:69](tests/ui-release-simulation.spec.mjs#L69)|
|60|GET /api/simulation/state|Snapshot [381](LocalAgent_v0.2.12/AgentServer.cs#L381) / [173](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L173)|—|Snapshot의 running, processed, total, ok(양품 수), ng(불량 수)|SSE 단절 후 재조회|[v487-start-browser.spec.mjs:23](tests/v487-start-browser.spec.mjs#L23)|
|61|POST /api/simulation/history-decision|DecideSimulationHistory [384](LocalAgent_v0.2.12/AgentServer.cs#L384) / 없음|runId, decision = save 또는 discard|historyDecision saved/declined|현재 완료 건은 declined 후에도 save 가능. saved는 discard로 삭제되지 않음|[analysis-native-lifecycle.mjs:54](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L54)|
|62|POST /api/simulation/analysis|ReadSimulationAnalysis [387](LocalAgent_v0.2.12/AgentServer.cs#L387) / 없음|runId|분석 연결 상태|현재 실행 ID만, 진행 중 세션 flush|[analysis-native-lifecycle.mjs:49](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L49)|
|63|POST /api/simulation/results|ReadSimulationResults [388](LocalAgent_v0.2.12/AgentServer.cs#L388) / 없음|runId, afterImageId, pageSize|records, nextImageId, hasMore, totalCount|현재 ID 확인, 기본 500건|[analysis-native-lifecycle.mjs:45](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L45)|

### Agent 수명과 이벤트

|번호|호출|담당 · V / C|입력|정상 출력|경계·취소 검수|시험 근거|
|---|---|---|---|---|---|---|
|64|POST /api/agent/unregister|Program.UnregisterProtocol [391](LocalAgent_v0.2.12/AgentServer.cs#L391) / [220](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L220)|{}|unregistered, ok|프로토콜 해제 후 종료 예약, 되돌리기 없음|수동|
|65|POST /api/agent/exit|종료 예약 [396](LocalAgent_v0.2.12/AgentServer.cs#L396) / [225](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L225)|{}|ok|종료 예약, 응답과 프로세스 종료 시점 구분|[analysis-native-lifecycle.mjs:34](LocalAgent_v0.2.12/tests/analysis-native-lifecycle.mjs#L34)|
|66|GET /api/events|SSE [259](LocalAgent_v0.2.12/AgentServer.cs#L259) / [149](LocalAgent_v0.2.12/CoreWorker/CoreAgentServer.cs#L149)|—|SSE status 이후 이벤트|연결 종료는 검사 중지와 별개|[responsiveness-rpc.mjs:14](LocalAgent_v0.2.12/tests/responsiveness-rpc.mjs#L14)|

## 검증과 미확정 범위

- 기본 회귀는 저장소 루트에서 `npm.cmd test`로 실행한다. 브라우저 저장·취소·오류는 `npx.cmd playwright test v481-browser.spec.mjs -g "Agent score single-image"`로 구분한다. 모의 응답 시험이다.
- 실제 파일 검증은 호환 Worker를 준비한 격리 환경에서 `node LocalAgent_v0.2.12/tests/image-copy-native.mjs`로 실행한다. 기본 위치는 Launcher/bin/x64/Release/Workers/8.0이다. 상태 응답의 analysisApiVersion=2가 선행 조건이다.
- 런타임별 실제 SDK 결과, 전체 경로 실호출, 오류별 응답 스키마의 완전성은 미확정이다. 줄 번호와 검색 근거는 위 커밋 기준이며 경로 변경 시 두 서버와 시험을 함께 갱신한다.
