# 뉴로클 순차 JPEG 입력 공유 — 현장 실험 (opt-in, 검증 전)

기준: 작업 트리 `1b42d80`. 버전·릴리스 매니페스트 변경 없음. 기본 동작은 바뀌지 않는다.
**네이티브 결과 일치와 성능은 확인되지 않았다.** 아래 A/B를 대상 PC에서 실제 SDK·라이선스·모델로 마칠 때까지 효과를 주장하지 않는다.

## 1. 무엇을 바꾸나

- 환경 변수 `VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT=1`이 **Agent 시작 시** 있으면, Agent가 띄우는 `VisionQC.NeurocleRunner.exe`가 이를 물려받는다(Runner 시작 때 1회 읽음).
- 기본(변수 없음): 지금과 같다. 이미지 1장마다 모델별로 `InputV2`를 만들고 `extend(path, channels)`를 호출한다(모델 5개 → 경로 extend 5회).
- 켜짐 + 조건 충족: 이미지 1장에 `nrt.InputV2` 하나를 만들어 `extend(path, channels)`를 **1회** 호출하고, 같은 Input을 각 모델의 `PredictorV2.predict(input)`에 요청 순서대로 동기 전달한다. 각 모델의 Result는 다음 모델 전에 읽고 해제하며, Input은 마지막 Result 해제 후(실패 시에도) 해제한다. 다른 이미지에 재사용하지 않는다. Neuro-R 예제(MultiModelExample.cs 72–96)의 순차 분류 사용 형태와 같다.
- 디코딩·버퍼 복사·병렬 공유 쓰기는 하지 않는다. 모델별 전처리는 SDK가 각 `predict` 안에서 그대로 수행한다.

### 적용 조건 (이미지 단위, 하나라도 어긋나면 기존 모델별 경로)

- Runner가 SDK V2 바인딩으로 컴파일됨(`VISIONQC_PREDICTOR_V2`, 기존 V2 판정과 동일).
- 이미지 확장자 `.jpg`/`.jpeg`(대소문자 무관). PNG·BMP·TIFF는 제외.
- 동시 실행 모델 수(parallelism) 1.
- Position의 모델이 2개 이상이고 모두 `.net`, 모두 PredictorV2로 열렸고, 모두 분류(ModelType 1), 서로 다른 Predictor.
- 제외: V1 Predictor(Neuro-T 4.x 대체 로드), `.nrpd`, `.nrfc` Flowchart, 분할·이상 모델, 섞인 Position, 단일 모델, 병렬, OpenVINO 요청에서 조건 미충족 시.

### 실패 처리

- 모델 조회·`extend`·SDK 상태·Result 검사는 기존 경로와 같은 모델 순서 지점에서 실행되므로 첫 실패의 scope·kind(input/sdk/result/config/worker)와 메시지가 같다. 부분 결과는 반환하지 않는다.
- 공유 경로 실패를 다른 방식으로 재시도하거나 분류 결과를 추정하지 않는다(실패는 그대로 보고).
- 알 수 없는 V2 동작(예: SDK가 predict 중 Input을 바꾸는 경우)은 이 코드가 판단하지 않는다. 아래 A/B의 결과 동일성 비교로만 드러난다.

## 2. 진단 로그 (Agent `logs\agent-*.log`, 이미지별 출력 없음)

변수가 없으면 아래 줄은 생기지 않는다. Runner stdout JSON 프로토콜은 그대로이며, 변수가 켜졌을 때만 load 응답에 `sharedJpegInput`, 공유 경로를 탄 이미지의 응답에 `sharedInput:true`가 추가된다(결과 CSV·`NeurocleRawJson`에는 들어가지 않는다).

```
NEUROCLE_SHARED_INPUT | Load | Feature=enabled | Scope=serial .jpg/.jpeg, 2+ PredictorV2 .net classification models | Verified=false (native parity and performance unverified)
NEUROCLE_SHARED_INPUT | Run | Feature=enabled | SharedImages=4 | SharedFailed=0 | Processed=5 | Failed=0 | Parallelism=1 | Verified=false
```

- `Feature=enabled`: 켜짐. `unavailable`: SDK 바인딩에 PredictorV2가 없어 사용 불가. `ignored`: 값이 정확히 `1`이 아님.
- `SharedImages`: 공유 경로로 성공한 이미지 수. `SharedFailed`: 공유 경로에서 실패한 이미지 수(이미지 실패와 Config 중단 포함). 둘 다 0이면 이번 실행에서 조건을 만족한 이미지가 없었다.
- 이 수는 **경로 extend 호출 횟수**의 근거일 뿐이다. SDK 내부 디코딩 횟수를 뜻하지 않는다.

