using System;
using System.Collections.Generic;
using System.Data.SQLite;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using VisionQC.LocalAgent;
using VisionQC.LocalAgent.Domain;
using VisionQC.LocalAgent.Services;
using VpdlGreenHeatmapOverlay;

namespace VisionQC.LocalAgent.Persistence
{
    // SQLite는 원본 이미지를 복사하지 않고 검사 결과와 원본/Overlay 경로만 영구 보관한다.
    internal sealed class SqliteRunStore : IDisposable
    {
        internal const int CommitBatchSize = 200;
        private readonly object _schemaSync = new object();
        private readonly string _databasePath;
        private bool _schemaReady;

        internal SqliteRunStore(string databasePath)
        {
            _databasePath = databasePath;
        }

        internal string DatabasePath { get { return _databasePath; } }

        // Copy a temporary analysis subset to a new run without loading observations into RAM.
        // The caller owns the destination session; the original run is never changed.
        internal void CopyAnalysisRows(RunStoreSession session,string sourcePath,string runId,string excludedPosition,List<PositionAliasDefinition> definitions=null)
        {
            using(var command=session.Connection.CreateCommand())
            {
                command.Transaction=session.Transaction;
                command.CommandText="ATTACH DATABASE @source AS analysis_source";
                Add(command,"@source",sourcePath);command.ExecuteNonQuery();
                Add(command,"@old",runId);Add(command,"@new",session.RunId);
                command.CommandText="CREATE TEMP TABLE excluded_position_names(name TEXT PRIMARY KEY);SELECT DISTINCT position_key FROM analysis_source.images WHERE run_id=@old AND position_key IS NOT NULL";
                var excluded=new List<string>();var aliases=new PositionAliases(definitions);
                using(var reader=command.ExecuteReader())while(reader.Read()){string name=reader.GetString(0);if(string.Equals(aliases.Canonical(name),excludedPosition,StringComparison.OrdinalIgnoreCase))excluded.Add(name);}
                command.CommandText="INSERT INTO excluded_position_names VALUES(@name)";Add(command,"@name","");
                foreach(string name in excluded){command.Parameters["@name"].Value=name;command.ExecuteNonQuery();}
                command.CommandText=@"INSERT INTO images(image_id,run_id,sequence_no,source_file_name,source_row_number,full_path,processed_path,cell_id,position_key,total_result,judgement,capture_timestamp,inspected_at_utc,workspace_type,workspace_name,workspace_key)
SELECT image_id,@new,sequence_no,source_file_name,source_row_number,full_path,processed_path,cell_id,position_key,total_result,judgement,capture_timestamp,inspected_at_utc,workspace_type,workspace_name,workspace_key FROM analysis_source.images WHERE run_id=@old AND (position_key IS NULL OR position_key NOT IN (SELECT name FROM excluded_position_names));
INSERT INTO tool_results(run_id,image_id,tool_name,result,score,overlay_path)
SELECT @new,t.image_id,t.tool_name,t.result,t.score,t.overlay_path FROM analysis_source.tool_results t JOIN images i ON i.image_id=t.image_id AND i.run_id=@new WHERE t.run_id=@old;";
                command.ExecuteNonQuery();command.CommandText="SELECT COUNT(*) FROM images WHERE run_id=@new";
                session.RecordCount=Convert.ToInt32(command.ExecuteScalar());
            }
        }

        // Copy on explicit approval only. One transaction preserves row IDs, tools and timestamps;
        // the run ID makes retries idempotent even when the HTTP response was lost.
        internal static int AppendRuntimeLog(RunStoreSession session, string path, byte[] digest, int expected)
        {
            if (session == null || session.Closed) throw new InvalidOperationException("No current run");
            int rows = 0;
            using (var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var hash = System.Security.Cryptography.SHA256.Create())
            using (var reader = new StreamReader(input, new System.Text.UTF8Encoding(false, true)))
            using (var cmd = session.Connection.CreateCommand())
            {
                cmd.Transaction = session.Transaction;
                Add(cmd, "@run", session.RunId);
                Add(cmd, "@row", 0);
                Add(cmd, "@data", "");
                if (digest == null || !hash.ComputeHash(input).SequenceEqual(digest)) throw new InvalidDataException("Runtime log content changed");
                input.Position = 0;
                cmd.CommandText = "SAVEPOINT log_rows";
                cmd.ExecuteNonQuery();
                try
                {
                    cmd.CommandText = "INSERT INTO runtime_log(run_id,row_no,payload) VALUES(@run,@row,@data)";
                    string line;
                    while ((line = reader.ReadLine()) != null)
                    {
                        if (String.IsNullOrWhiteSpace(line) || line.Length > 4194304) throw new InvalidDataException("Invalid runtime log row");
                        cmd.Parameters["@row"].Value = ++rows;
                        cmd.Parameters["@data"].Value = line;
                        cmd.ExecuteNonQuery();
                    }
                    if (rows != expected) throw new InvalidDataException("Runtime log count mismatch");
                    cmd.CommandText = "RELEASE log_rows";
                    cmd.ExecuteNonQuery();
                }
                catch
                {
                    cmd.CommandText = "ROLLBACK TO log_rows; RELEASE log_rows";
                    cmd.ExecuteNonQuery();
                    throw;
                }
            }
            return rows;
        }

        internal string[] RuntimeRows(string runId, int offset, int limit = 100)
        {
            EnsureSchema();
            using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Read Only=True;"))
            using (var command = connection.CreateCommand())
            {
                connection.Open();
                command.CommandText = "SELECT payload FROM runtime_log WHERE run_id=@id AND row_no>@offset ORDER BY row_no LIMIT @limit";
                Add(command, "@limit", limit);
                Add(command, "@id", runId);
                Add(command, "@offset", Math.Max(0, offset));
                var result = new List<string>();
                using (var reader = command.ExecuteReader())
                    while (reader.Read()) result.Add(reader.GetString(0));
                return result.ToArray();
            }
        }

        private static void CheckRuntimeCopy(SQLiteCommand cmd)
        {
            // Compare both directions and multiplicities. Persisted image IDs are translated by one offset.
            string[] projections = {
                "SELECT config_json,record_count,status FROM {0}.runs WHERE run_id={1}",
                "SELECT row_no,payload FROM {0}.runtime_log WHERE run_id={1}",
                "SELECT image_id-(SELECT MIN(image_id) FROM {0}.images WHERE run_id={1}),sequence_no,source_file_name,source_row_number,full_path,processed_path,cell_id,position_key,total_result,judgement,capture_timestamp,inspected_at_utc,workspace_type,workspace_name,workspace_key FROM {0}.images WHERE run_id={1}",
                "SELECT image_id-(SELECT MIN(image_id) FROM {0}.images WHERE run_id={1}),tool_name,result,score,overlay_path,COUNT(*) FROM {0}.tool_results WHERE run_id={1} GROUP BY image_id,tool_name,result,score,overlay_path"
            };
            foreach (var sql in projections)
            {
                string src = String.Format(sql, "pending", "@run"), dst = String.Format(sql, "main", "@saved");
                cmd.CommandText = "SELECT EXISTS(" + src + " EXCEPT " + dst + ") OR EXISTS(" + dst + " EXCEPT " + src + ")";
                if (Convert.ToInt64(cmd.ExecuteScalar()) != 0) throw new InvalidDataException("기존 이력과 실행 결과가 다릅니다.");
            }
            cmd.CommandText = "SELECT COUNT(*) FROM main.tool_results t LEFT JOIN main.images i ON i.image_id=t.image_id AND i.run_id=t.run_id WHERE t.run_id=@saved AND i.image_id IS NULL";
            if (Convert.ToInt64(cmd.ExecuteScalar()) != 0) throw new InvalidDataException("이력 이미지 연결 오류");
        }

