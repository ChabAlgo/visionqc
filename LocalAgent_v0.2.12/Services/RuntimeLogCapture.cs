using System;
using System.Collections.Generic;
using System.Linq;
using ViDi2;
using Runtime = ViDi2.Runtime;

namespace VisionQC.LocalAgent.Services
{
    internal static class RedJudgement
    {
        internal static string Evaluate(IRedMarking marking, out IRedView selected, out double score)
        {
            selected = null;
            score = double.NaN;
            var views = marking.Views;
            if (views == null || views.Count == 0) return "ERR_NO_MARKING";
            if (views.Any(v => v == null || v.ProcessingError != ViewError.None)) return "ERR_RED_PROCESSING";

            // A missing collection invalidates the whole tool, even if another view has detections.
            var candidates = views.Select(v => new { View = v, Regions = v.Regions }).ToArray();
            if (candidates.Any(v => v.Regions == null)) return "ERR_RED_REGIONS";
            var best = candidates.OrderByDescending(v => v.Regions.Count > 0)
                .ThenByDescending(v => v.View.Score).First();
            selected = best.View;
            score = selected.Score;
            if (double.IsNaN(score) || double.IsInfinity(score)) return "ERR_RED_SCORE";
            return best.Regions.Count > 0 ? "NG" : "OK";
        }
    }

    // Read-only extraction plans. Execution is scheduled separately before processing images.
    internal sealed class RuntimeLogToolPlan
    {
        internal string NodeKey;
        internal string Path;
        internal string Name;
        internal string[] Ancestors;
        internal string Family;
        internal string Trigger;
        internal string[] Raw = new string[0];
        internal bool RawOnly;
        internal bool NeedArea, NeedScore, NeedTag;
    }

    internal static class RuntimeLogCapture
    {
        private sealed class Entry { internal string Path, Name, Type; internal Entry Parent; internal Runtime.ITool Tool; internal bool Leaf; }

        // Processing a leaf creates its ancestors' markings, not the other way around.
        internal static List<Runtime.ITool> ExecutionTools(Runtime.IStream stream, string position,
            IEnumerable<string> configured, IEnumerable<RuntimeLogField> fields, out Dictionary<string, Runtime.ITool> decisions,
            Dictionary<string, string[]> parents = null, List<Runtime.ITool> optional = null, Action<Runtime.ITool> configure = null, bool fullChain = false)
        {
            var entries = new List<Entry>();
            foreach (Runtime.ITool root in stream.Tools) Collect(root, null, entries, position);
            var byName = entries.ToLookup(e => e.Name, StringComparer.OrdinalIgnoreCase);
            var requested = new HashSet<Entry>();
            decisions = new Dictionary<string, Runtime.ITool>(StringComparer.OrdinalIgnoreCase);
            foreach (var name in configured)
            {
                var matches = byName[name].ToList();
                if (matches.Count == 0) throw RuntimeLogBinding.Invalid("필수 판정 Tool 누락: " + position + " / " + name);
                if (matches.Count != 1) throw RuntimeLogBinding.Invalid("중복 판정 Tool: " + position + " / " + name);
                decisions[name] = matches[0].Tool;
                if (parents != null && matches[0].Parent != null)
                {
                    var names = new List<string>();
                    for (var ancestor = matches[0].Parent; ancestor != null; ancestor = ancestor.Parent)
                        names.Add(ancestor.Name);
                    parents[name] = names.ToArray();
                }
                requested.Add(matches[0]);
            }
            if (fullChain)
            {
                var targets = entries.Where(e => RuntimeLogBinding.Family(e.Type) == "green" || RuntimeLogBinding.Family(e.Type) == "red");
                if (requested.Count == 0 || !requested.SetEquals(targets))
                    throw RuntimeLogBinding.Invalid("VPDL 판정 대상과 Stream이 일치하지 않습니다. 다시 로드하세요.");
            }
            var required = new HashSet<Entry>(requested);
            var logged = new HashSet<Entry>();
            foreach (var field in fields)
            {
                var matches = entries.Where(e => e.Path == field.Path).ToList();
                if (matches.Count != 1) throw RuntimeLogBinding.Invalid("기록 Tool 경로 확인 필요: " + field.Path);
                logged.Add(matches[0]);
            }
            var result = new List<Runtime.ITool>();
            // Only the deepest required nodes may influence the decision. A logging-only
            // child must never replace a required parent as the inference target.
            var configuredTools = new HashSet<Entry>();
            foreach (var entry in entries)
            {
                bool decision = fullChain ? entry.Leaf : required.Contains(entry) && !required.Any(other => HasAncestor(other, entry));
                bool extra = entry.Leaf && logged.Any(e => entry == e || HasAncestor(entry, e));
                if (!decision && !extra) continue;
                for (var cursor = entry; cursor != null; cursor = cursor.Parent)
                {
                    if (byName[cursor.Name].Count() != 1 || cursor.Tool == null)
                        throw RuntimeLogBinding.Invalid("실행 Tool을 구분할 수 없습니다: " + cursor.Path);
                    if (configure != null && configuredTools.Add(cursor)) configure(cursor.Tool);
                }
                if (decision || optional == null) result.Add(entry.Tool);
                else optional.Add(entry.Tool);
            }
            return result;
        }

