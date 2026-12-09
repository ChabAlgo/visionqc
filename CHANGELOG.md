# VisionQC 4.8.31 / Agent 1.4.31

## 4.8.31 / Agent 1.4.31 (2026-12-09)

- 뉴로클 Stop은 진행 중인 이미지 1장을 마치고 이미지 사이에서 멈추며 로드한 모델을 유지합니다. 재로드 없이 바로 다시 시작할 수 있습니다. 진행 이미지가 15초 안에 응답하지 않으면 이전처럼 실행 프로세스를 종료하고 모델을 해제합니다.
- 검증 범위: 모의 SDK·브라우저 시험을 통과했습니다. 실제 SDK에서의 Stop 동작은 라이선스가 있는 PC에서 확인해야 합니다.

## 4.8.30 / Agent 1.4.30 (2026-12-09)

- Neuro-T 5.x(Axion 포함) `.net`·`.nrpd` 단독 모델을 Neuro-R 5.x SDK의 `PredictorV2`·`InputV2`로 로드·추론합니다. 이전에는 구버전 `Predictor`만 사용해 `Invalid model`로 실패했습니다.
- `PredictorV2`가 열지 못하는 Neuro-T 4.x 모델은 기존 `Predictor`로 다시 엽니다. 둘 다 실패하면 두 API의 오류를 함께 표시하고, 사용한 API를 진단 로그 `NEUROCLE_LOAD`의 `Api=`에 기록합니다.
- 검증 범위: 모의 SDK 시험과 5.x C# 바인딩 컴파일을 통과했습니다. 이 PC는 라이선스가 없어 실제 SDK 로드가 종료 코드 255로 실패하므로, 실제 5.x 모델 추론은 라이선스가 있는 PC에서 확인해야 합니다.

## 4.8.29 / Agent 1.4.29 (2026-12-09)

- 뉴로클 `.nrfc` 모델은 기존처럼 Flowchart에 정의된 단계 순서대로 실행합니다.
- 서로 독립인 `.net` 모델은 CPU와 CUDA에서 병렬도 1~5를 선택해 실행할 수 있습니다.
- 각 실행의 로드 시간, 검사 시간, 처리량과 실행 Tool 수를 결과 CSV 옆에 JSON으로 기록합니다.
- 검증 범위: 이 PC에는 Neuro-R 라이선스가 없어 실제 SDK 추론, 처리 속도와 GPU 동시 실행은 확인하지 못했습니다. 목표 속도 달성이나 GPU 동시 실행 효과를 보장하지 않습니다. CPU·GPU 비교는 라이선스가 있는 i7-12700 / 64 GB / GeForce RTX 5070 12 GB Windows PC에서 진행할 예정입니다.

## 4.8.28 / Agent 1.4.28 (2026-12-08)

- 뉴로클 검사에서 개별 이미지의 복구 가능한 오류는 이미지마다 Agent 진단 로그에 기록하고 다음 이미지로 계속 진행합니다. 진행 상태에는 오류 건수와 가장 최근 이미지 오류를 표시합니다. 오류 이미지는 OK나 NG로 판정하지 않습니다.
- 단계 판정이 확정된 뒤 CAM이 없거나 형식이 올바르지 않거나, CAM을 저장했다고 보고됐지만 파일이 없으면 이미지 오류가 아니라 CAM 경고입니다. 판정·Score·결과 행은 유지하고 해당 Overlay만 비우며, 경고는 진단 로그와 실행 경고 건수에 남습니다.
- 정상 처리된 결과 행은 그대로 유지합니다. Worker 또는 시스템에 치명적인 오류가 나면 검사를 중지합니다.
- 선택한 CPU·GPU 장치가 로드된 Runtime과 같으면 준비 상태를 표시하고, 다르면 Runtime File Load를 다시 실행하도록 안내합니다.
- Tool·Cell·Miss·이력 화면과 Score Viewer의 확대 상태와 Heatmap 선택이 화면을 이동한 뒤에도 유지됩니다.
- 검증 범위: 이 PC에서는 Neuro-R SDK 공식 진단이 라이선스 동글을 감지하지 못했고(결과 false), 실제 SDK 로드는 종료 코드 255로 실패했습니다. 새 SDK에서의 실제 추론과 전체 테스트 통과는 확인하지 못했습니다.

## 4.8.27 / Agent 1.4.27 (2026-12-08)

- 뉴로클 CAM을 Green처럼 원본 이미지 위에 Heatmap 오버레이로 표시합니다.
- Neuro-R SDK 5.0.4에서 패치 분할이 없는 단계는 ROI와 CAM이 1:1로 대응하는 것을 확인했습니다. 원본 2448x2048, Edge 단계 ROI x1697 y815 W228 H210에서 확인했습니다.
- 오버레이 투명도(기본 55%)와 Luma Cut(기본 25)은 오른쪽 Simulation Options의 Heatmap에서 설정합니다.
- 영역 정보가 유효한 결과만 원본 위치에 합성한 PNG로 저장합니다. 영역 대응이 확인되지 않은 결과와 이전 결과는 기존처럼 원본 CAM을 그대로 표시합니다.

## 4.8.26 / Agent 1.4.26 (2026-12-04)

- Agent에서 Neuro-R SDK 설치 경로를 자동 감지하고, 런타임 로드 후 실제 SDK 버전을 표시합니다.
- 뉴로클 Flowchart 결과에 실행된 검사 단계 이름과 Score를 저장하고 NG 단계의 CAM을 기존 뷰어에서 엽니다.
- NG Heatmap 저장은 오른쪽 Simulation Options에서 설정합니다.
- 자동 감지 응답을 제공하지 않는 이전 Agent에 업데이트 안내를 표시합니다.

## 4.8.25 / Agent 1.4.25 (2026-12-04)

- Green Judgement 우선순위 칸을 비우거나 목록 범위 밖의 값을 입력해도 기존 판정 순서를 유지합니다.
- 화면의 순서, 저장 설정과 Agent 요청을 확인하는 회귀 시험을 추가했습니다.

## 4.8.24 / Agent 1.4.24 (2026-12-03)

- Core·VPDL Agent의 허용 Origin 사전 적용과 HTTP 요청 본문 길이 제한.
- FlowchartV2 SDK의 `.nrfc` 순차 이진 분류 Flowchart 실행, 단일 모델 빌드 경로 분리.
- Judgement 우선순위 입력 반영, Blue Stream 변경 시 Blue Tool 목록 갱신, 모든 컨트롤 툴팁.
- UI 전수 릴리스 조건: 같은 시험의 실제 사용자 입력과 결과 확인이 있는 컨트롤만 검증으로 인정. 상세: RELEASE_NOTES_v4.8.24_KR.md, VALIDATION_v4.8.24_KR.md.

## 4.8.23 / Agent 1.4.23 (2026-11-27)

- 뉴로클 전용 설정·모델 로드·시뮬레이션·중지 및 공통 CSV/DB/대시보드 연결.
- Neuro-R SDK의 실제 클래스·판정 기준 확인, 원시 Score 보존, 모델 ROI·전처리 사용.
- 별도 프로세스와 디스크 큐로 기존 VPDL 실행 및 브라우저 메모리 분리.
- 실제 SDK 추론 검증은 실행 라이선스 환경에서 추가 확인 필요. 상세 검증 범위: RELEASE_NOTES_v4.8.23_KR.md.


2026-10-28 시뮬레이션 통신·CSV 입력·대시보드와 UI 성능 재점검.

- 검사 결과 저장 시 이미지/Tool INSERT 명령과 매개변수를 세션별로 재사용합니다. 기존 트랜잭션 단위와 데이터 형식은 유지하며, 완료·실패 시 명령과 트랜잭션을 정리합니다.
- 브라우저로 진행 이벤트를 보내는 작업을 검사 스레드에서 분리했습니다. 연결별 큐의 개수·바이트 수를 제한하고, 느린 연결은 종료해 재연결과 SQLite 결과 재조회로 복구합니다. 이벤트를 임의로 건너뛰지 않습니다.
- 같은 시뮬레이션의 처리 수가 변하지 않았고 해당 처리 수까지 정상 집계한 경우 불필요한 재집계를 생략합니다. 새 결과와 완료 시 최종 정합성 확인은 계속 수행합니다.
- Score 조회 실패 후 현재 조건으로 다시 조회할 수 있습니다. Position·Tool·범위·집계 버전이 바뀌면 이전 오류를 새 조건에 적용하지 않습니다.
- Score 페이지 조회 중 조건을 변경하면 이전 조건의 응답을 화면에 반영하지 않고 새 조건을 조회합니다.
- 진행 로그를 여러 줄 추가할 때 자동 스크롤에 필요한 화면 크기 계산을 프레임당 한 번으로 묶습니다. 로그의 순서·최대 1,500줄·Auto Scroll 선택은 유지합니다.

기존 테마·리포트 양식·이미지 분류·검사 모델 및 판정 로직은 변경하지 않았습니다. 사용자 원본 CSV/XLSX·이미지·Workspace·저장 검사 DB는 보존합니다.


# VisionQC 4.8.21 / Agent 1.4.21

2026-10-27 추가 정합성 점검에서 재현한 문제를 보완했습니다.

- 포지션 이름을 변경한 뒤 결과 입력을 제거할 때 기존 이름·별칭의 원시 데이터가 남던 문제를 수정했습니다. 일반 CSV 분석의 제거도 해당 Position만 트랜잭션으로 반영합니다.
- 시뮬레이션 원본에 연결된 분석은 원본을 변경하지 않고 별도 부분 분석으로 복사하며, 별칭·Threshold·실제 NG 정보를 유지합니다. 부분 분석의 저장 유형을 정상 CSV 분석으로 기록해 검사 이력 필터에서 숨겨지지 않도록 수정했습니다.
- 취소·실패한 작업 때문에 새로고침 복원이 막히던 문제를 수정했습니다. 원시 데이터와 집계 커서에서 복구한 후 화면을 갱신합니다.
- 이전 버전에서 만든 분석 DB에 Position 색인이 없으면 안전하게 생성한 뒤 교체합니다. 사용자 원본 CSV/XLSX·이미지·Workspace·저장 이력은 변경하지 않습니다.
- 파일 입력 및 Position 제거에 요청 ID와 완료 여부를 기록합니다. 시작·진행 응답이 유실되면 같은 요청의 상태를 확인하며 업로드·제거를 자동 재전송하지 않습니다. 새로고침 전 미확인 요청도 보관해 연결 복구 후 완료 여부와 파일명을 맞춥니다.
- 시작 응답을 받기 전에도 입력 취소 버튼을 사용할 수 있게 했습니다. 확정되지 않은 요청을 완료로 간주하지 않습니다.
- Workspace 정보가 없는 다중 CSV에서 전체 파일 목록이 각 행에 반복 저장되던 문제를 파일별 이름과 고정 길이 식별자로 보완했습니다. 명시된 Workspace 정보는 유지합니다.
- 요청 기록 파일의 순간적인 잠금은 짧게 재시도하며, 초기 입력은 별도의 완료 증거가 없으면 완료로 보고하지 않습니다.

