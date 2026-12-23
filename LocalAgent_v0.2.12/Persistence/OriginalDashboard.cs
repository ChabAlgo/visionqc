using System;
using System.Collections.Generic;
using System.Data.SQLite;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

namespace VisionQC.LocalAgent.Persistence
{
    // Clients can choose a run, never a database path or a SQL expression.
    internal static class OriginalDashboard
    {
        // Direct results keep their input occurrence. Only derived Crop rows share an origin.
        private const string Identity=@"CASE WHEN trim(coalesce(full_path,''))='' OR coalesce(processed_path,'')='' OR processed_path=full_path
 THEN '#'||image_id ELSE length(coalesce(position_key,''))||':'||coalesce(position_key,'')||'/'||lower(replace(full_path,char(92),'/')) END";
        private const string Base = @"
WITH members AS (
 SELECT i.*, "+Identity+@" AS origin
 FROM images i WHERE run_id=@id AND (@pos='' OR position_key=@pos)
), originals AS (
 SELECT origin,'/'||lower(replace(coalesce(min(full_path),''),char(92),'/')) AS pathkey,min(sequence_no) AS first_seq,
 CASE WHEN sum(CASE WHEN total_result IN ('OK','NG') THEN 0 ELSE 1 END)>0 THEN 'UNKNOWN'
      WHEN max(total_result='NG')=1 THEN 'NG' ELSE 'OK' END AS verdict
 FROM members GROUP BY origin
), filtered AS (
 SELECT * FROM originals WHERE (@verdict='' OR @verdict=verdict)
 AND (@search='' OR instr(substr(pathkey,2),lower(@search))>0)
)";
        private static string S(SQLiteDataReader r,int i) { return r.IsDBNull(i) ? "" : Convert.ToString(r[i],CultureInfo.InvariantCulture); }

        private static SQLiteDataReader VerdictReader(SQLiteCommand cmd)
        {
            cmd.CommandText=Base+@", keyed AS (
 SELECT pathkey,verdict,origin,count(*) OVER(PARTITION BY pathkey) AS n FROM originals
) SELECT CASE WHEN n=1 AND length(pathkey)>1 THEN pathkey ELSE '#'||origin END AS k,verdict
 FROM keyed WHERE origin IN (SELECT origin FROM filtered) ORDER BY k COLLATE BINARY";
            return cmd.ExecuteReader();
        }

        private static object Compare(SQLiteCommand cmd,string history,string baseline)
        {
            // Both result sets are ordered by the same SQLite collation. Only keep two rows in memory.
            var builder=new SQLiteConnectionStringBuilder { DataSource=history, ReadOnly=true, FailIfMissing=true };
            using(var other=new SQLiteConnection(builder.ConnectionString))
            {
                other.Open();
                using(var right=other.CreateCommand())
                {
                    right.CommandTimeout=30;
                    right.CommandText="SELECT count(*) FROM runs WHERE run_id=@id";
                    right.Parameters.AddWithValue("@id",baseline);
                    if(Convert.ToInt32(right.ExecuteScalar())!=1)throw new InvalidDataException("비교 이력을 확인하세요.");
                    right.Parameters.AddWithValue("@verdict","");
                    foreach(var key in new[]{"@pos","@search"})right.Parameters.AddWithValue(key,cmd.Parameters[key].Value);
                    using(var a=VerdictReader(cmd))
                    using(var b=VerdictReader(right))
                    {
                        bool x=a.Read(),y=b.Read();
                        int both=0,onlyA=0,onlyB=0,changed=0,unknown=0;
                        while(x||y)
                        {
                            // Compare UTF-8 bytes to match SQLite BINARY even for supplementary characters.
                            int order=!x?1:!y?-1:ComparePath(S(a,0),S(b,0));
                            if(order<0 || (x && S(a,0).StartsWith("#",StringComparison.Ordinal))) {onlyA++; x=a.Read();}
                            else if(order>0) {onlyB++;y=b.Read();}
                            else
                            {
                                both++;
                                if(S(a,1)=="UNKNOWN"||S(b,1)=="UNKNOWN")unknown++;
                                else if(S(a,1)!=S(b,1))changed++;
                                x=a.Read();y=b.Read();
                            }
                        }
                        return new {ok=true,both,onlyA,onlyB,changed,unknown};
                    }
                }
            }
        }

