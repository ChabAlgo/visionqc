using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using VisionQC.LocalAgent.Domain;
using VisionQC.LocalAgent.Persistence;
using VisionQC.LocalAgent.Services;

namespace VisionQC.LocalAgent
{
    internal sealed class CoreAgentServer : IDisposable
    {
        private const int Port = 17891;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        private readonly object _sync = new object();
        private readonly List<SseClient> _sse = new List<SseClient>();
        private readonly CancellationTokenSource _serverCts = new CancellationTokenSource();
        private readonly string _instanceId = Guid.NewGuid().ToString("N");
        private readonly PickerService _picker;
        private readonly ImagePreviewService _imagePreview;
        private readonly SqliteRunStore _historyStore;
        private readonly HistoryService _history;
        private readonly AnalysisService _analysis;
        private readonly NeurocleService _neurocle;
        private readonly LogMaintenance _logMaintenance;
        private int _maintenanceWorkRequests;
        private TcpListener _listener;
        private Mutex _portMutex;
        private bool _ownsPort;

        internal CoreAgentServer()
        {
            _picker = new PickerService(AppendAgentLog);
            _imagePreview = new ImagePreviewService();
            _historyStore = new SqliteRunStore(ResolveHistoryDatabasePath());
            _history = new HistoryService(_historyStore, _json);
            _analysis = new AnalysisService(Path.Combine(Path.GetDirectoryName(_historyStore.DatabasePath), "analysis-cache"));
            _neurocle = new NeurocleService(Path.GetDirectoryName(_historyStore.DatabasePath));
            _logMaintenance = new LogMaintenance(Program.AgentHomeDirectory, () => Volatile.Read(ref _maintenanceWorkRequests) > 0);
        }

