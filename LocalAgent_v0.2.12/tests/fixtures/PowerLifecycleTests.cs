using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using VisionQC.LocalAgent.Services;

// InspectionPower lifecycle against the real Win32 API and against a recording fake that refuses or lacks the API.
// Compiled with Services/AgentDiagnostics.cs and Services/InspectionPower.cs (see tests/power-lifecycle.ps1).
internal static class PowerLifecycleTests
{
    private static int _passed;
    private static string _log;

    private static void Check(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
        _passed++; Console.WriteLine("PASS " + message);
    }

    private static List<string> Lines(string marker)
    {
        using (var stream = new FileStream(_log, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var reader = new StreamReader(stream, Encoding.UTF8))
            return reader.ReadToEnd().Split('\n').Where(line => line.Contains(marker)).Select(line => line.TrimEnd('\r')).ToList();
    }

    private static int Main(string[] args)
    {
        try
        {
            string root = Path.GetFullPath(args[0]);
            Directory.CreateDirectory(root);
            AgentDiagnostics.Initialize(root, "power-tests", "fixture");
            _log = Path.Combine(root, "logs", "agent-power-tests-" + Process.GetCurrentProcess().Id + ".log");
            Real();
            Fake();
            Console.WriteLine("PASS " + _passed + " power lifecycle assertions; log=" + _log);
            return 0;
        }
        catch (Exception ex) { Console.WriteLine("FAIL " + ex.Message); return 1; }
    }

    // Real OS calls: the request is set, cleared and closed once (from another thread), and process QoS is applied and
    // restored, including the earlier state when the OS can report it, and noted as skipped for an exited process.
    private static void Real()
    {
        var api = InspectionPower.Api;
        Check(api is Win32PowerApi, "production uses the Win32 API");
        Check(Win32PowerApi.ReasonContextSize == Win32PowerApi.NativeReasonContextSize && Win32PowerApi.NativeReasonContextSize == (IntPtr.Size == 8 ? 32 : 24),
            "managed REASON_CONTEXT matches the native union size (" + (IntPtr.Size * 8) + "-bit: " + Win32PowerApi.ReasonContextSize + " bytes)");
        IDisposable awake = InspectionPower.KeepSystemAwake("real-batch");
        var held = Lines("POWER_REQUEST | real-batch |");
        Check(held.Count == 1 && held[0].EndsWith("SystemRequired=held"), "real PowerCreateRequest + PowerSetRequest(SystemRequired) held: " + string.Join(" || ", held));
        var release = new Thread(() => { awake.Dispose(); awake.Dispose(); });
        release.Start(); release.Join();
        var request = Lines("POWER_REQUEST | real-batch |");
        Check(request.Count == 2 && request[1].EndsWith("Released | Clear=OK | Close=OK"), "real request cleared and closed once from another thread: " + string.Join(" || ", request));

        using (var self = Process.GetCurrentProcess())
        {
            uint control, state; int error;
            bool readable = api.GetProcessThrottling(self.Handle, out control, out state, out error);
            Console.WriteLine("INFO GetProcessInformation(ProcessPowerThrottling) readable=" + readable + (readable ? "" : " " + InspectionPower.Error(error)));
            // Start from a known EcoQoS state when it can be set, to prove the earlier state (not a default) is restored.
            bool eco = api.SetProcessThrottling(self.Handle, InspectionPower.ExecutionSpeed, InspectionPower.ExecutionSpeed, out error);
            Check(eco || Environment.OSVersion.Version < new Version(10, 0, 16299), "real SetProcessInformation accepted on Windows 10 1709+");
            using (InspectionPower.PreferExecutionSpeed(self, "real-qos"))
            {
                if (readable)
                {
                    api.GetProcessThrottling(self.Handle, out control, out state, out error);
                    Check(InspectionPower.Describe(control, state) == "HighQoS(not throttled)", "inside the scope the process is HighQoS");
                }
            }
            var qos = Lines("POWER_QOS | real-qos |");
            Check(qos.Count == 2 && qos[0].Contains("Apply=HighQoS | Result=OK") && qos[1].Contains("Result=OK"), "real QoS applied and restored: " + string.Join(" || ", qos));
            if (readable)
            {
                Check(qos[0].Contains("Prior=EcoQoS(throttled)") && qos[1].Contains("Restore=EcoQoS(throttled)"), "earlier EcoQoS state is the restore target");
                api.GetProcessThrottling(self.Handle, out control, out state, out error);
                Check(InspectionPower.Describe(control, state) == "EcoQoS(throttled)", "earlier state is back after the scope");
            }
            else Check(qos[1].Contains("Restore=system-managed"), "unreadable earlier state restores system management");
            api.SetProcessThrottling(self.Handle, 0, 0, out error);
        }

        using (var child = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), "/c ping -n 2 127.0.0.1 >nul") { UseShellExecute = false, CreateNoWindow = true }))
        {
            var scope = InspectionPower.PreferExecutionSpeed(child, "real-child");
            child.WaitForExit();
            scope.Dispose(); scope.Dispose();
            var qos = Lines("POWER_QOS | real-child |");
            Check(qos.Count == 2 && qos[0].Contains("Result=OK") && qos[1].EndsWith("Restore=skipped (process exited)"), "child handle QoS applied; exited child is noted, not restored: " + string.Join(" || ", qos));
        }
    }

    private sealed class FakeApi : IPowerApi
    {
        internal readonly List<string> Calls = new List<string>();
        internal Exception Throw;
        internal bool Readable, SetOk = true, CreateOk = true, RequestOk = true, ClearOk = true;
        internal uint PriorControl, PriorState;
        public bool GetProcessThrottling(IntPtr process, out uint controlMask, out uint stateMask, out int error)
        {
            Calls.Add("get"); if (Throw != null) throw Throw;
            controlMask = Readable ? PriorControl : 0; stateMask = Readable ? PriorState : 0; error = Readable ? 0 : 87; return Readable;
        }
        public bool SetProcessThrottling(IntPtr process, uint controlMask, uint stateMask, out int error)
        {
            Calls.Add("set " + controlMask + "/" + stateMask); if (Throw != null) throw Throw;
            error = SetOk ? 0 : 87; return SetOk;
        }
        public IntPtr CreateSystemRequest(string reason, out int error)
        {
            Calls.Add("create"); if (Throw != null) throw Throw;
            error = CreateOk ? 0 : 5; return CreateOk ? new IntPtr(1234) : new IntPtr(-1);
        }
        public bool SetSystemRequest(IntPtr request, out int error) { Calls.Add("request"); error = RequestOk ? 0 : 87; return RequestOk; }
        public bool ClearSystemRequest(IntPtr request, out int error) { Calls.Add("clear"); error = ClearOk ? 0 : 6; return ClearOk; }
        public bool CloseRequest(IntPtr request, out int error) { Calls.Add("close"); error = 0; return true; }
    }

    private static FakeApi Use(FakeApi fake) { InspectionPower.Api = fake; return fake; }

    private static void Fake()
    {
        var original = InspectionPower.Api;
        try
        {
            using (var self = Process.GetCurrentProcess())
            {
                // API missing on this OS: nothing throws into the inspection; each failure is logged once.
                var missing = Use(new FakeApi { Throw = new EntryPointNotFoundException("SetProcessInformation") });
                var awake = InspectionPower.KeepSystemAwake("missing");
                var speed = InspectionPower.PreferExecutionSpeed(self, "missing");
                speed.Dispose(); awake.Dispose(); speed.Dispose(); awake.Dispose();
                Check(Lines("POWER_REQUEST | missing |").Single().Contains("Unavailable EntryPointNotFoundException") &&
                    Lines("POWER_QOS | missing |").Single().Contains("Result=Unavailable EntryPointNotFoundException"), "unavailable API logged once and never thrown");
                Check(missing.Calls.SequenceEqual(new[] { "create", "get" }), "nothing is restored or closed after an unavailable API: " + string.Join(",", missing.Calls));

                // Refusals carry the Win32 error; a request that could not be set is closed at once and not released again.
                var refused = Use(new FakeApi { RequestOk = false, SetOk = false });
                awake = InspectionPower.KeepSystemAwake("refused");
                speed = InspectionPower.PreferExecutionSpeed(self, "refused");
                awake.Dispose(); speed.Dispose();
                Check(Lines("POWER_REQUEST | refused |").Single().Contains("Set=Win32=87") && Lines("POWER_QOS | refused |").Single().Contains("Result=Win32=87"), "Win32 errors are logged with their code");
                Check(refused.Calls.SequenceEqual(new[] { "create", "request", "close", "get", "set 1/0" }), "refused request handle closed once, refused QoS not restored: " + string.Join(",", refused.Calls));
                var invalid = Use(new FakeApi { CreateOk = false });
                InspectionPower.KeepSystemAwake("invalid").Dispose();
                Check(Lines("POWER_REQUEST | invalid |").Single().Contains("Create=Win32=5") && invalid.Calls.SequenceEqual(new[] { "create" }), "INVALID_HANDLE_VALUE is never set, cleared or closed");

                // Only the execution-speed bit changes; another mechanism the process controls (0x4) is kept and restored.
                var prior = Use(new FakeApi { Readable = true, PriorControl = 0x4 | InspectionPower.ExecutionSpeed, PriorState = 0x4 | InspectionPower.ExecutionSpeed });
                InspectionPower.PreferExecutionSpeed(self, "prior").Dispose();
                Check(prior.Calls.SequenceEqual(new[] { "get", "set 5/4", "set 5/5" }), "apply clears only EXECUTION_SPEED; restore writes the earlier masks: " + string.Join(",", prior.Calls));
                var unread = Use(new FakeApi { Readable = false });
                InspectionPower.PreferExecutionSpeed(self, "unread").Dispose();
                Check(unread.Calls.SequenceEqual(new[] { "get", "set 1/0", "set 0/0" }) && Lines("POWER_QOS | unread |")[0].Contains("Prior=unread (Win32=87"), "unreadable earlier state returns to system management");

                // Batch lifecycle: one set, one clear, one close; a failed clear still closes the handle.
                var batch = Use(new FakeApi { ClearOk = false });
                awake = InspectionPower.KeepSystemAwake("batch");
                awake.Dispose(); awake.Dispose();
                Check(batch.Calls.SequenceEqual(new[] { "create", "request", "clear", "close" }) && Lines("POWER_REQUEST | batch |")[1].Contains("Clear=Win32=6") && Lines("POWER_REQUEST | batch |")[1].EndsWith("Close=OK"),
                    "release is idempotent and closes the handle even when clearing fails: " + string.Join(",", batch.Calls));
            }
        }
        finally { InspectionPower.Api = original; }
    }
}
