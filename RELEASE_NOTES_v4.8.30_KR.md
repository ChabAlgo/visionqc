# VisionQC 4.8.30 / Agent 1.4.30

## 4.8.30 / Agent 1.4.30 (2026-12-09)

- Neuro-T 5.x(Axion 포함)에서 만든 뉴로클 `.net`·`.nrpd` 단독 모델을 로드할 수 있습니다. 이전 버전에서는 Neuro-R 5.x SDK에서도 구버전 `Predictor`만 사용해 `STATUS_ERROR_UNKNOWN: Invalid model`로 로드에 실패했습니다.
- SDK가 `PredictorV2`·`ModelV2`·`InputV2`를 제공하면 `PredictorV2`로 먼저 열고 `InputV2`로 추론합니다. `PredictorV2`가 열지 못하는 Neuro-T 4.x 모델은 기존 `Predictor`로 다시 엽니다. 둘 다 실패하면 두 API의 오류를 함께 표시합니다.
- 모델을 연 API를 Agent 진단 로그의 `NEUROCLE_LOAD` 줄에 `Api=PredictorV2:5`처럼 기록합니다.
- `.nrfc` Flowchart, 순차·병렬(1~5) 실행, 판정·Score·CSV 형식은 바뀌지 않습니다.

## 검증 범위

- 고객 PC(Neuro-R 5.0.4)에서 `Crack_C_Q.net` 등 Neuro-T 5.0.4 분류 모델 5개가 `PredictorV2`로 모두 로드되고 추론 확률이 기존 `.nrfc` 결과와 일치하는 것을 별도 시험에서 확인했습니다. 이 버전의 Agent로 그 PC에서 다시 확인하지는 않았습니다.
- 이 PC의 Neuro-R 5.x C# 바인딩으로 연결 소스를 실제 컴파일했습니다(V1 전용, V2, V2+Flowchart+CAM 조합).
- 모의 SDK 시험: `PredictorV2`+`InputV2` 로드·추론, 상태 오류와 예외에서 V1 대체, V1·V2 혼합 순차·병렬 결과 일치, `.nrpd` GPU 로드, 두 API 모두 실패할 때의 오류 표시를 추가했고 기존 시나리오와 함께 통과했습니다.
- 이 PC는 Neuro-R 라이선스가 없어 실제 SDK 로드가 종료 코드 255로 실패합니다(이전 버전과 같음). 실제 5.x 모델 추론은 라이선스가 있는 PC에서 확인해야 합니다.
