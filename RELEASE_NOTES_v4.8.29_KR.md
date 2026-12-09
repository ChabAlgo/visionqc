# VisionQC 4.8.29 / Agent 1.4.29

## 4.8.29 / Agent 1.4.29 (2026-12-09)

- 뉴로클 `.nrfc` 모델은 기존처럼 Flowchart에 정의된 단계 순서대로 실행합니다.
- 서로 독립인 `.net` 모델은 CPU와 CUDA에서 병렬도 1~5를 선택해 실행할 수 있습니다.
- 각 실행의 로드 시간, 검사 시간, 처리량과 실행 Tool 수를 결과 CSV 옆의 `_benchmark.json`에 기록합니다. 순차와 병렬을 비교할 때는 NG Heatmap 저장을 끈 다음 모델을 로드합니다. [CPU·GPU 비교 절차](https://github.com/ChabAlgo/visionqc/blob/main/NEUROCLE_INTEGRATION_KR.md)

## 검증 범위

- SDK 예제 대조와 코드 검토, 설치 파일 빌드를 진행했습니다. 이번에 추가한 모의 SDK·브라우저 시험과 라이선스가 필요한 실제 추론·속도 측정은 미실행입니다.
- CPU·GPU 비교 실측은 라이선스가 있는 지정 PC(Intel Core i7-12700 / 64 GB / GeForce RTX 5070 12 GB, Windows)에서 진행할 예정입니다.
