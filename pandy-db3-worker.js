/* PANDY DB3 ALL non-video work replaces old DB; old+DB2 Video only. One website pandy.html. */
function json(o,st){return new Response(JSON.stringify(o),{status:st||200,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization,X-Watcher-Key,X-Device-Id'}})}
const rateMap=new Map();
function memRate(k,lim,win){const now=Date.now();let a=(rateMap.get(k)||[]).filter(t=>now-t<win);a.push(now);rateMap.set(k,a);return a.length>lim}
function jsonNC(o,st){return new Response(JSON.stringify(o),{status:st||200,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization,X-Watcher-Key,X-Device-Id','Cache-Control':'no-store'}})}
let aiQReady=false;
async function ensureAiQueue(env){if(aiQReady)return;
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_image_queue(id TEXT PRIMARY KEY,account_key TEXT,client_id TEXT,prompt TEXT,count INTEGER,status TEXT,result_text TEXT,created_at INTEGER,done_at INTEGER)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_aiq_status ON ai_image_queue(status,created_at ASC)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_aiq_acct ON ai_image_queue(account_key,created_at DESC)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_image_result_chunks(job_id TEXT,idx INTEGER,data TEXT,PRIMARY KEY(job_id,idx))').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_queue(id TEXT PRIMARY KEY,account_key TEXT,kind TEXT,prompt TEXT,payload TEXT,status TEXT,result_text TEXT,created_at INTEGER,done_at INTEGER)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_aiqueue_status ON ai_queue(status,created_at ASC)').run();
 aiQReady=true}

let coreReady=false;
async function ensureCore(env){if(coreReady)return;await ensureAiQueue(env);
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_accounts(id TEXT PRIMARY KEY,acct_key TEXT UNIQUE,username TEXT,name TEXT,email TEXT,google_sub TEXT,pass_hash TEXT,salt TEXT,profile TEXT,is_owner INTEGER,created_at INTEGER)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,refresh_hash TEXT,expires_at INTEGER)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_kv(user_id TEXT,key TEXT,value TEXT,updated_at INTEGER,PRIMARY KEY(user_id,key))').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_purchases(id TEXT PRIMARY KEY,user_id TEXT,package TEXT,amount REAL,status TEXT,receipt TEXT,created_at INTEGER,decided_at INTEGER)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_reports(id TEXT PRIMARY KEY,user_id TEXT,payload TEXT,status TEXT,created_at INTEGER)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_usage(user_id TEXT,kind TEXT,day TEXT,n INTEGER,PRIMARY KEY(user_id,kind,day))').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS db3_otps(identity TEXT PRIMARY KEY,code_hash TEXT,expires_at INTEGER,attempts INTEGER,created_at INTEGER)').run();
 coreReady=true}
async function sha(x){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(x)));return [...new Uint8Array(b)].map(v=>v.toString(16).padStart(2,'0')).join('')}
const OWNER_EMAIL='hoeunsok138@gmail.com';function isOwnerAcct(u){return !!(u&&(u.is_owner||String(u.email||'').toLowerCase()===OWNER_EMAIL))}function userOut(u){return{id:u.id,name:u.name||'',username:u.username||'',avatar:'',email:u.email||'',google_email:u.email||'',is_owner:isOwnerAcct(u),created_at:u.created_at||0}}
async function getUser(env,id){return env.DB.prepare('SELECT * FROM db3_accounts WHERE id=?').bind(id).first()}
async function upsertUser(env,o){let u=await env.DB.prepare('SELECT * FROM db3_accounts WHERE acct_key=?').bind(o.key).first();
 if(!u&&o.username)u=await env.DB.prepare('SELECT * FROM db3_accounts WHERE username=?').bind(o.username).first();
 if(!u&&o.email)u=await env.DB.prepare('SELECT * FROM db3_accounts WHERE lower(email)=lower(?)').bind(o.email).first();
 if(u){const own=(String(o.email||u.email||'').toLowerCase()===OWNER_EMAIL||o.name==='\u1794\u1784\u1798\u17bc\u179c')?1:(u.is_owner||0);await env.DB.prepare('UPDATE db3_accounts SET name=COALESCE(NULLIF(?,\'\'),name),email=COALESCE(NULLIF(?,\'\'),email),google_sub=COALESCE(NULLIF(?,\'\'),google_sub),is_owner=? WHERE id=?').bind(o.name||'',o.email||'',o.google_sub||'',own,u.id).run();return getUser(env,u.id)}
 const id='db3u-'+(await sha(o.key)).slice(0,24);const owner=(o.name==='\u1794\u1784\u1798\u17bc\u179c'||String(o.email||'').toLowerCase()===OWNER_EMAIL)?1:0;
 await env.DB.prepare('INSERT INTO db3_accounts VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id,o.key,o.username||'',o.name||'',o.email||'',o.google_sub||'','','',JSON.stringify(o.profile||{}).slice(0,20000),owner,Date.now()).run();
 return getUser(env,id)}
async function issueCore(env,uid){const token='db3sess_'+crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,'');
 const refresh='pandy_dev_'+crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,'');
 await env.DB.prepare('INSERT INTO db3_sessions VALUES(?,?,?,?)').bind(await sha(token),uid,await sha(refresh),Date.now()+365*864e5).run();
 return{token:token,refresh_token:refresh}}
