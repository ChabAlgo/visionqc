# 뉴로클 시뮬레이션

시뮬레이션 상단의 **뉴로클** 탭에서 Neuro-R 모델을 설정합니다. VPDL 설정과 별도로 저장하며, 기존 이미지 분류 기능은 변경하지 않습니다.

## 실행 순서

1. Agent가 이 PC의 표준 설치 위치에서 Neuro-R SDK를 찾습니다. 다른 버전을 쓰거나 자동 감지에 실패하면 **SDK 폴더 수동 지정**에서 설치 폴더를 선택합니다. 입력한 경로가 우선이며, 칸을 비우면 자동 감지합니다. 폴더 안에 `csharp/nrt.cs`와 `lib/Release/nrt.dll`이 있어야 합니다. Neuro-T 설치 폴더만 지정하면 실행되지 않습니다.
2. CPU 또는 CUDA GPU와 장치 번호를 선택합니다. CPU 번호는 0입니다. 이미지 채널 수는 학습 조건에 맞춰 1 또는 3으로 설정합니다. SDK가 허용할 때만 **OpenVINO CPU (검증 전)**를 고를 수 있으며(공식 `DEVICE_OPEN_VINO_CPU` 장치, .net은 PredictorV2 전용·V1 대체 없음, .nrfc는 FlowchartV2, FP32·순차만), 모델 지원과 결과 일치는 [실측 A/B 절차](NEUROCLE_PERFORMANCE_POWER_OPENVINO_KR.md)로 확인하기 전까지 검증되지 않은 상태입니다.
3. Position별 실행용 모델 파일을 지정합니다. 검사 이름은 SDK의 모델 이름 또는 Flowchart 단계의 불량 이름을 사용합니다. 해당 GPU에 최적화된 `.nrpd` Predictor도 선택할 수 있습니다. CPU에서는 `.net`을 사용합니다.

   Neuro-R 5.x SDK는 모델을 만든 Neuro-T 버전에 따라 API가 다릅니다. Neuro-T 5.x(Axion 포함) `.net`·`.nrpd`는 `PredictorV2`와 `InputV2`로만 열리고, Neuro-T 4.x 모델은 `Predictor`와 `Input`을 사용합니다. SDK의 `nrt.cs`에 `PredictorV2`·`ModelV2`·`InputV2`가 있으면 Agent는 `PredictorV2`로 먼저 열고, 실패하면 `Predictor`로 다시 엽니다. 둘 다 실패하면 두 API의 오류를 함께 표시합니다. 각 모델을 연 API는 진단 로그 `NEUROCLE_LOAD`의 `Api=`(예: `Api=PredictorV2:5`)에 기록합니다. V2 API가 없는 SDK에서는 이전처럼 `Predictor`만 사용합니다.

   `.nrfc`는 FlowchartV2를 제공하는 SDK에서 실행합니다. 각 단계가 `OK`와 서로 다른 불량 한 종류를 검사하고, `OK`일 때만 다음 단계로 진행하는 순차 이진 분류 Flowchart를 지원합니다.
4. 검사 이미지 폴더를 추가합니다. 서로 다른 경로의 같은 이름 폴더도 추가할 수 있습니다. 겹치는 폴더를 추가해도 동일 Position의 같은 전체 경로는 한 번만 검사합니다. 설정에 등록된 이미지 제외 폴더와 디렉터리 링크는 건너뜁니다.
5. **Runtime File Load**를 누릅니다. 초기 최적화에는 몇 분이 걸릴 수 있습니다. 로드 후 실제 Neuro-R 런타임 버전과 모델 이름·유형·클래스를 표시합니다. 선택한 CPU·GPU 장치가 로드된 Runtime과 같으면 준비 상태를 표시하고, 다르면 Runtime File Load를 다시 실행하도록 안내합니다.
6. 단일 모델의 정상 클래스와 Score 기준을 확인한 뒤 **판정 기준 확인**을 선택합니다. 임의로 0번 클래스나 `OK`라는 이름을 정상으로 가정하지 않습니다. 순차 이진 분류 Flowchart는 단계별 실제 클래스가 `OK`와 불량으로 명시된 경우에만 쓰며, 화면에 표시된 순서와 판정 규칙을 확인합니다.
7. Output 폴더와 CSV 분할 설정을 확인한 뒤 **Simulation Start**를 누릅니다. 중지 버튼은 뉴로클 전용 실행 프로세스만 중지합니다. 진행 중인 이미지 1장의 추론을 마치고 기록한 뒤 이미지 사이에서 멈추므로, 로드한 모델이 유지되어 재로드 없이 다시 시작할 수 있습니다. 진행 중인 이미지가 15초 안에 응답하지 않으면 실행 프로세스를 종료하고 모델을 해제합니다(진행 상태에 `모델 해제됨` 표시). 중지한 실행은 이력 DB에 저장할 수 없고 **결과 보기**로 확인합니다.

