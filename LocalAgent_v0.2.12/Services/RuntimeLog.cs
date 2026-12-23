using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace VisionQC.LocalAgent.Services
{
    // Selected runtime logging. This file has no SDK dependency; it never influences a decision.
    internal sealed class RuntimeLogField
    {
        public string Kind;
        public string Path;
        public string Type;
        public string Metric;
        public bool QualifyKind;
        public string Key { get { return Path + "|" + Metric + (QualifyKind ? "|" + Kind : ""); } }
        public string NodeKey { get { return RuntimeLogBinding.NodeKey(Kind, Path); } }
    }

    internal sealed class RuntimeLogSelection
    {
        public string Position;
        public string Kind;
        public string WorkspacePath;
        public string Stream;
        public List<RuntimeLogField> Fields = new List<RuntimeLogField>();
        internal string Source { get { return Kind + "\n" + RuntimeLogBinding.NormalizePath(WorkspacePath) + "\n" + Stream.ToUpperInvariant(); } }
    }

    internal sealed class RuntimeLogSlot
    {
        public string Kind;
        public string Key;
        public string DisplayName;
        public string WorkspacePath;
        public string Stream;
    }

    // Validated request + the fixed CSV column layout of one run.
    internal sealed class RuntimeLogBinding
    {
        internal static readonly string[] Metrics = { "count", "maxArea", "representativeScore", "maxScore", "meanScore", "bestTag" };
        private readonly Dictionary<string, List<RuntimeLogField>> _fields = new Dictionary<string, List<RuntimeLogField>>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, int> _columns = new Dictionary<string, int>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _slotSources = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        internal readonly List<string> Labels = new List<string>();

        internal static string NodeKey(string kind, string path) { return kind + "\n" + path; }
        private static string SlotKey(string kind, string key) { return kind + "\n" + key; }

        internal static string NormalizePath(string path)
        {
            try { return Path.GetFullPath(path ?? "").TrimEnd('\\', '/').ToUpperInvariant(); }
            catch (Exception) { return (path ?? "").Trim().ToUpperInvariant(); }
        }

        internal static bool IsEnabled(string json) { return Parse(json).Any(x => x.Fields.Count > 0); }

        // Family is derived from the SDK ToolType name; null means unsupported.
        internal static string Family(string type)
        {
            if (string.IsNullOrWhiteSpace(type)) return null;
            if (type.StartsWith("Red", StringComparison.OrdinalIgnoreCase) || type.Equals("AnomalyDetection", StringComparison.OrdinalIgnoreCase)) return "red";
            if (type.StartsWith("Green", StringComparison.OrdinalIgnoreCase)) return "green";
            if (type.Equals("Blue", StringComparison.OrdinalIgnoreCase) || type.Equals("BlueRead", StringComparison.OrdinalIgnoreCase)) return "blue";
            return null;
        }

        private static readonly HashSet<string> commonSdk = new HashSet<string>("ROI Pose Size RefPose ProcessingError HasMask Group InvalidMessage IsLabeled Bookmark Memo Marking.Duration Marking.DurationProcessOnly Marking.DurationPostProcess Marking.Processed Marking.Added Marking.ToolName Marking.ToolType Marking.HasSets Marking.HasProduct".Split(' '));
        private static readonly HashSet<string> greenSdk = new HashSet<string>("BestTag.Score BestTag.Name BestTag.Color Tags.Name Tags.Score Tags.Color Threshold TagThresholds Exclusive Uncertainty OutlierScore".Split(' '));
        private static readonly HashSet<string> blueSdk = new HashSet<string>("Features.Score Features.Name Features.Id Features.Position Features.Angle Features.Size Features.IsSelected Features.Covers Matches.Score Matches.ModelName Matches.Pose Matches.Position Matches.Orientation Matches.Scale Matches.AspectRatio Matches.Shear Matches.FeatureString Matches.PrettifiedString Matches.Points Matches.Features Matches.IsSelected Matches.Covers OrientedFeatures ScaledFeatures AspectRatioFeatures ShowFeatureChiclets ShowRectangularFeatures".Split(' '));
        private static readonly HashSet<string> redSdk = new HashSet<string>("Score FilteredScore Scores FilteredScores RegionThresholds Deviation Uncertainty HasHeatMap ALEncoded Regions.Name Regions.Color Regions.Area Regions.Score Regions.Deviation Regions.Perimeter Regions.Compactness Regions.Coverage Regions.Width Regions.Height Regions.Center Regions.Outer Regions.Inners Regions.IsSelected Regions.Covers".Split(' '));

        internal static bool Supports(string family, string metric)
        {
            if (metric.StartsWith("sdk.", StringComparison.Ordinal))
            {
                var name = metric.Substring(4);
                return commonSdk.Contains(name) || (family == "red" && redSdk.Contains(name))
                    || (family == "blue" && blueSdk.Contains(name)) || (family == "green" && greenSdk.Contains(name));
            }
            if (family == "red") return metric != "bestTag" && Metrics.Contains(metric);
            if (family == "green") return metric != "maxArea" && Metrics.Contains(metric);
            if (family == "blue") return metric == "count" || metric == "maxScore" || metric == "meanScore";
            return false;
        }

        internal static List<RuntimeLogSelection> Parse(string json)
        {
            var result = new List<RuntimeLogSelection>();
            if (string.IsNullOrWhiteSpace(json)) return result;
            object root;
            try { root = new JavaScriptSerializer { MaxJsonLength = 20 * 1024 * 1024 }.DeserializeObject(json); }
            catch (Exception ex) { throw Invalid("runtimeLogJson을 읽지 못했습니다: " + ex.Message); }
            if (root == null) return result;
            var entries = root as object[];
            if (entries == null) throw Invalid("runtimeLogJson은 JSON 배열이어야 합니다.");
            var sources = new Dictionary<string, RuntimeLogSelection>(StringComparer.OrdinalIgnoreCase);
            foreach (object raw in entries)
            {
                var entry = raw as Dictionary<string, object>;
                if (entry == null) throw Invalid("runtimeLogJson 항목이 객체가 아닙니다.");
                var selection = new RuntimeLogSelection { Position = Text(entry, "position"), Kind = Text(entry, "kind"),
                    WorkspacePath = Text(entry, "workspacePath"), Stream = Text(entry, "stream") };
                if (selection.Kind != "green" && selection.Kind != "blue") throw Invalid("지원하지 않는 kind: " + selection.Kind);
                object rawFields;
                var fields = entry.TryGetValue("fields", out rawFields) ? rawFields as object[] : null;
                if (fields == null) throw Invalid(selection.Position + " fields 배열이 없습니다.");
                foreach (object rawField in fields)
                {
                    var item = rawField as Dictionary<string, object>;
                    if (item == null) throw Invalid(selection.Position + " fields 항목이 객체가 아닙니다.");
                    var field = new RuntimeLogField { Kind = selection.Kind, Path = Text(item, "path"), Type = Text(item, "type"), Metric = Text(item, "metric") };
                    if (!Metrics.Contains(field.Metric) && !field.Metric.StartsWith("sdk.", StringComparison.Ordinal)) throw Invalid("지원하지 않는 metric: " + field.Metric);
                    string family = Family(field.Type);
                    if (family == null) throw Invalid("지원하지 않는 Tool 유형: " + field.Path + " / " + field.Type);
                    if (!Supports(family, field.Metric)) throw Invalid(field.Type + " Tool은 " + field.Metric + " 기록을 지원하지 않습니다: " + field.Path);
                    if (selection.Fields.All(x => x.Key != field.Key)) selection.Fields.Add(field);
                }
                RuntimeLogSelection known;
                string owner = SlotKey(selection.Kind, selection.Position);
                if (sources.TryGetValue(owner, out known)) throw Invalid("같은 Position/kind 설정이 중복되었습니다: " + selection.Position + " / " + selection.Kind);
                sources.Add(owner, selection);
                result.Add(selection);
            }
            return result;
        }

        // Null means logging is off and the caller must take the unchanged legacy path.
        // A parallel worker receives the complete selection so that its column labels match its siblings.
        internal static RuntimeLogBinding Create(string json, IEnumerable<RuntimeLogSlot> runSlots, bool parallelWorker)
        {
            var selections = Parse(json).Where(x => x.Fields.Count > 0).ToList();
            if (selections.Count == 0) return null;
            var binding = new RuntimeLogBinding();
            var slots = runSlots.ToList();
            // Same key from different models must not share a CSV column.
            // Group by the resolved slot even when one stage used its display name.
            foreach (var selection in selections)
            {
                var candidates = slots.Where(s => s.Kind == selection.Kind &&
                    (string.Equals(s.Key, selection.Position, StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(s.DisplayName, selection.Position, StringComparison.OrdinalIgnoreCase))).ToList();
                if (candidates.Count == 1) selection.Position = candidates[0].Key;
            }
            // A single JSON object cannot contain two values under the same path and metric.
            // Keep existing keys unless both stages produce this key for the same position.
            foreach (var position in selections.GroupBy(s => s.Position, StringComparer.OrdinalIgnoreCase))
                foreach (var group in position.SelectMany(s => s.Fields).GroupBy(f => f.Key))
                    if (group.Select(f => f.Kind).Distinct().Count() > 1)
                        foreach (var field in group) field.QualifyKind = true;
            var origins = selections.SelectMany(s => s.Fields.Select(f => new { f.Key, s.Source })).Distinct()
                .GroupBy(x => x.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
            foreach (var selection in selections)
            {
                var matches = slots.Where(s => string.Equals(s.Key, selection.Position, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(s.DisplayName, selection.Position, StringComparison.OrdinalIgnoreCase)).ToList();
                if (matches.Count == 0)
                {
                    if (!parallelWorker) throw Invalid("기록 설정의 Position이 실행 대상이 아닙니다: " + selection.Position);
                    continue;
                }
                matches = matches.Where(s => s.Kind == selection.Kind).ToList();
                if (matches.Count == 0) throw Invalid("현재 검사 모드에서 실행하지 않는 기록 설정입니다: " + selection.Position + " / " + selection.Kind);
                if (matches.Count > 1) throw Invalid("Position을 하나로 결정할 수 없습니다: " + selection.Position);
                var slot = matches[0];
                if (NormalizePath(slot.WorkspacePath) != NormalizePath(selection.WorkspacePath))
                    throw Invalid(selection.Position + " 기록 설정의 Workspace가 실행 Workspace와 다릅니다: " + selection.WorkspacePath);
                if (!string.Equals(slot.Stream, selection.Stream, StringComparison.OrdinalIgnoreCase))
                    throw Invalid(selection.Position + " 기록 설정의 Stream이 실행 Stream과 다릅니다: " + selection.Stream);
                string slotKey = SlotKey(slot.Kind, slot.Key);
                if (binding._fields.ContainsKey(slotKey)) throw Invalid("같은 Position/kind 설정이 중복되었습니다: " + selection.Position);
                binding._fields.Add(slotKey, selection.Fields);
                binding._slotSources.Add(slotKey, selection.Source);
                foreach (var field in selection.Fields)
                {
                    string column = selection.Source + "\n" + field.Key;
                    if (binding._columns.ContainsKey(column)) continue;
                    binding._columns.Add(column, binding.Labels.Count);
                    binding.Labels.Add(origins[field.Key] == 1 ? field.Key : field.Key + " [" + selection.Kind + ":"
                        + string.Join(";", selections.Where(x => x.Source == selection.Source).Select(x => x.Position)) + "]");
                }
            }
            return binding;
        }

        internal List<RuntimeLogField> Fields(string kind, string slotKey)
        {
            List<RuntimeLogField> fields;
            return _fields.TryGetValue(SlotKey(kind, slotKey), out fields) ? fields : new List<RuntimeLogField>();
        }

        internal List<RuntimeLogField> SlotFields(string slotKey) { return Fields("blue", slotKey).Concat(Fields("green", slotKey)).ToList(); }
        internal int Column(string slotKey, RuntimeLogField field) { return _columns[_slotSources[SlotKey(field.Kind, slotKey)] + "\n" + field.Key]; }

        private static string Text(Dictionary<string, object> values, string name)
        {
            object value;
            string text = values.TryGetValue(name, out value) ? value as string : null;
            if (string.IsNullOrWhiteSpace(text)) throw Invalid("runtimeLogJson 필수 값이 없습니다: " + name);
            return text;
        }

        internal static Exception Invalid(string message) { return new InvalidOperationException("[확장 기록] " + message); }
    }

    internal enum RuntimeLogState { Observed, NotApplicable, Failed }

    // One Red region, Green view or Blue feature. Indexes are 1-based SDK enumeration order.
    internal sealed class RuntimeLogObservation
    {
        public int View;
        public int Region;
        public double? Area;
        public string AreaError;
        public double? Score;
        public string ScoreError;
        public string Tag;
        public string TagError;
    }

    internal sealed class RuntimeLogCrop
    {
        public int Crop;
        public RuntimeLogState State;
        public string Code;
        public string Detail;
        public List<RuntimeLogObservation> Items = new List<RuntimeLogObservation>();

        internal readonly SortedDictionary<string, List<object>> Raw = new SortedDictionary<string, List<object>>(StringComparer.Ordinal);
        internal readonly SortedDictionary<string, string> RawErrors = new SortedDictionary<string, string>(StringComparer.Ordinal);
        internal string Canonical()
        {
            Func<double?, string> number = x => !x.HasValue ? "-" : double.IsNaN(x.Value) ? "NaN"
                : BitConverter.DoubleToInt64Bits(x.Value == 0 ? 0.0 : x.Value).ToString("X16", CultureInfo.InvariantCulture);
            Func<string, string> text = x => x == null ? "-" : x.Length + ":" + x;
            return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(new { Raw, RawErrors }) + "|" + State + "|" + text(Code) + "|" + string.Join("|", Items.OrderBy(x => x.View).ThenBy(x => x.Region)
                .Select(x => string.Join(",", x.View, x.Region, number(x.Area), text(x.AreaError), number(x.Score), text(x.ScoreError), text(x.Tag), text(x.TagError))));
        }
    }

    internal sealed class RuntimeLogNode
    {
        internal readonly SortedDictionary<int, RuntimeLogCrop> Crops = new SortedDictionary<int, RuntimeLogCrop>();
        internal readonly HashSet<int> Conflicts = new HashSet<int>();

        // Repeated identical delivery is idempotent; a different one is a sticky conflict.
        internal void Add(RuntimeLogCrop crop)
        {
            RuntimeLogCrop known;
            if (!Crops.TryGetValue(crop.Crop, out known)) Crops.Add(crop.Crop, crop);
            else if (known.Canonical() != crop.Canonical()) Conflicts.Add(crop.Crop);
        }
    }

    internal sealed class RuntimeLogError
    {
        public string key;
        public string code;
        public string message;
        public int? crop;
        public int? view;
        public int? region;
    }

    internal sealed class RuntimeLogValue
    {
        public object Value;
        public bool NotApplicable;
        public int Observations;
        public RuntimeLogError Error;
    }

    internal static class RuntimeLogAggregator
    {
        internal static RuntimeLogValue Aggregate(RuntimeLogField field, RuntimeLogNode node, IEnumerable<int> expectedCrops)
        {
            var errors = new List<RuntimeLogError>();
            Action<string, string, int?, int?, int?> fail = (code, message, crop, view, region) =>
                errors.Add(new RuntimeLogError { key = field.Key, code = code, message = message, crop = crop, view = view, region = region });
            var items = new List<KeyValuePair<int, RuntimeLogObservation>>();
            bool sdk = field.Metric.StartsWith("sdk.", StringComparison.Ordinal);
            var raw = new List<object>();
            RuntimeLogError partial = null;
            bool observed = false;
            if (node == null || node.Crops.Count == 0) fail("NOT_RUN", "Tool 결과가 수집되지 않았습니다.", null, null, null);
            else
            {
                var expected = new HashSet<int>(expectedCrops);
                foreach (int crop in expected.Where(x => !node.Crops.ContainsKey(x)).OrderBy(x => x)) fail("MISSING_CROP", "Crop 결과가 없습니다.", crop, null, null);
                foreach (var crop in node.Crops.Values)
                {
                    if (node.Conflicts.Contains(crop.Crop)) { fail("CONFLICT", "같은 Crop 순번에 다른 결과가 전달되었습니다.", crop.Crop, null, null); continue; }
                    if (!expected.Contains(crop.Crop)) { fail("UNEXPECTED_CROP", "예상하지 않은 Crop 순번입니다.", crop.Crop, null, null); continue; }
                    if (crop.State == RuntimeLogState.Failed) { fail(crop.Code ?? "FAILED", crop.Detail, crop.Crop, null, null); continue; }
                    if (crop.State == RuntimeLogState.NotApplicable) continue;
                    observed = true;
                    if (sdk)
                    {
                        List<object> values;
                        string error;
                        if (crop.RawErrors.TryGetValue(field.Metric, out error))
                            partial = new RuntimeLogError { key = field.Key, code = "SDK_READ", message = error, crop = crop.Crop };
                        if (!crop.Raw.TryGetValue(field.Metric, out values) || values.Count == 0) fail("SDK_MISSING", field.Metric, crop.Crop, null, null);
                        else raw.AddRange(values);
                        continue;
                    }
                    if (crop.Code != null) { fail(crop.Code, crop.Detail, crop.Crop, null, null); continue; }
                    var ordered = crop.Items.OrderBy(x => x.View).ThenBy(x => x.Region).ToList();
                    for (int i = 0; i < ordered.Count; i++)
                    {
                        if (i > 0 && ordered[i].View == ordered[i - 1].View && ordered[i].Region == ordered[i - 1].Region)
                            fail("AMBIGUOUS_ORDER", "같은 View/Region 순번이 중복되었습니다.", crop.Crop, ordered[i].View, ordered[i].Region);
                        items.Add(new KeyValuePair<int, RuntimeLogObservation>(crop.Crop, ordered[i]));
                    }
                }
            }
            var result = new RuntimeLogValue { Observations = items.Count, NotApplicable = errors.Count == 0 && !observed };
            if (errors.Count == 0 && observed && sdk)
            {
                result.Observations = raw.Count(x => x != null);
                result.Error = partial;
                if (partial != null && !field.Metric.StartsWith("sdk.Marking.", StringComparison.Ordinal)) partial.view = raw.IndexOf(null) + 1;
                if (result.Observations == 0) return result;
                object value = raw.Count == 1 ? raw[0] : raw.ToArray();
                try
                {
                    result.Value = value is string || value is bool || value is double || value is int ? value
                        : new JavaScriptSerializer { MaxJsonLength = 524288 }.Serialize(value);
                }
                catch (Exception) { fail("SDK_SIZE", field.Metric + " 직렬화 실패 또는 크기 초과", null, null, null); }
            }
            else if (errors.Count == 0 && observed)
            {
                Func<bool, List<double>> read = area =>
                {
                    var values = new List<double>(items.Count);
                    foreach (var pair in items)
                    {
                        var x = pair.Value;
                        double? value = area ? x.Area : x.Score;
                        string code = area ? x.AreaError : x.ScoreError;
                        if (code == null && !value.HasValue) code = "MISSING";
                        if (code == null && double.IsNaN(value.Value)) code = "NAN";
                        if (code == null && double.IsInfinity(value.Value)) code = "INFINITY";
                        if (code != null) fail((area ? "AREA_" : "SCORE_") + code, (area ? "Area" : "Score") + " 값을 사용할 수 없습니다.", pair.Key, x.View, x.Region == 0 ? (int?)null : x.Region);
                        else values.Add(value.Value == 0 ? 0.0 : value.Value);
                    }
                    return values;
                };
                Func<List<double>, int> firstMax = values => { int best = 0; for (int i = 1; i < values.Count; i++) if (values[i] > values[best]) best = i; return best; };
                string family = RuntimeLogBinding.Family(field.Type);
                if (field.Metric == "count") result.Value = (long)items.Count;
                else if (items.Count > 0)
                {
                    if (field.Metric == "maxArea")
                    {
                        var areas = read(true);
                        if (errors.Count == 0) result.Value = areas.Max();
                    }
                    else if (field.Metric == "representativeScore" && family == "red")
                    {
                        // Tie order: Crop, View, Region. Only the chosen region's score is required.
                        var areas = read(true);
                        if (errors.Count == 0)
                        {
                            var chosen = items[firstMax(areas)];
                            items = new List<KeyValuePair<int, RuntimeLogObservation>> { chosen };
                            var score = read(false);
                            if (errors.Count == 0) result.Value = score[0];
                        }
                    }
                    else
                    {
                        var scores = read(false);
                        if (errors.Count == 0)
                        {
                            if (field.Metric == "maxScore" || field.Metric == "representativeScore") result.Value = scores.Max();
                            else if (field.Metric == "meanScore")
                            {
                                double sum = Sum(scores), mean = sum / scores.Count;
                                if (double.IsNaN(mean) || double.IsInfinity(mean)) fail("OVERFLOW", "평균 계산 범위를 초과했습니다.", null, null, null);
                                else result.Value = mean == 0 ? 0.0 : mean;
                            }
                            else if (field.Metric == "bestTag")
                            {
                                var chosen = items[firstMax(scores)];
                                if (chosen.Value.TagError != null || chosen.Value.Tag == null)
                                    fail("TAG_" + (chosen.Value.TagError ?? "MISSING"), "BestTag 이름을 읽지 못했습니다.", chosen.Key, chosen.Value.View, null);
                                else result.Value = chosen.Value.Tag;
                            }
                        }
                    }
                }
            }
            if (errors.Count > 0)
            {
                result.Value = null; result.NotApplicable = false;
                result.Error = errors[0];
                if (errors.Count > 1) result.Error.message += " (외 " + (errors.Count - 1) + "건)";
            }
            return result;
        }

        // Neumaier compensation over the fixed Crop/View/Region order.
        internal static double Sum(IList<double> values)
        {
            double sum = 0, compensation = 0;
            foreach (double value in values)
            {
                double next = sum + value;
                if (double.IsInfinity(next)) return double.PositiveInfinity;
                compensation += Math.Abs(sum) >= Math.Abs(value) ? (sum - next) + value : (value - next) + sum;
                sum = next;
            }
            return sum + compensation;
        }
    }

    internal sealed class RuntimeLogRow
    {
        public string SlotKey;
        public string Position;
        public string SourcePath;
        public int Ordinal;
        public string CellId;
        public DateTime Time;
        public List<string> BaseValues;
        public Dictionary<string, RuntimeLogNode> Nodes;
        // Set when the pipeline stopped or skipped this original; never a decision.
        public string RowErrorCode;
        public string RowErrorMessage;
        public bool Incomplete;
    }

    // Writes one confirmed record per original. Any write failure stops logging, never the inspection.
    internal sealed class RuntimeLogSink : IDisposable
    {
        internal const string FileName = "RuntimeLog.jsonl";
        private static readonly int[] SingleCrop = { 1 };
        private readonly RuntimeLogBinding _binding;
        private readonly Action<string> _notify;
        private readonly List<string> _baseHeader;
        private readonly HashSet<string> _warned = new HashSet<string>(StringComparer.Ordinal);
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 20 * 1024 * 1024 };
        private readonly string _finalPath;
        private readonly string _csvPath;
        private readonly bool _worker;
        private readonly int _maxRows;
        private readonly bool _byDate;
        private TextWriter _csv;
        private StreamWriter _lines;
        private int _lastOrdinal;
        private bool _completed;
        private readonly System.Security.Cryptography.SHA256 _digest = System.Security.Cryptography.SHA256.Create();
        internal byte[] Digest { get; private set; }

        internal string Error { get; private set; }
        internal string JsonlPath { get { return _completed && Error == null ? _finalPath : null; } }
        internal string CsvPath { get; private set; }

        internal static string PartPath(string outputRoot, string suffix, string extension)
        {
            foreach (char invalid in Path.GetInvalidFileNameChars()) suffix = suffix.Replace(invalid, '_');
            return Path.Combine(outputRoot, "RuntimeLog_part_" + suffix + extension);
        }

        internal RuntimeLogSink(RuntimeLogBinding binding, string outputRoot, string runStamp, string workerSuffix, int maxRows, bool byDate, List<string> baseHeader, Action<string> notify)
        {
            _binding = binding; _notify = notify ?? (x => { }); _baseHeader = baseHeader; _maxRows = maxRows; _byDate = byDate;
            _worker = !string.IsNullOrWhiteSpace(workerSuffix);
            _finalPath = _worker ? PartPath(outputRoot, workerSuffix.Trim(), ".jsonl") : Path.Combine(outputRoot, FileName);
            _csvPath = _worker ? PartPath(outputRoot, workerSuffix.Trim(), ".csv") : Path.Combine(outputRoot, "runtime_log_" + runStamp + ".csv");
            try
            {
                Directory.CreateDirectory(outputRoot);
                if (_worker) { File.Delete(_finalPath); File.Delete(_csvPath); }
                else Archive(_finalPath);
                Open();
            }
            catch (Exception ex)
            {
                Dispose();
                throw new IOException("확장 기록을 시작할 수 없습니다. 출력 폴더와 파일 잠금을 확인하세요.", ex);
            }
        }

        // The previous run's file must not be mistaken for this run, and must not be lost.
        internal static void Archive(string path)
        {
            if (!File.Exists(path)) return;
            string stem = Path.Combine(Path.GetDirectoryName(path), "RuntimeLog_" + File.GetLastWriteTime(path).ToString("yyyyMMdd_HHmmss_fff", CultureInfo.InvariantCulture));
            string target = stem + ".jsonl";
            for (int i = 2; File.Exists(target); i++) target = stem + "_" + i + ".jsonl";
            File.Move(path, target);
        }

        private void Open()
        {
            _lines = new StreamWriter(new FileStream(_finalPath + ".partial", FileMode.Create, FileAccess.Write, FileShare.Read), new UTF8Encoding(false));
            try
            {
                _csv = _worker ? (TextWriter)new StreamWriter(new FileStream(_csvPath, FileMode.Create, FileAccess.Write, FileShare.Read), new UTF8Encoding(true))
                    : new PartitionedCsvWriter(_csvPath, _maxRows, _byDate);
                _csv.WriteLine(ResultCsv.WriteRecord(_baseHeader.Concat(new[] { "Ordinal", "RuntimeLogStatus", "RuntimeLogErrors" }).Concat(_binding.Labels)));
            }
            catch { _lines.Dispose(); throw; }
        }

        internal void Write(RuntimeLogRow row)
        {
            if (Error != null) return;
            try
            {
                if (_completed) throw new InvalidOperationException("마감 후 결과가 전달되었습니다.");
                if (row.Ordinal <= _lastOrdinal) throw new InvalidOperationException("원본 순번이 중복되었거나 역행했습니다: " + row.Ordinal);
                if (row.BaseValues.Count != _baseHeader.Count) throw new InvalidOperationException("기본 열 수가 다릅니다.");
                _lastOrdinal = row.Ordinal;
                var values = new Dictionary<string, object>();
                var errors = new List<RuntimeLogError>();
                var custom = new string[_binding.Labels.Count];
                if (row.RowErrorCode != null) errors.Add(new RuntimeLogError { key = "", code = row.RowErrorCode, message = row.RowErrorMessage });
                int present = 0, empty = 0, detected = 0, selected = 0;
                foreach (var field in _binding.SlotFields(row.SlotKey))
                {
                    selected++;
                    RuntimeLogNode node = null;
                    if (row.Nodes != null) row.Nodes.TryGetValue(field.NodeKey, out node);
                    RuntimeLogValue value = row.Incomplete
                        ? new RuntimeLogValue { Error = new RuntimeLogError { key = field.Key, code = "INCOMPLETE", message = "검사가 완료되지 않았습니다." } }
                        : RuntimeLogAggregator.Aggregate(field, node, SingleCrop);
                    values.Add(field.Key, value.Value);
                    custom[_binding.Column(row.SlotKey, field)] = value.Value is double ? ((double)value.Value).ToString("R", CultureInfo.InvariantCulture) : Convert.ToString(value.Value, CultureInfo.InvariantCulture);
                    if (value.Value != null) present++;
                    if (value.Error != null)
                    {
                        errors.Add(value.Error);
                        if (!row.Incomplete && _warned.Add(row.SlotKey + "\n" + field.Key + "\n" + value.Error.code))
                            _notify("[확장 기록] " + row.Position + " " + field.Key + " 빈칸: " + value.Error.code + " - " + value.Error.message + " (검사는 계속)");
                    }
                    else if (!value.NotApplicable) { if (value.Observations == 0) empty++; else detected++; }
                }
                string status = row.Incomplete ? "INCOMPLETE" : errors.Count > 0 ? (present > 0 ? "PARTIAL" : "ERROR")
                    : selected == 0 ? "NOT_SELECTED" : detected > 0 ? "OK" : empty > 0 ? "NO_REGION" : "NOT_APPLICABLE";
                var line = new StringBuilder("{\"position\":").Append(_json.Serialize(row.Position ?? ""))
                    .Append(",\"sourcePath\":").Append(_json.Serialize(row.SourcePath ?? ""))
                    .Append(",\"ordinal\":").Append(row.Ordinal.ToString(CultureInfo.InvariantCulture))
                    .Append(",\"cellId\":").Append(_json.Serialize(row.CellId ?? ""))
                    .Append(",\"time\":").Append(_json.Serialize(row.Time.ToString("yyyy-MM-ddTHH:mm:ss.fffzzz", CultureInfo.InvariantCulture)))
                    .Append(",\"status\":").Append(_json.Serialize(status))
                    .Append(",\"values\":").Append(_json.Serialize(values))
                    .Append(",\"errors\":").Append(_json.Serialize(errors)).Append('}').ToString();
                string errorText = string.Join("; ", errors.Select(x => (x.key.Length > 0 ? x.key + "=" : "") + x.code
                    + (x.crop.HasValue ? "@" + x.crop + (x.view.HasValue ? "/" + x.view : "") + (x.region.HasValue ? "/" + x.region : "") : "")));
                _csv.WriteLine(ResultCsv.WriteRecord(row.BaseValues.Concat(new[] { row.Ordinal.ToString(CultureInfo.InvariantCulture), status, errorText }).Concat(custom)));
                byte[] bytes = Encoding.UTF8.GetBytes(line + _lines.NewLine);
                _digest.TransformBlock(bytes, 0, bytes.Length, bytes, 0);
                _lines.WriteLine(line);
            }
            catch (Exception ex) { Fail(ex); }
        }

        // The final name appears only after every row was written successfully.
        internal void Complete()
        {
            if (_completed || Error != null) return;
            try
            {
                _digest.TransformFinalBlock(new byte[0], 0, 0);
                Digest = _digest.Hash;
                _csv.Flush();
                CsvPath = _csv is PartitionedCsvWriter ? ((PartitionedCsvWriter)_csv).PrimaryPath : _csvPath;
                _csv.Dispose(); _lines.Dispose();
                File.Move(_finalPath + ".partial", _finalPath);
                _completed = true;
            }
            catch (Exception ex) { Fail(ex); }
        }

        internal void Fail(Exception ex)
        {
            Error = "확장 기록 저장 실패: " + ex.Message;
            try { _notify("[WARN] " + Error + " (검사는 계속하며 " + Path.GetFileName(_finalPath) + "은 완료되지 않습니다)"); } catch (Exception) { }
        }

        public void Dispose()
        {
            _digest.Dispose();
            // An unfinished run keeps only *.partial, never a completed companion file.
            try { if (_csv != null) _csv.Dispose(); } catch (Exception ex) { if (Error == null) Fail(ex); }
            try { if (_lines != null) _lines.Dispose(); } catch (Exception ex) { if (Error == null) Fail(ex); }
        }

        // Coordinator step for parallel Position workers: suffixes in run order, ordinals become run-global.
        internal static string MergeParts(string outputRoot, IEnumerable<string> suffixes, int maxRows, bool byDate, out string csvPath)
        {
            var parts = suffixes.Select(x => new { Json = PartPath(outputRoot, x, ".jsonl"), Csv = PartPath(outputRoot, x, ".csv") }).ToList();
            foreach (var part in parts)
                if (!File.Exists(part.Json) || !File.Exists(part.Csv)) throw new InvalidDataException("확장 기록 Position 부분 파일이 없습니다: " + part.Json);
            string final = Path.Combine(outputRoot, FileName), partial = final + ".partial";
            Archive(final);
            var header = new List<string>();
            foreach (var part in parts)
                using (var reader = new StreamReader(part.Csv, Encoding.UTF8, true))
                {
                    var names = ResultCsv.ReadRecord(reader);
                    int marker = names.IndexOf("Ordinal"), insert = header.IndexOf("Ordinal");
                    for (int i = 0; i < names.Count; i++)
                    {
                        if (header.Contains(names[i])) continue;
                        // Position-specific base tool columns stay in front of Ordinal.
                        if (i < marker && insert >= 0) header.Insert(insert++, names[i]); else header.Add(names[i]);
                    }
                }
            int offset = 0;
            const string token = ",\"ordinal\":";
            using (var csv = new PartitionedCsvWriter(Path.Combine(outputRoot, "runtime_log_" + DateTime.Now.ToString("yyyyMMdd_HHmmss_fff", CultureInfo.InvariantCulture) + ".csv"), maxRows, byDate))
            using (var lines = new StreamWriter(partial, false, new UTF8Encoding(false)))
            {
                csv.WriteLine(ResultCsv.WriteRecord(header));
                foreach (var part in parts)
                {
                    int jsonRows = 0, csvRows = 0, last = 0;
                    using (var reader = new StreamReader(part.Json, Encoding.UTF8))
                    {
                        string line;
                        while ((line = reader.ReadLine()) != null)
                        {
                            // Quotes inside values are escaped, so the first raw token is the property itself.
                            int start = line.IndexOf(token, StringComparison.Ordinal) + token.Length, end = line.IndexOf(',', start);
                            last = int.Parse(line.Substring(start, end - start), CultureInfo.InvariantCulture);
                            lines.WriteLine(line.Substring(0, start) + (last + offset).ToString(CultureInfo.InvariantCulture) + line.Substring(end));
                            jsonRows++;
                        }
                    }
                    using (var reader = new StreamReader(part.Csv, Encoding.UTF8, true))
                    {
                        var names = ResultCsv.ReadRecord(reader);
                        int ordinal = names.IndexOf("Ordinal");
                        var map = names.Select(x => header.IndexOf(x)).ToArray();
                        List<string> record;
                        while ((record = ResultCsv.ReadRecord(reader)) != null)
                        {
                            var row = new string[header.Count];
                            record[ordinal] = (int.Parse(record[ordinal], CultureInfo.InvariantCulture) + offset).ToString(CultureInfo.InvariantCulture);
                            for (int i = 0; i < record.Count; i++) row[map[i]] = record[i];
                            csv.WriteLine(ResultCsv.WriteRecord(row));
                            csvRows++;
                        }
                    }
                    if (jsonRows != csvRows) throw new InvalidDataException("확장 기록 CSV와 JSONL 행 수가 다릅니다: " + part.Json);
                    offset += last;
                }
                csv.Flush(); csvPath = csv.PrimaryPath;
            }
            File.Move(partial, final);
            foreach (var part in parts) { try { File.Delete(part.Json); File.Delete(part.Csv); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
            return final;
        }
    }
}