## 3. 합성 테스트 (개발 PC)

`LocalAgent_v0.2.12\tests\neurocle-native.ps1 -ScratchRoot <Vision_QC\Temp 아래 폴더>` (Core Worker를 다시 빌드한 뒤). `VerifySharedJpegInput`이 가짜 SDK의 `input-trace.txt`로 확인하는 것:
기본 5회 extend ↔ 켜짐 1회, 결과 행 완전 일치, 이미지별 새 Input·Result→Input 해제 순서, 실패 이미지·kind·메시지 동일(SDK 상태 실패, extend 실패, Score 배율 Config 중단), 병렬·V1·분할·`.nrpd`·Flowchart·PNG·단일 모델 대체 경로, `ignored`/`unavailable`, 로드 1줄·실행 1줄 로그.
합성 SDK이므로 실제 Neuro-R의 결과 일치·디코딩 횟수·속도는 증명하지 않는다.

## 4. 대상 PC 실행 (설치 Agent 교체 없음)

후보 빌드는 설치 폴더와 다른 곳에서 실행하고, 설치 파일·설정·SDK·프로토콜 등록은 건드리지 않는다.
Core Worker 포트는 17891 고정이고 Web 화면도 17891에만 연결하므로, 시험 중에는 설치 Agent를 **잠시 종료**하고 같은 포트에서 후보를 실행한다.
Launcher(`VisionQC.LocalAgent.exe`)는 `%LOCALAPPDATA%\VisionQC\LocalAgent\vpdl-worker.version`을 쓰므로 쓰지 않고 Core Worker를 직접 실행한다.

```powershell
# 0) 준비: 후보 빌드 출력(Launcher\bin\x64\Release 전체)을 별도 폴더로 복사해 둔다.
#    사본에 Web 폴더가 없으면 설치 폴더의 Web 폴더를 사본으로 복사한다(설치 폴더는 읽기만).
$candidate = 'C:\VisionQC_FieldTest\shared-input-1b42d80'   # 후보 빌드 사본 (Web, Workers\Core 포함)
$work      = 'C:\VisionQC_FieldTest\shared-input-data'      # 시험 전용 DB·Runner 캐시
New-Item -ItemType Directory -Force $work | Out-Null

# 1) 설치 Agent 일시 종료 (제거·교체 아님). 이후 17891이 비어 있어야 한다.
try { Invoke-RestMethod -Uri 'http://127.0.0.1:17891/api/agent/exit' -Method Post -ContentType 'text/plain' -Body '{}' -TimeoutSec 3 | Out-Null } catch {}
Start-Sleep 2; Test-NetConnection 127.0.0.1 -Port 17891 -InformationLevel Quiet   # False 확인

# 2) 이 PowerShell 창에만 적용되는 환경 (창을 닫으면 사라진다)
$env:VISIONQC_AGENT_HOME      = $candidate                               # 로그: $candidate\logs
$env:VISIONQC_HISTORY_DB_PATH = Join-Path $work 'history.sqlite'          # 이력 DB·neurocle 캐시: $work

# 3) A (기본) — 변수 없음
Remove-Item Env:VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT -ErrorAction SilentlyContinue
Start-Process "$candidate\Workers\Core\VisionQC.CoreWorker.exe"
#    ... 화면에서 Runtime File Load → Simulation. 끝나면:
Invoke-RestMethod -Uri 'http://127.0.0.1:17891/api/agent/exit' -Method Post -ContentType 'text/plain' -Body '{}' -TimeoutSec 3

# 4) B (실험) — 변수 1. Agent를 다시 시작하고 Runtime File Load를 다시 해야 적용된다.
$env:VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT = '1'
Start-Process "$candidate\Workers\Core\VisionQC.CoreWorker.exe"
#    ... 같은 순서로 실행 후 같은 방법으로 종료.

# 5) 복구: 후보 종료 확인 → PowerShell 창 닫기 → 평소 방법(바로가기)으로 설치 Agent 시작.
```

- 브라우저: 결과 폴더 등 화면 설정이 운영 설정에 저장되지 않도록 별도 프로필을 쓴다. 예: `chrome.exe --user-data-dir=C:\VisionQC_FieldTest\chrome-profile http://127.0.0.1:17891/`
- 이력 저장 질문에는 저장하지 않거나(시험 DB `$work`에만 저장됨) 필요 시 저장한다. 운영 DB에는 쓰지 않는다.
- 결과 폴더는 시험 전용(`C:\VisionQC_FieldTest\out\<장치>_<A|B>_<회차>`)으로 매번 바꾸고, CSV 최대 행 수를 이미지 수보다 크게 해 파일 하나로 받는다.

