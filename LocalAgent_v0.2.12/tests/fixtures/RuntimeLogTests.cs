using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.Remoting.Messaging;
using System.Runtime.Remoting.Proxies;
using System.Web.Script.Serialization;
using ViDi2;
using VisionQC.LocalAgent.Services;
using Runtime = ViDi2.Runtime;
using Exception = System.Exception;

// SDK interfaces are simulated; this does not claim real-model behaviour.
internal sealed class Fake : RealProxy
{
    private readonly Dictionary<string, Func<object>> _values;
    private Fake(Type type, Dictionary<string, Func<object>> values) : base(type) { _values = values; }
    internal static T Of<T>(params object[] pairs)
    {
        var values = new Dictionary<string, Func<object>>();
        for (int i = 0; i < pairs.Length; i += 2) { object v = pairs[i + 1]; values[(string)pairs[i]] = v as Func<object> ?? (() => v); }
        return (T)new Fake(typeof(T), values).GetTransparentProxy();
    }
    public override IMessage Invoke(IMessage message)
    {
        var call = (IMethodCallMessage)message;
        string name = call.MethodName.StartsWith("get_") ? call.MethodName.Substring(4) : call.MethodName;
        try
        {
            if (name == "GetType") return new ReturnMessage(typeof(Fake), null, 0, call.LogicalCallContext, call);
            Func<object> read;
            if (!_values.TryGetValue(name, out read)) throw new NotImplementedException("Unexpected SDK access: " + name);
            return new ReturnMessage(read(), null, 0, call.LogicalCallContext, call);
        }
        catch (Exception ex) { return new ReturnMessage(ex, call); }
    }
}

internal static class RuntimeLogTests
{
    private static int _checks;
    private static void Check(bool ok, string name) { _checks++; if (!ok) throw new Exception("FAIL " + name); }
    private static void Throws(Action action, string contains, string name)
    {
        try { action(); } catch (Exception ex) { Check(ex.Message.Contains(contains), name + " -> " + ex.Message); return; }
        throw new Exception("FAIL no exception: " + name);
    }
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static RuntimeLogField F(string metric, string type = "RedStandard", string path = "T", string kind = "green") { return new RuntimeLogField { Kind = kind, Path = path, Type = type, Metric = metric }; }
    private static RuntimeLogObservation O(int view, int region, double area, double score) { return new RuntimeLogObservation { View = view, Region = region, Area = area, Score = score }; }
    private static RuntimeLogCrop C(int crop, params RuntimeLogObservation[] items) { return new RuntimeLogCrop { Crop = crop, State = RuntimeLogState.Observed, Items = items.ToList() }; }
    private static RuntimeLogNode N(params RuntimeLogCrop[] crops) { var n = new RuntimeLogNode(); foreach (var c in crops) n.Add(c); return n; }
    private static RuntimeLogValue A(string metric, RuntimeLogNode node, params int[] expected) { return RuntimeLogAggregator.Aggregate(F(metric), node, expected.Length == 0 ? new[] { 1 } : expected); }