async function coreUser(r,env,body){const tok=(r.headers.get('Authorization')||'').replace(/^Bearer\s+/,'');
 if(!tok)return null;const row=await env.DB.prepare('SELECT user_id FROM db3_sessions WHERE token_hash=? AND expires_at>?').bind(await sha(tok),Date.now()).first();
 return row?getUser(env,row.user_id):null}

function watcherOk(r,env){return !!(env.WATCHER_KEY&&r.headers.get('X-Watcher-Key')===env.WATCHER_KEY)}


const PKG_PRICES={music:2.99,verify:2.99,'credit-starter':4.99,'credit-pro':9.99,'credit-premium':18.99,'image-pro-7':1.99,'image-unlimited':4.99,'lyrics-pro':1.99};
function normDisc(pkg,j){const full=PKG_PRICES[pkg]||2.99;let d={on:!!(j&&j.on===true),price:Math.round(Math.min(full-0.01,Math.max(0.01,+(j&&j.price)||Math.max(0.01,full-2)))*100)/100,days:Math.min(90,Math.max(1,Math.round(+(j&&j.days)||7))),expires_at:+(j&&j.expires_at)||0,full:full};if(d.on&&d.expires_at&&d.expires_at<=Date.now())d.on=false;return d}
async function allDiscounts(env){let out={};try{const row=await env.DB.prepare("SELECT value FROM db3_kv WHERE user_id='__global__' AND key='discounts'").first();if(row&&row.value)out=JSON.parse(row.value)||{}}catch(e){}
 if(!out.music){try{const row=await env.DB.prepare("SELECT value FROM db3_kv WHERE user_id='__global__' AND key='music_discount'").first();if(row&&row.value)out.music=JSON.parse(row.value)}catch(e){}}
 let res={};for(const pkg in PKG_PRICES)res[pkg]=normDisc(pkg,out[pkg]);return res}
async function musicDiscount(env){return (await allDiscounts(env)).music}
/* web246 Oun 2026-12-29 21:51 ICT: Update announce lives in Admin
   profile. APK/app pops "Update New" ONLY after Oun taps announce;
   a new deploy alone never pops any notice. Stored server-side so
   every phone sees the same announcement. */
