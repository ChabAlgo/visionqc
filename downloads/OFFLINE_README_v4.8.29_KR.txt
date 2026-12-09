VisionQC Offline Package v4.8.29
Local Agent v1.4.29

1. ZIP 압축을 풉니다.
2. VisionQC_Agent_Installer_v1.4.29.exe를 실행합니다.
3. 설치가 끝나면 VisionQC 오프라인 화면이 열립니다.
4. 뉴로클 .nrfc 모델은 기존처럼 Flowchart에 정의된 단계 순서대로 실행합니다.
5. 서로 독립인 .net 모델은 CPU와 CUDA에서 동시 실행 모델 수를 1~5로 선택할 수 있습니다. 각 실행 결과 CSV 옆에 _benchmark.json을 저장합니다. 속도를 비교할 때는 NG Heatmap 저장을 끈 다음 모델을 로드합니다.
6. 실제 CPU·GPU 추론과 속도 측정은 라이선스가 있는 지정 PC(i7-12700 / 64 GB / GeForce RTX 5070 12 GB, Windows)에서 진행할 예정입니다.