    private static void Aggregation()
    {
        var node = N(C(1, O(1, 1, 12, .97), O(1, 2, 48, .81), O(2, 1, 25, .92)));
        Check((long)A("count", node).Value == 3 && (double)A("maxArea", node).Value == 48, "count/area");
        Check((double)A("representativeScore", node).Value == .81 && (double)A("maxScore", node).Value == .97, "representative");
        var a = C(1, O(1, 1, 12, 1), O(1, 2, 48, 2)); var b = C(2, O(1, 1, 25, 6));
        Check((long)A("count", N(b, a), 1, 2).Value == 3 && (double)A("meanScore", N(a, b), 2, 1).Value == 3, "weighted crop mean");
        foreach (var items in new[] { new[] { O(1, 1, 48, .81), O(1, 2, 48, .97) }, new[] { O(1, 2, 48, .97), O(1, 1, 48, .81) } })
            Check((double)A("representativeScore", N(C(1, items))).Value == .81, "tie order");
        foreach (var order in new[] { new[] { 0, 1, 2 }, new[] { 2, 1, 0 }, new[] { 1, 0, 2 }, new[] { 1, 2, 0 }, new[] { 0, 2, 1 }, new[] { 2, 0, 1 } })
        {
            var all = new[] { O(1, 1, 1, 1e16), O(1, 2, 1, 1), O(1, 3, 1, 1) };
            Check((double)A("meanScore", N(C(1, order.Select(i => all[i]).ToArray()))).Value == 10000000000000002d / 3, "stable compensated mean");
        }
        Check(RuntimeLogAggregator.Sum(new[] { 1e16, 1, 1 }) == 10000000000000002d, "Neumaier");
        Check(A("meanScore", N(C(1, O(1, 1, 1, double.MaxValue), O(1, 2, 1, double.MaxValue)))).Error.code == "OVERFLOW", "overflow");
        Check((long)A("count", N(C(1))).Value == 0 && A("maxArea", N(C(1))).Value == null && A("maxArea", N(C(1))).Error == null, "normal zero");
        Check(A("count", null).Value == null && A("count", null).Error.code == "NOT_RUN", "not run is not zero");
        var failed = new RuntimeLogCrop { Crop = 3, State = RuntimeLogState.Failed, Code = "VIEW_ERROR" };
        Check(A("count", N(C(1), C(2), failed), 1, 2, 3).Error.code == "VIEW_ERROR" && A("count", N(C(1)), 1, 2).Error.code == "MISSING_CROP", "incomplete population");
        var bad = N(C(1, O(1, 1, 12, 1), O(1, 2, 48, 2), O(1, 3, double.NaN, 3)));
        Check((long)A("count", bad).Value == 3 && A("maxArea", bad).Error.code == "AREA_NAN" && A("representativeScore", bad).Value == null && (double)A("maxScore", bad).Value == 3, "field isolation");
        Check((double)A("representativeScore", N(C(1, O(1, 1, 9, 2), O(1, 2, 1, double.NaN)))).Value == 2, "unused score does not invalidate representative");
        foreach (var seq in new[] { new[] { 1.0, 2, 1 }, new[] { 2.0, 1, 2 } })
            Check(A("count", N(seq.Select(x => C(1, O(1, 1, x, x))).ToArray())).Error.code == "CONFLICT", "sticky conflict");
        Check((long)A("count", N(C(1, O(1, 1, 0.0, 1)), C(1, O(1, 1, -0.0, 1)))).Value == 1, "duplicate and signed zero");
        Check(A("count", N(C(1, O(1, 1, 1, 1), O(1, 1, 2, 2)))).Error.code == "AMBIGUOUS_ORDER", "ambiguous order");
        var na = A("count", N(new RuntimeLogCrop { Crop = 1, State = RuntimeLogState.NotApplicable }));
        Check(na.NotApplicable && na.Value == null && na.Error == null, "not applicable");
        var green = N(C(1, new RuntimeLogObservation { View = 1, Score = .4, Tag = "OK" }, new RuntimeLogObservation { View = 2, Score = .9, Tag = "NG" }, new RuntimeLogObservation { View = 3, Score = .9, Tag = "X" }));
        Check((string)RuntimeLogAggregator.Aggregate(F("bestTag", "GreenStandard"), green, new[] { 1 }).Value == "NG", "green pair and tie");
        Check((double)RuntimeLogAggregator.Aggregate(F("representativeScore", "GreenStandard"), green, new[] { 1 }).Value == .9, "green representative");
    }

    private static string Entry(string position, string kind, string ws, string stream, params string[] fields)
    {
        return Json.Serialize(new { position, kind, workspacePath = ws, stream, fields = fields.Select(f => f.Split('~')).Select(f => new { path = f[0], type = f[1], metric = f[2] }) });
    }
    private static RuntimeLogSlot S(string kind, string key, string ws) { return new RuntimeLogSlot { Kind = kind, Key = key, DisplayName = key.Replace("_", "(") + ")", WorkspacePath = ws, Stream = "기본값" }; }

    private static void Configuration()
    {
        foreach (string off in new[] { null, "", " ", "null", "[]", "[" + Entry("CA_TOP", "green", "C:/a", "기본값") + "]" })
            Check(RuntimeLogBinding.Create(off, new[] { S("green", "CA_TOP", "C:/a") }, false) == null, "off: " + off);
        var slots = new[] { S("green", "CA_TOP", "C:/a.vrws"), S("green", "AN_TOP", "C:/b.vrws"), S("blue", "CA_TOP", "C:/l.vrws") };
        string red = "R~RedStandard~count";
        Func<string, RuntimeLogBinding> bind = x => RuntimeLogBinding.Create("[" + x + "]", slots, false);
        Check(bind(Entry("CA(TOP)", "green", "c:\\A.vrws", "기본값", red)).Labels.Single() == "R|count", "display name + normalized path");
        Throws(() => bind("1"), "객체가 아닙니다", "entry type");
        Throws(() => RuntimeLogBinding.Create("{", slots, false), "읽지 못했습니다", "bad json");
        Throws(() => bind(Entry("CA_TOP", "red", "C:/a.vrws", "기본값", red)), "kind", "kind");
        Throws(() => bind(Entry("CA_TOP", "green", "C:/other.vrws", "기본값", red)), "Workspace가", "workspace mismatch");
        Throws(() => bind(Entry("CA_TOP", "green", "C:/a.vrws", "S2", red)), "Stream이", "stream mismatch");
        Throws(() => bind(Entry("ZZ", "green", "C:/a.vrws", "기본값", red)), "실행 대상이 아닙니다", "position");
        Throws(() => bind(Entry("AN_TOP", "blue", "C:/b.vrws", "기본값", "L~Blue~count")), "검사 모드", "mode");
        foreach (string unsupported in new[] { "R~RedStandard~sum", "R~RedStandard~bestTag", "G~GreenStandard~maxArea", "B~Blue~bestTag", "B~Blue~representativeScore", "U~Unknown~count" })
            Throws(() => bind(Entry("CA_TOP", "green", "C:/a.vrws", "기본값", unsupported)), "지원하지 않", unsupported);
        var split = bind(Entry("CA_TOP", "green", "C:/a.vrws", "기본값", "X~Blue~count") + "," + Entry("CA_TOP", "blue", "C:/l.vrws", "기본값", "X~Blue~count"));
        Check(split.Labels.SequenceEqual(new[] { "X|count|green", "X|count|blue" }), "cross-kind keys");
        var alias = bind(Entry("CA(TOP)", "green", "C:/a.vrws", "기본값", "X~Blue~count", red) + "," + Entry("CA_TOP", "blue", "C:/l.vrws", "기본값", "X~Blue~count"));
        Check(alias.Labels.SequenceEqual(new[] { "X|count|green", "R|count", "X|count|blue" }), "alias mixed keys");
        var two = bind(Entry("CA_TOP", "green", "C:/a.vrws", "기본값", red) + "," + Entry("AN_TOP", "green", "C:/b.vrws", "기본값", red));
        Check(two.Labels.SequenceEqual(new[] { "R|count [green:CA_TOP]", "R|count [green:AN_TOP]" }), "source-specific columns");
        string both = "[" + Entry("CA_TOP", "green", "C:/a.vrws", "기본값", red) + "," + Entry("AN_TOP", "green", "C:/b.vrws", "기본값", red) + "]";
        Check(RuntimeLogBinding.Create(both, slots.Take(1), true).Labels.Single() == "R|count [green:CA_TOP]", "parallel worker labels");
    }