        internal static List<RuntimeLogToolPlan> Resolve(string position, Runtime.IStream stream, IEnumerable<string> executedTools, IEnumerable<RuntimeLogField> fields)
        {
            var selected = fields.ToList();
            var plans = new List<RuntimeLogToolPlan>();
            if (selected.Count == 0) return plans;
            var entries = new List<Entry>();
            foreach (Runtime.ITool tool in stream.Tools) Collect(tool, null, entries, position);
            var executed = executedTools.ToList();
            foreach (var group in selected.GroupBy(x => x.Path, StringComparer.Ordinal))
            {
                string at = position + " / " + group.Key;
                var matches = entries.Where(x => x.Path == group.Key).ToList();
                if (matches.Count == 0) throw RuntimeLogBinding.Invalid("Workspace에 없는 Tool 경로입니다: " + at);
                var entry = matches[0];
                // Sample.Markings is keyed by name only; a repeated name cannot be attributed.
                if (matches.Count > 1 || entries.Count(x => string.Equals(x.Name, entry.Name, StringComparison.OrdinalIgnoreCase)) != 1)
                    throw RuntimeLogBinding.Invalid("같은 이름의 Tool이 여러 개라 결과를 구분할 수 없습니다: " + at);
                string family = RuntimeLogBinding.Family(entry.Type);
                foreach (var field in group)
                {
                    if (family == null || !(string.Equals(field.Type, entry.Type, StringComparison.OrdinalIgnoreCase) || string.Equals(field.Type, family, StringComparison.OrdinalIgnoreCase)))
                        throw RuntimeLogBinding.Invalid("Tool 유형이 기록 설정과 다릅니다: " + at + " | 실제 " + entry.Type + " / 설정 " + field.Type);
                    if (!RuntimeLogBinding.Supports(family, field.Metric)) throw RuntimeLogBinding.Invalid(entry.Type + "은 " + field.Metric + " 기록을 지원하지 않습니다: " + at);
                }
                string trigger = Match(executed, entry.Name) ??
                    executed.FirstOrDefault(name => entries.Any(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase) && HasAncestor(x, entry)));
                for (var cursor = entry.Parent; cursor != null && trigger == null; cursor = cursor.Parent) trigger = Match(executed, cursor.Name);
                var ancestors = new List<string>();
                for (var parent = entry.Parent; parent != null; parent = parent.Parent)
                {
                    ancestors.Add(parent.Name);
                    if (entries.Count(x => string.Equals(x.Name, parent.Name, StringComparison.OrdinalIgnoreCase)) != 1)
                        throw RuntimeLogBinding.Invalid("같은 이름의 상위 Tool이 여러 개입니다: " + at);
                }
                if (trigger != null && entries.Count(x => string.Equals(x.Name, trigger, StringComparison.OrdinalIgnoreCase)) != 1)
                    throw RuntimeLogBinding.Invalid("같은 이름의 실행 Tool이 여러 개입니다: " + at);
                if (trigger == null) throw RuntimeLogBinding.Invalid("이번 검사에서 실행하지 않는 Tool입니다. 검사 Tool 목록을 확인하세요: " + at);
                var metrics = group.Select(x => x.Metric).ToList();
                plans.Add(new RuntimeLogToolPlan { NodeKey = group.First().NodeKey, Path = entry.Path, Name = entry.Name,
                    Ancestors = ancestors.ToArray(), Family = family, Trigger = trigger,
                    NeedArea = family == "red" && metrics.Any(x => x == "maxArea" || x == "representativeScore"),
                    Raw = metrics.Where(x => x.StartsWith("sdk.", StringComparison.Ordinal)).ToArray(),
                    RawOnly = metrics.All(x => x.StartsWith("sdk.", StringComparison.Ordinal)),
                    NeedScore = metrics.Any(x => !x.StartsWith("sdk.", StringComparison.Ordinal) && x != "count" && x != "maxArea"), NeedTag = metrics.Contains("bestTag") });
            }
            return plans;
        }

