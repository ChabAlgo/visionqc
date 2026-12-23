// Shared by recording setup and the original-image dashboard.
const sdkHelpText = {
  ROI:'원본 위에 검사 범위를 그릴 위치·크기와 마스크 사용 여부를 기록합니다. 마스크 모양이나 결함 윤곽은 포함하지 않습니다.',
  Pose:'View의 위치와 방향 등을 나타내는 좌표 변환 행렬입니다. 검사 크기는 Size에서 확인합니다.',
  Size:'검사 View의 가로와 세로 크기입니다(픽셀). 원본 전체 크기와 다를 수 있습니다.',
  RefPose:'이 View의 위치를 정의할 때 기준으로 삼은 좌표 변환입니다.',
  ProcessingError:'View 처리 중 SDK가 보고한 오류 상태입니다. 제품의 OK·NG 판정과 구분하세요.',
  HasMask:'검사 View에 마스크가 있는지 표시합니다. 마스크 데이터는 저장하지 않습니다.',
  Group:'검사 View가 속한 SDK 그룹 이름입니다.',
  InvalidMessage:'SDK가 이 View를 학습에 사용할 수 없다고 판단한 이유입니다.',
  IsLabeled:'이 View에 학습용 라벨이 있는지 표시합니다. 예측 성공 여부와는 별개입니다.',
  Bookmark:'SDK에서 이 View에 지정한 북마크입니다.',
  Memo:'SDK에서 이 View에 작성한 메모입니다.',
  'Marking.Duration':'이 툴의 후처리를 포함한 처리 시간(초)입니다. 전체 체인 실행 시간과 구분하세요.',
  'Marking.DurationProcessOnly':'이 툴의 후처리를 제외한 처리 시간(초)입니다.',
  'Marking.DurationPostProcess':'이 툴의 후처리에 걸린 시간(초)입니다. 전체 처리 시간에 이미 포함됩니다.',
  'Marking.Processed':'SDK가 이 툴의 결과를 처리한 날짜와 시각입니다.',
  'Marking.Added':'SDK에 이 결과가 추가된 날짜와 시각입니다. 미지정 시 기본 날짜가 표시될 수 있습니다.',
  'Marking.ToolName':'이 결과를 생성한 툴의 이름입니다. 동명 툴은 체인 경로로 구분하세요.',
  'Marking.ToolType':'이 결과를 생성한 툴의 SDK 유형입니다.',
  'Marking.HasSets':'이 결과에 SDK 데이터 세트 정보가 있는지 표시합니다.',
  'Marking.HasProduct':'이 결과에 SDK Product 정보가 있는지 표시합니다.',
  Score:'Red가 검사 View마다 반환하는 최대 점수입니다. 검출된 결함이 0개여도 점수가 나올 수 있습니다.',
  FilteredScore:'Red가 필터 처리 결과로 반환하는 View의 최대 점수입니다.',
  Scores:'Red가 View마다 반환한 클래스별 점수입니다. 클래스 간 차이를 확인할 때 선택하세요.',
  FilteredScores:'Red가 필터 처리 결과로 반환하는 클래스별 점수입니다.',
  RegionThresholds:'클래스별로 지정된 결함 검출 임계값입니다. 별도 지정이 없으면 공통 임계값을 사용합니다.',
  Deviation:'Red View의 편차 값입니다. SDK 4.2에서 사용 중단 예정인 항목으로 모델에 따라 제공되지 않을 수 있습니다.',
  Uncertainty:'이 View의 예측 불확실성입니다. −1은 계산하지 않았다는 뜻입니다.',
  HasHeatMap:'이 View에 히트맵이 있는지 표시합니다. 히트맵 이미지는 기록하지 않습니다.',
  ALEncoded:'자동 라벨링을 위해 View가 인코딩되었는지 표시합니다.',
  'Regions.Name':'각 결함 영역에 지정된 이름입니다.',
  'Regions.Color':'각 결함 영역의 표시 색상 코드입니다. 미지정일 수 있습니다.',
  'Regions.Area':'각 결함 영역의 면적입니다. 한 장에 여러 결함이 있으면 검출 순서대로 모두 기록합니다.',
  'Regions.Score':'각 검출 영역의 점수입니다. 결함이 없으면 영역별 점수도 없습니다. View 점수는 검사 점수를 선택하세요.',
  'Regions.Deviation':'각 결함 영역에 대해 SDK가 제공한 편차입니다. View 전체의 편차와 구분하세요.',
  'Regions.Perimeter':'각 결함 영역의 외곽 길이입니다.',
  'Regions.Compactness':'각 결함 영역이 원에 가까운 정도입니다. 원일 때 최댓값 1입니다.',
  'Regions.Coverage':'라벨 영역과 검출 영역을 대조할 때 상대 영역이 이 영역을 덮는 정도입니다.',
  'Regions.Width':'각 결함 영역의 너비입니다. 검사 View의 너비는 Size에서 확인합니다.',
  'Regions.Height':'각 결함 영역의 높이입니다. 검사 View의 높이는 Size에서 확인합니다.',
  'Regions.Center':'각 결함 영역의 무게중심 좌표입니다. 원본 좌표와 다를 수 있습니다.',
  'Regions.Outer':'각 결함 영역의 바깥 윤곽을 따라 나열한 좌표입니다. 로그가 커질 수 있습니다.',
  'Regions.Inners':'각 결함 영역 안쪽 구멍의 윤곽별 좌표 목록입니다. 로그가 커질 수 있습니다.',
  'Regions.IsSelected':'각 결함 영역이 SDK에서 선택된 상태인지 표시합니다.',
  'Regions.Covers':'라벨과 검출 결과를 대조할 때 각 영역이 덮는 상대 영역의 개수입니다.',
  'BestTag.Name':'각 View에서 분류 점수가 가장 높은 태그 이름입니다.',
  'BestTag.Score':'각 View에서 가장 높은 분류 점수입니다. 해당 이름은 View별 분류명에서 확인합니다.',
  'BestTag.Color':'각 View에서 점수가 가장 높은 태그의 표시 색상입니다.',
  'Tags.Name':'SDK가 반환한 분류 후보의 이름 목록입니다. 낮은 점수의 후보는 생략될 수 있습니다.',
  'Tags.Score':'반환된 각 분류 후보의 점수입니다. 분류명 목록과 같은 순서입니다.',
  'Tags.Color':'반환된 각 분류 후보의 표시 색상입니다.',
  Threshold:'모든 분류에 공통으로 적용하는 분류 임계값입니다.',
  TagThresholds:'태그별로 설정한 분류 임계값입니다.',
  Exclusive:'클래스 확률의 합이 1이 되는 상호 배타적 분류 모드인지 표시합니다.',
  OutlierScore:'이 View의 이상치 점수입니다. −1은 계산하지 않았다는 뜻입니다.',
  'Features.Score':'Blue가 검출한 각 특징의 점수입니다. 모델 매칭 점수는 Matches.Score에서 확인합니다.',
  'Features.Name':'검출된 각 특징의 이름입니다.',
  'Features.Id':'검출된 각 특징의 식별자입니다. 매칭에 참여한 특징을 대조할 때 사용합니다.',
  'Features.Position':'검출된 각 특징의 위치 좌표입니다.',
  'Features.Angle':'검출된 각 특징의 각도입니다(라디안). 도 단위로 보려면 180/π를 곱하세요.',
  'Features.Size':'검출된 각 특징의 크기입니다.',
  'Features.IsSelected':'각 특징이 SDK 축 필터에서 선택되었는지 표시합니다.',
  'Features.Covers':'각 특징에 대응하는 라벨 또는 검출 특징이 있는지 표시합니다.',
  'Matches.Score':'각 모델 매칭의 일치 점수입니다(0~1).',
  'Matches.ModelName':'각 매칭에서 찾은 모델 이름입니다.',
  'Matches.Pose':'각 매칭의 위치와 방향 등을 나타내는 좌표 변환입니다.',
  'Matches.Position':'각 모델 매칭의 위치 좌표입니다.',
  'Matches.Orientation':'각 모델 매칭의 방향입니다.',
  'Matches.Scale':'각 모델 매칭의 확대·축소 배율입니다.',
  'Matches.AspectRatio':'각 모델 매칭의 가로세로 비율입니다.',
  'Matches.Shear':'각 모델 매칭의 기울임 변환 값입니다.',
  'Matches.FeatureString':'읽기 모델이 매칭한 특징을 순서대로 연결한 문자열입니다.',
  'Matches.PrettifiedString':'읽기 결과에 공백을 넣어 사람이 읽기 쉽게 만든 문자열입니다.',
  'Matches.Points':'각 모델 매칭에서 반환한 점들의 좌표 목록입니다.',
  'Matches.Features':'각 매칭에 참여한 특징의 식별자 목록입니다.',
  'Matches.IsSelected':'각 매칭이 SDK 축 필터에서 선택되었는지 표시합니다.',
  'Matches.Covers':'각 매칭에 대응하는 라벨 또는 검출 매칭이 있는지 표시합니다. 주로 학습용 정보입니다.',
  OrientedFeatures:'이 View에서 특징의 방향을 사용하는지 표시합니다.',
  ScaledFeatures:'이 View에서 특징의 크기 변화를 사용하는지 표시합니다.',
  AspectRatioFeatures:'특징의 가로세로 비율이 1과 달라도 되는지 표시합니다.',
  ShowFeatureChiclets:'학습 화면에서 특징 ID와 매칭 상태를 정보 상자로 표시하는 설정입니다.',
  ShowRectangularFeatures:'학습 화면에서 특징을 사각형으로 그리는 설정입니다. 꺼져 있으면 타원으로 표시합니다.'
};
function metricHelp(metric,type='') {
  if(metric.startsWith('sdk.')) return sdkHelpText[metric.slice(4)] || '';
  const blue=/^blue/i.test(type), green=/^green/i.test(type);
  const scores=green?'각 View의 최고 분류 점수':blue?'검출된 특징의 점수':type?'검출된 결함 영역의 점수':'툴별 대상 점수(Red 결함, Blue 특징, Green View별 최고 분류)';
  switch(metric) {
    case 'count': {
      const unit=green?'Green 검사 View':blue?'Blue 특징':type?'Red 결함 영역':'툴 종류별 관측값(Red 결함 영역, Blue 특징, Green 검사 View)';
      return '원본 한 장의 모든 Crop에서 '+unit+' 개수를 합산합니다. 같은 위치의 중복 검출도 각각 셉니다.';
    }
    case 'bestTag': return '원본 한 장에서 분류 점수가 가장 높은 태그 이름 하나를 기록합니다.';
    case 'maxArea': return '원본 한 장에서 가장 큰 결함 영역 하나의 면적입니다.';
    case 'representativeScore': return '원본에서 면적이 가장 큰 결함의 점수입니다. 면적이 같으면 Crop·View·영역 순서가 앞선 값을 씁니다.';
    case 'maxScore': return '원본 한 장에서 '+scores+' 중 가장 큰 값 하나입니다.';
    case 'meanScore': return '원본 한 장에서 '+scores+'를 모두 더해 점수 개수로 나눈 값입니다.';
    case 'score': return '원본에 연결된 툴 판정 점수입니다. 별도로 기록한 SDK 검사 점수와 다를 수 있습니다.';
    case 'verdict': return '선택한 툴의 판정입니다. 원본의 최종 판정에는 다른 툴도 영향을 줍니다.';
    case 'reason': return '원본에 연결된 처리 결과의 사유를 표시합니다.';
    default: return '';
  }
}
export { metricHelp };