    private static ReadOnlyCollection<T> L<T>(params T[] items) { return new ReadOnlyCollection<T>(items); }
    private static IRegion Region(object area, object score) { return Fake.Of<IRegion>("Area", area, "Score", score); }
    private static IRedView RedView(params IRegion[] regions) { return Fake.Of<IRedView>("ProcessingError", ViewError.None, "Regions", L(regions)); }
    private static IRedMarking Red(params IRedView[] views) { return Fake.Of<IRedMarking>("Views", L(views)); }
    private static RuntimeLogToolPlan Plan(string family) { return new RuntimeLogToolPlan { Name = "T", Ancestors = new[] { "P" }, Family = family, Trigger = "T", NodeKey = "green\nT", NeedArea = family == "red", NeedScore = true, NeedTag = family == "green" }; }

    private static void Extraction()
    {
        Func<IMarking, IMarking, string, RuntimeLogCrop> read = (own, parent, family) =>
        {
            var m = new Dictionary<string, IMarking>(); if (own != null) m["T"] = own; if (parent != null) m["P"] = parent;
            var crop = RuntimeLogCapture.Read(m, Plan(family)); crop.Crop = 1; return crop;
        };
        var missingRegions = Fake.Of<IRedView>("ProcessingError", ViewError.None, "Regions", null, "Score", .7d);
        var emptyRegions = Fake.Of<IRedView>("ProcessingError", ViewError.None, "Regions", L(new IRegion[0]), "Score", .8d);
        var positive = Fake.Of<IRedView>("ProcessingError", ViewError.None, "Regions", L(Region(1d, .9d)), "Score", .6d);
        var sdk = Plan("red");
        sdk.Raw = new[] { "sdk.Score", "sdk.Regions.Score", "sdk.FilteredScore" };
        Func<IRedView[], RuntimeLogCrop> capture = views => {
            var c = RuntimeLogCapture.Read(new Dictionary<string, IMarking> { { "T", Red(views) } }, sdk);
            c.Crop = 1;
            return c;
        };
        var missing = capture(new[] { missingRegions });
        Check((double)A("sdk.Score", N(missing)).Value == .7 && A("count", N(missing)).Error != null, "missing collection isolated");
        var one = capture(new[] { emptyRegions });
        Check((double)A("sdk.Score", N(one)).Value == .8 && (long)A("count", N(one)).Value == 0, "nonzero score with zero defects");
        Check((string)A("sdk.Regions.Score", N(one)).Value == "[]", "empty region vector");
        var two = capture(new[] { emptyRegions, positive });
        Check((string)A("sdk.Score", N(two)).Value == "[0.8,0.6]", "view order retained");
        Check((string)A("sdk.Regions.Score", N(two)).Value == "[[],[0.9]]", "nested region vector");
        var invalid = capture(new[] { Fake.Of<IRedView>("ProcessingError", ViewError.None, "Regions", L(new IRegion[0]), "Score", double.NaN) });
        Check(A("sdk.Score", N(invalid)).Error.code == "SDK_READ" && A("count", N(invalid)).Error == null, "invalid score isolated");
        Check(A("sdk.Score", N(one,invalid)).Error.code == "CONFLICT", "sdk duplicate conflict");
        Check(!RuntimeLogBinding.Supports("green", "sdk.Score") && !RuntimeLogBinding.Supports("red", "sdk.Parent"), "sdk whitelist");
        sdk.Raw = new[] { "sdk.Score", "sdk.ROI" };
        Func<double, IRedView> good = x => Fake.Of<IRedView>("ProcessingError", ViewError.None, "Score", x, "Pose", new ViDi2.Matrix(1,0,0,1,x,0), "Size", new ViDi2.Size(8,6), "HasMask", false, "Regions", L(new IRegion[0]));
        var mixed = N(capture(new[] { good(.8), Fake.Of<IRedView>("ProcessingError", ViewError.ErrorInProcessing), good(.6) }));
        var roi = A("sdk.ROI", mixed);
        Check(roi.Error.view == 2 && ((string)roi.Value).Contains("},null,{") && ((string)roi.Value).Contains("0.6"), "mixed ROI retains view indices");
        Check((string)A("sdk.Score", mixed).Value == "[0.8,null,0.6]" && A("count", mixed).Error.code == "VIEW_ERROR", "mixed score but summary invalid");
        IRedView selected; double redScore;
        sdk.Raw = new[] { "sdk.Marking.Duration", "sdk.Score" };
        var broken = Fake.Of<IRedView>("ProcessingError", ViewError.ErrorInProcessing);
        var timed = Fake.Of<IRedMarking>("Duration", 1.25d, "Views", L(broken, broken));
        var timing = RuntimeLogCapture.Read(new Dictionary<string, IMarking> { { "T", timed } }, sdk);
        timing.Crop = 1;
        Check((double)A("sdk.Marking.Duration", N(timing)).Value == 1.25 && A("sdk.Score", N(timing)).Error != null, "one duration for two failed views");
        var child = Red(positive);
        double before, after;
        Check(RedJudgement.Evaluate(child, out selected, out before) == "NG", "child red positive baseline");
        var logged = RuntimeLogCapture.Read(new Dictionary<string, IMarking> { { "T", child } }, sdk);
        Check(logged.Raw["sdk.Score"].Count == 1 && RedJudgement.Evaluate(child, out selected, out after) == "NG" && before == after, "child positive judgement preserved");
        Check(read(Red(missingRegions), null, "red").Code == "NO_REGIONS", "red log missing regions");
        Check(RedJudgement.Evaluate(Red(missingRegions), out selected, out redScore) == "ERR_RED_REGIONS" && selected == null && double.IsNaN(redScore), "red missing regions");
        Check(RedJudgement.Evaluate(Red(emptyRegions, missingRegions), out selected, out redScore) == "ERR_RED_REGIONS", "red missing after empty");
        Check(RedJudgement.Evaluate(Red(missingRegions, positive), out selected, out redScore) == "ERR_RED_REGIONS", "red missing before defect");
        Check(RedJudgement.Evaluate(Red(emptyRegions), out selected, out redScore) == "OK" && redScore == .8d, "red empty valid");
        Check(RedJudgement.Evaluate(Red(emptyRegions, positive), out selected, out redScore) == "NG" && redScore == .6d, "red prefer defect");
        var red = read(Red(RedView(Region(12d, .97), Region(48d, .81)), RedView(Region(25d, .92))), null, "red");
        Check(red.Items.Count == 3 && (double)A("representativeScore", N(red)).Value == .81, "red regions across views");
        Func<object> boom = () => { throw new Exception("sdk"); };
        var partial = read(Red(RedView(Region(boom, .5))), null, "red");
        Check(A("maxArea", N(partial)).Error.code == "AREA_READ_FAILED" && (long)A("count", N(partial)).Value == 1 && (double)A("maxScore", N(partial)).Value == .5, "one property failure");
        var chain = Plan("red");
        chain.Ancestors = new[] { "P", "Root" };
        var marks = new Dictionary<string, IMarking> { { "T", Red() }, { "P", Red() }, { "Root", Red(RedView()) } };
        Check(RuntimeLogCapture.Read(marks, chain).State == RuntimeLogState.NotApplicable, "empty root");
        marks["P"] = Fake.Of<IGreenMarking>("Views", L<IGreenView>());
        Check(RuntimeLogCapture.Read(marks, chain).Code == "PARENT_EMPTY", "empty Green middle");
        marks.Remove("Root");
        Check(RuntimeLogCapture.Read(marks, chain).Code == "NO_VIEW", "empty Green alone");
        marks["Root"] = Red(RedView());
        marks.Remove("P");
        Check(RuntimeLogCapture.Read(marks, chain).Code == "NO_VIEW", "missing ancestor");
        marks["P"] = Fake.Of<IGreenMarking>("Views", L(Fake.Of<IGreenView>("ProcessingError", ViewError.None)));
        Check(RuntimeLogCapture.Read(marks, chain).Code == "NO_VIEW", "populated Green");
        marks["P"] = Red(RedView(Region(1d, 1d)));
        Check(RuntimeLogCapture.Read(marks, chain).Code == "NO_VIEW", "populated parent stops traversal");
        Check(read(null, null, "red").Code == "NO_MARKING", "absent marking");
        Check(read(Red(), null, "red").Code == "NO_VIEW" && read(Red(), Red(RedView(Region(1d, 1d))), "red").Code == "NO_VIEW", "missing view");
        Check(read(Red(), Red(RedView()), "red").State == RuntimeLogState.NotApplicable, "empty parent");
        Check(read(Red(Fake.Of<IRedView>("ProcessingError", ViewError.ErrorInProcessing)), null, "red").Code == "VIEW_ERROR", "view error");
        Check(read(Red(RedView()), null, "green").Code == "MARKING_TYPE", "marking type");
        Func<string, double, IGreenView> gv = (name, score) => Fake.Of<IGreenView>("ProcessingError", ViewError.None, "BestTag", name == null ? null : Fake.Of<ITag>("Name", name, "Score", score));
        var green = read(Fake.Of<IGreenMarking>("Views", L(gv("OK", .2), gv("Scratch", .8))), null, "green");
        Check((string)RuntimeLogAggregator.Aggregate(F("bestTag", "GreenStandard"), N(green), new[] { 1 }).Value == "Scratch", "green best view");
        var none = read(Fake.Of<IGreenMarking>("Views", L(gv(null, 0))), null, "green");
        Check(RuntimeLogAggregator.Aggregate(F("bestTag", "GreenStandard"), N(none), new[] { 1 }).Error.code == "SCORE_NO_BESTTAG", "no best tag");
        var blue = read(Fake.Of<IBlueMarking>("Views", L(Fake.Of<IBlueView>("ProcessingError", ViewError.None, "Features", L(Fake.Of<IFeature>("Score", .7), Fake.Of<IFeature>("Score", .9))))), null, "blue");
        Check((double)RuntimeLogAggregator.Aggregate(F("maxScore", "Blue"), N(blue), new[] { 1 }).Value == .9, "blue features");
        // The sample fake has no Process member: any inference attempt would surface as READ_FAILED.
        var nodes = new Dictionary<string, RuntimeLogNode>();
        var sample = Fake.Of<ISample>("Markings", new Dictionary<string, IMarking> { { "T", Red(RedView()) } });
        RuntimeLogCapture.Capture(sample, "Other", new List<RuntimeLogToolPlan> { Plan("red") }, nodes, 1); Check(nodes.Count == 0, "other trigger");
        RuntimeLogCapture.Capture(sample, "T", new List<RuntimeLogToolPlan> { Plan("red") }, nodes, 1); Check((long)A("count", nodes["green\nT"]).Value == 0, "capture");
        RuntimeLogCapture.Capture(Fake.Of<ISample>("Markings", boom), "T", new List<RuntimeLogToolPlan> { Plan("red") }, nodes = new Dictionary<string, RuntimeLogNode>(), 1);
        Check(A("count", nodes["green\nT"]).Error.code == "READ_FAILED", "capture never throws");
    }

