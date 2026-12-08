VisionQC Offline Package v4.8.28
Local Agent v1.4.28

1. ZIP 압축을 풉니다.
2. VisionQC_Agent_Installer_v1.4.28.exe를 실행합니다.
3. 설치가 끝나면 VisionQC 오프라인 화면이 열립니다.
4. 뉴로클 검사에서 개별 이미지 오류는 이미지마다 Agent 진단 로그에 기록하고 계속 진행하며, 진행 상태에는 오류 건수와 가장 최근 이미지 오류를 표시합니다. 오류 이미지는 OK나 NG로 판정하지 않습니다. Worker 또는 시스템에 치명적인 오류가 나면 검사를 중지합니다.
5. 판정이 확정된 뒤 CAM이 없거나 형식이 올바르지 않거나 CAM 파일이 없으면 이미지 오류가 아니라 CAM 경고로 기록하고, 판정과 Score는 유지한 채 Overlay만 비웁니다.
6. 선택한 CPU·GPU 장치가 로드된 Runtime과 같으면 준비 상태를 표시하고, 다르면 Runtime File Load를 다시 실행하도록 안내합니다.
7. 이 PC에서는 Neuro-R SDK 공식 진단이 라이선스 동글을 감지하지 못했고 실제 SDK 로드가 종료 코드 255로 실패해, CPU·GPU 실모델 추론은 확인하지 못했습니다.
