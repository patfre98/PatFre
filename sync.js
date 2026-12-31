// Anmeldung und Synchronisation mit Supabase
var sb=null,role="",syncing=false,again=false,timer=null;
var EMAIL={Patrick:"patrick@pc-app.example",Carina:"carina@pc-app.example",Besucher:"besucher@pc-app.example"};
var LOCAL=KEYS.concat("hub-v1","sync-base","sync-owner");
try{sb=supabase.createClient(CONFIG.url,CONFIG.key)}catch(e){$("#err").textContent="Bitte zuerst config.js ausfüllen."}
function get(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}
function put(k,v){if(v==null)localStorage.removeItem(k);else localStorage.setItem(k,JSON.stringify(v))}
// gleich, unabhängig von der Reihenfolge der Felder
function norm(x){if(Array.isArray(x))return x.map(norm);if(x&&typeof x==="object"){var o={};Object.keys(x).sort().forEach(function(k){if(x[k]!==undefined)o[k]=norm(x[k])});return o}return x}
function eq(a,b){return JSON.stringify(norm(a==null?null:a))===JSON.stringify(norm(b==null?null:b))}
// Zusammenführen: base = letzter Stand, l = dieses Gerät, r = Server
function merge(b,l,r){
 if(eq(l,b))return r;if(eq(r,b)||eq(l,r))return l;
 if(Array.isArray(l)&&Array.isArray(r)){
  var id=function(x){return x&&typeof x==="object"&&(x.id||x.d||x.n)?String(x.id||x.d||x.n):JSON.stringify(norm(x))};
  var map=function(a){var m={};(a||[]).forEach(function(x){m[id(x)]=x});return m},B=map(b),L=map(l),R=map(r),out=[];
  l.forEach(function(x){var k=id(x);if(k in R)out.push(merge(B[k],x,R[k]));else if(!(k in B)||!eq(x,B[k]))out.push(x)});
  r.forEach(function(x){var k=id(x);if(!(k in L)&&(!(k in B)||!eq(x,B[k])))out.push(x)});
  return out;
 }
 if(l&&r&&typeof l==="object"&&typeof r==="object"){var o={};Object.keys(Object.assign({},l,r)).forEach(function(k){var v=merge(b&&b[k],l[k],r[k]);if(v!==undefined)o[k]=v});return o}
 return b===undefined?r:l;
}
function scopeOf(id){var s=secOf(id);return s==="cb"?"shared":s}
function canWrite(s){return role!=="guest"&&(s==="shared"||s==="food"||s===role)}
function stripFood(f){if(!f)return f;var c=JSON.parse(JSON.stringify(f));delete c.sel;(c.countries||[]).forEach(function(x){delete x.open});return c}
// lokale Daten in einzelne Dokumente "bereich|schlüssel" aufteilen
function collect(){
 var d={},h=get("hub-v1")||data;
 function add(s,k,v){if(v!=null)d[s+"|"+k]=v}
 if(role!=="guest"){
  add("shared","meta",{tiles:h.tiles,pos:h.pos,order:h.order,hidden:h.hidden});
  ["fin","da","trips","by"].forEach(function(k){add("shared",k,h[k])});
  Object.keys(h.sec||{}).forEach(function(k){add(scopeOf("list:"+k),"sec:"+k,h.sec[k])});
  add(scopeOf("sport"),"sport",h.sport);add(scopeOf("sport@C"),"sportC",h.sportC);
  ["shared","patrick","carina"].forEach(function(s){add(s,"log",(h.log||[]).filter(function(l){return scopeOf(l.a)===s}))});
  add("patrick","gift",h.gift);
  add(scopeOf("app:kal"),"kal",get("kalorien-tracker-v1"));add(scopeOf("app:kal@C"),"kalC",get("kalorien-tracker-v1@C"));
  add("shared","rez",get("rezepte-v2"));
 }
 add("food","food",stripFood(get("foodspots-v1")));
 return d;
}
function apply(d){
 var h=get("hub-v1")||data,keys=Object.keys(d).sort(function(a,b){return(d[a]!=null)-(d[b]!=null)});
 var logs=[],hasLog=false;
 keys.forEach(function(sk){
  var s=sk.split("|")[0],k=sk.slice(s.length+1),v=d[sk];
  if(k==="meta"){if(v)Object.assign(h,v)}
  else if(k==="log"){hasLog=true;logs=logs.concat(v||[])}
  else if(k.indexOf("sec:")===0){if(v==null){if(!keys.some(function(o){return o!==sk&&o.slice(o.indexOf("|")+1)===k&&d[o]!=null}))delete h.sec[k.slice(4)]}else h.sec[k.slice(4)]=v}
  else if(k==="kal"){if(v)put("kalorien-tracker-v1",v)}
  else if(k==="kalC"){if(v)put("kalorien-tracker-v1@C",v)}
  else if(k==="rez"){if(v)put("rezepte-v2",v)}
  else if(k==="food"){if(v){var old=get("foodspots-v1")||{},open={};(old.countries||[]).forEach(function(c){open[c.id]=c.open});var f=JSON.parse(JSON.stringify(v));f.sel=old.sel||{c:"wien",v:"b"};(f.countries||[]).forEach(function(c){c.open=!!open[c.id]});put("foodspots-v1",f)}}
  else if(v!=null)h[k]=v;
 });
 if(hasLog)h.log=logs.sort(function(a,b){return b.t-a.t});
 put("hub-v1",h);data=h;fix();
}
function typing(){
 function busy(doc){var a=doc&&doc.activeElement;return!!a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&a.type!=="checkbox"}
 try{return busy(document)||busy(frame.contentDocument)||!sheet.hidden}catch(e){return false}
}
function ok(res){if(res.error)throw res.error;return res.data}
async function push(scope,key,value,ver){
 var t=sb.from("kv");
 if(!ver){var i=await t.insert({scope:scope,key:key,value:value,ver:1});if(i.error)throw i.error;return 1}
 var u=ok(await t.update({value:value,ver:ver+1}).eq("scope",scope).eq("key",key).eq("ver",ver).select("ver"));
 if(!u.length)throw new Error("Konflikt, neuer Versuch folgt");return ver+1;
}
async function photoList(){return new Promise(function(res){photos(function(db){if(!db)return res([]);var q=db.transaction("p").objectStore("p").getAllKeys();q.onsuccess=function(){res(q.result)}})})}
function photoIO(key,val){return new Promise(function(res){photos(function(db){if(!db)return res();var tx=db.transaction("p",val===undefined?"readonly":"readwrite"),st=tx.objectStore("p");if(val===undefined){var q=st.get(key);q.onsuccess=function(){res(q.result)}}else{st.put(val,key);tx.oncomplete=function(){res()}}})})}
async function sync(){
 if(!sb||!role)return;if(syncing){again=true;return}if(typing())return;syncing=true;
 try{
  var base=get("sync-base")||{},index=ok(await sb.from("kv").select("scope,key,ver")),remote={},changed=false;
  index.forEach(function(x){remote[x.scope+"|"+x.key]=x.ver});
  // Fotos und Tickets
  var mine=await photoList();
  for(var sk in remote){var m=sk.match(/^(\w+)\|photo:(.*)$/);if(m&&mine.indexOf(m[2])<0){var row=ok(await sb.from("kv").select("value").eq("scope",m[1]).eq("key","photo:"+m[2]).single());await photoIO(m[2],row.value);changed=true}}
  for(var n=0;n<mine.length;n++){var k=String(mine[n]),s=k.indexOf("ticket-")===0?"shared":"food";if(canWrite(s)&&!remote[s+"|photo:"+k])await push(s,"photo:"+k,await photoIO(mine[n]),0)}
  // Daten
  var loc=collect(),all=Object.keys(Object.assign({},loc,base,remote)).filter(function(x){return x.indexOf("|photo:")<0}),result={};
  // Layout zuerst, weil es bestimmt, wohin die Listen gehören
  all.sort(function(a,b){return(b==="shared|meta")-(a==="shared|meta")});
  for(var j=0;j<all.length;j++){
   var key=all[j],p=key.split("|"),b=base[key],l=loc[key]===undefined?null:loc[key],ver=remote[key]||0,rv=b?b.value:null;
   if(ver&&(!b||b.ver!==ver)){rv=ok(await sb.from("kv").select("value").eq("scope",p[0]).eq("key",p.slice(1).join("|")).single()).value}
   var bv=b?b.value:undefined,val=!ver?l:role==="guest"?rv:merge(bv,l===null&&bv===undefined?undefined:l,rv);
   if(val===undefined)val=rv;
   if(!eq(val,l)){result[key]=val;changed=true}
   if(canWrite(p[0])&&!eq(val,rv)){ver=await push(p[0],p.slice(1).join("|"),val,ver)}
   else if(!ver)continue;
   base[key]={ver:ver,value:val};
  }
  if(typing()){syncing=false;return}
  if(Object.keys(result).length)apply(result);
  put("sync-base",base);
  if(changed)refresh(Object.keys(result).length>0);
  $("#note").textContent="";
 }catch(e){console.error(e);$("#note").textContent="Nicht synchronisiert – wird erneut versucht."}
 syncing=false;if(again){again=false;later()}
}
function refresh(x){
 var r=stack[stack.length-1];if(!x)return;
 if(r.indexOf("app:")===0)open(r.slice(4));else render();
}
function later(){clearTimeout(timer);timer=setTimeout(sync,1200)}
var localSave=save;save=function(){localSave();later()};
window.addEventListener("storage",later);
setInterval(function(){if(!document.hidden)sync()},12000);
document.addEventListener("visibilitychange",function(){if(!document.hidden)sync()});
document.addEventListener("focusout",later);
async function wipe(){
 LOCAL.forEach(function(k){localStorage.removeItem(k)});
 await new Promise(function(res){photos(function(db){if(!db)return res();var tx=db.transaction("p","readwrite");tx.objectStore("p").clear();tx.oncomplete=res})});
 data={tiles:[],items:{}};fix();
}
async function enter(user){
 var prof=ok(await sb.from("profiles").select("role").eq("user_id",user.id).single());
 role=prof.role;who={patrick:"Patrick",carina:"Carina",guest:"Besucher"}[role];
 if(localStorage.getItem("sync-owner")!==null&&localStorage.getItem("sync-owner")!==role)await wipe();
 localStorage.setItem("sync-owner",role);
 $("#note").textContent="Wird geladen …";
 if(document.activeElement)document.activeElement.blur();
 await sync();if($("#note").textContent==="Wird geladen …")$("#note").textContent="";unlock();
}
$("#lf").onsubmit=async function(e){
 e.preventDefault();if(!sb)return;var name=$("input[name=who]:checked").value;$("#err").textContent="";
 try{var u=ok(await sb.auth.signInWithPassword({email:EMAIL[name],password:$("#pw").value}));await enter(u.user)}
 catch(x){$("#err").textContent="Anmeldung nicht möglich. Passwort und Internet prüfen."}
};
$("#lock").onclick=async function(){
 menu.hidden=true;await sync();
 if($("#note").textContent){alertMsg("Noch nicht synchronisiert. Bitte mit Internet erneut abmelden.");return}
 await sb.auth.signOut();await wipe();location.reload();
};
if(sb)sb.auth.getSession().then(function(r){if(r.data.session)enter(r.data.session.user).catch(function(){role=(localStorage.getItem("sync-owner")||"");if(role){who={patrick:"Patrick",carina:"Carina",guest:"Besucher"}[role];unlock()}})});