    private static Runtime.ITool Tool(string name, ToolType type, params Runtime.ITool[] children)
    {
        Func<object> list = () => Tools(children);
        return Fake.Of<Runtime.ITool>("Name", name, "Type", type, "Children", list);
    }
    // Runtime.ITool redeclares Children, so one fake list must satisfy both interface element types.
    private static object Tools(Runtime.ITool[] tools)
    {
        return new ToolList(tools).GetTransparentProxy();
    }
    private sealed class ToolList : RealProxy, System.Runtime.Remoting.IRemotingTypeInfo
    {
        private readonly Runtime.ITool[] _tools;
        internal ToolList(Runtime.ITool[] tools) : base(typeof(System.Collections.IEnumerable)) { _tools = tools; }
        public string TypeName { get; set; }
        public bool CanCastTo(Type type, object o) { return type.IsInterface; }
        public override IMessage Invoke(IMessage message)
        {
            var call = (IMethodCallMessage)message; object result;
            var type = ((MethodInfo)call.MethodBase).ReturnType;
            if (call.MethodName != "GetEnumerator") throw new NotImplementedException(call.MethodName);
            if (type == typeof(IEnumerator<Runtime.ITool>)) result = ((IEnumerable<Runtime.ITool>)_tools).GetEnumerator();
            else if (type == typeof(IEnumerator<ITool>)) result = _tools.Cast<ITool>().ToList().GetEnumerator();
            else result = _tools.GetEnumerator();
            return new ReturnMessage(result, null, 0, call.LogicalCallContext, call);
        }
    }