# VisionQC 4.8.20 / Agent 1.4.20

- Position 결과 파일 입력을 증분 처리합니다. 예를 들어 TCA를 불러온 뒤 BCA 파일을 추가하면 BCA 파일만 읽고 집계하며, TCA의 기존 파일과 원시 데이터는 재입력하지 않습니다. 같은 Position을 교체할 때도 다른 Position 결과는 유지합니다.
- 별칭을 적용하기 전후로 전체 집계를 두 번 하던 경로를 제거했습니다. 동일한 Threshold와 실제 NG 목록은 다시 계산하거나 전송하지 않습니다. Threshold를 변경하면 영향받는 Position·Tool의 Cell만 재계산합니다.
- 새 파일은 Agent의 임시 DB에서 읽기와 집계를 먼저 완료한 후 트랜잭션으로 반영합니다. 잘못된 파일·취소 시 기존 데이터를 유지하고 임시 파일을 정리합니다. 재시작 시 분석을 복원하며 원시 DB와 집계의 저장 시점이 다른 경우 집계를 복구합니다.
- 새 분석 내용은 별도 저장 식별자로 검사 이력에 저장합니다. 같은 저장 요청의 재시도는 중복 저장하지 않습니다.
- 선택한 Position 우선 지정, CSV/XLSX 다중 선택, 날짜별 Cell 집계, 중복 병합, 원본 FullPath·Score 정밀도·Workspace·Tool 결과, 실제 NG 매칭, 독립 이미지 복사 및 분류 기능을 유지합니다.

# VisionQC 4.8.19 / Agent 1.4.19

- 4.8.18의 Tool NG 조회·독립 저장 개선을 포함합니다.
- 대량 이미지 복사의 파일 스트림 내부 버퍼를 4KB로 제한해 작은 파일마다 1MB 버퍼가 반복 할당되지 않도록 했습니다. 작업당 공유 전송 버퍼 1MB를 사용합니다.
- 합성 513개 파일 시험에서 원본 이름·내용과 큰 파일의 마지막 바이트 보존을 확인했으며 Gen2 GC는 101회에서 0회로 줄었습니다. 실제 SMB 전송 시간은 별도입니다.

# VisionQC 4.8.18 / Agent 1.4.18

- Tool NG 이미지 경로 조회와 Tool NG 뷰어의 느린 검색을 수정했습니다. 개별 이미지의 Tool 결과를 찾을 때 Tool 전체 이력을 반복 탐색하던 실행 계획 대신 이미지 ID 색인을 사용합니다. 날짜·Position·Tool·현재 Threshold와 원본 FullPath 조건은 그대로 유지합니다.
- CSV·이미지 저장을 대시보드 분석과 독립된 작업으로 분리했습니다. 작업별 진행 상태와 취소 ID를 사용하며, 복사 중 날짜 변경·Score 조회·이미지 뷰어·Threshold 변경을 계속 사용할 수 있습니다. 동시 저장 작업은 하나로 제한합니다.
- 저장 시작 시 읽기 전용 DB 스냅샷으로 조건을 고정합니다. 이후 대시보드에서 날짜나 Threshold를 바꿔도 진행 중인 CSV·이미지 선택은 바뀌지 않습니다. 경로 목록 준비 후에는 스냅샷 연결을 해제하고 파일 전송을 진행합니다.
- 복사 대기 목록 DB를 Agent의 로컬 분석 작업 경로에 생성해 공유 폴더에 DB를 쓰지 않도록 했습니다. 정상 완료·취소·오류 시 대기 DB를 정리합니다. 이미지 복사 버퍼는 작업당 1MB 하나를 재사용합니다.
- 준비 단계의 경로 확인 개수와 실제 파일 복사 진행률을 구분합니다. 시작 응답 전에 취소를 눌러도 해당 저장 작업에 전달하며, 다른 분석을 취소하지 않습니다.
- 원본 파일명, Position/Tool 저장 구조, 경로 중복 제거, 같은 이름의 다른 파일 보호, 원본 보존 및 미완성 복사 파일 정리를 유지합니다. 이미지 분류 및 검사 판정은 변경하지 않았습니다.

## 성능 확인 범위

- 합성 DB: 100,000 Cell / 400,000 검사 이미지 기록 / Tool 4개 / 선택 Tool NG 4,000개.
- 기존 CSV만 생성: 약 0.45초. 기존 이미지 경로 목록 조회는 100초 이상 지속되어 중단했습니다.
- 수정 후 같은 규모의 읽기 전용 스냅샷·CSV·이미지 경로 조회·로컬 복사 대기 DB 준비: 약 1.4초(1,388ms). 툴 뷰어 첫 50건 조회: 약 12ms.
- 위 수치는 실제 VPDL 검사나 네트워크 이미지 전송 시간 측정이 아닙니다. 실제 파일 전송 시간은 원본 크기, 공유망 및 저장 장치에 따라 달라집니다.
- Windows 합성 파일 시험으로 저장 작업 분리, 조건 고정, 복사 취소 및 원본 보존을 검증합니다. 느린 전송은 제어된 대기 구간으로 모사하며 실제 SMB 공유 폴더 성능을 대신하지 않습니다.


# VisionQC 4.8.17 / Agent 1.4.17

- 설정 화면에 진단 로그·임시 기록 정리를 추가했습니다. 기본 자동 보관 기간은 30일, 진단 기록 용량 한도는 1GB이며 변경할 수 있습니다. 자동 정리는 시작 후 1분 이후 유휴 상태에서 확인하고, 이후 하루 간격으로 실행합니다.
- 사용량 조회는 삭제 없이 정리 가능 파일 수·용량을 보여줍니다. 수동 정리는 조회한 대상만 처리하며, 조회 후 변경됐거나 사용 중인 파일은 유지합니다. 조회 토큰은 5분 후 만료되며 재사용할 수 없습니다.
- 정리 범위는 Agent가 생성한 logs 내부 진단 기록과 식별 가능한 작업별 임시 진단 기록입니다. 검사 결과 CSV·Excel, 원본 이미지, Workspace, 이력/분석 DB 및 사용자 출력 폴더는 정리하지 않습니다. 연결 폴더를 통한 범위 외 접근도 차단합니다.
- 검사·Runtime 로드·분석 중에는 정리를 미룹니다. 새 검사/분석 요청이 오면 진행 중인 정리를 중단하고 작업을 우선합니다. 최근 Runtime 실패 기록은 용량 정리에서 보호하며 보관 기간이 지난 경우에만 정리합니다.
- Position별 Tool NG 구성에 이미지 복사 앞의 ‘이미지 보기’를 추가했습니다. 현재 날짜(또는 전체), Position, Tool, 적용 Threshold에 맞는 NG 검사 원본만 표시합니다. 다른 Tool 기록·낮은 Score·히트맵 유사 파일을 추측해서 추가하지 않습니다.
- 대용량 결과 뷰어는 Agent에서 50건씩 조회하며 방향키로 다음/이전 묶음을 이어서 탐색합니다. 첫/마지막 이미지 안내, 확대/축소, 원본 파일명 단일 저장 기능을 유지합니다. 이미지 분류 기능과 검사 판정 로직은 변경하지 않았습니다.

검증: 합성 파일 기반 Windows 정리 안전성·SQLite 필터/커서 테스트, 브라우저 상호작용 회귀 테스트, Agent/Core/GreenRunner 빌드 및 배포 산출물 검증을 수행합니다. 현장 H100 서버의 실제 Runtime 로드 및 장시간 검사 시험은 별도입니다.


# VisionQC 4.8.16 / Agent 1.4.16

- 오프라인 설치: 기존 설치 경로의 Agent/Worker 종료를 확인하고 프로그램을 교체합니다. data/logs/output 및 VPDL 버전 선택은 보존합니다. 종료 요청은 제한 시간을 적용하고 포트가 남아 있으면 충돌 상태로 설치를 중단합니다.
- Windows 기본 ShellLink 방식으로 바탕화면 오프라인 바로가기를 생성하고 생성 여부를 확인합니다. 일반 설치는 오프라인 화면을 자동으로 열며, 무인 업데이트는 새 브라우저 창을 추가하지 않습니다. 새 Agent의 버전과 응답을 확인한 뒤 설치 성공을 안내합니다. 이미 실행 중일 때도 오프라인 바로가기로 화면을 열 수 있습니다.
- 설치 결과 및 Launcher 오류 안내를 최상위 소유 창으로 표시합니다.
- 이미지 뷰어의 이전/다음 버튼을 하단 전용 행 양 끝으로 분리했습니다. 방향키 이동, 경계 안내, 확대/축소 및 단일 이미지 저장 기능은 유지합니다.
- 실제 NG 이미지 등록: 마지막 폴더 이름별 등록 해제 버튼을 제공합니다. 같은 이름의 다른 경로는 각각 유지하고, 해제한 폴더에 해당하는 색인만 제거합니다. 원본 폴더/이미지는 삭제하지 않습니다.
- Simulation 시작 전에 등록한 모든 NG 폴더를 다시 조회합니다. 새 Cell ID와 다중 경로를 반영하며, 기존 CSV의 Cell ID에 제한하지 않습니다. 모든 폴더 조회가 끝난 뒤 한 번에 색인을 교체하고 CSV로 등록한 NG는 유지합니다. 접근 실패 시 기존 색인을 유지하고 검사 시작을 중단합니다.
- Simulation 이미지 폴더 및 Keyword Input Root에 '추가' 버튼을 제공합니다. 다른 드라이브/경로에서 선택한 폴더를 기존 목록에 누적하며 중복 경로는 제거합니다. 기존 선택/교체 및 취소 동작은 유지합니다.
- Runtime 실패 진단: Position/GPU, Runtime 생성/Workspace 로드/구조 조회 단계를 기록하고 GPU 상태 및 원본 예외를 남깁니다. 작업 프로세스 정리 전에 로그/상세 SDK 오류를 에이전트 logs/runtime-failures에 보존합니다. 최근 12개 작업 기록을 유지하며 이미지/DB/Workspace는 복사하지 않습니다.
- H100 서버의 'Failed to read message' 원인은 아직 확정되지 않았습니다. 이번 변경은 진단 기록 유실을 보완하며 GPU 공유 정책, 모델, ROI, Score 및 검사 엔진은 변경하지 않습니다. 서버에서 재현 시험이 필요합니다.

