# Web 4.8.24 / Agent 1.4.24 검증

2026-12-03, Windows x64. 원본 `6dfc9e3`과 같은 줄바꿈의 별도 검증 복사본에서 실행했습니다.

| 항목 | 결과 |
|---|---|
| `npm test` 정적 회귀 시험 | 145건 통과 |
| `npm run test:ui-release` Chromium 시험 | 177건 통과 |
| UI 전수 릴리스 조건 | 표시 컨트롤 277개 모두 실제 조작·결과 확인. 미검증·미관측·툴팁 누락·조작 없는 검증 0 |
| 공식 `BUILD_RELEASE_x64.cmd` (Launcher, Core, VPDL 8.2, Universal, 설치 파일) | 경고 0, 오류 0 |
| 공식 `BUILD_OFFLINE_PACKAGE.ps1` | 설치 파일·안내·릴리스 노트·VERSION 4개만 포함 |
| 설치 파일 안의 HTML·JS·CSS 7개 | 원본과 SHA-256 일치 |
| `neurocle-native.ps1` 모의 SDK 별도 프로세스 | Flowchart 순차 OK/NG·Score·생략·잘못된 단계와 기존 시나리오 통과 |
| `core-smoke.mjs` Core Worker 격리 실행 | Origin 없는 로컬 호출, 허용 Origin·preflight, 이름 규칙 미리보기, 이력 시각 저장, VPDL 미설치 거부 통과. Agent 1.4.24 보고 |

## UI 전수 릴리스 조건

- 릴리스 시험은 화면에 표시된 모든 버튼·입력·선택 상자를 수집합니다. 같은 시험에서 실제 사용자 입력(클릭·키보드)으로 조작하고 결과를 단언한 컨트롤만 검증으로 인정합니다. 프로그램으로 값을 넣거나 조작 없이 선언한 검증은 실패로 처리합니다.
- 시뮬레이션은 모의 Agent에 Runtime File Load·Start·Stop 요청 본문을 보내 편집값을 확인합니다. 분류는 브라우저 디렉터리 핸들로 ZIP·정리(복사·이동)·Export Folder 결과 파일을 확인합니다.

## 이번에 수정한 결함

- Judgement 우선순위 입력값이 요청 생성 시 기존 순서 번호로 덮여 무시되었습니다. 확정한 값의 위치로 행을 이동합니다.
- Blue Stream 변경 후 Blue Tool 목록이 갱신되지 않아 다른 Stream의 Tool이 요청에 남았습니다. 새 Stream의 Blue Tool로 갱신합니다.
- Input Cell ID 창의 아이콘 닫기 버튼에 설명이 없었습니다. 대상 창 이름을 툴팁으로 표시합니다.

## 실제 SDK와 남은 확인

- 제공 `.nrfc`와 지정 이미지 61장의 CPU·RTX 4050 Laptop GPU 대조는 같은 Flowchart 실행 코드의 격리 후보에서 기록된 결과입니다(분기·OK/NG 61/61 일치, CSV·SQLite 각 61건). 이번 릴리스 빌드로 다시 실행하지 않았습니다.
- 기대 라벨 대조, Neuro-T와의 Score 비교, 대량 처리 속도와 별도 SDK 로드 도구의 종료 코드 `0xC0000409` 원인은 미확인입니다.

검증 로그와 합성 자료는 검증 복사본의 `Temp` 아래에만 생성했습니다. 기존 `test-results-v4816-recheck` 자료와 운영 DB는 사용하거나 변경하지 않았습니다.
