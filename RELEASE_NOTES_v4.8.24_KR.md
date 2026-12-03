# VisionQC Web 4.8.24 / Agent 1.4.24

## Local Agent 보안 경계

- Core·VPDL Agent가 요청을 처리하기 전에 허용 Origin 정책을 먼저 적용합니다. 허용되지 않은 브라우저 Origin의 요청은 처리하지 않습니다.
- HTTP 요청 본문 길이에 상한을 두었습니다. 허용 Origin, Origin 헤더가 없는 로컬 호출과 preflight는 기존처럼 동작합니다.

## 뉴로클 Flowchart

- FlowchartV2를 제공하는 Neuro-R SDK에서 `.nrfc` 순차 이진 분류 Flowchart를 실행합니다. 각 단계는 `OK`와 서로 다른 불량 한 종류를 검사하며, `OK`일 때만 다음 단계로 진행합니다.
- 첫 불량 단계의 불량 확률을 Score로, 모두 OK이면 검사된 단계의 최대 불량 확률을 Score로 기록합니다. 판정이 비었거나 실행 단계가 순차 검사와 맞지 않으면 오류로 중지합니다.
- FlowchartV2가 일부만 제공되는 SDK에서도 단일 모델(`.net`, `.nrpd`)을 로드할 수 있도록 빌드 경로와 캐시를 분리했습니다.
- 모델 판정 기준 확인 전에는 시작할 수 없습니다. 현재 뉴로클 실행 결과만 DB 저장 대상으로 연결합니다.

## 화면

- 모든 버튼·입력·선택 상자에 기능 설명 툴팁을 제공합니다. 선택지 문구가 툴팁에 섞이지 않도록 라벨만 사용하며, 아이콘만 있는 닫기 버튼도 대상 창을 설명합니다.
- Judgement 우선순위 입력값을 확정하면 해당 순서로 행을 이동합니다. 이전에는 입력값이 요청 생성 시 기존 순서 번호로 덮여 무시되었습니다.
- Blue Stream을 바꾸면 Blue Tool 목록과 선택을 그 Stream 기준으로 갱신합니다. 이전에는 다른 Stream의 Tool이 Agent 요청과 Fallback 설정에 남을 수 있었습니다.
- 상태 갱신 중에도 사용자가 고른 VPDL Worker 버전 선택을 유지합니다.

## 검증 요약

- 브라우저 177건과 UI 전수 릴리스 조건 통과: 표시된 컨트롤 277개 모두 같은 시험에서 실제 사용자 입력으로 조작하고 결과를 확인했습니다.
- 정적 회귀 시험, 뉴로클 모의 프로세스 통합 시험, Core Worker 격리 기동 시험 통과.
- 실제 Neuro-R SDK와 제공 `.nrfc`의 CPU·GPU 결과 대조는 격리 후보 검증 기록을 따릅니다. 상세: `VALIDATION_v4.8.24_KR.md`, `NEUROCLE_INTEGRATION_KR.md`.

원본 CSV/XLSX·이미지·Workspace·저장 검사 DB와 이미지 분류 기능은 유지합니다. Web과 Agent를 함께 업데이트하세요.