        internal void CopyCompletedRunFrom(string sourcePath, string runId, string savedRunId = null, int expectedLogRows = -1, bool verifyOnly = false)
        {
            EnsureSchema();
            using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;"))
            {
                connection.Open();
                using (var attach = connection.CreateCommand())
                {
                    attach.CommandText = "ATTACH DATABASE @source AS pending;";
                    Add(attach, "@source", sourcePath); attach.ExecuteNonQuery();
                    attach.CommandText = "SELECT COUNT(*) FROM pending.runs WHERE run_id=@run AND status='completed'";
                    Add(attach, "@run", runId);
                    if (Convert.ToInt64(attach.ExecuteScalar()) != 1) throw new InvalidDataException("완료된 전체 결과를 확인하지 못했습니다.");
                }
                using (var tx = connection.BeginTransaction())
                using (var command = connection.CreateCommand())
                {
                    command.Transaction = tx;
                    Add(command, "@run", runId);
                    Add(command, "@saved", string.IsNullOrEmpty(savedRunId)?runId:savedRunId);
                    command.CommandText = "SELECT COUNT(*) FROM pending.sqlite_master WHERE type='table' AND name='runtime_log'";
                    bool extended = Convert.ToInt64(command.ExecuteScalar()) > 0;
                    if (extended) {
                        command.CommandText = "SELECT COUNT(*) FROM pending.runtime_log WHERE run_id=@run";
                        long rows = Convert.ToInt64(command.ExecuteScalar());
                        if (expectedLogRows >= 0 && rows != expectedLogRows) throw new InvalidDataException("추가 기록 원본의 행 수가 다릅니다.");
                        extended = rows > 0 || expectedLogRows == 0;
                    }
                    if (expectedLogRows >= 0 && !extended) throw new InvalidDataException("추가 기록 원본을 찾지 못했습니다.");
                    command.CommandText = "SELECT COUNT(*) FROM main.runs WHERE run_id=@saved";
                    if (Convert.ToInt64(command.ExecuteScalar()) > 0) { if (extended) CheckRuntimeCopy(command); tx.Commit(); return; }
                    if (verifyOnly) throw new InvalidDataException("저장했던 이력이 없습니다. 삭제된 이력을 복원하지 않습니다.");
                    command.CommandText = "SELECT COUNT(*) FROM pending.runs WHERE run_id=@run AND status='completed' AND record_count=(SELECT COUNT(*) FROM pending.images WHERE run_id=@run)";
                    if (Convert.ToInt64(command.ExecuteScalar()) != 1) throw new InvalidDataException("완료된 전체 결과를 확인하지 못했습니다.");
                    command.CommandText = "SELECT COALESCE(MAX(image_id),0) FROM main.images";
                    Add(command, "@offset", Convert.ToInt64(command.ExecuteScalar()));
                    command.CommandText = @"INSERT INTO main.runs SELECT @saved,source_type,mode,source_name,started_at_utc,ended_at_utc,status,message,record_count,agent_version,web_version,output_root,config_json,naming_profile_json FROM pending.runs WHERE run_id=@run;
INSERT INTO main.images (image_id,run_id,sequence_no,source_file_name,source_row_number,full_path,processed_path,cell_id,position_key,total_result,judgement,capture_timestamp,inspected_at_utc,workspace_type,workspace_name,workspace_key)
SELECT image_id+@offset,@saved,sequence_no,source_file_name,source_row_number,full_path,processed_path,cell_id,position_key,total_result,judgement,capture_timestamp,inspected_at_utc,workspace_type,workspace_name,workspace_key FROM pending.images WHERE run_id=@run;
INSERT INTO main.tool_results (run_id,image_id,tool_name,result,score,overlay_path)
SELECT @saved,image_id+@offset,tool_name,result,score,overlay_path FROM pending.tool_results WHERE run_id=@run;";
                    command.ExecuteNonQuery();
                    if (extended) {
                        command.CommandText = "INSERT INTO main.runtime_log SELECT @saved,row_no,payload FROM pending.runtime_log WHERE run_id=@run";
                        command.ExecuteNonQuery();
                        CheckRuntimeCopy(command);
                    }
                    tx.Commit();
                }
            }
        }

        internal RunStoreSession Start(RunStoreStart request)
        {
            EnsureSchema();
            var session = new RunStoreSession
            {
                RunId = Guid.NewGuid().ToString("N"),
                NamingProfile = request == null ? null : request.NamingProfile,
                WorkspaceType = request == null ? "" : request.WorkspaceType,
                WorkspaceName = request == null ? "" : request.WorkspaceName,
                WorkspaceKey = request == null ? "" : request.WorkspaceKey,
                WorkspacesByPosition = request == null || request.WorkspacesByPosition == null
                    ? new Dictionary<string, HistoryWorkspaceValue>(StringComparer.OrdinalIgnoreCase)
                    : request.WorkspacesByPosition,
                Connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;")
            };
            session.Connection.Open();
            session.Transaction = session.Connection.BeginTransaction();
            using (var command = session.Connection.CreateCommand())
            {
                command.Transaction = session.Transaction;
                command.CommandText = @"INSERT INTO runs (run_id, source_type, mode, source_name, started_at_utc, status, agent_version, web_version, output_root, config_json, naming_profile_json)
VALUES (@run_id, @source_type, @mode, @source_name, @started_at_utc, 'running', @agent_version, @web_version, @output_root, @config_json, @naming_profile_json);";
                Add(command, "@run_id", session.RunId);
                Add(command, "@source_type", request == null ? "unknown" : request.SourceType);
                Add(command, "@mode", request == null ? "" : request.Mode);
                Add(command, "@source_name", request == null ? "" : request.SourceName);
                Add(command, "@started_at_utc", DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture));
                Add(command, "@agent_version", request == null ? "" : request.AgentVersion);
                Add(command, "@web_version", request == null ? "" : request.WebVersion);
                Add(command, "@output_root", request == null ? "" : request.OutputRoot);
                Add(command, "@config_json", request == null ? "" : request.ConfigJson);
                Add(command, "@naming_profile_json", request == null ? "" : request.NamingProfileJson);
                command.ExecuteNonQuery();
            }
            CommitAndContinue(session);
            return session;
        }

