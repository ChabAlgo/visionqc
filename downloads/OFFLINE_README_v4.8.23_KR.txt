VisionQC Web 4.8.23 / Local Agent 1.4.23

VisionQC_Agent_Installer_v1.4.23.exe를 실행합니다. 기존 데이터와 설정을 보존합니다.
바탕화면의 VisionQC 오프라인 실행 바로가기를 사용합니다.

CSV/검사 결과 저장 명령을 재사용하며, 느린 브라우저 연결이 검사 스레드를 붙잡지 않도록 보완했습니다.
같은 처리 수의 반복 집계를 줄이고, Score 조회 실패와 조건 변경 중 응답 처리를 보완했습니다.
진행 로그의 자동 스크롤 계산을 묶어 화면 갱신 부담을 줄였습니다.
원본 이미지/CSV/XLSX/Workspace/저장 DB와 이미지 분류 기능은 유지합니다.
Web과 Agent를 함께 업데이트해야 합니다. VPDL 추론에는 유효한 Cognex Runtime·라이선스가 필요합니다.

뉴로클 모드: Neuro-R SDK (csharp/nrt.cs, lib/Release/nrt.dll)와 실행용 라이선스가 별도로 필요합니다. SDK 원본은 이 패키지에 포함하지 않습니다. .net 모델을 로드한 뒤 실제 정상 클래스와 Score 배율을 확인하세요. 실제 추론 검증은 라이선스 환경에서 추가 확인이 필요합니다.
