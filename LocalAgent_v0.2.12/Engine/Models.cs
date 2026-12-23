using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.CompilerServices;
using VisionQC.LocalAgent.Domain;
using Runtime = ViDi2.Runtime;
using LocalRuntime = ViDi2.Runtime.Local;

namespace VpdlGreenHeatmapOverlay
{
    internal static class InspectionFiles
    {
        internal static IEnumerable<string> Enumerate(string root, IEnumerable<string> excluded)
        {
            var names=new HashSet<string>(excluded??new[]{"Delet"},StringComparer.OrdinalIgnoreCase);
            var pending=new Stack<string>();pending.Push(root);
            while(pending.Count>0)
            {
                string directory=pending.Pop();
                if(directory.Split(new[]{System.IO.Path.DirectorySeparatorChar,System.IO.Path.AltDirectorySeparatorChar},StringSplitOptions.RemoveEmptyEntries).Any(names.Contains))continue;
                foreach(string file in System.IO.Directory.EnumerateFiles(directory,"*.*",System.IO.SearchOption.TopDirectoryOnly))yield return file;
                foreach(string child in System.IO.Directory.EnumerateDirectories(directory))
                    if(!names.Contains(System.IO.Path.GetFileName(child)) && (System.IO.File.GetAttributes(child)&System.IO.FileAttributes.ReparsePoint)==0)pending.Push(child);
            }
        }
    }

    internal static class RuntimeWorkspaceRegistry
    {
        private sealed class WorkspaceMap
        {
            internal readonly object Sync = new object();
            internal readonly Dictionary<string, Runtime.IWorkspace> Items =
                new Dictionary<string, Runtime.IWorkspace>(StringComparer.OrdinalIgnoreCase);
        }

        private static readonly ConditionalWeakTable<LocalRuntime.Control, WorkspaceMap> Maps =
            new ConditionalWeakTable<LocalRuntime.Control, WorkspaceMap>();

        internal static void Register(LocalRuntime.Control control, string name, Runtime.IWorkspace workspace)
        {
            if (control == null) throw new ArgumentNullException(nameof(control));
            if (string.IsNullOrWhiteSpace(name)) throw new ArgumentException("Workspace 이름이 비어 있습니다.", nameof(name));
            if (workspace == null) throw new ArgumentNullException(nameof(workspace));
            WorkspaceMap map = Maps.GetValue(control, key => new WorkspaceMap());
            lock (map.Sync) map.Items[name] = workspace;
        }

        internal static bool TryGet(LocalRuntime.Control control, string name, out Runtime.IWorkspace workspace)
        {
            workspace = null;
            if (control == null || string.IsNullOrWhiteSpace(name)) return false;
            WorkspaceMap map;
            if (!Maps.TryGetValue(control, out map)) return false;
            lock (map.Sync) return map.Items.TryGetValue(name, out workspace) && workspace != null;
        }

        internal static void Remove(LocalRuntime.Control control)
        {
            if (control != null) Maps.Remove(control);
        }
    }

    internal class AppConfig
    {
        public List<string> ExclusionFolderNames { get; set; } = new List<string> { "Delet" };
        public string WorkspaceType { get; set; }
        public bool OriginalExecution { get; set; }
        public bool DisableTensorRt { get; set; }
        public bool DetailedDiagnostics { get; set; }
        public bool DisableOptimizedGpuMemory { get; set; }
        public List<WorkspaceSlotConfig> WorkspaceSlots { get; set; } = new List<WorkspaceSlotConfig>();
        public string OutputRoot { get; set; }
        public string ResultFileSuffix { get; set; }
        // Selected runtime logging (request runtimeLogJson). Empty keeps the legacy path unchanged.
        public bool VpdlChain { get; set; }
        public string RuntimeLogJson { get; set; }
        public int CsvMaxRows { get; set; } = 1000000;
        public bool CsvSplitByDate { get; set; }
        public string CellIdCsvPath { get; set; }
        public bool KeywordMode { get; set; } = false;
        public string KeywordInputRoot { get; set; }
        public NamingProfile NamingProfile { get; set; }

        public long JpegQuality { get; set; } = 80L;
        public float HeatmapAlpha { get; set; } = 0.55f;
        public bool HeatmapImageSave { get; set; } = true;
        public bool KeepSubfolders { get; set; } = false;
        public bool UseGpu { get; set; } = true;
        public List<int> GpuDevices { get; set; } = new List<int> { 0 };
        public byte HeatmapAlphaCut { get; set; } = 25;
        public bool ForceJetWhenGrayscale { get; set; } = true;
        public int PrintEvery { get; set; } = 100;

        public List<ToolRoiConfig> Tools { get; set; } = new List<ToolRoiConfig>();
        public List<JudgementConfig> Judgements { get; set; } = new List<JudgementConfig>();
    }

    internal class WorkspaceSlotConfig
    {
        public string Key { get; set; }
        public string DisplayName { get; set; }
        public bool Enabled { get; set; }
        public string WorkspacePath { get; set; }
        public string HistoryWorkspaceName { get; set; }
        public string HistoryWorkspaceKey { get; set; }
        public string InputRoot { get; set; }
        public List<string> InputRoots { get; set; } = new List<string>();
        public string StreamName { get; set; }
        public string Keyword { get; set; }
        public string Electrode { get; set; }
        public string Side { get; set; }
    }

    internal class JudgementConfig
    {
        public int Priority { get; set; }
        public string Name { get; set; }

