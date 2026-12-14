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
using System.Text.RegularExpressions;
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
            public int channels {get;set;} = 3; public bool saveFlowchartCam {get;set;} = true; public string outputRoot {get;set;} public long csvMaxRows {get;set;} = 1000000;
            // CAM overlay blend (Green semantics). Sent per predict and excluded from the load signature.
            public int heatmapAlpha {get;set;} = 55; public int heatmapAlphaCut {get;set;} = 25;
            public bool csvSplitByDate {get;set;} public string webVersion {get;set;}
            // Standalone .net models of one image run at most this many at once (1..5, 1 = serial). Sent per predict, not part of the load signature.
            public int parallelism {get;set;} = 1;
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
            public double defectProbability {get;set;} public bool hasCam {get;set;}
            // Requested CAM missing or unusable for a confirmed stage verdict: the verdict stays, the overlay is blank.
            public string camError {get;set;}
        }
        internal sealed class Metadata
        {public string id {get;set;} public string name {get;set;} public int modelType {get;set;} public string version {get;set;} public List<ClassInfo> classes {get;set;} public List<FlowchartStageInfo> flowchartStages {get;set;}
         // Result Tool names: one per Flowchart stage in stage order, otherwise one per model.
         public List<string> toolNames {get;set;}}
        internal sealed class Prediction
        {public string id {get;set;} public string result {get;set;} public double score {get;set;} public double rawScore {get;set;} public int predictedClass {get;set;} public string predictedLabel {get;set;} public List<double> probabilities {get;set;} public List<FlowchartPrediction> flowchartStages {get;set;}}
        private sealed class Reply
        {public bool ok {get;set;} public string error {get;set;} public string scope {get;set;} public string kind {get;set;} public string sdkVersion {get;set;} public List<Metadata> models {get;set;} public List<Prediction> tools {get;set;}
         // Load reply only: the Neuro-R API that opened each model, in request order (PredictorV2, Predictor or FlowchartV2).
         public List<string> modelApis {get;set;}
         // Shared-InputV2 field experiment only (absent otherwise). Load: enabled, unavailable or ignored. Predict: this image used it.
         public string sharedJpegInput {get;set;} public bool sharedInput {get;set;}}
        // Only this image is affected: no row, no record, no OK/NG; the run continues with the next image.
        private sealed class ImageFailure : Exception {internal readonly string Kind;internal ImageFailure(string kind,string message):base(message){Kind=kind;}}
        // The child died, timed out, broke the protocol, or reported unusable native state. The runtime is unloaded.
        private sealed class WorkerFailure : Exception {internal WorkerFailure(string message):base(message){}}
        // Every image failed on its own. Each reply was image-scoped, so the child is idle and in sync and stays loaded.
        private sealed class ImagesFailure : Exception {internal ImagesFailure(string message):base(message){}}
        internal sealed class ImageFailureInfo {public string position {get;set;} public string fileName {get;set;} public string kind {get;set;} public string message {get;set;}}
        // Only the status list is bounded; every image failure is logged and the run continues, however many in a row.
        private const int RecentFailureLimit=20;
        private readonly object _sync=new object();
        private readonly string _root;
        private readonly JavaScriptSerializer _json=new JavaScriptSerializer {MaxJsonLength=8*1024*1024};
        private CancellationTokenSource _cancel;
        private Task _task;
        private Child _child;
        private bool _busy,_ready,_disposed,_savingHistory;
        private string _stage="idle",_error="",_signature="",_jobId="",_runId="",_database="",_historyDecision="",_warning="",_errorKind="";
        private long _processed,_total,_failed,_camWarnings,_loadMs;
        // Timing summary of the last completed simulation; null otherwise.
        private object _benchmark;
        internal const int MaxParallelism=5;
        // Stop during a run waits this long for the in-flight image's reply, so the run ends between images with the models loaded.
        // Past it the child still owes a reply and is closed. Not readonly: tests shorten it.
        internal static TimeSpan StopGrace=TimeSpan.FromSeconds(15);
        private DateTime _started,_ended;
        private List<Metadata> _metadata=new List<Metadata>();
        private readonly Queue<ImageFailureInfo> _failures=new Queue<ImageFailureInfo>();
        private string[] _outputs=new string[0];
        private NeurocleSdk _sdk;
        // What the live child actually loaded; null whenever no runtime is loaded.
        private object _runtime;
        internal NeurocleService(string dataRoot) {_root=Path.Combine(dataRoot,"neurocle");}
        internal bool IsBusy {get {lock(_sync)return _busy||_savingHistory;}}
        internal string ValidateLoad(string body)
        {try {var config=new JavaScriptSerializer().Deserialize<Config>(body);Validate(config,false);Signature(config);return null;}catch(Exception ex){return ex.Message;}}
        internal object Status()
        {
            NeurocleSdk sdk;lock(_sync)sdk=_sdk;
            if(sdk==null)sdk=NeurocleSdk.Discover();
            var openVino=sdk?.OpenVino;
            lock(_sync)return new {ok=true,apiVersion=1,capabilities=new[]{"imageFailures","runtimeInfo","netParallelism","benchmark","openvinoCpu"},maxParallelism=MaxParallelism,benchmark=_benchmark,busy=_busy||_savingHistory,ready=_ready,stage=_stage,error=_error,errorKind=_errorKind,warning=_warning,jobId=_jobId,runId=_runId,
                // processed = images with a recorded result (CSV row and run record). failed = images skipped with no result.
                processed=_processed,failed=_failed,total=_total,failures=_failures.ToArray(),models=_metadata,runtime=_runtime,outputFiles=_outputs,historyDecision=_historyDecision,
                runtimeDirectory=sdk?.Directory??"",sdkVersion=sdk?.Version??"",
                // attemptable: the SDK binding and runtime files allow a load attempt. It is never a claim that a model runs
                // correctly on OpenVINO; that needs the A/B check with the licensed model on the target PC (verified stays false).
                openvino=new {attemptable=openVino?.Attemptable??false,verified=false,deviceType=openVino?.Member??"",reason=openVino?.Reason??"SDK 미감지",runtimeFiles=openVino?.RuntimeFiles??new string[0]},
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
                if(!simulate){_ready=false;_metadata=new List<Metadata>();_signature="";_sdk=null;_runtime=null;}
                _busy=true;_error="";_errorKind="";_warning="";_jobId=Guid.NewGuid().ToString("N");_processed=0;_failed=0;_camWarnings=0;_failures.Clear();_total=0;_benchmark=null;_started=DateTime.UtcNow;_ended=_started;
                if(simulate){_runId="";_database="";_historyDecision="";}
                _stage=simulate?"scanning":"compiling";
                _cancel?.Dispose();_cancel=new CancellationTokenSource();var token=_cancel.Token;
                _task=Task.Run(()=>
                {
                    try {if(simulate)Simulate(config,token);else Load(config,signature,token);}
                    catch(OperationCanceledException)
                    {
                        // A run stopped between images leaves the child idle and in sync: keep the loaded models.
                        // A load, or a reply still owed by the child, cannot be trusted and unloads.
                        bool keep;lock(_sync){_stage="cancelled";keep=simulate&&_ready&&_child!=null&&!_child.InFlight;}
                        if(keep)AgentDiagnostics.Write("NEUROCLE_STOP","Models kept loaded | Processed="+Interlocked.Read(ref _processed));
                        else{AgentDiagnostics.Write("NEUROCLE_STOP","Runtime unloaded | Simulate="+simulate);CloseChild();}
                    }
                    catch(Exception ex)
                    {
                        string kind=simulate?ErrorKind(ex):"load";
                        lock(_sync){_error=ex.Message;_stage="failed";_errorKind=kind;}
                        AgentDiagnostics.Write("NEUROCLE_ERROR","Kind="+kind+" | "+ex);
                        // Config, storage and all-images failures happen while the child is idle and in sync, so the loaded models stay usable.
                        if(kind!="config"&&kind!="storage"&&kind!="images")CloseChild();
                    }
                    finally {lock(_sync){_busy=false;_ended=DateTime.UtcNow;}}
                });
                return new {ok=true,jobId=_jobId,busy=true};
            }
        }
        private static string ErrorKind(Exception ex)
        {
            if(ex is WorkerFailure)return "worker";
            if(ex is ImagesFailure)return "images";
            if(ex is IOException||ex is UnauthorizedAccessException||ex is SQLiteException)return "storage";
            if(ex is InvalidDataException)return "config";
            return "internal";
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
            // Selected device first, before any SDK call: a native exit during load leaves no other record of it.
            string requested="Device="+config.device+":"+config.deviceIndex+" | FP16="+config.fp16+" | Models="+config.positions.Sum(p=>p.models.Count);
            // compile and start come before the SDK; sdk-load means the child received the load command; metadata is the reply check.
            string phase="compile";
            try
            {
                CloseChild();Directory.CreateDirectory(_root);
                string sdk=Path.GetFullPath(config.runtimeDirectory),lib=Path.Combine(sdk,"lib","Release");
                bool requiresFlowchart=config.positions.SelectMany(position=>position.models).Any(model=>IsFlowchart(model.path));
                // The exact DevType member Validate accepted for OpenVINO CPU; other devices never send one.
                string deviceType=config.device==NeurocleOpenVino.Device?NeurocleOpenVino.Inspect(sdk).Member:null;
                AgentDiagnostics.Write("NEUROCLE_LOAD_START",requested+" | Flowchart="+requiresFlowchart+" | SDK="+sdk+(deviceType!=null?" | DeviceType="+deviceType:""));
                string executable=BuildRunner(sdk,requiresFlowchart);
                token.ThrowIfCancellationRequested();
                phase="start";
                var child=new Child(executable,lib);lock(_sync)_child=child;
                lock(_sync)_stage="loading";
                phase="sdk-load";
                var watch=Stopwatch.StartNew();
                var reply=child.Exchange(new {command="load",device=config.device,deviceType,deviceIndex=config.deviceIndex,thresholdFlag=config.thresholdFlag,fp16=config.fp16,saveFlowchartCam=config.saveFlowchartCam,
                    models=config.positions.SelectMany(p=>p.models).ToArray()},TimeSpan.FromMinutes(20),token);
                phase="metadata";
                if(reply.models==null||reply.models.Count!=config.positions.Sum(p=>p.models.Count))throw new InvalidDataException("뉴로클 모델 수가 요청과 다릅니다.");
                AssignToolNames(config,reply.models);
                var runtime=new {device=config.device,deviceIndex=config.deviceIndex,fp16=config.fp16,thresholdFlag=config.thresholdFlag,saveFlowchartCam=config.saveFlowchartCam,
                    models=config.positions.SelectMany(p=>p.models).Select(m=>new {id=m.id,path=m.path}).ToArray()};
                AgentDiagnostics.Write("NEUROCLE_LOAD","Device="+config.device+":"+config.deviceIndex+" | FP16="+config.fp16+" | Models="+reply.models.Count+ModelApis(reply.modelApis)+" | LoadMs="+watch.ElapsedMilliseconds+" | ChildCpuMs="+child.CpuMilliseconds());
                // Field experiment: logged only when the runner saw VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT; one line per load.
                child.SharedInputFeature=reply.sharedJpegInput;
                if(reply.sharedJpegInput!=null)
                    AgentDiagnostics.Write("NEUROCLE_SHARED_INPUT","Load | Feature="+OneLine(reply.sharedJpegInput)+" | Scope=serial .jpg/.jpeg, 2+ PredictorV2 .net classification models"+
                        " | Verified=false (native parity and performance unverified)");
                if(deviceType!=null)
                    AgentDiagnostics.Write("NEUROCLE_OPENVINO_LOAD","Outcome=loaded | DeviceType="+deviceType+" | Models="+string.Join(",",config.positions.SelectMany(p=>p.models).Select(m=>Path.GetFileName(m.path)))+
                        " | Verified=false (A/B with the licensed model pending)");
                lock(_sync){_sdk=NeurocleSdk.Describe(sdk).WithRuntimeVersion(reply.sdkVersion);_metadata=reply.models;_runtime=runtime;_ready=true;_signature=signature;_stage="loaded";_loadMs=watch.ElapsedMilliseconds;}
            }
            catch(OperationCanceledException){throw;}
            catch(Exception ex)
            {
                // Facts only (requested device, phase, error); the cause is not guessed from the device.
                AgentDiagnostics.Write("NEUROCLE_LOAD_FAILED",requested+" | Phase="+phase+" | "+ex.GetType().Name+": "+OneLine(ex.Message));
                // An OpenVINO refusal is recorded as observed (e.g. a model exported without OpenVINO); no other device is tried.
                if(config.device==NeurocleOpenVino.Device)AgentDiagnostics.Write("NEUROCLE_OPENVINO_LOAD","Outcome=failed | Phase="+phase+" | "+OneLine(ex.Message));
                throw;
            }
        }
        private static string ModelApis(List<string> apis)
        {
            if(apis==null||apis.Count==0)return "";
            return " | Api="+string.Join(",",apis.GroupBy(api=>api,StringComparer.Ordinal).OrderBy(g=>g.Key,StringComparer.Ordinal).Select(g=>g.Key+":"+g.Count()));
        }
        // Tool identity comes from the SDK (stage defect label or model name), never from the editable display name.
        private static void AssignToolNames(Config config,List<Metadata> metadata)
        {
            foreach(var position in config.positions)
            {
                var planned=new List<Tuple<Metadata,string,string>>();
                foreach(var model in position.models)
                {
                    var meta=metadata.Single(m=>m.id==model.id);string file=Path.GetFileNameWithoutExtension(model.path);
                    meta.name=string.IsNullOrWhiteSpace(meta.name)?file:meta.name.Trim();meta.toolNames=new List<string>();
                    if(IsFlowchart(model.path))foreach(var stage in meta.flowchartStages)planned.Add(Tuple.Create(meta,stage.defectLabel,file));
                    else planned.Add(Tuple.Create(meta,meta.name,file));
                }
                var used=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(var item in planned)
                {
                    // Same SDK name twice in one Position, or a name the CSV importer reads as Total_result, needs a qualifier.
                    string letters=new string(item.Item2.Where(char.IsLetterOrDigit).ToArray());
                    bool ambiguous=letters.Length==0||letters.Equals("total",StringComparison.OrdinalIgnoreCase)||planned.Count(p=>p.Item2.Equals(item.Item2,StringComparison.OrdinalIgnoreCase))>1;
                    string name=ambiguous?item.Item2+" ["+item.Item3+"]":item.Item2,unique=name;
                    for(int number=2;!used.Add(unique);number++)unique=name+" #"+number;
                    item.Item1.toolNames.Add(unique);
                }
            }
        }
        private static IEnumerable<AgentHistoryToolResultRequest> ToolResults(Metadata meta,Prediction prediction,string camPrefix,int modelIndex)
        {
            if(meta.flowchartStages==null||meta.flowchartStages.Count==0)
            {yield return new AgentHistoryToolResultRequest{tool=meta.toolNames[0],result=prediction.result,score=prediction.score};yield break;}
            // Only executed stages are returned; skipped stages stay blank in CSV and absent in SQLite.
            foreach(var step in prediction.flowchartStages??new List<FlowchartPrediction>())
            {
                int index=meta.flowchartStages.FindIndex(stage=>stage.modelIndex==step.modelIndex);
                if(index<0)throw new WorkerFailure("Flowchart 단계 정보가 로드한 모델과 다릅니다.");
                string overlayPath=null;
                bool camError=!string.IsNullOrEmpty(step.camError);
                if(camError&&(step.hasCam||string.IsNullOrEmpty(camPrefix)))throw new WorkerFailure("요청하지 않았거나 모순된 Neuro-R CAM 결과입니다.");
                if(step.hasCam)
                {
                    if(string.IsNullOrEmpty(camPrefix))throw new WorkerFailure("요청하지 않은 Neuro-R CAM 결과입니다.");
                    overlayPath=camPrefix+"_"+modelIndex.ToString(CultureInfo.InvariantCulture)+"_"+step.modelIndex.ToString(CultureInfo.InvariantCulture)+".png";
                    // A reported CAM that is not on disk is the same optional CAM warning as a child-reported camError:
                    // the confirmed verdict and score stay, the overlay is blank, and Simulate logs and counts it after the row is written.
                    if(!File.Exists(overlayPath)){overlayPath=null;step.hasCam=false;step.camError="Neuro-R CAM 결과 파일이 없습니다.";}
                }
                yield return new AgentHistoryToolResultRequest{tool=meta.toolNames[index],result=step.predictedClass==meta.flowchartStages[index].defectIndex?"NG":"OK",score=step.defectProbability,overlayPath=overlayPath};
            }
        }
        private string BuildRunner(string sdk,bool requiresFlowchart)
        {
            string binding=File.ReadAllText(Path.Combine(sdk,"csharp","nrt.cs")),source;
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("VisionQC.NeurocleRunner.cs"))
            {if(stream==null)throw new FileNotFoundException("뉴로클 연결 모듈이 없습니다. Agent를 업데이트하세요.");using(var reader=new StreamReader(stream))source=reader.ReadToEnd();}
            bool predictorV2=PredictorV2BindingAvailable(binding);
            // Compiler symbols are part of the cache key, so a changed SDK API always rebuilds the runner.
            string variant=(requiresFlowchart?"flowchart-v2":"predictor")+(predictorV2?"|predictor-v2":"")+"\n";
            string key;using(var sha=SHA256.Create())key=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(variant+source+binding))).Replace("-","");
            string directory=Path.Combine(_root,"sdk-cache",key),executable=Path.Combine(directory,"VisionQC.NeurocleRunner.exe");
            if(File.Exists(executable))return executable;
            Directory.CreateDirectory(directory);
            using(var provider=new CSharpCodeProvider())
            {
                var options=new CompilerParameters(new[]{"System.dll","System.Core.dll","System.Web.Extensions.dll","System.Drawing.dll"},executable,false)
                    {GenerateExecutable=true,GenerateInMemory=false,CompilerOptions="/platform:x64 /unsafe /optimize+",TempFiles=new TempFileCollection(directory,false)};
                if(requiresFlowchart)options.CompilerOptions+=" /define:VISIONQC_FLOWCHART_V2";
                // Neuro-T 5.x .net/.nrpd models open only through PredictorV2; older models keep the V1 Predictor fallback.
                if(predictorV2)options.CompilerOptions+=" /define:VISIONQC_PREDICTOR_V2";
                if(requiresFlowchart && binding.Contains("MODELIO_OUT_CAM") && binding.Contains("public CAMList cams"))
                    options.CompilerOptions+=" /define:VISIONQC_NEUROCLE_CAM";
                // Bindings without the typed PredictorV2 ROI API keep saving the raw CAM.
                if(requiresFlowchart && options.CompilerOptions.Contains("VISIONQC_NEUROCLE_CAM") && RoiBindingAvailable(binding))
                    options.CompilerOptions+=" /define:VISIONQC_NEUROCLE_CAM_ROI";
                if(binding.Contains("public static string get_version_str()"))
                    options.CompilerOptions+=" /define:VISIONQC_NEUROCLE_VERSION";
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
        // Standalone V2 API used by the runner: PredictorV2 file and .nrpd constructors, ModelV2 flags and predict(InputV2).
        internal static bool PredictorV2BindingAvailable(string binding)
        {
            return binding.Contains("class PredictorV2") && binding.Contains("class ModelV2") && binding.Contains("class InputV2") &&
                binding.Contains("public PredictorV2(string model_path, int modelio_flag, int device_idx, int batch_size, bool fp16_flag, bool threshold_flag, DevType type)") &&
                binding.Contains("public PredictorV2(int device_idx, string predictor_path, bool threshold_flag, int context_cnt)") &&
                binding.Contains("public Result predict(InputV2 input)");
        }
        // Exact generated shape: owned INT32 NDBuffer from get_roi_info() plus is_patch_mode(), both bound to PredictorV2 natives.
        private static bool RoiBindingAvailable(string binding)
        {
            return binding.Contains("public NDBuffer get_roi_info()") && binding.Contains("PredictorV2_get_roi_info") &&
                binding.Contains("public bool is_patch_mode()") && binding.Contains("PredictorV2_is_patch_mode") && binding.Contains("DTYPE_INT32");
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
            var run=Stopwatch.StartNew();
            // Benchmark counters, all on this single writer thread. predict = wall time of child predict requests, failed ones included.
            long predictTicks=0,toolExecutions=0,plannedTools=0,earlyExit=0;
            var queued=config.positions.ToDictionary(p=>p.key,p=>0L,StringComparer.OrdinalIgnoreCase);
            string csvPath=null;
            // Power hints for this batch only, released in finally whatever ends it (completion, Stop, failure, worker death).
            // The sleep request is independent of the QoS hint; a warm rerun of the loaded models takes both again.
            var awake=InspectionPower.KeepSystemAwake("Neurocle simulation");
            Child inspecting;lock(_sync)inspecting=_child;
            long sharedImages=inspecting?.SharedReplies??0,sharedFailed=inspecting?.SharedFailures??0;
            var speed=inspecting?.PreferExecutionSpeed();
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
                        excluded.Add("VisionQC_Neurocle_Heatmap");
                        foreach(var position in config.positions)
                        foreach(string root in position.imageRoots)
                        foreach(string path in Images(root,excluded,token))
                        {
                            command.Parameters["@position"].Value=position.key;command.Parameters["@path"].Value=path;
                            if(command.ExecuteNonQuery()>0){Interlocked.Increment(ref _total);queued[position.key]++;}
                        }
                        transaction.Commit();
                    }
                    token.ThrowIfCancellationRequested();if(_total==0)throw new InvalidDataException("검사할 이미지가 없습니다.");
                    csvPath=Path.Combine(config.outputRoot,"results_"+DateTime.Now.ToString("yyyyMMdd_HHmmss_fff")+"_neurocle_"+Guid.NewGuid().ToString("N").Substring(0,6)+".csv");
                    writer=new PartitionedCsvWriter(csvPath,config.csvMaxRows,config.csvSplitByDate);
                    string camDirectory=Path.Combine(config.outputRoot,"VisionQC_Neurocle_Heatmap",Path.GetFileNameWithoutExtension(csvPath));
                    var metadata=_metadata.ToDictionary(m=>m.id,StringComparer.Ordinal);
                    var names=config.positions.SelectMany(p=>p.models).SelectMany(m=>metadata[m.id].toolNames).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                    var header=new List<string>{"Date","Time","Cell ID","Position","FullPath","WorkspaceName","Total_result"};
                    foreach(string name in names){header.Add(name+"_result");header.Add(name+"_score");header.Add(name+"_overlayPath");}header.Add("NeurocleRawJson");
                    if(header.Distinct(StringComparer.OrdinalIgnoreCase).Count()!=header.Count)throw new InvalidDataException("SDK의 모델 또는 단계 이름이 CSV 기본 열과 겹칩니다.");
                    writer.WriteLine(ResultCsv.WriteRecord(header));
                    session=store.Start(new SqliteRunStore.RunStoreStart{SourceType="simulation",Mode="neurocle",SourceName=Path.GetFileName(csvPath),AgentVersion=Program.AgentVersion,WebVersion=config.webVersion,
                        OutputRoot=config.outputRoot,ConfigJson=_json.Serialize(new {settings=config,models=_metadata,sdkVersion=_sdk?.Version??""}),NamingProfile=config.namingProfile,NamingProfileJson=_json.Serialize(config.namingProfile)});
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
                            string camPrefix=config.saveFlowchartCam?Path.Combine(camDirectory,item.Item1.ToString(CultureInfo.InvariantCulture)):null;
                            AgentHistoryRecordRequest record;List<string> row;
                            // Counted and logged only once this image's row and record are written.
                            var camWarnings=new List<string>();
                            try
                            {
                                Reply reply;
                                var exchange=Stopwatch.StartNew();
                                try
                                {
                                    reply=_child.Exchange(new {command="predict",path=item.Item3,channels=config.channels,models=position.models,camPrefix,
                                        heatmapAlpha=config.heatmapAlpha,heatmapAlphaCut=config.heatmapAlphaCut,parallelism=Math.Min(config.parallelism,position.models.Count)},TimeSpan.FromMinutes(5),token,StopGrace);
                                }
                                catch(WorkerFailure ex)
                                {
                                    // The in-flight image is the only lead when the native child dies or hangs.
                                    AgentDiagnostics.Write("NEUROCLE_WORKER_FAILED","Position="+position.name+" | Path="+item.Item3+" | "+ex.Message);
                                    throw new WorkerFailure(ex.Message+" (처리 중 이미지: "+Path.GetFileName(item.Item3)+")");
                                }
                                finally {predictTicks+=exchange.Elapsed.Ticks;}
                                // Shape mismatches mean the child no longer follows the protocol, not that the image is bad.
                                if(reply.tools==null||reply.tools.Count!=position.models.Count||reply.tools.Select(t=>t.id).Distinct().Count()!=position.models.Count)throw new WorkerFailure("뉴로클 Tool 결과가 누락되거나 중복되었습니다.");
                                var parse=NamingProfileParser.Parse(config.namingProfile??new NamingProfile(),item.Item3);
                                record=new AgentHistoryRecordRequest{sourceFileName=Path.GetFileName(item.Item3),fullPath=item.Item3,cellId=string.IsNullOrWhiteSpace(parse.cellId)?Path.GetFileNameWithoutExtension(item.Item3):parse.cellId,
                                    position=position.name,workspaceType="neurocle",workspaceName=string.Join(" / ",position.models.Select(m=>Path.GetFileName(m.path))),workspaceKey=string.Join("|",position.models.Select(m=>m.path)),captureTimestamp=parse.captureTimestamp,
                                    totalResult=reply.tools.Any(t=>t.result=="NG")?"NG":"OK",tools=new List<AgentHistoryToolResultRequest>()};
                                foreach(var prediction in reply.tools)
                                {
                                    if(!position.models.Any(m=>m.id==prediction.id))throw new WorkerFailure("요청하지 않은 뉴로클 모델 결과입니다.");
                                    if((prediction.result!="OK"&&prediction.result!="NG")||double.IsNaN(prediction.score)||double.IsInfinity(prediction.score)||prediction.score<0||prediction.score>1)throw new WorkerFailure("유효하지 않은 뉴로클 검사 결과입니다.");
                                    var meta=metadata[prediction.id];
                                    record.tools.AddRange(ToolResults(meta,prediction,camPrefix,position.models.FindIndex(model=>model.id==prediction.id)));
                                    // ToolResults has validated every executed stage and its CAM fields, and marked a reported CAM missing on disk with camError.
                                    if(meta.flowchartStages!=null&&meta.flowchartStages.Count>0)
                                        foreach(var step in (prediction.flowchartStages??new List<FlowchartPrediction>()).Where(s=>!string.IsNullOrEmpty(s.camError)))
                                            camWarnings.Add("Tool="+meta.toolNames[meta.flowchartStages.FindIndex(stage=>stage.modelIndex==step.modelIndex)]+" | "+OneLine(step.camError));
                                }
                                row=new List<string>{parse.captureDate??"",parse.captureTime??"",record.cellId,position.name,item.Item3,record.workspaceName,record.totalResult};
                                foreach(string name in names){var tool=record.tools.FirstOrDefault(t=>t.tool.Equals(name,StringComparison.OrdinalIgnoreCase));row.Add(tool?.result??"");row.Add(tool?.score?.ToString("R",CultureInfo.InvariantCulture)??"");row.Add(tool?.overlayPath??"");}
                                row.Add(_json.Serialize(reply.tools));
                            }
                            catch(ImageFailure ex)
                            {
                                // Nothing has been written for this image; drop only the CAM files the child made for it.
                                RemoveCam(camDirectory,item.Item1);
                                // No streak limit: a later valid image still gets its result however many failed before it.
                                RecordFailure(position.name,item.Item3,ex);after=item.Item1;
                                continue;
                            }
                            // Storage errors past this point stop the run; the row and record were complete before either write.
                            writer.WriteLine(ResultCsv.WriteRecord(row));store.AppendImportedRecord(session,record);
                            Interlocked.Increment(ref _processed);after=item.Item1;
                            // Tools actually executed for this written row versus configured: a Flowchart that stops at its first NG runs fewer.
                            int planned=position.models.Sum(model=>metadata[model.id].toolNames.Count);
                            toolExecutions+=record.tools.Count;plannedTools+=planned;if(record.tools.Count<planned)earlyExit++;
                            foreach(string camWarning in camWarnings)
                            {
                                Interlocked.Increment(ref _camWarnings);
                                AgentDiagnostics.Write("NEUROCLE_CAM_WARNING","Position="+position.name+" | Path="+item.Item3+" | "+camWarning);
                            }
                        }
                        store.Flush(session);writer.Flush();lock(_sync)_outputs=writer.Paths;
                    }
                }
                long processed=Interlocked.Read(ref _processed),failedTotal=Interlocked.Read(ref _failed);
                if(processed==0)throw new ImagesFailure("모든 이미지("+failedTotal+"개) 처리에 실패했습니다. 최근 실패 목록과 Agent 진단 로그를 확인하세요.");
                long camTotal=Interlocked.Read(ref _camWarnings);
                var notes=new List<string>();
                if(failedTotal>0)notes.Add("이미지 "+failedTotal+"개는 처리하지 못해 결과에서 제외했습니다 (성공 "+processed+"개).");
                if(camTotal>0)notes.Add("CAM "+camTotal+"건은 만들지 못해 Overlay 없이 판정 결과만 기록했습니다.");
                // Also the run message, so a saved history run keeps it.
                string warning=string.Join(" ",notes);
                writer.Dispose();writer=null;
                var benchmark=Benchmark(config,csvPath,run.ElapsedMilliseconds,TimeSpan.FromTicks(predictTicks).TotalMilliseconds,processed,failedTotal,toolExecutions,plannedTools,earlyExit,queued);
                store.Complete(session,"completed",warning);session=null;lock(_sync){_stage="completed";_warning=warning;_historyDecision="pending";_benchmark=benchmark;}
            }
            catch(OperationCanceledException){store.Complete(session,"cancelled","사용자 중지");session=null;throw;}
            catch(Exception ex){store.Complete(session,"failed",ex.Message);session=null;throw;}
            finally
            {
                // The runner goes back to its earlier QoS while idle with models kept loaded; a dead runner is only noted.
                try{speed?.Dispose();}finally{awake.Dispose();}
                Child child;lock(_sync)child=_child;
                long failures=Interlocked.Read(ref _failed);
                AgentDiagnostics.Write("NEUROCLE_RUN","Device="+config.device+":"+config.deviceIndex+" | Total="+Interlocked.Read(ref _total)+" | Processed="+Interlocked.Read(ref _processed)+" | Failed="+failures+" | CamWarnings="+Interlocked.Read(ref _camWarnings)+
                    " | WallMs="+run.ElapsedMilliseconds+" | ChildCpuMs="+(child?.CpuMilliseconds()??-1)+" | ProcessorCount="+Environment.ProcessorCount+
                    " | Parallelism="+config.parallelism+" | PredictMs="+(long)TimeSpan.FromTicks(predictTicks).TotalMilliseconds);
                // Field experiment: one line per run (never per image), only when the runner reported the feature at load.
                if(inspecting?.SharedInputFeature!=null)
                    AgentDiagnostics.Write("NEUROCLE_SHARED_INPUT","Run | Feature="+OneLine(inspecting.SharedInputFeature)+" | SharedImages="+(inspecting.SharedReplies-sharedImages)+
                        " | SharedFailed="+(inspecting.SharedFailures-sharedFailed)+" | Processed="+Interlocked.Read(ref _processed)+" | Failed="+failures+" | Parallelism="+config.parallelism+
                        " | Verified=false");
                try{if(writer!=null){writer.Dispose();lock(_sync)_outputs=writer.Paths;}}finally{store.Dispose();}
                // Only our disposable queue, never user images, logs, models, or result DBs.
                try{if(File.Exists(queuePath))File.Delete(queuePath);}catch(IOException){}
            }
        }
        // One line, bounded: SDK messages can carry native text and line breaks.
        private static string OneLine(string value)
        {
            string message=new string((value??"").Select(c=>char.IsControl(c)?' ':c).ToArray()).Trim();
            return message.Length>300?message.Substring(0,300)+"…":message;
        }
        // Timing summary of a completed run, returned in status and saved as JSON next to the result CSV. Timing only:
        // a Flowchart stops at its first NG while independent .net models all run, so neither speed nor results are claimed equivalent.
        private Dictionary<string,object> Benchmark(Config config,string csvPath,long elapsedMs,double predictMs,long processed,long failed,long toolExecutions,long plannedTools,long earlyExit,Dictionary<string,long> queued)
        {
            var models=config.positions.SelectMany(p=>p.models).ToList();
            long loadMs;string sdkVersion;string[] outputs;Dictionary<string,Metadata> metadata;
            lock(_sync){loadMs=_loadMs;sdkVersion=_sdk?.Version??"";outputs=_outputs;metadata=_metadata.ToDictionary(m=>m.id,StringComparer.Ordinal);}
            string reportPath=Path.Combine(config.outputRoot,Path.GetFileNameWithoutExtension(csvPath)+"_benchmark.json"),reportError="";
            int effective=config.positions.Max(p=>Math.Min(config.parallelism,p.models.Count));
            var summary=new Dictionary<string,object>
            {
                {"mode",models.Any(m=>IsFlowchart(m.path))?"flowchart":effective>1?"net-parallel":"serial"},
                {"device",config.device},{"deviceIndex",config.deviceIndex},{"parallelism",config.parallelism},{"effectiveParallelism",effective},
                {"loadMs",loadMs},{"elapsedMs",elapsedMs},{"predictMs",(long)Math.Round(predictMs)},
                {"processed",processed},{"failed",failed},{"total",Interlocked.Read(ref _total)},{"partial",failed>0},
                {"toolExecutions",toolExecutions},{"plannedToolExecutions",plannedTools},{"earlyExitImages",earlyExit},
                {"imagesPerSecond",elapsedMs>0?Math.Round(processed*1000.0/elapsedMs,3):0},{"reportFile",reportPath},{"reportError",""}
            };
            var report=new Dictionary<string,object>(summary)
            {
                {"schema","visionqc-neurocle-benchmark/1"},{"createdUtc",DateTime.UtcNow.ToString("o",CultureInfo.InvariantCulture)},
                {"agentVersion",Program.AgentVersion},{"sdkVersion",sdkVersion},
                {"settings",new {config.fp16,config.thresholdFlag,config.channels,saveCam=config.saveFlowchartCam}},
                {"positions",config.positions.Select(p=>new {p.name,images=queued[p.key],models=p.models.Select(m=>new {file=Path.GetFileName(m.path),format=Path.GetExtension(m.path).ToLowerInvariant(),tools=metadata[m.id].toolNames}).ToArray()}).ToArray()},
                {"resultFiles",outputs.Select(Path.GetFileName).ToArray()},
                {"note","Timing summary only. Flowchart stops at the first NG stage; independent .net models all run. Compare results separately."}
            };
            string temporary=reportPath+".tmp";
            try
            {
                File.WriteAllText(temporary,_json.Serialize(report),new UTF8Encoding(false));
                File.Move(temporary,reportPath);
            }
            catch(Exception ex) when(ex is IOException||ex is UnauthorizedAccessException)
            {
                // The results are complete and kept; only the timing file is missing, and the status says so.
                try{File.Delete(temporary);}catch(IOException){}catch(UnauthorizedAccessException){}
                reportError=OneLine(ex.Message);summary["reportFile"]="";summary["reportError"]=reportError;
                AgentDiagnostics.Write("NEUROCLE_BENCHMARK_FAILED","Path="+reportPath+" | "+reportError);
            }
            AgentDiagnostics.Write("NEUROCLE_BENCHMARK","Mode="+summary["mode"]+" | Device="+config.device+":"+config.deviceIndex+" | Parallelism="+config.parallelism+" | LoadMs="+loadMs+
                " | ElapsedMs="+elapsedMs+" | PredictMs="+summary["predictMs"]+" | Processed="+processed+" | Failed="+failed+" | ToolExecutions="+toolExecutions);
            return summary;
        }
        private void RecordFailure(string position,string path,ImageFailure failure)
        {
            string message=OneLine(failure.Message);
            Interlocked.Increment(ref _failed);
            lock(_sync)
            {
                _failures.Enqueue(new ImageFailureInfo{position=position,fileName=Path.GetFileName(path),kind=failure.Kind,message=message});
                while(_failures.Count>RecentFailureLimit)_failures.Dequeue();
            }
            // Every recoverable failure is logged; AgentDiagnostics rotates the log file by size.
            AgentDiagnostics.Write("NEUROCLE_IMAGE_FAILED","Kind="+failure.Kind+" | Position="+position+" | Path="+path+" | "+message);
        }
        // Only files under this run's managed heatmap folder named for this queue item.
        private static void RemoveCam(string camDirectory,long id)
        {
            try
            {
                if(!Directory.Exists(camDirectory))return;
                foreach(string file in Directory.GetFiles(camDirectory,id.ToString(CultureInfo.InvariantCulture)+"_*.png"))File.Delete(file);
            }
            catch(IOException){}
            catch(UnauthorizedAccessException){}
        }
        private void Validate(Config config,bool simulate)
        {
            if(config==null)throw new InvalidDataException("뉴로클 설정이 비어 있습니다.");
            if(string.IsNullOrWhiteSpace(config.runtimeDirectory))
            {
                // A run stays on the SDK its models were loaded with; a new load uses the detected installation.
                var sdk=NeurocleSdk.Discover();
                if(sdk==null)throw new InvalidDataException("설치된 Neuro-R SDK를 찾지 못했습니다. Neuro-R SDK 폴더를 선택하세요.");
                config.runtimeDirectory=sdk.Directory;
            }
            string binding=Path.Combine(config.runtimeDirectory,"csharp","nrt.cs");
            foreach(string path in new[]{binding,Path.Combine(config.runtimeDirectory,"lib","Release","nrt.dll")})if(!File.Exists(path))throw new FileNotFoundException("Neuro-R SDK 파일이 없습니다: "+path);
            bool? flowchartAvailable=null;
            bool openVino=config.device==NeurocleOpenVino.Device;
            if(config.device!="gpu"&&config.device!="cpu"&&!openVino)throw new InvalidDataException("CPU, CUDA GPU 또는 OpenVINO CPU를 선택하세요.");
            if(config.deviceIndex<0||config.deviceIndex>255||(config.device!="gpu"&&config.deviceIndex!=0))throw new InvalidDataException("CPU·OpenVINO CPU 장치 번호는 0, GPU는 유효한 번호를 사용하세요.");
            if(openVino)
            {
                // Attempt only what the selected SDK exposes; a refusal later is reported as observed, never moved to another device.
                var support=NeurocleOpenVino.Inspect(config.runtimeDirectory);
                if(!support.Attemptable)throw new InvalidDataException("OpenVINO CPU를 사용할 수 없습니다: "+support.Reason);
                if(config.fp16)throw new InvalidDataException("OpenVINO CPU는 FP32로만 시도합니다. FP16을 끄세요 (FP16 동작은 검증되지 않았습니다).");
                if(config.parallelism>1)throw new InvalidDataException("OpenVINO CPU 병렬 추론은 아직 검증 전이라 1(순차)만 사용합니다.");
                // .nrfc goes through FlowchartV2 with the documented OpenVINO-CPU selector (NRT_DOC 5.0 FlowchartV2/Device):
                // the attempt is allowed, while whether a given export loads and matches CPU/CUDA is decided in the field.
                foreach(var model in config.positions?.Where(p=>p?.models!=null).SelectMany(p=>p.models).Where(m=>!string.IsNullOrWhiteSpace(m?.path))??Enumerable.Empty<Model>())
                {
                    if(string.Equals(Path.GetExtension(model.path),".nrpd",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException(".nrpd는 GPU에 최적화된 Predictor입니다. OpenVINO CPU에는 .net 모델을 선택하세요: "+(model.name??Path.GetFileName(model.path)));
                }
            }
            if(config.channels!=1&&config.channels!=3)throw new InvalidDataException("이미지 채널은 1 또는 3입니다.");
            if(config.heatmapAlpha<0||config.heatmapAlpha>100||config.heatmapAlphaCut<0||config.heatmapAlphaCut>255)throw new InvalidDataException("HeatMap Alpha는 0~100, Alpha Cut은 0~255입니다.");
            if(config.parallelism<1||config.parallelism>MaxParallelism)throw new InvalidDataException("병렬 추론 수는 1~"+MaxParallelism+"입니다.");
            if(config.positions==null||config.positions.Count==0||config.positions.Count>64)throw new InvalidDataException("검사할 Position을 선택하세요.");
            // Each parallel worker needs its own independent standalone Predictor; Flowchart and .nrpd stay serial.
            if(config.parallelism>1)
                foreach(var model in config.positions.Where(p=>p?.models!=null).SelectMany(p=>p.models).Where(m=>!string.IsNullOrWhiteSpace(m?.path)))
                    if(!string.Equals(Path.GetExtension(model.path),".net",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("병렬 추론은 모든 모델이 .net일 때만 사용할 수 있습니다: "+(model.name??Path.GetFileName(model.path)));
            var ids=new HashSet<string>(StringComparer.Ordinal);var keys=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var posNames=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var p in config.positions)
            {
                if(p==null||string.IsNullOrWhiteSpace(p.key)||string.IsNullOrWhiteSpace(p.name)||!keys.Add(p.key)||!posNames.Add(p.name))throw new InvalidDataException("Position 이름·키가 비어 있거나 중복입니다.");
                if(p.models==null||p.models.Count==0||p.models.Count>64)throw new InvalidDataException("Position별 모델은 1~64개입니다.");
                foreach(var model in p.models)
                {
                    if(model==null||string.IsNullOrWhiteSpace(model.id)||!ids.Add(model.id))throw new InvalidDataException("모델 ID가 비어 있거나 중복입니다.");
                    if(string.IsNullOrWhiteSpace(model.path))throw new InvalidDataException(p.name+": 모델 파일을 선택하세요.");
                    // The display name only labels messages; results use SDK names.
                    model.path=Path.GetFullPath(model.path);model.name=string.IsNullOrWhiteSpace(model.name)?Path.GetFileNameWithoutExtension(model.path):model.name.Trim();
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
            var value=new StringBuilder(config.device+"|"+config.deviceIndex+"|"+config.fp16+"|"+config.thresholdFlag+"|"+config.saveFlowchartCam);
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
        // Without a child nothing is loaded: drop models, runtime device and version so status never describes a dead runtime.
        private void CloseChild() {Child child;lock(_sync){child=_child;_child=null;_ready=false;_metadata=new List<Metadata>();_signature="";_sdk=null;_runtime=null;_loadMs=0;}_childSafeDispose(child);}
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
            // Cancellation, an image-scoped reply, or a run-setting/storage reply (child idle and in sync) pass through.
            // Everything else leaves the child unusable or out of step and becomes a WorkerFailure.
            // True from sending a request until its reply is taken: the child is mid-request and out of step if abandoned.
            private volatile bool _inFlight;
            internal bool InFlight {get {return _inFlight;}}
            // Shared-InputV2 field experiment: state the runner reported at load (null: not requested), and images it ran that way.
            internal string SharedInputFeature;
            private long _sharedReplies,_sharedFailures;
            internal long SharedReplies {get {return Interlocked.Read(ref _sharedReplies);}}
            internal long SharedFailures {get {return Interlocked.Read(ref _sharedFailures);}}
            // stopGrace: after cancellation, keep waiting this long for the reply already owed (zero: stop at once).
            internal Reply Exchange(object request,TimeSpan timeout,CancellationToken token,TimeSpan stopGrace=default(TimeSpan))
            {
                token.ThrowIfCancellationRequested();
                string line;
                try {line=Receive(request,timeout,token,stopGrace);}
                catch(OperationCanceledException){throw;}
                catch(WorkerFailure){throw;}
                catch(Exception ex){throw new WorkerFailure(ex.Message);}
                Reply reply;
                try {reply=new JavaScriptSerializer{MaxJsonLength=8*1024*1024}.Deserialize<Reply>(line);}
                catch(Exception ex){throw new WorkerFailure("뉴로클 응답을 해석할 수 없습니다: "+ex.Message);}
                if(reply==null)throw new WorkerFailure("빈 뉴로클 응답");
                if(reply.sharedInput){if(reply.ok)Interlocked.Increment(ref _sharedReplies);else Interlocked.Increment(ref _sharedFailures);}
                if(reply.ok)return reply;
                string error=reply.error??"뉴로클 오류";
                switch(reply.scope)
                {
                    case "image": throw new ImageFailure(string.IsNullOrEmpty(reply.kind)?"sdk":reply.kind,error);
                    case "config": throw new InvalidDataException(error);
                    case "storage": throw new IOException(error);
                    default: throw new WorkerFailure(error);
                }
            }
            private string Receive(object request,TimeSpan timeout,CancellationToken token,TimeSpan stopGrace)
            {
                _inFlight=true;
                _process.StandardInput.WriteLine(new JavaScriptSerializer{MaxJsonLength=8*1024*1024}.Serialize(request));var watch=Stopwatch.StartNew();
                Stopwatch stopping=null;
                while(true)
                {
                    if(token.IsCancellationRequested)
                    {
                        if(stopping==null)stopping=Stopwatch.StartNew();
                        if(stopping.Elapsed>=stopGrace)throw new OperationCanceledException(token);
                    }
                    string line;
                    if(_replies.TryTake(out line,100)){_inFlight=false;return line;}
                    if(_process.HasExited){_process.WaitForExit();string detail;lock(_diagnostics)detail=_diagnostics.ToString();throw new WorkerFailure("Neuro-R SDK 프로세스가 종료되었습니다 (종료 코드 "+_process.ExitCode+"). "+(string.IsNullOrWhiteSpace(detail)?"SDK가 상세 오류를 반환하지 않았습니다. Neuro-R 설치·라이선스·장치 환경을 확인하세요.":detail));}
                    if(watch.Elapsed>timeout)throw new WorkerFailure("Neuro-R SDK 응답 제한 시간 초과: "+timeout.TotalMinutes+"분");
                }
            }
            // The runner is the process that runs Neuro-R inference: the QoS hint goes to it through our own handle,
            // so its JSON stdout is never involved and no SDK thread state is touched.
            internal IDisposable PreferExecutionSpeed(){return InspectionPower.PreferExecutionSpeed(_process,"NeurocleRunner");}
            // Native CPU time of the child, for telling CPU inference from GPU inference in the diagnostics log.
            internal long CpuMilliseconds(){try{return _process.HasExited?-1:(long)_process.TotalProcessorTime.TotalMilliseconds;}catch{return -1;}}
            public void Dispose(){if(_disposed)return;_disposed=true;try{if(!_process.HasExited)_process.Kill();_process.WaitForExit(3000);}catch{} _process.Dispose(); /* Event callbacks finish before their bounded queue can be collected. */}
        }
    }

    // Checks a short fixed list of folders: no drive sweep and no registry access.
    internal sealed class NeurocleSdk
    {
        private static readonly object Sync=new object();
        private static NeurocleSdk _found;
        private static DateTime _checkedUtc;
        internal string Directory {get;private set;}
        internal string Version {get;private set;}
        internal NeurocleOpenVino OpenVino {get;private set;}

        internal NeurocleSdk WithRuntimeVersion(string version)
        {
            const string prefix="NRT_VERSION_";
            version=(version??"").Trim();
            if(version.StartsWith(prefix,StringComparison.Ordinal))version=version.Substring(prefix.Length).Replace('_','.');
            return new NeurocleSdk{Directory=Directory,Version=string.IsNullOrEmpty(version)?Version:version,OpenVino=OpenVino};
        }

        internal static NeurocleSdk Discover()
        {
            lock(Sync)
            {
                // Status is polled continuously, so avoid probing redirected folders on every request.
                if((DateTime.UtcNow-_checkedUtc).TotalSeconds<30)return _found;
                _found=Candidates().Where(IsSdk).Select(Describe).FirstOrDefault();
                _checkedUtc=DateTime.UtcNow;
                return _found;
            }
        }
        internal static NeurocleSdk Describe(string directory)
        {
            string full=Path.GetFullPath(directory),version="";
            try
            {
                var info=FileVersionInfo.GetVersionInfo(Path.Combine(full,"lib","Release","nrt.dll"));
                version=(string.IsNullOrWhiteSpace(info.FileVersion)?info.ProductVersion:info.FileVersion)??"";
                if(!version.Any(c=>c>='1'&&c<='9'))version="";
            }
            catch(IOException){}
            return new NeurocleSdk{Directory=full,Version=version.Trim(),OpenVino=NeurocleOpenVino.Inspect(full)};
        }
        private static IEnumerable<string> Candidates()
        {
            yield return Environment.GetEnvironmentVariable("VISIONQC_NEUROCLE_SDK");
            yield return Under(Environment.SpecialFolder.MyDocuments,"Neuro-R");
            // MyDocuments can be redirected (OneDrive) while the SDK stays in the local profile.
            yield return Under(Environment.SpecialFolder.UserProfile,@"Documents\Neuro-R");
            yield return Under(Environment.SpecialFolder.CommonDocuments,"Neuro-R");
            yield return Under(Environment.SpecialFolder.ProgramFiles,"Neuro-R");
        }
        private static string Under(Environment.SpecialFolder folder,string relative)
        {string root=Environment.GetFolderPath(folder);return root.Length==0?null:Path.Combine(root,relative);}
        private static bool IsSdk(string directory)
        {
            if(string.IsNullOrWhiteSpace(directory))return false;
            try {return Path.IsPathRooted(directory)&&File.Exists(Path.Combine(directory,"csharp","nrt.cs"))&&File.Exists(Path.Combine(directory,"lib","Release","nrt.dll"));}
            catch(ArgumentException){return false;}
        }
    }

    // Whether VisionQC may *attempt* OpenVINO CPU with this SDK: the binding's DevType has the official
    // DEVICE_OPEN_VINO_CPU member (Neuro-R 5.0.4: CPU=6, GPU=7, NPU=8; the deprecated DEVICE_OPEN_VINO is never used),
    // the standalone PredictorV2 API exists (OpenVINO never falls back to the V1 Predictor), and lib\Release carries the
    // OpenVINO core and CPU plugin. Attemptable is not model support: whether a model exported with or without OpenVINO
    // loads, and whether its results match CPU/CUDA, is decided only by an actual load and an A/B run with the licensed
    // model, which the Agent logs as observed.
    internal sealed class NeurocleOpenVino
    {
        // Device value of the API/Web setting; "cpu" and "gpu" keep their meaning.
        internal const string Device="openvino-cpu";
        // The only DevType member VisionQC sends to the runner for OpenVINO.
        internal const string CpuMember="DEVICE_OPEN_VINO_CPU";
        private static readonly string[] CoreFiles={"openvino.dll","inference_engine.dll"};
        private static readonly string[] CpuPluginFiles={"openvino_intel_cpu_plugin.dll","MKLDNNPlugin.dll"};
        internal bool Attemptable {get;private set;}
        // DevType member name sent to the runner, which parses it at run time (legacy bindings without it still compile).
        internal string Member {get;private set;}
        internal string Reason {get;private set;}
        internal string[] RuntimeFiles {get;private set;}

        internal static NeurocleOpenVino Inspect(string sdkDirectory)
        {
            var result=new NeurocleOpenVino{Member="",RuntimeFiles=new string[0]};
            try
            {
                string binding=File.ReadAllText(Path.Combine(sdkDirectory,"csharp","nrt.cs"));
                bool cpuMember=DevTypeMembers(binding).Contains(CpuMember,StringComparer.Ordinal);
                string lib=Path.Combine(sdkDirectory,"lib","Release");
                var known=CoreFiles.Concat(CpuPluginFiles).ToArray();
                result.RuntimeFiles=System.IO.Directory.Exists(lib)
                    ? System.IO.Directory.EnumerateFiles(lib,"*.dll",SearchOption.AllDirectories).Select(Path.GetFileName)
                        .Where(name=>known.Contains(name,StringComparer.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(name=>name,StringComparer.OrdinalIgnoreCase).ToArray()
                    : new string[0];
                if(!cpuMember)result.Reason="SDK C# API의 DevType에 "+CpuMember+"가 없습니다.";
                else if(!NeurocleService.PredictorV2BindingAvailable(binding))result.Reason="OpenVINO CPU에는 PredictorV2 API가 필요합니다 (V1 Predictor로 대체하지 않습니다).";
                else if(!result.RuntimeFiles.Intersect(CoreFiles,StringComparer.OrdinalIgnoreCase).Any())result.Reason="lib\\Release에 OpenVINO Runtime(openvino.dll)이 없습니다.";
                else if(!result.RuntimeFiles.Intersect(CpuPluginFiles,StringComparer.OrdinalIgnoreCase).Any())result.Reason="lib\\Release에 OpenVINO CPU plugin이 없습니다.";
                else {result.Attemptable=true;result.Member=CpuMember;result.Reason="시도 가능 · 모델별 지원과 결과 일치는 실제 로드와 A/B로 확인해야 합니다.";}
            }
            catch(Exception ex) when(ex is IOException||ex is UnauthorizedAccessException||ex is ArgumentException||ex is NotSupportedException)
            {result.Reason="SDK 파일을 확인하지 못했습니다: "+ex.Message;}
            return result;
        }

        // Member names of every `enum DevType` in the generated binding, comments removed.
        internal static IEnumerable<string> DevTypeMembers(string binding)
        {
            foreach(Match match in Regex.Matches(binding,@"\benum\s+DevType\s*(?::\s*\w+\s*)?\{([^}]*)\}"))
            {
                string body=Regex.Replace(Regex.Replace(match.Groups[1].Value,@"/\*.*?\*/","",RegexOptions.Singleline),@"//[^\r\n]*","");
                foreach(string item in body.Split(','))
                {
                    string name=item.Split('=')[0].Trim();
                    if(Regex.IsMatch(name,@"^[A-Za-z_]\w*$"))yield return name;
                }
            }
        }
    }
}