## 판정과 Score

현재 연결한 유형은 분류(1), 분할(2), 이상 분류(7), 이상 분할(8)입니다. 다른 유형은 명확한 안내와 함께 실행을 막습니다.

- **분류:** SDK의 예측 클래스가 지정한 정상 클래스이면 OK, 그 밖의 유효한 클래스이면 NG입니다. Tool Score는 정상 클래스를 제외한 클래스들의 최대 확률입니다. 정상 클래스에 대한 확신도와 NG 확률을 혼동하지 않아야 합니다.
- **분할·이상 분할:** 정상 클래스를 제외한 검출 Blob이 있으면 NG입니다. Tool Score는 해당 Blob의 최대 확률입니다. 검출 Blob이 없으면 OK입니다.
- **이상 분류:** 원시 이상 점수가 사용자가 지정한 NG 기준 이상이면 NG입니다.
- **Flowchart:** 실제로 실행된 단계마다 불량 이름, OK/NG 판정, 불량 확률을 Tool 결과로 저장합니다. 첫 NG에서 멈추며 이후 단계는 CSV에서 공란이고 DB에 행이 생성되지 않습니다. 확정 판정이 비거나 실행 순서가 맞지 않으면 해당 이미지를 처리 실패로 기록합니다(아래 **이미지별 처리 실패**). 전체 판정과 Score도 기존 계산 방식으로 유지하며, 원시 전체 Score와 단계별 근거는 CSV의 `NeurocleRawJson`에 보존합니다.
- **Score 배율:** 대시보드 Score는 `원시 Score / 배율`입니다. 일반적인 0~1 확률에는 1을 사용합니다. 모델마다 다른 이상 점수의 범위를 자동으로 추측하지 않습니다. 계산 결과가 0~1을 벗어나면 점수를 잘라내지 않고 오류로 중지합니다.
- **모델 Threshold 적용:** Predictor의 `threshold_flag`에 전달합니다. 대시보드의 Tool별 Threshold는 기존 방식대로 원래 NG 결과를 추가로 필터링합니다.
- **ROI와 전처리:** 원본 경로를 SDK의 `Input.extend`에 전달하고 모델에 저장된 ROI·전처리는 Predictor가 처리합니다. VisionQC에서 별도로 크롭하거나 PNG로 변환하지 않습니다.

- **Flowchart Heatmap:** 오른쪽 **Simulation Options → Heatmap**에서 **NG Heatmap 저장 (CAM)**을 켜면 불량을 판정한 단계의 CAM을 저장합니다. SDK가 제공한 ROI 좌표와 CAM 크기가 원본에 맞으면 해당 영역 위에 CAM을 합성합니다. 원본과 위치를 확인할 수 없는 경우에는 SDK의 CAM을 단독 PNG로 저장합니다. **HeatMap Alpha %**(기본 55%)와 **Alpha Cut**(기본 25)을 바꾸면 다음 검사에서 저장하는 합성에 반영됩니다. CAM 저장을 켜거나 끌 때는 **Runtime File Load**를 다시 실행합니다. 저장 위치는 Output 아래의 `VisionQC_Neurocle_Heatmap`이고, 다음 검사에서 이 폴더는 자동 제외합니다. 결과와 이력의 이미지 뷰어에서 해당 Tool의 **Heatmap** 탭을 열 수 있습니다. 기존 결과에는 그때 저장한 PNG가 표시됩니다. 단계 판정과 Score가 확정된 뒤 SDK가 그 단계의 CAM을 주지 않거나 CAM 형식이 올바르지 않거나, 실행 프로세스가 CAM을 저장했다고 보고했지만 파일이 없으면 이미지 처리 실패가 아니라 CAM 경고입니다. 판정·Score·CSV 행·이력은 그대로 기록하고 해당 Tool의 CAM 경로만 비웁니다. 진단 로그에 `NEUROCLE_CAM_WARNING`(Position, 전체 경로, Tool, 사유)을 남기고 실행의 `warning`에 건수를 표시합니다. CAM 파일을 쓰지 못한 경우는 이와 달리 저장 실패(`storage`)로 중지합니다.

