using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
internal static class NeurocleServiceTests
{
 static readonly JavaScriptSerializer Json=new JavaScriptSerializer{MaxJsonLength=8*1024*1024};
 static Type Type;static object Service;
 static object Call(string method,params object[] args){try{return Type.GetMethod(method,BindingFlags.Instance|BindingFlags.NonPublic).Invoke(Service,args);}catch(TargetInvocationException ex){throw ex.InnerException;}}
 static Dictionary<string,object> Map(object value){return Json.Deserialize<Dictionary<string,object>>(Json.Serialize(value));}
 static Dictionary<string,object> Wait(){var sw=Stopwatch.StartNew();while(sw.Elapsed.TotalSeconds<60){var status=Map(Call("Status"));if(!(bool)status["busy"])return status;Thread.Sleep(25);}throw new Exception("fixture timed out");}
 static void Assert(bool value,string message){if(!value)throw new Exception(message);}
 // This process's Agent diagnostics log, redirected into the fixture folder.
 static string LogPath;
 static List<string> LogLines(){using(var stream=new FileStream(LogPath,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))using(var reader=new StreamReader(stream,Encoding.UTF8))return reader.ReadToEnd().Split('\n').ToList();}
 // Reads a saved history value through the SQLite provider the Agent already loaded (no extra test reference).
 static object Scalar(string database,string sql)
 {
  var type=AppDomain.CurrentDomain.GetAssemblies().Select(a=>a.GetType("System.Data.SQLite.SQLiteConnection",false)).First(t=>t!=null);
  var connectionApi=type.GetInterface("System.Data.IDbConnection");
  var connection=(IDisposable)Activator.CreateInstance(type,"Data Source="+database+";Version=3;");
  try
  {
   connectionApi.GetMethod("Open").Invoke(connection,null);
   var command=connectionApi.GetMethod("CreateCommand").Invoke(connection,null);
   var commandApi=command.GetType().GetInterface("System.Data.IDbCommand");
   commandApi.GetProperty("CommandText").SetValue(command,sql,null);
   try{return commandApi.GetMethod("ExecuteScalar").Invoke(command,null);}finally{((IDisposable)command).Dispose();}
  }
  finally{connection.Dispose();}
 }
 static void Main(string[] args)
 {try{Run(args);}catch(Exception ex){Console.WriteLine("FAIL TYPE: "+ex.GetType().FullName);Console.WriteLine("FAIL MESSAGE: "+ex.Message);File.WriteAllText(Path.Combine(args[0],"failure.txt"),ex.GetType().FullName+"\n"+ex.Message+"\n"+ex.StackTrace);Environment.ExitCode=1;}}
 static void Run(string[] args)
 {
  string root=Path.GetFullPath(args[0]);Directory.CreateDirectory(root);var assembly=Assembly.LoadFrom(Path.GetFullPath(args[1]));Type=assembly.GetType("VisionQC.LocalAgent.Services.NeurocleService",true);
  assembly.GetType("VisionQC.LocalAgent.Services.AgentDiagnostics",true).GetMethod("Initialize",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,new object[]{root,"neurocle-test","fixture"});
  LogPath=Path.Combine(root,"logs","agent-neurocle-test-"+Process.GetCurrentProcess().Id+".log");
  Assert(File.Exists(LogPath),"diagnostics log redirected to the fixture folder");
  Service=Activator.CreateInstance(Type,BindingFlags.Instance|BindingFlags.NonPublic,null,new object[]{Path.Combine(root,"data")},null);
  try
  {
   string sdk=Path.Combine(root,"sdk"),images=Path.Combine(root,"images"),output=Path.Combine(root,"output");
   Directory.CreateDirectory(Path.Combine(sdk,"csharp"));Directory.CreateDirectory(Path.Combine(sdk,"lib","Release"));Directory.CreateDirectory(Path.Combine(images,"Delet"));Directory.CreateDirectory(Path.Combine(images,"sub"));Directory.CreateDirectory(output);
   File.Copy(args[2],Path.Combine(sdk,"csharp","nrt.cs"),true);File.WriteAllText(Path.Combine(sdk,"lib","Release","nrt.dll"),"SYNTHETIC FIXTURE");
   // Detection before load: configured folder is found, and a DLL without version metadata claims no version.
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_SDK",sdk);
   var detected=Map(Call("Status"));
   Assert((string)detected["runtimeDirectory"]==sdk&&(string)detected["sdkVersion"]=="","SDK detected before load without an invented version");
   string dll=Path.Combine(sdk,"lib","Release","nrt.dll");File.Copy(args[1],dll,true);
   string dllVersion=FileVersionInfo.GetVersionInfo(dll).FileVersion;
   string model=Path.Combine(root,"fixture.net");File.WriteAllText(model,"SYNTHETIC FIXTURE");
   File.WriteAllText(Path.Combine(images,"20260201_120000_ok.png"),"fixture");File.WriteAllText(Path.Combine(images,"20260202_120000_ng.png"),"fixture");File.WriteAllText(Path.Combine(images,"sub","20260203_120000_ng.png"),"fixture");File.WriteAllText(Path.Combine(images,"Delet","excluded.png"),"fixture");
   var config=new {runtimeDirectory=sdk,device="cpu",deviceIndex=0,channels=3,thresholdFlag=true,csvMaxRows=2,outputRoot=output,exclusionFolderNames=new[]{"Delet"},positions=new[]{
    new {key="tca",name="TCA",imageRoots=new[]{images,Path.Combine(images,"sub")},models=new[]{new {id="tca/a",name="Crack, A",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true},new {id="tca/b",name="Edge",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true}}},
    new {key="bca",name="BCA",imageRoots=new[]{images},models=new[]{new {id="bca/a",name="Crack, A",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true},new {id="bca/b",name="Edge",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true}}}}};
   string body=Json.Serialize(config);
   string flowchart=Path.ChangeExtension(model,".nrfc");
   File.WriteAllText(flowchart,"SYNTHETIC FORMAT FIXTURE");
   var unsupported=Map(Call("Begin",body.Replace(Json.Serialize(model),Json.Serialize(flowchart)),false));
   Assert(!(bool)unsupported["ok"]&&unsupported["error"].ToString().Contains(".nrfc Flowchart"),"Flowchart requires its own integration");
   string bindingPath=Path.Combine(sdk,"csharp","nrt.cs");
   // A binding can advertise a partial API. It must not prevent standalone Predictor use.
   File.AppendAllText(bindingPath,"\nnamespace nrt { public class FlowchartV2 { public void get_result_by_model_idx() {} } }\n");
   Assert(!(bool)Map(Call("Begin",body,true))["ok"],"run requires matching loaded models");
   Assert((bool)Map(Call("Begin",body,false))["ok"],"load accepted");var loaded=Wait();Assert((bool)loaded["ready"],"synthetic model load: "+loaded["error"]);
   Assert((string)loaded["runtimeDirectory"]==sdk&&(string)loaded["sdkVersion"]==dllVersion,"status reports the loaded DLL version");
   string incompatibleSdk=Path.Combine(root,"incompatible-sdk");
   Directory.CreateDirectory(Path.Combine(incompatibleSdk,"csharp"));
   Directory.CreateDirectory(Path.Combine(incompatibleSdk,"lib","Release"));
   File.WriteAllText(Path.Combine(incompatibleSdk,"csharp","nrt.cs"),"not C#");
   File.Copy(dll,Path.Combine(incompatibleSdk,"lib","Release","nrt.dll"),true);
   var invalid=Map(Call("Begin",body.Replace(Json.Serialize(sdk),Json.Serialize(incompatibleSdk)),false));
   Assert((bool)invalid["ok"],"manual SDK compile scheduled");
   var invalidStatus=Wait();
   Assert((string)invalidStatus["stage"]=="failed"&&(string)invalidStatus["runtimeDirectory"]==sdk,
       "failed manual SDK does not replace the available autodetected SDK");
   Assert(LogLines().Any(line=>line.Contains("NEUROCLE_LOAD_FAILED | Device=cpu:0 | FP16=False | Models=4 | Phase=compile")),"load failure before any SDK call is logged with the selected device and phase");
   Assert((bool)Map(Call("Begin",body.Replace(Json.Serialize(sdk),"\u0022\u0022"),false))["ok"]&&(bool)Wait()["ready"],"automatic SDK still loads after manual failure");
   Assert(!(bool)Map(Call("Begin",body.Replace("\"policyConfirmed\":true","\"policyConfirmed\":false"),true))["ok"],"policy must be confirmed");
   Assert((bool)Map(Call("Begin",body,true))["ok"],"simulation accepted");var done=Wait();Assert((string)done["stage"]=="completed","simulation failed: "+done["error"]);
   Assert(Convert.ToInt64(done["total"])==6&&Convert.ToInt64(done["processed"])==6,"overlapping roots deduplicate per position and exclude Delet");
   Assert(LastPower("POWER_REQUEST | Neurocle simulation |").EndsWith("Released | Clear=OK | Close=OK")&&LastPower("POWER_QOS | NeurocleRunner |").Contains("Restore=")&&LastPower("POWER_QOS | NeurocleRunner |").EndsWith("Result=OK"),
    "completed run released its sleep request and restored the idle runner's QoS");
   AssertPowerBalanced("first run");
   string run=(string)done["runId"];var outputs=((System.Collections.ArrayList)done["outputFiles"]).Cast<object>().ToArray();Assert(outputs.Length==3,"partitioned CSV: 6 rows split at 2");
   string header=File.ReadLines((string)outputs[0]).First();
   Assert(header.Contains(",SYNTHETIC TEST MODEL [fixture]_result,")&&header.Contains(",SYNTHETIC TEST MODEL [fixture] #2_result,"),"single models use SDK names with distinct keys: "+header);
   Assert(!header.Contains("Crack, A")&&!header.Contains("Edge_"),"display names are not Tool names");
   var storeType=assembly.GetType("VisionQC.LocalAgent.Persistence.SqliteRunStore",true);
   var history=Activator.CreateInstance(storeType,BindingFlags.Instance|BindingFlags.NonPublic,null,new object[]{Path.Combine(root,"history.sqlite")},null);
   try
   {
    Assert((string)Map(Call("SaveHistory",history,Json.Serialize(new {runId=run,decision="discard"})))["historyDecision"]=="discarded","No does not delete source results");
    Assert(!File.Exists(Path.Combine(root,"history.sqlite")),"No creates no permanent history DB");
    Assert((string)Map(Call("SaveHistory",history,Json.Serialize(new {runId=run,decision="save"})))["historyDecision"]=="saved","explicit save after No");
    Assert((bool)Map(Call("SaveHistory",history,Json.Serialize(new {runId=run,decision="save"})))["ok"],"repeated save is idempotent");
   }finally{((IDisposable)history).Dispose();}
   var analysisType=assembly.GetType("VisionQC.LocalAgent.Services.AnalysisService",true);
   var analysis=Activator.CreateInstance(analysisType,BindingFlags.Instance|BindingFlags.NonPublic,null,new object[]{Path.Combine(root,"analysis-cache")},null);
   try
   {
    var bound=Map(Call("Bind",analysis,Json.Serialize(new {runId=run})));string analysisId=(string)bound["analysisId"];
    var statusMethod=analysisType.GetMethod("Status",BindingFlags.Instance|BindingFlags.NonPublic);string analysisBody=Json.Serialize(new {analysisId=analysisId});
    for(int i=0;(bool)bound["running"]&&i<1000;i++){Thread.Sleep(10);bound=Map(statusMethod.Invoke(analysis,new object[]{analysisBody}));}
    Assert((bool)bound["ok"]&&(bool)bound["completed"],"native results bind to existing analysis pipeline");
    bound=Map(analysisType.GetMethod("Dashboard",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(analysis,new object[]{analysisBody}));
    for(int i=0;(bool)bound["running"]&&i<1000;i++){Thread.Sleep(10);bound=Map(statusMethod.Invoke(analysis,new object[]{analysisBody}));}
    Assert((bool)bound["ok"]&&(bool)bound["completed"],"dashboard projection completes");
    var dashboard=(Dictionary<string,object>)bound["result"];
    Assert(Convert.ToInt64(dashboard["rawRowCount"])==6&&Convert.ToInt64(dashboard["uniqueCellCount"])==3&&Convert.ToInt64(dashboard["ngCellCount"])==2,"dashboard counts cells across positions correctly");
   }finally{((IDisposable)analysis).Dispose();}
   Assert(!Directory.GetFiles(Path.Combine(root,"data"),"queue.sqlite",SearchOption.AllDirectories).Any(),"transient queue removed");
   Assert((bool)Map(Call("Begin",body.Replace("\"csvMaxRows\":2","\"csvMaxRows\":1").Replace("\"outputRoot\":","\"csvSplitByDate\":true,\"outputRoot\":"),true))["ok"],"date split accepts updated output settings without reloading models");
   var dated=Wait();Assert((string)dated["stage"]=="completed","date-split run completes");
   var datedOutputs=((System.Collections.ArrayList)dated["outputFiles"]).Cast<string>().ToArray();Assert(datedOutputs.Length==6&&datedOutputs.All(p=>Path.GetFileName(p).Contains("_2026-02-")),"date and one-row limits both apply");
   // Changed model file invalidates ready signature; old GPU/native objects cannot be reused.
   File.AppendAllText(model,"changed");Assert(!(bool)Map(Call("Begin",body,true))["ok"],"modified model cannot reuse loaded runtime");
   Assert((bool)Map(Call("Begin",body,false))["ok"],"reload");Wait();
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_SLOW","1");
   Assert((bool)Map(Call("Begin",body,false))["ok"],"slow child reload");Wait();
   // Stop during an image (each slow predict takes 3 s, within the stop grace): the in-flight image finishes and is recorded,
   // the run ends between images, and the loaded models stay usable without a reload.
   Assert((bool)Map(Call("Begin",body,true))["ok"],"slow run start");Thread.Sleep(1000);Call("Stop");var cancelled=Wait();
   Assert((string)cancelled["stage"]=="cancelled"&&(bool)cancelled["ready"]&&cancelled["runtime"]!=null,"stop between images keeps the loaded runtime: "+Json.Serialize(cancelled));
   Assert(Convert.ToInt64(cancelled["processed"])==1&&Rows(cancelled).Count==1,"the in-flight image is completed and recorded before stopping: "+cancelled["processed"]);
   Assert(LogLines().Any(line=>line.Contains("NEUROCLE_STOP | Models kept loaded")),"kept runtime is logged");
   // Models stay loaded, but the batch is over: no sleep request remains and the idle runner is back to its earlier QoS.
   Assert(LastPower("POWER_REQUEST | Neurocle simulation |").Contains("Released")&&LastPower("POWER_QOS | NeurocleRunner |").Contains("Restore=")&&LastPower("POWER_QOS | NeurocleRunner |").EndsWith("Result=OK"),
    "Stop with models kept releases the batch power hints");
   AssertPowerBalanced("stop keeps models");
   Assert(!(bool)Map(Call("SaveHistory",null,Json.Serialize(new {runId=(string)cancelled["runId"],decision="save"})))["ok"],"a stopped run is not saved to history");
   // The in-flight reply does not arrive within the grace: the child owes a reply, so it is closed and the models unload.
   var grace=Type.GetField("StopGrace",BindingFlags.Static|BindingFlags.NonPublic);grace.SetValue(null,TimeSpan.FromMilliseconds(500));
   try
   {
    Assert((bool)Map(Call("Begin",body,true))["ok"],"run again after stop without reloading");Thread.Sleep(1000);Call("Stop");var hard=Wait();
    Assert((string)hard["stage"]=="cancelled"&&!(bool)hard["ready"]&&hard["runtime"]==null,"stop past the grace unloads the native child");
    Assert(LogLines().Any(line=>line.Contains("NEUROCLE_STOP | Runtime unloaded | Simulate=True")),"unload on stop is logged");
    AssertPowerBalanced("stop past the grace");
   }
   finally{grace.SetValue(null,TimeSpan.FromSeconds(15));}
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_SLOW",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT","1");
   Assert((bool)Map(Call("Begin",body,false))["ok"],"crash load accepted");var failed=Wait();Assert((string)failed["stage"]=="failed"&&failed["error"].ToString().Contains("255"),"native exit surfaces exit code");
   Assert(!(bool)failed["ready"]&&!(bool)failed["busy"],"Agent survives native exit and can retry");
   // The selected device is on record before the SDK call, and the failure names the phase it reached.
   var loadLog=LogLines();int loadStart=loadLog.FindLastIndex(line=>line.Contains("NEUROCLE_LOAD_START"));
   Assert(loadStart>=0&&loadLog[loadStart].Contains("NEUROCLE_LOAD_START | Device=cpu:0 | FP16=False | Models=4 | Flowchart=False")&&
    loadLog.Skip(loadStart).Any(line=>line.Contains("NEUROCLE_LOAD_FAILED | Device=cpu:0 | FP16=False | Models=4 | Phase=sdk-load | WorkerFailure:")&&line.Contains("255")),
    "native load exit is logged with the selected device and the SDK load phase");
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT",null);Assert((bool)Map(Call("Begin",body,false))["ok"],"retry after crash");Assert((bool)Wait()["ready"],"retry recovers");
   Assert((bool)Map(Call("Begin",body.Replace(Json.Serialize(model),Json.Serialize(flowchart)),false))["ok"],"partial SDK load request accepted");
   var incompatible=Wait();
   Assert((string)incompatible["stage"]=="failed"&&incompatible["error"].ToString().Contains("FlowchartV2"),"partial SDK reports Flowchart incompatibility");
   Assert((bool)Map(Call("Begin",body,false))["ok"]&&(bool)Wait()["ready"],"standalone model works after incompatible Flowchart");
   VerifyImageFailures(assembly,root,sdk,model,output);
   VerifyParallel(root,sdk,output);
   File.Copy(args[2],bindingPath,true);
   File.AppendAllText(bindingPath,File.ReadAllText(args[3]));
   // Blank browser path: load and run both resolve the detected SDK on the server.
   VerifyFlowchart(assembly,root,"",output,flowchart);
   VerifyCamRoi(root,output,flowchart,bindingPath,args[2],args[3]);
   VerifyCamUnavailable(assembly,root,output,flowchart);
   VerifyMissingCamFile(root);
   VerifyPredictorV2(root,sdk,output);
   VerifySharedJpegInput(root,sdk,output,bindingPath,args[2]);
   VerifyOpenVino(assembly,root,sdk,output,bindingPath,args[2]);
   AssertPowerBalanced("all synthetic runs");
   if(args.Length>4)
   {
    VerifyInstalledOpenVino(assembly,root,args[4]);
    // Neuro-T 4.x (NRT_Example_4) and 5.x (NRT_Example) samples, each when the SDK ships it.
    foreach(var sample in new[]{Tuple.Create("NRT_Example_4","cls_ex_model.net"),Tuple.Create("NRT_Example","cla_ex_model.net")})
    {
     string samplePath=Path.Combine(args[4],sample.Item1,"example_data",sample.Item2);
     if(!File.Exists(samplePath))continue;
     var actual=new {runtimeDirectory=args[4],device="cpu",deviceIndex=0,channels=3,thresholdFlag=true,positions=new[]{new {key="sample",name="SAMPLE",models=new[]{new {id="sample",name="SDK sample",path=samplePath}}}}};
     Assert((bool)Map(Call("Begin",Json.Serialize(actual),false))["ok"],"real SDK load request accepted");var native=Wait();
     File.WriteAllText(Path.Combine(root,"real-sdk-status-"+sample.Item1+".json"),Json.Serialize(native),new UTF8Encoding(false));
     string api=LogLines().LastOrDefault(line=>line.Contains("NEUROCLE_LOAD |")||line.Contains("NEUROCLE_LOAD_FAILED"));
     Console.WriteLine("REAL SDK "+sample.Item1+"/"+sample.Item2+": "+native["stage"]+" | "+native["error"]+" | "+api);
    }
   }
   File.WriteAllText(Path.Combine(root,"assertions.json"),Json.Serialize(new {passed=true,synthetic=true,runId=run,outputs=outputs}),new UTF8Encoding(false));Console.WriteLine("PASS: Neurocle synthetic native-process integration scenarios");
  }
  finally{((IDisposable)Service).Dispose();Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_SDK",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_TRACE",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_SLOW",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT",null);}
 }

 // SDK with the standalone V2 API (Neuro-R 5.x): .net/.nrpd open through PredictorV2 + InputV2 first; a model that V2 refuses
 // (status) or rejects (exception) falls back to the V1 Predictor + Input; when both refuse, the load names both errors.
 static void VerifyPredictorV2(string root,string sdk,string output)
 {
  string folder=Path.Combine(root,"predictor-v2");Directory.CreateDirectory(folder);
  string opened=Path.Combine(folder,"v2-opened.txt");
  Func<string,string> model=name=>{string path=Path.Combine(folder,name);File.WriteAllText(path,"SYNTHETIC FIXTURE");return path;};
  string v2=model("v2.net"),legacy=model("legacy4x.net"),thrown=model("throwv2.net"),corrupt=model("corrupt.net"),optimized=model("v2opt.nrpd");
  string images=Images(root,"predictor-v2","v_ok.png","v_ng.png");
  Func<string,int,string[],string> config=(device,parallelism,paths)=>Json.Serialize(new {runtimeDirectory=sdk,device,deviceIndex=0,channels=3,thresholdFlag=true,parallelism,outputRoot=output,positions=new[]{
   new {key="v2",name="V2",imageRoots=new[]{images},models=paths.Select(path=>new {id="v2/"+Path.GetFileNameWithoutExtension(path),name=Path.GetFileName(path),path,okClasses=new[]{0},scoreScale=1.0,policyConfirmed=true}).ToArray()}}});
  Func<string> lastLoad=()=>LogLines().Last(line=>line.Contains("NEUROCLE_LOAD |")||line.Contains("NEUROCLE_LOAD_FAILED |"));
  var mixed=new[]{v2,legacy,thrown};
  Load(config("cpu",1,mixed),"V2 with V1 fallback");
  Assert(lastLoad().Contains("| Models=3 | Api=Predictor:2,PredictorV2:1 |"),"load log names the API per model: "+lastLoad());
  Assert(File.ReadAllLines(opened).SequenceEqual(new[]{"v2|DEVICE_CPU","legacy4x|DEVICE_CPU"}),"PredictorV2 tried first on the selected device: "+string.Join(";",File.ReadAllLines(opened)));
  var serial=Simulate(config("cpu",1,mixed),"V2 serial");
  Counts(serial,"completed","",2,2,0,true,"V2 serial");
  string header=File.ReadLines(((System.Collections.ArrayList)serial["outputFiles"]).Cast<string>().First()).First();
  Assert(header.Contains("SYNTHETIC V2 MODEL")&&header.Contains("SYNTHETIC TEST MODEL"),"V2 and fallback V1 models both report SDK names: "+header);
  var rows=Rows(serial);
  Assert(RawTools(rows.Single(r=>r.Contains("v_ng")))=="v2/v2=NG@0.9;v2/legacy4x=NG@0.9;v2/throwv2=NG@0.9"&&
   RawTools(rows.Single(r=>r.Contains("v_ok")))=="v2/v2=OK@0.1;v2/legacy4x=OK@0.1;v2/throwv2=OK@0.1","V2 InputV2 and V1 Input results read the same way");
  // Parallel workers use the same mixed V1/V2 Predictors; rows equal the serial run.
  var parallel=Simulate(config("cpu",3,mixed),"V2 parallel");
  Counts(parallel,"completed","",2,2,0,true,"V2 parallel");
  // Raw JSON key order is not part of the result: compare the columns before it and the parsed Tool results.
  Func<List<string>,string> comparable=list=>string.Join("\n",list.Select(r=>r.Substring(0,r.IndexOf(",\"[",StringComparison.Ordinal))+"|"+RawTools(r)));
  Assert(comparable(Rows(parallel))==comparable(rows),"parallel mixed V1/V2 rows equal serial");
  // .nrpd uses the PredictorV2 optimized-predictor constructor on the GPU.
  File.Delete(opened);
  Load(config("gpu",1,new[]{optimized}),"V2 nrpd");
  Assert(lastLoad().Contains("| Api=PredictorV2:1 |")&&File.ReadAllText(opened)=="v2opt|DEVICE_CUDA_GPU\n","nrpd opened through PredictorV2: "+lastLoad());
  // Both APIs refuse: the load fails in the SDK phase with each API's error.
  Assert((bool)Map(Call("Begin",config("cpu",1,new[]{v2,corrupt}),false))["ok"],"refused model load accepted");
  var refused=Wait();string error=refused["error"].ToString();
  Assert((string)refused["stage"]=="failed"&&!(bool)refused["ready"]&&error.Contains("PredictorV2: STATUS_ERROR")&&error.Contains("Predictor: STATUS_ERROR"),"both API errors reported: "+error);
  Assert(lastLoad().Contains("NEUROCLE_LOAD_FAILED")&&lastLoad().Contains("Phase=sdk-load"),"refusal logged in the SDK load phase: "+lastLoad());
  Load(config("cpu",1,new[]{v2}),"V2 reload after refusal");
  Console.WriteLine("PASS: PredictorV2 + InputV2 for .net/.nrpd, V1 fallback on status and exception, mixed serial/parallel results, both-API failure");
 }

 // Field experiment VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT=1, read by the runner when it starts (inherited from the Agent): a serial
 // .jpg/.jpeg image of 2+ PredictorV2 .net classification models is extended once into one InputV2 that each model predicts on in
 // request order. The fake SDK records every InputV2 extend/release, V2 predict and Result release (input-trace.txt).
 // Synthetic only: proves the call pattern, exact output parity with the per-model path, fallbacks and per-image failure handling.
 // Native parity, native decode count and performance are unverified.
 static void VerifySharedJpegInput(string root,string sdk,string output,string bindingPath,string baseBindingPath)
 {
  const string Variable="VISIONQC_NEUROCLE_SHARE_SERIAL_JPEG_INPUT";
  string folder=Path.Combine(root,"shared-input");Directory.CreateDirectory(folder);
  Func<string,string> model=name=>{string path=Path.Combine(folder,name);File.WriteAllText(path,"SYNTHETIC FIXTURE");return path;};
  var five=Enumerable.Range(1,5).Select(i=>model("p"+i+".net")).ToList();
  string[] p=five.Select(Path.GetFileNameWithoutExtension).ToArray();
  string trace=Path.Combine(root,"shared-trace");Directory.CreateDirectory(trace);
  string events=Path.Combine(trace,"input-trace.txt"),v2Binding=File.ReadAllText(bindingPath);
  Func<string,int,string,double,List<string>,string> config=(device,parallelism,images,lastScale,paths)=>Json.Serialize(new {runtimeDirectory=sdk,device,deviceIndex=0,channels=3,thresholdFlag=true,saveFlowchartCam=false,parallelism,outputRoot=output,positions=new[]{
   new {key="shr",name="SHR",imageRoots=new[]{images},models=paths.Select((path,i)=>new {id="shr/"+(i+1),name="S"+(i+1),path,okClasses=new[]{0},scoreScale=i==paths.Count-1?lastScale:1.0,policyConfirmed=true}).ToArray()}}});
  // Each run starts from an empty trace; a serial run writes one image at a time in call order.
  Func<string,string,Dictionary<string,object>> run=(body,label)=>{if(File.Exists(events))File.Delete(events);return Simulate(body,label);};
  Func<List<string[]>> calls=()=>File.Exists(events)?File.ReadAllLines(events).Select(line=>line.Split('|')).ToList():new List<string[]>();
  Func<int> sharedLines=()=>LogLines().Count(line=>line.Contains("NEUROCLE_SHARED_INPUT |"));
  Func<string> lastShared=()=>(LogLines().LastOrDefault(line=>line.Contains("NEUROCLE_SHARED_INPUT |"))??"").TrimEnd('\r');
  Func<Dictionary<string,object>,string> failures=status=>string.Join(";",Failures(status).Select(f=>f["fileName"]+"/"+f["kind"]+"/"+f["message"]));
  Func<List<string[]>,bool> oneImagePerInput=list=>list.GroupBy(c=>c[3]).All(g=>g.Select(c=>c[1]).Distinct().Count()==1);
  string serial=Images(root,"shared-serial","j1_ok.jpg","j2_ng.jpg","j3_ok.jpeg","j4_ng.JPG","j5_ok.png");
  string failing=Images(root,"shared-fail","m1_ok.jpg","m2_fail_p3.jpg","m3_ng.jpg","m4_badinput.jpg","m5_ok.jpg");
  string stopping=Images(root,"shared-config","h1_ok.jpg","h2_ng.jpg");
  var jpegs=new[]{"j1_ok.jpg","j2_ng.jpg","j3_ok.jpeg","j4_ng.JPG"};
  Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_TRACE",trace);
  try
  {
   // Default (variable unset): every model extends its own Input from the path, for .jpg as for .png; nothing new is logged.
   Environment.SetEnvironmentVariable(Variable,null);
   int before=sharedLines();
   Load(config("cpu",1,serial,1,five),"shared off load");
   var off=run(config("cpu",1,serial,1,five),"shared off");
   Counts(off,"completed","",5,5,0,true,"shared off");
   var offCalls=calls();
   foreach(string image in jpegs.Concat(new[]{"j5_ok.png"}))
    Assert(InputPattern(offCalls,image)==PerModelInputs(p),"off: per-model Inputs for "+image+": "+InputPattern(offCalls,image));
   Assert(offCalls.Count(c=>c[0]=="extend")==25,"off: 5 path extends per image");
   var offFail=run(config("cpu",1,failing,1,five),"shared off failures");
   Counts(offFail,"completed","",5,3,2,true,"shared off failures");
   var offFailCalls=calls();
   var offStop=run(config("cpu",1,stopping,.5,five),"shared off config stop");
   Counts(offStop,"failed","config",2,1,0,true,"shared off config stop");
   var offStopCalls=calls();
   Assert(sharedLines()==before,"off: no shared-input diagnostics without the variable");

   // Enabled: the reloaded runner reports the feature once at load, then one line per run and none per image.
   Environment.SetEnvironmentVariable(Variable,"1");
   Load(config("cpu",1,serial,1,five),"shared on load");
   Assert(lastShared().Contains("NEUROCLE_SHARED_INPUT | Load | Feature=enabled |")&&lastShared().EndsWith("Verified=false (native parity and performance unverified)"),"on: load reports the feature as unverified: "+lastShared());
   int beforeRun=sharedLines();
   var on=run(config("cpu",1,serial,1,five),"shared on");
   Counts(on,"completed","",5,5,0,true,"shared on");
   var onCalls=calls();
   foreach(string image in jpegs)Assert(InputPattern(onCalls,image)==SharedInput(p),"on: one shared InputV2 for "+image+": "+InputPattern(onCalls,image));
   Assert(InputPattern(onCalls,"j5_ok.png")==PerModelInputs(p),"on: PNG keeps per-model Inputs: "+InputPattern(onCalls,"j5_ok.png"));
   Assert(onCalls.Count(c=>c[0]=="extend")==4+5&&oneImagePerInput(onCalls),"on: 1 extend per JPEG, 5 for the PNG, no Input across images");
   Assert(string.Join("\n",Rows(on))==string.Join("\n",Rows(off)),"on: rows, Tool order, scores and raw JSON identical to the per-model path");
   AssertBenchmark(on,"serial",1,1,5,0,25,"shared on benchmark");
   Assert(sharedLines()==beforeRun+1&&lastShared().Contains("NEUROCLE_SHARED_INPUT | Run | Feature=enabled | SharedImages=4 | SharedFailed=0 | Processed=5 | Failed=0 | Parallelism=1 | Verified=false"),
    "on: one run line counting the shared images: "+lastShared());

   // Per-image failures: same failed images, kinds, messages and rows; each Result and Input released; the next image gets a new Input.
   var onFail=run(config("cpu",1,failing,1,five),"shared on failures");
   Counts(onFail,"completed","",5,3,2,true,"shared on failures");
   var onFailCalls=calls();
   Assert(failures(onFail)==failures(offFail)&&failures(onFail).Contains("m2_fail_p3.jpg/sdk/")&&failures(onFail).Contains("m4_badinput.jpg/input/"),"on: failure images, kinds and messages unchanged: "+failures(onFail));
   Assert(string.Join("\n",Rows(onFail))==string.Join("\n",Rows(offFail)),"on: valid rows unchanged and no partial row");
   Assert(InputPattern(onFailCalls,"m2_fail_p3.jpg")==SharedInput("p1","p2","p3")&&InputPattern(offFailCalls,"m2_fail_p3.jpg")==PerModelInputs("p1","p2","p3"),
    "SDK status failure stops the image at the same model; Result and Input released: "+InputPattern(onFailCalls,"m2_fail_p3.jpg"));
   Assert(InputPattern(onFailCalls,"m4_badinput.jpg")=="extend:#0;input-dispose:#0"&&InputPattern(offFailCalls,"m4_badinput.jpg")=="extend:#0;input-dispose:#0","failed extend predicts nothing and releases the Input");
   foreach(string image in new[]{"m1_ok.jpg","m3_ng.jpg","m5_ok.jpg"})Assert(InputPattern(onFailCalls,image)==SharedInput(p),"on: fresh shared Input for "+image);
   Assert(oneImagePerInput(onFailCalls),"on: no Input reused after a failure");
   Assert(lastShared().Contains("| Run | Feature=enabled | SharedImages=3 | SharedFailed=2 | Processed=3 | Failed=2 |"),"on: failed shared images counted apart: "+lastShared());
   // A run setting error (Score scale) at the last model stops the run at the same image and model as the per-model path.
   var onStop=run(config("cpu",1,stopping,.5,five),"shared on config stop");
   Counts(onStop,"failed","config",2,1,0,true,"shared on config stop");
   Assert((string)onStop["error"]==(string)offStop["error"]&&string.Join("\n",Rows(onStop))==string.Join("\n",Rows(offStop)),"on: same config error and rows: "+onStop["error"]);
   Assert(InputPattern(calls(),"h2_ng.jpg")==SharedInput(p)&&InputPattern(offStopCalls,"h2_ng.jpg")==PerModelInputs(p),"config error after the last Result is read; Result and Input released");
   Assert(lastShared().Contains("| SharedImages=1 | SharedFailed=1 | Processed=1 | Failed=0 |"),"on: config stop counted: "+lastShared());

   // Not eligible with the variable set: per-model path for every image and nothing counted as shared.
   var parallel=run(config("cpu",5,serial,1,five),"shared on parallel");
   Counts(parallel,"completed","",5,5,0,true,"shared on parallel");
   var parallelCalls=calls();
   Assert(parallelCalls.GroupBy(c=>c[1]).Count()==5&&parallelCalls.GroupBy(c=>c[1]).All(image=>image.Count(c=>c[0]=="extend")==5&&image.Select(c=>c[3]).Distinct().Count()==5&&
    image.Where(c=>c[0]=="predict").Select(c=>c[2]).OrderBy(m=>m).SequenceEqual(p)),"parallel keeps one Input per model");
   Assert(string.Join("\n",Rows(parallel))==string.Join("\n",Rows(off)),"parallel rows unchanged");
   Assert(lastShared().Contains("| SharedImages=0 | SharedFailed=0 | Processed=5 | Failed=0 | Parallelism=5 |"),"parallel never shares: "+lastShared());
   string legacy=model("legacy4x.net"),segmentation=model("segv2.net"),optimized=model("p1.nrpd"),flowchart=model("fc.nrfc");
   foreach(var item in new[]{
    Tuple.Create("cpu",new List<string>{five[0]},"single model",PerModelInputs("p1")),
    Tuple.Create("cpu",new List<string>{five[0],five[1],legacy},"V1 Predictor in the Position",PerModelInputs("p1","p2")),
    Tuple.Create("cpu",five.Take(4).Concat(new[]{segmentation}).ToList(),"non-classification V2 model",PerModelInputs("p1","p2","p3","p4","segv2")),
    Tuple.Create("gpu",new List<string>{optimized,five[1]},".nrpd model",PerModelInputs("p1","p2")),
    Tuple.Create("cpu",new List<string>{flowchart,five[0],five[1]},"Flowchart in the Position","extend:#0;input-dispose:#0;"+PerModelInputs("p1","p2").Replace("#1","#2").Replace("#0","#1"))})
   {
    Load(config(item.Item1,1,serial,1,item.Item2),"shared on, "+item.Item3);
    var done=run(config(item.Item1,1,serial,1,item.Item2),"shared on, "+item.Item3);
    Counts(done,"completed","",5,5,0,true,item.Item3);
    var seen=calls();
    foreach(string image in jpegs)Assert(InputPattern(seen,image)==item.Item4,item.Item3+": per-model Inputs for "+image+": "+InputPattern(seen,image));
    Assert(lastShared().Contains("| Run | Feature=enabled | SharedImages=0 | SharedFailed=0 |"),item.Item3+": nothing shared: "+lastShared());
   }

   // Only exactly "1" enables it; another value is reported once and ignored.
   Environment.SetEnvironmentVariable(Variable,"true");
   Load(config("cpu",1,serial,1,five),"shared ignored load");
   Assert(lastShared().Contains("| Load | Feature=ignored |"),"a value other than 1 is ignored: "+lastShared());
   var ignored=run(config("cpu",1,serial,1,five),"shared ignored");
   Counts(ignored,"completed","",5,5,0,true,"shared ignored");
   foreach(string image in jpegs)Assert(InputPattern(calls(),image)==PerModelInputs(p),"ignored: per-model Inputs for "+image);
   Assert(string.Join("\n",Rows(ignored))==string.Join("\n",Rows(off))&&lastShared().Contains("| Run | Feature=ignored | SharedImages=0 |"),"ignored: rows unchanged, nothing shared");
   // An SDK binding without the V2 API (V1 Predictor only) cannot enable it.
   Environment.SetEnvironmentVariable(Variable,"1");
   File.Copy(baseBindingPath,bindingPath,true);
   Load(config("cpu",1,serial,1,five),"shared unavailable load");
   Assert(lastShared().Contains("| Load | Feature=unavailable |"),"V1-only SDK reports the feature unavailable: "+lastShared());
   Counts(run(config("cpu",1,serial,1,five),"shared unavailable"),"completed","",5,5,0,true,"shared unavailable");
   Assert(lastShared().Contains("| Run | Feature=unavailable | SharedImages=0 |"),"V1-only SDK shares nothing: "+lastShared());
   Console.WriteLine("PASS: opt-in shared JPEG InputV2 (synthetic): default 5 path extends per image vs 1 when enabled, identical rows, per-image Input and release order, failure kind/order parity, parallel/V1/non-classification/.nrpd/Flowchart/PNG/single-model fallbacks, load and run diagnostics. Native parity and performance unverified.");
  }
  finally
  {
   File.WriteAllText(bindingPath,v2Binding);
   Environment.SetEnvironmentVariable(Variable,null);
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_TRACE",null);
  }
 }
 // One image's InputV2 calls, input ids renumbered by first use: "extend:#0;predict:p1#0;result-dispose:p1#0;input-dispose:#0;..."
 static string InputPattern(List<string[]> calls,string image)
 {
  var lines=calls.Where(c=>c[1]==image).ToList();var ids=lines.Select(c=>c[3]).Distinct().ToList();
  return string.Join(";",lines.Select(c=>c[0]+":"+c[2]+"#"+ids.IndexOf(c[3])));
 }
 // Per-model path: each model extends its own Input, predicts, releases its Result and then its Input.
 static string PerModelInputs(params string[] models)
 {return string.Join(";",models.Select((m,i)=>"extend:#"+i+";predict:"+m+"#"+i+";result-dispose:"+m+"#"+i+";input-dispose:#"+i));}
 // Shared path: one extend, then each model's predict and Result release on that Input in request order, then one Input release.
 static string SharedInput(params string[] models)
 {return string.Join(";",new[]{"extend:#0"}.Concat(models.SelectMany(m=>new[]{"predict:"+m+"#0","result-dispose:"+m+"#0"})).Concat(new[]{"input-dispose:#0"}));}

 static string LastPower(string marker){return LogLines().Last(line=>line.Contains(marker)).TrimEnd('\r');}
 // Every Neurocle batch took one sleep request and one runner QoS hint (real Win32 calls) and released each exactly once.
 static void AssertPowerBalanced(string label)
 {
  var lines=LogLines();
  int held=lines.Count(l=>l.Contains("POWER_REQUEST | Neurocle simulation | SystemRequired=held"));
  int released=lines.Count(l=>l.Contains("POWER_REQUEST | Neurocle simulation | Released | Clear=OK | Close=OK"));
  int applied=lines.Count(l=>l.Contains("POWER_QOS | NeurocleRunner |")&&l.Contains("Apply=HighQoS | Result=OK"));
  int restored=lines.Count(l=>l.Contains("POWER_QOS | NeurocleRunner |")&&l.Contains("| Restore="));
  Assert(held>0&&held==released&&applied==held&&restored==applied,label+": no stale power request or QoS hint (held="+held+" released="+released+" applied="+applied+" restored="+restored+")");
 }

 // Neuro-R 5.0.4 DevType shape: the deprecated DEVICE_OPEN_VINO next to the official CPU/GPU/NPU members (CPU=6, GPU=7, NPU=8).
 const string OpenVinoMembers="DEVICE_OPEN_VINO=3,DEVICE_OPEN_VINO_CPU=6,DEVICE_OPEN_VINO_GPU=7,DEVICE_OPEN_VINO_NPU=8";
 // OpenVINO CPU ("openvino-cpu") is attempted only when the binding has the official DEVICE_OPEN_VINO_CPU member, PredictorV2
 // exists and lib\Release has the OpenVINO core and CPU plugin. .net loads through PredictorV2 on that device only (no V1
 // fallback, no other device), .nrfc goes through FlowchartV2 on the same DevType, each outcome is logged as observed, and
 // the unverified FP16/parallel/.nrpd variants are refused before any load.
 // Synthetic only: nothing here says a real model runs on OpenVINO or matches CPU/CUDA scores.
 static void VerifyOpenVino(Assembly assembly,string root,string sdk,string output,string bindingPath,string legacyBindingPath)
 {
  string folder=Path.Combine(root,"openvino");Directory.CreateDirectory(folder);
  string opened=Path.Combine(folder,"v2-opened.txt"),flowchartOpened=Path.Combine(folder,"flowchart-opened.txt");
  Func<string,string> model=name=>{string path=Path.Combine(folder,name);File.WriteAllText(path,"SYNTHETIC FIXTURE");return path;};
  string v2=model("ov.net"),legacy=model("legacy4x.net"),exportOff=model("exportoff.net"),thrown=model("throwv2.net"),flowchart=model("ov.nrfc"),optimized=model("ov.nrpd");
  string images=Images(root,"openvino","o_ok.png","o_ng.png");
  Func<string,string[],string> config=(device,paths)=>Json.Serialize(new {runtimeDirectory=sdk,device,deviceIndex=0,channels=3,thresholdFlag=true,parallelism=1,outputRoot=output,positions=new[]{
   new {key="ov",name="OV",imageRoots=new[]{images},models=paths.Select(path=>new {id="ov/"+Path.GetFileNameWithoutExtension(path),name=Path.GetFileName(path),path,okClasses=new[]{0},scoreScale=1.0,policyConfirmed=true}).ToArray()}}});
  Func<string,string> refused=value=>{var reply=Map(Call("Begin",value,false));Assert(!(bool)reply["ok"],"OpenVINO request refused before any load: "+Json.Serialize(reply));return (string)reply["error"];};
  Func<string> lastOpenVino=()=>LogLines().Last(line=>line.Contains("NEUROCLE_OPENVINO_LOAD"));
  string baseBinding=File.ReadAllText(bindingPath),lib=Path.Combine(sdk,"lib","Release"),body=config("openvino-cpu",new[]{v2});
  try
  {
   Assert(refused(body).Contains("DEVICE_OPEN_VINO_CPU"),"no OpenVINO DevType in the binding: not attemptable");
   File.WriteAllText(bindingPath,baseBinding.Replace("DEVICE_CUDA_GPU=2}","DEVICE_CUDA_GPU=2,DEVICE_OPEN_VINO=3}"));
   Assert(refused(body).Contains("DEVICE_OPEN_VINO_CPU"),"the deprecated DEVICE_OPEN_VINO alone is never used");
   Assert(refused(config("openvino",new[]{v2})).Contains("CPU, CUDA GPU"),"the old \"openvino\" device value is not accepted");
   File.WriteAllText(bindingPath,baseBinding.Replace("DEVICE_CUDA_GPU=2}","DEVICE_CUDA_GPU=2,"+OpenVinoMembers+"}"));
   Assert(refused(body).Contains("openvino.dll"),"OpenVINO core runtime file required");
   File.WriteAllText(Path.Combine(lib,"openvino.dll"),"SYNTHETIC FIXTURE");
   Assert(refused(body).Contains("CPU plugin"),"OpenVINO CPU plugin file required");
   File.WriteAllText(Path.Combine(lib,"openvino_intel_cpu_plugin.dll"),"SYNTHETIC FIXTURE");
   Assert(Call("ValidateLoad",body)==null,"OpenVINO CPU request validates once binding and runtime files allow it");
   Assert(refused(body.Insert(1,"\"fp16\":true,")).Contains("FP16"),"FP16 is refused for OpenVINO CPU");
   Assert(refused(body.Replace("\"parallelism\":1","\"parallelism\":2")).Contains("병렬"),"parallel OpenVINO is deferred");
   Assert(refused(body.Replace("\"deviceIndex\":0","\"deviceIndex\":1")).Contains("장치 번호"),"OpenVINO CPU uses device index 0");
   Assert(refused(config("openvino-cpu",new[]{optimized})).Contains(".nrpd"),"GPU-optimized .nrpd is refused on OpenVINO CPU");
   Assert(refused(config("openvino-cpu",new[]{flowchart}).Insert(1,"\"fp16\":true,")).Contains("FP16"),"OpenVINO Flowchart stays FP32");
   // Loads through PredictorV2 on DEVICE_OPEN_VINO_CPU (never the deprecated member); status keeps attemptable apart from verified.
   if(File.Exists(opened))File.Delete(opened);
   var loaded=Load(body,"OpenVINO load");
   var runtime=(Dictionary<string,object>)loaded["runtime"];var support=(Dictionary<string,object>)loaded["openvino"];
   Assert((string)runtime["device"]=="openvino-cpu"&&Convert.ToInt32(runtime["deviceIndex"])==0,"runtime reports OpenVINO CPU: "+Json.Serialize(runtime));
   Assert((bool)support["attemptable"]&&!(bool)support["verified"]&&(string)support["deviceType"]=="DEVICE_OPEN_VINO_CPU","status separates attemptable from verified: "+Json.Serialize(support));
   Assert(((System.Collections.ArrayList)loaded["capabilities"]).Contains("openvinoCpu"),"capability advertised for the device selector");
   Assert(File.ReadAllText(opened)=="ov|DEVICE_OPEN_VINO_CPU\n","PredictorV2 opened on the OpenVINO CPU DevType only: "+File.ReadAllText(opened));
   Assert(lastOpenVino().Contains("Outcome=loaded | DeviceType=DEVICE_OPEN_VINO_CPU | Models=ov.net | Verified=false"),"loaded outcome logged as unverified: "+lastOpenVino());
   var done=Simulate(body,"OpenVINO run");
   Counts(done,"completed","",2,2,0,true,"OpenVINO run");
   AssertBenchmark(done,"serial",1,1,2,0,2,"OpenVINO benchmark");
   Assert(!(bool)Map(Call("Begin",config("cpu",new[]{v2}),true))["ok"],"a CPU run never reuses the OpenVINO load");
   // .nrfc: FlowchartV2 receives DEVICE_OPEN_VINO_CPU and index 0 (documented selector); stages and the run use the usual Flowchart path.
   if(File.Exists(flowchartOpened))File.Delete(flowchartOpened);
   var flowchartLoaded=Load(config("openvino-cpu",new[]{flowchart}),"OpenVINO Flowchart load");
   Assert(File.ReadAllText(flowchartOpened)=="ov|DEVICE_OPEN_VINO_CPU|0\n","FlowchartV2 opened on DEVICE_OPEN_VINO_CPU:0 only: "+File.ReadAllText(flowchartOpened));
   var flowchartMeta=(Dictionary<string,object>)((System.Collections.ArrayList)flowchartLoaded["models"])[0];
   Assert(((System.Collections.ArrayList)flowchartMeta["flowchartStages"]).Count==2,"Flowchart stages read on OpenVINO CPU: "+Json.Serialize(flowchartMeta));
   Assert(lastOpenVino().Contains("Outcome=loaded | DeviceType=DEVICE_OPEN_VINO_CPU | Models=ov.nrfc | Verified=false"),"Flowchart load logged as unverified: "+lastOpenVino());
   Counts(Simulate(config("openvino-cpu",new[]{flowchart}),"OpenVINO Flowchart run"),"completed","",2,2,0,true,"OpenVINO Flowchart run");
   // No V1 fallback and no other device: a PredictorV2 refusal (status or exception) fails the load and is logged as observed.
   foreach(var item in new[]{Tuple.Create(legacy,"STATUS_ERROR"),Tuple.Create(exportOff,"STATUS_ERROR"),Tuple.Create(thrown,"rejected")})
   {
    Assert((bool)Map(Call("Begin",config("openvino-cpu",new[]{item.Item1}),false))["ok"],"OpenVINO load accepted: "+item.Item1);
    var failed=Wait();string error=failed["error"].ToString();
    Assert((string)failed["stage"]=="failed"&&!(bool)failed["ready"]&&failed["runtime"]==null&&error.Contains(Path.GetFileName(item.Item1))&&error.Contains("PredictorV2: ")&&error.Contains(item.Item2)&&!error.Contains("Predictor: "),
     "OpenVINO refusal has no V1 fallback: "+error);
    Assert(lastOpenVino().Contains("Outcome=failed | Phase=sdk-load")&&lastOpenVino().Contains(Path.GetFileName(item.Item1)),"refusal logged as observed: "+lastOpenVino());
   }
   // Export OFF is an empirical outcome: the same file opens on the CPU, so the refusal above is OpenVINO's own answer.
   Load(config("cpu",new[]{exportOff}),"export-off model on CPU");
   // DevType shapes and a legacy binding, inspected directly.
   var inspect=assembly.GetType("VisionQC.LocalAgent.Services.NeurocleOpenVino",true).GetMethod("Inspect",BindingFlags.Static|BindingFlags.NonPublic);
   Func<object,string,object> read=(value,name)=>value.GetType().GetProperty(name,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(value,null);
   string shapes=Path.Combine(root,"openvino-shapes");Directory.CreateDirectory(Path.Combine(shapes,"csharp"));Directory.CreateDirectory(Path.Combine(shapes,"lib","Release","plugins"));
   File.WriteAllText(Path.Combine(shapes,"lib","Release","openvino.dll"),"SYNTHETIC");File.WriteAllText(Path.Combine(shapes,"lib","Release","plugins","openvino_intel_cpu_plugin.dll"),"SYNTHETIC");
   // Only the exact official member counts: the deprecated name, the GPU/NPU members and unofficial spellings never do.
   foreach(var shape in new[]{Tuple.Create(baseBinding,OpenVinoMembers,true,""),Tuple.Create(baseBinding,"DEVICE_OPEN_VINO_CPU=6",true,""),
    Tuple.Create(baseBinding,"DEVICE_OPEN_VINO=3",false,"DEVICE_OPEN_VINO_CPU"),Tuple.Create(baseBinding,"DEVICE_OPEN_VINO_GPU=7,DEVICE_OPEN_VINO_NPU=8",false,"DEVICE_OPEN_VINO_CPU"),
    Tuple.Create(baseBinding,"DEVICE_OPENVINO=3,DEVICE_OPENVINO_CPU=4",false,"DEVICE_OPEN_VINO_CPU"),Tuple.Create(File.ReadAllText(legacyBindingPath),OpenVinoMembers,false,"PredictorV2")})
   {
    File.WriteAllText(Path.Combine(shapes,"csharp","nrt.cs"),shape.Item1.Replace("DEVICE_CUDA_GPU=2}","DEVICE_CUDA_GPU=2,"+shape.Item2+"}"));
    var result=inspect.Invoke(null,new object[]{shapes});
    bool attemptable=(bool)read(result,"Attemptable");string member=(string)read(result,"Member"),reason=(string)read(result,"Reason");
    Assert(shape.Item3?attemptable&&member=="DEVICE_OPEN_VINO_CPU":!attemptable&&member==""&&reason.Contains(shape.Item4),"DevType "+shape.Item2+": "+attemptable+" "+member+" "+reason);
   }
   Console.WriteLine("PASS: OpenVINO CPU gating (exact DEVICE_OPEN_VINO_CPU, deprecated DEVICE_OPEN_VINO unused, PredictorV2, runtime files), FP16/parallel/index/.nrpd refusals, PredictorV2-only .net load without V1 fallback or device switch, FlowchartV2 on DEVICE_OPEN_VINO_CPU, observed outcome logs, unverified status");
  }
  finally
  {
   File.WriteAllText(bindingPath,baseBinding);
   foreach(string name in new[]{"openvino.dll","openvino_intel_cpu_plugin.dll"})File.Delete(Path.Combine(lib,name));
  }
 }

 // Installed SDK (args[4]), read only: its own nrt.cs DevType and lib\Release file names decide the OpenVINO CPU capability.
 // Only the official DEVICE_OPEN_VINO_CPU may be selected, never the deprecated DEVICE_OPEN_VINO. Nothing is loaded or written there.
 static void VerifyInstalledOpenVino(Assembly assembly,string root,string sdkRoot)
 {
  var type=assembly.GetType("VisionQC.LocalAgent.Services.NeurocleOpenVino",true);
  var members=((IEnumerable<string>)type.GetMethod("DevTypeMembers",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,new object[]{File.ReadAllText(Path.Combine(sdkRoot,"csharp","nrt.cs"))})).ToList();
  var result=type.GetMethod("Inspect",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,new object[]{sdkRoot});
  Func<string,object> read=name=>result.GetType().GetProperty(name,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(result,null);
  bool attemptable=(bool)read("Attemptable");string member=(string)read("Member"),reason=(string)read("Reason");
  bool official=members.Contains("DEVICE_OPEN_VINO_CPU"),deprecated=members.Contains("DEVICE_OPEN_VINO");
  File.WriteAllText(Path.Combine(root,"real-sdk-openvino.json"),Json.Serialize(new {sdk=sdkRoot,devType=members,attemptable,member,reason,runtimeFiles=read("RuntimeFiles")}),new UTF8Encoding(false));
  Console.WriteLine("REAL SDK OpenVINO: DevType="+string.Join(",",members)+" | Attemptable="+attemptable+" | Member="+member+" | "+reason);
  Assert(member!="DEVICE_OPEN_VINO","installed SDK: the deprecated DEVICE_OPEN_VINO is never selected");
  Assert(attemptable?official&&member=="DEVICE_OPEN_VINO_CPU":member=="","installed SDK: attemptable only with the official CPU member: "+member);
  if(official)Assert(!reason.Contains("DevType"),"installed SDK: DEVICE_OPEN_VINO_CPU passes the DevType check: "+reason);
  else Assert(!attemptable&&reason.Contains("DEVICE_OPEN_VINO_CPU"),"installed SDK without DEVICE_OPEN_VINO_CPU is not attemptable: "+reason);
  Console.WriteLine("PASS: installed SDK OpenVINO CPU capability (official member "+(official?"present":"absent")+", deprecated "+(deprecated?"present, unused":"absent")+")");
 }

 static string FlowchartConfig(string sdk,string output,string model,string images)
 {
  return Json.Serialize(new {runtimeDirectory=sdk,device="cpu",outputRoot=output,positions=new[]{
   new {key="tca",name="TCA",imageRoots=new[]{images},models=new[]{new {id="flowchart",name="Sequential",path=model,policyConfirmed=true}}}}});
 }

 static object Create(Type type,params object[] values){return Activator.CreateInstance(type,BindingFlags.Instance|BindingFlags.NonPublic,null,values,null);}

 static string PredictorConfig(string sdk,string output,string model,string images,double scale)
 {
  return Json.Serialize(new {runtimeDirectory=sdk,device="cpu",deviceIndex=0,channels=3,thresholdFlag=true,outputRoot=output,positions=new[]{
   new {key="img",name="IMG",imageRoots=new[]{images},models=new[]{new {id="img/a",name="A",path=model,okClasses=new[]{0},scoreScale=scale,policyConfirmed=true}}}}});
 }
 static string Images(string root,string name,params string[] files)
 {
  string folder=Path.Combine(root,"image-failures",name);Directory.CreateDirectory(folder);
  foreach(string file in files)File.WriteAllText(Path.Combine(folder,file),"SYNTHETIC IMAGE");
  return folder;
 }
 static Dictionary<string,object> Load(string config,string label)
 {
  Assert((bool)Map(Call("Begin",config,false))["ok"],label+": load accepted");
  var status=Wait();Assert((bool)status["ready"],label+": load "+status["error"]);return status;
 }
 static Dictionary<string,object> Simulate(string config,string label)
 {
  var started=Map(Call("Begin",config,true));Assert((bool)started["ok"],label+": start without reload "+(started.ContainsKey("error")?started["error"]:""));return Wait();
 }
 static List<string> Rows(Dictionary<string,object> status)
 {
  return ((System.Collections.ArrayList)status["outputFiles"]).Cast<string>().SelectMany(path=>File.ReadLines(path).Skip(1)).ToList();
 }
 static List<Dictionary<string,object>> Failures(Dictionary<string,object> status)
 {
  return ((System.Collections.ArrayList)status["failures"]).Cast<Dictionary<string,object>>().ToList();
 }
 static void Counts(Dictionary<string,object> status,string stage,string kind,long total,long processed,long failed,bool ready,string label)
 {
  string seen=status["stage"]+"/"+status["errorKind"]+" total="+status["total"]+" processed="+status["processed"]+" failed="+status["failed"]+" ready="+status["ready"]+" error="+status["error"];
  Assert((string)status["stage"]==stage&&(string)status["errorKind"]==kind&&Convert.ToInt64(status["total"])==total&&Convert.ToInt64(status["processed"])==processed&&
   Convert.ToInt64(status["failed"])==failed&&(bool)status["ready"]==ready,label+": "+seen);
  Assert(Rows(status).Count==processed,label+": CSV rows equal processed images");
 }

 // Recoverable per-image failures between valid images: first, middle and last positions in the queue.
 static void VerifyImageFailures(Assembly assembly,string root,string sdk,string model,string output)
 {
  string mixed=Images(root,"mixed","a01_first_badinput.png","a02_ok.png","a03_sdkfail.png","a04_ng.png","a05_unconfirmed.png","a06_ok.png","a07_last_badinput.png");
  string config=PredictorConfig(sdk,output,model,mixed,1);
  var loaded=Load(config,"image failures");
  var runtime=(Dictionary<string,object>)loaded["runtime"];
  Assert(runtime!=null&&(string)runtime["device"]=="cpu"&&Convert.ToInt32(runtime["deviceIndex"])==0&&((System.Collections.ArrayList)runtime["models"]).Count==1,"status reports the loaded runtime device and models");
  Assert(((System.Collections.ArrayList)loaded["capabilities"]).Contains("imageFailures"),"capability advertised");
  var done=Simulate(config,"mixed");
  Counts(done,"completed","",7,3,4,true,"mixed run continues past per-image failures");
  Assert((string)done["error"]==""&&done["warning"].ToString().Contains("4"),"completed run reports failures as a warning, not an error");
  var failures=Failures(done);
  Assert(string.Join(",",failures.Select(f=>f["kind"]))=="input,sdk,result,input","failure kinds by phase: "+string.Join(",",failures.Select(f=>f["kind"])));
  Assert((string)failures[0]["fileName"]=="a01_first_badinput.png"&&(string)failures[3]["fileName"]=="a07_last_badinput.png"&&failures.All(f=>f["position"].ToString()=="IMG"),"first and last images can fail");
  Assert(failures.All(f=>!f["message"].ToString().Contains("\n")&&f["message"].ToString().Length>0),"failure messages are single line");
  var rows=Rows(done);
  Assert(rows.All(r=>!r.Contains("badinput")&&!r.Contains("sdkfail")&&!r.Contains("unconfirmed")),"failed images have no CSV row and no OK/NG");
  var storeType=assembly.GetType("VisionQC.LocalAgent.Persistence.SqliteRunStore",true);
  var history=Create(storeType,Path.Combine(root,"failures-history.sqlite"));
  try
  {
   Simulate(config,"mixed again");
   Assert((string)Map(Call("SaveHistory",history,Json.Serialize(new {runId=(string)Map(Call("Status"))["runId"],decision="save"})))["historyDecision"]=="saved","completed run with failures can be saved");
   var stored=StoredTools(storeType,history);
   Assert(string.Join(",",stored.Keys.OrderBy(k=>k))=="a02_ok,a04_ng,a06_ok"&&stored["a04_ng"]=="SYNTHETIC TEST MODEL=NG"&&stored["a02_ok"]=="SYNTHETIC TEST MODEL=OK","history holds only successful images");
  }
  finally{((IDisposable)history).Dispose();}
  // Valid images keep the exact rows of a run without failures.
  string clean=Images(root,"clean","a02_ok.png","a04_ng.png","a06_ok.png");
  var reference=Simulate(PredictorConfig(sdk,output,model,clean,1),"clean reference");
  Counts(reference,"completed","",3,3,0,true,"clean reference");
  Assert(Failures(reference).Count==0&&(string)reference["warning"]=="","clean run resets failure state");
  Assert(string.Join("\n",rows)==string.Join("\n",Rows(reference)).Replace(clean.Replace("\\","\\\\"),mixed.Replace("\\","\\\\")).Replace(clean,mixed),"valid image rows are identical with and without failures");
  // No streak limit: 40 corrupt files in a row (more than the old 32 stop) are each logged and skipped,
  // the valid file after them still gets its row, and the runtime stays loaded.
  var streak=new List<string>{"b00_ok.png","b99_ok.png"};for(int i=1;i<=40;i++)streak.Add("b"+i.ToString("00")+"_badinput.png");
  string streakImages=Images(root,"streak",streak.ToArray());
  var continued=Simulate(PredictorConfig(sdk,output,model,streakImages,1),"streak");
  Counts(continued,"completed","",42,2,40,true,"more than 32 consecutive failures");
  var streakRows=Rows(continued);
  Assert(streakRows[0].Contains("b00_ok")&&streakRows[1].Contains("b99_ok"),"results before and after the streak are kept");
  var recent=Failures(continued);
  Assert(recent.Count==20&&(string)recent[0]["fileName"]=="b21_badinput.png"&&(string)recent[19]["fileName"]=="b40_badinput.png","status keeps only the most recent failures");
  Assert(LogLines().Count(line=>line.Contains("NEUROCLE_IMAGE_FAILED")&&line.Contains(streakImages+"\\b"))==40,"every failure in the streak is logged");
  string warning=(string)continued["warning"];
  Assert(warning.Contains("40")&&warning.Contains("2"),"warning counts every skipped image: "+warning);
  string streakDatabase=Path.Combine(root,"streak-history.sqlite");
  var streakHistory=Create(storeType,streakDatabase);
  try
  {
   string streakRun=(string)continued["runId"];
   Assert((string)Map(Call("SaveHistory",streakHistory,Json.Serialize(new {runId=streakRun,decision="save"})))["historyDecision"]=="saved","run after a long streak can be saved");
   Assert((string)Scalar(streakDatabase,"SELECT message FROM runs WHERE run_id='"+streakRun+"'")==warning,"saved history run keeps the failure warning");
   Assert(string.Join(",",StoredTools(storeType,streakHistory).Keys.OrderBy(k=>k))=="b00_ok,b99_ok","history holds the results before and after the streak");
  }
  finally{((IDisposable)streakHistory).Dispose();}
  // Every image failing on its own is a failed run, but each reply was image-scoped: the healthy runtime stays loaded.
  string allFail=Images(root,"all-fail","c1_badinput.png","c2_sdkfail.png");
  Load(PredictorConfig(sdk,output,model,allFail,1),"all fail");
  var allFailed=Simulate(PredictorConfig(sdk,output,model,allFail,1),"all fail");
  Counts(allFailed,"failed","images",2,0,2,true,"every image failed");
  Assert(allFailed["runtime"]!=null&&((System.Collections.ArrayList)allFailed["models"]).Count==1,"runtime stays described as loaded after all images failed");
  Counts(Simulate(PredictorConfig(sdk,output,model,Images(root,"after-all-fail","c3_ok.png"),1),"after all fail"),"completed","",1,1,0,true,"next run reuses the runtime without reload");
  // Native death mid-run is terminal: no in-process retry, the in-flight image is named, the earlier row stays.
  string crash=Images(root,"crash","d1_ok.png","d2_crash.png","d3_ok.png");
  Load(PredictorConfig(sdk,output,model,crash,1),"crash");
  var died=Simulate(PredictorConfig(sdk,output,model,crash,1),"crash");
  Counts(died,"failed","worker",3,1,0,false,"worker exit");
  Assert(died["error"].ToString().Contains("254")&&died["error"].ToString().Contains("d2_crash"),"worker exit names the exit code and image: "+died["error"]);
  Assert(LastPower("POWER_QOS | NeurocleRunner |").EndsWith("Restore=skipped (process exited)")&&LastPower("POWER_REQUEST | Neurocle simulation |").Contains("Released"),"worker death releases the request; the dead runner is only noted");
  AssertPowerBalanced("worker death");
  Load(PredictorConfig(sdk,output,model,crash,1),"reload after crash");
  // A score scale that does not fit is a setting: stop, keep the runtime, and rerun without reloading.
  string scale=Images(root,"scale","e1_ok.png","e2_ng.png");
  Load(PredictorConfig(sdk,output,model,scale,.5),"scale");
  var misconfigured=Simulate(PredictorConfig(sdk,output,model,scale,.5),"scale");
  Counts(misconfigured,"failed","config",2,1,0,true,"score scale stops the run");
  Counts(Simulate(PredictorConfig(sdk,output,model,scale,1),"scale fixed"),"completed","",2,2,0,true,"corrected scale reruns without reload");
  Assert((bool)Map(Call("Unload"))["ok"],"unload");
  var unloaded=Map(Call("Status"));
  Assert(!(bool)unloaded["ready"]&&((System.Collections.ArrayList)unloaded["models"]).Count==0&&unloaded["runtime"]==null,"unload clears loaded models and runtime");
  Console.WriteLine("PASS: per-image failures (first/middle/last, input/sdk/result), exact valid rows, history, 40-image streak continues and is fully logged, durable warning, all-fail keeps runtime, worker exit, config stop, unload state");
 }

 // Fixed benchmark fields of a completed run, its JSON report next to the result CSV, and no input paths in the report.
 static Dictionary<string,object> AssertBenchmark(Dictionary<string,object> status,string mode,int parallelism,int effective,long processed,long failed,long tools,string label)
 {
  var bench=status["benchmark"] as Dictionary<string,object>;
  Assert(bench!=null,label+": completed run reports a benchmark");
  foreach(string field in new[]{"mode","device","deviceIndex","parallelism","loadMs","elapsedMs","predictMs","processed","failed","total","toolExecutions","imagesPerSecond","reportFile"})
   Assert(bench.ContainsKey(field),label+": benchmark field "+field);
  var runtime=(Dictionary<string,object>)status["runtime"];
  Assert((string)bench["mode"]==mode&&(string)bench["device"]==(string)runtime["device"]&&Convert.ToInt32(bench["deviceIndex"])==Convert.ToInt32(runtime["deviceIndex"])&&
   Convert.ToInt32(bench["parallelism"])==parallelism&&Convert.ToInt32(bench["effectiveParallelism"])==effective,label+": mode and device "+Json.Serialize(bench));
  Assert(Convert.ToInt64(bench["processed"])==processed&&Convert.ToInt64(bench["failed"])==failed&&Convert.ToInt64(bench["total"])==Convert.ToInt64(status["total"])&&
   (bool)bench["partial"]==(failed>0)&&Convert.ToInt64(bench["toolExecutions"])==tools,label+": counts "+Json.Serialize(bench));
  long load=Convert.ToInt64(bench["loadMs"]),elapsed=Convert.ToInt64(bench["elapsedMs"]),predict=Convert.ToInt64(bench["predictMs"]);
  Assert(load>=0&&elapsed>=0&&predict>=0&&predict<=elapsed+1,label+": timings are nonnegative and inference fits in the run "+Json.Serialize(bench));
  double rate=Convert.ToDouble(bench["imagesPerSecond"]);
  Assert(Math.Abs(rate-(elapsed>0?Math.Round(processed*1000.0/elapsed,3):0))<1e-9,label+": imagesPerSecond = successful / elapsed");
  string report=(string)bench["reportFile"],csv=((System.Collections.ArrayList)status["outputFiles"]).Cast<string>().First();
  Assert(File.Exists(report)&&!File.Exists(report+".tmp")&&Path.GetDirectoryName(report)==Path.GetDirectoryName(csv)&&(string)bench["reportError"]=="",label+": report saved next to the CSV");
  Assert(Path.GetFileName(report).EndsWith("_benchmark.json")&&Path.GetFileName(csv).StartsWith(Path.GetFileName(report).Replace("_benchmark.json","")),label+": report named after the CSV run");
  string text=File.ReadAllText(report);var saved=Json.Deserialize<Dictionary<string,object>>(text);
  foreach(var field in bench)Assert(Json.Serialize(saved[field.Key])==Json.Serialize(field.Value),label+": report matches status for "+field.Key);
  var settings=(Dictionary<string,object>)saved["settings"];
  Assert(settings.ContainsKey("fp16")&&settings.ContainsKey("thresholdFlag")&&Convert.ToInt32(settings["channels"])==3&&settings.ContainsKey("saveCam")&&((System.Collections.ArrayList)saved["positions"]).Count>0,label+": report settings and Position summary");
  foreach(string row in Rows(status))Assert(!text.Contains(Json.Serialize(row.Split(',')[4]).Trim('"')),label+": report holds no input image paths");
  return bench;
 }
 static void Barrier(string trace,int target,int total,string token){File.WriteAllText(Path.Combine(trace,"barrier.txt"),target+" "+total+" "+token);}
 // trace.txt fields: token|image|model|predictor id|input id|device|concurrent calls seen|met or timeout
 static List<string[]> Trace(string trace,string token)
 {
  string path=Path.Combine(trace,"trace.txt");
  return File.Exists(path)?File.ReadAllLines(path).Select(line=>line.Split('|')).Where(cells=>cells[0]==token).ToList():new List<string[]>();
 }
 // Tool order and scores from the raw evidence column.
 static string RawTools(string row)
 {
  int start=row.IndexOf(",\"[",StringComparison.Ordinal)+2;
  var tools=Json.Deserialize<List<Dictionary<string,object>>>(row.Substring(start,row.Length-start-1).Replace("\"\"","\""));
  return string.Join(";",tools.Select(tool=>tool["id"]+"="+tool["result"]+"@"+Math.Round(Convert.ToDouble(tool["score"]),4).ToString(System.Globalization.CultureInfo.InvariantCulture)));
 }

 // Independent .net models of one image on the same CPU or CUDA device, at most `parallelism` at once, against the serial default.
 static void VerifyParallel(string root,string sdk,string output)
 {
  string folder=Path.Combine(root,"parallel-models");Directory.CreateDirectory(folder);
  var models=Enumerable.Range(1,5).Select(i=>Path.Combine(folder,"p"+i+".net")).ToList();foreach(string path in models)File.WriteAllText(path,"SYNTHETIC FIXTURE");
  string trace=Path.Combine(root,"parallel-trace");Directory.CreateDirectory(trace);
  // Inherited by the child at load: the fake SDK then records each predict and holds it at the barrier.
  Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_TRACE",trace);
  Func<string,int,string,double,List<string>,string> config=(device,parallelism,images,lastScale,paths)=>Json.Serialize(new {runtimeDirectory=sdk,device,deviceIndex=0,channels=3,thresholdFlag=true,parallelism,outputRoot=output,positions=new[]{
   new {key="par",name="PAR",imageRoots=new[]{images},models=paths.Select((path,i)=>new {id="par/"+(i+1),name="P"+(i+1),path,okClasses=new[]{0},scoreScale=i==4?lastScale:1.0,policyConfirmed=true}).ToArray()}}});
  string images=Images(root,"parallel","f1_ok.png","f2_ng.png","f3_ok.png");
  // Rejected before any load or run: out of range, or any model that is not a standalone .net.
  string flowchart=Path.Combine(folder,"p6.nrfc"),optimized=Path.Combine(folder,"p7.nrpd");File.WriteAllText(flowchart,"SYNTHETIC");File.WriteAllText(optimized,"SYNTHETIC");
  foreach(var invalid in new[]{Tuple.Create(0,models),Tuple.Create(6,models),Tuple.Create(-1,models),Tuple.Create(2,models.Take(4).Concat(new[]{flowchart}).ToList()),Tuple.Create(2,models.Take(4).Concat(new[]{optimized}).ToList())})
  foreach(bool simulate in new[]{false,true})
  {
   var rejected=Map(Call("Begin",config("cpu",invalid.Item1,images,1,invalid.Item2),simulate));
   Assert(!(bool)rejected["ok"]&&rejected["error"].ToString().Contains("병렬"),"reject parallelism "+invalid.Item1+" with "+string.Join(",",invalid.Item2.Select(Path.GetExtension))+": "+Json.Serialize(rejected));
   Assert(Call("ValidateLoad",config("cpu",invalid.Item1,images,1,invalid.Item2))!=null,"load validation rejects the same setting");
  }
  foreach(string device in new[]{"cpu","gpu"})
  {
   string expectedDevice=device=="gpu"?"DEVICE_CUDA_GPU":"DEVICE_CPU";
   Load(config(device,1,images,1,models),device+" parallel models");
   var runs=new Dictionary<int,Dictionary<string,object>>();
   // Same loaded runtime, three per-predict settings: parallelism is not part of the load.
   foreach(int parallelism in new[]{1,5,3})
   {
    string token=device+"-"+parallelism;Barrier(trace,parallelism,5,token);
    var done=Simulate(config(device,parallelism,images,1,models),token);
    Counts(done,"completed","",3,3,0,true,token);runs[parallelism]=done;
    var calls=Trace(trace,token);
    Assert(calls.Count==15&&calls.All(c=>c[5]==expectedDevice&&c[7]=="met"),token+": every model ran once per image on the selected device without a barrier timeout");
    foreach(var image in calls.GroupBy(c=>c[1]))
    {
     Assert(image.Select(c=>c[2]).OrderBy(m=>m).SequenceEqual(new[]{"p1","p2","p3","p4","p5"})&&image.Select(c=>c[3]).Distinct().Count()==5&&image.Select(c=>c[4]).Distinct().Count()==5,
      token+": distinct Predictor and Input per model for "+image.Key);
     int seen=image.Max(c=>int.Parse(c[6]));
     Assert(seen==parallelism,token+": observed concurrency "+seen+" for "+image.Key);
    }
    // Calls are appended as they finish: one image's calls all finish before the next image starts, so one image is in flight.
    var order=calls.Select(c=>c[1]).ToList();
    Assert(order.Select((name,index)=>index==0||name==order[index-1]||!order.Skip(index).Contains(order[index-1])).All(x=>x),token+": images never overlap");
    var bench=AssertBenchmark(done,parallelism>1?"net-parallel":"serial",parallelism,parallelism,3,0,15,token);
    Assert(Convert.ToInt64(bench["plannedToolExecutions"])==15&&Convert.ToInt64(bench["earlyExitImages"])==0,token+": .net runs every model");
   }
   // Same already-loaded Predictor instances in every mode, never one per worker or per run.
   Assert(Trace(trace,device+"-1").Select(c=>c[2]+"="+c[3]).Distinct().OrderBy(x=>x).SequenceEqual(Trace(trace,device+"-5").Concat(Trace(trace,device+"-3")).Select(c=>c[2]+"="+c[3]).Distinct().OrderBy(x=>x)),device+": parallel reuses the loaded Predictors");
   var reference=Rows(runs[1]);
   Assert(string.Join("\n",reference)==string.Join("\n",Rows(runs[5]))&&string.Join("\n",reference)==string.Join("\n",Rows(runs[3])),device+": rows, Tool order and scores identical to serial");
   Assert(RawTools(reference.Single(r=>r.Contains("f2_ng")))=="par/1=NG@0.91;par/2=NG@0.92;par/3=NG@0.93;par/4=NG@0.94;par/5=NG@0.95"&&
    RawTools(reference.Single(r=>r.Contains("f1_ok")))=="par/1=OK@0.11;par/2=OK@0.12;par/3=OK@0.13;par/4=OK@0.14;par/5=OK@0.15",device+": request order kept though later models finish first");
   string header=File.ReadLines(((System.Collections.ArrayList)runs[5]["outputFiles"]).Cast<string>().First()).First();
   var positions=Enumerable.Range(1,5).Select(i=>header.IndexOf("SYNTHETIC TEST MODEL [p"+i+"]_result",StringComparison.Ordinal)).ToList();
   Assert(positions.All(p=>p>0)&&positions.SequenceEqual(positions.OrderBy(p=>p))&&header==File.ReadLines(((System.Collections.ArrayList)runs[1]["outputFiles"]).Cast<string>().First()).First(),device+": CSV columns unchanged and in model order");
   var loads=runs.Values.Select(r=>Convert.ToInt64(((Dictionary<string,object>)r["benchmark"])["loadMs"])).Distinct().ToList();
   Assert(loads.Count==1,device+": load time of the configured load is kept across runs");
  }
  // One model failing on one image fails only that image: every model still ran, no row and no OK/NG for it.
  string mixed=Images(root,"parallel-fail","g1_ok.png","g2_fail_p3.png","g3_ng.png");
  Barrier(trace,5,5,"fail");
  var partial=Simulate(config("gpu",5,mixed,1,models),"parallel image failure");
  Counts(partial,"completed","",3,2,1,true,"parallel image failure");
  var failure=Failures(partial).Single();
  Assert((string)failure["fileName"]=="g2_fail_p3.png"&&(string)failure["kind"]=="sdk","failure names the image and SDK phase: "+Json.Serialize(failure));
  Assert(Rows(partial).All(r=>!r.Contains("g2_fail"))&&Trace(trace,"fail").Count(c=>c[1]=="g2_fail_p3.png")==5,"failed image has no partial row although all models ran");
  AssertBenchmark(partial,"net-parallel",5,5,2,1,10,"partial benchmark");
  // A run setting error and an image error on the same image: parallel always reports the run setting (config) and stops,
  // whichever finishes first. The serial default keeps its first-model-first behavior.
  string precedence=Images(root,"parallel-precedence","h1_ok.png","h2_ng_fail_p1.png");
  var reports=new HashSet<string>(Directory.GetFiles(output,"*_benchmark.json"));
  for(int attempt=0;attempt<3;attempt++)
  {
   Barrier(trace,5,5,"precedence"+attempt);
   var stopped=Simulate(config("gpu",5,precedence,.5,models),"precedence");
   Counts(stopped,"failed","config",2,1,0,true,"parallel config error wins over image error");
   Assert(stopped["benchmark"]==null,"failed run reports no benchmark");
  }
  Assert(Directory.GetFiles(output,"*_benchmark.json").All(reports.Contains),"failed runs save no report");
  Barrier(trace,1,5,"precedence-serial");
  var serial=Simulate(config("gpu",1,precedence,.5,models),"serial precedence");
  Counts(serial,"completed","",2,1,1,true,"serial stops at the first failing model");
  // More workers than models: a single-model Position runs serially.
  Load(config("cpu",5,images,1,models.Take(1).ToList()),"single model");
  Barrier(trace,5,1,"single");
  var single=Simulate(config("cpu",5,images,1,models.Take(1).ToList()),"single model");
  Counts(single,"completed","",3,3,0,true,"single model");
  Assert(Trace(trace,"single").All(c=>c[6]=="1"),"one model never runs concurrently with itself");
  AssertBenchmark(single,"serial",5,1,3,0,3,"single model benchmark");
  // Native exit in a parallel worker is still terminal for the run, and earlier rows stay.
  Load(config("cpu",5,images,1,models),"parallel crash");
  Barrier(trace,5,5,"crash");
  var died=Simulate(config("cpu",5,Images(root,"parallel-crash","k1_ok.png","k2_crash.png"),1,models),"parallel crash");
  Counts(died,"failed","worker",2,1,0,false,"parallel worker exit");
  Assert(died["benchmark"]==null&&died["error"].ToString().Contains("k2_crash"),"worker exit names the image and reports no benchmark");
  Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_TRACE",null);
  Load(config("cpu",1,images,1,models),"reload after parallel crash");
  Console.WriteLine("PASS: .net parallelism on CPU and GPU: rejects, observed bounded concurrency, distinct loaded Predictors and Inputs, request order and scores, one image in flight, image/config/worker precedence, benchmark fields and report");
 }

 // A confirmed stage verdict whose requested CAM is unusable (badcam) or missing (nocam) keeps its row, result and score:
 // only that overlay is blank, and the run carries a logged, saved CAM warning. A CAM that cannot be written still stops the run.
 static void VerifyCamUnavailable(Assembly assembly,string root,string output,string flowchart)
 {
  string badcam=Path.Combine(root,"badcam.nrfc"),nocam=Path.Combine(root,"nocam.nrfc");File.Copy(flowchart,badcam,true);File.Copy(flowchart,nocam,true);
  string images=Path.Combine(root,"flowchart-render");Directory.CreateDirectory(images);
  foreach(string name in new[]{"fixture_all_ok.png","fixture_first_ng.png","fixture_second_ng.png"})File.WriteAllText(Path.Combine(images,name),"SYNTHETIC FLOWCHART IMAGE");
  string config=Json.Serialize(new {runtimeDirectory="",device="cpu",outputRoot=output,positions=new[]{
   new {key="tca",name="TCA",imageRoots=new[]{images},models=new[]{new {id="good",name="Good",path=flowchart,policyConfirmed=true},new {id="bad",name="Bad",path=badcam,policyConfirmed=true},new {id="none",name="None",path=nocam,policyConfirmed=true}}}}});
  string camRoot=Path.Combine(output,"VisionQC_Neurocle_Heatmap");
  var existing=new HashSet<string>(Directory.EnumerateFiles(camRoot,"*.png",SearchOption.AllDirectories),StringComparer.OrdinalIgnoreCase);
  Load(config,"CAM unavailable");
  var done=Simulate(config,"CAM unavailable");
  Counts(done,"completed","",3,3,0,true,"unavailable CAM keeps every image");
  Assert(Failures(done).Count==0&&(string)done["error"]=="","unavailable CAM is not an image failure");
  string warning=(string)done["warning"];
  Assert(warning.Contains("CAM 4")&&!warning.Contains("이미지"),"warning counts each blank overlay and no skipped image: "+warning);
  Assert(LogLines().Count(line=>line.Contains("NEUROCLE_CAM_WARNING")&&line.Contains(images+"\\"))==4,"each blank overlay is logged");
  var written=Directory.EnumerateFiles(camRoot,"*.png",SearchOption.AllDirectories)
   .Where(path=>!existing.Contains(path)).Select(Path.GetFileName).ToList();
  Assert(written.Count==2&&written.All(name=>System.Text.RegularExpressions.Regex.IsMatch(name,@"^\d+_0_[01]\.png$")),"only usable CAMs are written: "+string.Join(",",written));
  var storeType=assembly.GetType("VisionQC.LocalAgent.Persistence.SqliteRunStore",true);
  string database=Path.Combine(root,"cam-history.sqlite");var history=Create(storeType,database);
  try
  {
   string run=(string)done["runId"];
   Assert((string)Map(Call("SaveHistory",history,Json.Serialize(new {runId=run,decision="save"})))["historyDecision"]=="saved","run with CAM warnings can be saved");
   Assert((string)Scalar(database,"SELECT message FROM runs WHERE run_id='"+run+"'")==warning,"saved history run keeps the CAM warning");
   var found=Map(storeType.GetMethod("Search",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(history,new object[]{null}));
   var items=((System.Collections.ArrayList)found["items"]).Cast<Dictionary<string,object>>().ToDictionary(item=>Path.GetFileNameWithoutExtension((string)item["fullPath"]),
    item=>((System.Collections.ArrayList)item["tools"]).Cast<Dictionary<string,object>>().ToDictionary(tool=>(string)tool["tool"]));
   foreach(var image in new[]{Tuple.Create("fixture_first_ng","Crack"),Tuple.Create("fixture_second_ng","FoilDamage")})
   foreach(string file in new[]{"fixture","badcam","nocam"})
   {
    var tool=items[image.Item1][image.Item2+" ["+file+"]"];
    Assert((string)tool["result"]=="NG"&&Math.Abs(Convert.ToDouble(tool["score"])-.93)<.000001,image.Item1+"/"+file+": verdict and score kept");
    Assert(string.IsNullOrEmpty(tool["overlayPath"] as string)==(file!="fixture"),image.Item1+"/"+file+": only the usable CAM has an overlay");
   }
  }
  finally{((IDisposable)history).Dispose();}
  // A CAM destination that cannot be created is storage, not a CAM warning: the run stops and the runtime stays loaded.
  string blocked=Path.Combine(root,"blocked-output");Directory.CreateDirectory(blocked);File.WriteAllText(Path.Combine(blocked,"VisionQC_Neurocle_Heatmap"),"not a folder");
  string single=Json.Serialize(new {runtimeDirectory="",device="cpu",outputRoot=blocked,positions=new[]{
   new {key="tca",name="TCA",imageRoots=new[]{images},models=new[]{new {id="good",name="Good",path=flowchart,policyConfirmed=true}}}}});
  Load(single,"CAM storage");
  var stopped=Simulate(single,"CAM storage");
  Counts(stopped,"failed","storage",3,1,0,true,"CAM write failure stops the run");
  Assert(Rows(stopped)[0].Contains("fixture_all_ok")&&(string)stopped["warning"]=="","rows before the write failure stay; no CAM warning is reported");
  Console.WriteLine("PASS: missing/unusable CAM keeps verdict and score with a blank overlay and durable warning; CAM write failure stays terminal");
 }

 // A child that reports hasCam=true for a confirmed NG stage but left no file on disk (legacy runner) is the same optional
 // CAM warning, not an image failure: the Tool row keeps NG and its score, the overlay is blank, and the stage carries the
 // camError that Simulate logs as NEUROCLE_CAM_WARNING after the write and counts in the saved run warning (see VerifyCamUnavailable).
 // A CAM reported without being requested is still a protocol (worker) failure.
 static void VerifyMissingCamFile(string root)
 {
  var method=Type.GetMethod("ToolResults",BindingFlags.Static|BindingFlags.NonPublic);
  Func<string,string,object> nested=(name,value)=>Json.Deserialize(value,Type.GetNestedType(name,BindingFlags.NonPublic));
  var meta=nested("Metadata",Json.Serialize(new {id="flowchart",name="Sequential",toolNames=new[]{"Crack","FoilDamage"},flowchartStages=new[]{
   new {modelIndex=0,okIndex=0,defectIndex=1,defectLabel="Crack"},new {modelIndex=1,okIndex=0,defectIndex=1,defectLabel="FoilDamage"}}}));
  Func<object> prediction=()=>nested("Prediction",Json.Serialize(new {id="flowchart",result="NG",score=.93,rawScore=.93,predictedClass=1,predictedLabel="FoilDamage",flowchartStages=new object[]{
   new {modelIndex=0,predictedClass=0,predictedLabel="OK",defectProbability=.1,hasCam=false},new {modelIndex=1,predictedClass=1,predictedLabel="FoilDamage",defectProbability=.93,hasCam=true}}}));
  Func<object,string,List<Dictionary<string,object>>> tools=(value,prefix)=>((System.Collections.IEnumerable)method.Invoke(null,new object[]{meta,value,prefix,0})).Cast<object>().Select(tool=>Map(tool)).ToList();
  Func<object,Dictionary<string,object>> stage=value=>(Dictionary<string,object>)((System.Collections.ArrayList)Map(value)["flowchartStages"])[1];
  string folder=Path.Combine(root,"missing-cam");Directory.CreateDirectory(folder);string camPrefix=Path.Combine(folder,"7"),camPath=camPrefix+"_0_1.png";
  Assert(!File.Exists(camPath),"missing CAM fixture starts without the reported file");
  var missing=prediction();var rows=tools(missing,camPrefix);
  Assert(rows.Count==2&&(string)rows[0]["tool"]=="Crack"&&(string)rows[0]["result"]=="OK"&&Math.Abs(Convert.ToDouble(rows[0]["score"])-.1)<.000001,"missing CAM keeps the earlier OK stage");
  Assert((string)rows[1]["tool"]=="FoilDamage"&&(string)rows[1]["result"]=="NG"&&Math.Abs(Convert.ToDouble(rows[1]["score"])-.93)<.000001,"missing CAM keeps the confirmed NG verdict and score");
  Assert(rows.All(row=>string.IsNullOrEmpty(row["overlayPath"] as string)),"missing CAM file leaves the overlay blank");
  var marked=stage(missing);
  Assert(!(bool)marked["hasCam"]&&!string.IsNullOrEmpty(marked["camError"] as string),"missing CAM file becomes the stage CAM warning: "+Json.Serialize(marked));
  // Control: the same reply with the file present keeps its overlay and no warning.
  File.WriteAllText(camPath,"SYNTHETIC CAM");
  var present=prediction();rows=tools(present,camPrefix);
  Assert(rows.Count==2&&(string)rows[1]["result"]=="NG"&&(string)rows[1]["overlayPath"]==camPath&&string.IsNullOrEmpty(stage(present)["camError"] as string),"existing CAM file keeps its overlay without a warning");
  string thrown=null;
  try{tools(prediction(),null);}catch(Exception ex){thrown=ex.GetType().Name;}
  Assert(thrown=="WorkerFailure","CAM reported without a request stays a protocol failure: "+thrown);
  Console.WriteLine("PASS: reported CAM missing on disk keeps NG verdict and score with a blank overlay and a CAM warning; unrequested CAM stays a worker failure");
 }

 // Stored Tool rows per image as "name=result", from the same search used by the history screen.
 static Dictionary<string,string> StoredTools(Type storeType,object store)
 {
  var found=Map(storeType.GetMethod("Search",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(store,new object[]{null}));
  return ((System.Collections.ArrayList)found["items"]).Cast<Dictionary<string,object>>().ToDictionary(item=>Path.GetFileNameWithoutExtension((string)item["fullPath"]),
   item=>string.Join(";",((System.Collections.ArrayList)item["tools"]).Cast<Dictionary<string,object>>().Select(tool=>tool["tool"]+"="+tool["result"])));
 }

 static void VerifyTools(Assembly assembly,string root,string run,string csv)
 {
  var expected=new Dictionary<string,string>{{"fixture_all_ok","Crack=OK;FoilDamage=OK"},{"fixture_first_ng","Crack=NG"},{"fixture_second_ng","Crack=OK;FoilDamage=NG"}};
  var storeType=assembly.GetType("VisionQC.LocalAgent.Persistence.SqliteRunStore",true);
  var history=Create(storeType,Path.Combine(root,"flowchart-history.sqlite"));var imported=Create(storeType,Path.Combine(root,"flowchart-import.sqlite"));
  try
  {
   Assert((bool)Map(Call("SaveHistory",history,Json.Serialize(new {runId=run,decision="save"})))["ok"],"Flowchart history saved");
   var importer=Create(assembly.GetType("VisionQC.LocalAgent.Services.CsvHistoryFileImporter",true),imported,Json);
   importer.GetType().GetMethod("Import",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(importer,new object[]{null,csv,null});
   foreach(var store in new[]{history,imported})
   {
    var stored=StoredTools(storeType,store);
    foreach(var item in expected)Assert(stored[item.Key]==item.Value,"Tool rows for "+item.Key+": "+stored[item.Key]);
    var found=Map(storeType.GetMethod("Search",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(store,new object[]{null}));
    var tools=((System.Collections.ArrayList)found["items"]).Cast<Dictionary<string,object>>()
      .SelectMany(item=>((System.Collections.ArrayList)item["tools"]).Cast<Dictionary<string,object>>()).ToList();
    var pngs=tools.Where(tool=>!string.IsNullOrWhiteSpace(tool["overlayPath"] as string)).ToList();
    Assert(pngs.Count==2&&pngs.All(tool=>tool["result"].ToString()=="NG"),"CAM paths survive native save and CSV re-import only for failing stages");
    foreach(var tool in pngs)
    {
     var bytes=File.ReadAllBytes((string)tool["overlayPath"]);
     Assert(bytes[0]==137&&bytes[1]==80&&bytes[19]==3&&bytes[23]==2,"CAM is a 3x2 PNG with padded RGB rows");
    }
   }
  }
  finally{((IDisposable)history).Dispose();((IDisposable)imported).Dispose();}
 }

 static void VerifyFlowchart(Assembly assembly,string root,string sdk,string output,string model)
 {
  string images=Path.Combine(root,"flowchart-images");
  Directory.CreateDirectory(images);
  foreach(string name in new[]{"fixture_all_ok.png","fixture_first_ng.png","fixture_second_ng.png"})
   File.WriteAllText(Path.Combine(images,name),"SYNTHETIC FLOWCHART IMAGE");
  string managedHeatmaps=Path.Combine(images,"VisionQC_Neurocle_Heatmap");
  Directory.CreateDirectory(managedHeatmaps);
  File.WriteAllText(Path.Combine(managedHeatmaps,"should-not-be-inspected.png"),"SIMULATED PRIOR HEATMAP");
  string config=FlowchartConfig(sdk,output,model,images);
  var started=Map(Call("Begin",config,false));
  Assert((bool)started["ok"],"valid sequential Flowchart load request: "+Json.Serialize(started));
  var loaded=Wait();
  Assert((bool)loaded["ready"],"valid sequential Flowchart loads: "+loaded["error"]);
  Assert((bool)Map(Call("Begin",config,true))["ok"],"valid sequential Flowchart runs");
  var complete=Wait();
  Assert((string)complete["stage"]=="completed","valid sequential Flowchart completes: "+complete["error"]);
  Assert(Convert.ToInt64(complete["processed"])==3,"generated CAM directories are excluded from image scans");
  string csv=((System.Collections.ArrayList)complete["outputFiles"]).Cast<string>().Single();
  // Flowchart timing counts only executed stages: all_ok 2, first_ng 1 (early exit), second_ng 2 of 6 configured.
  var flowBench=AssertBenchmark(complete,"flowchart",1,1,3,0,5,"Flowchart benchmark");
  Assert(Convert.ToInt64(flowBench["plannedToolExecutions"])==6&&Convert.ToInt64(flowBench["earlyExitImages"])==1,"Flowchart early exit is declared: "+Json.Serialize(flowBench));
  string header=File.ReadLines(csv).First();
  Assert(header.EndsWith(",Total_result,Crack_result,Crack_score,Crack_overlayPath,FoilDamage_result,FoilDamage_score,FoilDamage_overlayPath,NeurocleRawJson"),"CSV Tool columns use SDK defect labels: "+header);
  VerifyTools(assembly,root,(string)complete["runId"],csv);
  var expected=new[]{Tuple.Create("_all_ok","OK",.35,2,"OK,OK,0.1,OK,0.35"),Tuple.Create("_first_ng","Crack",.93,1,"NG,NG,0.93,,"),Tuple.Create("_second_ng","FoilDamage",.93,2,"NG,OK,0.1,NG,0.93")};
  foreach(var item in expected)
  {
   string row=File.ReadLines(csv).Single(line=>line.Contains(item.Item1));
   // Total and stage columns sit directly before the quoted raw evidence.
   var cells=row.Substring(0,row.IndexOf(",\"[",StringComparison.Ordinal)).Split(',');
   var shown=cells.Skip(cells.Length-7).Where((cell,index)=>index!=3&&index!=6).Select((cell,index)=>index%2==0&&index>0&&cell!=""?Math.Round(double.Parse(cell,System.Globalization.CultureInfo.InvariantCulture),4).ToString(System.Globalization.CultureInfo.InvariantCulture):cell);
   Assert(string.Join(",",shown)==item.Item5,"stage results for "+item.Item1+": "+string.Join(",",cells.Skip(cells.Length-7)));
   int rawStart=row.IndexOf(",\"[",StringComparison.Ordinal)+2;
   string raw=row.Substring(rawStart,row.Length-rawStart-1).Replace("\"\"","\"");
   var tool=Json.Deserialize<List<Dictionary<string,object>>>(raw).Single();
   Assert(tool["predictedLabel"].ToString()==item.Item2,"expected Flowchart branch "+item.Item2);
   Assert(tool["result"].ToString()==(item.Item2=="OK"?"OK":"NG"),"expected combined verdict");
   Assert(Math.Abs(Convert.ToDouble(tool["score"])-item.Item3)<.000001,"expected Flowchart score");
   Assert(((System.Collections.ArrayList)tool["flowchartStages"]).Count==item.Item4,"only executed steps are recorded");
  }
  string noCam=config.Insert(1,"\u0022saveFlowchartCam\u0022:false,");
  Assert(!(bool)Map(Call("Begin",noCam,true))["ok"],"changing the CAM setting requires a reload");
  Assert((bool)Map(Call("Begin",noCam,false))["ok"]&&(bool)Wait()["ready"],"reload without CAM");
  Assert((bool)Map(Call("Begin",noCam,true))["ok"],"start without CAM");
  var withoutCam=Wait();
  Assert((string)withoutCam["stage"]=="completed","run without CAM completes");
  var withoutCamCsv=((System.Collections.ArrayList)withoutCam["outputFiles"]).Cast<string>().Single();
  Assert(!File.ReadAllText(withoutCamCsv).Contains("VisionQC_Neurocle_Heatmap"),"CAM PNG paths should be absent");
  foreach(string invalid in new[]{"empty","incomplete","first_ng_after_ng","out_of_order","score_invalid"})
  {
   string invalidImages=Path.Combine(root,"flowchart-"+invalid);
   Directory.CreateDirectory(invalidImages);
   File.WriteAllText(Path.Combine(invalidImages,"fixture_"+invalid+".png"),"SYNTHETIC FLOWCHART IMAGE");
   string invalidConfig=FlowchartConfig(sdk,output,model,invalidImages);
   Assert((bool)Map(Call("Begin",invalidConfig,false))["ok"]&&(bool)Wait()["ready"],"reload for "+invalid);
   Assert((bool)Map(Call("Begin",invalidConfig,true))["ok"],"start fixture "+invalid);
   var failed=Wait();
   Assert((string)failed["stage"]=="failed"&&Convert.ToInt64(failed["processed"])==0,"reject invalid Flowchart result "+invalid);
  }
  foreach(string invalid in new[]{"duplicates","no_ok"})
  {
   string invalidModel=Path.Combine(root,invalid+".nrfc");
   File.WriteAllText(invalidModel,"SYNTHETIC FLOWCHART MODEL");
   Assert((bool)Map(Call("Begin",FlowchartConfig(sdk,output,invalidModel,images),false))["ok"],"load "+invalid);
   Assert((string)Wait()["stage"]=="failed","reject invalid Flowchart metadata "+invalid);
  }
  Console.WriteLine("PASS: Flowchart sequential OK/NG, score, skipped and invalid stages, and disallowed metadata");
 }

 // Fake CAM: packed BGR bytes 1..18 (3x2). Fake ROI: 8x6 original, 3x2 at (4,3) unless the model name selects a variant.
 static readonly byte[] Cam=Enumerable.Range(1,18).Select(i=>(byte)i).ToArray();

 static byte[] Pixels(string path,out int width,out int height)
 {
  using(var stream=new MemoryStream(File.ReadAllBytes(path)))
  using(var image=new System.Drawing.Bitmap(stream))
  {
   width=image.Width;height=image.Height;
   var data=image.LockBits(new System.Drawing.Rectangle(0,0,width,height),System.Drawing.Imaging.ImageLockMode.ReadOnly,System.Drawing.Imaging.PixelFormat.Format24bppRgb);
   try{var pixels=new byte[width*height*3];for(int y=0;y<height;y++)System.Runtime.InteropServices.Marshal.Copy(IntPtr.Add(data.Scan0,y*data.Stride),pixels,y*width*3,width*3);return pixels;}
   finally{image.UnlockBits(data);}
  }
 }

 static void WriteImage(string path,int width,int height,System.Drawing.Imaging.ImageFormat format)
 {
  using(var bitmap=new System.Drawing.Bitmap(width,height,System.Drawing.Imaging.PixelFormat.Format24bppRgb))
  {
   for(int y=0;y<height;y++)for(int x=0;x<width;x++)bitmap.SetPixel(x,y,System.Drawing.Color.FromArgb(40+x*25,30+y*35,220-x*10-y*7));
   bitmap.Save(path,format);
  }
 }

 static string RunCsv(string config,bool reload,string label)
 {
  if(reload)Assert((bool)Map(Call("Begin",config,false))["ok"]&&(bool)Wait()["ready"],label+": load");
  Assert((bool)Map(Call("Begin",config,true))["ok"],label+": start without reload");
  var done=Wait();Assert((string)done["stage"]=="completed",label+": "+done["error"]);
  return ((System.Collections.ArrayList)done["outputFiles"]).Cast<string>().Single();
 }

 static string Overlay(string csv,string image)
 {
  string row=File.ReadLines(csv).Single(line=>line.Contains(image));
  var match=System.Text.RegularExpressions.Regex.Match(row,@"[A-Za-z]:\\[^,""]*?VisionQC_Neurocle_Heatmap\\[^,""]*?\.png");
  return match.Success?match.Value:null;
 }

 // CAM handling must never change the verdict or score.
 static void AssertVerdicts(string csv,string label)
 {
  foreach(var item in new[]{Tuple.Create("fixture_first_ng_roi","Crack"),Tuple.Create("fixture_second_ng_roi","FoilDamage"),Tuple.Create("fixture_first_ng_smaller","Crack"),Tuple.Create("fixture_first_ng_text","Crack"),Tuple.Create("fixture_all_ok","OK")})
  {
   string row=File.ReadLines(csv).Single(line=>line.Contains(item.Item1));
   int start=row.IndexOf(",\"[",StringComparison.Ordinal)+2;
   var tool=Json.Deserialize<List<Dictionary<string,object>>>(row.Substring(start,row.Length-start-1).Replace("\"\"","\"")).Single();
   Assert(tool["predictedLabel"].ToString()==item.Item2&&Math.Abs(Convert.ToDouble(tool["score"])-(item.Item2=="OK"?.35:.93))<.000001,label+": verdict unchanged for "+item.Item1);
  }
 }

 static void AssertRaw(string overlay,string label)
 {
  int width,height;var pixels=Pixels(overlay,out width,out height);
  Assert(width==3&&height==2&&pixels.SequenceEqual(Cam),label+": raw CAM fallback kept");
 }

 static void AssertComposite(string original,string overlay,int alpha,int cut,string label)
 {
  int width,height,ow,oh;var expected=Pixels(original,out ow,out oh);var actual=Pixels(overlay,out width,out height);
  Assert(ow==8&&oh==6&&width==8&&height==6,label+": composite has the original 8x6 geometry");
  float scale=alpha/100f;
  for(int y=0;y<2;y++)for(int x=0;x<3;x++)
  {
   int ci=(y*3+x)*3;int b=Cam[ci],g=Cam[ci+1],r=Cam[ci+2];int luma=(int)(0.299f*r+0.587f*g+0.114f*b);
   if(luma<=cut)continue;int a=Math.Min(255,(int)(luma*scale));
   int di=((3+y)*8+4+x)*3;for(int k=0;k<3;k++)expected[di+k]=(byte)((Cam[ci+k]*a+expected[di+k]*(255-a)+127)/255);
  }
  int diff=expected.Where((value,index)=>value!=actual[index]).Count();
  Assert(diff==0,label+": composite pixels match one-to-one ROI blend ("+diff+" bytes differ)");
 }

 static void VerifyCamRoi(string root,string output,string model,string bindingPath,string baseBinding,string flowchartBinding)
 {
  string images=Path.Combine(root,"flowchart-roi");Directory.CreateDirectory(images);
  string png=Path.Combine(images,"fixture_first_ng_roi.png"),jpeg=Path.Combine(images,"fixture_second_ng_roi.jpg");
  WriteImage(png,8,6,System.Drawing.Imaging.ImageFormat.Png);WriteImage(jpeg,8,6,System.Drawing.Imaging.ImageFormat.Jpeg);
  WriteImage(Path.Combine(images,"fixture_first_ng_smaller.png"),7,6,System.Drawing.Imaging.ImageFormat.Png);
  File.WriteAllText(Path.Combine(images,"fixture_first_ng_text.png"),"UNDECODABLE ORIGINAL");
  using(var transparent=new System.Drawing.Bitmap(8,6,System.Drawing.Imaging.PixelFormat.Format32bppArgb))
  {transparent.SetPixel(1,1,System.Drawing.Color.FromArgb(10,200,100,50));transparent.Save(Path.Combine(images,"fixture_first_ng_alpha.png"),System.Drawing.Imaging.ImageFormat.Png);}
  WriteImage(Path.Combine(images,"fixture_all_ok.png"),8,6,System.Drawing.Imaging.ImageFormat.Png);
  string config=FlowchartConfig("",output,model,images);
  Func<string,string> visible=value=>value.Insert(1,"\"heatmapAlpha\":100,\"heatmapAlphaCut\":0,");
  var watch=Stopwatch.StartNew();
  string csv=RunCsv(visible(config),true,"ROI composite");
  Console.WriteLine("ROI composite run (6 images): "+watch.ElapsedMilliseconds+" ms");
  AssertVerdicts(csv,"ROI composite");
  AssertComposite(png,Overlay(csv,"fixture_first_ng_roi"),100,0,"PNG stage 0");
  int w,h;Assert(!Pixels(png,out w,out h).SequenceEqual(Pixels(Overlay(csv,"fixture_first_ng_roi"),out w,out h)),"visible settings change ROI pixels");
  AssertComposite(jpeg,Overlay(csv,"fixture_second_ng_roi"),100,0,"JPEG stage 1");
  AssertRaw(Overlay(csv,"fixture_first_ng_smaller"),"original size differs from ROI");
  AssertRaw(Overlay(csv,"fixture_first_ng_text"),"undecodable original");
  AssertRaw(Overlay(csv,"fixture_first_ng_alpha"),"transparent original");
  Assert(Overlay(csv,"fixture_all_ok")==null,"OK image has no CAM");
  // Defaults 55/25 make every fixture CAM pixel (luma<=17) transparent; settings change without a model reload.
  AssertComposite(png,Overlay(RunCsv(config,false,"defaults"),"fixture_first_ng_roi"),55,25,"default cut");
  AssertComposite(png,Overlay(RunCsv(config.Insert(1,"\"heatmapAlpha\":0,\"heatmapAlphaCut\":0,"),false,"alpha 0"),"fixture_first_ng_roi"),0,0,"alpha 0 is preserved");
  AssertComposite(png,Overlay(RunCsv(config.Insert(1,"\"heatmapAlpha\":100,\"heatmapAlphaCut\":10,"),false,"cut 10"),"fixture_first_ng_roi"),100,10,"partial alpha cut");
  foreach(string invalid in new[]{"\"heatmapAlpha\":101,","\"heatmapAlpha\":-1,","\"heatmapAlphaCut\":256,","\"heatmapAlphaCut\":-1,"})
   Assert(!(bool)Map(Call("Begin",config.Insert(1,invalid),true))["ok"],"reject out-of-range "+invalid);
  // Invalid geometry, a non-INT32 or short NDBuffer, and patch-mode models all keep the raw CAM.
  foreach(string variant in new[]{"roi_none","roi_out","roi_size","roi_dtype","roi_short","roi_patch"})
  {
   string variantModel=Path.Combine(root,variant+".nrfc");File.Copy(model,variantModel,true);
   string variantCsv=RunCsv(visible(FlowchartConfig("",output,variantModel,images)),true,variant);
   AssertVerdicts(variantCsv,variant);AssertRaw(Overlay(variantCsv,"fixture_first_ng_roi"),variant);AssertRaw(Overlay(variantCsv,"fixture_second_ng_roi"),variant);
  }
  // Bindings without the typed get_roi_info() NDBuffer API or the PredictorV2 natives still compile and save the raw CAM.
  foreach(var legacyCase in new[]{Tuple.Create("get_roi_info(","get_region_unavailable(","no ROI binding"),Tuple.Create("PredictorV2_is_patch_mode","PredictorV2_unavailable","no patch-mode native")})
  {
   File.WriteAllText(bindingPath,File.ReadAllText(baseBinding)+File.ReadAllText(flowchartBinding).Replace(legacyCase.Item1,legacyCase.Item2));
   string legacy=RunCsv(visible(config),true,legacyCase.Item3);
   AssertVerdicts(legacy,legacyCase.Item3);AssertRaw(Overlay(legacy,"fixture_first_ng_roi"),legacyCase.Item3);
  }
  File.WriteAllText(bindingPath,File.ReadAllText(baseBinding)+File.ReadAllText(flowchartBinding));
  Console.WriteLine("PASS: CAM ROI composite, alpha/cut, live settings, NDBuffer release, and raw fallbacks (missing/out-of-bounds/size/dtype/short/patch mode/original/no-ROI binding)");
 }
}
