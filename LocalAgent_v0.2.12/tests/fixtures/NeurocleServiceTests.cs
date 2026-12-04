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
 static void Main(string[] args)
 {try{Run(args);}catch(Exception ex){Console.WriteLine("FAIL TYPE: "+ex.GetType().FullName);Console.WriteLine("FAIL MESSAGE: "+ex.Message);File.WriteAllText(Path.Combine(args[0],"failure.txt"),ex.GetType().FullName+"\n"+ex.Message+"\n"+ex.StackTrace);Environment.ExitCode=1;}}
 static void Run(string[] args)
 {
  string root=Path.GetFullPath(args[0]);Directory.CreateDirectory(root);var assembly=Assembly.LoadFrom(Path.GetFullPath(args[1]));Type=assembly.GetType("VisionQC.LocalAgent.Services.NeurocleService",true);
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
   Assert((bool)Map(Call("Begin",body.Replace(Json.Serialize(sdk),"\u0022\u0022"),false))["ok"]&&(bool)Wait()["ready"],"automatic SDK still loads after manual failure");
   Assert(!(bool)Map(Call("Begin",body.Replace("\"policyConfirmed\":true","\"policyConfirmed\":false"),true))["ok"],"policy must be confirmed");
   Assert((bool)Map(Call("Begin",body,true))["ok"],"simulation accepted");var done=Wait();Assert((string)done["stage"]=="completed","simulation failed: "+done["error"]);
   Assert(Convert.ToInt64(done["total"])==6&&Convert.ToInt64(done["processed"])==6,"overlapping roots deduplicate per position and exclude Delet");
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
   Assert((bool)Map(Call("Begin",body,false))["ok"],"slow child reload");Wait();Assert((bool)Map(Call("Begin",body,true))["ok"],"slow run start");Thread.Sleep(150);Call("Stop");var cancelled=Wait();Assert((string)cancelled["stage"]=="cancelled"&&!(bool)cancelled["ready"],"cancellation stops only isolated native child");
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_SLOW",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT","1");
   Assert((bool)Map(Call("Begin",body,false))["ok"],"crash load accepted");var failed=Wait();Assert((string)failed["stage"]=="failed"&&failed["error"].ToString().Contains("255"),"native exit surfaces exit code");
   Assert(!(bool)failed["ready"]&&!(bool)failed["busy"],"Agent survives native exit and can retry");
   Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT",null);Assert((bool)Map(Call("Begin",body,false))["ok"],"retry after crash");Assert((bool)Wait()["ready"],"retry recovers");
   Assert((bool)Map(Call("Begin",body.Replace(Json.Serialize(model),Json.Serialize(flowchart)),false))["ok"],"partial SDK load request accepted");
   var incompatible=Wait();
   Assert((string)incompatible["stage"]=="failed"&&incompatible["error"].ToString().Contains("FlowchartV2"),"partial SDK reports Flowchart incompatibility");
   Assert((bool)Map(Call("Begin",body,false))["ok"]&&(bool)Wait()["ready"],"standalone model works after incompatible Flowchart");
   File.Copy(args[2],bindingPath,true);
   File.AppendAllText(bindingPath,File.ReadAllText(args[3]));
   // Blank browser path: load and run both resolve the detected SDK on the server.
   VerifyFlowchart(assembly,root,"",output,flowchart);
   if(args.Length>4)
   {
    var actual=new {runtimeDirectory=args[4],device="cpu",deviceIndex=0,channels=3,thresholdFlag=true,positions=new[]{new {key="sample",name="SAMPLE",models=new[]{new {id="sample",name="SDK sample",path=Path.Combine(args[4],"NRT_Example_4","example_data","cls_ex_model.net")}}}}};
    Assert((bool)Map(Call("Begin",Json.Serialize(actual),false))["ok"],"real SDK load request accepted");var native=Wait();
    File.WriteAllText(Path.Combine(root,"real-sdk-status.json"),Json.Serialize(native),new UTF8Encoding(false));
    Console.WriteLine("REAL SDK: "+native["stage"]+" | "+native["error"]);
   }
   File.WriteAllText(Path.Combine(root,"assertions.json"),Json.Serialize(new {passed=true,synthetic=true,runId=run,outputs=outputs}),new UTF8Encoding(false));Console.WriteLine("PASS: Neurocle synthetic native-process integration scenarios");
  }
  finally{((IDisposable)Service).Dispose();Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_SDK",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_SLOW",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT",null);}
 }

 static string FlowchartConfig(string sdk,string output,string model,string images)
 {
  return Json.Serialize(new {runtimeDirectory=sdk,device="cpu",outputRoot=output,positions=new[]{
   new {key="tca",name="TCA",imageRoots=new[]{images},models=new[]{new {id="flowchart",name="Sequential",path=model,policyConfirmed=true}}}}});
 }

 static object Create(Type type,params object[] values){return Activator.CreateInstance(type,BindingFlags.Instance|BindingFlags.NonPublic,null,values,null);}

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
}