검증 결과는 배포 시 작업 완료 안내에 별도로 기록합니다. 브라우저 합성 데이터 및 로컬 빌드 검증은 H100 두 장의 실제 로드/검사 검증을 대신하지 않습니다.

# VisionQC 4.8.15 / Agent 1.4.15

- 대시보드 Tool NG 이미지 복사 시 Cell ID만 기준으로 다른 검사 기록까지 포함하던 문제를 수정했습니다. 해당 날짜·Position·Tool에서 실제 NG였으며 현재 Threshold 조건에 맞는 개별 검사 기록의 FullPath만 복사합니다. 집계·CSV 조건은 유지합니다.
- 결과 파일에 FullPath와 ImagePath 등 여러 경로 열이 함께 있으면, 열 순서와 무관하게 명시적인 FullPath를 검사 경로로 우선합니다. SourceImagePath·SourceFilePath·FilePath·ImagePath는 FullPath 열이 없는 기존 형식의 대체 열로만 사용합니다. 명시된 FullPath가 비어 있어도 다른 열에서 이미지를 추측하지 않습니다.
- 미검·전체·날짜별 이미지 복사는 검사 기록에 저장된 정확한 전체 경로를 사용합니다. 실제 NG 폴더의 동일 Cell 이미지, ProcessedPath, 히트맵, 유사 파일명 등을 추가로 확장하지 않습니다. 검사 경로의 파일이 없으면 실패로 남기며 다른 이미지로 대신하지 않습니다.
- 브라우저 분석의 미검 복사가 미검 항목의 원본 검사 기록을 참조하도록 수정했습니다. 원래 파일명, Position별 저장 구조, 중복 경로 제거, 같은 이름의 다른 파일 보호, 순차 버퍼·취소 처리를 유지합니다.
- 이미지 역할을 파일명 접미사·확장자·특정 단어로 구별하지 않습니다. 이미지 분류 기능, 검사/집계 방식 및 날짜·시간 해석은 변경하지 않았습니다.
- 검증: 기존 버전에서 잘못된 경로 선택 재현 후, FullPath/다른 경로 열 순서, 같은 Cell의 다른 Tool·Threshold 미만 기록, 날짜별 범위, 미검·전체 복사, 임의 파일명·확장자, 누락 파일 대체 방지 및 원본 바이트 일치를 실제 에이전트에서 확인했습니다. 브라우저 입력 및 기존 기능 회귀 테스트도 수행했습니다.

# VisionQC 4.8.14 / Agent 1.4.14

- Position별 결과 파일의 CSV 선택/교체·Excel 선택 버튼을 `파일 선택` 하나로 통합. CSV·XLSX를 함께 다중 선택하고 해당 Position의 기존 파일만 교체합니다. 처리 방식, 적용 Position, XLSX 첫 시트·50MB 한도, Agent 미연결 시 합계 50MB 한도를 툴팁에 표시합니다.
- 선택한 Position을 파일 내부 Position 열보다 우선합니다. TCA 칸에 선택한 파일이 BCA 칸으로 들어가는 문제를 수정했습니다. 별칭은 대표 이름으로 정규화하며, Position을 명시하지 않은 일반 검사 이력 입력은 기존 파일 내부 Position을 유지합니다.
- 파일/Position 지정 목록을 분리해 동일 파일을 두 Position에 의도적으로 선택해도 지정 정보가 덮어써지지 않습니다. Position별 입력 파일명은 해당 칸의 파일만 표시합니다.
- XLSX 첫 시트를 에이전트에서 행 단위로 읽어 CSV와 같은 분석 경로에 연결합니다. 원본 파일 수정, 수식 재계산, 임시 CSV 변환 없이 저장된 값을 읽습니다. 문자열 Cell ID, Score 정밀도, Date/Time, Workspace 정보를 유지합니다.
- Agent 미연결 시에도 CSV/XLSX 다중 선택을 지원하며 전체 파일 검증 후 적용합니다. 파일 선택 취소·분석 실패 때 기존 입력을 유지합니다. 선택 중 중복 입력을 막고 구형 Agent에는 업데이트 안내를 표시합니다.
- 반복 화면 바인딩 때 이미 배치된 대시보드 영역을 다시 이동하려던 오류를 수정했습니다. 기존 테마·차트 배치·이미지 분류 기능은 유지합니다.
- 검증: TCA/BCA 교체 및 취소·실패·새로고침, CSV/XLSX 혼합 입력, 동일 파일의 두 Position 지정, 별칭, 첫 시트·공유 문자열·누락 셀·Score/시간 보존, 일반 이력 입력 및 기존 기능 회귀 테스트.

# VisionQC 4.8.13 / Agent 1.4.13

- 이미지 보기 단일 저장을 일괄 복사에서 분리. 원본 파일명이 자동 입력된 파일 저장 창을 사용하며, 선택한 파일 한 장만 저장. 추가 폴더·CSV·SQLite를 생성하지 않음.
- 실제 NG 파일 핸들 이름을 우선 사용하여 미검 이미지의 기본 저장 파일명 복구. 원본 바이트 유지, 원본 경로로 덮어쓰기 차단, 저장 취소 시 파일 생성 없음.
- 일괄 복사는 선택 위치 바로 아래 Position/미검Cell, Position/Tool명, Position/선택정보 폴더로 저장. VisionQC_Images 및 원본 폴더명/해시 하위 폴더 제거.
- 이름 충돌 시 기존 파일 보호: 뒤 파일에 원본 경로 해시/번호 접미사. 결과 CSV에 실제 저장 경로 기록. 중복 제거는 Position과 원본 경로별로 수행하여 같은 파일을 다른 Position에서도 복사 가능.
- 복사 목록은 디스크 SQLite, 1MB 순차 버퍼와 취소 처리 유지. 임시 목록은 종료 시 제거. 이미지 분류 UI·라벨·단축키·복사/이동 기능 변경 없음.
- 검증: 단일 파일명·바이트·덮어쓰기/실패 보호, Tool/Threshold/미검/날짜/이력 일괄 복사, 파일명 충돌과 취소 정리 및 기존 분류/탐색 회귀 테스트.

# VisionQC 4.8.12 / Agent 1.4.12

- Score 분석 CSV 저장 오른쪽에 이미지 복사 버튼을 배치. 대시보드 날짜/미검 CSV·복사 버튼은 오른쪽에 함께 정렬.
- 설정 왼쪽: 분석 준비 상태 → 1. Position 구성 → 2. 실제 최종 NG 이미지 경로 → 3. Position별 결과 파일. 오른쪽: 파일명 규칙 → 이미지 제외 폴더.
- 이미지 제외 폴더를 명시적인 추가·삭제 목록으로 변경. 선택 항목은 이미지 제외 시 이동할 하위 폴더. 목록 삭제는 실제 파일을 삭제하지 않으며 다음 검사부터 해당 이름을 검사에 포함.
- 과거 자동 누적 설정은 현재 이동 폴더 하나만 유지하여 이전. Delet도 삭제 가능, 빈 목록도 유지. 실행 중 변경 차단 및 폴더명/중복 검사 유지.
- 이미지 보기에서 현재 선택한 원본 한 장 복사. 브라우저 파일은 저장 위치 선택, 에이전트 경로는 기존 복사 작업을 통해 한 장만 저장하고 Copy_results.csv로 결과 기록. 미리보기 축소본을 복사하지 않음.
- 테스트 범위: 제외 목록·설정 순서·버튼 위치·원본 복사·기존 이미지 제외/탐색·브라우저 회귀 및 네이티브 탐색/내보내기 검증. 실장비 Cognex 추론 및 NAS 속도 재측정은 포함하지 않음.

# VisionQC 4.8.11 / Agent 1.4.11

- CSV 파일명에 Position, Tool, NG/미검/전체 구분, 날짜, Tool Threshold 또는 Score 조건을 표시. 에이전트 저장은 시각과 고유 접미사로 기존 파일 덮어쓰기 방지. 긴 이름과 파일명 금지 문자는 정리.
- Tool NG, 날짜/Position 선택, Score 조건, 미검, 전체 결과, 검사 이력에 이미지 복사 버튼과 툴팁 추가.
- 에이전트 분석/검사 이력은 동일 선택 조건의 CSV와 원본 이미지 복사. 브라우저 분석은 보유한 원본 절대 경로로 이미지와 복사 결과 목록 저장. 경로 없는 입력은 안내.
- 원본 변경 없이 별도 Images 폴더/Position/원본폴더명+경로해시/원본파일명으로 복사. 같은 경로는 한 번만, 이름이 같아도 다른 원본폴더는 구분.
- SQLite 임시 목록으로 경로 중복 제거, 1MB 버퍼 순차 복사. 브라우저에 이미지 바이트를 전달하지 않음. 진행 개수/취소 제공. 완료·실패·취소는 Copy_results.csv에 조건 및 경로와 함께 기록. 준비용 SQLite는 종료 시 제거.
- 취소 시 완료된 복사본과 CSV 유지, 복사 중 임시파일 정리. 원본 누락/접근 오류는 실패 기록 후 다음 파일 처리.
- 검증: 실제 격리 에이전트의 Tool/Threshold/Score/전체/미검/검사 이력 선택, 파일 바이트 일치, 중복 제거, 누락 보고와 기존 내보내기 회귀. 대규모 NAS 복사 속도와 Cognex 동시 추론 성능은 미측정.