        internal void AppendLiveRecord(RunStoreSession session, LiveAnalysisRecord record)
        {
            if (record == null) return;
            HistoryWorkspaceValue workspace = ResolveWorkspace(session, record.Position);
            var tools = new List<HistoryToolValue>();
            foreach (LiveToolResult tool in record.Tools.Values)
                tools.Add(new HistoryToolValue { Tool = tool.Tool, Result = tool.Result, Score = tool.Score, OverlayPath = tool.OverlayPath });
            Append(session, new HistoryRecordValue
            {
                SourceFileName = record.FileName,
                CaptureTimestamp = record.CaptureTimestamp,
                FullPath = record.FullPath,
                ProcessedPath = record.ProcessingPath,
                CellId = record.CellId,
                Position = record.Position,
                WorkspaceType = workspace.Type,
                WorkspaceName = workspace.Name,
                WorkspaceKey = workspace.Key,
                TotalResult = record.TotalResult,
                Judgement = record.Judgement,
                Tools = tools
            });
        }

        internal void AppendImportedRecord(RunStoreSession session, AgentHistoryRecordRequest record)
        {
            if (record == null) return;
            HistoryWorkspaceValue workspace = ResolveWorkspace(session, record.position);
            var tools = new List<HistoryToolValue>();
            foreach (AgentHistoryToolResultRequest tool in record.tools ?? new List<AgentHistoryToolResultRequest>())
            {
                if (tool != null) tools.Add(new HistoryToolValue { Tool = tool.tool, Result = tool.result, Score = tool.score, OverlayPath = tool.overlayPath });
            }
            Append(session, new HistoryRecordValue
            {
                SourceFileName = record.sourceFileName,
                SourceRowNumber = record.sourceRowNumber,
                FullPath = record.fullPath,
                ProcessedPath = record.processedPath,
                CellId = record.cellId,
                Position = record.position,
                WorkspaceType = FirstNonEmpty(record.workspaceType, workspace.Type),
                WorkspaceName = FirstNonEmpty(record.workspaceName, workspace.Name),
                WorkspaceKey = FirstNonEmpty(record.workspaceKey, workspace.Key),
                TotalResult = record.totalResult,
                Judgement = record.judgement,
                CaptureTimestamp = record.captureTimestamp,
                Tools = tools
            });
        }