        internal void RunUntilExit(bool openOfflinePage)
        {
            _portMutex = new Mutex(false, @"Local\VisionQC.Agent.Port." + Port);
            try { _ownsPort = _portMutex.WaitOne(0); } catch (AbandonedMutexException) { _ownsPort = true; }
            if (!_ownsPort) return;
            _listener = new TcpListener(IPAddress.Loopback, Port);
            // The port mutex prevents duplicate listeners; reuse permits restart during TCP TIME_WAIT.
            _listener.Server.ExclusiveAddressUse = false;
            _listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            try { _listener.Start(); }
            catch (SocketException ex)
            {
                MessageBox.Show("VisionQC Local Agent가 이미 실행 중이거나 포트 17891을 사용할 수 없습니다.\r\n\r\n" + ex.Message,
                    "VisionQC Local Agent", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            Task.Run(() => AcceptLoop(_serverCts.Token));
            if (openOfflinePage) Task.Run(OpenOfflinePage);
            while (!_serverCts.IsCancellationRequested)
            {
                Thread.Sleep(250);
                if (_logMaintenance != null && _logMaintenance.AutomaticDue) Maintenance("automatic", "{}");
            }
        }

        private static string ResolveHistoryDatabasePath()
        {
            string overridePath = Environment.GetEnvironmentVariable("VISIONQC_HISTORY_DB_PATH");
            if (!string.IsNullOrWhiteSpace(overridePath)) return Path.GetFullPath(overridePath.Trim());
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VisionQC", "LocalAgent", "data", "visionqc-history.sqlite");
        }

        private object NeurocleRequest(string body,bool simulate)
        {lock(_sync)return _neurocle.Begin(body,simulate);}

        private object Maintenance(string action, string body)
        {
            if (_logMaintenance == null) return new { ok=false,error="작업 프로세스에서는 정리할 수 없습니다." };
            if (action == "status") return _logMaintenance.Status((_analysis.IsBusy || _neurocle.IsBusy));
            if (!Monitor.TryEnter(_sync)) { if(action=="automatic") _logMaintenance.DeferAutomatic(); return new {ok=false,busy=true,error="검사 또는 Runtime 로드 중입니다. 완료 후 정리하세요."}; }
            try
            {
                if ((_analysis.IsBusy || _neurocle.IsBusy)) { if(action=="automatic") _logMaintenance.DeferAutomatic(); return new {ok=false,busy=true,error="검사 또는 분석 중입니다. 완료 후 정리하세요."}; }
                if (action == "automatic") { _logMaintenance.Automatic(); return new {ok=true}; }
                if (action == "settings") return _logMaintenance.Configure(body);
                if (action == "preview") return _logMaintenance.Preview();
                return _logMaintenance.Clean(body);
            }
            catch(Exception error) { return new {ok=false,error=error.Message}; }
            finally { Monitor.Exit(_sync); }
        }

        private async Task AcceptLoop(CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                TcpClient client = null;
                try
                {
                    client = await _listener.AcceptTcpClientAsync().ConfigureAwait(false);
                    _ = Task.Run(() => HandleClient(client), token);
                }
                catch when (token.IsCancellationRequested) { break; }
                catch { try { client?.Close(); } catch { } }
            }
        }

        private async Task HandleClient(TcpClient client)
        {
            NetworkStream stream = null;
            string origin = "";
            bool maintenanceWork = false;
            try
            {
                stream = client.GetStream();
                HttpRequest request = await ReadRequest(stream).ConfigureAwait(false);
                if (request == null) { client.Close(); return; }
                origin = request.Headers.ContainsKey("origin") ? request.Headers["origin"] : "";
                if (request.Path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) && !IsAllowedOrigin(origin))
                {
                    await WriteResponse(stream, 403, "application/json", "{\"ok\":false,\"error\":\"Origin is not allowed.\"}", origin).ConfigureAwait(false);
                    client.Close();
                    return;
                }

                maintenanceWork = request.Path.StartsWith("/api/neurocle/") || request.Path.StartsWith("/api/runtime/") || request.Path.StartsWith("/api/workspace/") || request.Path.StartsWith("/api/classification/") || request.Path == "/api/simulation/start" || (request.Path.StartsWith("/api/analysis/") && request.Path != "/api/analysis/status");
                if (maintenanceWork) Interlocked.Increment(ref _maintenanceWorkRequests);
                if (request.Method == "OPTIONS")
                {
                    await WriteResponse(stream, 204, "text/plain", "", origin).ConfigureAwait(false);
                    client.Close();
                    return;
                }
                if (request.Method == "GET" && !request.Path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
                {
                    await WriteOfflineWebAsset(stream, request.Path, origin).ConfigureAwait(false);
                    client.Close();
                    return;
                }
                if (request.Path == "/api/events" && request.Method == "GET")
                {
                    await WriteSseHeaders(stream, origin).ConfigureAwait(false);
                    var sse = new SseClient(client, stream);
                    lock (_sync) _sse.Add(sse);
                    await WriteSse(sse, "status", IdleState()).ConfigureAwait(false);
                    return;
                }

                object result;
                int status = 200;
                switch (request.Path)
                {
                    case "/api/status": result = BuildStatus(); break;
                    case "/api/vpdl/versions": result = BuildVpdlVersions(); break;
                    case "/api/vpdl/select": result = SelectVpdlWorker(request.Body); break;
                    case "/api/runtime/check":
                    case "/api/runtime/preload":
                    case "/api/workspace/inspect":
                    case "/api/blue/fallback/preview":
                    case "/api/classification/inspect":
                    case "/api/classification/inspect-upload":
                    case "/api/simulation/start": result = VpdlUnavailable(); break;
                    case "/api/simulation/stop": result = new { ok = true, state = IdleState() }; break;
                    case "/api/simulation/state": result = IdleState(); break;
                    case "/api/pick/start": result = _picker.Start(DeserializeDictionary(request.Body)); break;
                    case "/api/pick/status": result = _picker.Status(DeserializeDictionary(request.Body)); break;
                    case "/api/pick/folder": result = _picker.PickFolder(DeserializeDictionary(request.Body)); break;
                    case "/api/pick/file": result = _picker.PickFile(DeserializeDictionary(request.Body)); break;
                    case "/api/pick/cancel": result = _picker.Cancel(DeserializeDictionary(request.Body)); break;
                    case "/api/naming/preview": result = PreviewNamingProfile(request.Body); break;
                    case "/api/image/preview": result = PreviewImage(request.Body); break;
                    case "/api/neurocle/status": result = _neurocle.Status(); break;
                    case "/api/neurocle/load": result = NeurocleRequest(request.Body,false); break;
                    case "/api/neurocle/start": result = NeurocleRequest(request.Body,true); break;
                    case "/api/neurocle/stop": result = _neurocle.Stop(); break;
                    case "/api/neurocle/unload": result = _neurocle.Unload(); break;
                    case "/api/neurocle/analysis": result = _neurocle.Bind(_analysis,request.Body); break;
                    case "/api/neurocle/save-history": result = _neurocle.SaveHistory(_historyStore,request.Body); break;
                    case "/api/analysis/import/start": result = _analysis.StartImport(request.Body); break;
                    case "/api/analysis/remove-position": result = _analysis.RemovePosition(request.Body); break;
                    case "/api/analysis/status": result = _analysis.Status(request.Body); break;
                    case "/api/analysis/summary": result = _analysis.Summary(request.Body); break;
                    case "/api/analysis/dashboard": result = _analysis.Dashboard(request.Body); break;
                    case "/api/analysis/dates": result = _analysis.Dates(request.Body); break;
                    case "/api/analysis/export": result = _analysis.Export(request.Body); break;
                    case "/api/analysis/export/status": result = _analysis.ExportStatus(request.Body); break;
                    case "/api/analysis/export/cancel": result = _analysis.ExportStatus(request.Body,true); break;
                    case "/api/analysis/save-history": result = _analysis.SaveHistory(request.Body, _historyStore); break;
                    case "/api/analysis/scores": result = _analysis.Scores(request.Body); break;
                    case "/api/analysis/tool-images": result = _analysis.ToolImages(request.Body); break;
                    case "/api/maintenance/status": result = Maintenance("status", request.Body); break;
                    case "/api/maintenance/settings": result = Maintenance("settings", request.Body); break;
                    case "/api/maintenance/preview": result = Maintenance("preview", request.Body); break;
                    case "/api/maintenance/clean": result = Maintenance("clean", request.Body); break;
                    case "/api/analysis/score-window": result = _analysis.ScoreWindow(request.Body); break;
                    case "/api/analysis/statistics": result = _analysis.Statistics(request.Body); break;
                    case "/api/analysis/misses": result = _analysis.Misses(request.Body); break;
                    case "/api/analysis/actual-ng": result = _analysis.ActualNg(request.Body); break;
                    case "/api/analysis/detail": result = _analysis.Detail(request.Body); break;
                    case "/api/analysis/thresholds": result = _analysis.Thresholds(request.Body); break;
                    case "/api/analysis/cancel": result = _analysis.Cancel(request.Body); break;
                    case "/api/history/import": result = _history.ImportBrowserRows(request.Body); break;
                    case "/api/image/copy-single": result = _history.CopySingleImage(request.Body); break;
                    case "/api/history/export/start": result = _history.StartExport(request.Body); break;
                    case "/api/history/export/status": result = _history.ExportStatus(request.Body); break;
                    case "/api/history/export/cancel": result = _history.CancelExport(request.Body); break;
                    case "/api/dashboard/originals":
                        var dashBody = DeserializeDictionary(request.Body);
                        var dashSource = GetString(dashBody, "source", "");
                        if (dashSource == "history") result = OriginalDashboard.Query(_historyStore.DatabasePath, request.Body, _historyStore.DatabasePath);
                        else if (dashSource == "neurocle")
                        {
                            var current = _neurocle.DashboardSource();
                            result = OriginalDashboard.Query(current.Item1, request.Body, _historyStore.DatabasePath, current.Item2);
                        }
                        else result = new { ok=true, runs=new object[0] };
                        break;
                    case "/api/history/search": result = _history.Search(request.Body); break;
                    case "/api/history/import-file/start": result = _history.StartFileImport(request.Body); break;
                    case "/api/history/import-file/status": result = _history.FileImportStatus(request.Body); break;
                    case "/api/history/delete": result = _history.DeleteAll(request.Body); break;
                    case "/api/agent/unregister":
                        Program.UnregisterProtocol();
                        result = new { ok = true, unregistered = true };
                        _ = Task.Run(async () => { await Task.Delay(250); _serverCts.Cancel(); });
                        break;
                    case "/api/agent/exit":
                        result = new { ok = true };
                        _ = Task.Run(async () => { await Task.Delay(250); _serverCts.Cancel(); });
                        break;
                    default:
                        status = 404;
                        result = new { ok = false, error = "Unknown endpoint" };
                        break;
                }
                await WriteJson(stream, status, result, origin).ConfigureAwait(false);
                client.Close();
            }
            catch (Exception ex)
            {
                if (!IsExpectedClientDisconnect(ex)) AppendAgentLog("ERROR", "HTTP 요청 처리 실패: " + ex.Message);
                try
                {
                    if (stream != null && stream.CanWrite)
                        await WriteJson(stream, 500, new { ok = false, error = "Agent 내부 요청 처리 실패: " + ex.Message }, origin).ConfigureAwait(false);
                }
                catch { }
                try { client.Close(); } catch { }
            }
            finally { if(maintenanceWork) Interlocked.Decrement(ref _maintenanceWorkRequests); }
        }

        private object BuildStatus()
        {
            return new
            {
                ok = true,
                vpdlAvailable = false,
                instanceId = _instanceId,
                agentVersion = Program.AgentVersion,
                neurocle = _neurocle.Status(),
                analysisApiVersion = 2,
                engineVersion = "VisionQC Core · VPDL 미설치 모드",
                installedVpdlVersion = "-",
                activeVpdlApiVersion = "-",
                vpdlWorkerMode = "none",
                availableVpdlVersions = AvailableVpdlVersions(),
                vpdlVersion = "-",
                license = "VPDL 미설치",
                runtimeMessage = "분석·검사 이력·이미지 조회·분류 사용 가능 · Runtime Load와 Simulation은 VPDL 설치 후 사용하세요.",
                gpu = "-",
                running = false,
                runtimePreloaded = false,
                runtimePreloadMode = "",
                runtimePreloadToken = "",
                runtimePreloadSignature = "",
                runtimePreloadControlSignature = "",
                runtimePreloadGreenWorkspaceSignature = "",
                historyDatabasePath = _historyStore.DatabasePath,
                state = IdleState()
            };
        }

        private object BuildVpdlVersions()
        {
            return new
            {
                ok = true,
                vpdlAvailable = false,
                activeApiVersion = "-",
                activeProductVersion = "-",
                workerMode = "none",
                selectedApiVersion = VpdlWorkerSelection.Read(),
                available = AvailableVpdlVersions()
            };
        }

        private object[] AvailableVpdlVersions()
        {
            return VpdlRuntimeCatalog.Discover().Select(item => (object)new
            {
                productVersion = item.ProductVersion,
                apiVersion = item.ApiVersion,
                displayName = item.DisplayName,
                workerInstalled = VpdlWorkerLocator.IsAvailable(Program.AgentHomeDirectory, item.ApiVersion)
            }).ToArray();
        }

        private object SelectVpdlWorker(string body)
        {
            if(_neurocle.IsBusy)return new {ok=false,busy=true,error="뉴로클 작업 완료 후 VPDL 버전을 전환하세요."};
            Dictionary<string, object> request = DeserializeDictionary(body);
            string requested = GetString(request, "apiVersion", GetString(request, "version", ""));
            VpdlRuntimeCatalog.Installation target = VpdlRuntimeCatalog.FindByVersion(requested);
            if (target == null) return new { ok = false, error = "선택한 VPDL 버전이 정상 설치본으로 확인되지 않습니다: " + requested };
            if (!VpdlWorkerLocator.IsAvailable(Program.AgentHomeDirectory, target.ApiVersion))
                return new { ok = false, error = "VPDL " + target.ProductVersion + "용 Worker가 설치되어 있지 않습니다." };
            VpdlWorkerSelection.Write(target.ApiVersion);
            _ = Task.Run(async () =>
            {
                await Task.Delay(250).ConfigureAwait(false);
                Program.RequestWorkerRestart();
                _serverCts.Cancel();
            });
            return new { ok = true, restarting = true, selectedApiVersion = target.ApiVersion, selectedVpdlVersion = target.ProductVersion };
        }

        private object VpdlUnavailable()
        {
            return new
            {
                ok = false,
                vpdlAvailable = false,
                installedVpdlVersion = "-",
                vpdlVersion = "-",
                license = "VPDL 미설치",
                error = "Cognex VPDL Runtime이 설치되어 있지 않습니다. 현재 기능은 VPDL 설치 후 Agent를 다시 실행하면 사용할 수 있습니다."
            };
        }

        private static SimulationState IdleState()
        {
            return new SimulationState { running = false, mode = "", current = "-", message = "VPDL 미설치 · 분석 및 분류 기능 사용 가능" };
        }

        private NamingPreviewResponse PreviewNamingProfile(string body)
        {
            try
            {
                NamingPreviewRequest request = _json.Deserialize<NamingPreviewRequest>(body ?? "{}") ?? new NamingPreviewRequest();
                if (request.fileNames != null && request.fileNames.Count > 200) request.fileNames = request.fileNames.Take(200).ToList();
                return NamingProfileParser.Preview(request);
            }
            catch (Exception ex) { return new NamingPreviewResponse { ok = false, error = "파일명 규칙 미리보기 실패: " + ex.Message }; }
        }

        private AgentImagePreviewResponse PreviewImage(string body)
        {
            try { return _imagePreview.Create(_json.Deserialize<AgentImagePreviewRequest>(body ?? "{}") ?? new AgentImagePreviewRequest()); }
            catch (Exception ex) { return new AgentImagePreviewResponse { ok = false, error = "이미지 미리보기 요청 오류: " + ex.Message }; }
        }

        private Dictionary<string, object> DeserializeDictionary(string body)
        {
            try { return _json.Deserialize<Dictionary<string, object>>(body ?? "{}") ?? new Dictionary<string, object>(); }
            catch { return new Dictionary<string, object>(); }
        }

        private static string GetString(Dictionary<string, object> data, string key, string fallback)
        {
            object value;
            return data != null && data.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : fallback;
        }

        private void AppendAgentLog(string level, string message)
        {
            if (string.IsNullOrWhiteSpace(message)) return;
            BroadcastObject("log", new
            {
                time = DateTime.Now.ToString("HH:mm:ss.fff"),
                level = string.IsNullOrWhiteSpace(level) ? "INFO" : level.Trim().ToUpperInvariant(),
                message = message,
                state = IdleState()
            });
        }

        private void BroadcastObject(string eventName, object data)
        {
            string payload = _json.Serialize(data);
            List<SseClient> clients;
            lock (_sync) clients = _sse.ToList();
            foreach (SseClient client in clients)
            {
                try
                {
                    byte[] bytes = Encoding.UTF8.GetBytes("event: " + eventName + "\ndata: " + payload + "\n\n");
                    lock (client.Sync) client.Stream.Write(bytes, 0, bytes.Length);
                }
                catch
                {
                    lock (_sync) _sse.Remove(client);
                    try { client.Client.Close(); } catch { }
                }
            }
        }

        private async Task<HttpRequest> ReadRequest(NetworkStream stream)
        {
            var buffer = new byte[8192];
            var data = new MemoryStream();
            int headerEnd = -1;
            while (headerEnd < 0 && data.Length < 1024 * 1024)
            {
                int read = await stream.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false);
                if (read <= 0) return null;
                data.Write(buffer, 0, read);
                headerEnd = FindHeaderEnd(data.ToArray());
            }
            if (headerEnd < 0) return null;
            byte[] all = data.ToArray();
            string head = Encoding.UTF8.GetString(all, 0, headerEnd);
            string[] lines = head.Split(new[] { "\r\n" }, StringSplitOptions.None);
            string[] first = lines[0].Split(' ');
            var request = new HttpRequest { Method = first[0].ToUpperInvariant(), Path = first.Length > 1 ? first[1].Split('?')[0] : "/" };
            for (int index = 1; index < lines.Length; index++)
            {
                int colon = lines[index].IndexOf(':');
                if (colon > 0) request.Headers[lines[index].Substring(0, colon).Trim().ToLowerInvariant()] = lines[index].Substring(colon + 1).Trim();
            }
            if (request.Path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) &&
                request.Headers.TryGetValue("origin", out var requestOrigin) && !IsAllowedOrigin(requestOrigin)) return request;
            const int maxBodyLength = 128 * 1024 * 1024;
            int contentLength = 0;
            if (request.Headers.TryGetValue("content-length", out var length) &&
                (!int.TryParse(length, out contentLength) || contentLength < 0 || contentLength > maxBodyLength)) return null;
            int bodyStart = headerEnd + 4;
            var body = new MemoryStream();
            int buffered = Math.Min(contentLength, all.Length - bodyStart);
            if (buffered > 0) body.Write(all, bodyStart, buffered);
            while (body.Length < contentLength)
            {
                int read = await stream.ReadAsync(buffer, 0, Math.Min(buffer.Length, contentLength - (int)body.Length)).ConfigureAwait(false);
                if (read <= 0) return null;
                body.Write(buffer, 0, read);
            }
            request.Body = Encoding.UTF8.GetString(body.ToArray());
            return request;
        }

