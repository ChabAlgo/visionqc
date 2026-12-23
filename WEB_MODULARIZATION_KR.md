# VisionQC Web 모듈화 설계안

기준 main 7744cbb · Web 4.8.31 · 수정본 LOCAL_AGENT_API_KR.md 66항목 · 2026-12-18

## 목적과 경계

사용자 요청은 Web 모듈화 설계다. 초기 이관은 기존 Web을 관찰 가능한 동작 그대로 분리하는 작업이다. 제품 코드는 이번에 바꾸지 않는다. Cognex 체인 표시·선택형 결과 로그·Red 확장은 별도 인터뷰 대상이다. 확정 전까지 기존 자동 선택, 검사 순서, 결과와 저장 형식을 유지한다.

## 책임과 소유권

제안 경로는 web-src/ 아래다. 앱 조립부가 의존성을 주입한다. 화면끼리 직접 호출하지 않고 앱이 선택 상태와 전환 명령을 전달한다. 기능은 공통 계층만 가져오며 공통 계층은 기능을 참조하지 않는다.

|모듈|소유 범위와 기존 진입점|경계|
|---|---|---|
|app/bootstrap|init, setPage, restoreInputs, installDebugApi|앱당 1회 시작. 복원 전 첫 화면과 기존 오류 표시 유지|
|host/reactBridge|patchReactHeader, Legacy AI Suggest 연결, DOM 감시|기존 번들 DOM 의존을 이곳에 한정. 요소 부재·재생성·중복 부착 시험|
|platform/agent|agentFetch, EventSource, 모니터|연결·시간제한·구독 해제. 기능별 응답 해석은 호출자 담당. 요청 자동 재전송 금지|
|platform/storage|IndexedDB, 로컬 설정, 폴더 핸들 복원|키·값·기본값 보존. 버전 변경과 자동 데이터 변환 없음|
|workspace|workspaceStreams, workspaceTools, preferredWorkspaceStream, 검사 상태와 표시|Position·종류·경로·Stream을 분리. 발견한 구조는 읽기 전용. 툴 선택 변경은 simulation의 명시적 명령|
|simulation|buildSimulationRequest, preload 서명, 시작·중지, 진행 및 저장 결정|실행 상태와 토큰의 단일 소유자. 화면 이동만으로 검사 중단 금지|
|neurocle|neurocleRequest, status, load/start/stop/unload|전용 설정·작업 상태 소유. 공통 표시 데이터만 simulation 화면에 전달|
|analysis / dashboard|analysisApi, 투영 갱신 / renderDashboard|조회·작업 ID는 analysis, 화면 필터·차트는 dashboard. 완료 결과는 읽기 전용 전달|
|history / export|검색·이력 저장 / 파일 선택·복사·내보내기|분석 일반 작업, 독립 exportId, 이력 jobId, 단일 저장을 구분. 취소 대상 혼용 금지|
|viewer / classification|모달 세션·오버레이 / 분류 입력·통합 문서|이미지 요청의 세션 검증, 파일 핸들 수명과 화면 전환 분리|
|settings / maintenance|명명 규칙·테마 / 정리 계획|설정 변경 후 이전 계획 사용 금지. 기존 응답·확인 절차 보존|

## 분리 순서와 검수

기존 state를 일괄 복사하지 않는다. 이관 전에는 기존 객체의 필요한 필드만 어댑터로 읽고 쓴다. 이관 후에는 모듈만 쓰고 기존 호출부는 위임한다. 같은 필드에 두 작성자를 두지 않는다. 앱 범위 구독은 앱 종료 시 정리하고 화면 범위 리스너·미리보기 요청은 해당 화면 해제 시 정리한다.

|단계|작업과 검수 기준|
|---|---|
|W1|현재 확장 파일을 단일 입력으로 옮겨 기존 파일명으로 재현하는 빌드부터 검증. 도구 선정 전 바이트 동일 복사 기준선 확보. 새 네트워크 의존 없이 기존 classic script 한 개와 초기화 순서 유지. DOMContentLoaded 전·후 진입과 React DOM 재생성에서 init 1회 확인. 번들 재생성 차이와 기존 정적 시험의 소스 문자열 의존을 먼저 분류|
|W2|workspaceTools 등 순수 함수부터 분리. 입력은 streams를 가진 info, streamName, typePrefix. 반환은 기존 순서의 목록. 빈 값과 다중 Stream을 대조. workspaceTools는 하위 경로와 동명 항목을 보존하며 Green은 Red 포함, green은 Red 제외. 입력 불변 검증. 별도 syncDetectedGreenTools는 Position별 결과 중 / 경로 제외(역슬래시는 제외하지 않음), 공백 제거 후 대소문자 무시한 동명은 Position 간에도 한 번만 추가. 기존 항목 보존 및 신규 selected=false 확인|
|W3|host와 platform 분리. 재렌더링 후 헤더 한 개, 구독 중복 없음, 연결 단절·복원 실패 시 첫 화면 유지. 브라우저 취소가 Agent 작업에 미치는 기존 효과 대조|
|W4|simulation과 neurocle을 순차 이관. 기존 요청 JSON·서명·페이지 전환·저장 결정과 SSE 수신 순서를 같은 녹화 입력으로 대조. restore 도중 사용자가 바꾼 설정과 늦은 응답 충돌을 재현해 기존 결함은 기록한다. 이관으로 발생한 차이(설정 덮어쓰기, 중복 실행, 저장 대상 변경 포함)는 즉시 이관 중단 및 복원|
|W5|analysis, dashboard, history, export, viewer, classification, settings, maintenance 순으로 한 기능씩 이동. 취소 전후 파일·조회 건수·기존 이력 재조회·미리보기·다운로드 결과 확인. 유지관리 설정 변경 후 이전 정리 계획 실행 차단, 재조회 및 사용자 확인 후 새 계획 ID 전달을 검수. 같은 입력의 판정과 출력 차이는 이관 중단 조건|

각 단계는 하나의 되돌릴 수 있는 변경 단위다. 기존 assets/index-v4.4.33.js는 수정하지 않는다. web-src를 원본으로 두고 visionqc-extension.js는 생성물로만 관리하는 방안을 추천한다. 빌드 도구와 패키지 포함 규칙은 구현 전 결정한다. 기존 npm test, 브라우저 회귀, 온라인 및 오프라인 로딩·설치 패키지 확인을 단계 통과 조건으로 제안한다. 실패 시 해당 단계의 원본과 생성물을 직전 검증 쌍으로 되돌리고 사용자 DB와 설정은 유지한다. 이관 전부터 있던 실패는 별도 기록한다.

## 새 기능을 위한 접점

workspace에서 계층 표시용 읽기 모델, simulation에서 실행 선택, 별도 결과 필드 선택 화면에서 기록 항목을 담당하도록 제안한다. 설정을 열거나 트리를 펼칠 때 추론을 호출하지 않는다. 실제 SDK 결과 접근은 Agent가 담당한다. 경로 문자열만으로 동명 도구를 합치지 않는다. 실모델 검증과 사용자 합의 전에는 API·판정·DB 변경을 확정하지 않는다.
