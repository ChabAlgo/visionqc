# VisionQC Local Agent

## 유지보수 기준

- `Services/HistoryService.cs`: 이력 HTTP 요청과 비동기 import 작업 관리.
- `Services/CsvHistoryFileImporter.cs`: CSV 한 줄씩 SQLite에 직접 적재.
- `Persistence/SqliteRunStore.cs`: 영구 검사 이력과 서버 측 검색/페이지네이션.
- `Services/HISTORY_SERVICE_KR.md`, `Persistence/HISTORY_STORE_KR.md`를 새 작업 전에 확인합니다.
- Keyword 모드는 공통 Root를 모든 활성 Position에 전달하며, 중복 제거 키는 `Position + 파일 경로`입니다.
- SQLite 조회 집계는 같은 `Cell ID + Position`의 마지막 기록을 대표값으로 사용합니다.
- Integrated Runtime은 동일 GPU 조건 및 Green Workspace·Position 집합이면 Green 단독 Simulation에서 재사용합니다.
- `Launcher/`는 VPDL을 직접 로드하지 않고 설치된 API와 일치하는 Worker만 시작합니다.
- `VPDL_MULTI_VERSION_KR.md`, `Launcher/README_KR.md`, `REQUEST_VPDL_MULTI_VERSION_KR.md`를 새 VPDL 관련 작업 전에 확인합니다.
- 배포 파일은 `downloads/VisionQC_Agent_Installer_v<버전>.exe`이며 현재 버전은 `RELEASE_MANIFEST.json`에서 확인합니다.

## 빌드/업데이트
1. `BUILD_RELEASE_x64.cmd`
2. 반드시 오류 0개 확인
3. `REGISTER_PROTOCOL.cmd`
4. `CHECK_PROTOCOL.cmd`에서 현재 EXE 경로 확인
5. `RUN_AGENT.cmd` 또는 Web의 Agent 실행
6. `http://127.0.0.1:17891/api/status`에서 `agentVersion`이 `RELEASE_MANIFEST.json`의 Agent 버전과 같은지 확인

`OptimizedGPUMemory(ulong)`은 GPU 장치 번호가 아니라 예약 메모리의 byte 수를 받습니다. 이 패키지는 장치 선택을 `InitializeComputeDevices`에만 맡기고, 최적화 메모리는 설치된 VPDL Runtime의 기본 설정을 유지합니다.

## 구버전 Agent가 실행되는 경우
`visionqc-agent://`는 Windows Registry에 EXE 절대경로를 저장합니다. 새 Agent를 BUILD만 하면 등록 경로가 바뀌지 않습니다. 새 폴더에서 반드시 `REGISTER_PROTOCOL.cmd`를 다시 실행하세요.

## 실행 구조
`GitHub Pages VisionQC -> 127.0.0.1:17891 -> Local Agent -> VPDL Runtime/GPU/Local Files`

Agent는 Loopback에서만 대기하고 사용자가 종료할 때까지 유지됩니다. 부팅 자동 실행은 사용하지 않습니다.