        private static string Match(List<string> executed, string name) { return executed.FirstOrDefault(x => string.Equals(x, name, StringComparison.OrdinalIgnoreCase)); }

        private static bool HasAncestor(Entry entry, Entry ancestor)
        {
            for (var cursor = entry.Parent; cursor != null; cursor = cursor.Parent) if (cursor == ancestor) return true;
            return false;
        }

        // Same path rule as the Workspace structure API: parent/child names joined with '/'.
        private static void Collect(ITool tool, Entry parent, List<Entry> entries, string position)
        {
            if (tool == null) return;
            string name = tool.Name ?? "";
            var entry = new Entry { Tool = tool as Runtime.ITool, Name = name, Type = tool.Type.ToString(), Parent = parent, Path = parent == null || string.IsNullOrWhiteSpace(parent.Path) ? name : parent.Path + "/" + name };
            entries.Add(entry);
            var children = new List<ITool>();
            try
            {
                try { foreach (ITool child in tool.Children) if (child != null) children.Add(child); }
                catch (System.Exception)
                {
                    // Same fallback as AgentServer: some SDK tools reject direct interface access.
                    children.Clear();
                    dynamic value = tool;
                    foreach (object child in value.Children) { var item = child as ITool; if (item != null) children.Add(item); }
                }
            }
            catch (System.Exception ex)
            {
                throw RuntimeLogBinding.Invalid("하위 Tool을 열거하지 못해 이름 중복을 확인할 수 없습니다: " + position + " / " + entry.Path + " | " + ex.Message);
            }
            entry.Leaf = children.Count == 0;
            foreach (var child in children) Collect(child, entry, entries, position);
        }

        internal static void CaptureOptional(Action process, ISample sample, string name, List<RuntimeLogToolPlan> plans, Dictionary<string, RuntimeLogNode> nodes)
        {
            try { process(); }
            catch (OperationCanceledException) { throw; }
            catch (System.Exception error)
            {
                foreach (var plan in plans.Where(p => string.Equals(p.Trigger, name, StringComparison.OrdinalIgnoreCase)))
                {
                    if (nodes.ContainsKey(plan.NodeKey)) continue;
                    var crop = Failed("LOG_INFERENCE_FAILED", error.Message);
                    crop.Crop = 1;
                    var node = new RuntimeLogNode();
                    node.Add(crop);
                    nodes.Add(plan.NodeKey, node);
                }
                return;
            }
            Capture(sample, name, plans, nodes, 1);
        }

        internal static IMarking DecisionMarking(IDictionary<string, IMarking> markings, string name)
        {
            IMarking marking;
            return markings != null && markings.TryGetValue(name, out marking) ? marking : null;
        }

        // Never throws: an extraction failure becomes a blank value with a reason.
        internal static void Capture(ISample sample, string processedTool, List<RuntimeLogToolPlan> plans, Dictionary<string, RuntimeLogNode> nodes, int crop)
        {
            if (plans == null || nodes == null) return;
            foreach (var plan in plans)
            {
                if (!string.Equals(plan.Trigger, processedTool, StringComparison.OrdinalIgnoreCase) || nodes.ContainsKey(plan.NodeKey)) continue;
                RuntimeLogCrop value;
                try { value = Read(sample.Markings, plan); }
                catch (System.Exception ex) { value = Failed("READ_FAILED", ex.GetType().Name + ": " + ex.Message); }
                value.Crop = crop;
                var node = new RuntimeLogNode();
                node.Add(value);
                nodes.Add(plan.NodeKey, node);
            }
        }