    private static void ToolResolution()
    {
        var stream = Fake.Of<Runtime.IStream>("Tools", Tools(new[] {
            Tool("Loc", ToolType.Blue, Tool("Surface", ToolType.RedStandard, Tool("Class", ToolType.GreenStandard))),
            Tool("ParentX", ToolType.Blue, Tool("LeafUnique", ToolType.RedStandard)), Tool("parentx", ToolType.Blue),
            Tool("Side", ToolType.GreenStandard), Tool("Dup", ToolType.RedStandard, Tool("Side2", ToolType.RedStandard)), Tool("Dup2", ToolType.RedStandard, Tool("side2", ToolType.RedStandard)) }));
        Dictionary<string, Runtime.ITool> decisions;
        var chain = Fake.Of<Runtime.IStream>("Tools", Tools(new[] {
            Tool("Locate", ToolType.Blue, Tool("Classify2", ToolType.GreenStandard, Tool("Analyze2", ToolType.RedStandard))),
            Tool("Other", ToolType.Blue) }));
        var all = RuntimeLogCapture.ExecutionTools(chain, "TAN", new[] { "Classify2", "Analyze2" },
            new RuntimeLogField[0], out decisions, fullChain:true);
        Check(all.Select(x => x.Name).SequenceEqual(new[] { "Analyze2", "Other" }), "VPDL executes every leaf without logging");
        bool incomplete = false;
        try { RuntimeLogCapture.ExecutionTools(chain, "TAN", new[] { "Classify2" }, new RuntimeLogField[0], out decisions, fullChain:true); }
        catch (Exception e) { incomplete = e.Message.Contains("VPDL"); }
        Check(incomplete, "VPDL rejects omitted decision");
        var ancestors = new Dictionary<string, string[]>();
        var leaves = RuntimeLogCapture.ExecutionTools(stream, "P", new[] { "Side", "Surface" },
            new[] { F("count","Blue","Loc"), F("bestTag","GreenStandard","Loc/Surface/Class") }, out decisions, ancestors);
        Check(ancestors["Surface"].Single() == "Loc", "decision ancestry");
        Check(leaves.Select(x => x.Name).SequenceEqual(new[] { "Surface", "Class", "Side" }), "chain leaves only once");
        Check(decisions.Count == 2 && decisions["Surface"].Name == "Surface" && !decisions.ContainsKey("Class"), "nested decisions isolated");
        Throws(() => RuntimeLogCapture.ExecutionTools(stream, "P", new[] { "Side", "Absent" }, new RuntimeLogField[0], out decisions), "필수 판정", "missing required");
        Check(RuntimeLogCapture.DecisionMarking(new Dictionary<string,IMarking>(), "absent") == null, "absent marking key");
        var optional = new List<Runtime.ITool>();
        var only = RuntimeLogCapture.ExecutionTools(stream, "P", new[]{"Side"}, new[]{F("count","Blue","Loc")}, out decisions, null, optional);
        Check(only.Single().Name == "Side" && optional.Single().Name == "Class", "optional chain separated");
        var optionalPlans = RuntimeLogCapture.Resolve("P", stream, new[]{"Side","Class"},new[]{F("count","Blue","Loc")});
        var captured = new Dictionary<string,RuntimeLogNode>();
        RuntimeLogCapture.CaptureOptional(()=>{throw new System.InvalidOperationException("injected");},null,"Class",optionalPlans,captured);
        Check(captured.Single().Value.Crops[1].Code == "LOG_INFERENCE_FAILED", "optional failure isolated");
        var rootOnly = RuntimeLogCapture.ExecutionTools(stream, "P", new[] { "Loc" }, new RuntimeLogField[0], out decisions);
        Check(rootOnly.Single().Name == "Loc", "required root without logging");
        var branch = Fake.Of<Runtime.IStream>("Tools", Tools(new[] {
            Tool("Root",ToolType.RedStandard,Tool("A",ToolType.GreenStandard),Tool("B",ToolType.RedStandard)) }));
        var fields = new[]{F("count","RedStandard","Root"), F("count","RedStandard","Root/B")};
        var policy = new List<string>();
        optional.Clear();
        var mandatory = RuntimeLogCapture.ExecutionTools(branch,"P",new[]{"A"},fields,out decisions,null,optional,t=>policy.Add(t.Name));
        Check(mandatory.Single().Name=="A" && optional.Single().Name=="B", "sibling isolation");
        Check(policy.OrderBy(x=>x).SequenceEqual(new[]{"A","B","Root"}), "policy visits required optional and shared ancestor once");
        var plans=RuntimeLogCapture.Resolve("P",branch,new[]{"A","B"},fields);
        var rows=new Dictionary<string,RuntimeLogNode>();
        RuntimeLogCapture.Capture(Fake.Of<ISample>("Markings",new Dictionary<string,IMarking>{{"Root",Red(RedView())}}),"A",plans,rows,1);
        RuntimeLogCapture.CaptureOptional(()=>{throw new System.InvalidOperationException("B");},null,"B",plans,rows);
        Check(rows["green\nRoot"].Crops[1].State==RuntimeLogState.Observed && rows["green\nRoot/B"].Crops[1].Code=="LOG_INFERENCE_FAILED","preserve shared parent");
        optional.Clear();
        mandatory=RuntimeLogCapture.ExecutionTools(stream,"P",new[]{"Surface"},new[]{F("bestTag","GreenStandard","Loc/Surface/Class")},out decisions,null,optional);
        Check(mandatory.Single().Name=="Surface" && optional.Single().Name=="Class","optional child cannot replace decision");
        bool cancelled=false;
        try { RuntimeLogCapture.CaptureOptional(()=>{throw new OperationCanceledException();},null,"B",plans,rows); }
        catch(OperationCanceledException){cancelled=true;}
        Check(cancelled,"propagate cancellation");
        Func<string, string, string, string[], RuntimeLogToolPlan> resolve = (path, type, metric, executed) => RuntimeLogCapture.Resolve("P", stream, executed, new[] { F(metric, type, path) }).Single();
        Check(resolve("Side", "GreenStandard", "count", new[] { "side" }).Trigger == "side", "executed tool");
        var child = resolve("Loc/Surface", "RedStandard", "maxArea", new[] { "Loc" });
        Check(resolve("Loc/Surface", "RedStandard", "count", new[] { "Loc", "Class" }).Trigger == "Class", "descendant before ancestor");
        Check(child.Trigger == "Loc" && child.Ancestors.Single() == "Loc" && child.Name == "Surface" && child.NeedArea && !child.NeedScore, "descendant");
        Check(resolve("Loc", "Blue", "count", new[] { "Side", "Surface" }).Trigger == "Surface", "ancestor");
        Throws(() => resolve("Surface", "RedStandard", "count", new[] { "Loc" }), "없는 Tool 경로", "path is not a bare name");
        Throws(() => resolve("Side", "GreenStandard", "count", new[] { "Loc" }), "실행하지 않는 Tool", "not executed");
        Throws(() => resolve("Loc/Surface", "GreenStandard", "count", new[] { "Loc" }), "유형이", "type mismatch");
        Throws(() => resolve("ParentX/LeafUnique", "RedStandard", "count", new[] { "LeafUnique" }), "같은 이름", "ambiguous parent");
        Throws(() => resolve("Dup", "RedStandard", "count", new[] { "Side2" }), "같은 이름", "ambiguous trigger");
        Throws(() => resolve("Dup/Side2", "RedStandard", "count", new[] { "Dup" }), "같은 이름", "duplicate name");
    }