# VisionQC 4.8.10 / Agent 1.4.10

- 이미지 제외를 원본 이미지가 있는 폴더의 하위 제외 폴더로 이동하도록 변경. 상위 폴더 선택 불필요. 기본 폴더명 Delet.
- 설정 > 이미지 제외 폴더에서 이름 변경 가능. 잘못된 경로/폴더명 차단, 실행 중 설정 변경 차단. 이전 지정 이름도 저장하여 재검사 방지.
- Green, Blue, 통합 및 포지션별 실행의 이미지 탐색에서 기본/사용자 지정 제외 폴더와 하위 트리를 건너뜀. 대소문자 무시, 폴더명 전체 일치. 디렉터리 연결점은 순환 방지를 위해 재귀 탐색하지 않음.
- 실제 NG 이미지 폴더 읽기에서도 동일 제외 적용. 파일명 충돌 시 번호 부여, 복사 후 원본 제거, 실패 시 대시보드 원본 유지.
- 검증: 정적 회귀 144개, 제외/폴더/설정 브라우저 테스트, 에이전트 실제 파일 탐색 테스트. Cognex 추론 및 200만 Cell 실장비 성능은 재측정하지 않음.
- 과거 상위 폴더로 이동한 파일은 자동 이동하지 않음. 설정은 사용 중인 브라우저에 저장되며 에이전트 요청으로 전달됨.

# 4.8.9 UI 수정

- 시뮬레이션의 Position 이름 옆 매칭 별칭 입력칸만 제거하여 겹침 해소. 설정 화면과 Position 추가 영역 및 별칭 매칭 기능 유지.

# VisionQC 4.8.9 / Agent 1.4.9

- 포지션 추가 시 대표 이름과 여러 매칭 별칭 입력. 기존 포지션에서도 별칭을 쉼표로 입력하고 포커스를 옮기면 저장. 도움말 툴팁 제공.
- 예: TCA에 CA(TOP), CA_TOP 별칭을 지정하면 CSV Position, 실제 NG 폴더, 단일 이미지 검사에서 같은 포지션으로 인식.
- 다른 포지션 이름/별칭과 중복되는 값은 저장을 차단하고 팝업 안내. 여러 포지션과 동시에 일치하는 경로/파일은 임의 선택하지 않고 충돌 안내.
- 대표 이름 변경 시 내부 구성 키 유지, 이전 이름을 별칭으로 보존. 새 결과와 CSV 가져오기는 대표 이름으로 저장. 기존 DB 원본은 변경하지 않고 조회에서 통합.
- 별칭 설정 변경 시 분석 집계를 재구성하며 설정은 에이전트 재시작 후에도 복원. 이름 매칭 캐시로 반복 해석 최소화.
- 검증: 브라우저 회귀 104개, 실제 격리 에이전트에서 CSV 가져오기/집계/다운로드/기존 DB 보존/이름 변경/재시작/충돌 테스트. 기존 CSV 선택 내보내기 회귀 통과.
- 실제 Cognex 추론과 200만 Cell 실장비 성능은 이번 변경에서 재측정하지 않음.

# VisionQC 4.8.8 / Agent 1.4.8

- 이미지 제외: 선택한 실제 NG 루트의 상위 폴더 아래 DELET/원래루트명/하위경로로 이동. 상위 폴더를 최초 선택하고 쓰기 권한 확인. 파일 핸들로 실제 원본 위치 확인, 이름 충돌 시 번호 부여. 기존 DELET의 파일은 자동 이동하지 않음.
- 대시보드 Position별 NG, Tool NG 구성, 날짜 그래프 Position 선택을 포지션 구성 순서로 표시. 미등록 포지션도 유지.
- 전체 NG 루트 추가: 기존 입력 유지, 다른 경로의 같은 이름 폴더 지원. 같은 폴더 재선택은 갱신. 기존 전체 NG 루트 선택은 교체 동작 유지. 버튼 툴팁 추가.
- 실제 Windows 폴더 선택/권한 UI는 사용자 환경 확인 필요. 브라우저 자동 검사는 격리된 OPFS 파일로 수행.

# 4.8.7 / Agent 1.4.7
- Simulation 시작 응답 대기 60초, 응답 누락 시 실행 상태 확인 및 중복 시작 방지.

- Report-only daily NG charts include all dates in chronological blocks of at most 20. Preserve all non-chart report HTML/styles and dashboard date pagination.

# 4.8.6 / Agent 1.4.6

- Daily dashboard totals and NG rates count date + Cell ID once across selected Positions, with any final NG producing an NG Cell. Align PDF daily chart and retain incremental Cell counters.

# 4.8.5 / Agent 1.4.5

- Preserve Score frame during live refresh and use the same initial loading layout; avoid rebuilding Simulation UI on analysis refresh. Explain CSV/Excel selection with hover/focus tooltips.

# 4.8.4 / Agent 1.4.4

- Restore the original Score Analysis two-column controls, notes and chart presentation for Agent-backed data. Keep bounded score paging and Agent aggregation.

# VisionQC 4.8.3 / Agent 1.4.3

- 완료된 결과와 CSV 내보내기에서 불필요한 parts.txt 목록 제거.
- 병렬 CSV는 모든 분할 결과 통합 성공 후 목록 정리, 실패 시 재처리 목록 보존.
- 시간이 빈 집계 CSV 재입력 시 날짜가 사라지던 문제 수정 및 다중 CSV 내보내기/재입력 검증 추가.
- [상세 변경 내역](RELEASE_NOTES_v4.8.3_KR.md).

# VisionQC 4.8.2 / Agent 1.4.2

- Output CSV 행 수 입력의 테마 대비 수정.
- Tool별 최종 NG Cell CSV 및 날짜·선택 Position CSV 저장.
- 날짜별 그래프/검사 이력의 Position 체크박스와 전체 검색 결과 CSV 내보내기.
- 대용량 CSV는 Agent에서 스트리밍 저장하며 기존 행 수·날짜 분할 설정 적용.
- [변경 내역 및 집계 기준](RELEASE_NOTES_v4.8.2_KR.md).

# Class Settings 추가 변경 (4.8.1 준비)

- Class 1~5 프리셋과 현재 편집 중인 설정을 JSON 한 파일로 내보내기/가져오기.
- 가져오기 전 형식·버전·클래스 ID·단축키 검증과 전체 슬롯 교체 확인. 오류·취소·저장 실패 시 기존 설정 보존.
- 하단 Save의 단축키 중복 및 입력 오류를 팝업으로 표시.
- 브라우저 프리셋 저장 실패를 안내하고 JSON 백업 방법 제공.
- 사용 방법: [Class Presets 파일 백업과 복원](CLASS_PRESETS_BACKUP_KR.md).
- 대용량 분석 전환, Agent와 오프라인 패키지의 4.8.1 배포는 별도 검증 진행 중.

# VisionQC 4.7.49 / Agent 1.3.36

- 실제 NG 이미지 제외 시 대시보드 집계/목록 즉시 갱신 및 다음 이미지 탐색 유지.
- 첫/마지막 이미지에서 방향키를 누르면 화면 가운데 안내 표시.
- Position별 실제 NG 폴더 누적 추가 및 같은 폴더 재선택 중복 방지.
- 첫 행 Cell ID 열을 가진 CSV 입력 지원. 문자열/앞자리 0 보존, 중복 ID 제거, 해당 Position의 모든 매칭 날짜에 적용.
- 분석 입력/실제 NG 목록/Threshold/날짜 선택을 로컬 IndexedDB에 보관하고 새로고침 시 복원.
- 진행 중 시뮬레이션의 매 이미지마다 전체 데이터를 저장하지 않으며 마지막 저장된 분석을 보존. 완료 결과 반영 시 갱신.
- 원본 이미지는 기존처럼 DELET 폴더로 이동하며, 실제 NG 제외는 시뮬레이션 검사 결과 자체를 삭제하지 않음.

# VisionQC 4.7.48 / Agent 1.3.35

- PDF 리포트 두 번째 구간의 반복 제목과 정보 영역 제거. 맨 위에 한 번만 표시.
- Position별 결과, 날짜 그래프, Tool Threshold, 미검 목록은 기존 구성 유지.

# VisionQC 4.7.47 / Agent 1.3.34

- 승인된 PDF 시안의 표·그래프 배치와 우상단 정보 영역 적용.
- 실제 결과 CSV 파일명 및 Position별 워크스페이스 표시.
- Position별 검사 결과에 결과표, NG율 막대그래프, 미검 구성 비율을 함께 배치. 날짜별 NG율은 그 아래 표시.
- 다음 페이지에 Tool별 NG 구성 막대그래프와 적용 Threshold, 순번 없는 미검 Cell ID 표시.
- 미검이 없으면 구성 비율 및 목록 생략. 긴 목록은 다음 페이지로 이어 출력.
- 대표 4 Position PDF 2페이지 및 미검 Cell ID 400개 누락 없는 출력 검증.

# 4.7.46 / Agent 1.3.33
- 요약 리포트 가독성/메타데이터 개선, 날짜별 그래프/Threshold 추가, 순번 없는 미검 목록 및 복사.

# 4.7.45 / Agent 1.3.32
- 날짜 그래프 끝 구간 10개 채움 및 호버 화살표로 5개 이동.

# 4.7.44 / Agent 1.3.31
- 날짜별 NG율 축 고정 및 날짜 선택/10개 단위 탐색. 최신 10개 기본 표시, 90개 제한 제거.
- Class Settings 폭과 중첩 여백 축소, 열 정렬 및 작은 화면 배치 개선.

# 4.7.43 / Agent 1.3.30
- 이미지 분류 라벨 해제 단축키 사용자 설정 및 충돌 검증 추가.

## 4.7.42 / Agent 1.3.29

설치 후 로컬 웹 창 자동 실행 제거, 완료 저장 팝업 전체 화면 표시, No 이후 대시보드 상단에서 DB 저장 지원.

## 4.7.41 / Agent 1.3.28

완료 후 DB 저장 선택, 경과 시간 종료 처리, Position별 이력 필터 연동, 날짜 표시/달력 클릭 개선, 라벨별 Cell ID XLSX 내보내기. 상세 검증은 RELEASE_NOTES_v4.7.41_KR.md 참고.

