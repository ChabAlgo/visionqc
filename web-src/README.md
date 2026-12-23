# Web 확장 모듈 개발

Web 4.8.32의 확장 스크립트 원본은 이 디렉터리의 ES 모듈이다. 루트의 `visionqc-extension.js`는 기존 온라인·오프라인 배포가 그대로 읽는 생성물이다. 기존 React 번들, HTML, Agent와 배포 패키지 구성은 유지한다.

## 변경 절차

저장소 루트에서 Node.js 22 이상과 npm을 사용한다. 처음에는 `npm ci`로 개발 의존성을 설치한다.

1. 기능별 원본과 시험을 수정한다. 파일을 추가하면 `order.json`에 실행 순서대로 등록한다.
2. `npm run build:web`으로 단일 classic script를 생성한다. 원본과 생성물 변경을 함께 검토한다.
3. `npm test`로 생성물 일치 여부와 회귀시험을 확인한다. `npm run check:web`은 파일을 쓰지 않고 일치 여부만 검사한다.
4. 화면 변경은 Playwright 브라우저를 준비하고 `npm run test:browser`로 확인한다. 모듈 시험만 실행하려면 `node --test tests/web-modules.test.mjs`를 사용한다.

복구할 때는 해당 변경의 원본, 순서표, 빌드 도구와 잠금 파일을 함께 이전 버전으로 돌리고 재생성해 확인한다. 사용자 설정·DB는 건드리지 않는다.

## 진입점과 책임

| 경로 | 담당 |
| --- | --- |
| app | bootstrap에서 초기화, shell과 router에서 화면 전환, bindings와 events에서 입력 연결, state와 config에서 공용 상태와 기본값 관리 |
| host | React 헤더, AI Suggest 연결, 툴팁 |
| platform | Agent 요청, 모니터, 이벤트, 파일 선택, 저장소와 입력 복원 |
| workspace | catalog에서 Stream과 툴 조회, queue에서 검사 요청 직렬화, registration에서 기존 자동 등록, panel과 structure에서 표시 |
| simulation / neurocle | 실행 요청과 서명, 진행 상태와 결과, Neurocle 전용 작업 |
| analysis / dashboard | 분석 작업과 조회 모델, 대시보드 보고서와 차트 |
| history / export | 이력 탐색, 복사와 내보내기 |
| viewer / classification | 이미지 모달과 이동, 분류 통합 문서 |
| settings / maintenance | 위치와 명명 설정, 제외 조건, 정리 계획 |
| shared | 공용 표시 함수와 CSV 처리 |

## 빌드 제약과 이관 범위

- 상대 경로와 확장자를 포함한 `import { name } from './file.js';`와 `export { name };`을 본문 앞이나 뒤의 독립된 줄에 둔다. 본문 중간에 모듈 선언을 넣거나 모듈 최상위의 `this`를 직접 또는 화살표 함수로 참조하면 빌드가 거부된다. 별칭, 기본 내보내기, 재수출, 동적 import, 최상위 await를 쓰지 않는다.
- 빌드는 정적 모듈 선언을 제거하고 본문을 하나의 엄격 모드 함수로 합친다. 최상위 이름은 비공개여도 전체에서 유일해야 한다. 브라우저 전역 허용 목록은 `scripts/link-web.mjs`에 있다. 새 의존성은 직접 가져온다.
- 초기화 순서는 순서표가 결정한다. workspace/queue와 neurocle/runtime은 초기 선언과 뒤쪽 처리 코드를 분리하는 기존 순서 때문에 두 번 등장한다. 두 번째 항목은 최상위 `// @resume` 다음부터 이어진다. 실행 중 중복 로드하지 않는다.
- 원본 분리 단계에서는 앱의 공유 상태, 화면 간 직접 호출과 순환 참조를 유지했다. 순서표가 ES 모듈 평가 순서까지 보장하지 않으므로 초기화 시 다른 모듈의 값을 즉시 읽는 코드는 특히 주의한다. 기능별 상태 쓰기 권한과 화면 간 명령 주입은 후속 이관 대상이다.
- Cognex 체인 설정과 신규 로그는 별도 변경이다. 현재 catalog 조회와 기존 자동 등록의 처리 범위는 서로 다르며 모듈 시험에 그 차이를 기록했다.