CSV에는 Date, Time, Cell ID, Position, 정확한 입력 FullPath, 모델 파일명, 전체 결과, Tool별 결과·Score·CAM 경로를 기록합니다. 기존 CSV와 이력의 이름은 당시 저장된 결과를 따르며 새 검사부터 SDK 이름을 사용합니다. `NeurocleRawJson`에는 원시 Score, 예측 클래스 번호·이름과 분류 확률을 보존합니다. 임시 결과 DB에는 실행 설정과 실제 모델 클래스 목록도 함께 저장합니다.

## 데이터·실행 분리

이미지 목록은 SQLite의 중복 방지 큐에 저장하고, 최대 128개 경로씩 읽습니다. 원본 이미지나 전체 결과를 브라우저 배열에 적재하지 않습니다. 결과는 기존 분석 엔진을 통해 증분 집계하며, CSV 분할과 날짜별 저장 옵션을 지원합니다. 완료 후 Yes/No로 영구 검사 이력 저장 여부를 선택하고, No 이후에도 DB 저장 버튼으로 저장할 수 있습니다.

뉴로클 DLL은 별도 프로세스에서 실행합니다. 로드 실패, 네이티브 종료, 중지, 응답 시간 초과를 Agent에 전달합니다.

### 이미지별 처리 실패

한 이미지에서만 생긴 오류는 그 이미지를 건너뛰고 다음 이미지로 진행합니다. 대상은 입력 읽기 실패(`input`), SDK 추론 상태 오류(`sdk`), 판정할 수 없는 SDK 결과(`result`)입니다. 판정이 확정된 뒤의 CAM 누락·형식 오류·CAM 파일 누락은 이미지 처리 실패가 아니라 CAM 경고입니다(위 **Flowchart Heatmap**). 실패한 이미지는 OK/NG로 표시하지 않으며 CSV 행, 결과 DB 기록, CAM 파일을 남기지 않습니다. 연속 실패 수에는 한도가 없어서 손상 파일이 몇 장 이어져도 다음 정상 이미지의 결과를 기록합니다. 상태의 `processed`는 결과가 기록된 이미지 수, `failed`는 실패한 이미지 수입니다. `total`은 그대로 유지하므로 성공률의 분모가 바뀌지 않습니다. 최근 실패 20건은 `failures`(Position, 파일명, 유형, 한 줄 메시지)로 제공합니다. 모든 실패의 전체 경로는 Agent 진단 로그(`NEUROCLE_IMAGE_FAILED`)에 건별로 남으며, 로그 파일은 크기 기준으로 교체됩니다. 화면의 진행 상태에는 실패 건수와 가장 최근 이미지 오류를 표시하며, 실패 전체 목록은 진단 로그에서 확인합니다. 한 장 이상 성공하면 `completed`와 `warning`으로 끝나며 성공한 결과만 이력에 저장할 수 있습니다. `warning`은 실행 메시지로도 저장되어 이력에 저장한 실행에 남습니다.

다음 경우에는 `failed`로 끝나거나 즉시 중지합니다. 이미 기록한 CSV 행과 임시 DB 결과는 유지하고 재시도는 하지 않습니다.

