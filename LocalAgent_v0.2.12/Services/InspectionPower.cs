using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace VisionQC.LocalAgent.Services
{
    // Best-effort Windows power hints for an active inspection batch. Shared by the Agent (VPDL), the Core worker
    // (Neurocle host) and their test fixtures; the Neurocle runner itself needs no copy because its host applies the
    // process hint through the child's handle.
    //
    // * PreferExecutionSpeed: process power throttling (EcoQoS) opt-out for the process that actually runs inference.
    //   Only the EXECUTION_SPEED bit is controlled; affinity, priority class and SDK-owned thread state are never touched.
    //   Dispose restores the state observed before, or "system managed" when the earlier state could not be read.
    // * KeepSystemAwake: a handle-based PowerRequestSystemRequired held only while a batch runs, cleared and closed on
    //   Dispose from any thread. No display request.
    //
    // Each scope writes one line on enter and one on exit with the observed result or Win32 error, never per image.
    // Nothing here throws into an inspection: an unavailable API is logged and the run continues unchanged.
    internal static class InspectionPower
    {
        internal const uint ExecutionSpeed = 0x1;          // PROCESS_POWER_THROTTLING_EXECUTION_SPEED
        // Replaced by tests to observe calls or to simulate an OS that lacks or refuses these APIs.
        internal static IPowerApi Api = new Win32PowerApi();

        internal static IDisposable PreferExecutionSpeed(Process process, string owner)
        {
            return new ExecutionSpeedScope(process, owner);
        }

        internal static IDisposable KeepSystemAwake(string owner)
        {
            return new SystemRequiredScope(owner);
        }

        internal static string Describe(uint controlMask, uint stateMask)
        {
            if ((controlMask & ExecutionSpeed) == 0) return "system-managed";
            return (stateMask & ExecutionSpeed) != 0 ? "EcoQoS(throttled)" : "HighQoS(not throttled)";
        }

        internal static string Error(int code)
        {
            return "Win32=" + code + " (" + new Win32Exception(code).Message + ")";
        }

        // Fatal runtime states are never swallowed; everything else (missing entry point, marshaling) is a diagnostic.
        internal static bool Observable(Exception ex)
        {
            return !(ex is OutOfMemoryException || ex is StackOverflowException || ex is AccessViolationException || ex is SEHException);
        }

        private sealed class ExecutionSpeedScope : IDisposable
        {
            private readonly Process _process;
            private readonly string _label;
            private bool _applied, _priorKnown, _disposed;
            private uint _priorControl, _priorState;

            internal ExecutionSpeedScope(Process process, string owner)
            {
                _process = process;
                int pid = -1;
                try { pid = process.Id; } catch (Exception ex) when (Observable(ex)) { }
                _label = owner + " | PID=" + pid;
                try
                {
                    IntPtr handle = process.Handle;
                    int error;
                    _priorKnown = Api.GetProcessThrottling(handle, out _priorControl, out _priorState, out error);
                    string prior = _priorKnown ? Describe(_priorControl, _priorState) : "unread (" + Error(error) + ")";
                    // Other mechanisms the process already controls keep their bits; only execution speed is turned off.
                    uint control = (_priorKnown ? _priorControl : 0) | ExecutionSpeed;
                    uint state = (_priorKnown ? _priorState : 0) & ~ExecutionSpeed;
                    _applied = Api.SetProcessThrottling(handle, control, state, out error);
                    AgentDiagnostics.Write("POWER_QOS", _label + " | Apply=HighQoS | Result=" + (_applied ? "OK" : Error(error)) + " | Prior=" + prior);
                }
                catch (Exception ex) when (Observable(ex))
                {
                    AgentDiagnostics.Write("POWER_QOS", _label + " | Apply=HighQoS | Result=Unavailable " + ex.GetType().Name + ": " + ex.Message);
                }
            }

            public void Dispose()
            {
                if (_disposed) return;
                _disposed = true;
                if (!_applied) return;
                try
                {
                    if (_process.HasExited) { AgentDiagnostics.Write("POWER_QOS", _label + " | Restore=skipped (process exited)"); return; }
                    uint control = _priorKnown ? _priorControl : 0, state = _priorKnown ? _priorState : 0;
                    int error;
                    bool restored = Api.SetProcessThrottling(_process.Handle, control, state, out error);
                    AgentDiagnostics.Write("POWER_QOS", _label + " | Restore=" + Describe(control, state) + " | Result=" + (restored ? "OK" : Error(error)));
                }
                catch (Exception ex) when (Observable(ex))
                {
                    AgentDiagnostics.Write("POWER_QOS", _label + " | Restore=Unavailable " + ex.GetType().Name + ": " + ex.Message);
                }
            }
        }

        private sealed class SystemRequiredScope : IDisposable
        {
            private readonly string _owner;
            private readonly object _sync = new object();
            private IntPtr _request;
            private bool _set;

            internal SystemRequiredScope(string owner)
            {
                _owner = owner;
                try
                {
                    int error;
                    IntPtr request = Api.CreateSystemRequest("VisionQC inspection batch: " + owner, out error);
                    if (!Valid(request)) { AgentDiagnostics.Write("POWER_REQUEST", owner + " | Create=" + Error(error) + " | SystemRequired=not held"); return; }
                    _request = request;
                    _set = Api.SetSystemRequest(request, out error);
                    if (_set) { AgentDiagnostics.Write("POWER_REQUEST", owner + " | SystemRequired=held"); return; }
                    AgentDiagnostics.Write("POWER_REQUEST", owner + " | Set=" + Error(error) + " | SystemRequired=not held");
                    Close();
                }
                catch (Exception ex) when (Observable(ex))
                {
                    AgentDiagnostics.Write("POWER_REQUEST", owner + " | Unavailable " + ex.GetType().Name + ": " + ex.Message + " | SystemRequired=not held");
                    Close();
                }
            }

            // Clear and close exactly once, from whichever thread ends the batch.
            public void Dispose()
            {
                lock (_sync)
                {
                    if (!Valid(_request)) return;
                    string clear = "not set";
                    try
                    {
                        int error;
                        if (_set) clear = Api.ClearSystemRequest(_request, out error) ? "OK" : Error(error);
                    }
                    catch (Exception ex) when (Observable(ex)) { clear = "Unavailable " + ex.GetType().Name; }
                    _set = false;
                    string close = Close();
                    AgentDiagnostics.Write("POWER_REQUEST", _owner + " | Released | Clear=" + clear + " | Close=" + close);
                }
            }

            private string Close()
            {
                IntPtr request = _request;
                _request = IntPtr.Zero;
                if (!Valid(request)) return "none";
                try { int error; return Api.CloseRequest(request, out error) ? "OK" : Error(error); }
                catch (Exception ex) when (Observable(ex)) { return "Unavailable " + ex.GetType().Name; }
            }

            private static bool Valid(IntPtr handle) { return handle != IntPtr.Zero && handle != new IntPtr(-1); }
        }
    }

    // The OS surface used by InspectionPower. Each call reports success and, on failure, the Win32 error.
    internal interface IPowerApi
    {
        bool GetProcessThrottling(IntPtr process, out uint controlMask, out uint stateMask, out int error);
        bool SetProcessThrottling(IntPtr process, uint controlMask, uint stateMask, out int error);
        IntPtr CreateSystemRequest(string reason, out int error);
        bool SetSystemRequest(IntPtr request, out int error);
        bool ClearSystemRequest(IntPtr request, out int error);
        bool CloseRequest(IntPtr request, out int error);
    }

    internal sealed class Win32PowerApi : IPowerApi
    {
        private const int ProcessPowerThrottling = 4;      // PROCESS_INFORMATION_CLASS
        private const uint ThrottlingVersion = 1;          // PROCESS_POWER_THROTTLING_CURRENT_VERSION
        private const int PowerRequestSystemRequired = 1;  // POWER_REQUEST_TYPE
        private const uint SimpleString = 0x1;             // POWER_REQUEST_CONTEXT_SIMPLE_STRING

        [StructLayout(LayoutKind.Sequential)]
        private struct ThrottlingState { public uint Version; public uint ControlMask; public uint StateMask; }

        // Full REASON_CONTEXT ABI: ULONG Version; DWORD Flags; union Reason { struct Detailed { HMODULE LocalizedReasonModule;
        // ULONG LocalizedReasonId; ULONG ReasonStringCount; LPWSTR* ReasonStrings; }; LPWSTR SimpleReasonString; }.
        // SimpleReasonString overlays LocalizedReasonModule; the trailing zero fields only pad the union to the Detailed size,
        // so the managed size equals the native one (x64 = 32, x86 = 24 bytes).
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct ReasonContext
        {
            public uint Version;
            public uint Flags;
            [MarshalAs(UnmanagedType.LPWStr)] public string SimpleReasonString;
            public uint UnionPadReasonId;
            public uint UnionPadStringCount;
            public IntPtr UnionPadReasonStrings;
        }
        // Native sizeof(REASON_CONTEXT) for this process bitness, checked by the power fixture.
        internal static int ReasonContextSize { get { return Marshal.SizeOf(typeof(ReasonContext)); } }
        internal static int NativeReasonContextSize { get { return IntPtr.Size == 8 ? 32 : 24; } }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetProcessInformation(IntPtr process, int informationClass, ref ThrottlingState information, int size);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetProcessInformation(IntPtr process, int informationClass, ref ThrottlingState information, int size);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr PowerCreateRequest(ref ReasonContext context);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool PowerSetRequest(IntPtr request, int type);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool PowerClearRequest(IntPtr request, int type);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        public bool GetProcessThrottling(IntPtr process, out uint controlMask, out uint stateMask, out int error)
        {
            var value = new ThrottlingState { Version = ThrottlingVersion };
            bool ok = GetProcessInformation(process, ProcessPowerThrottling, ref value, Marshal.SizeOf(typeof(ThrottlingState)));
            error = ok ? 0 : Marshal.GetLastWin32Error();
            controlMask = ok ? value.ControlMask : 0; stateMask = ok ? value.StateMask : 0;
            return ok;
        }

        public bool SetProcessThrottling(IntPtr process, uint controlMask, uint stateMask, out int error)
        {
            var value = new ThrottlingState { Version = ThrottlingVersion, ControlMask = controlMask, StateMask = stateMask };
            bool ok = SetProcessInformation(process, ProcessPowerThrottling, ref value, Marshal.SizeOf(typeof(ThrottlingState)));
            error = ok ? 0 : Marshal.GetLastWin32Error();
            return ok;
        }

        public IntPtr CreateSystemRequest(string reason, out int error)
        {
            var context = new ReasonContext { Version = 0, Flags = SimpleString, SimpleReasonString = reason, UnionPadReasonId = 0, UnionPadStringCount = 0, UnionPadReasonStrings = IntPtr.Zero };
            IntPtr request = PowerCreateRequest(ref context);
            error = request == IntPtr.Zero || request == new IntPtr(-1) ? Marshal.GetLastWin32Error() : 0;
            return request;
        }

        public bool SetSystemRequest(IntPtr request, out int error)
        {
            bool ok = PowerSetRequest(request, PowerRequestSystemRequired);
            error = ok ? 0 : Marshal.GetLastWin32Error();
            return ok;
        }

        public bool ClearSystemRequest(IntPtr request, out int error)
        {
            bool ok = PowerClearRequest(request, PowerRequestSystemRequired);
            error = ok ? 0 : Marshal.GetLastWin32Error();
            return ok;
        }

        public bool CloseRequest(IntPtr request, out int error)
        {
            bool ok = CloseHandle(request);
            error = ok ? 0 : Marshal.GetLastWin32Error();
            return ok;
        }
    }
}