        private static RuntimeLogCrop Failed(string code, string detail) { return new RuntimeLogCrop { State = RuntimeLogState.Failed, Code = code, Detail = detail }; }

        internal static RuntimeLogCrop Read(IDictionary<string, IMarking> markings, RuntimeLogToolPlan plan)
        {
            IMarking marking;
            if (markings == null || !markings.TryGetValue(plan.Name, out marking) || marking == null)
                return Failed("NO_MARKING", "검사 결과에 이 Tool의 Marking이 없습니다. 추가 추론은 실행하지 않습니다.");
            var red = marking as IRedMarking; var green = marking as IGreenMarking; var blue = marking as IBlueMarking;
            List<IView> views = plan.Family == "red" && red != null ? Views(red.Views) : plan.Family == "green" && green != null ? Views(green.Views)
                : plan.Family == "blue" && blue != null ? Views(blue.Views) : null;
            if (views == null && ((plan.Family == "red" && red == null) || (plan.Family == "green" && green == null) || (plan.Family == "blue" && blue == null)))
                return Failed("MARKING_TYPE", "Marking 유형이 " + plan.Family + "이 아닙니다: " + marking.GetType().Name);
            if (views == null || views.Count == 0)
                return ParentFoundNothing(markings, plan.Ancestors)
                    ? new RuntimeLogCrop { State = RuntimeLogState.NotApplicable, Code = "PARENT_EMPTY" }
                    : Failed("NO_VIEW", "결과 View가 없습니다.");
            var result = new RuntimeLogCrop { State = RuntimeLogState.Observed };
            for (int v = 0; v < views.Count; v++)
            {
                IView view = views[v];
                string code = null, detail = null;
                try
                {
                    if (view == null) code = "VIEW_NULL";
                    else if (view.ProcessingError != ViewError.None) { code = "VIEW_ERROR"; detail = view.ProcessingError.ToString(); }
                }
                catch (System.Exception ex) { code = "READ_FAILED"; detail = ex.GetType().Name; }
                if (code != null)
                {
                    result.Code = code;
                    result.Detail = "View " + (v + 1) + ": " + (detail ?? code);
                    if (plan.Raw.Length == 0) return Failed(code, result.Detail);
                }
                CaptureSdk(result, plan, marking, view, v + 1, code);
            }
            if (plan.RawOnly || result.Code != null) return result;
            RuntimeLogCrop summary;
            try { summary = ReadSummary(views, plan, result); }
            catch (System.Exception ex) { summary = Failed("READ_FAILED", ex.GetType().Name); }
            if (summary.State == RuntimeLogState.Failed && plan.Raw.Length > 0)
            {
                result.Code = summary.Code;
                result.Detail = summary.Detail;
                return result;
            }
            return summary;
        }

        private static RuntimeLogCrop ReadSummary(List<IView> views, RuntimeLogToolPlan plan, RuntimeLogCrop result)
        {
            for (int v = 0; v < views.Count; v++)
            {
                IView view = views[v];
                if (plan.Family == "green")
                {
                    var item = new RuntimeLogObservation { View = v + 1 };
                    ITag tag = null; string tagError = null;
                    if (plan.NeedScore || plan.NeedTag)
                    {
                        try { tag = ((IGreenView)view).BestTag; if (tag == null) tagError = "NO_BESTTAG"; }
                        catch (System.Exception) { tagError = "READ_FAILED"; }
                        if (tagError != null) { item.ScoreError = tagError; item.TagError = tagError; }
                        else
                        {
                            Number(() => tag.Score, ref item.Score, ref item.ScoreError);
                            if (plan.NeedTag) { try { item.Tag = tag.Name; } catch (System.Exception) { item.TagError = "READ_FAILED"; } }
                        }
                    }
                    result.Items.Add(item);
                }
                else if (plan.Family == "red")
                {
                    var regions = ((IRedView)view).Regions;
                    if (regions == null) return Failed("NO_REGIONS", "View " + (v + 1) + "의 Regions를 읽지 못했습니다.");
                    for (int r = 0; r < regions.Count; r++)
                    {
                        IRegion region = regions[r];
                        if (region == null) return Failed("REGION_NULL", "View " + (v + 1) + " Region " + (r + 1) + "이 비어 있습니다.");
                        var item = new RuntimeLogObservation { View = v + 1, Region = r + 1 };
                        if (plan.NeedArea) Number(() => region.Area, ref item.Area, ref item.AreaError);
                        if (plan.NeedScore) Number(() => region.Score, ref item.Score, ref item.ScoreError);
                        result.Items.Add(item);
                    }
                }
                else
                {
                    var features = ((IBlueView)view).Features;
                    if (features == null) return Failed("NO_FEATURES", "View " + (v + 1) + "의 Features를 읽지 못했습니다.");
                    for (int f = 0; f < features.Count; f++)
                    {
                        IFeature feature = features[f];
                        if (feature == null) return Failed("FEATURE_NULL", "View " + (v + 1) + " Feature " + (f + 1) + "이 비어 있습니다.");
                        var item = new RuntimeLogObservation { View = v + 1, Region = f + 1 };
                        if (plan.NeedScore) Number(() => feature.Score, ref item.Score, ref item.ScoreError);
                        result.Items.Add(item);
                    }
                }
            }
            return result;
        }