        private static int ComparePath(string left,string right)
        {
            if(left==right)
            {
                var path=left.Substring(1);
                return path.StartsWith("/",StringComparison.Ordinal) ||
                    (path.Length>=3 && path[1]==':' && path[2]=='/') ? 0 : -1;
            }
            var a=System.Text.Encoding.UTF8.GetBytes(left);
            var b=System.Text.Encoding.UTF8.GetBytes(right);
            for(int i=0;i<Math.Min(a.Length,b.Length);i++)if(a[i]!=b[i])return a[i]-b[i];
            return a.Length-b.Length;
        }

        // RuntimeLogField.Key = path | metric [ | kind ]. Keep in sync with originalLogKey.
        private static bool ValidMetric(string metric)
        {
            return System.Text.RegularExpressions.Regex.IsMatch(metric,
                @"\A(?:count|maxArea|representativeScore|maxScore|meanScore|bestTag|sdk\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)\z");
        }

        private static void ValidateToolPath(SQLiteCommand cmd,string tool,string expected,string expectedKind)
        {
            const string message="동명 툴 또는 경로 누락으로 전체 판정을 연결할 수 없습니다.";
            if(expected.Length==0)expected=tool;
            if(expectedKind!=""&&expectedKind!="green"&&expectedKind!="blue")throw new InvalidDataException(message);
            if(expected.Split('/').Last()!=tool)throw new InvalidDataException(message);
            cmd.CommandText="SELECT count(*) FROM sqlite_master WHERE type='table' AND name='runtime_log'";
            if(Convert.ToInt32(cmd.ExecuteScalar())==0)
            {
                if(expected!=tool||expectedKind!="")throw new InvalidDataException(message);
                return;
            }
            // Validate the entire position before applying verdict, search or pagination.
            cmd.CommandText=@"SELECT m.position_key,coalesce(nullif(m.workspace_key,''),m.workspace_name),
 m.sequence_no,m.full_path,l.payload,t.image_id
 FROM images m LEFT JOIN runtime_log l ON l.run_id=m.run_id AND l.row_no=m.sequence_no
 LEFT JOIN tool_results t ON t.run_id=m.run_id AND t.image_id=m.image_id AND t.tool_name=@tool
 WHERE m.run_id=@id AND (@pos='' OR m.position_key=@pos) AND (l.row_no IS NOT NULL OR t.image_id IS NOT NULL)";
            var json=new JavaScriptSerializer {MaxJsonLength=16000000};
            string position=null,workspace=null;
            bool observed=false,unbound=false;
            string observedKind=null;
            using(var r=cmd.ExecuteReader())
            while(r.Read())
            {
                bool matched=false,hasTool=!r.IsDBNull(5);
                if(!r.IsDBNull(4))
                {
                    var row=json.Deserialize<Dictionary<string,object>>(S(r,4));
                    var values=row["values"] as Dictionary<string,object>;
                    if(values==null || Convert.ToString(row["position"])!=S(r,0) ||
                       Convert.ToInt64(row["ordinal"])!=Convert.ToInt64(r[2]) ||
                       !String.Equals(Convert.ToString(row["sourcePath"]).Replace('\\','/'),S(r,3).Replace('\\','/'),StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException(message);
                    foreach(var key in values.Keys)
                    {
                        var parts=key.Split('|');
                        if((parts.Length!=2&&parts.Length!=3)||!ValidMetric(parts[1])||
                           parts[0].Split('/').Any(x=>System.Text.RegularExpressions.Regex.IsMatch(x,@"\A[\u0009-\u000D\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\z"))||
                           (parts.Length==3&&parts[2]!="green"&&parts[2]!="blue"))
                            throw new InvalidDataException(message);
                        var path=parts[0];
                        if(path.Split('/').Last()!=tool)continue;
                        var kind=parts.Length==3?parts[2]:"";
                        if(path!=expected || (observed&&kind!=observedKind) ||
                           (expectedKind!=""&&kind!=expectedKind))throw new InvalidDataException(message);
                        observedKind=kind;
                        observed=matched=true;
                    }
                }
                if(!matched&&!hasTool)continue;
                if(position!=null&&(position!=S(r,0)||workspace!=S(r,1)))throw new InvalidDataException(message);
                position=S(r,0);workspace=S(r,1);
                if(hasTool&&!matched)unbound=true;
            }
            if((observed&&unbound)||(!observed&&(expected!=tool||expectedKind!="")))throw new InvalidDataException(message);
        }

        private static object Evaluate(SQLiteCommand cmd,string tool,string cut,string expected,string expectedKind)
        {
            double threshold;
            if(!double.TryParse(cut,NumberStyles.Float,CultureInfo.InvariantCulture,out threshold)||double.IsInfinity(threshold)||double.IsNaN(threshold))
                throw new InvalidDataException("숫자 기준을 확인하세요.");
            cmd.Parameters.AddWithValue("@tool",tool);
            cmd.Parameters.AddWithValue("@cut",threshold);
            // A legacy verdict has only a tool name. Never merge it across positions, models or duplicate rows.
            cmd.CommandText=@"SELECT count(*),coalesce(sum(duplicates),0) FROM (
 SELECT m.position_key,coalesce(nullif(m.workspace_key,''),m.workspace_name),count(*)-count(DISTINCT m.image_id) AS duplicates
 FROM images m JOIN tool_results t ON t.run_id=m.run_id AND t.image_id=m.image_id
 WHERE m.run_id=@id AND (@pos='' OR m.position_key=@pos) AND t.tool_name=@tool
 GROUP BY 1,2)";
            using(var r=cmd.ExecuteReader())
            {
                r.Read();
                if(Convert.ToInt64(r[0])>1||Convert.ToInt64(r[1])>0)
                    throw new InvalidDataException("동명 툴을 구분할 수 없습니다. 위치와 모델을 확인하세요.");
            }
            ValidateToolPath(cmd,tool,expected,expectedKind);
            cmd.CommandText=Base+@", judged AS (
 SELECT f.origin,CASE WHEN min(CASE WHEN t.result='OK' OR (t.result='NG' AND t.score IS NOT NULL) THEN 1 ELSE 0 END)=0 THEN 'UNKNOWN'
 WHEN max(CASE WHEN t.result='NG' AND t.score>=@cut THEN 1 ELSE 0 END)=1 THEN 'NG' ELSE 'OK' END AS v
 FROM filtered f JOIN members m ON m.origin=f.origin
 LEFT JOIN tool_results t ON t.run_id=@id AND t.image_id=m.image_id AND t.tool_name=@tool GROUP BY f.origin)
 SELECT count(*),coalesce(sum(v='OK'),0),coalesce(sum(v='NG'),0) FROM judged";
            using(var r=cmd.ExecuteReader())
            {
                r.Read();
                int total=Convert.ToInt32(r[0]),good=Convert.ToInt32(r[1]),ng=Convert.ToInt32(r[2]);
                return new {ok=true,total,good,ng,unknown=total-good-ng};
            }
        }