    private static List<string[]> Csv(string path)
    {
        var rows = new List<string[]>();
        using (var reader = new StreamReader(path)) { List<string> r; while ((r = ResultCsv.ReadRecord(reader)) != null) rows.Add(r.ToArray()); }
        return rows;
    }
    private static RuntimeLogRow Row(string slot, int ordinal, string path, RuntimeLogNode node)
    {
        return new RuntimeLogRow { SlotKey = slot, Position = slot, SourcePath = path, Ordinal = ordinal, CellId = "C001", Time = new DateTime(2026, 12, 22), BaseValues = new List<string> { path, "x" },
            Nodes = node == null ? null : new Dictionary<string, RuntimeLogNode> { { "green\nR", node } } };
    }

    private static void Output(string root)
    {
        string selection = "[" + Entry("CA_TOP", "green", "C:/a.vrws", "기본값", "R~RedStandard~count", "R~RedStandard~maxArea") + "," + Entry("AN_TOP", "green", "C:/b.vrws", "기본값", "R~RedStandard~count") + "]";
        var slots = new[] { S("green", "CA_TOP", "C:/a.vrws"), S("green", "AN_TOP", "C:/b.vrws") };
        var header = new List<string> { "FileName", "Judgement" };
        string pair = "[" + Entry("CA_TOP","green","C:/a.vrws","기본값","R~RedStandard~count") + "," + Entry("CA_TOP","blue","C:/b.vrws","기본값","R~Blue~count") + "]";
        var mixed = RuntimeLogBinding.Create(pair, new[] { slots[0], S("blue","CA_TOP","C:/b.vrws") }, false);
        using (var both = new RuntimeLogSink(mixed, Path.Combine(root,"mixed"), "test", null, 100, false, header, null))
        {
            var row = Row("CA_TOP", 1, "mixed.jpg", N(C(1,O(1,1,1,.4))));
            row.Nodes["blue\nR"] = N(C(1));
            both.Write(row); both.Complete();
            var obj = (Dictionary<string,object>)Json.DeserializeObject(File.ReadAllText(both.JsonlPath));
            var fields = (Dictionary<string,object>)obj["values"];
            Check(Convert.ToInt32(fields["R|count|green"]) == 1 && fields["R|count|blue"].ToString() == "0", "mixed JSON");
            Check(Csv(both.CsvPath)[1].Skip(5).SequenceEqual(new[]{"1","0"}), "mixed CSV");
        }
        string single = Path.Combine(root, "single"), final = Path.Combine(single, RuntimeLogSink.FileName);
        Directory.CreateDirectory(single); File.WriteAllText(final, "previous");
        var messages = new List<string>();
        var blockedPath = Path.Combine(single, "not-a-directory");
        Directory.CreateDirectory(single);
        File.WriteAllText(blockedPath, "locked");
        Throws(() => { using (new RuntimeLogSink(RuntimeLogBinding.Create(selection, slots, false), blockedPath, "stamp", null, 100, false, header, null)) { } },
            "확장 기록을 시작", "refuse unavailable output before processing");
        using (var sink = new RuntimeLogSink(RuntimeLogBinding.Create(selection, slots, false), single, "stamp", null, 100, false, header, messages.Add))
        {
            Check(!File.Exists(final) && Directory.GetFiles(single, "RuntimeLog_*.jsonl").Any(x => File.ReadAllText(x) == "previous"), "previous log archived");
            sink.Write(Row("CA_TOP", 1, "a,\"ordinal\":9,\"q\n.jpg", N(C(1, O(1, 1, 12, .97), O(1, 2, 48.5, .81)))));
            sink.Write(Row("CA_TOP", 2, "same.jpg", N(C(1)))); sink.Write(Row("CA_TOP", 3, "same.jpg", null)); sink.Write(Row("CA_TOP", 4, "same.jpg", null));
            var stopped = Row("AN_TOP", 5, "b.jpg", null); stopped.Incomplete = true; stopped.RowErrorCode = "INCOMPLETE"; sink.Write(stopped);
            Check(!File.Exists(final), "not published before completion");
            sink.Complete(); Check(sink.Error == null && sink.JsonlPath == final, "completed " + sink.Error);
            using (var hash = System.Security.Cryptography.SHA256.Create())
                Check(hash.ComputeHash(File.ReadAllBytes(final)).SequenceEqual(sink.Digest), "output fingerprint");
            var rows = File.ReadAllLines(final).Select(x => (Dictionary<string, object>)Json.DeserializeObject(x)).ToList();
            Check(rows.Count == 5 && rows[0].Keys.SequenceEqual(new[] { "position", "sourcePath", "ordinal", "cellId", "time", "status", "values", "errors" }), "contract keys");
            var values = (Dictionary<string, object>)rows[0]["values"];
            Check(Convert.ToInt64(values["R|count"]) == 2 && Convert.ToDouble(values["R|maxArea"]) == 48.5, "values");
            Check(string.Join(",", rows.Select(x => x["status"])) == "OK,NO_REGION,ERROR,ERROR,INCOMPLETE", "statuses");
            var csv = Csv(sink.CsvPath);
            Check(csv.Count == 6 && csv[0].Skip(2).SequenceEqual(new[] { "Ordinal", "RuntimeLogStatus", "RuntimeLogErrors", "R|count [green:CA_TOP]", "R|maxArea", "R|count [green:AN_TOP]" }), "csv header");
            Check(csv[1][5] == "2" && csv[1][6] == "48.5" && csv[1][7] == "" && csv[2][5] == "0" && csv[2][6] == "" && csv[3][5] == "", "csv blanks vs zero");
            Check(messages.Count == 2, "one warning per field and code: " + messages.Count);
        }
        string failed = Path.Combine(root, "failed");
        using (var sink = new RuntimeLogSink(RuntimeLogBinding.Create(selection, slots, false), failed, "stamp", null, 100, false, header, null))
        { sink.Write(Row("CA_TOP", 2, "a", null)); sink.Write(Row("CA_TOP", 2, "a", null)); sink.Complete(); Check(sink.Error != null && sink.JsonlPath == null, "duplicate ordinal blocks completion"); }
        Check(!File.Exists(Path.Combine(failed, RuntimeLogSink.FileName)), "failed log not published");
        string parallel = Path.Combine(root, "parallel");
        foreach (var slot in slots)
            using (var sink = new RuntimeLogSink(RuntimeLogBinding.Create(selection, new[] { slot }, true), parallel, "stamp", slot.Key, 100, false, new List<string> { "FileName", slot.Key + "_score" }, null))
            { sink.Write(Row(slot.Key, 1, "x,\"ordinal\":7,.jpg", N(C(1)))); sink.Write(Row(slot.Key, 2, "y.jpg", N(C(1)))); sink.Complete(); Check(sink.Error == null, "worker " + sink.Error); }
        string mergedCsv; string merged = RuntimeLogSink.MergeParts(parallel, new[] { "CA_TOP", "AN_TOP" }, 100, false, out mergedCsv);
        var lines = File.ReadAllLines(merged).Select(x => (Dictionary<string, object>)Json.DeserializeObject(x)).ToList();
        Check(lines.Select(x => (int)x["ordinal"]).SequenceEqual(new[] { 1, 2, 3, 4 }) && (string)lines[2]["position"] == "AN_TOP" && (string)lines[2]["sourcePath"] == "x,\"ordinal\":7,.jpg", "global ordinals");
        var mergedRows = Csv(mergedCsv);
        Check(string.Join(",", mergedRows[0]) == "FileName,CA_TOP_score,AN_TOP_score,Ordinal,RuntimeLogStatus,RuntimeLogErrors,R|count [green:CA_TOP],R|maxArea,R|count [green:AN_TOP]", "merged header " + string.Join(",", mergedRows[0]));
        Check(mergedRows.Count == 5 && mergedRows[3][3] == "3" && mergedRows[3][8] == "0" && mergedRows[3][6] == "", "merged rows");
        Check(Directory.GetFiles(parallel).Length == 2, "parts removed");
        Throws(() => RuntimeLogSink.MergeParts(parallel, new[] { "CA_TOP" }, 100, false, out mergedCsv), "부분 파일이 없습니다", "missing part");
    }

    private static int Main(string[] args)
    {
        try { Aggregation(); Configuration(); Extraction(); ToolResolution(); Output(args[0]); Console.WriteLine("RUNTIME LOG PASS " + _checks + " checks"); return 0; }
        catch (Exception ex) { Console.Error.WriteLine(ex); return 1; }
    }
}