        internal void Complete(RunStoreSession session, string status, string message)
        {
            if (session == null || session.Closed) return;
            try
            {
                CommitAndContinue(session);
                using (var command = session.Connection.CreateCommand())
                {
                    command.Transaction = session.Transaction;
                    command.CommandText = "UPDATE runs SET ended_at_utc=@ended_at_utc, status=@status, message=@message, record_count=@record_count WHERE run_id=@run_id;";
                    Add(command, "@ended_at_utc", DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture));
                    Add(command, "@status", status);
                    Add(command, "@message", message);
                    Add(command, "@record_count", session.RecordCount);
                    Add(command, "@run_id", session.RunId);
                    command.ExecuteNonQuery();
                }
                session.Transaction.Commit();
            }
            finally
            {
                session.Closed = true;
                DisposeInsertCommands(session);
                try { session.Transaction.Dispose(); } catch { }
                try { session.Connection.Dispose(); } catch { }
            }
        }

        internal AgentHistoryDeleteResponse DeleteAll()
        {
            EnsureSchema();
            lock (_schemaSync)
            using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;"))
            {
                connection.Open();
                long runCount = CountRows(connection, "runs");
                long imageCount = CountRows(connection, "images");
                long toolCount = CountRows(connection, "tool_results");
                using (var transaction = connection.BeginTransaction())
                using (var command = connection.CreateCommand())
                {
                    command.Transaction = transaction;
                    command.CommandText = @"DELETE FROM runtime_log;
DELETE FROM tool_results;
DELETE FROM images;
DELETE FROM runs;
DELETE FROM sqlite_sequence WHERE name IN ('images','tool_results');";
                    command.ExecuteNonQuery();
                    transaction.Commit();
                }
                return new AgentHistoryDeleteResponse
                {
                    ok = true,
                    databasePath = _databasePath,
                    deletedRuns = runCount,
                    deletedImages = imageCount,
                    deletedToolResults = toolCount
                };
            }
        }

        internal void DiscardFailedImport(RunStoreSession session)
        {
            if (session == null) return;
            Complete(session, "failed", "CSV 저장 실패: 이 작업에서 입력한 행을 취소합니다.");
            using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;"))
            {
                connection.Open();
                using (var transaction = connection.BeginTransaction())
                using (var command = connection.CreateCommand())
                {
                    command.Transaction = transaction;
                    command.CommandText = "DELETE FROM tool_results WHERE run_id=@run_id; DELETE FROM images WHERE run_id=@run_id; UPDATE runs SET record_count=0 WHERE run_id=@run_id;";
                    Add(command, "@run_id", session.RunId);
                    command.ExecuteNonQuery();
                    transaction.Commit();
                }
            }
        }

        private static long CountRows(SQLiteConnection connection, string tableName)
        {
            using (var command = connection.CreateCommand())
            {
                command.CommandText = "SELECT COUNT(*) FROM " + tableName + ";";
                return Convert.ToInt64(command.ExecuteScalar(), CultureInfo.InvariantCulture);
            }
        }

        private void Append(RunStoreSession session, HistoryRecordValue record)
        {
            if (session == null || session.Closed) throw new InvalidOperationException("닫힌 SQLite 기록 세션입니다.");
            NamingParseResult parsed = null;
            try
            {
                if (session.NamingProfile != null && !string.IsNullOrWhiteSpace(record.FullPath))
                    parsed = NamingProfileParser.Parse(session.NamingProfile, record.FullPath);
            }
            catch { }
            string cellId = FirstNonEmpty(parsed == null ? "" : parsed.cellId, record.CellId);
            string captureTimestamp = FirstNonEmpty(record.CaptureTimestamp, parsed == null ? "" : (parsed.captureTimestamp ?? ""));
            long imageId;
            {
                var command=session.ImageInsert??(session.ImageInsert=session.Connection.CreateCommand());
                command.Transaction = session.Transaction;
                if(string.IsNullOrEmpty(command.CommandText))command.CommandText = @"INSERT INTO images (run_id, sequence_no, source_file_name, source_row_number, full_path, processed_path, cell_id, position_key, workspace_type, workspace_name, workspace_key, total_result, judgement, capture_timestamp, inspected_at_utc)
VALUES (@run_id, @sequence_no, @source_file_name, @source_row_number, @full_path, @processed_path, @cell_id, @position_key, @workspace_type, @workspace_name, @workspace_key, @total_result, @judgement, @capture_timestamp, @inspected_at_utc);
SELECT last_insert_rowid();";
                Bind(command, "@run_id", session.RunId);
                Bind(command, "@sequence_no", session.RecordCount + 1);
                Bind(command, "@source_file_name", record.SourceFileName);
                Bind(command, "@source_row_number", record.SourceRowNumber);
                Bind(command, "@full_path", record.FullPath);
                Bind(command, "@processed_path", record.ProcessedPath);
                Bind(command, "@cell_id", cellId);
                Bind(command, "@position_key", record.Position);
                Bind(command, "@workspace_type", record.WorkspaceType);
                Bind(command, "@workspace_name", record.WorkspaceName);
                Bind(command, "@workspace_key", record.WorkspaceKey);
                Bind(command, "@total_result", record.TotalResult);
                Bind(command, "@judgement", record.Judgement);
                Bind(command, "@capture_timestamp", captureTimestamp);
                Bind(command, "@inspected_at_utc", DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture));
                imageId = Convert.ToInt64(command.ExecuteScalar(), CultureInfo.InvariantCulture);
            }
            foreach (HistoryToolValue tool in record.Tools ?? new List<HistoryToolValue>())
            {
                if (tool == null || string.IsNullOrWhiteSpace(tool.Tool)) continue;
                {
                    var command=session.ToolInsert??(session.ToolInsert=session.Connection.CreateCommand());
                    command.Transaction = session.Transaction;
                    if(string.IsNullOrEmpty(command.CommandText))command.CommandText = "INSERT INTO tool_results (run_id, image_id, tool_name, result, score, overlay_path) VALUES (@run_id, @image_id, @tool_name, @result, @score, @overlay_path);";
                    Bind(command, "@run_id", session.RunId);
                    Bind(command, "@image_id", imageId);
                    Bind(command, "@tool_name", tool.Tool);
                    Bind(command, "@result", tool.Result);
                    Bind(command, "@score", tool.Score.HasValue ? (object)tool.Score.Value : DBNull.Value);
                    Bind(command, "@overlay_path", tool.OverlayPath);
                    command.ExecuteNonQuery();
                }
            }
            session.RecordCount++;
            session.PendingCount++;
            if (session.PendingCount >= CommitBatchSize) CommitAndContinue(session);
        }

        // 조회는 SQLite 안에서 필터링/집계한 뒤 한 페이지의 이미지 행만 반환한다.
        // 따라서 이력 수가 수십만 건이어도 브라우저에 전체 이력이나 파일 경로를 적재하지 않는다.
        internal AgentHistorySearchResponse Search(AgentHistorySearchRequest request)
        {
            request = request ?? new AgentHistorySearchRequest();
            EnsureSchema();
            int page = Math.Max(1, request.page);
            int pageSize = Math.Max(10, Math.Min(100, request.pageSize <= 0 ? 50 : request.pageSize));
            var response = new AgentHistorySearchResponse
            {
                ok = true,
                page = page,
                pageSize = pageSize,
                databasePath = DatabasePath
            };

            using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;Read Only=False;"))
            {
                connection.Open();
                if(PositionAliases.Active(request.positionDefinitions))PositionAliases.CreateView(connection,"main","images",request.positionDefinitions);
                PrepareCellIdFilter(connection, request);
                PopulateFilterOptions(connection, response, request);
                using (var command = connection.CreateCommand())
                {
                    string where = BuildSearchWhere(command, request);
                    command.CommandText = BuildDeduplicatedHistoryCte(where) + @"
SELECT COUNT(*),
SUM(CASE WHEN UPPER(IFNULL(d.total_result,''))='NG' THEN 1 ELSE 0 END),
COUNT(*)
FROM deduped_images d;";
                    using (SQLiteDataReader reader = command.ExecuteReader())
                    {
                        if (reader.Read())
                        {
                            response.totalCount = ReadLong(reader, 0);
                            response.ngCount = ReadLong(reader, 1);
                            response.uniqueCellCount = ReadLong(reader, 2);
                        }
                    }
                }

                using (var command = connection.CreateCommand())
                {
                    string where = BuildSearchWhere(command, request);
                    string day = "substr(COALESCE(NULLIF(d.capture_timestamp,''), d.inspected_at_utc),1,10)";
                    command.CommandText = BuildDeduplicatedHistoryCte(where) + @"
SELECT " + day + @" AS day_text, COUNT(*) AS total_count,
SUM(CASE WHEN UPPER(IFNULL(d.total_result,''))='NG' THEN 1 ELSE 0 END) AS ng_count
FROM deduped_images d
GROUP BY " + day + @"
ORDER BY day_text DESC LIMIT 730;";
                    using (SQLiteDataReader reader = command.ExecuteReader())
                    {
                        while (reader.Read())
                        {
                            long total = ReadLong(reader, 1);
                            long ng = ReadLong(reader, 2);
                            response.daily.Add(new AgentHistoryDailySummary
                            {
                                date = ReadString(reader, 0),
                                total = total,
                                ng = ng,
                                ngRate = total == 0 ? 0 : (double)ng / total
                            });
                        }
                    }
                    response.daily.Reverse();
                }

                var records = new Dictionary<long, AgentHistoryImageRecord>();
                using (var command = connection.CreateCommand())
                {
                    string where = BuildSearchWhere(command, request);
                    command.CommandText = BuildDeduplicatedHistoryCte(where) + @"
SELECT d.image_id, d.run_id, d.source_file_name, d.source_row_number, d.full_path, d.processed_path,
 d.cell_id, d.position_key, d.workspace_type, d.workspace_name, d.workspace_key,
 d.total_result, d.judgement, d.capture_timestamp, d.inspected_at_utc
FROM deduped_images d
ORDER BY COALESCE(NULLIF(d.capture_timestamp,''), d.inspected_at_utc) DESC, d.image_id DESC
LIMIT @limit OFFSET @offset;";
                    Add(command, "@limit", pageSize);
                    Add(command, "@offset", (long)(page - 1) * pageSize);
                    using (SQLiteDataReader reader = command.ExecuteReader())
                    {
                        while (reader.Read())
                        {
                            var item = new AgentHistoryImageRecord
                            {
                                imageId = ReadLong(reader, 0),
                                runId = ReadString(reader, 1),
                                sourceFileName = ReadString(reader, 2),
                                sourceRowNumber = Convert.ToInt32(ReadLong(reader, 3)),
                                fullPath = ReadString(reader, 4),
                                processedPath = ReadString(reader, 5),
                                cellId = ReadString(reader, 6),
                                position = ReadString(reader, 7),
                                workspaceType = ReadString(reader, 8),
                                workspaceName = ReadString(reader, 9),
                                workspaceKey = ReadString(reader, 10),
                                totalResult = ReadString(reader, 11),
                                judgement = ReadString(reader, 12),
                                captureTimestamp = ReadString(reader, 13),
                                inspectedAtUtc = ReadString(reader, 14)
                            };
                            records[item.imageId] = item;
                            response.items.Add(item);
                        }
                    }
                }

                if (records.Count > 0)
                {
                    using (var command = connection.CreateCommand())
                    {
                        var names = new List<string>();
                        int index = 0;
                        foreach (long imageId in records.Keys)
                        {
                            string name = "@image" + index++;
                            names.Add(name);
                            Add(command, name, imageId);
                        }
                        command.CommandText = "SELECT image_id, tool_name, result, score, overlay_path FROM tool_results WHERE image_id IN (" + string.Join(",", names) + ") ORDER BY tool_name;";
                        using (SQLiteDataReader reader = command.ExecuteReader())
                        {
                            while (reader.Read())
                            {
                                long imageId = ReadLong(reader, 0);
                                AgentHistoryImageRecord item;
                                if (!records.TryGetValue(imageId, out item)) continue;
                                item.tools.Add(new AgentHistoryToolResultRequest
                                {
                                    tool = ReadString(reader, 1),
                                    result = ReadString(reader, 2),
                                    score = reader.IsDBNull(3) ? (double?)null : Convert.ToDouble(reader.GetValue(3), CultureInfo.InvariantCulture),
                                    overlayPath = ReadString(reader, 4)
                                });
                            }
                        }
                    }
                }
            }
            return response;
        }

        // 실시간 SSE는 브라우저 새로고침이나 순간적인 연결 끊김 때 일부 배치를 놓칠 수 있다.
        // 완료된 한 실행의 원본 행을 순서대로 다시 읽어 화면 집계를 정확히 맞춘다.
        internal SimulationResultPage ReadSimulationResultPage(string runId, long afterImageId, int requestedPageSize)
        {
            EnsureSchema();
            int pageSize = Math.Max(10, Math.Min(1000, requestedPageSize <= 0 ? 500 : requestedPageSize));
            var response = new SimulationResultPage { ok = true, runId = runId ?? "", nextImageId = Math.Max(0, afterImageId) };
            using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;Read Only=False;"))
            {
                connection.Open();
                using (var count = connection.CreateCommand())
                {
                    count.CommandText = "SELECT COUNT(*) FROM images WHERE run_id=@run_id;";
                    Add(count, "@run_id", runId);
                    response.totalCount = Convert.ToInt64(count.ExecuteScalar(), CultureInfo.InvariantCulture);
                }

                var recordsByImageId = new Dictionary<long, LiveAnalysisRecord>();
                using (var command = connection.CreateCommand())
                {
                    command.CommandText = @"SELECT image_id, source_file_name, full_path, processed_path, cell_id, position_key,
 total_result, judgement, capture_timestamp, workspace_type, workspace_name, workspace_key
FROM images WHERE run_id=@run_id AND image_id>@after_image_id
ORDER BY image_id ASC LIMIT @limit;";
                    Add(command, "@run_id", runId);
                    Add(command, "@after_image_id", Math.Max(0, afterImageId));
                    Add(command, "@limit", pageSize + 1);
                    using (SQLiteDataReader reader = command.ExecuteReader())
                    {
                        while (reader.Read())
                        {
                            long imageId = ReadLong(reader, 0);
                            var record = new LiveAnalysisRecord
                            {
                                FileName = ReadString(reader, 1),
                                FullPath = ReadString(reader, 2),
                                ProcessingPath = ReadString(reader, 3),
                                CellId = ReadString(reader, 4),
                                Position = ReadString(reader, 5),
                                TotalResult = ReadString(reader, 6),
                                Judgement = ReadString(reader, 7),
                                CaptureTimestamp = ReadString(reader, 8),
                                WorkspaceType = ReadString(reader, 9), WorkspaceName = ReadString(reader, 10), WorkspaceKey = ReadString(reader, 11)
                            };
                            recordsByImageId[imageId] = record;
                            response.records.Add(record);
                            response.nextImageId = imageId;
                        }
                    }
                }
                if (response.records.Count > pageSize)
                {
                    response.hasMore = true;
                    long overflowImageId = recordsByImageId.Keys.Max();
                    recordsByImageId.Remove(overflowImageId);
                    response.records.RemoveAt(response.records.Count - 1);
                    response.nextImageId = recordsByImageId.Count == 0 ? Math.Max(0, afterImageId) : recordsByImageId.Keys.Max();
                }

                if (recordsByImageId.Count > 0)
                {
                    using (var command = connection.CreateCommand())
                    {
                        var names = new List<string>();
                        int index = 0;
                        foreach (long imageId in recordsByImageId.Keys)
                        {
                            string name = "@image" + index++;
                            names.Add(name);
                            Add(command, name, imageId);
                        }
                        command.CommandText = "SELECT image_id, tool_name, result, score, overlay_path FROM tool_results WHERE run_id=@run_id AND image_id IN (" + string.Join(",", names) + ") ORDER BY tool_result_id;";
                        Add(command, "@run_id", runId);
                        using (SQLiteDataReader reader = command.ExecuteReader())
                        {
                            while (reader.Read())
                            {
                                LiveAnalysisRecord record;
                                if (!recordsByImageId.TryGetValue(ReadLong(reader, 0), out record)) continue;
                                string toolName = ReadString(reader, 1);
                                if (string.IsNullOrWhiteSpace(toolName)) continue;
                                record.Tools[toolName] = new LiveToolResult
                                {
                                    Tool = toolName,
                                    Result = ReadString(reader, 2),
                                    Score = reader.IsDBNull(3) ? (double?)null : Convert.ToDouble(reader.GetValue(3), CultureInfo.InvariantCulture),
                                    OverlayPath = ReadString(reader, 4)
                                };
                            }
                        }
                    }
                }
            }
            return response;
        }

        internal void Flush(RunStoreSession session)
        {
            if (session == null || session.Closed || session.PendingCount <= 0) return;
            CommitAndContinue(session);
        }

        // 원본 Run 이력은 추적 가능하도록 보존한다. 화면 조회/집계에서는 같은 날짜의
        // Cell ID + Position + Workspace를 하나의 검사 대상으로 보고 가장 마지막에 기록된 결과만 남긴다.
        // 날짜가 다르면 별도 검사 건이며, Cell ID나 Position이 없는 행은 중복 제거하지 않는다.
        private static string BuildDeduplicatedHistoryCte(string where)
        {
            return @"WITH filtered_images AS (
    SELECT i.* FROM images i WHERE " + where + @"
), ranked_images AS (
    SELECT f.*,
      CASE WHEN TRIM(IFNULL(f.cell_id,''))='' OR TRIM(IFNULL(f.position_key,''))='' THEN 1
           ELSE ROW_NUMBER() OVER (
             PARTITION BY UPPER(IFNULL(f.cell_id,'')), UPPER(IFNULL(f.position_key,'')), UPPER(IFNULL(f.workspace_key,'')),
               SUBSTR(COALESCE(NULLIF(f.capture_timestamp,''), f.inspected_at_utc),1,10)
             ORDER BY IFNULL(f.inspected_at_utc,'') DESC, f.image_id DESC
           ) END AS vq_history_rank
    FROM filtered_images f
), deduped_images AS (
    SELECT * FROM ranked_images WHERE vq_history_rank=1
)";
        }

        private static string PositionSelection(SQLiteCommand command, List<string> positions)
        {
            if (positions == null) return "1=1";
            if (positions.Count > 1000) throw new ArgumentException("Position은 최대 1,000개입니다.");
            if (positions.Count == 0) return "0=1";
            var names = new List<string>();
            for (int i=0;i<positions.Count;i++) { string name="@selectedPosition"+i; names.Add(name); Add(command,name,positions[i]??""); }
            return "i.position_key IN ("+string.Join(",",names)+")";
        }

        // Uses the same filter-before-deduplication contract as Search; streams one image at a time.
        internal object ExportSearch(AgentHistorySearchRequest request, string outputDirectory, long maxRows, bool splitByDate, CancellationToken cancellation,string exportName=null,Action<string,string> image=null)
        {
            EnsureSchema();
            string root=Path.GetFullPath(outputDirectory);
            if(!Directory.Exists(root))throw new DirectoryNotFoundException(root);
            string token=Guid.NewGuid().ToString("N"),stage=Path.Combine(root,".VisionQC-export-"+token);
            Directory.CreateDirectory(stage);var published=new List<string>();long count=0;
            try
            {
                using(var connection=new SQLiteConnection("Data Source="+_databasePath+";Version=3;Read Only=False;"))
                {
                    connection.Open();if(PositionAliases.Active(request.positionDefinitions))PositionAliases.CreateView(connection,"main","images",request.positionDefinitions);PrepareCellIdFilter(connection,request);
                    var tools=ReadDistinctStrings(connection,"SELECT DISTINCT tool_name FROM tool_results ORDER BY tool_name");
                    var headers=new List<string>{"Date","Time","Cell ID","Position","Total_result","FullPath","ProcessedPath","WorkspaceType","WorkspaceName","WorkspaceKey","Source_File","Source_Row"};
                    foreach(string tool in tools)headers.AddRange(new[]{tool+"_result",tool+"_score"});
                    var indexes=tools.Select((name,index)=>new{name,index}).ToDictionary(x=>x.name,x=>12+x.index*2);
                    using(var writer=new PartitionedCsvWriter(Path.Combine(stage,(exportName??ExportLabel.Name("History",request.position,request.tool,request.fromDate,request.toDate))+".csv"),maxRows,splitByDate))
                    using(var command=connection.CreateCommand())
                    using(cancellation.Register(()=>command.Cancel()))
                    {
                        command.CommandText=BuildDeduplicatedHistoryCte(BuildSearchWhere(command,request))+@"
SELECT d.image_id,COALESCE(NULLIF(d.capture_timestamp,''),d.inspected_at_utc),d.cell_id,d.position_key,d.total_result,d.full_path,d.processed_path,d.workspace_type,d.workspace_name,d.workspace_key,d.source_file_name,d.source_row_number,t.tool_name,t.result,t.score
FROM deduped_images d LEFT JOIN tool_results t ON t.image_id=d.image_id ORDER BY d.image_id,t.tool_name";
                        writer.WriteLine(ResultCsv.WriteRecord(headers));
                        using(var reader=command.ExecuteReader())
                        {
                            long last=-1;string[] values=null;
                            Action flush=()=>{if(values!=null){writer.WriteLine(ResultCsv.WriteRecord(values));count++;image?.Invoke(values[5],values[3]);}};
                            while(reader.Read())
                            {
                                cancellation.ThrowIfCancellationRequested();long id=ReadLong(reader,0);
                                if(id!=last){flush();values=new string[headers.Count];var stamp=ResultCsv.SplitCaptureTimestamp(ReadString(reader,1));values[0]=stamp[0];values[1]=stamp[1];for(int i=2;i<12;i++)values[i]=ReadString(reader,i);last=id;}
                                if(!reader.IsDBNull(12)){int index=indexes[ReadString(reader,12)];values[index]=ReadString(reader,13);values[index+1]=reader.IsDBNull(14)?"":Convert.ToDouble(reader[14]).ToString("R",CultureInfo.InvariantCulture);}
                            }
                            flush();
                        }
                    }
                }
                foreach(string file in Directory.GetFiles(stage)){cancellation.ThrowIfCancellationRequested();string target=Path.Combine(root,Path.GetFileName(file));File.Move(file,target);published.Add(target);}
                return new {count,files=published.Where(p=>p.EndsWith(".csv",StringComparison.OrdinalIgnoreCase)).ToArray()};
            }
            catch{foreach(string file in published)File.Delete(file);throw;}
            finally{Directory.Delete(stage,true);}
        }

        private static string BuildSearchWhere(SQLiteCommand command, AgentHistorySearchRequest request)
        {
            var conditions = new List<string> { "NOT EXISTS (SELECT 1 FROM runs import_run WHERE import_run.run_id=i.run_id AND import_run.source_type IN ('csv-file-stream','csv-import') AND import_run.status<>'completed')" };
            conditions.Add(PositionSelection(command, request.positions));
            string fromDate = NormalizeDate(request.fromDate);
            string toDate = NormalizeDate(request.toDate);
            string dateExpression = "substr(COALESCE(NULLIF(i.capture_timestamp,''), i.inspected_at_utc),1,10)";
            if (!string.IsNullOrWhiteSpace(fromDate)) { conditions.Add(dateExpression + " >= @fromDate"); Add(command, "@fromDate", fromDate); }
            if (!string.IsNullOrWhiteSpace(toDate)) { conditions.Add(dateExpression + " <= @toDate"); Add(command, "@toDate", toDate); }
            if (request.cellIds != null && request.cellIds.Any(x => !string.IsNullOrWhiteSpace(x))) conditions.Add("EXISTS (SELECT 1 FROM temp_history_cell_ids ids WHERE ids.cell_id=UPPER(TRIM(IFNULL(i.cell_id,''))))");
            else if (!string.IsNullOrWhiteSpace(request.cellId)) { conditions.Add("UPPER(IFNULL(i.cell_id,'')) LIKE @cellId"); Add(command, "@cellId", "%" + request.cellId.Trim().ToUpperInvariant() + "%"); }
            if (!string.IsNullOrWhiteSpace(request.position)) { conditions.Add("i.position_key = @position"); Add(command, "@position", request.position.Trim()); }
            if (!string.IsNullOrWhiteSpace(request.workspaceType)) { conditions.Add("LOWER(IFNULL(i.workspace_type,'')) = @workspaceType"); Add(command, "@workspaceType", request.workspaceType.Trim().ToLowerInvariant()); }
            if (!string.IsNullOrWhiteSpace(request.workspaceKey)) { conditions.Add("i.workspace_key = @workspaceKey"); Add(command, "@workspaceKey", request.workspaceKey.Trim()); }
            if (!string.IsNullOrWhiteSpace(request.totalResult)) { conditions.Add("UPPER(IFNULL(i.total_result,'')) = @totalResult"); Add(command, "@totalResult", request.totalResult.Trim().ToUpperInvariant()); }
            if (!string.IsNullOrWhiteSpace(request.fullPath)) { conditions.Add("LOWER(IFNULL(i.full_path,'')) = @fullPath"); Add(command, "@fullPath", request.fullPath.Trim().ToLowerInvariant()); }
            var sourceTypes = (request.sourceTypes ?? new List<string>()).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (sourceTypes.Count > 0)
            {
                var names = new List<string>();
                for (int index = 0; index < sourceTypes.Count; index++)
                {
                    string name = "@sourceType" + index;
                    names.Add(name);
                    Add(command, name, sourceTypes[index]);
                }
                conditions.Add("EXISTS (SELECT 1 FROM runs r WHERE r.run_id=i.run_id AND r.source_type IN (" + string.Join(",", names) + "))");
            }
            if (!string.IsNullOrWhiteSpace(request.sourceName))
            {
                conditions.Add("EXISTS (SELECT 1 FROM runs r WHERE r.run_id=i.run_id AND IFNULL(r.source_name,'') LIKE @sourceName)");
                Add(command, "@sourceName", "%" + request.sourceName.Trim() + "%");
            }
            if (!string.IsNullOrWhiteSpace(request.tool) || !string.IsNullOrWhiteSpace(request.toolResult))
            {
                var toolWhere = new List<string> { "tr.image_id=i.image_id" };
                if (!string.IsNullOrWhiteSpace(request.tool)) { toolWhere.Add("tr.tool_name=@tool"); Add(command, "@tool", request.tool.Trim()); }
                if (!string.IsNullOrWhiteSpace(request.toolResult)) { toolWhere.Add("UPPER(IFNULL(tr.result,''))=@toolResult"); Add(command, "@toolResult", request.toolResult.Trim().ToUpperInvariant()); }
                conditions.Add("EXISTS (SELECT 1 FROM tool_results tr WHERE " + string.Join(" AND ", toolWhere) + ")");
            }
            return string.Join(" AND ", conditions);
        }

        private static void PrepareCellIdFilter(SQLiteConnection connection, AgentHistorySearchRequest request)
        {
            using (var command = connection.CreateCommand())
            {
                command.CommandText = "CREATE TEMP TABLE IF NOT EXISTS temp_history_cell_ids (cell_id TEXT PRIMARY KEY); DELETE FROM temp_history_cell_ids;";
                command.ExecuteNonQuery();
            }
            var ids = (request.cellIds ?? new List<string>())
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Select(x => x.Trim().ToUpperInvariant())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Take(10000)
                .ToList();
            if (ids.Count == 0) return;
            using (var transaction = connection.BeginTransaction())
            using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText = "INSERT OR IGNORE INTO temp_history_cell_ids (cell_id) VALUES (@cell_id);";
                var parameter = command.Parameters.Add("@cell_id", System.Data.DbType.String);
                foreach (string id in ids) { parameter.Value = id; command.ExecuteNonQuery(); }
                transaction.Commit();
            }
        }

        private static void PopulateFilterOptions(SQLiteConnection connection, AgentHistorySearchResponse response, AgentHistorySearchRequest request)
        {
            // Hierarchy: Position -> mode -> Workspace -> Tool. Keep parent choices available.
            response.filterOptions.positions = ReadDistinctStrings(connection, "SELECT DISTINCT position_key FROM images WHERE TRIM(IFNULL(position_key,''))<>'' ORDER BY position_key;");
            using (var command = connection.CreateCommand())
            {
                Add(command, "@position", request.position ?? "");
                Add(command, "@type", request.workspaceType ?? "");
                Add(command, "@workspace", request.workspaceKey ?? "");
                string position = "(@position='' OR i.position_key=@position) AND " + PositionSelection(command, request.positions);
                string type = " AND (@type='' OR i.workspace_type=@type)";
                string workspace = " AND (@workspace='' OR i.workspace_key=@workspace)";
                command.CommandText = "SELECT DISTINCT workspace_type FROM images i WHERE " + position + " AND TRIM(IFNULL(workspace_type,''))<>'' ORDER BY workspace_type";
                using (var reader = command.ExecuteReader()) while (reader.Read()) response.filterOptions.workspaceTypes.Add(ReadString(reader, 0));
                command.CommandText = "SELECT workspace_key,MAX(workspace_type),MAX(workspace_name) FROM images i WHERE " + position + type + " AND TRIM(IFNULL(workspace_key,''))<>'' GROUP BY workspace_key ORDER BY MAX(workspace_type),MAX(workspace_name)";
                using (var reader = command.ExecuteReader()) while (reader.Read())
                    response.filterOptions.workspaces.Add(new AgentHistoryWorkspaceOption { value=ReadString(reader,0), workspaceType=ReadString(reader,1), label=string.Join(" · ", new[] {ReadString(reader,1),ReadString(reader,2)}.Where(x=>!string.IsNullOrWhiteSpace(x))) });
                command.CommandText = "SELECT DISTINCT t.tool_name FROM tool_results t JOIN images i ON i.image_id=t.image_id WHERE " + position + type + workspace + " AND TRIM(IFNULL(t.tool_name,''))<>'' ORDER BY t.tool_name";
                using (var reader = command.ExecuteReader()) while (reader.Read()) response.filterOptions.tools.Add(ReadString(reader,0));
            }
        }

        private static List<string> ReadDistinctStrings(SQLiteConnection connection, string sql)
        {
            var values = new List<string>();
            using (var command = connection.CreateCommand())
            {
                command.CommandText = sql;
                using (SQLiteDataReader reader = command.ExecuteReader())
                    while (reader.Read()) values.Add(ReadString(reader, 0));
            }
            return values;
        }

        private static string NormalizeDate(string value)
        {
            string text = (value ?? "").Trim();
            if (text.Length >= 10) text = text.Substring(0, 10);
            DateTime parsed;
            return DateTime.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out parsed)
                ? parsed.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "";
        }

        private static long ReadLong(SQLiteDataReader reader, int ordinal)
        {
            return reader.IsDBNull(ordinal) ? 0L : Convert.ToInt64(reader.GetValue(ordinal), CultureInfo.InvariantCulture);
        }

        private static string ReadString(SQLiteDataReader reader, int ordinal)
        {
            return reader.IsDBNull(ordinal) ? "" : Convert.ToString(reader.GetValue(ordinal), CultureInfo.InvariantCulture) ?? "";
        }

        private void EnsureSchema()
        {
            lock (_schemaSync)
            {
                if (_schemaReady) return;
                string directory = Path.GetDirectoryName(_databasePath);
                if (!string.IsNullOrWhiteSpace(directory)) Directory.CreateDirectory(directory);
                using (var connection = new SQLiteConnection("Data Source=" + _databasePath + ";Version=3;Foreign Keys=True;"))
                {
                    connection.Open();
                    using (var command = connection.CreateCommand())
                    {
                        command.CommandText = @"PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS schema_info (schema_version INTEGER NOT NULL);
INSERT INTO schema_info (schema_version) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM schema_info);
CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY, source_type TEXT NOT NULL, mode TEXT, source_name TEXT, started_at_utc TEXT NOT NULL, ended_at_utc TEXT,
  status TEXT NOT NULL, message TEXT, record_count INTEGER NOT NULL DEFAULT 0, agent_version TEXT, web_version TEXT,
  output_root TEXT, config_json TEXT, naming_profile_json TEXT
);
CREATE TABLE IF NOT EXISTS runtime_log (
  run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
  row_no INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(run_id,row_no)
);
CREATE TABLE IF NOT EXISTS images (
  image_id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, sequence_no INTEGER NOT NULL, source_file_name TEXT,
  source_row_number INTEGER NOT NULL DEFAULT 0, full_path TEXT, processed_path TEXT, cell_id TEXT, position_key TEXT, total_result TEXT,
  judgement TEXT, capture_timestamp TEXT, inspected_at_utc TEXT NOT NULL,
  FOREIGN KEY(run_id) REFERENCES runs(run_id)
);
CREATE TABLE IF NOT EXISTS tool_results (
  tool_result_id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, image_id INTEGER NOT NULL, tool_name TEXT NOT NULL,
  result TEXT, score REAL, overlay_path TEXT,
  FOREIGN KEY(run_id) REFERENCES runs(run_id), FOREIGN KEY(image_id) REFERENCES images(image_id)
);
CREATE INDEX IF NOT EXISTS idx_images_run_image ON images(run_id,image_id);
CREATE INDEX IF NOT EXISTS idx_tool_results_image ON tool_results(image_id);
CREATE INDEX IF NOT EXISTS idx_tool_results_score_page ON tool_results(run_id,tool_name,score);
CREATE INDEX IF NOT EXISTS idx_images_run_sequence ON images(run_id, sequence_no);
CREATE INDEX IF NOT EXISTS idx_images_cell_capture ON images(cell_id, capture_timestamp);
CREATE INDEX IF NOT EXISTS idx_images_full_path ON images(full_path);
CREATE INDEX IF NOT EXISTS idx_images_capture_result ON images(capture_timestamp, total_result);
CREATE INDEX IF NOT EXISTS idx_tool_results_run_tool ON tool_results(run_id, tool_name);";
                        command.ExecuteNonQuery();                    }
                    EnsureColumn(connection, "images", "processed_path", "TEXT");
                    EnsureColumn(connection, "images", "workspace_type", "TEXT");
                    EnsureColumn(connection, "images", "workspace_name", "TEXT");
                    EnsureColumn(connection, "images", "workspace_key", "TEXT");
                    using (var command = connection.CreateCommand())
                    {
                        command.CommandText = @"CREATE INDEX IF NOT EXISTS idx_images_processed_path ON images(processed_path);
CREATE INDEX IF NOT EXISTS idx_images_position_alias ON images(position_key);
CREATE INDEX IF NOT EXISTS idx_images_workspace ON images(workspace_type, workspace_key, position_key);
CREATE INDEX IF NOT EXISTS idx_images_history_dedupe ON images(cell_id, position_key, workspace_key, inspected_at_utc, image_id);
CREATE INDEX IF NOT EXISTS idx_images_history_dedupe_date ON images(cell_id, position_key, workspace_key, capture_timestamp, inspected_at_utc, image_id);
UPDATE images SET workspace_type=LOWER(IFNULL((SELECT r.mode FROM runs r WHERE r.run_id=images.run_id),''))
WHERE TRIM(IFNULL(workspace_type,''))='' AND EXISTS (SELECT 1 FROM runs r WHERE r.run_id=images.run_id AND TRIM(IFNULL(r.mode,''))<>'');
UPDATE schema_info SET schema_version = CASE WHEN schema_version < 5 THEN 5 ELSE schema_version END;";
                        command.ExecuteNonQuery();
                    }
                }
                _schemaReady = true;
            }
        }

        private static void EnsureColumn(SQLiteConnection connection, string tableName, string columnName, string columnDefinition)
        {
            bool exists = false;
            using (var command = connection.CreateCommand())
            {
                command.CommandText = "PRAGMA table_info(" + tableName + ");";
                using (SQLiteDataReader reader = command.ExecuteReader())
                    while (reader.Read()) if (string.Equals(ReadString(reader, 1), columnName, StringComparison.OrdinalIgnoreCase)) { exists = true; break; }
            }
            if (exists) return;
            using (var command = connection.CreateCommand())
            {
                command.CommandText = "ALTER TABLE " + tableName + " ADD COLUMN " + columnName + " " + columnDefinition + ";";
                command.ExecuteNonQuery();
            }
        }

        private static void CommitAndContinue(RunStoreSession session)
        {
            if (session.Transaction != null) {session.Transaction.Commit();session.Transaction.Dispose();}
            session.Transaction = session.Connection.BeginTransaction();
            session.PendingCount = 0;
        }

        private static void Add(SQLiteCommand command, string name, object value)
        {
            command.Parameters.AddWithValue(name, value ?? "");
        }

        private static void Bind(SQLiteCommand command,string name,object value)
        {if(command.Parameters.Contains(name))command.Parameters[name].Value=value??"";else Add(command,name,value);}

        private static void DisposeInsertCommands(RunStoreSession session)
        {try{session.ImageInsert?.Dispose();}catch{}try{session.ToolInsert?.Dispose();}catch{}session.ImageInsert=null;session.ToolInsert=null;}

        private static string FirstNonEmpty(params string[] values)
        {
            foreach (string value in values) if (!string.IsNullOrWhiteSpace(value)) return value.Trim();
            return "";
        }

        private static HistoryWorkspaceValue ResolveWorkspace(RunStoreSession session, string position)
        {
            HistoryWorkspaceValue value;
            if (session != null && !string.IsNullOrWhiteSpace(position) && session.WorkspacesByPosition != null && session.WorkspacesByPosition.TryGetValue(position.Trim(), out value) && value != null)
                return value;
            return new HistoryWorkspaceValue
            {
                Type = session == null ? "" : session.WorkspaceType,
                Name = session == null ? "" : session.WorkspaceName,
                Key = session == null ? "" : session.WorkspaceKey
            };
        }

        public void Dispose() { }

        internal sealed class RunStoreSession
        {
            internal string RunId;
            internal NamingProfile NamingProfile;
            internal string WorkspaceType;
            internal string WorkspaceName;
            internal string WorkspaceKey;
            internal Dictionary<string, HistoryWorkspaceValue> WorkspacesByPosition;
            internal SQLiteConnection Connection;
            internal SQLiteTransaction Transaction;
            internal SQLiteCommand ImageInsert,ToolInsert;
            internal int RecordCount;
            internal int PendingCount;
            internal bool Closed;
        }

        internal sealed class RunStoreStart
        {
            internal string SourceType;
            internal string Mode;
            internal string SourceName;
            internal string AgentVersion;
            internal string WebVersion;
            internal string OutputRoot;
            internal string ConfigJson;
            internal string NamingProfileJson;
            internal NamingProfile NamingProfile;
            internal string WorkspaceType;
            internal string WorkspaceName;
            internal string WorkspaceKey;
            internal Dictionary<string, HistoryWorkspaceValue> WorkspacesByPosition;
        }

        internal sealed class HistoryWorkspaceValue
        {
            internal string Type;
            internal string Name;
            internal string Key;
        }

        internal sealed class SimulationResultPage
        {
            public bool ok { get; set; }
            public string error { get; set; }
            public string runId { get; set; }
            public long totalCount { get; set; }
            public long nextImageId { get; set; }
            public bool hasMore { get; set; }
            public List<LiveAnalysisRecord> records { get; set; } = new List<LiveAnalysisRecord>();
        }

        private sealed class HistoryRecordValue
        {
            internal string SourceFileName;
            internal int SourceRowNumber;
            internal string FullPath;
            internal string ProcessedPath;
            internal string CellId;
            internal string Position;
            internal string WorkspaceType;
            internal string WorkspaceName;
            internal string WorkspaceKey;
            internal string TotalResult;
            internal string Judgement;
            internal string CaptureTimestamp;
            internal List<HistoryToolValue> Tools;
        }

        private sealed class HistoryToolValue
        {
            internal string Tool;
            internal string Result;
            internal double? Score;
            internal string OverlayPath;
        }
    }
}