- `errorKind=images`: 모든 이미지가 각각 실패했습니다(예: 연결이 끊긴 이미지 폴더). 실패가 모두 이미지 단위였으므로 로드한 모델은 유지하며, 원인을 고친 뒤 다시 로드하지 않고 실행할 수 있습니다.
- `errorKind=worker`: 실행 프로세스 종료, 5분 응답 초과, 응답 형식 오류, 메모리 부족 등 네이티브 상태 손상입니다. 처리 중이던 이미지 이름을 오류에 표시하고 런타임을 해제합니다. 크래시가 특정 이미지 때문이라는 근거가 없고 GPU 재로드에 수 분이 걸리므로 자동 재로드는 하지 않습니다.
- `errorKind=config`: Score 배율 범위 초과, 검사할 이미지 없음 등 설정 문제입니다. 배율을 넘는 점수만 빠지면 NG가 편향되므로 이미지 실패로 처리하지 않습니다. 로드한 모델을 유지하므로 설정을 고친 뒤 바로 다시 실행할 수 있습니다.
- `errorKind=storage`: 결과 폴더·CSV·DB 저장 실패나 CAM 파일 쓰기 실패입니다. 결과가 잘리거나 NG Heatmap만 빠지는 것을 막기 위해 중지합니다. 로드한 모델은 유지합니다.

`runtime`은 실제로 로드된 장치(`device`, `deviceIndex`), FP16, Threshold, CAM 설정, 모델 경로를 보고합니다. 런타임이 해제되면 `null`이 되며 모델 목록도 비웁니다. 진단 로그의 `NEUROCLE_LOAD_START`는 SDK 호출 전에 선택한 장치·번호, FP16, 모델 수, Flowchart 여부, SDK 폴더를 기록합니다. 로드가 실패하면 `NEUROCLE_LOAD_FAILED`에 같은 장치 정보와 도달 단계(`compile`·`start`는 SDK 호출 전, `sdk-load`는 실행 프로세스가 SDK 로드 중, `metadata`는 응답 확인 중)와 오류를 남깁니다. 장치를 근거로 원인을 추정하지는 않습니다. `NEUROCLE_LOAD`와 `NEUROCLE_RUN`은 장치, 처리·실패·CAM 경고 수, 경과 시간, 실행 프로세스의 CPU 사용 시간(`ChildCpuMs`)을 기록합니다. 뉴로클과 VPDL 검사를 동시에 실행하지 않으며, 다른 엔진의 모델을 로드할 때 이전 엔진의 실행 객체를 정리합니다. VPDL 설정과 모델 원본 파일은 유지합니다.

SDK의 DLL이나 생성된 `nrt.cs`를 설치 패키지에 재배포하지 않습니다. 고객 PC에 설치된 SDK의 공개 C# 바인딩과 VisionQC 연결 소스를 로컬에서 한 번 빌드하여 사용합니다. SDK 또는 연결 소스가 바뀌면 별도 캐시를 생성합니다.

### .net 독립 모델 병렬 추론과 시간 측정