## 5. A/B 절차 (CPU, GPU 각각)

### 고정 조건 (A와 B 동일)

SDK 폴더·버전(Status `sdkVersion`), 라이선스, 모델 파일(SHA-256: `Get-FileHash <모델>`), ROI(모델에 내장 — 같은 모델 파일이면 같음), Position 안 모델 순서, 정상 클래스·Score 배율, Threshold 사용 여부, FP16, 채널, 장치·장치 번호, 동시 실행 수 **1**, CAM 저장 설정, 이미지 폴더(JPEG 수 기록)·순서, 저장 드라이브, AC 전원·전원 계획, 다른 작업 없음.

### 순서

1. 장치별 준비 실행 1회(버림) 후 A1, B1, A2, B2 (가능하면 A3, B3) 번갈아 실행. 실행마다 Agent 재시작 + Runtime File Load.
2. 먼저 **A1 대 A2**로 재현성을 본다. GPU 등에서 A끼리도 다르면 B 비교는 그 차이 범위와 나란히 보고한다(완전 일치를 가정하지 않음).

### 실행됨 확인

- A 로그: `NEUROCLE_SHARED_INPUT` 줄이 **없어야** 한다.
- B 로그: `Load | Feature=enabled`, 그리고 `Run | SharedImages + SharedFailed` = 조건을 만족한 이미지 수(일반적으로 처리한 JPEG 수). `unavailable`/`ignored`이거나 `SharedImages=0`이면 실험이 실행되지 않은 것이다.
- `NEUROCLE_LOAD`의 `Api=PredictorV2:<모델 수>` 확인(V1이 섞이면 대상 아님).

### 결과 동일성

```powershell
$a = 'C:\VisionQC_FieldTest\out\gpu_A_1\results_*.csv' | Resolve-Path | Select-Object -First 1
$b = 'C:\VisionQC_FieldTest\out\gpu_B_1\results_*.csv' | Resolve-Path | Select-Object -First 1
(Get-FileHash $a).Hash -eq (Get-FileHash $b).Hash          # True = 모든 행·점수·NeurocleRawJson 바이트 동일
Compare-Object (Get-Content $a) (Get-Content $b) | Select-Object -First 20   # 다르면 차이 행
```

- 행에는 실행 시각이 없으므로 같은 입력이면 CSV가 바이트 단위로 같아야 한다(파일 이름의 시각은 무관).
- 비교 항목: `Total_result`, Tool별 `_result`·`_score`, `NeurocleRawJson`의 `predictedClass`·`rawScore`·`probabilities`, 실패 이미지 목록·kind(Status `failures`, 로그 `NEUROCLE_IMAGE_FAILED`).
- 하나라도 다르면(A끼리 같은데 B만 다름) 실험을 중단하고 해당 이미지·모델 순서·장치를 기록한다. 평균으로 덮지 않는다.

### 속도

- 각 실행의 `*_benchmark.json`: `predictMs`, `elapsedMs`, `imagesPerSecond`, `processed`, `failed`, `toolExecutions`, `loadMs`. 로그 `NEUROCLE_RUN`의 `PredictMs`·`ChildCpuMs`(CPU 시간)도 함께 기록.
- 이미지별 지연 로그는 없다. 집계 값의 A/B 차이와 A끼리의 차이를 함께 표로 남긴다.

### 구분해서 보고할 것

| 항목 | 근거 | 주의 |
|---|---|---|
| 경로 extend 호출 수 | 코드 경로 + `SharedImages` (모델 N개면 N→1) | 호출 수일 뿐 |
| SDK 디코딩 횟수 | **미확인** | SDK가 predict 안에서 다시 디코딩하거나 모델별로 변환할 수 있다. 확인하려면 별도 계측(예: 허용될 경우 Process Monitor로 이미지 파일 ReadFile 횟수 — 파일 읽기 수이지 디코딩 수는 아님) |
| 지연·처리량 | benchmark JSON, `NEUROCLE_RUN` | A끼리 편차와 비교 |
| 결과 동일성 | CSV 해시·행 비교 | A끼리 재현성 먼저 |

### 기록표 (장치별)

| 실행 | Feature | SharedImages/SharedFailed | processed/failed | predictMs | elapsedMs | imagesPerSecond | ChildCpuMs | CSV SHA-256 |
|---|---|---|---|---|---|---|---|---|
| A1 | (없음) | – | | | | | | |
| B1 | enabled | | | | | | | |
| A2 | (없음) | – | | | | | | |
| B2 | enabled | | | | | | | |

이 표가 채워지고 A/B 결과 동일성이 확인되기 전까지 상태는 **검증 전(Verified=false)** 이다.
