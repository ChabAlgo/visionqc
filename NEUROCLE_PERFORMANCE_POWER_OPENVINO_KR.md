# 검사 전원 힌트 · OpenVINO CPU 운영 안내 (4.8.31 / Agent 1.4.31 작업 패치)

이 문서는 버전 변경 없이 작업 트리에 적용한 초기 패치의 동작, 로그 해석, 현장 A/B 절차를 정리한다.
**현장 개선 또는 OpenVINO 지원을 주장하지 않는다.** 대상 PC에서 실제 라이선스·모델로 측정하기 전까지 모든 효과는 미확인이다.

## 1. 현장 관찰 (원인 미확인)

- Windows 10 19045 / i7-12700에서 이미지당 지연이 변동했다: 뉴로클 CPU 약 285 ms → 2,800~2,968 ms, VPDL 약 120 ms → 175 ms.
- CPU 코어 배치(P/E 코어), EcoQoS 제한, GPU 클럭 저하 중 무엇이 원인인지 확인되지 않았다. 이 패치는 가설 하나(실행 프로세스의 전원 제한)를 줄이는 시도이며 해결책이 아니다.

## 2. P0 — 검사 중 전원 힌트

| 힌트 | 대상 | 범위 | 해제 |
|---|---|---|---|
| Process QoS (SetProcessInformation `ProcessPowerThrottling`, `EXECUTION_SPEED`만 제어, StateMask 해제 = HighQoS) | 실제 추론 프로세스: `VisionQC.NeurocleRunner.exe`(Agent가 자식 핸들로 적용), VPDL 내부 실행 Agent/Worker 프로세스 자신, 독립 `VisionQC.GreenRunner.exe` 자식, 병렬 Position Worker 각각 | 한 번의 Simulation(배치) 동안 | 배치 종료 시 이전 상태로 복원. 이전 상태를 읽지 못하면 system-managed(Windows 기본)로 복원. 이미 종료된 프로세스는 복원하지 않고 기록만 남김 |
| 절전 방지 (PowerCreateRequest + PowerSetRequest `PowerRequestSystemRequired`) | 배치를 실행하는 프로세스 | 배치 실행 중에만 (QoS와 독립) | finally에서 PowerClearRequest + CloseHandle. 완료·Stop·오류·Worker 종료·시간 초과 모두 해제. Stop 후 모델이 로드된 채 남아도 해제됨 |

하지 않는 것: CPU Affinity, 우선순위 클래스 상향(Normal 유지), SDK 소유 스레드 상태 변경, 화면 켜짐 요청, 전원 계획·드라이버·전역 정책 변경, 이미지별 로그.
뉴로클 Runner의 JSON stdout 프로토콜은 건드리지 않는다(QoS는 Agent가 자식 핸들로 적용하고 Agent 진단 로그에 기록).
단일 이미지 AI SUGGEST/수동 검사와 병렬 Coordinator 자신에는 QoS를 적용하지 않는다(Coordinator는 절전 요청만 보유).

### 로그 (Agent `logs\agent-*.log`, 배치당 진입 1줄 + 종료 1줄)

```
POWER_REQUEST | Neurocle simulation | SystemRequired=held
POWER_QOS | NeurocleRunner | PID=1234 | Apply=HighQoS | Result=OK | Prior=system-managed
POWER_QOS | NeurocleRunner | PID=1234 | Restore=system-managed | Result=OK
POWER_REQUEST | Neurocle simulation | Released | Clear=OK | Close=OK
```

- `Result=Win32=<코드> (<메시지>)`: OS가 거절한 실제 오류. 검사는 그대로 진행된다.
- `Result=Unavailable <예외>`: 해당 API가 없는 OS. 검사는 그대로 진행된다.
- `Prior=unread (Win32=…)`: 이전 QoS를 읽을 수 없는 OS(예: GetProcessInformation 미지원). 이 경우 system-managed로 복원한다.
- VPDL: `VPDL simulation`, 실행 모드별 `VPDL green in-process` / `VPDL blue in-process` / `VPDL integrated in-process` 및 `GreenRunner` 라벨을 사용한다.

### 현장 A/B (대상 PC, 미실시)

