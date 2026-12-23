# VisionQC v4.8.32 / Local Agent v1.4.32

## 현재 릴리스 안내

- 설치 파일: [VisionQC Agent 1.4.32](downloads/VisionQC_Agent_Installer_v1.4.32.exe)
- 오프라인 패키지: [VisionQC Offline 4.8.32](downloads/VisionQC_Offline_v4.8.32.zip)
- SQLite 이력, 대용량 CSV 직접 적재, 파일명 Position 기반 AI Green 검사, 원본/Heatmap Viewer를 제공합니다.
- 최신 변경·검증: [v4.8.32 릴리스 노트](RELEASE_NOTES_v4.8.32_KR.md)와 [Neuro-R 연동 안내](NEUROCLE_INTEGRATION_KR.md).
- 소스 폴더 `LocalAgent_v0.2.12`는 유지된 경로명입니다. 권장 및 최소 Agent 버전은 `1.4.32`이며 `RELEASE_MANIFEST.json`과 EXE 파일 버전으로 확인합니다.

- 같은 날짜의 동일 Cell ID·Position만 중복으로 묶고, 날짜가 다른 검사는 전체보기에서 별도 건으로 합산합니다.
- 전체보기·날짜 선택·실시간 증분·검사 이력 DB·CSV 내보내기의 날짜 식별 기준을 맞췄습니다.
- 저장된 CSV/XLSX 결과를 다시 불러올 때 이전 날짜 선택을 해제해 새 데이터로 메인 대시보드를 즉시 다시 집계합니다.

## 구성

GitHub Pages 정적 배포용 VisionQC Web입니다. 실제 VPDL·Neuro-R Runtime/GPU 작업은 사용자 PC의 VisionQC Local Agent(소스 폴더 `LocalAgent_v0.2.12`)에서 실행합니다.

## 배포
Repository root에 이 ZIP의 내용물을 그대로 놓고 GitHub Pages를 `main / (root)`로 배포합니다.

## 회귀검사
- `npm ci`
- `npm test` — source/layout/state 정적 회귀검사
- `npx playwright install --with-deps chromium`
- `npm run test:browser` — Chromium FHD 실제 interaction 검사
- `npm run test:ui-release` — 화면에서 수집한 컨트롤 식별 키별로 실제 조작, 결과, 툴팁을 확인합니다. 반복되는 행과 선택지는 식별 키를 공유할 수 있습니다.

권장 Local Agent: **v1.4.32**

뉴로클 설정 및 검증 범위: [NEUROCLE_INTEGRATION_KR.md](NEUROCLE_INTEGRATION_KR.md) · [4.8.32 변경 내역](RELEASE_NOTES_v4.8.32_KR.md)