# v4.7.39 / Agent v1.3.26

- 날짜 NG율 그래프 글자 확대, 10개 고정 간격 및 중앙 정렬, 좌우 스크롤.
- 실제 미검 Cell의 최종 판정으로 Tool Score 범위 정합성 수정.

# VisionQC 변경 이력

## v4.7.38 / Agent 1.3.25

- 전체보기에서 서로 다른 날짜의 동일 Cell ID·Position을 하나로 합치던 집계 오류를 수정했습니다.
- 전체보기, 날짜 선택, 실시간 증분 집계가 모두 `날짜 + Cell ID + Position` 기준으로 같은 수치를 사용합니다.
- 검사 이력 DB의 화면 중복 제거에도 날짜를 포함해 과거 날짜가 최신 날짜에 의해 사라지지 않도록 수정했습니다.
- 미검 및 전체 결과 CSV에 촬영 시각과 원본 식별 열을 포함해 날짜별 검사 건을 구분할 수 있게 했습니다.
- 상세 검증·한계: `RELEASE_NOTES_v4.7.38_KR.md`.

## v4.7.37 / Agent 1.3.24

- Simulation 중 진행률 표시와 무거운 대시보드 전체 갱신을 분리해 화면이 주기적으로 멈추는 현상을 줄였습니다.
- 대시보드 전체 갱신은 누적 결과 수에 따라 3~12초 간격으로 자동 조절하며, 실행 완료 시에는 즉시 최종 화면을 표시합니다.
- 날짜별 NG율도 새 행과 중복 Cell·Position만 증분 반영해 이전 누적 행을 반복 계산하지 않습니다.
- 상세 검증·한계: `RELEASE_NOTES_v4.7.37_KR.md`.

## v4.7.36 / Agent 1.3.23

- 실행 중 대시보드가 누적 전체 행을 다시 계산하지 않고 새 SQLite 결과의 Cell·Position·Tool 통계만 증분 갱신합니다.
- 동일 Cell·Position 중복행은 기존 기여분을 제거하고 합친 결과를 다시 반영해 전체 재계산과 같은 판정을 유지합니다.
- 완료 시 Agent 처리 수, DB 저장 수, 전체 조회 수와 화면 변환 수가 모두 일치해야 전체 결과로 교체합니다.
- 상세 검증·한계: `RELEASE_NOTES_v4.7.36_KR.md`.

## v4.7.35 / Agent 1.3.22

- 실행 중 약 2초마다 현재 실행의 새 SQLite 결과만 읽어 대시보드 처리 건수를 따라가도록 개선했습니다.
- DB 증분 동기화 중 SSE 상세 행을 중복 집계하지 않으며 완료 후 전체 결과 재검증을 유지합니다.
- 상세 검증·한계: `RELEASE_NOTES_v4.7.35_KR.md`.

## v4.7.34 / Agent 1.3.21

- Simulation 완료 시 실행 ID로 SQLite 원본 결과를 다시 읽어, 실시간 이벤트 누락으로 대시보드 건수가 작게 표시되는 문제를 수정했습니다.
- 완료 결과는 최대 1,000건씩 페이지 단위로 조회하며 전체 저장 건수와 조회 건수가 일치할 때만 기존 화면 데이터를 교체합니다.
- Agent 상태 응답에 Simulation 실행 ID와 Position Worker 진행 상태가 빠지지 않도록 보완했습니다.
- 상세 검증·한계: `RELEASE_NOTES_v4.7.34_KR.md`.

## v4.7.33 / Agent 1.3.20

- Position마다 독립 Runtime을 사전 로드해 최대 10개 Position Simulation을 동시에 실행.
- 감지한 NVIDIA GPU를 Position에 순환 배분하며 단일 GPU 공유도 지원.
- 병렬 실행 후 Runtime을 재사용하고 Position별 결과 CSV를 기존 통합 형식으로 병합.
- 대시보드 미검 Cell과 검사 이력 Cell 이미지 탐색에 방향키 순차 이동 및 양 끝 정지 적용.
- 상세 검증·한계: `RELEASE_NOTES_v4.7.33_KR.md`.

## v4.7.30 / Agent 1.3.19

- 날짜별 검사 NG율 그래프의 세로축을 데이터에 맞춰 자동 확대하도록 변경.
- 표시 범위 상단은 날짜별 최고 NG율에 3%p를 더한 값이며, 100%를 넘지 않음.
- 최고 NG율이 5%이면 0~8% 축으로 표시하여 낮은 구간의 변화를 쉽게 구분.
- 집계, 날짜 선택, 필터, Tool·Position·Workspace 판정 방식은 변경하지 않음.
- 상세 검증: `RELEASE_NOTES_v4.7.30_KR.md`.

## v4.7.29 / Agent 1.3.19

- 통합 `results_*.csv`를 SQLite 대용량 직접 저장용 표준 CSV로 확장.
- 각 행에 CaptureTimestamp, ProcessedPath, 검사 모드, Workspace 이름·키를 기록.
- Position별로 서로 다른 Tool을 사용해도 통합 CSV에 전체 Tool 결과·Score 열을 보존.
- 대용량 CSV 가져오기가 Workspace와 처리 이미지 경로를 읽어 DB 필터에 그대로 저장.
- 검사 이력 화면에 이중 확인이 적용된 `DB 전체 삭제` 기능 추가.
- Simulation 또는 CSV 저장 중에는 DB 삭제를 거부하고 원본 이미지·CSV는 삭제하지 않음.
- 상세 검증·한계: RELEASE_NOTES_v4.7.29_KR.md.

## v4.7.28 / Agent 1.3.18

- Simulation Options 헤더와 본문의 안쪽 여백을 복구.
- 파일명 저장 규칙 드롭다운을 다크·라이트 테마에 맞게 표시.
- Green Simulation이 `Runtime File Load`로 준비한 Runtime과 Workspace를 그대로 사용하고 검사 후에도 재사용.
- AI SUGGEST는 호환되는 사전 로드 Runtime만 사용하며 자동 재로드하지 않음.
- 사전 로드가 없거나 설정이 다르면 Runtime File Load를 먼저 실행하도록 안내.
- 상세 검증·한계: RELEASE_NOTES_v4.7.28_KR.md.

## v4.7.27 / Agent 1.3.17

- Agent 업데이트 시 실행 중인 기존 Launcher/Worker를 종료하고 기존 프로그램 파일을 제거한 뒤 새 버전을 설치.
- `data`, `logs`, `output`, VPDL Worker 선택값은 업데이트 중 보존.
- Web이 구버전 Agent를 감지하면 `Agent 실행`을 `Agent 업데이트`로 바꾸고 현재 설치 파일을 받도록 안내.
- 설정의 현재 파일명 규칙을 버전이 명시된 UTF-8 JSON 파일로 내보내기.
- VisionQC 형식·스키마·필수 필드·허용 범위를 검증한 뒤 규칙 가져오기.
- 잘못된 JSON은 현재 규칙과 저장 목록을 변경하지 않으며, 정상 가져오기는 현재 규칙에만 적용.
- Agent 검사 엔진·판정·Workspace·CSV/SQLite·Source/Crop/Overlay 처리 로직은 변경하지 않음.
- 상세 검증·한계: RELEASE_NOTES_v4.7.27_KR.md.

## v4.7.25 / Agent 1.3.15

- 공통 VPDL Worker도 시스템 DLL 우선 검색: AI SUGGEST·Blue·Red·통합 경로까지 적용.
- 외부 AI/API 키 의존을 제거하고 로컬 검사 호출, 완료 후 런타임 재준비, 오류 결과의 OK 오분류 차단.
- Green 태그 판정 유지, Red의 Regions/Score/처리 오류를 별도로 해석.
- 날짜 형식 3종과 위치 지정 전용 토큰 입력, 이름별 규칙 저장/불러오기.
- 파일명 촬영 날짜를 그래프에 그대로 표시, 날짜 클릭 시 대시보드 전체 필터, 전체보기 복원.
- 비교진단 실행기/자기 소유 바로가기/실험 옵션 정리. 기존 데이터와 개발 회귀 테스트 보존.
- 상세 검증·한계: RELEASE_NOTES_v4.7.25_KR.md.

## v4.7.24 / Agent 1.3.14

- 현장 A/C 성공·B/D 실패에 따라 독립 Green의 DLL 검색 고정 제거. Windows 시스템 DLL 우선 및 선택 SDK의 의존 DLL PATH 탐색을 함께 유지.
- VPDL 4.0/4.2 동시 설치 회귀 검증, 현재 검사 엔진·Workspace·판정·출력 기능 유지.
- 비교진단에 nvcuda.dll 경로·버전 표시. PASS의 중간 예외를 최종 실패와 구분.
- 코드 123·브라우저 29·C# 89, 실제 4.0/4.2/Universal 검사, 원본 Score 48개 비교 통과.
- 세부 근거·보안 서버 확인 절차: RELEASE_NOTES_v4.7.24_KR.md. 서버 해결은 현장 재확인 필요.

## v4.7.22 / Agent 1.3.12

- Green 검사를 별도 프로세스로 실행: 원본 2인자 Runtime 생성자, 새 Workspace 로드, 한 검사 스레드에서 생성·실행·정리. 기본 켜짐이며 이전 방식도 선택 가능.
- SDK 버전 선택, 진행률·SQLite·CSV·원본/처리/Overlay 경로를 유지. 독립 실행 시 TensorRT·메모리 덮어쓰기 없음.
- 프로세스 종료 시 오류 메시지 보존, 자신의 검사 프로세스만 중지. 다른 VPDL 학습 프로세스는 건드리지 않음.
- 원본 ZIP 엔진 비교, 4.0·4.2 네이티브 검사, 120 코드·29 브라우저·62 C# 검증. 보안 H100 서버 해결은 현장 확인 필요.
- 상세 절차: RELEASE_NOTES_v4.7.22_KR.md.

## v4.7.21 / Agent 1.3.11