- **설정:** 실행 설정의 정수 `parallelism`(1~5, 기본 1)입니다. 1이면 기존 순차 실행과 같습니다. 2 이상은 활성 Position의 모든 모델이 `.net`일 때만 허용하며, `.nrfc`·`.nrpd`가 하나라도 있으면 로드와 실행 요청을 모두 거부합니다. 값은 이미지마다 실행 프로세스에 전달하고 모델 로드 서명에 포함하지 않으므로 바꿔도 다시 로드하지 않습니다. 실제 동시 실행 수는 Position의 모델 수를 넘지 않습니다.
- **실행 방식:** 이미지 한 장의 모델들을 같은 장치(CPU 또는 CUDA GPU)에서 동시에 추론합니다. 모델마다 이미 로드한 별도 Predictor와 별도 Input·Result를 사용하고, 동시에 실행하는 수는 `parallelism` 이하입니다. 응답은 요청한 모델 순서를 유지하며, CSV·DB 기록은 기존처럼 한 스레드에서 이미지 단위로 합니다. 한 번에 처리하는 이미지는 한 장입니다.
- **오류:** 병렬 실행에서는 한 모델이 실패해도 그 이미지의 나머지 모델까지 끝난 뒤 판정합니다. 실패가 하나라도 있으면 그 이미지는 OK/NG·CSV 행·DB 기록 없이 실패로 처리합니다. 여러 모델이 실패하면 완료 순서와 관계없이 심각도(`worker` > `storage` > `config` > `image`)가 높은 것을, 같으면 앞 모델의 오류를 보고합니다. 그래서 같은 이미지에 이미지 오류와 Score 배율 오류가 함께 있으면 병렬 실행은 항상 `config`로 중지합니다. 순차 실행은 기존처럼 먼저 실패한 모델에서 멈춥니다.
- **측정 결과:** 정상 완료한 검사의 상태에 `benchmark`가 포함됩니다. 필드는 `mode`(`flowchart`, `net-parallel`, `serial`), `device`, `deviceIndex`, `parallelism`, `effectiveParallelism`, `loadMs`(같은 런타임의 마지막 로드 시간, 재로드 전까지 유지), `elapsedMs`(이미지 검색·추론·CSV/DB 기록, 보고서 저장 전까지), `predictMs`(실패 요청을 포함한 실행 프로세스 추론 요청의 벽시계 시간 합), `processed`, `failed`, `total`, `partial`(실패 이미지가 있으면 true), `toolExecutions`(기록된 행에서 실제 실행한 Tool·단계 수), `plannedToolExecutions`, `earlyExitImages`(Flowchart가 첫 NG에서 멈춘 이미지 수), `imagesPerSecond`(성공 이미지 ÷ `elapsedMs`), `reportFile`, `reportError`입니다. 같은 내용을 결과 CSV 옆에 `<CSV 이름>_benchmark.json`으로 저장하며 FP16·Threshold·채널·CAM 저장 설정, Position별 이미지 수, 모델 파일명과 Tool 이름, SDK·Agent 버전, CSV 파일명을 함께 기록합니다. 이미지 경로는 저장하지 않습니다. 실패·중지한 검사에는 `benchmark`와 보고서가 없습니다. 보고서 저장만 실패하면 결과는 유지하고 `reportError`에 사유를 표시합니다. 기존 CSV 열, 결과 DB와 이력 저장 경로는 바뀌지 않습니다.
- **해석 주의:** `.nrfc` Flowchart는 첫 NG 단계에서 멈추고 `.net` 독립 모델은 항상 모두 실행하므로, 두 방식의 실행 Tool 수와 판정 근거가 다릅니다. 이 측정은 시간 기록이며 속도 우열이나 결과 동등성을 보증하지 않습니다. 결과 비교는 별도로 합니다.

**4개 조합 측정 절차(라이선스가 있는 PC):** 같은 이미지 폴더와 Output 폴더, 같은 FP16·Threshold·채널 설정을 사용합니다. 네 조합 모두 **NG Heatmap 저장 (CAM)을 끈 다음 Runtime File Load**를 실행합니다. 현재 CAM 저장은 `.nrfc`에서만 PNG를 생성하므로, 이를 끄면 PNG 저장 시간의 영향을 제외할 수 있습니다. 조합마다 한 번 모델을 로드하고, 검사가 `completed`로 끝난 뒤 `_benchmark.json`을 보관합니다.

1. CPU, 기존 `.nrfc` Flowchart, `parallelism=1` → `mode=flowchart`
2. CPU, 같은 5단계를 대신하는 `.net` 5개, `parallelism=5` → `mode=net-parallel`
3. GPU(같은 `deviceIndex`), `.nrfc` Flowchart, `parallelism=1`
4. GPU, `.net` 5개, `parallelism=5`

지정 시험 PC는 i7‑12700, RAM 64GB, RTX 5070 12GB입니다. 네 조합에서 같은 이미지 폴더와 저장 장치를 사용합니다. 초기 로드 비용은 `loadMs`를 따로 기록합니다. 반복 처리 속도를 비교할 때는 조합마다 워밍업 1회 뒤 **재로드 없이** 같은 설정으로 3회 측정하고 `elapsedMs`의 중앙값을 사용합니다. CUDA 드라이버와 SDK 버전도 함께 기록합니다.

같은 장치에서 병렬 방식의 속도비는 `.nrfc elapsedMs ÷ .net 병렬 elapsedMs`로 계산합니다. 같은 방식의 GPU 가속비는 `CPU elapsedMs ÷ GPU elapsedMs`입니다. 각 실행의 `failed`·`partial`과 `toolExecutions`·`earlyExitImages`를 함께 기록합니다. 실패가 있거나 입력이 다른 실행은 별도로 봅니다. 병렬화의 효과만 확인하려면 모든 단계까지 실행되는 입력으로 비교하거나, 같은 `.net` 런타임에서 재로드 없이 `parallelism=1`로 한 번 더 실행해 순차 기준을 얻습니다.