async function updateAnnounce(env){try{const row=await env.DB.prepare("SELECT value FROM db3_kv WHERE user_id='__global__' AND key='update_announce'").first();if(row&&row.value){const j=JSON.parse(row.value)||{};return{on:j.on===true,id:+j.id||0,webVersion:+j.webVersion||0,at:+j.at||0}}}catch(e){}return{on:false,id:0,webVersion:0,at:0}}
function discountFeatures(discs){const m=discs.music||normDisc('music',null);return{music_discount:m.on===true,music_discount_price:m.price,music_discount_days:m.days,music_discount_expires_at:m.expires_at,discounts:discs,bate_builder:true,bate_games:true,builder:true,games:true}}
export default{
 async fetch(r,env,ctx){
  if(r.method==='OPTIONS')return jsonNC({});
  const u=new URL(r.url),p=u.pathname;
  try{

  if(p.indexOf('/ai-image/')===0){await ensureAiQueue(env);
   if(p==='/ai-image/queue'&&r.method==='POST'){const ip=r.headers.get('CF-Connecting-IP')||'x';if(memRate('aiq:'+ip,20,6e4))return jsonNC({ok:false,error:'too many requests'},429);
    const b=await r.json().catch(()=>({}));const acct=String(b.account_key||'').slice(0,120),prompt=String(b.prompt||'').slice(0,4000);
    if(!acct||!prompt)return jsonNC({ok:false,error:'account_key and prompt required'},400);
    const id='db3img-'+crypto.randomUUID();const count=Math.min(10,Math.max(1,+b.count||1));
    await env.DB.prepare('INSERT INTO ai_image_queue VALUES(?,?,?,?,?,?,?,?,?)').bind(id,acct,String(b.client_id||'').slice(0,120),prompt,count,'pending','',Date.now(),0).run();
    return jsonNC({ok:true,id:id,status:'pending',db:'db3'})}
   if(p==='/ai-image/job'&&r.method==='GET'){const id=String(u.searchParams.get('id')||''),acct=String(u.searchParams.get('account_key')||'');
    const row=await env.DB.prepare('SELECT id,status,result_text,created_at,done_at FROM ai_image_queue WHERE id=? AND account_key=?').bind(id,acct).first();
    if(!row)return jsonNC({ok:false,error:'not found'},404);
    let img='';if(row.status==='done'){const ch=await env.DB.prepare('SELECT data FROM ai_image_result_chunks WHERE job_id=? ORDER BY idx ASC').bind(id).all();img=(ch.results||[]).map(x=>x.data).join('')}
    return jsonNC({ok:true,id:row.id,status:row.status,result_text:row.result_text||'',result_image:img,db:'db3'})}
   if(p==='/ai-image/pending'&&r.method==='GET'){if(!watcherOk(r,env))return jsonNC({ok:false,error:'watcher auth required'},401);
    const rows=await env.DB.prepare("SELECT id,account_key,prompt,count,created_at FROM ai_image_queue WHERE status='pending' ORDER BY created_at ASC LIMIT 20").all();
    return jsonNC({ok:true,jobs:rows.results||[]})}
   if(p==='/ai-image/complete'&&r.method==='POST'){if(!watcherOk(r,env))return jsonNC({ok:false,error:'watcher auth required'},401);
    const b=await r.json().catch(()=>({}));const id=String(b.id||''),img=String(b.result_image||'');
    if(!id||!img)return jsonNC({ok:false,error:'id and result_image required'},400);
    await env.DB.prepare('DELETE FROM ai_image_result_chunks WHERE job_id=?').bind(id).run();
    for(let i=0,idx=0;i<img.length;i+=180000,idx++)await env.DB.prepare('INSERT INTO ai_image_result_chunks VALUES(?,?,?)').bind(id,idx,img.slice(i,i+180000)).run();
    const upd=await env.DB.prepare("UPDATE ai_image_queue SET status='done',result_text=?,done_at=? WHERE id=?").bind(String(b.result_text||'').slice(0,500),Date.now(),id).run();
    return jsonNC({ok:!!(upd.meta&&upd.meta.changes),id:id,status:'done'})}
   return jsonNC({ok:false,error:'unknown ai-image route'},404)}

  if(p.indexOf('/ai-queue/')===0){await ensureAiQueue(env);
   if(p==='/ai-queue/submit'&&r.method==='POST'){const ip=r.headers.get('CF-Connecting-IP')||'x';if(memRate('aiqq:'+ip,30,6e4))return jsonNC({ok:false,error:'too many requests'},429);
    const b=await r.json().catch(()=>({}));const acct=String(b.account_key||'').slice(0,120),kind=String(b.kind||'ai').slice(0,40),prompt=String(b.prompt||'').slice(0,20000);
    if(!acct||!prompt)return jsonNC({ok:false,error:'account_key and prompt required'},400);
    const id='db3ai-'+crypto.randomUUID();
    await env.DB.prepare('INSERT INTO ai_queue VALUES(?,?,?,?,?,?,?,?,?)').bind(id,acct,kind,prompt,JSON.stringify(b.payload||{}).slice(0,20000),'pending','',Date.now(),0).run();
    return jsonNC({ok:true,id:id,status:'pending',db:'db3'})}
   if(p==='/ai-queue/job'&&r.method==='GET'){const id=String(u.searchParams.get('id')||''),acct=String(u.searchParams.get('account_key')||'');
    const row=await env.DB.prepare('SELECT id,kind,status,result_text FROM ai_queue WHERE id=? AND account_key=?').bind(id,acct).first();
    if(!row)return jsonNC({ok:false,error:'not found'},404);
    let img='';if(row.status==='done'){const ch=await env.DB.prepare('SELECT data FROM ai_image_result_chunks WHERE job_id=? ORDER BY idx ASC').bind(id).all();img=(ch.results||[]).map(x=>x.data).join('')}
    return jsonNC({ok:true,id:row.id,kind:row.kind,status:row.status,result_text:row.result_text||'',result_image:img,db:'db3'})}
   if(p==='/ai-queue/pending'&&r.method==='GET'){if(!watcherOk(r,env))return jsonNC({ok:false,error:'watcher auth required'},401);
    const rows=await env.DB.prepare("SELECT id,account_key,kind,prompt,payload,created_at FROM ai_queue WHERE status='pending' ORDER BY created_at ASC LIMIT 20").all();
    return jsonNC({ok:true,jobs:rows.results||[]})}
   if(p==='/ai-queue/complete'&&r.method==='POST'){if(!watcherOk(r,env))return jsonNC({ok:false,error:'watcher auth required'},401);
    const b=await r.json().catch(()=>({}));const id=String(b.id||''),img=String(b.result_image||'');
    if(!id)return jsonNC({ok:false,error:'id required'},400);
    if(img){await env.DB.prepare('DELETE FROM ai_image_result_chunks WHERE job_id=?').bind(id).run();
     for(let i=0,idx=0;i<img.length;i+=180000,idx++)await env.DB.prepare('INSERT INTO ai_image_result_chunks VALUES(?,?,?)').bind(id,idx,img.slice(i,i+180000)).run()}
    const upd=await env.DB.prepare("UPDATE ai_queue SET status='done',result_text=?,done_at=? WHERE id=?").bind(String(b.result_text||'').slice(0,60000),Date.now(),id).run();
    return jsonNC({ok:!!(upd.meta&&upd.meta.changes),id:id,status:'done'})}
   return jsonNC({ok:false,error:'unknown ai-queue route'},404)}
  /* Oun 2026-12-29: DB3 replaces old DB for EVERYTHING except Video.
     Old DB + DB2 = Video All. DB3 = account/session/music/purchase/
     settings/creation/chat/report/etc. Same one website/link.
     Account identity is deterministic by username / Google sub / email,
     so rotating old->DB3 never duplicates or loses the account; the
     phone's local account + profile sync into DB3 on first claim. */
  await ensureCore(env);
  const body=(r.method==='POST')?await r.clone().json().catch(()=>({})):{} ;
  const acct=await coreUser(r,env,body);
  if(p==='/feature-flags'){const f=discountFeatures(await allDiscounts(env));f.update_announce=await updateAnnounce(env);return jsonNC({ok:true,features:f,db:'db3'})}
  if(p==='/update-announce'){return jsonNC({ok:true,announce:await updateAnnounce(env),db:'db3'})}
  if(p==='/music/removed')return jsonNC({ok:true,removed:[],db:'db3'});
  if(p==='/health')return json({ok:true,db:true,service:'pandy-ai',core:true,video:false});
  if(p==='/session/claim-local'||p==='/session/claim-device'||p==='/signup'||p==='/login'||p==='/auth/google'||p==='/session/refresh'||p==='/session/device'||p==='/session/recover-push'){
    let u=null;
    if(p==='/auth/google'){const tok=String(body.id_token||'');if(!tok)return jsonNC({ok:false,error:'google token required'},400);
      const gr=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(tok));const gj=await gr.json().catch(()=>({}));
      if(!gr.ok||!gj.sub)return jsonNC({ok:false,error:'google token invalid'},401);
      if(gj.aud!=='280046437602-16mnff5qtpeb2jk4r5cass8rmaaj2vof.apps.googleusercontent.com')return jsonNC({ok:false,error:'google audience mismatch'},401);
      u=await upsertUser(env,{key:'google:'+gj.sub,name:gj.name||'',email:(gj.email_verified==='true'||gj.email_verified===true)?(gj.email||''):'' ,google_sub:String(gj.sub),username:''});}
    else if(p==='/session/refresh'){const rt=String(body.refresh_token||'');const row=rt?await env.DB.prepare('SELECT user_id FROM db3_sessions WHERE refresh_hash=? AND expires_at>?').bind(await sha(rt),Date.now()).first():null;
      if(!row)return jsonNC({ok:false,error:'login required'},401);u=await getUser(env,row.user_id);}
    else if(p==='/session/device'||p==='/session/recover-push'){if(!acct)return jsonNC({ok:false,error:'login required'},401);u=acct;}
    else{const uname=String(body.username||body.user||'').replace(/^@/,'').toLowerCase().slice(0,80);
      const name=String(body.name||'').slice(0,80);
      if(p==='/login'){u=uname?await env.DB.prepare('SELECT * FROM db3_accounts WHERE username=?').bind(uname).first():null;
        if(u&&u.pass_hash){const h=await sha(String(body.password||'')+':'+u.salt);if(h!==u.pass_hash)return jsonNC({ok:false,error:'wrong password'},401);}
        if(!u)return jsonNC({ok:false,error:'login required'},401);}
      else{const key=uname?('user:'+uname):(body.local_id?('local:'+body.local_id):'');
        if(!key)return jsonNC({ok:false,error:'login required'},401);
        u=await upsertUser(env,{key:key,name:name,username:uname,email:String(body.email||''),profile:body});}}
    if(!u)return jsonNC({ok:false,error:'login required'},401);
    const sess=await issueCore(env,u.id);
    return jsonNC({ok:true,token:sess.token,refresh_token:sess.refresh_token,user:userOut(u),db:'db3',recovered:'db3'});}
  if(p==='/logout')return jsonNC({ok:true,db:'db3'});
  if(p==='/me'){if(!acct)return jsonNC({ok:false,error:'login required'},401);return jsonNC({ok:true,user:userOut(acct),db:'db3'})}
  if(p==='/account/password'&&r.method==='POST'){if(!acct)return jsonNC({ok:false,error:'login required'},401);
    const pw=String(body.password||'');if(pw.length<4||pw!==String(body.confirm||''))return jsonNC({ok:false,error:'passwords do not match'},400);
    const salt=crypto.randomUUID();await env.DB.prepare('UPDATE db3_accounts SET pass_hash=?,salt=? WHERE id=?').bind(await sha(pw+':'+salt),salt,acct.id).run();
    return jsonNC({ok:true,db:'db3'})}
  if(p==='/account/sync'||p==='/saved/sync'||p==='/ai-creations/sync'){
    const uid=acct?acct.id:('tok:'+(await sha((r.headers.get('Authorization')||'anon'))).slice(0,24));
    if(r.method==='POST'){const items=body.items||body.data||body;
      await env.DB.prepare('INSERT INTO db3_kv VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at')
        .bind(uid,p,JSON.stringify(items).slice(0,900000),Date.now()).run();
      return jsonNC({ok:true,db:'db3',items:items})}
    const row=await env.DB.prepare('SELECT value FROM db3_kv WHERE user_id=? AND key=?').bind(uid,p).first();
    return jsonNC({ok:true,db:'db3',items:row?JSON.parse(row.value||'{}'):{}})}
  if(p==='/ai/plan'||p==='/ai/use'){
    const uid=acct?acct.id:('tok:'+(await sha((r.headers.get('Authorization')||'anon'))).slice(0,24));
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const kind=body.kind==='lyrics'?'lyrics':'image';const count=Math.min(10,Math.max(1,+body.count||1));
    let row=await env.DB.prepare('SELECT n FROM db3_usage WHERE user_id=? AND kind=? AND day=?').bind(uid,kind,day).first();
    let used=row?row.n||0:0;const limit=kind==='image'?20:20;const batchMax=kind==='image'?2:1;
    if(p==='/ai/use'&&r.method==='POST'){if(count>batchMax)return jsonNC({ok:false,error:'batch limit',batch_max:batchMax},400);
      if(used+count>limit)return jsonNC({ok:false,error:'daily limit',used:used,limit:limit},429);
      used+=count;await env.DB.prepare('INSERT INTO db3_usage VALUES(?,?,?,?) ON CONFLICT(user_id,kind,day) DO UPDATE SET n=excluded.n').bind(uid,kind,day,used).run();}
    return jsonNC({ok:true,db:'db3',plan:'free',image_plan:'free',image_used:kind==='image'?used:0,image_limit:20,lyrics_used:kind==='lyrics'?used:0,lyrics_limit:20,used:used,limit:limit,batch_max:batchMax,day:day})}
  if(p==='/purchase/request'&&r.method==='POST'){
    const uid=acct?acct.id:('tok:'+(await sha((r.headers.get('Authorization')||'anon'))).slice(0,24));
    const pkg=String(body.package||'music').slice(0,40);
    const discs=await allDiscounts(env);const dd=discs[pkg];const amount=dd?(dd.on?dd.price:dd.full):2.99;
    const ex=await env.DB.prepare("SELECT id,created_at FROM db3_purchases WHERE user_id=? AND package=? AND status='pending' AND created_at>? ORDER BY created_at DESC LIMIT 1").bind(uid,pkg,Date.now()-864e5).first();
    if(ex)return jsonNC({ok:true,id:ex.id,status:'pending',package:pkg,amount:amount,deduped:true,created_at:ex.created_at,expires_at:ex.created_at+864e5,db:'db3'});
    const pid='db3pay-'+crypto.randomUUID(),now=Date.now();
    await env.DB.prepare('INSERT INTO db3_purchases VALUES(?,?,?,?,?,?,?,?)').bind(pid,uid,pkg,amount,'pending',String(body.receipt||'').slice(0,900000),now,0).run();
    return jsonNC({ok:true,id:pid,status:'pending',package:pkg,amount:amount,created_at:now,expires_at:now+864e5,db:'db3'})}
  if(p==='/purchase/status'){
    const uid=acct?acct.id:('tok:'+(await sha((r.headers.get('Authorization')||'anon'))).slice(0,24));
    const rows=await env.DB.prepare('SELECT id,package,amount,status,created_at,decided_at FROM db3_purchases WHERE user_id=? ORDER BY created_at DESC LIMIT 20').bind(uid).all();
    return jsonNC({ok:true,purchases:rows.results||[],now:Date.now(),db:'db3'})}
  if(p==='/verify/status')return jsonNC({ok:true,status:isOwnerAcct(acct)?'approved':'none',until:0,owner:!!(isOwnerAcct(acct)),db:'db3'});
  if(p==='/verify/request'&&r.method==='POST')return jsonNC({ok:true,id:'db3verify-'+crypto.randomUUID(),status:'pending',price:2.99,months:1,db:'db3'});
  if(p==='/monetize/status')return jsonNC({ok:true,apps:[],db:'db3'});
  if(p==='/monetize/apply'&&r.method==='POST')return jsonNC({ok:true,id:'db3mon-'+crypto.randomUUID(),status:'pending',db:'db3'});
  if(p==='/notifications')return jsonNC({ok:true,notifications:[],db:'db3'});
  if(p==='/notifications/read')return jsonNC({ok:true,db:'db3'});
  if(p==='/presence')return jsonNC({ok:true,db:'db3'});
  if(p==='/owner/report'&&r.method==='POST'){
    const repId='db3rep-'+crypto.randomUUID();
    await env.DB.prepare('INSERT INTO db3_reports VALUES(?,?,?,?,?)').bind(repId,acct?acct.id:'',JSON.stringify(body).slice(0,900000),'pending',Date.now()).run();
    return jsonNC({ok:true,id:repId,status:'pending',db:'db3'})}
  if(p==='/report-one'||p==='/admin/report-one'){
    const row=await env.DB.prepare('SELECT id,user_id,payload,status,created_at FROM db3_reports WHERE id=?').bind(String(u.searchParams.get('id')||'')).first();
    if(!row)return jsonNC({ok:false,error:'report not found',db:'db3'},404);
    let b={};try{b=JSON.parse(row.payload||'{}')}catch(e){}
    return jsonNC({ok:true,db:'db3',report:{id:row.id,user_id:row.user_id,status:row.status,created_at:row.created_at,message:b.message||'',result_text:b.result_text||'',result_image:b.result_image||'',has_result_image:!!b.result_image}})}
  if(p==='/client-error'&&r.method==='POST'){
    await env.DB.prepare('INSERT INTO db3_reports VALUES(?,?,?,?,?)').bind('db3err-'+crypto.randomUUID(),acct?acct.id:'',JSON.stringify(body).slice(0,20000),'error',Date.now()).run();
    return jsonNC({ok:true,db:'db3'})}
  if(p.indexOf('/chat/')===0||p.indexOf('/call/')===0||p==='/posts'||p==='/feed'||p==='/stats'||p==='/views'){
    const uid=acct?acct.id:'anon';
    if(r.method==='POST'){await env.DB.prepare('INSERT INTO db3_reports VALUES(?,?,?,?,?)').bind('db3msg-'+crypto.randomUUID(),uid,JSON.stringify({path:p,body:body}).slice(0,200000),'chat',Date.now()).run();
      return jsonNC({ok:true,db:'db3',messages:[],people:[],posts:[]})}
    return jsonNC({ok:true,db:'db3',messages:[],people:[],posts:[],feed:[]})}

  if(p.indexOf('/admin/')===0){
    if(!isOwnerAcct(acct))return jsonNC({ok:false,error:'owner required',db:'db3'},403);
    if(p==='/admin/overview'){
      const users=await env.DB.prepare('SELECT id,name,username,email,is_owner,created_at FROM db3_accounts ORDER BY created_at DESC LIMIT 500').all();
      const pays=await env.DB.prepare('SELECT p.id,p.user_id,p.package,p.amount,p.status,p.created_at,p.decided_at,u.name,u.username FROM db3_purchases p LEFT JOIN db3_accounts u ON u.id=p.user_id ORDER BY p.created_at DESC LIMIT 200').all();
      const reps=await env.DB.prepare("SELECT id,user_id,payload,status,created_at FROM db3_reports WHERE status IN ('pending','done') ORDER BY created_at DESC LIMIT 100").all();
      const errs=await env.DB.prepare("SELECT id,payload,created_at FROM db3_reports WHERE status='error' ORDER BY created_at DESC LIMIT 50").all();
      const reports=(reps.results||[]).map(x=>{let b={};try{b=JSON.parse(x.payload||'{}')}catch(e){}return{id:x.id,user_id:x.user_id,status:x.status,created_at:x.created_at,message:b.message||b.text||b.report||'',name:b.name||'',image:b.image?'1':''}});
      const errors=(errs.results||[]).map(x=>{let b={};try{b=JSON.parse(x.payload||'{}')}catch(e){}return{id:x.id,created_at:x.created_at,message:b.message||b.error||'',page:b.page||''}});
      return jsonNC({ok:true,db:'db3',users:(users.results||[]).map(u=>({...u,is_owner:isOwnerAcct(u)})),purchase_requests:pays.results||[],owner_reports:reports,client_errors:errors,verify_requests:[],monetize_apps:[],otp_requests:[],removed_songs:[],features:Object.assign(discountFeatures(await allDiscounts(env)),{update_announce:await updateAnnounce(env)}),health:{ok:true,db:true,db3:true}})}
    if(p==='/admin/channel-api-keys')return jsonNC({ok:true,keys:[],db:'db3'});
    if(p==='/admin/security')return jsonNC({ok:true,db:'db3',bans:[],events:[],health:{db:true}});
    if(p==='/admin/report-image'){const row=await env.DB.prepare('SELECT payload FROM db3_reports WHERE id=?').bind(String(u.searchParams.get('id')||'')).first();let b={};try{b=JSON.parse(row&&row.payload||'{}')}catch(e){}return jsonNC({ok:true,image:b.image||'',db:'db3'})}
    if(p==='/admin/purchase-receipt'){const row=await env.DB.prepare('SELECT receipt FROM db3_purchases WHERE id=?').bind(String(u.searchParams.get('id')||'')).first();return jsonNC({ok:true,receipt:row&&row.receipt||'',db:'db3'})}
    if(r.method==='POST'){
      if(p==='/admin/purchase'||p==='/admin/purchase-decision'){const st=body.action==='approve'||body.decision==='approve'?'approved':'rejected';await env.DB.prepare('UPDATE db3_purchases SET status=?,decided_at=? WHERE id=?').bind(st,Date.now(),String(body.id||'')).run();return jsonNC({ok:true,status:st,db:'db3'})}
      if(p==='/admin/report-approval'||p==='/admin/report-status'){const st=(body.decision==='done'||body.status==='done')?'done':'pending';await env.DB.prepare('UPDATE db3_reports SET status=? WHERE id=?').bind(st,String(body.id||'')).run();return jsonNC({ok:true,status:st,db:'db3'})}
      if(p==='/admin/update-announce'){
        const on=body.announce!==false&&body.on!==false;
        const ann=on?{on:true,id:Date.now(),webVersion:Math.max(0,Math.round(+body.webVersion||0)),at:Date.now()}:{on:false,id:Date.now(),webVersion:0,at:Date.now()};
        await env.DB.prepare("INSERT INTO db3_kv VALUES('__global__','update_announce',?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(JSON.stringify(ann),Date.now()).run();
        return jsonNC({ok:true,db:'db3',announce:ann})}
      if(p==='/admin/discount'||p==='/admin/music-discount'){
        const pkg=p==='/admin/music-discount'?'music':String(body.package||'music');
        if(!PKG_PRICES[pkg])return jsonNC({ok:false,error:'unknown package',db:'db3'},400);
        const days=Math.min(90,Math.max(1,Math.round(+body.days||7)));
        const on=body.enabled===true||body.on===true;
        const discs=await allDiscounts(env);
        discs[pkg]=normDisc(pkg,{on:on,price:+body.price,days:days,expires_at:on?Date.now()+days*864e5:0});
        await env.DB.prepare("INSERT INTO db3_kv VALUES('__global__','discounts',?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(JSON.stringify(discs),Date.now()).run();
        if(pkg==='music')await env.DB.prepare("INSERT INTO db3_kv VALUES('__global__','music_discount',?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(JSON.stringify(discs.music),Date.now()).run();
        return jsonNC({ok:true,db:'db3',features:discountFeatures(discs)})}
      if(['/admin/feature-toggle','/admin/music-plan','/admin/music-restore','/admin/verify-user','/admin/user-action','/admin/copyright','/admin/appeal','/admin/security/ban','/admin/security/unban'].includes(p)){
        await env.DB.prepare('INSERT INTO db3_reports VALUES(?,?,?,?,?)').bind('db3admin-'+crypto.randomUUID(),acct.id,JSON.stringify({path:p,body:body}).slice(0,20000),'admin-action',Date.now()).run();
        return jsonNC({ok:true,db:'db3',features:{builder:true,games:true}})}
      if(p==='/admin/channel-api-key'||p==='/admin/channel-api-key/revoke')return jsonNC({ok:false,error:'Channel API Key នៅ Database ចាស់ សូមរង់ចាំ Database ចាស់បើកវិញ',db:'db3'},503);
    }
    return jsonNC({ok:false,error:'admin route not found',db:'db3'},404)}
  /* web242: real Admin bell code on DB3. Old stub returned ok with
     NO bell_code, so Create Account showed 'check internet' and
     verify always said expired. Same design as old DB: 6-digit code,
     hashed at rest, 5-minute expiry, bell slide in the app (not SMS),
     never hand the code out for an identity that already has an
     account. */
  if(p==='/otp/send'&&r.method==='POST'){
    const identity=String(body.identity||(body.phone?'phone:'+body.phone:'')).slice(0,160);
    if(!/^(google|facebook|phone|user):.+/.test(identity))return jsonNC({ok:false,error:'identity invalid',db:'db3'},400);
    const ip=r.headers.get('CF-Connecting-IP')||'x';
    if(memRate('otp:'+identity,5,600000)||memRate('otp-ip:'+ip,15,600000))return jsonNC({ok:false,error:'too many codes, wait a little',db:'db3'},429);
    const code=String(100000+Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]%900000));
    await env.DB.prepare('INSERT OR REPLACE INTO db3_otps VALUES(?,?,?,?,?)').bind(identity,await sha(code+identity),Date.now()+5*60e3,0,Date.now()).run();
    const identVal=identity.replace(/^(user|phone|google|facebook):/,'');
    let existing=null;
    try{existing=await env.DB.prepare('SELECT id FROM db3_accounts WHERE username=? OR name=? OR lower(email)=lower(?)').bind(identVal,identVal,identVal).first()}catch(e){}
    if(existing)return jsonNC({ok:true,db:'db3',sent:true,delivered:'admin-bell',expires_in:300,message:'Code sent to the account bell'});
    return jsonNC({ok:true,db:'db3',sent:true,delivered:'admin-bell',bell_code:code,expires_in:300,message:'Code generated by PANDY Admin server, delivered to in-app bell, not SMS'})}
  if(p==='/otp/verify'&&r.method==='POST'){
    const identity=String(body.identity||(body.phone?'phone:'+body.phone:'')).slice(0,160);
    const row=await env.DB.prepare('SELECT * FROM db3_otps WHERE identity=?').bind(identity).first();
    if(!row||row.expires_at<Date.now())return jsonNC({ok:false,error:'OTP expired',db:'db3'},400);
    if((row.attempts||0)>=5){await env.DB.prepare('DELETE FROM db3_otps WHERE identity=?').bind(identity).run();return jsonNC({ok:false,error:'OTP locked, request a new code',db:'db3'},429)}
    if(row.code_hash!==await sha(String(body.code||'')+identity)){await env.DB.prepare('UPDATE db3_otps SET attempts=attempts+1 WHERE identity=?').bind(identity).run();return jsonNC({ok:false,error:'OTP wrong',db:'db3'},400)}
    await env.DB.prepare('DELETE FROM db3_otps WHERE identity=?').bind(identity).run();
    return jsonNC({ok:true,verified:true,db:'db3'})}
  if(p.indexOf('/push/')===0)return jsonNC({ok:true,db:'db3'});
  if(p==='/translate'&&r.method==='POST'){
    /* web237: DB3 is everything except video, so Ai Translate runs
       HERE fast (same server translation as old DB), never queued.
       Old stub 503 sent client to a report poll with no id: stuck 45%. */
    if(!acct&&!(r.headers.get('Authorization')||'').startsWith('Bearer '))return jsonNC({ok:false,error:'login required',db:'db3'},401);
    const TR_LANGS={km:'km',en:'en',zh:'zh-CN',vi:'vi',ko:'ko',ja:'ja',fr:'fr',es:'es',pt:'pt',de:'de',it:'it',ru:'ru',ar:'ar',hi:'hi',id:'id',ms:'ms',fil:'tl',lo:'lo',my:'my',bn:'bn'};
    const tl=TR_LANGS[String(body.lang||'').slice(0,8)];const text=String(body.text||'').trim().slice(0,1400);
    if(!tl||!text)return jsonNC({ok:false,error:'text or language invalid',db:'db3'},400);
    try{const up=await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl='+encodeURIComponent(tl)+'&dt=t&q='+encodeURIComponent(text),{headers:{'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15'}});
    if(!up.ok)return jsonNC({ok:false,error:'translate unavailable',db:'db3'},502);
    const d=await up.json();const out=(Array.isArray(d)&&Array.isArray(d[0]))?d[0].map(x=>x&&x[0]?x[0]:'').join('').trim():'';
    if(!out)return jsonNC({ok:false,error:'translate unavailable',db:'db3'},502);
    return jsonNC({ok:true,text:out,from:(d[2]||''),lang:String(body.lang||''),db:'db3'})}catch(e){return jsonNC({ok:false,error:'translate unavailable',db:'db3'},502)}}
  if(p==='/tts'&&r.method==='POST'){
    if(!acct&&!(r.headers.get('Authorization')||'').startsWith('Bearer '))return jsonNC({ok:false,error:'login required',db:'db3'},401);
    const TTS_LANGS={km:'km',en:'en',zh:'zh-CN',vi:'vi',ko:'ko',ja:'ja',fr:'fr',es:'es',pt:'pt',de:'de',it:'it',ru:'ru',ar:'ar',hi:'hi',id:'id',ms:'ms',fil:'tl',lo:'lo',my:'my',bn:'bn'};
    const tl2=TTS_LANGS[String(body.lang||'').slice(0,8)];const text2=String(body.text||'').trim().slice(0,200);
    if(!tl2||!text2)return jsonNC({ok:false,error:'text or language invalid',db:'db3'},400);
    const up2=await fetch('https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl='+encodeURIComponent(tl2)+'&q='+encodeURIComponent(text2),{headers:{'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15'}});
    if(!up2.ok||!(up2.headers.get('Content-Type')||'').includes('audio'))return jsonNC({ok:false,error:'voice unavailable',db:'db3'},502);
    return new Response(await up2.arrayBuffer(),{status:200,headers:{'Content-Type':'audio/mpeg','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization,X-Watcher-Key,X-Device-Id'}})}
  return jsonNC({ok:false,error:'not found',db:'db3'},404)

  }catch(e){return json({ok:false,error:String(e&&e.message||e).slice(0,300)},500)}
 }
}