1. 시험 PC, AC 전원, 전원 계획, SDK, 라이선스, 모델 SHA-256, 이미지 순서, 저장 드라이브와 옵션을 맞춘다. 뉴로클 CPU 5병렬과 VPDL은 각각 측정한다. VPDL은 양쪽 빌드에서 제품·API 버전과 실행 Worker까지 같게 맞춘다. 같은 준비 실행 뒤 기준 빌드(A)와 후보(B)를 번갈아 두 번 이상 실행한다.
2. 각 실행에서 전면 조작 중, 최소화 상태, 무조작으로 화면이 자동으로 꺼진 뒤의 구간을 기록한다. 화면 꺼짐·복귀 시각과 해당 구간의 이미지 번호를 맞춰 급락이 얼마나 오래 이어지는지 비교한다.
3. 이미지별 측정이 가능한 로그나 별도 계측에서 구간별 p50·p95·p99와 100장 이동 평균을 계산한다. 집계는 뉴로클 `*_benchmark.json`의 `predictMs`, `elapsedMs`, `imagesPerSecond`, `processed`, `toolExecutions`와 진단 로그의 `NEUROCLE_RUN`, VPDL의 진행 로그로 대조한다. 가능한 경우 같은 시각의 Windows ETW 스케줄링·클럭과 NVIDIA GPU 클럭/P-state를 함께 기록한다.
4. 후보에서 각 검사 워커의 `POWER_QOS … Result=OK`와 배치의 `POWER_REQUEST … Released`를 확인한다. `powercfg /requests`를 검사 전·중·후에 확인하고 완료·Stop·오류 및 강제 종료 후 이 검사에서 생성한 요청만 사라지는지 본다. 정상 Stop 뒤에는 모델을 다시 로드하지 않고 검사를 시작할 수 있는지도 확인한다.
5. 양쪽 CSV에서 OK/NG·점수·실패 수를 비교한다. 활성 구간 대비 유휴·화면 꺼짐 구간 허용 편차는 측정 전에 정한다. 재발 여부와 개선 폭, 오류 건수 및 판정 일치를 따로 기록한다.

## 3. P1 — OpenVINO CPU (시도 가능 ≠ 검증됨)

### 선택 가능 조건 (Agent가 SDK에서 직접 확인)

- `csharp\nrt.cs`의 `enum DevType`에 공식 항목 `DEVICE_OPEN_VINO_CPU`가 있어야 한다(설치 SDK 5.0.4: `DEVICE_OPEN_VINO_CPU=6`, `DEVICE_OPEN_VINO_GPU=7`, `DEVICE_OPEN_VINO_NPU=8`). 사용 중단된 `DEVICE_OPEN_VINO`, GPU/NPU 항목, 다른 철자는 쓰지 않는다. Runner는 이 이름을 실행 시 해석하므로 해당 항목이 없는 이전 SDK에서도 그대로 컴파일된다.
- PredictorV2 API가 있어야 한다. **OpenVINO 요청은 V1 Predictor로 대체하지 않는다.** PredictorV2가 거절하면 그 오류를 그대로 보고한다.
- `lib\Release`(하위 폴더 포함)에 OpenVINO core(`openvino.dll` 또는 `inference_engine.dll`)와 CPU plugin(`openvino_intel_cpu_plugin.dll` 또는 `MKLDNNPlugin.dll`)이 있어야 한다.
- 화면 상태: `/api/status` 응답 `neurocle.openvino`의 `attemptable`, `openvino.reason`, `openvino.deviceType`, `openvino.runtimeFiles`; `openvino.verified`는 항상 `false`.

### 제약

- API/Web 장치 값은 `openvino-cpu`(설정 저장값 포함). `cpu`·`gpu`는 기존과 같다.
- 장치 번호 0, FP32만(FP16 거절), `.net`과 `.nrfc`, 순차 실행(동시 실행 모델 수 1, 현장 비교 전까지 유지).
- `.nrfc` Flowchart는 FlowchartV2에 같은 `DEVICE_OPEN_VINO_CPU`·번호 0을 넘긴다(NRT_DOC 5.0 `API/FlowchartV2.html`·`API/PredictorV2.html`의 장치 선택, `API/Device.html`의 OpenVINO-CPU 장치 1개·번호 0). 단계 메타데이터·CAM·FP32 처리는 CPU/GPU와 같다. 시도만 허용하며, 실제 모델의 로드 여부·Export ON/OFF 호환·점수 A/B는 현장 확인 대상이다.
- `.nrpd`(GPU 최적화 Predictor)는 거절. OpenVINO Predictor 변형은 지원 근거가 확인될 때까지 **보류**.
- 오류 시 다른 장치(CPU/GPU)로 자동 전환하지 않는다. 장치는 로드 시그니처에 포함되어 CPU/GPU로 바꾸면 Runtime File Load를 다시 해야 한다.
- 기존 CPU/CUDA 동작과 Neuro-R 5.x PredictorV2/InputV2 + V1 대체, 1.4.31의 Stop 후 모델 유지는 그대로다.
- 보류: OpenVINO GPU/NPU, 모델 캐싱, 병렬 한도, 디코딩 공유 평가(P2).