- Green 메모리 선할당 해제(기본 꺼짐)와 상세 SDK 단계 진단(기본 켜짐) 추가.
- 원래 예외/HResult, Runtime/스레드, GPU 모드·메모리, DLL 및 실제 Cognex 로그 위치 기록.
- 기존 이미지·판정·CSV/DB 유지. H100/Server 2022 현장 해결은 미확정. 상세 검증은 RELEASE_NOTES_v4.7.21_KR.md 참조.

## v4.7.20 / Agent 1.3.10
- 자동 상태 점검에서 GPU 초기화/종료 제거. 실제 모델 로드와 기존 검사·미리보기 기능 유지.
- 날짜·시간 파일명 규칙 통합(YYYYMMDDHHMMSS), 이전 분리형/지정 위치 호환, SQLite 촬영 시각 반영.
- C# 16 / 코드 112 / 브라우저 26 통과, VPDL 4.0·4.2 실제 Green 및 Core 검증. H100 현장 해결은 별도 확인 필요.


- 화이트 모드에서 Runtime File Load의 로딩·대기·완료 상태가 어두운 바탕으로 남던 CSS 우선순위를 밝은 하늘색 표면과 어두운 텍스트로 고정했다.
- 화이트 모드의 Integrated / Green / Blue 탭은 선택 상태를 하늘색 배경·청록 테두리·하단 강조선으로 구분한다.
- Integrated Simulation은 결과 Crop 이미지를 기본적으로 Output의 `_VisionQC_Integrated_Images`에 보존하여 CSV FullPath Viewer와 분석 Heatmap 재생성을 계속 사용할 수 있다.
- 기존 저장 설정은 한 번만 Viewer 보존 기본값으로 이관한다. 사용자가 명시적으로 해제한 이후에는 임시 Crop을 삭제한다.

---

# VisionQC v4.7.8

- 분석 Cell별 Score Viewer에서 저장된 Overlay가 없더라도 현재 사전 로드된 Green Runtime으로 한 장의 Heatmap을 즉시 생성할 수 있다.
- CSV FullPath가 실제 파일을 가리키지 않을 때 빈 화면 대신 Agent 오류를 모달에 표시한다.
- Grab의 JPEG 이미지는 정상 지원하며, Viewer 실패는 확장자가 아니라 CSV에 남은 경로의 파일 존재 여부로 구분한다.

---


# VisionQC v4.7.7

- 이미지 분류의 PROGRESS·통계 영역을 좌측에 배치하고, PROGRESS 카드를 화이트 모드에 맞는 밝은 하늘색으로 표시한다.
- Workspace의 로드 대기·읽는 중·로드 완료·Tool 상태를 밝은 표면과 어두운 텍스트로 정리한다.
- Simulation Options의 주요 글자 크기를 한 단계 올리고, 화이트 모드의 기본 텍스트 명암을 높인다.
- AI SUGGEST 결과 패널은 화면을 가리지 않는 좌측 하단의 짧은 요약 카드로 축소한다.

---


# VisionQC v4.7.6

- CSV FullPath·SQLite 실제 NG 이미지 팝업과 확대 Score 차트 팝업은 `#vq43-shell` 바깥에서 표시되는 구조여서 기존 화이트 테마가 적용되지 않았습니다. 헤더·탭·경로·점수·조작 버튼·차트 안내를 밝은 하늘색과 어두운 텍스트로 통일했습니다.
- 이미지 표시 캔버스만은 원본의 여백과 명암 대비 확인을 위해 어두운 배경을 유지합니다.
- 메인 실제 NG 최소 Score는 분석 화면과 공통 계산 함수로 통일되어 있으며, Crack `0.7495` / Welding `0.5071` / 제외 기준 `0.70` 회귀 검증을 계속 유지합니다.

---

# VisionQC v4.7.5

- 메인 `Position별 Tool NG 구성`의 실제 NG 최소 Score도 분석 화면과 동일하게 다른 Tool NG 제외 기준을 적용한다.
- 다른 Tool NG 제외 기준 입력을 바꾸면 메인 집계도 즉시 다시 계산한다.
- 화이트 모드는 빈 화면, 메인 표·카드, 시뮬레이션의 옵션·진행 상태·표, 이미지 분류의 헤더·작업 영역·파일 탐색기까지 밝은 하늘색 계열과 어두운 텍스트로 통일했다.

# VisionQC v4.7.4

- Cell별 Score 차트의 축소 화면에서도 점을 클릭해 CSV FullPath 또는 실제 NG 이미지를 바로 연다.
- 실제 NG 검출 Score 제외는 같은 Cell ID + Position의 모든 CSV 중복 행을 합쳐 다른 Tool NG 최고 Score로 판정한다.
- 화이트 모드의 남은 어두운 표면을 하늘색 계열의 밝은 레이어로 정리하고, 설정 화면을 2열로 재배치했다.

# VisionQC v4.7.3

## Runtime 재사용 / 다크·화이트 테마
- Integrated Runtime이 동일 GPU 조건 및 Green Workspace·Position 집합의 Green 단독 Simulation을 재사용할 수 있도록 Web·Agent 검증을 함께 보완했습니다.
- Web GUI에 다크·화이트 모드 전환과 저장 기능을 추가하고, 테마 아이콘을 흰색·어두운색 반반 원형으로 교체했습니다.

---

# VisionQC v4.7.2

## 현재 분석 집계 / Keyword Simulation 안정화

- 메인 날짜별 NG율은 SQLite 누적 이력이 아닌 현재 Simulation 또는 현재 CSV 분석 결과만 표시하며, `Cell ID + Position` 중복을 한 번만 센다.
- SQLite 이력 화면도 같은 중복 키의 마지막 기록만 집계해 재실행/재저장으로 NG율이 누적되지 않게 했다.
- `NG Image를 NG로 검출한 Score`의 다른 Tool NG 제외 기준을 최소 Score뿐 아니라 차트·KPI·확대 보기·CSV에 동일 적용했다.
- Auto Scroll은 새 로그 행이 추가될 때만 하단으로 이동한다.
- Keyword 모드는 공통 Input Root의 파일을 모든 활성 Position에서 검사한다. Position별 Keyword는 선택적 필터이며, 중복 키는 `Position + 파일 경로`다.

---

# VisionQC v4.7.1

## SQLite 집계 / AI SUGGEST / 이미지 Viewer

- 메인 날짜별 NG율을 History 검색 필터와 분리하고 Simulation·CSV 이력만 집계합니다.
- Gemini 호출 기반 AI SUGGEST를 현재 사전 로드 Runtime Green Tool 검사로 교체하고 별도 AI 검사 메뉴를 제거했습니다.
- Tool Score 점 클릭 Viewer에 원본/크롭과 Tool별 Green Heatmap Overlay 전환 버튼을 추가했습니다.
- 실제 NG 폴더는 결과 CSV에 매칭되는 Cell ID만 지연 색인하고, Viewer에서만 원본 파일을 읽습니다.
- 실제 NG 검출 최소 Score에 다른 Tool NG 제외 기준 입력값(초기 0.80)을 추가했습니다.

---

# VisionQC v4.4.38

## Chrome 권한 요청 동작

- 자동 2초 상태 감시와 별도로, 사용자가 `Agent 실행`을 클릭하면 즉시 Chrome Loopback Network 권한 요청을 실행합니다.
- Agent가 이미 실행 중인 경우에도 같은 버튼으로 Chrome 연결 권한을 다시 요청할 수 있습니다.

---

# VisionQC v4.4.37

## Chrome 권한 진단

- Chrome 145+ Loopback Network 권한의 `prompt`/`denied` 상태를 감지해 Local Agent 카드에 복구 방법을 표시합니다.
- 사용자 허용이 필요한 Chrome 보안 권한은 자동 우회하지 않으며, 권한 허용 뒤 기존 2초 상태 감시가 자동으로 Agent를 연결합니다.

---

# VisionQC v4.4.36

## Chrome Loopback 연결 수정

- Chrome 실측에서 `targetAddressSpace: local` 요청이 127.0.0.1(`loopback`)과 불일치하여 CORS 차단되는 것을 확인했습니다.
- Local Agent가 바인딩된 127.0.0.1과 동일한 `targetAddressSpace: loopback`을 사용하도록 수정했습니다.

---

# VisionQC v4.4.35

## Chrome 연결 및 Simulation 경로 선택

- Chrome Local Network Access Fetch 옵션을 수정했습니다. 후속 v4.4.36에서 Local Agent loopback과 정확히 일치하도록 보정했습니다.
- Workspace 선택 직후 선택 경로가 Position 입력칸에 즉시 반영되도록 수정했습니다.
- Keyword Mode에서도 Position별 Image Folder 선택을 유지하여 Ctrl/Shift 다중 폴더 선택이 가능합니다.
- 파일·폴더 선택은 왼쪽 탐색창이 포함된 Windows 표준 Explorer `IFileOpenDialog`를 계속 사용합니다.

---

# VisionQC v4.4.34

## 파일·폴더 선택 및 다중 Image Folder

- Explorer 선택 작업의 완료 신호를 사용해 파일·폴더 선택 뒤 Web 로딩이 남는 문제를 보완했습니다.
- 취소 요청은 Agent에서 즉시 완료 상태로 반환됩니다.
- Image Folder는 Ctrl/Shift 다중 선택을 지원하며 모든 선택 경로가 Simulation에 전달됩니다.
- 여러 입력 폴더의 출력 경로를 분리해 파일명 충돌을 방지합니다.
- 이전 Local Agent, 빌드 중간 파일, 과거 보고서와 누적 CSS를 정리했습니다.

---

# VisionQC v4.4.33

## Windows 파일·폴더 선택
- 정상적으로 열린 IFileDialog를 Web이 5분 뒤 강제로 취소하던 제한시간을 제거했습니다.
- 선택창은 사용자가 파일/폴더를 선택하거나 Windows 취소 버튼을 누를 때까지 유지됩니다.
- `FOS_HIDEMRUPLACES`, `FOS_HIDEPINNEDPLACES` 때문에 사라졌던 왼쪽 탐색 트리와 드라이브 탐색 UI를 복원했습니다.
- stale ClientData 초기화와 안전한 로컬 시작 위치는 유지하되, Dialog 외형과 탐색 방식은 일반 Windows 탐색기 형태를 사용합니다.
- 이전 선택 작업 자동 정리는 WARN 알림이 아니라 INFO 로그로 남깁니다.

