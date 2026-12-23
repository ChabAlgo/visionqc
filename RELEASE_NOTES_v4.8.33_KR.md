# VisionQC 4.8.33 / Local Agent 1.4.33

Simulation에 VPDL 탭을 추가했습니다. 기존 Green 설정과 분리해 전체 체인을 실행하고 각 툴에서 기록할 결과 API를 선택할 수 있습니다.

1. Simulation → VPDL에서 Position, Workspace, Image Folder와 Output을 지정합니다.
2. Runtime File Load 후 Stream을 확인하고 연결된 툴별로 필요한 기록 항목을 체크합니다.
3. Simulation Start를 누릅니다. Green과 Red는 자동으로 판정에 포함되며 기록 선택은 Workspace·Stream별로 저장됩니다.

한 번에 한 Position과 한 Stream을 사용합니다. Green 또는 Red 판정 툴이 필요합니다. Green Simulation은 기존 설정을 유지하며, 등록한 툴이 모두 누락된 경우 실행하지 않습니다.

VPDL 4.2에서 실제 5개 툴 구조와 19개 선택 항목을 확인했습니다. 하위 Red 단독 NG는 판정 주입으로 집계를 검증했습니다. 실제 하위 Red 양성 및 복수 View는 미검증입니다. 설치 파일에는 API 8.2, Universal, Core Worker가 포함되며 8.0 전용 Worker는 없습니다.
