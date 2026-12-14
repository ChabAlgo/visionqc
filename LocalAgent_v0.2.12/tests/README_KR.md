# tests

Node 정적 회귀 테스트다. 실제 Cognex 모델을 실행하지 않고도 버전 일치, API 라우팅, Picker 분리, 다중 폴더, SQLite/이미지 미리보기 서비스, 설치 Payload를 확인한다.

루트에서 `npm.cmd test`를 실행한다. `/api/status`, `/api/image/preview`, `/api/history/import`만으로 VPDL 실제 추론 성공을 판정하지 않는다. 실제 Runtime 검증은 `/api/runtime/preload`, `/api/simulation/start` 이후 처리 건수, Tool 결과와 히트맵 저장까지 확인한다.

## Agent v1.3.8 실행 회귀 테스트

- `launcher-lifecycle.ps1 -LauncherPath <빌드된 VisionQC.LocalAgent.exe>`: VPDL 없는 임시 폴더와 모의 Worker로 버전 전환/비정상 종료를 재현한다. 3회 실행 중 최초 1회에만 --offline이 전달되고 종료 코드/SDK 출력이 기록되는지 확인한다. 실제 Agent를 종료한 상태에서 실행한다.
- `node LocalAgent_v0.2.12/tests/core-smoke.mjs`: 실제 Core Worker, 빈 VPDL 경로, 별도 SQLite/웹 폴더로 실행해 상태 응답, 오프라인 화면, Simulation 거절을 확인한다. 실행 중인 Agent가 있으면 종료하지 않고 테스트를 거절한다.
- 테스트용 임시 폴더는 결과 확인을 위해 남기며 운영 DB에는 쓰지 않는다.

## 검사 전원 힌트 · OpenVINO CPU (4.8.31/1.4.31 작업 패치)

- `power-lifecycle.ps1 -ScratchRoot <Vision_QC\Temp 아래 폴더>`: `Services/InspectionPower.cs`만 컴파일해 실제 Win32(PowerCreateRequest/PowerSetRequest/PowerClearRequest/CloseHandle, Get/SetProcessInformation ProcessPowerThrottling)와 기록용 가짜 API(진입점 없음, Win32 오류, 이전 상태 읽기 실패, INVALID_HANDLE_VALUE)로 생성·해제 1회, 다른 스레드 해제, 이전 QoS 복원, 종료된 프로세스 복원 생략을 확인한다. 관리 코드 `REASON_CONTEXT` 크기가 네이티브 union 크기(x64 32바이트)와 같은지도 확인한다.
- `green-process.ps1 [-StudioPath <Cognex Deep Learning Studio 폴더>] [-ScratchRoot <폴더>]`: 독립 GreenRunner 자식에 QoS가 한 번 적용되고 한 번 해제(또는 종료 확인)되는지 모드별로 함께 확인한다. 인자가 없으면 기존 기본값(4.0 Studio, 시스템 임시 폴더)을 쓴다. 4.2만 있는 PC 예: `-StudioPath 'C:\Program Files\Cognex\VisionPro Deep Learning\4.2\Cognex Deep Learning Studio' -ScratchRoot <Vision_QC\Temp 아래 폴더>` (빌드 결과와 Fixture 임시 파일이 모두 ScratchRoot 아래에 생긴다).
- `neurocle-native.ps1 -ScratchRoot <폴더> [-SdkRoot <설치 SDK>]`: 뉴로클 실행마다 절전 요청과 Runner QoS가 정확히 한 번씩 잡히고 풀리는지(완료·Stop 후 모델 유지·Grace 초과 Stop·Worker 종료), OpenVINO CPU 판정(공식 `DEVICE_OPEN_VINO_CPU` 이름만 허용, 사용 중단된 `DEVICE_OPEN_VINO`·GPU/NPU·비공식 철자는 사용 안 함, PredictorV2, Runtime 파일), FP16/병렬/장치 번호/.nrpd 거절, V1 대체 없는 PredictorV2 .net 로드, `.nrfc` FlowchartV2가 `DEVICE_OPEN_VINO_CPU`·번호 0으로 열리는지, 관찰 결과 로그를 합성 SDK로 확인한다. `-SdkRoot`를 주면 설치 SDK의 `nrt.cs`·`lib\Release`를 읽기만 해서 OpenVINO CPU 판정 결과를 `real-sdk-openvino.json`에 남긴다. 실제 OpenVINO 동작, Export ON/OFF 호환, 점수 일치는 확인하지 않는다.