---

# VisionQC v4.4.32

## Runtime 상태 의미 정리
- Agent 연결 시 파일 경로로 감지한 VPDL 설치 버전과 실제 Simulation Runtime preload 상태를 분리했습니다.
- 시작 직후 License 확인용 Control은 확인 후 즉시 해제합니다.
- `VPDL Runtime` 카드는 Runtime File Load 전 `미로드`, Workspace preload 성공 후 실제 버전을 표시합니다.

## Workspace Runtime Structure
- Runtime File Load 전에는 Position별 `LOAD WAIT` 카드를 만들지 않고 compact header와 Load 버튼만 표시합니다.
- Load를 시작하면 진행 카드가 나타나고, 성공 후에만 Stream / Tool / Tag / Class / Feature 구조를 유지합니다.
- Load 실패 또는 Agent 연결 해제 시 구조 카드를 다시 접습니다.

## 파일·폴더 선택
- 상단의 별도 `선택 창 취소` 버튼을 제거했습니다. 취소는 Windows 선택창의 취소 버튼을 사용합니다.
- Windows Shell에 저장된 H:/UNC/최근 위치를 요청마다 초기화합니다.
- 최근 위치와 고정 위치 자동 열거를 비활성화하고 안전한 로컬 폴더에서 Dialog를 먼저 띄워, 끊긴 네트워크·가상 드라이브가 선택창 시작을 막지 않게 했습니다.

---

# VisionQC v4.4.31

## Local Agent 통신 / 파일·폴더 선택
- Windows 선택창이 닫힐 때까지 HTTP 요청 하나를 계속 유지하던 구조를 제거했습니다. Web은 짧은 `/api/pick/start` 요청 뒤 `/api/pick/status`로 결과를 확인합니다.
- Web requestId를 Agent가 멱등 처리해 시작 응답이 유실되어도 선택창이 중복으로 열리지 않습니다.
- 같은 탭에 남은 선택창 자동 취소, 상단 `선택 창 취소` 버튼, 5분 안전 제한, 완료 작업 만료를 추가했습니다.
- Agent 내부 예외를 소켓 종료로 숨기지 않고 HTTP 500 JSON과 Agent 로그로 반환합니다.
- H: 가상 드라이브·UNC·연결이 끊긴 네트워크 경로의 `File.Exists`/`Directory.Exists` 선검사를 제거해 선택창 시작 지연을 차단했습니다.
- Chrome Local Network Access용 loopback 요청 표기와 `Failed to fetch` 전용 진단 문구를 추가했습니다.

## 상태 / 버전 표시
- 실제 연결 실패 시 남아 있던 Connected·Runtime·Workspace 화면 상태를 즉시 정리합니다.
- 좌측 메뉴와 Simulation 상단에 `Web v4.4.31 · Agent v0.2.9`를 항상 확인할 수 있게 표시합니다.

## 검증
- 배포 v4.4.30의 메뉴 272px, 전 화면 전환, Keyword disable/enable, Tool 추가·선택 제거, Progress Update 보존, Agent 미연결 선택 실패 경로를 실제 브라우저에서 확인했습니다.
- Web v4.4.31 회귀검사 27종, Agent v0.2.9 구조검사 6종을 통과했습니다.

---

# VisionQC v4.4.30

## Keyword / Picker
- Keyword 모드가 꺼져 있을 때 `Keyword Input Root`의 input과 선택 버튼을 공통 잠금 갱신이 다시 활성화하던 문제를 수정했습니다.
- 모드 변경 시 Options와 Position 목록을 함께 갱신해 공통 폴더와 Position별 폴더의 상호 배타 상태를 즉시 반영합니다.
- 브라우저 탭 ID와 Agent Picker 소유자를 연결해, 동일 탭에 남은 선택 창만 안전하게 취소하고 다시 열 수 있게 했습니다.
- Picker 소유창을 현재 마우스가 있는 모니터 중앙에 표시하고 작업 표시줄 알림을 강화했습니다.

## Runtime 상태 / Navigation
- Agent 종료, 실제 연결 끊김, Agent instance 교체 시 Runtime token·WorkspaceInfo·Inspect cache/status를 함께 제거합니다. 선택한 경로 자체는 재설정을 줄이기 위해 보존합니다.
- 알림 버튼을 Light/Dark 위로 이동하고 Main/Analysis/Classification/Simulation/Settings/Utility 아이콘을 단색 SVG로 통일했습니다.
- Local Agent가 VPDL 4.2 설치 DLL을 탐지하고 로드할 수 있게 했습니다.

## 검증
- Keyword 비활성 문맥, Picker 복구, Agent disconnect cleanup, sidebar icon 회귀검사를 추가했습니다.

---

# VisionQC v4.4.29

## 설정 상태 보존 / Tool 조작
- `ensureSimulationForm()`의 동일 target/source `Object.assign`으로 Tool 및 파라미터가 매번 기본값으로 초기화되던 근본 원인을 제거했습니다.
- Tool 추가·선택 제거 전에 현재 DOM 값을 한 번 동기화하고, 전체 Tool 제거 시 기본 목록으로 되돌리던 숨은 fallback을 제거했습니다.
- Progress Update, JPEG, GPU, HeatMap, Fallback 등 다른 옵션은 Tool 목록 변경 후에도 그대로 유지됩니다.

## Picker / 요청 교착
- Web과 Agent 모두 파일·폴더 선택을 single-flight로 처리합니다.
- 투명 8×8 소유창 대신 실제 STA 메시지 루프와 보이는 소유창을 사용해 Shell Dialog가 브라우저 뒤에 숨는 경우를 방지했습니다.
- 이미 선택창이 열려 있으면 다음 요청을 lock 뒤에 대기시키지 않고 즉시 안내합니다.

## Runtime preload / Simulation
- VPDL 4.0 Workspaces 문자열 indexer 의존을 제거하고 `Workspaces.Add()`가 반환한 실제 객체를 직접 보관합니다.
- preload token/signature/Agent instance를 Web과 대조해 저장된 READ OK 화면과 실제 Runtime 메모리 상태가 다르면 Start 전에 차단합니다.
- Simulation Start 중복 클릭과 Runtime/License 자동 확인 요청 중복을 합쳤습니다.
- 정상 완료·사용자 중지 후 동일 Runtime 객체를 다시 preload 상태로 복구합니다.

## 검증
- Web 정적/상태 회귀검사 24종 통과
- Agent v0.2.7 정적/구조 회귀검사 7종 통과
- Chromium FHD workflow에 Tool 추가/선택 제거/파라미터 보존 실제 클릭 테스트 추가

---

# VisionQC v4.4.28

## 실제 Runtime 사전 로드
- `Runtime File Load`가 `/api/runtime/preload` 한 번으로 선택 Workspace를 실제 VPDL Control에 로드합니다.
- Agent는 로드된 Control을 유지하고 Simulation Start에 그대로 인계해 Workspace 재로딩을 제거합니다.
- Green / Blue / Integrated 모드가 같은 재사용 경로를 사용합니다.

## Picker / Progress / Tool
- 파일·폴더 선택 창에 Agent 소유 TopMost STA 부모 창을 적용했습니다.
- `선택 제거`가 클릭 직전 체크박스 DOM 상태를 동기화합니다.
- Progress Update가 Batch 표시와 요청 JSON에 즉시 반영됩니다.
- Batch 경계 진행 로그를 PROGRESS 한 줄로 통합하고 중복 INFO를 제거했습니다.

## 알림 / 도움말
- 좌측 알림 메뉴, unread badge, 오류·경고 로그 패널을 추가했습니다.
- 실패 toast를 확대하고 표시 시간을 늘렸습니다.
- Simulation 파라미터 hover 툴팁을 추가하고 `구조 안내` 버튼을 제거했습니다.
- Runtime File Load 버튼을 Workspace Runtime Structure 패널로 이동했습니다.

## 검증
- Web 정적/구조 회귀검사 19종 통과
- Agent v0.2.6 정적/구조 회귀검사 5종 통과
- JavaScript syntax 및 CSS brace 검사 통과

---

# VisionQC v4.4.27

## Runtime 선로딩 / 상태 정합성
- Workspace 선택 시 자동 Inspect를 제거하고 Output 패널에 `Runtime File Load`를 추가했습니다.
- 현재 모드의 활성 Position에 필요한 Green/Blue Runtime을 버튼 한 번으로 순차 선로딩합니다.
- Position 객체를 정규화할 때 새 객체로 교체하던 동작을 in-place 갱신으로 변경했습니다.
- Workspace 응답 후 현재 Position을 다시 찾아 저장하므로 Log 성공과 화면 READ ERROR/WAIT가 엇갈리지 않습니다.
- Simulation Start는 선택 경로와 일치하는 READ OK 선로딩 결과를 요구하며 시작 직전 Runtime/License를 다시 확인합니다.

## Agent v0.2.5
- 5분 유휴 종료 `IdleLoop`를 제거해 `/api/agent/exit` 전까지 Agent가 유지됩니다.
- Web이 2초마다 상태를 자동 감시하므로 별도 연결 확인 버튼이 없습니다.
- Agent 시작 직후 Runtime/License를 자동 검사하고 status에 instanceId와 검사 결과를 제공합니다.
- `Agent 제거`를 `Agent 종료`로 바꾸고 종료 시 protocol unregister를 수행하지 않습니다.

## UI / Fallback
- 사용자가 제공한 TOPTEC 로고 원본으로 교체했습니다.
- Runtime Structure는 Position당 하나의 카드로 표시하고 Green/Blue를 카드 내부에 묶었습니다.
- Structure 패널을 Output 바로 아래로 이동했습니다.
- Fallback 파일 선택/Preview가 await 후 고정 slotKey로 현재 행을 다시 찾아 갱신합니다.
- Sample Image의 label/button 중첩을 제거하고 다른 Options와 동일한 label/font/control 크기로 통일했습니다.

## 검증
- Web v4.4.27 정적/구조 회귀검사 15종 통과
- Agent v0.2.5 정적/구조 회귀검사 9종 통과
- JavaScript syntax, CSS brace, 패키지 ZIP 무결성 검사

---

# VisionQC v4.4.26

