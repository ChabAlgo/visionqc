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
   string model=Path.Combine(root,"fixture.net");File.WriteAllText(model,"SYNTHETIC FIXTURE");
   File.WriteAllText(Path.Combine(images,"20260201_120000_ok.png"),"fixture");File.WriteAllText(Path.Combine(images,"20260202_120000_ng.png"),"fixture");File.WriteAllText(Path.Combine(images,"sub","20260203_120000_ng.png"),"fixture");File.WriteAllText(Path.Combine(images,"Delet","excluded.png"),"fixture");
   var config=new {runtimeDirectory=sdk,device="cpu",deviceIndex=0,channels=3,thresholdFlag=true,csvMaxRows=2,outputRoot=output,exclusionFolderNames=new[]{"Delet"},positions=new[]{
    new {key="tca",name="TCA",imageRoots=new[]{images,Path.Combine(images,"sub")},models=new[]{new {id="tca/a",name="Crack, A",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true},new {id="tca/b",name="Edge",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true}}},
    new {key="bca",name="BCA",imageRoots=new[]{images},models=new[]{new {id="bca/a",name="Crack, A",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true},new {id="bca/b",name="Edge",path=model,okClasses=new[]{0},scoreScale=1,policyConfirmed=true}}}}};
   string body=Json.Serialize(config);
   Assert(!(bool)Map(Call("Begin",body,true))["ok"],"run requires matching loaded models");
   Assert((bool)Map(Call("Begin",body,false))["ok"],"load accepted");var loaded=Wait();Assert((bool)loaded["ready"],"synthetic model load: "+loaded["error"]);
   Assert(!(bool)Map(Call("Begin",body.Replace("\"policyConfirmed\":true","\"policyConfirmed\":false"),true))["ok"],"policy must be confirmed");
   Assert((bool)Map(Call("Begin",body,true))["ok"],"simulation accepted");var done=Wait();Assert((string)done["stage"]=="completed","simulation failed: "+done["error"]);
   Assert(Convert.ToInt64(done["total"])==6&&Convert.ToInt64(done["processed"])==6,"overlapping roots deduplicate per position and exclude Delet");
   string run=(string)done["runId"];var outputs=((System.Collections.ArrayList)done["outputFiles"]).Cast<object>().ToArray();Assert(outputs.Length==3,"partitioned CSV: 6 rows split at 2");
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
   if(args.Length>3)
   {
    var actual=new {runtimeDirectory=args[3],device="cpu",deviceIndex=0,channels=3,thresholdFlag=true,positions=new[]{new {key="sample",name="SAMPLE",models=new[]{new {id="sample",name="SDK sample",path=Path.Combine(args[3],"NRT_Example_4","example_data","cls_ex_model.net")}}}}};
    Assert((bool)Map(Call("Begin",Json.Serialize(actual),false))["ok"],"real SDK load request accepted");var native=Wait();
    File.WriteAllText(Path.Combine(root,"real-sdk-status.json"),Json.Serialize(native),new UTF8Encoding(false));
    Console.WriteLine("REAL SDK: "+native["stage"]+" | "+native["error"]);
   }
   File.WriteAllText(Path.Combine(root,"assertions.json"),Json.Serialize(new {passed=true,synthetic=true,runId=run,outputs=outputs}),new UTF8Encoding(false));Console.WriteLine("PASS: Neurocle synthetic native-process integration scenarios");
  }
  finally{((IDisposable)Service).Dispose();Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_SLOW",null);Environment.SetEnvironmentVariable("VISIONQC_NEUROCLE_FIXTURE_EXIT",null);}
 }
}