### 로그

```
NEUROCLE_LOAD_START | Device=openvino-cpu:0 | FP16=False | Models=1 | Flowchart=False | SDK=… | DeviceType=DEVICE_OPEN_VINO_CPU
NEUROCLE_OPENVINO_LOAD | Outcome=loaded | DeviceType=DEVICE_OPEN_VINO_CPU | Models=a.net | Verified=false (A/B with the licensed model pending)
NEUROCLE_OPENVINO_LOAD | Outcome=failed | Phase=sdk-load | OpenVINO CPU에서 모델을 열지 못했습니다 (a.net). PredictorV2: …
```

### Export ON/OFF 실측 A/B (대상 PC, 라이선스 DLL·실제 모델, 미실시)

Neuro-T에서 같은 학습 모델을 OpenVINO Export **ON**과 **OFF**로 각각 내보낸다. Export OFF 모델이 거절될 것이라고 가정하지 않는다. 실제 로드 결과(`NEUROCLE_OPENVINO_LOAD`)를 그대로 기록한다.

1. 안정성 기준: 같은 모델·같은 이미지 집합을 CPU로 2회 실행해 이미지별 출력이 재현되는지 먼저 확인한다(`tests\score-repeatability.ps1` 방식 참고). 재현되지 않는 항목은 비교에서 따로 표시한다.
2. Export ON·OFF 모델을 각각 일반 CPU·OpenVINO CPU·기존 CUDA GPU에서 시도하고, 로드 성공 여부부터 기록한다. 일반 CPU와 OpenVINO CPU의 기본 비교에는 같은 모델 파일과 동시 실행 수 1을 사용하며 GPU 비교도 동일 입력·동시 실행 수에서 기록한다. 일반 CPU·CUDA GPU의 기존 5병렬 속도는 별도 열에 적는다. 이미지 폴더·채널·Threshold·Score 배율·정상 클래스·Position·저장 장치를 통일한다.
3. 이미지별 비교(결과 CSV의 `FullPath` 기준, 순서는 큐 순서 그대로): `Total_result`, Tool별 `_result`·`_score`, `NeurocleRawJson`의 `predictedClass`·`rawScore`·`probabilities`.
4. 집계 비교: OK/NG 개수, 판정이 바뀐 이미지 목록, 점수 차이 분포(최대·평균 절대 차), 실패 이미지(`failures`) 수.
5. 처리량 비교(`*_benchmark.json`): `loadMs`, `elapsedMs`, `predictMs`, `imagesPerSecond`, `toolExecutions`·`plannedToolExecutions`(실제 Tool 실행 수), 같은 `total`·`processed`.
6. 기록: SDK 버전(Status `sdkVersion`), `openvino.runtimeFiles`, 모델 파일명·Export 설정, Windows 빌드, CPU, 전원 계획.
7. 판정: 측정 기준값과 허용 차이를 정하기 전에는 “점수 동일”이나 “OpenVINO 지원”을 주장하지 않는다. 화면의 “OpenVINO CPU (검증 전)” 표시는 이 A/B가 끝날 때까지 유지한다.

## 4. 화면

- 실행 장치에 `OpenVINO CPU (검증 전)`을 추가했다. Agent가 시도 가능하다고 알릴 때만 선택할 수 있고, 아니면 Agent가 보낸 이유를 표시한다.
- Simulation Start가 비활성이면 그 이유를 버튼 아래와 버튼 툴팁에 표시한다. Runtime File Load는 의도대로 모든 모델의 `판정 기준 확인`을 해제하며, 이때 확인이 필요한 Position·모델을 함께 보여 준다.