## Workspace 요청/상태 정합성
- Web의 30초 취소 후 Agent만 성공하던 원인을 제거했습니다. Workspace 요청은 Web queue에서 한 건씩 Agent로 전달하며 180초 제한시간은 실제 실행이 시작된 뒤 적용됩니다.
- 동일 Workspace/GPU 요청은 진행 중 Promise를 공유하고, 성공 결과는 10분 동안 Web에서 재사용합니다. Agent의 파일 크기/수정 시간 cache도 그대로 유지됩니다.
- 파일 선택, queue 대기, VPDL 읽기, 성공/실패 상태를 Position·Green/Blue별 Map에서 관리해 메뉴를 이동해도 버튼·요약·Runtime Structure 카드가 같은 상태를 표시합니다.
- 경로별 generation 검증으로 이전 요청의 늦은 응답이 새 경로를 덮어쓰지 않습니다.
- 180초 응답 제한시간을 넘겨도 즉시 READ ERROR로 확정하지 않고 Agent 완료 확인을 한 번 자동 재시도합니다.
- 브라우저의 raw `signal is aborted without reason` 대신 명시적인 제한시간 오류를 사용합니다.
- 이전 버전에 저장된 raw abort 실패는 설정 복원 시 제거하고, Agent 연결 확인 후 저장된 경로를 자동으로 다시 검사합니다.

## FHD UI / Log
- Simulation Options를 FHD grid의 두 번째 열에 포함되는 sticky panel로 변경해 상단 action과 Workspace 카드 위를 덮던 문제를 제거했습니다.
- Fallback 숫자/Sample Image 입력과 선택 버튼을 동일한 34px 높이 및 dark theme로 정렬했습니다.
- Preview 너비를 줄이고 image/figure 가로 overflow를 차단했습니다.
- Progress Log 시간을 `HH:mm:ss.SSS [LEVEL]`로 통일하고 시간 열 너비를 확장했습니다.

## 검증
- Web 정적/회귀검사 15종 통과
- extension/base bundle syntax 검사 통과
- Local Agent v0.2.4 회귀검사 유지

---

# VisionQC v4.4.25

## Workspace Runtime Structure
- Web에서 같은 Workspace/GPU 요청을 하나의 in-flight 요청으로 합칩니다.
- Local Agent v0.2.4는 Runtime Check와 Workspace Inspect에 하나의 VPDL Control을 재사용하고 요청을 직렬화합니다.
- 파일 경로·크기·수정 시간·GPU 설정이 같으면 구조 결과를 재사용합니다.
- Simulation 시작 전 Inspect Control을 해제하고 실행 중 새 Control 생성을 차단합니다.

## Selection / Simulation Options scroll
- 전역 click 위임이 `body[data-vq-page]`를 메뉴 버튼으로 오인해 매 클릭마다 전체 화면을 재생성하던 직접 원인을 제거했습니다.
- Simulation 텍스트와 입력의 native selection을 명시적으로 허용했습니다.
- Agent 연결/Runtime 확인에서 전체 Simulation DOM 재렌더를 제거했습니다.
- Workspace 구조 응답은 해당 Position summary/select만 부분 갱신합니다.
- Options scrollTop을 state에 계속 기록하고 외부 pointer/click에서 예상치 못한 변경만 복원합니다.
- FHD에서는 Options를 viewport 고정 scroller로 분리하고 1439px 이하에서는 일반 1열 panel로 전환합니다.

## Fallback / Preview
- 980px 최소폭의 10열 표를 Position별 반응형 카드로 교체했습니다.
- Shift/ROI는 3열 compact grid, Sample Image는 panel 폭 안의 input+button으로 배치했습니다.
- Preview modal의 가로 overflow를 차단하고 1439px 이하에서는 이미지 1열로 전환합니다.

## 검증
- Web source/layout/state 회귀검사 확장
- Agent v0.2.4 Control ownership/cache/version/CMD 회귀검사 확장
- Chromium 1920×1080 실제 mouse drag/mouseup, Main click, Options/Fallback/Preview overflow 자동검사 추가

---

# VisionQC v4.4.24

## FHD 메뉴 / 레이아웃
- 기준 화면을 FHD 1920×1080, 브라우저 배율 100%로 명시했습니다.
- 메뉴가 72px icon rail에서 272px drawer로 열릴 때 Classification 및 VisionQC 본문도 함께 이동합니다.
- 작은 화면은 1100px 이하에서 overlay, Simulation은 1439px 이하에서 1열 fallback을 사용합니다.

## Simulation Options scroll
- sticky panel 자체를 scroll container로 사용하던 구조를 제거했습니다.
- 고정 header와 `.vq43-sim-options-scroll` 전용 내부 scroller를 분리했습니다.
- 외부 클릭에서 DOM 변경 없이 scrollTop이 0으로 돌아가는 Chrome 동작을 구조적으로 차단했습니다.
- Agent 연결 확인, 제거, Runtime 확인의 전체 렌더도 scroll-preserving 경로로 통일했습니다.

## Tool Settings
- Tool table의 620px 강제 최소폭과 max-content 폭을 제거했습니다.
- Select / ToolName / Threshold / Judgement 4열을 panel 폭에 맞춘 fixed table layout으로 변경했습니다.
- Runtime 상태 badge 문구를 축약해 ToolName 입력 폭을 확보했습니다.

## Local Agent v0.2.3 build hotfix
- Workspace Inspect fallback이 GPU 장치 번호를 `OptimizedGPUMemory(ulong)`의 메모리 byte 수로 잘못 전달하던 호출을 제거했습니다.
- GPU 장치 선택은 `InitializeComputeDevices(mode, gpuList)`가 담당하고 최적화 메모리는 VPDL Runtime 기본값을 유지합니다.
- Windows CMD가 첫 줄을 `癤?echo off`로 오인하지 않도록 배치 스크립트 9개의 UTF-8 BOM을 제거했습니다.

## 검증
- extension / React bundle `node --check`
- FHD drawer, Options scroller, Tool fixed table, responsive fallback, asset version 회귀검사 추가
- Local Agent source/CMD/project 정적 회귀검사 6종 추가

---

# VisionQC v4.4.23

## 안정화 / 정합성
- Simulation Options의 구조 변경(Judgement 추가/삭제/순서변경, Tool 추가/삭제 등)에서도 window/page/options scroll 위치와 focus를 함께 보존합니다.
- Keyword Mode처럼 화면 구조가 바뀌는 설정도 Simulation 전체를 재렌더하지 않고 Position 영역만 부분 갱신합니다.
- Workspace/Folder 선택은 필요한 입력값과 Workspace 구조 영역만 갱신하여 Options scroll을 건드리지 않습니다.
- 누적 CSS 충돌을 차단하기 위해 `visionqc-v4423-clean.css`를 마지막에 로드하는 단일 authoritative layout layer를 추가했습니다.
- Simulation Options 내부 input/select/table/judgement가 패널 밖으로 넘지 않도록 폭/overflow/grid 규칙을 재정의했습니다.

## Live Batch / Log
- Local Agent v0.2.3과 함께 Progress Update=N이면 N/2N/3N... 경계에서 Simulation Status와 Live 분석 Batch가 함께 갱신됩니다.
- Batch=1은 이미지 1장마다 갱신됩니다. 마지막 잔여 Batch는 완료/중지 시 즉시 반영합니다.
- Local VPDL 아래 상세 Progress Log, Auto Scroll, Elapsed, ETA, Images/sec, Batch 표시를 추가했습니다.

## 메뉴 / 브랜드
- HSAGP 참고 화면처럼 항상 보이는 좌측 icon rail + 상단 메뉴 버튼 클릭 시 확장되는 drawer 구조로 변경했습니다.
- 하단에 Light/Dark, Language, Login 아이콘 자리만 준비했습니다(기능은 미구현).
- 분류 화면의 기존 `@TOPTEC` 텍스트를 제거하고 사용자가 제공한 TOPTEC 로고 이미지를 적용했습니다.

## VPDL Workspace / Tool
- Workspace 구조는 Simulation 상단의 `Workspace Runtime Structure` 영역에 Stream / Tool Type / Tag / Class / Feature를 표시합니다.
- 구조 읽기 실패 시 실제 오류를 해당 카드와 Progress Log에 표시합니다.
- Stream은 Runtime에서 읽은 목록으로 dropdown을 구성합니다.
- Tool Settings의 Position별 체크박스를 제거했습니다. Tool은 실행 대상으로 체크한 모든 Position에 동일하게 적용됩니다.
- ToolName은 text input으로 유지하며 Runtime에서 발견된 Green Tool이면 초록색, 없으면 빨간색, 구조 미확인이면 중립색으로 표시합니다.
# v4.7.0 / Local Agent v1.2.0

- SQLite 검사 이력 Viewer와 날짜별 NG율, Cell/Position/Tool/결과 필터, 페이지 조회를 추가했습니다.
- 대용량 CSV를 Agent가 줄 단위로 SQLite에 직접 적재하도록 추가했습니다.
- 파일명 Position 기반 Green Workspace 자동 선택 AI 검사와 Tool별 Green Heatmap Overlay 전환을 추가했습니다.
- History Service/CSV Importer/SQLite Store 문서와 회귀 테스트를 추가했습니다.
- 설정 아이콘을 SVG 톱니바퀴로 교체했습니다.
# v4.7.31 (2026-09-11)

- Cell별 Score 이미지 탐색 순서를 그래프의 낮은 Score → 높은 Score 순서와 통일하고 양끝 이동을 차단했습니다.
- 날짜별 NG율 그래프 첫 점과 마지막 점에 좌우 여백을 추가했습니다.
- Position별 Tool NG 구성의 실제 NG 최소와 Threshold를 줄바꿈해 좁은 카드의 겹침을 없앴습니다.
- Runtime에서 발견한 최상위 Green/Red Tool을 기존 설정을 보존하면서 자동 추가해 Edge 같은 비기본 Tool도 검사·CSV·분석에 포함되게 했습니다.

# v4.7.32 (2026-09-14)

- 저장된 CSV/XLSX 결과를 다시 불러올 때 이전에 선택한 대시보드 날짜 필터를 해제하도록 수정했습니다.
- 결과 파일 교체·제거·전체 초기화 뒤 메인 대시보드를 현재 입력 전체로 다시 집계합니다.