        public static List<JudgementConfig> CreateDefault()
        {
            return new List<JudgementConfig>
            {
                new JudgementConfig { Priority = 1, Name = "Crack" },
                new JudgementConfig { Priority = 2, Name = "Damage" },
                new JudgementConfig { Priority = 3, Name = "Scrap" },
                new JudgementConfig { Priority = 99, Name = "ERROR" },
            };
        }
    }

    internal class ToolRoiConfig
    {
        public string ToolName { get; set; }
        public Rectangle Roi { get; set; }
        public double? NgScoreThreshold { get; set; }
        public string JudgementName { get; set; }
        public bool UseCaTop { get; set; }
        public bool UseCaBot { get; set; }
        public bool UseAnTop { get; set; }
        public bool UseAnBot { get; set; }
        public List<string> PositionKeys { get; set; }

        public bool AppliesTo(string slotKey)
        {
            if (PositionKeys != null)
                return PositionKeys.Any(key => string.Equals(key, slotKey, StringComparison.OrdinalIgnoreCase));
            if (string.Equals(slotKey, "CA_TOP", StringComparison.OrdinalIgnoreCase)) return UseCaTop;
            if (string.Equals(slotKey, "CA_BOT", StringComparison.OrdinalIgnoreCase)) return UseCaBot;
            if (string.Equals(slotKey, "AN_TOP", StringComparison.OrdinalIgnoreCase)) return UseAnTop;
            if (string.Equals(slotKey, "AN_BOT", StringComparison.OrdinalIgnoreCase)) return UseAnBot;
            return false;
        }

        public static List<ToolRoiConfig> CreateDefault()
        {
            return new List<ToolRoiConfig>
            {
                NewDefault("Crack",       450, 670, 1558, 250, 0.5, "Crack"),
                NewDefault("Crack2",      450, 670, 1558, 250, 0.5, "Crack"),
                NewDefault("FoilDamage",  400, 670, 1658, 350, 0.5, "Damage"),
                NewDefault("FoilDamage2", 400, 670, 1658, 350, 0.5, "Damage"),
                NewDefault("FoilDamage3", 400, 670, 1658, 350, 0.5, "Damage"),
                NewDefault("ETC",         400, 570, 1658, 589, 0.5, "Scrap"),
                NewDefault("Separator",   400, 570, 1658, 220, 0.5, "Scrap"),
                NewDefault("Welding",     500, 850, 1450, 170, 0.5, "Scrap"),
                NewDefault("Welding2",    500, 850, 1450, 170, 0.5, "Scrap"),
                NewDefault("Trimming",    450, 950, 1558, 100, 0.6, "Scrap"),
                NewDefault("Trimming2",   450, 950, 1558, 100, 0.5, "Scrap"),
                NewDefault("Trimming3",   400, 940, 1658, 200, 0.5, "Scrap"),
                NewDefault("Trimming4",   400, 940, 1658, 200, 0.5, "Scrap"),
                NewDefault("SideEdge",    1760, 880, 150, 150, 0.5, "Scrap"),
                NewDefault("SideEdge2",   1760, 880, 150, 150, 0.5, "Scrap"),
            };
        }

        private static ToolRoiConfig NewDefault(string name, int x, int y, int w, int h, double threshold, string judgement)
        {
            return new ToolRoiConfig
            {
                ToolName = name,
                Roi = new Rectangle(x, y, w, h),
                NgScoreThreshold = threshold,
                JudgementName = judgement,
                UseCaTop = true,
                UseCaBot = true,
                UseAnTop = true,
                UseAnBot = true
            };
        }
    }

    internal class LiveToolResult
    {
        public string Tool { get; set; }
        public string Result { get; set; }
        public double? Score { get; set; }
        public string OverlayPath { get; set; }
    }

    internal class LiveAnalysisRecord
    {
        public string WorkspaceType { get; set; }
        public string WorkspaceName { get; set; }
        public string WorkspaceKey { get; set; }
        public string CaptureTimestamp { get; set; }
        public string FileName { get; set; }
        // FullPath는 사용자가 선택한 원본 이미지 경로이다. 통합 시뮬레이션의 Green 입력은
        // ProcessingPath(Blue Crop 결과)로 분리해 Viewer가 원본을 우선 표시할 수 있게 한다.
        public string FullPath { get; set; }
        public string ProcessingPath { get; set; }
        public string CellId { get; set; }
        public string Position { get; set; }
        public string TotalResult { get; set; }
        public string Judgement { get; set; }
        public Dictionary<string, LiveToolResult> Tools { get; set; } = new Dictionary<string, LiveToolResult>(StringComparer.OrdinalIgnoreCase);
    }

    internal class ProcessProgress
    {
        public string Message { get; set; }
        public int? Processed { get; set; }
        public int? Total { get; set; }
        public int? OkCount { get; set; }
        public int? NgCount { get; set; }
        public string CurrentFile { get; set; }
        public LiveAnalysisRecord LiveRecord { get; set; }
    }

    internal class ProcessSummary
    {
        public int TotalImages { get; set; }
        public int TotalOkCount { get; set; }
        public int TotalNgCount { get; set; }
        public int FilterCellIdCount { get; set; }
        public int SkippedByCellIdCount { get; set; }
        public Dictionary<string, int> NgCountByTool { get; set; } = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        public Dictionary<string, int> CountByJudgement { get; set; } = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        public string CsvPath { get; set; }
        public string CellPositionSummaryCsvPath { get; set; }
        public Dictionary<string, string> SlotCsvPaths { get; set; } = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public string OutputRoot { get; set; }
        public byte[] RuntimeLogDigest { get; set; }
        public string RuntimeLogPath { get; set; }
        public string RuntimeLogCsvPath { get; set; }
        public string RuntimeLogError { get; set; }
        public TimeSpan Elapsed { get; set; }
    }
}