        private static object Truth(SQLiteCommand cmd,object pairs)
        {
            var labels=pairs as System.Collections.IEnumerable;
            if(labels==null)throw new InvalidDataException("정답 목록을 확인하세요.");
            var known=new Dictionary<string,string>(StringComparer.Ordinal);
            foreach(var raw in labels)
            {
                var pair=raw as System.Collections.IList;
                if(pair==null||pair.Count!=2||!(pair[0] is string)||!(pair[1] is string))throw new InvalidDataException("정답 형식 오류");
                string value=(string)pair[1];
                if(value!="OK"&&value!="NG")throw new InvalidDataException("정답 판정 오류");
                known.Add("/"+(string)pair[0],value);
            }
            int positive=0,negative=0,miss=0,falsePositive=0,total=0;
            using(var reader=VerdictReader(cmd))
                while(reader.Read())
                {
                    total++;
                    string v=S(reader,1),actual;
                    if(v=="UNKNOWN"||!known.TryGetValue(S(reader,0),out actual))continue;
                    if(actual=="OK"){negative++;if(v=="NG")falsePositive++;}
                    else {positive++;if(v=="OK")miss++;}
                }
            return new {ok=true,positive,negative,miss,falsePositive,total};
        }

        internal static object Query(string database, string body, string history, string allowedRun = null)
        {
            if (String.IsNullOrEmpty(database) || !File.Exists(database)) return new { ok=true, runs=new object[0] };
            var request = new JavaScriptSerializer { MaxJsonLength=24*1024*1024 }.Deserialize<Dictionary<string,object>>(body ?? "{}");
            Func<string,string> get = key => request != null && request.ContainsKey(key) ? request[key] as string ?? "" : "";
            var id=get("runId");
            if (allowedRun != null && (allowedRun.Length==0 || (id.Length>0 && id!=allowedRun)))
                return new { ok=true, runs=new object[0] };
            var builder = new SQLiteConnectionStringBuilder { DataSource=database, ReadOnly=true, FailIfMissing=true };
            using (var db=new SQLiteConnection(builder.ConnectionString))
            {
                db.Open();
                using (var cmd=db.CreateCommand())
                {
                    cmd.CommandTimeout=15;
                    cmd.CommandText="PRAGMA temp_store=MEMORY; BEGIN";
                    cmd.ExecuteNonQuery();
                    cmd.Parameters.AddWithValue("@id",id.Length>0?id:allowedRun??"");
                    var runs=new List<object>();
                    cmd.CommandText="SELECT run_id,mode,status,started_at_utc,ended_at_utc,record_count,source_type FROM runs WHERE (@id='' OR run_id=@id) ORDER BY started_at_utc DESC LIMIT 100";
                    using (var r=cmd.ExecuteReader())
                        while(r.Read()) runs.Add(new { id=S(r,0), mode=S(r,1), status=S(r,2), started=S(r,3), ended=S(r,4), records=r[5], source=S(r,6) });
                    if(id.Length==0) return new {ok=true,runs};
                    if(runs.Count==0) throw new InvalidDataException("실행 자료가 없습니다. 목록을 새로 고치세요.");
                    int offset;
                    if(!int.TryParse(get("offset"),out offset) || offset<0) offset=0;
                    cmd.Parameters.AddWithValue("@pos",get("position"));
                    cmd.Parameters.AddWithValue("@search",get("search").Replace('\\','/'));
                    cmd.Parameters.AddWithValue("@verdict",get("verdict"));
                    cmd.Parameters.AddWithValue("@skip",offset);
                    if(get("compare").Length>0)return Compare(cmd,history,get("compare"));
                    if(get("tool").Length>0)return Evaluate(cmd,get("tool"),get("cut"),get("toolPath"),get("toolKind"));
                    if(request.ContainsKey("labels"))return Truth(cmd,request["labels"]);
                    var positions=new List<string>();
                    cmd.CommandText="SELECT DISTINCT position_key FROM images WHERE run_id=@id ORDER BY 1";
                    using(var r=cmd.ExecuteReader()) while(r.Read()) positions.Add(S(r,0));
                    // One index-order scan can serve the common one-row-per-original case.
                    // Duplicated paths (e.g. multiple crops) always take the grouped path.
                    const string from = " FROM images m WHERE m.run_id=@id AND (@pos='' OR m.position_key=@pos)";
                    const string filter = " AND (@search='' OR instr(lower(replace(m.full_path,char(92),'/')),lower(@search))>0) AND (@verdict='' OR @verdict=CASE WHEN m.total_result IN ('OK','NG') THEN m.total_result ELSE 'UNKNOWN' END)";
                    cmd.CommandText="SELECT count(*),count(DISTINCT "+Identity+"),coalesce(sum(total_result='OK'),0),coalesce(sum(total_result='NG'),0)"+from;
                    int total,ok,ng,scope;
                    bool unique;
                    using(var r=cmd.ExecuteReader())
                    {
                        r.Read();scope=Convert.ToInt32(r[1]);unique=scope==Convert.ToInt32(r[0]);
                        total=scope;ok=Convert.ToInt32(r[2]);ng=Convert.ToInt32(r[3]);
                    }
                    if(unique && get("search").Length==0)
                    {
                        var v=get("verdict");
                        if(v.Length!=0)
                        {
                            total=v=="NG"?ng:v=="OK"?ok:v=="UNKNOWN"?scope-ok-ng:0;
                            if(v!="OK")ok=0;
                            if(v!="NG")ng=0;
                        }
                    }
                    else
                    {
                        cmd.CommandText=unique?
                        "SELECT count(*),coalesce(sum(m.total_result='OK'),0),coalesce(sum(m.total_result='NG'),0)"+from+filter:
                        Base+" SELECT count(*),coalesce(sum(verdict='OK'),0),coalesce(sum(verdict='NG'),0) FROM filtered";
                    using(var r=cmd.ExecuteReader())
                    {
                        r.Read();total=Convert.ToInt32(r[0]);ok=Convert.ToInt32(r[1]);ng=Convert.ToInt32(r[2]);
                    }
                    }
                    // Page by original before expanding crops or tool rows. Runtime payload is read once per image.
                    cmd.CommandText="SELECT count(*) FROM sqlite_master WHERE type='table' AND name='runtime_log'";
                    bool logs=Convert.ToInt32(cmd.ExecuteScalar())>0;
                    long payloadBytes=0;
                    var rows=new List<object>();
                    var tools=new Dictionary<long,List<object>>();
                    string projection=@" SELECT m.image_id,m.sequence_no,m.full_path,m.processed_path,m.cell_id,m.position_key,m.total_result,m.judgement,coalesce(nullif(m.workspace_key,''),m.workspace_name),m.source_file_name,
 "+(logs?"(SELECT payload FROM runtime_log l WHERE l.run_id=m.run_id AND l.row_no=m.sequence_no)":"NULL");
                    cmd.CommandText=unique?projection+from+filter+" ORDER BY m.sequence_no,m.image_id LIMIT 100 OFFSET @skip":
                        Base+", page AS (SELECT * FROM filtered ORDER BY first_seq,origin LIMIT 100 OFFSET @skip)"+projection+
                        " FROM page p JOIN members m ON p.origin=m.origin ORDER BY p.first_seq,p.origin,m.sequence_no";
                    using(var r=cmd.ExecuteReader())
                        while(r.Read())
                        {
                            long image=Convert.ToInt64(r[0]);
                            var list=new List<object>();
                            tools.Add(image,list);
                            payloadBytes+=S(r,10).Length;
                            if(payloadBytes>16000000 || rows.Count>=10000)throw new InvalidDataException("상세 결과가 큽니다. 원본 경로나 위치로 좁혀 주세요.");
                            rows.Add(new { seq=r[1],path=S(r,2),processed=S(r,3),cell=S(r,4),position=S(r,5),result=S(r,6),reason=S(r,7),workspace=S(r,8),file=S(r,9),payload=S(r,10),tools=list });
                        }
                    if(tools.Count>0)
                    {
                        // Only integer IDs read in this transaction enter this list.
                        cmd.CommandText="SELECT image_id,tool_name,result,score,overlay_path FROM tool_results WHERE run_id=@id AND image_id IN ("+
                            string.Join(",",tools.Keys.Select(i=>i.ToString(CultureInfo.InvariantCulture)))+") ORDER BY tool_result_id";
                        using(var r=cmd.ExecuteReader())
                            while(r.Read()) tools[Convert.ToInt64(r[0])].Add(new { name=S(r,1),result=S(r,2),score=r.IsDBNull(3)?(double?)null:Convert.ToDouble(r[3]),overlay=S(r,4) });
                    }
                    return new {ok=true,stageKeys=true,run=runs[0],positions,rows,scope,offset,stats=new {total,ok,ng,unknown=total-ok-ng}};
                }
            }
        }
    }
}