        private static int FindHeaderEnd(byte[] data)
        {
            for (int index = 0; index <= data.Length - 4; index++)
                if (data[index] == 13 && data[index + 1] == 10 && data[index + 2] == 13 && data[index + 3] == 10) return index;
            return -1;
        }

        private async Task OpenOfflinePage()
        {
            await Task.Delay(350).ConfigureAwait(false);
            try { Process.Start(new ProcessStartInfo { FileName = "http://127.0.0.1:" + Port + "/", UseShellExecute = true }); }
            catch { }
        }

        private async Task WriteOfflineWebAsset(NetworkStream stream, string requestPath, string origin)
        {
            const string notFound = "<!doctype html><meta charset=\"utf-8\"><title>VisionQC Offline</title><p>오프라인 UI 파일을 찾을 수 없습니다. VisionQC_Agent_Installer를 다시 실행해 주세요.</p>";
            try
            {
                string relative = Uri.UnescapeDataString(requestPath ?? "/");
                if (relative == "/" || string.Equals(relative, "/offline", StringComparison.OrdinalIgnoreCase)) relative = "/index.html";
                relative = relative.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                if (string.IsNullOrWhiteSpace(relative)) relative = "index.html";
                string root = Path.GetFullPath(Path.Combine(Program.AgentHomeDirectory, "Web"));
                string path = Path.GetFullPath(Path.Combine(root, relative));
                if ((!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) && !string.Equals(path, root, StringComparison.OrdinalIgnoreCase)) || !File.Exists(path))
                {
                    await WriteResponse(stream, 404, "text/html; charset=utf-8", notFound, origin).ConfigureAwait(false);
                    return;
                }
                await WriteBytesResponse(stream, 200, OfflineContentType(path), File.ReadAllBytes(path), origin).ConfigureAwait(false);
            }
            catch { await WriteResponse(stream, 500, "text/html; charset=utf-8", notFound, origin).ConfigureAwait(false); }
        }

        private static string OfflineContentType(string path)
        {
            switch (Path.GetExtension(path).ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg": case ".jpeg": return "image/jpeg";
                case ".ico": return "image/x-icon";
                case ".woff2": return "font/woff2";
                default: return "application/octet-stream";
            }
        }

        private async Task WriteJson(NetworkStream stream, int status, object data, string origin)
        {
            await WriteResponse(stream, status, "application/json; charset=utf-8", _json.Serialize(data), origin).ConfigureAwait(false);
        }

        private async Task WriteResponse(NetworkStream stream, int status, string contentType, string body, string origin)
        {
            await WriteBytesResponse(stream, status, contentType, Encoding.UTF8.GetBytes(body ?? ""), origin).ConfigureAwait(false);
        }

        private async Task WriteBytesResponse(NetworkStream stream, int status, string contentType, byte[] bytes, string origin)
        {
            bytes = bytes ?? new byte[0];
            string reason = status == 200 ? "OK" : status == 204 ? "No Content" : status == 404 ? "Not Found" : status >= 500 ? "Internal Server Error" : "Error";
            string headers = "HTTP/1.1 " + status + " " + reason + "\r\nContent-Type: " + contentType + "\r\nContent-Length: " + bytes.Length + "\r\n" + CorsHeaders(origin) + "Connection: close\r\n\r\n";
            byte[] head = Encoding.ASCII.GetBytes(headers);
            await stream.WriteAsync(head, 0, head.Length).ConfigureAwait(false);
            if (bytes.Length > 0) await stream.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
        }

        private async Task WriteSseHeaders(NetworkStream stream, string origin)
        {
            string headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\n" + CorsHeaders(origin) + "Connection: keep-alive\r\n\r\n";
            byte[] head = Encoding.ASCII.GetBytes(headers);
            await stream.WriteAsync(head, 0, head.Length).ConfigureAwait(false);
        }

        private async Task WriteSse(SseClient client, string eventName, object data)
        {
            byte[] bytes = Encoding.UTF8.GetBytes("event: " + eventName + "\ndata: " + _json.Serialize(data) + "\n\n");
            await client.Stream.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
        }

        private static string CorsHeaders(string origin)
        {
            string allowed = IsAllowedOrigin(origin) ? origin : "https://chabalgo.github.io";
            return "Access-Control-Allow-Origin: " + allowed + "\r\nVary: Origin\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true\r\n";
        }

        private static bool IsAllowedOrigin(string origin)
        {
            return string.IsNullOrWhiteSpace(origin)
                || string.Equals(origin, "https://chabalgo.github.io", StringComparison.OrdinalIgnoreCase)
                || origin.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase)
                || origin.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsExpectedClientDisconnect(Exception ex)
        {
            if (ex is SocketException || (ex is IOException && ex.InnerException is SocketException)) return true;
            string message = (ex.Message ?? "").ToLowerInvariant();
            return message.Contains("forcibly closed") || message.Contains("connection was aborted") || message.Contains("전송 연결") || message.Contains("사용자의 호스트 시스템");
        }

        public void Dispose()
        {
            try { _neurocle.Dispose(); } catch { }
            try { _picker.Dispose(); } catch { }
            try { _analysis.Dispose();
            _history.Dispose(); } catch { }
            try { _historyStore.Dispose(); } catch { }
            try { _serverCts.Cancel(); } catch { }
            try { _listener?.Stop(); } catch { }
            if (_ownsPort) { try { _portMutex.ReleaseMutex(); } catch { } _ownsPort=false; }
            _portMutex?.Dispose();
            lock (_sync)
            {
                foreach (SseClient client in _sse) try { client.Client.Close(); } catch { }
                _sse.Clear();
            }
        }

        private sealed class HttpRequest
        {
            internal string Method;
            internal string Path;
            internal string Body;
            internal readonly Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        }

        private sealed class SseClient
        {
            internal readonly TcpClient Client;
            internal readonly NetworkStream Stream;
            internal readonly object Sync = new object();
            internal SseClient(TcpClient client, NetworkStream stream) { Client = client; Stream = stream; }
        }
    }
}