        // Resolve only explicit SDK members. Never serialize live SDK graphs or image buffers.
        private static object SdkValue(IMarking marking, IView view, string metric)
        {
            var red = view as IRedView;
            var green = view as IGreenView;
            var blue = view as IBlueView;
            switch (metric)
            {
                case "sdk.ROI": return new { pose = Project(view.Pose), size = Project(view.Size), masked = view.HasMask };
                case "sdk.Pose": return view.Pose;
                case "sdk.Size": return view.Size;
                case "sdk.RefPose": return view.RefPose;
                case "sdk.ProcessingError": return view.ProcessingError;
                case "sdk.HasMask": return view.HasMask;
                case "sdk.Group": return view.Group;
                case "sdk.InvalidMessage": return view.InvalidMessage ?? "";
                case "sdk.IsLabeled": return view.IsLabeled;
                case "sdk.Bookmark": return view.Bookmark;
                case "sdk.Memo": return view.Memo;
                case "sdk.Marking.Duration": return marking.Duration;
                case "sdk.Marking.DurationProcessOnly": return marking.DurationProcessOnly;
                case "sdk.Marking.DurationPostProcess": return marking.DurationPostProcess;
                case "sdk.Marking.Processed": return marking.Processed;
                case "sdk.Marking.Added": return marking.Added;
                case "sdk.Marking.ToolName": return marking.ToolName;
                case "sdk.Marking.ToolType": return marking.ToolType;
                case "sdk.Marking.HasSets": return marking.HasSets;
                case "sdk.Marking.HasProduct": return marking.HasProduct;
                case "sdk.BestTag.Score": return green.BestTag.Score;
                case "sdk.BestTag.Name": return green.BestTag.Name;
                case "sdk.BestTag.Color": return green.BestTag.Color ?? "";
                case "sdk.Tags.Name": return green.Tags.Select(x => Project(x.Name)).ToArray();
                case "sdk.Tags.Score": return green.Tags.Select(x => Project(x.Score)).ToArray();
                case "sdk.Tags.Color": return green.Tags.Select(x => x.Color ?? "").ToArray();
                case "sdk.Threshold": return green.Threshold;
                case "sdk.TagThresholds": return Map(green.TagThresholds);
                case "sdk.Exclusive": return green.Exclusive;
                case "sdk.Uncertainty": return green != null ? green.Uncertainty : red.Uncertainty;
                case "sdk.OutlierScore": return green.OutlierScore;
                case "sdk.Features.Score": return blue.Features.Select(x => Project(x.Score)).ToArray();
                case "sdk.Features.Name": return blue.Features.Select(x => Project(x.Name)).ToArray();
                case "sdk.Features.Id": return blue.Features.Select(x => Project(x.Id)).ToArray();
                case "sdk.Features.Position": return blue.Features.Select(x => Project(x.Position)).ToArray();
                case "sdk.Features.Angle": return blue.Features.Select(x => Project(x.Angle)).ToArray();
                case "sdk.Features.Size": return blue.Features.Select(x => Project(x.Size)).ToArray();
                case "sdk.Features.IsSelected": return blue.Features.Select(x => Project(x.IsSelected)).ToArray();
                case "sdk.Features.Covers": return blue.Features.Select(x => Project(x.Covers != null)).ToArray();
                case "sdk.Matches.Score": return blue.Matches.Select(x => Project(x.Score)).ToArray();
                case "sdk.Matches.ModelName": return blue.Matches.Select(x => Project(x.ModelName)).ToArray();
                case "sdk.Matches.Pose": return blue.Matches.Select(x => Project(x.Pose)).ToArray();
                case "sdk.Matches.Position": return blue.Matches.Select(x => Project(x.Position)).ToArray();
                case "sdk.Matches.Orientation": return blue.Matches.Select(x => Project(x.Orientation)).ToArray();
                case "sdk.Matches.Scale": return blue.Matches.Select(x => Project(x.Scale)).ToArray();
                case "sdk.Matches.AspectRatio": return blue.Matches.Select(x => Project(x.AspectRatio)).ToArray();
                case "sdk.Matches.Shear": return blue.Matches.Select(x => Project(x.Shear)).ToArray();
                case "sdk.Matches.FeatureString": return blue.Matches.Select(x => Project(x.FeatureString)).ToArray();
                case "sdk.Matches.PrettifiedString": return blue.Matches.Select(x => Project(x.PrettifiedString)).ToArray();
                case "sdk.Matches.Points": return blue.Matches.Select(x => Project(x.Points)).ToArray();
                case "sdk.Matches.Features": return blue.Matches.Select(x => Project(x.Features.Select(y => y.Id.ToString()).ToArray())).ToArray();
                case "sdk.Matches.IsSelected": return blue.Matches.Select(x => Project(x.IsSelected)).ToArray();
                case "sdk.Matches.Covers": return blue.Matches.Select(x => Project(x.Covers != null)).ToArray();
                case "sdk.OrientedFeatures": return blue.OrientedFeatures;
                case "sdk.ScaledFeatures": return blue.ScaledFeatures;
                case "sdk.AspectRatioFeatures": return blue.AspectRatioFeatures;
                case "sdk.ShowFeatureChiclets": return blue.ShowFeatureChiclets;
                case "sdk.ShowRectangularFeatures": return blue.ShowRectangularFeatures;
                case "sdk.Score": return red.Score;
                case "sdk.FilteredScore": return red.FilteredScore;
                case "sdk.Scores": return Map(red.Scores);
                case "sdk.FilteredScores": return Map(red.FilteredScores);
                case "sdk.RegionThresholds": return Map(red.RegionThresholds);
                case "sdk.Deviation": return red.Deviation;
                case "sdk.HasHeatMap": return red.HasHeatMap;
                case "sdk.ALEncoded": return red.ALEncoded;
                case "sdk.Regions.Name": return red.Regions.Select(x => Project(x.Name)).ToArray();
                case "sdk.Regions.Color": return red.Regions.Select(x => Project(x.Color)).ToArray();
                case "sdk.Regions.Area": return red.Regions.Select(x => Project(x.Area)).ToArray();
                case "sdk.Regions.Score": return red.Regions.Select(x => Project(x.Score)).ToArray();
                case "sdk.Regions.Deviation": return red.Regions.Select(x => Project(x.Deviation)).ToArray();
                case "sdk.Regions.Perimeter": return red.Regions.Select(x => Project(x.Perimeter)).ToArray();
                case "sdk.Regions.Compactness": return red.Regions.Select(x => Project(x.Compactness)).ToArray();
                case "sdk.Regions.Coverage": return red.Regions.Select(x => Project(x.Coverage)).ToArray();
                case "sdk.Regions.Width": return red.Regions.Select(x => Project(x.Width)).ToArray();
                case "sdk.Regions.Height": return red.Regions.Select(x => Project(x.Height)).ToArray();
                case "sdk.Regions.Center": return red.Regions.Select(x => Project(x.Center)).ToArray();
                case "sdk.Regions.Outer": return red.Regions.Select(x => Project(x.Outer)).ToArray();
                case "sdk.Regions.Inners": return red.Regions.Select(x => Project(x.Inners)).ToArray();
                case "sdk.Regions.IsSelected": return red.Regions.Select(x => Project(x.IsSelected)).ToArray();
                case "sdk.Regions.Covers": return red.Regions.Select(x => Project(x.Covers.Count)).ToArray();
                default: throw new System.InvalidOperationException(metric);
            }
        }