## 검증 범위와 남은 확인

- Neuro-R 5.0.4 제공 C# 바인딩으로 연결 소스를 실제 컴파일했습니다.
- 모의 SDK로 모델 로드, 중복 폴더 제거, 제외 폴더, Position별 결과, Tool별 Score, CSV 분할, 중지, 종료 코드 전달, 재시도, 명시적 DB 저장 및 중복 저장 방지를 확인했습니다. 정상 이미지 사이(처음·중간·마지막)의 이미지별 실패, 성공 행의 동일성, 연속 40장 실패 뒤 정상 이미지 기록과 건별 로그, 이력에 저장된 `warning`, 모델을 유지하는 전체 실패, 실행 중 프로세스 종료, 설정 오류 후 재로드 없는 재실행, CAM 누락·형식 오류와 보고된 CAM 파일 누락 시 판정·Score 유지와 빈 CAM 경로, CAM 쓰기 실패 시 `storage` 중지, 로드 실패 로그의 장치·단계도 모의 SDK 시험 항목입니다.
- 4.8.29에서 병렬도 1·3·5, 모델별 Predictor 격리, 재로드 없는 설정 변경, CSV 행·Tool 순서·Score, 오류 처리, 보고서 항목을 다루는 모의 SDK 시험과 화면 회귀 시험을 추가했습니다. 이번 릴리스에서는 이 시험들과 실제 CPU·GPU 추론을 실행하지 않았습니다. SDK 예제와 소스를 대조하고 설치 파일을 빌드했습니다.
- 공급사 예제 `.net` 모델과 예제 이미지로 CPU OK·NG, CSV, SQLite 저장을 확인했습니다.
- 제공된 `.nrfc`로 격리 VisionQC에서 CPU와 RTX 4050 Laptop GPU의 검사 결과를 대조했습니다. GPU에서는 모델 로드에 약 343초가 걸렸고, 지정 이미지 61장의 검사 분기와 OK/NG가 CPU와 일치했습니다. 최대 Score 차이는 약 0.0000064였으며 CSV와 SQLite에 각 61건이 저장됐습니다. 검사 이미지의 기대 라벨 대조, Neuro-T 결과 일치, 대규모 처리 성능은 별도 시험 항목입니다.
- 별도 SDK 로드 전용 도구에서는 로드 성공을 출력한 뒤 프로세스 종료 코드 `0xC0000409`가 관찰됐습니다. 격리 후보 Agent(버전 표기 1.4.23, 4.8.24와 같은 Flowchart 실행 코드)의 GPU 검사·저장 시험은 종료 코드 0으로 끝났습니다. SDK 단독 종료의 원인은 미확인입니다.
- 4.8.28 / Agent 1.4.28: 이 PC에서는 Neuro-R SDK 공식 진단이 라이선스 동글을 감지하지 못했고, 실제 SDK 로드는 종료 코드 255로 실패했습니다. 이 버전의 CPU·GPU 실모델 추론은 미검증입니다.
- 4.8.30 / Agent 1.4.30: 고객 PC(Neuro-R 5.0.4)에서 Neuro-T 5.0.4 분류 `.net` 5개가 V1 `Predictor`에서는 `Invalid model`로 실패하고 `PredictorV2`에서는 모두 로드되며, `InputV2` 추론 확률이 `.nrfc` 결과와 일치함을 별도 시험으로 확인했습니다. 이 PC에서는 5.x 바인딩 컴파일과 모의 SDK 시험(V2 로드·추론, V1 대체, 혼합 순차·병렬, `.nrpd`, 두 API 실패)을 통과했습니다. 실제 SDK 로드는 라이선스 문제로 이전과 같이 종료 코드 255로 실패했습니다.

검증 명령: `tests/neurocle-browser.spec.mjs`, `LocalAgent_v0.2.12/tests/neurocle-native.ps1`. 네이티브 시험은 프로젝트 Temp 안의 독립 폴더를 사용하며, 선택적으로 `-SdkRoot`를 주면 실제 SDK 샘플의 로드 결과도 별도 파일에 기록합니다.
