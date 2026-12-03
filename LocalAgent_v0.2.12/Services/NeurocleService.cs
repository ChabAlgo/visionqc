using System;
using System.CodeDom.Compiler;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Data.SQLite;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.CSharp;
using VisionQC.LocalAgent.Domain;
using VisionQC.LocalAgent.Persistence;

namespace VisionQC.LocalAgent.Services
{
    // Neuro-R never loads into the Agent process. Native termination cannot kill VPDL/HTTP.
    internal sealed class NeurocleService : IDisposable
    {
        internal sealed class Config
        {
            public string runtimeDirectory {get;set;} public string device {get;set;} = "gpu";
            public int deviceIndex {get;set;} public bool fp16 {get;set;} public bool thresholdFlag {get;set;} = true;
            public int channels {get;set;} = 3; public string outputRoot {get;set;} public long csvMaxRows {get;set;} = 1000000;
            public bool csvSplitByDate {get;set;} public string webVersion {get;set;}
            public NamingProfile namingProfile {get;set;} public List<string> exclusionFolderNames {get;set;}
            public List<Position> positions {get;set;} = new List<Position>();
        }
        internal sealed class Position
        {
            public string key {get;set;} public string name {get;set;} public List<string> imageRoots {get;set;}
            public List<Model> models {get;set;} = new List<Model>();
        }
        internal sealed class Model
        {
            public string id {get;set;} public string name {get;set;} public string path {get;set;}
            public List<int> okClasses {get;set;} = new List<int>(); public double scoreScale {get;set;} = 1;
            public double anomalyThreshold {get;set;} public bool policyConfirmed {get;set;}
        }
        internal sealed class ClassInfo {public int index {get;set;} public string name {get;set;}}
        internal sealed class FlowchartStageInfo
        {
            public int modelIndex {get;set;} public int okIndex {get;set;} public int defectIndex {get;set;}
            public string defectLabel {get;set;}
        }
        internal sealed class FlowchartPrediction
        {
            public int modelIndex {get;set;} public int predictedClass {get;set;} public string predictedLabel {get;set;}
            public double defectProbability {get;set;}
        }
        internal sealed class Metadata
        {public string id {get;set;} public string name {get;set;} public int modelType {get;set;} public string version {get;set;} public List<ClassInfo> classes {get;set;} public List<FlowchartStageInfo> flowchartStages {get;set;}}
        internal sealed class Prediction
        {public string id {get;set;} public string result {get;set;} public double score {get;set;} public double rawScore {get;set;} public int predictedClass {get;set;} public string predictedLabel {get;set;} public List<double> probabilities {get;set;} public List<FlowchartPrediction> flowchartStages {get;set;}}
        private sealed class Reply
        {public bool ok {get;set;} public string error {get;set;} public List<Metadata> models {get;set;} public List<Prediction> tools {get;set;}}
        private readonly object _sync=new object();
        private readonly string _root;
        private readonly JavaScriptSerializer _json=new JavaScriptSerializer {MaxJsonLength=8*1024*1024};
        private CancellationTokenSource _cancel;
        private Task _task;
        private Child _child;
        private bool _busy,_ready,_disposed,_savingHistory;
        private string _stage="idle",_error="",_signature="",_jobId="",_runId="",_database="",_historyDecision="";
        private long _processed,_total;
        private DateTime _started,_ended;
        private List<Metadata> _metadata=new List<Metadata>();
        private string[] _outputs=new string[0];
        internal NeurocleService(string dataRoot) {_root=Path.Combine(dataRoot,"neurocle");}
        internal bool IsBusy {get {lock(_sync)return _busy||_savingHistory;}}
        internal string ValidateLoad(string body)
        {try {var config=new JavaScriptSerializer().Deserialize<Config>(body);Validate(config,false);Signature(config);return null;}catch(Exception ex){return ex.Message;}}
        internal object Status()
        {
            lock(_sync)return new {ok=true,apiVersion=1,busy=_busy||_savingHistory,ready=_ready,stage=_stage,error=_error,jobId=_jobId,runId=_runId,
                processed=_processed,total=_total,models=_metadata,outputFiles=_outputs,historyDecision=_historyDecision,
                elapsedSeconds=_started==default(DateTime)?0:(((_busy?DateTime.UtcNow:_ended)-_started).TotalSeconds),
                suggestedSdkRoot=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"Neuro-R")};
        }
        internal object Begin(string body,bool simulate)
        {
            lock(_sync)
            {
                if(_disposed)return new {ok=false,error="Agent가 종료 중입니다."};
                if(_busy||_savingHistory)return new {ok=false,busy=true,error="뉴로클 작업이 진행 중입니다."};
                Config config;
                try {config=_json.Deserialize<Config>(body);Validate(config,simulate);}
                catch(Exception ex){return new {ok=false,error=ex.Message};}
                string signature;
                try {signature=Signature(config);}catch(Exception ex){return new {ok=false,error=ex.Message};}
                if(simulate && (!_ready||_child==null||signature!=_signature))return new {ok=false,error="현재 설정의 뉴로클 모델을 먼저 로드하세요."};
                if(!simulate){_ready=false;_metadata=new List<Metadata>();_signature="";}
                _busy=true;_error="";_jobId=Guid.NewGuid().ToString("N");_processed=0;_total=0;_started=DateTime.UtcNow;_ended=_started;
                if(simulate){_runId="";_database="";_historyDecision="";}
                _stage=simulate?"scanning":"compiling";
                _cancel?.Dispose();_cancel=new CancellationTokenSource();var token=_cancel.Token;
                _task=Task.Run(()=>
                {
                    try {if(simulate)Simulate(config,token);else Load(config,signature,token);}
                    catch(OperationCanceledException){lock(_sync)_stage="cancelled";CloseChild();}
                    catch(Exception ex){lock(_sync){_error=ex.Message;_stage="failed";}AgentDiagnostics.Write("NEUROCLE_ERROR",ex.ToString());CloseChild();}
                    finally {lock(_sync){_busy=false;_ended=DateTime.UtcNow;}}
                });
                return new {ok=true,jobId=_jobId,busy=true};
            }
        }
        internal object Stop() {lock(_sync){_cancel?.Cancel();return new {ok=true};}}
        internal object Unload()
        {lock(_sync){if(_busy)return new {ok=false,busy=true,error="뉴로클 작업이 진행 중입니다."};CloseChild();_stage="idle";return new {ok=true};}}
        internal object Bind(AnalysisService analysis,string body)
        {
            string path,run;lock(_sync){path=_database;run=_runId;}
            var request=_json.Deserialize<Dictionary<string,string>>(body??"{}");
            if(string.IsNullOrEmpty(run)||request==null||!request.ContainsKey("runId")||request["runId"]!=run)return new {ok=false,error="현재 뉴로클 실행 결과가 아닙니다."};
            return analysis.BindSource(path,run);
        }
        internal object SaveHistory(SqliteRunStore history,string body)
        {
            string database,run;
            lock(_sync)
            {
                var request=_json.Deserialize<Dictionary<string,string>>(body??"{}");
                if(_busy||_savingHistory||_stage!="completed"||request==null||!request.ContainsKey("runId")||request["runId"]!=_runId)return new {ok=false,error="완료된 현재 결과만 저장할 수 있습니다."};
                if(request.ContainsKey("decision")&&request["decision"]=="discard"){_historyDecision="discarded";return new {ok=true,runId=_runId,historyDecision=_historyDecision};}
                _savingHistory=true;database=_database;run=_runId;
            }
            try {history.CopyCompletedRunFrom(database,run);lock(_sync)_historyDecision="saved";return new {ok=true,runId=run,historyDecision="saved"};}
            finally {lock(_sync)_savingHistory=false;}
        }
        private void Load(Config config,string signature,CancellationToken token)
        {
            CloseChild();Directory.CreateDirectory(_root);
            string sdk=Path.GetFullPath(config.runtimeDirectory),lib=Path.Combine(sdk,"lib","Release");
            bool requiresFlowchart=config.positions.SelectMany(position=>position.models).Any(model=>IsFlowchart(model.path));
            string executable=BuildRunner(sdk,requiresFlowchart);
            token.ThrowIfCancellationRequested();
            var child=new Child(executable,lib);lock(_sync)_child=child;
            lock(_sync)_stage="loading";
            var reply=child.Exchange(new {command="load",device=config.device,deviceIndex=config.deviceIndex,thresholdFlag=config.thresholdFlag,fp16=config.fp16,
                models=config.positions.SelectMany(p=>p.models).ToArray()},TimeSpan.FromMinutes(20),token);
            if(reply.models==null||reply.models.Count!=config.positions.Sum(p=>p.models.Count))throw new InvalidDataException("뉴로클 모델 수가 요청과 다릅니다.");
            lock(_sync){_metadata=reply.models;_ready=true;_signature=signature;_stage="loaded";}
        }
        private string BuildRunner(string sdk,bool requiresFlowchart)
        {
            string binding=File.ReadAllText(Path.Combine(sdk,"csharp","nrt.cs")),source;
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("VisionQC.NeurocleRunner.cs"))
            {if(stream==null)throw new FileNotFoundException("뉴로클 연결 모듈이 없습니다. Agent를 업데이트하세요.");using(var reader=new StreamReader(stream))source=reader.ReadToEnd();}
            string variant=requiresFlowchart?"flowchart-v2\n":"predictor\n";
            string key;using(var sha=SHA256.Create())key=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(variant+source+binding))).Replace("-","");
            string directory=Path.Combine(_root,"sdk-cache",key),executable=Path.Combine(directory,"VisionQC.NeurocleRunner.exe");
            if(File.Exists(executable))return executable;
            Directory.CreateDirectory(directory);
            using(var provider=new CSharpCodeProvider())
            {
                var options=new CompilerParameters(new[]{"System.dll","System.Core.dll","System.Web.Extensions.dll"},executable,false)
                    {GenerateExecutable=true,GenerateInMemory=false,CompilerOptions="/platform:x64 /unsafe /optimize+",TempFiles=new TempFileCollection(directory,false)};
                if(requiresFlowchart)options.CompilerOptions+=" /define:VISIONQC_FLOWCHART_V2";
                var result=provider.CompileAssemblyFromSource(options,binding,source);
                if(result.Errors.HasErrors)
                {
                    string message=requiresFlowchart?".nrfc FlowchartV2 C# API 연결 빌드 실패: ":"Neuro-R C# API 연결 빌드 실패: ";
                    throw new InvalidOperationException(message+string.Join("; ",result.Errors.Cast<CompilerError>().Where(e=>!e.IsWarning).Take(6).Select(e=>e.ToString())));
                }
            }
            return executable;
        }
        private static bool FlowchartBindingAvailable(string binding)
        {
            return binding.Contains("public class FlowchartV2") && binding.Contains("get_result_by_model_idx(");
        }
        private static bool IsFlowchart(string path)
        {
            return string.Equals(Path.GetExtension(path),".nrfc",StringComparison.OrdinalIgnoreCase);
        }
        private void Simulate(Config config,CancellationToken token)
        {
            string directory=Path.Combine(_root,"runs",Guid.NewGuid().ToString("N"));Directory.CreateDirectory(directory);
            string queuePath=Path.Combine(directory,"queue.sqlite");
            var store=new SqliteRunStore(Path.Combine(directory,"results.sqlite"));
            SqliteRunStore.RunStoreSession session=null;
            PartitionedCsvWriter writer=null;
            try
            {
                using(var queue=new SQLiteConnection("Data Source="+queuePath+";Version=3;"))
                {
                    queue.Open();using(var command=queue.CreateCommand()){command.CommandText="PRAGMA synchronous=NORMAL; CREATE TABLE queue(id INTEGER PRIMARY KEY,position_key TEXT,path TEXT COLLATE NOCASE,UNIQUE(position_key,path));";command.ExecuteNonQuery();}
                    using(var transaction=queue.BeginTransaction())
                    using(var command=queue.CreateCommand())
                    {
                        command.Transaction=transaction;command.CommandText="INSERT OR IGNORE INTO queue(position_key,path) VALUES(@position,@path)";
                        command.Parameters.AddWithValue("@position","");command.Parameters.AddWithValue("@path","");
                        var excluded=new HashSet<string>(config.exclusionFolderNames??new List<string>{"Delet"},StringComparer.OrdinalIgnoreCase);
                        foreach(var position in config.positions)
                        foreach(string root in position.imageRoots)
                        foreach(string path in Images(root,excluded,token))
                        {
                            command.Parameters["@position"].Value=position.key;command.Parameters["@path"].Value=path;
                            if(command.ExecuteNonQuery()>0)Interlocked.Increment(ref _total);
                        }
                        transaction.Commit();
                    }
                    token.ThrowIfCancellationRequested();if(_total==0)throw new InvalidDataException("검사할 이미지가 없습니다.");
                    string csvPath=Path.Combine(config.outputRoot,"results_"+DateTime.Now.ToString("yyyyMMdd_HHmmss_fff")+"_neurocle_"+Guid.NewGuid().ToString("N").Substring(0,6)+".csv");
                    writer=new PartitionedCsvWriter(csvPath,config.csvMaxRows,config.csvSplitByDate);
                    var names=config.positions.SelectMany(p=>p.models).Select(m=>m.name).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                    var header=new List<string>{"Date","Time","Cell ID","Position","FullPath","WorkspaceName","Total_result"};
                    foreach(string name in names){header.Add(name+"_result");header.Add(name+"_score");}header.Add("NeurocleRawJson");
                    if(header.Distinct(StringComparer.OrdinalIgnoreCase).Count()!=header.Count)throw new InvalidDataException("CSV 기본 열과 겹치는 모델 이름입니다. 검사 이름을 변경하세요.");
                    writer.WriteLine(ResultCsv.WriteRecord(header));
                    session=store.Start(new SqliteRunStore.RunStoreStart{SourceType="simulation",Mode="neurocle",SourceName=Path.GetFileName(csvPath),AgentVersion=Program.AgentVersion,WebVersion=config.webVersion,
                        OutputRoot=config.outputRoot,ConfigJson=_json.Serialize(new {settings=config,models=_metadata}),NamingProfile=config.namingProfile,NamingProfileJson=_json.Serialize(config.namingProfile)});
                    lock(_sync){_database=store.DatabasePath;_runId=session.RunId;_outputs=new string[0];_stage="running";}
                    long after=0;
                    while(true)
                    {
                        var batch=new List<Tuple<long,string,string>>();
                        using(var command=queue.CreateCommand())
                        {command.CommandText="SELECT id,position_key,path FROM queue WHERE id>@after ORDER BY id LIMIT 128";command.Parameters.AddWithValue("@after",after);using(var reader=command.ExecuteReader())while(reader.Read())batch.Add(Tuple.Create(reader.GetInt64(0),reader.GetString(1),reader.GetString(2)));}
                        if(batch.Count==0)break;
                        foreach(var item in batch)
                        {
                            token.ThrowIfCancellationRequested();var position=config.positions.First(p=>p.key==item.Item2);
                            var reply=_child.Exchange(new {command="predict",path=item.Item3,channels=config.channels,models=position.models},TimeSpan.FromMinutes(5),token);
                            if(reply.tools==null||reply.tools.Count!=position.models.Count||reply.tools.Select(t=>t.id).Distinct().Count()!=position.models.Count)throw new InvalidDataException("뉴로클 Tool 결과가 누락되거나 중복되었습니다.");
                            var parse=NamingProfileParser.Parse(config.namingProfile??new NamingProfile(),item.Item3);
                            var record=new AgentHistoryRecordRequest{sourceFileName=Path.GetFileName(item.Item3),fullPath=item.Item3,cellId=string.IsNullOrWhiteSpace(parse.cellId)?Path.GetFileNameWithoutExtension(item.Item3):parse.cellId,
                                position=position.name,workspaceType="neurocle",workspaceName=string.Join(" / ",position.models.Select(m=>Path.GetFileName(m.path))),workspaceKey=string.Join("|",position.models.Select(m=>m.path)),captureTimestamp=parse.captureTimestamp,
                                totalResult=reply.tools.Any(t=>t.result=="NG")?"NG":"OK",tools=new List<AgentHistoryToolResultRequest>()};
                            foreach(var prediction in reply.tools)
                            {
                                var model=position.models.Single(m=>m.id==prediction.id);
                                if((prediction.result!="OK"&&prediction.result!="NG")||double.IsNaN(prediction.score)||double.IsInfinity(prediction.score)||prediction.score<0||prediction.score>1)throw new InvalidDataException("유효하지 않은 뉴로클 검사 결과입니다.");
                                record.tools.Add(new AgentHistoryToolResultRequest{tool=model.name,result=prediction.result,score=prediction.score});
                            }
                            var row=new List<string>{parse.captureDate??"",parse.captureTime??"",record.cellId,position.name,item.Item3,record.workspaceName,record.totalResult};
                            foreach(string name in names){var tool=record.tools.FirstOrDefault(t=>t.tool.Equals(name,StringComparison.OrdinalIgnoreCase));row.Add(tool?.result??"");row.Add(tool?.score?.ToString("R",CultureInfo.InvariantCulture)??"");}
                            row.Add(_json.Serialize(reply.tools));writer.WriteLine(ResultCsv.WriteRecord(row));store.AppendImportedRecord(session,record);
                            Interlocked.Increment(ref _processed);after=item.Item1;
                        }
                        store.Flush(session);writer.Flush();lock(_sync)_outputs=writer.Paths;
                    }
                }
                writer.Dispose();writer=null;store.Complete(session,"completed","");session=null;lock(_sync){_stage="completed";_historyDecision="pending";}
            }
            catch(OperationCanceledException){store.Complete(session,"cancelled","사용자 중지");session=null;throw;}
            catch(Exception ex){store.Complete(session,"failed",ex.Message);session=null;throw;}
            finally
            {
                try{if(writer!=null){writer.Dispose();lock(_sync)_outputs=writer.Paths;}}finally{store.Dispose();}
                // Only our disposable queue, never user images, logs, models, or result DBs.
                try{if(File.Exists(queuePath))File.Delete(queuePath);}catch(IOException){}
            }
        }
        private void Validate(Config config,bool simulate)
        {
            if(config==null||string.IsNullOrWhiteSpace(config.runtimeDirectory))throw new InvalidDataException("Neuro-R SDK 폴더를 선택하세요.");
            string binding=Path.Combine(config.runtimeDirectory,"csharp","nrt.cs");
            foreach(string path in new[]{binding,Path.Combine(config.runtimeDirectory,"lib","Release","nrt.dll")})if(!File.Exists(path))throw new FileNotFoundException("Neuro-R SDK 파일이 없습니다: "+path);
            bool? flowchartAvailable=null;
            if(config.device!="gpu"&&config.device!="cpu")throw new InvalidDataException("CPU 또는 CUDA GPU를 선택하세요.");
            if(config.deviceIndex<0||config.deviceIndex>255||(config.device=="cpu"&&config.deviceIndex!=0))throw new InvalidDataException("CPU 장치 번호는 0, GPU는 유효한 번호를 사용하세요.");
            if(config.channels!=1&&config.channels!=3)throw new InvalidDataException("이미지 채널은 1 또는 3입니다.");
            if(config.positions==null||config.positions.Count==0||config.positions.Count>64)throw new InvalidDataException("검사할 Position을 선택하세요.");
            var ids=new HashSet<string>(StringComparer.Ordinal);var keys=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var posNames=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var p in config.positions)
            {
                if(p==null||string.IsNullOrWhiteSpace(p.key)||string.IsNullOrWhiteSpace(p.name)||!keys.Add(p.key)||!posNames.Add(p.name))throw new InvalidDataException("Position 이름·키가 비어 있거나 중복입니다.");
                if(p.models==null||p.models.Count==0||p.models.Count>64)throw new InvalidDataException("Position별 모델은 1~64개입니다.");
                var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(var model in p.models)
                {
                    if(model==null||string.IsNullOrWhiteSpace(model.id)||!ids.Add(model.id)||string.IsNullOrWhiteSpace(model.name)||!names.Add(model.name.Trim()))throw new InvalidDataException("모델 이름·ID가 비어 있거나 중복입니다.");
                    model.name=model.name.Trim();model.path=Path.GetFullPath(model.path??"");
                    var extension=Path.GetExtension(model.path);
                    bool flowchart=IsFlowchart(model.path);
                    if(!File.Exists(model.path)||!(flowchart||string.Equals(extension,".net",StringComparison.OrdinalIgnoreCase)||string.Equals(extension,".nrpd",StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException(".net, .nrpd 또는 .nrfc 모델을 선택하세요: "+model.name);
                    if(flowchart)
                    {
                        if(!flowchartAvailable.HasValue)flowchartAvailable=FlowchartBindingAvailable(File.ReadAllText(binding));
                        if(!flowchartAvailable.Value)throw new InvalidDataException(".nrfc Flowchart에는 FlowchartV2를 제공하는 Neuro-R SDK가 필요합니다: "+model.name);
                    }
                    if(simulate)
                    {
                        if(!model.policyConfirmed)throw new InvalidDataException(model.name+": 정상 클래스와 Score 기준을 확인하세요.");
                        var meta=_metadata.SingleOrDefault(m=>m.id==model.id);
                        if(meta==null)throw new InvalidDataException("현재 설정의 뉴로클 모델을 먼저 로드하세요.");
                        if(flowchart)
                        {
                            if(meta.flowchartStages==null||meta.flowchartStages.Count==0)throw new InvalidDataException("Flowchart 모델을 다시 로드하세요.");
                            continue;
                        }
                        if(model.scoreScale<=0||double.IsNaN(model.scoreScale)||double.IsInfinity(model.scoreScale))throw new InvalidDataException("Score 배율은 0보다 커야 합니다.");
                        if(meta.modelType==7){if(double.IsNaN(model.anomalyThreshold)||double.IsInfinity(model.anomalyThreshold)||model.anomalyThreshold<0)throw new InvalidDataException("이상 분류의 NG 원시 점수 기준을 입력하세요.");}
                        else if(model.okClasses==null||model.okClasses.Count==0||model.okClasses.Any(c=>!meta.classes.Any(v=>v.index==c)))throw new InvalidDataException(model.name+": 정상으로 판정할 클래스를 선택하세요.");
                    }
                }
                if(simulate && (p.imageRoots==null||p.imageRoots.Count==0||p.imageRoots.Any(path=>!Directory.Exists(path))))throw new InvalidDataException(p.name+": 이미지 폴더를 확인하세요.");
            }
            if(simulate && (string.IsNullOrWhiteSpace(config.outputRoot)||config.csvMaxRows<1||config.csvMaxRows>int.MaxValue))throw new InvalidDataException("결과 폴더와 CSV 최대 행 수를 확인하세요.");
        }
        private static string Signature(Config config)
        {
            var paths=new[]{Path.Combine(config.runtimeDirectory,"csharp","nrt.cs"),Path.Combine(config.runtimeDirectory,"lib","Release","nrt.dll")}.Concat(config.positions.SelectMany(p=>p.models).Select(m=>m.path));
            var value=new StringBuilder(config.device+"|"+config.deviceIndex+"|"+config.fp16+"|"+config.thresholdFlag);
            foreach(var p in config.positions)foreach(var m in p.models)value.Append("|").Append(p.key).Append("|").Append(m.id);
            foreach(string path in paths){var file=new FileInfo(path);value.Append("|").Append(file.FullName).Append("|").Append(file.Length).Append("|").Append(file.LastWriteTimeUtc.Ticks);}
            using(var sha=SHA256.Create())return Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(value.ToString())));
        }
        private static IEnumerable<string> Images(string root,HashSet<string> excluded,CancellationToken token)
        {
            var extensions=new HashSet<string>(new[]{".jpg",".jpeg",".png",".bmp",".tif",".tiff"},StringComparer.OrdinalIgnoreCase);
            var pending=new Stack<string>();pending.Push(Path.GetFullPath(root));
            while(pending.Count>0)
            {
                token.ThrowIfCancellationRequested();string directory=pending.Pop();
                if(excluded.Contains(Path.GetFileName(directory.TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar))))continue;
                if((File.GetAttributes(directory)&FileAttributes.ReparsePoint)!=0)continue;
                foreach(string path in Directory.EnumerateFiles(directory)){token.ThrowIfCancellationRequested();if(extensions.Contains(Path.GetExtension(path))&&(File.GetAttributes(path)&FileAttributes.ReparsePoint)==0)yield return path;}
                foreach(string path in Directory.EnumerateDirectories(directory))pending.Push(path);
            }
        }
        private void CloseChild() {Child child;lock(_sync){child=_child;_child=null;_ready=false;}_childSafeDispose(child);}
        private static void _childSafeDispose(Child child){try{child?.Dispose();}catch{}}
        public void Dispose(){Task task;lock(_sync){_disposed=true;_cancel?.Cancel();task=_task;}CloseChild();try{task?.Wait(5000);}catch{}if(task==null||task.IsCompleted)_cancel?.Dispose();}
        private sealed class Child : IDisposable
        {
            private readonly Process _process;
            private readonly BlockingCollection<string> _replies=new BlockingCollection<string>(8);
            private readonly StringBuilder _diagnostics=new StringBuilder();
            private bool _disposed;
            internal Child(string executable,string library)
            {
                _process=new Process{StartInfo=new ProcessStartInfo{FileName=executable,Arguments="\""+library+"\" "+Process.GetCurrentProcess().Id,WorkingDirectory=library,
                    UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                    StandardOutputEncoding=new UTF8Encoding(false),StandardErrorEncoding=new UTF8Encoding(false)}};
                _process.StartInfo.EnvironmentVariables["PATH"]=library+";"+(Environment.GetEnvironmentVariable("PATH")??"");
                _process.OutputDataReceived+=(s,e)=>{if(e.Data==null)return;if(e.Data.StartsWith("VISIONQC_NEUROCLE:",StringComparison.Ordinal))_replies.TryAdd(e.Data.Substring(18));else Diagnostic(e.Data);};
                _process.ErrorDataReceived+=(s,e)=>{if(e.Data!=null)Diagnostic(e.Data);};
                if(!_process.Start())throw new InvalidOperationException("뉴로클 실행 프로세스를 시작하지 못했습니다.");
                _process.StandardInput.AutoFlush=true;_process.BeginOutputReadLine();_process.BeginErrorReadLine();
                AgentDiagnostics.Write("NEUROCLE_CHILD","PID="+_process.Id+" | SDK="+library);
            }
            private void Diagnostic(string value){lock(_diagnostics){if(_diagnostics.Length>4000)_diagnostics.Remove(0,_diagnostics.Length-2000);_diagnostics.AppendLine(value.Length>2000?value.Substring(0,2000):value);}}
            internal Reply Exchange(object request,TimeSpan timeout,CancellationToken token)
            {
                var json=new JavaScriptSerializer{MaxJsonLength=8*1024*1024};token.ThrowIfCancellationRequested();
                _process.StandardInput.WriteLine(json.Serialize(request));var watch=Stopwatch.StartNew();
                while(true)
                {
                    token.ThrowIfCancellationRequested();string line;
                    if(_replies.TryTake(out line,100)){var reply=json.Deserialize<Reply>(line);if(reply==null||!reply.ok)throw new InvalidOperationException(reply?.error??"빈 뉴로클 응답");return reply;}
                    if(_process.HasExited){_process.WaitForExit();string detail;lock(_diagnostics)detail=_diagnostics.ToString();throw new InvalidOperationException("Neuro-R SDK 프로세스가 종료되었습니다 (종료 코드 "+_process.ExitCode+"). "+(string.IsNullOrWhiteSpace(detail)?"SDK가 상세 오류를 반환하지 않았습니다. Neuro-R 설치·라이선스·장치 환경을 확인하세요.":detail));}
                    if(watch.Elapsed>timeout)throw new TimeoutException("Neuro-R SDK 응답 제한 시간 초과: "+timeout.TotalMinutes+"분");
                }
            }
            public void Dispose(){if(_disposed)return;_disposed=true;try{if(!_process.HasExited)_process.Kill();_process.WaitForExit(3000);}catch{} _process.Dispose(); /* Event callbacks finish before their bounded queue can be collected. */}
        }
    }
}