        private static object Map(IEnumerable<KeyValuePair<string, double>> entries)
        {
            var map = new SortedDictionary<string, object>(StringComparer.Ordinal);
            foreach (var entry in entries) map.Add(entry.Key, Project(entry.Value));
            return map;
        }

        private static object Project(object value)
        {
            if (value == null) throw new System.InvalidOperationException("null");
            if (value is double || value is float)
            {
                double number = Convert.ToDouble(value);
                if (double.IsNaN(number) || double.IsInfinity(number)) throw new ArithmeticException();
                return number == 0 ? 0d : number;
            }
            if (value is Matrix)
            {
                var m = (Matrix)value;
                return new[] { Project(m.M11), Project(m.M12), Project(m.M21), Project(m.M22), Project(m.OffsetX), Project(m.OffsetY) };
            }
            if (value is Size)
            {
                var size = (Size)value;
                return new[] { Project(size.Width), Project(size.Height) };
            }
            if (value is Point)
            {
                var p = (Point)value;
                return new[] { Project(p.X), Project(p.Y) };
            }
            if (value is IEnumerable<Point>) return ((IEnumerable<Point>)value).Select(p => Project(p)).ToArray();
            if (value is IEnumerable<IEnumerable<Point>>) return ((IEnumerable<IEnumerable<Point>>)value).Select(points => Project(points)).ToArray();
            if (value is DateTime) return ((DateTime)value).ToString("O");
            if (value is char || value is Enum) return value.ToString();
            return value;
        }

        private static void CaptureSdk(RuntimeLogCrop result, RuntimeLogToolPlan plan, IMarking marking, IView view, int index, string code)
        {
            foreach (string key in plan.Raw)
            {
                object value = null;
                // Marking metadata belongs to the tool, independently of individual Views.
                if (key.StartsWith("sdk.Marking.", StringComparison.Ordinal))
                {
                    if (index > 1) continue;
                    try { value = Project(SdkValue(marking, null, key)); }
                    catch (System.Exception ex) { result.RawErrors[key] = ex.GetType().Name; }
                    result.Raw.Add(key, new List<object> { value });
                    continue;
                }
                string error = code;
                if (code == null || (code == "VIEW_ERROR" && (key == "sdk.InvalidMessage" || key == "sdk.ProcessingError")))
                {
                    try { value = Project(SdkValue(marking, view, key)); error = null; }
                    catch (System.Exception ex) { error = ex.GetType().Name; }
                }
                if (!result.Raw.ContainsKey(key)) result.Raw.Add(key, new List<object>());
                result.Raw[key].Add(value);
                if (error != null)
                {
                    string prior;
                    result.RawErrors.TryGetValue(key, out prior);
                    result.RawErrors[key] = prior + "View " + index + " · " + error + " ";
                }
            }
        }

        private static List<IView> Views<T>(IEnumerable<T> views) where T : class, IView { return views == null ? null : views.Select(x => (IView)x).ToList(); }

        private static void Number(Func<double> read, ref double? value, ref string error)
        {
            try { value = read(); } catch (System.Exception) { error = "READ_FAILED"; }
        }

        // Only a successfully processed, empty parent explains a missing child view.
        internal static bool ParentFoundNothing(IDictionary<string, IMarking> markings, string[] ancestors)
        {
            foreach (var parentName in ancestors ?? new string[0])
            {
                IMarking parent;
                if (parentName == null || !markings.TryGetValue(parentName, out parent) || parent == null) return false;
                var red = parent as IRedMarking; var blue = parent as IBlueMarking;
                var green = parent as IGreenMarking;
                if ((green != null && green.Views != null && green.Views.Count == 0) ||
                    (red != null && red.Views != null && red.Views.Count == 0) ||
                    (blue != null && blue.Views != null && blue.Views.Count == 0)) continue;
                if (red != null) return red.Views != null && red.Views.Count > 0
                && red.Views.All(x => x != null && x.ProcessingError == ViewError.None && x.Regions != null && x.Regions.Count == 0);
                if (blue != null) return blue.Views != null && blue.Views.Count > 0
                && blue.Views.All(x => x != null && x.ProcessingError == ViewError.None && x.Features != null && x.Features.Count == 0 && (x.Matches == null || x.Matches.Count == 0));
                return false;
            }
            return false;
        }
    }
}
