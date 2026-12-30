/* PANDY Database 4 (Oun 2026-12-30 web274): DB3+DB4 = all website work
   except video. DB4 = creation queue + chat/call/presence/push/
   notifications/stats/views/feed/posts/channel/dub/CV/voice.
   DB3<->DB4 rotate back/forth (web285): either serves non-video work while other limited; announce dual-written.
   DB1+DB2 = video pulling daily only (410 here, no video cron).
   One website/link behind scenes, fixed assignment, no rotate.
   Merged from primary worker + DB4 creation worker; identity bridge
   maps DB3 tokens onto copied users rows. */
const enc=new TextEncoder();
async function hash(s){const b=await crypto.subtle.digest('SHA-256',enc.encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
const id=()=>crypto.randomUUID();
let reqOrigin='';
const json=(d,s=200)=>{const okOrigin=/^https:\/\/(movai-78r6\.onrender\.com|pandy\.[a-z0-9-]+\.workers\.dev|hoeunsok138\.github\.io)$/.test(reqOrigin)||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(reqOrigin);const h={'Content-Type':'application/json','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()','Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key,X-Device-Id,X-Watcher-Key','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Vary':'Origin'};if(okOrigin)h['Access-Control-Allow-Origin']=reqOrigin;return new Response(JSON.stringify(d),{status:s,headers:h})};
async function body(r){try{return await r.json()}catch{return{}}}
/* web274 identity bridge (Oun 2026-12-30): DB3 owns account/admin,
   DB4 owns chat/call/push/notifications/presence/creation. A DB3
   session token (db3_...) is verified against DB3 /me (cached ~5min
   in-isolate) and mapped by owner-email / account-link email /
   username onto the copied users row, so chat/push/notification
   user_ids stay the same primary UUIDs. A DB3-only account gets a
   stable mirror row (id = its db3u- id). Primary sessions copied
   from DB1 also work directly. Fixed, no rotate, never DB1. */
const DB3_BASE='https://pandy-ai.skhoeun75.workers.dev';
const OWNER_EMAIL='hoeunsok138@gmail.com';
const db3AuthCache=new Map();
async function db3MirrorUser(env,du){
 const email=String(du.email||du.google_email||'').toLowerCase();
 const username=String(du.username||'').slice(0,80);
 let row=null;
 if(email===OWNER_EMAIL){try{row=await env.DB.prepare('SELECT users.id FROM owners JOIN users ON users.id=owners.user_id LIMIT 1').first()}catch(e){}}
 if(!row&&email){try{row=await env.DB.prepare('SELECT user_id AS id FROM account_links WHERE lower(email)=? LIMIT 1').bind(email).first()}catch(e){}}
 if(!row&&username){try{row=await env.DB.prepare('SELECT id FROM users WHERE lower(username)=lower(?) LIMIT 1').bind(username).first()}catch(e){}}
 if(!row&&du.id){try{row=await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(String(du.id)).first()}catch(e){}}
 if(!row){
  const nid=String(du.id||('db3u-'+crypto.randomUUID())).slice(0,80);
  let uname=username||('pandy'+nid.slice(-6));
  try{const taken=await env.DB.prepare('SELECT id FROM users WHERE lower(username)=lower(?)').bind(uname).first();if(taken)uname=(uname+'_'+nid.slice(-6)).slice(0,80)}catch(e){}
  const av=String(du.avatar||''); 
  await env.DB.prepare('INSERT OR IGNORE INTO users(id,name,username,phone,pass_hash,salt,avatar,location,dob,interests,created_at,banned) VALUES(?,?,?,NULL,?,?,?,?,?,?,?,0)')
   .bind(nid,String(du.name||uname).slice(0,120),uname,'','',av.length<=700000?av:'','','','[]',Number(du.created_at)||Date.now()).run();
  row={id:nid};
 }
 if(email===OWNER_EMAIL){try{await env.DB.prepare('INSERT OR IGNORE INTO owners(user_id,created_at) VALUES(?,?)').bind(row.id,Date.now()).run()}catch(e){}}
 return row.id;
}
async function authToken(env,t){
 if(!t)return null;
 const now=Date.now();const th=await hash(t);
 try{
  const s=await env.DB.prepare('SELECT user_id,expires_at FROM sessions WHERE (token=? OR token=?) AND expires_at>?').bind(th,t,now).first();
  if(s){
   if(s.expires_at<now+150*864e5){try{await env.DB.prepare('UPDATE sessions SET expires_at=? WHERE token=? OR token=?').bind(now+180*864e5,th,t).run()}catch(e){}}
   return s.user_id;
  }
 }catch(e){}
 if(!t.startsWith('db3_'))return null;
 const hit=db3AuthCache.get(th);
 if(hit&&hit.exp>now)return hit.uid;
 try{
  const r=await fetch(DB3_BASE+'/me',{headers:{Authorization:'Bearer '+t},signal:(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)?AbortSignal.timeout(6000):undefined});
  if(!r.ok){db3AuthCache.set(th,{uid:null,exp:now+60000});return null}
  const d=await r.json().catch(()=>null);
  if(!d||!d.ok||!d.user){db3AuthCache.set(th,{uid:null,exp:now+60000});return null}
  const uid=await db3MirrorUser(env,d.user);
  if(db3AuthCache.size>2000)db3AuthCache.clear();
  db3AuthCache.set(th,{uid,exp:now+300000});
  return uid;
 }catch(e){return hit?hit.uid:null}
}
async function auth(r,env){const t=(r.headers.get('Authorization')||'').replace('Bearer ','');return authToken(env,t)}

/* ---- PANDY Security (Oun 2026-12-28): hack attempts are logged for Admin
   and clear attacks (script/SQL injection, Admin probing, brute force)
   disable the IP + device + account. Normal opening/searching the link
   is never blocked. The owner account is always exempt so Oun can never
   be locked out. A ban blocks this site/API only - it cannot cut the
   attacker's internet, and a VPN can change an IP, which is why device
   and account are banned together with the IP. ---- */
let secReady=false,secBanCache={at:0,rows:[]};
async function ensureSecurity(env){if(secReady)return;await env.DB.prepare('CREATE TABLE IF NOT EXISTS security_events(id TEXT PRIMARY KEY,ts INTEGER,ip TEXT,device TEXT,user_id TEXT,type TEXT,detail TEXT,path TEXT)').run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sec_events_ts ON security_events(ts DESC)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS security_bans(kind TEXT,value TEXT,reason TEXT,until INTEGER,created_at INTEGER,strikes INTEGER DEFAULT 1,PRIMARY KEY(kind,value))').run();try{await env.DB.prepare('ALTER TABLE security_bans ADD COLUMN strikes INTEGER DEFAULT 1').run()}catch(e){}secReady=true}
function secCtx(r){const ip=r.headers.get('CF-Connecting-IP')||r.headers.get('X-Forwarded-For')||'';const device=String(r.headers.get('X-Device-Id')||'').slice(0,80);return{ip:String(ip).split(',')[0].trim().slice(0,64),device:/^[A-Za-z0-9_-]{8,80}$/.test(device)?device:''}}
async function secLog(env,c,type,detail,path,userId){try{await ensureSecurity(env);await env.DB.prepare('INSERT INTO security_events VALUES(?,?,?,?,?,?,?,?)').bind(id(),Date.now(),c.ip||'',c.device||'',userId||'',type,String(detail||'').slice(0,200),String(path||'').slice(0,80)).run()}catch(e){}}
const SEC_PERMANENT=4102444800000; /* 2100-01-01 = permanent disable (defensive only) */
async function secPriorBans(env,c,userId){try{const unb=await env.DB.prepare("SELECT MAX(ts) t FROM security_events WHERE type='admin_unban' AND ((ip<>'' AND ip=?) OR (device<>'' AND device=?) OR (user_id<>'' AND user_id=?))").bind(c.ip||'',c.device||'',userId||'').first();const row=await env.DB.prepare("SELECT COUNT(*) n FROM security_events WHERE type='banned' AND ts>? AND ((ip<>'' AND ip=?) OR (device<>'' AND device=?) OR (user_id<>'' AND user_id=?))").bind((unb&&unb.t)||0,c.ip||'',c.device||'',userId||'').first();return row?row.n||0:0}catch(e){return 0}}
async function secBan(env,c,reason,days,userId){try{await ensureSecurity(env);const prior=await secPriorBans(env,c,userId),level=prior+1,now=Date.now();const until=level>=3?SEC_PERMANENT:now+(level===2?30:(days||7))*864e5;const label=level>=3?'បិទរហូត (Permanent)':level===2?'បិទ 30 ថ្ងៃ':'បិទ '+(days||7)+' ថ្ងៃ';const put=async(k,v)=>{if(v)await env.DB.prepare('INSERT INTO security_bans VALUES(?,?,?,?,?,?) ON CONFLICT(kind,value) DO UPDATE SET reason=excluded.reason,until=excluded.until,created_at=excluded.created_at,strikes=excluded.strikes').bind(k,v,reason+' · លើកទី '+level,until,now,level).run()};await put('ip',c.ip);await put('device',c.device);await put('user',userId);secBanCache={at:0,rows:[]};await secLog(env,c,'banned',reason+' · level '+level+' · '+label,'',userId);try{await notifyOwners(env,{kind:'security_ban',actorId:'security:'+(c.ip||c.device||userId)+':'+level,actorName:'PANDY Security',body:'🛡️ '+(level>1?'វាយប្រហារម្ដងទៀត! ':'')+'បានបិទអ្នកវាយប្រហារ លើកទី '+level+'៖ '+label+' · '+reason+' · IP '+(c.ip||'-'),url:'pandy-admin.html',noPush:true,dedupeMs:level>1?0:36e5})}catch(e){}return level}catch(e){return 0}}
async function secBanned(env,c,userId){try{await ensureSecurity(env);const now=Date.now();if(now-secBanCache.at>30000){const rows=await env.DB.prepare('SELECT kind,value,reason,until FROM security_bans WHERE until>?').bind(now).all();secBanCache={at:now,rows:rows.results||[]}}return secBanCache.rows.find(x=>(x.kind==='ip'&&c.ip&&x.value===c.ip)||(x.kind==='device'&&c.device&&x.value===c.device)||(x.kind==='user'&&userId&&x.value===userId))||null}catch(e){return null}}
async function secStrike(env,c,type,detail,path,userId,limit,days){await secLog(env,c,type,detail,path,userId);try{const since=Date.now()-864e5;const row=await env.DB.prepare("SELECT COUNT(*) n FROM security_events WHERE type=? AND ts>? AND ((ip<>'' AND ip=?) OR (device<>'' AND device=?) OR (user_id<>'' AND user_id=?))").bind(type,since,c.ip||'',c.device||'',userId||'').first();if(row&&(row.n||0)>=(limit||3)){await secBan(env,c,type+' x'+row.n,days||7,userId);return true}}catch(e){}return false}
async function secCount(env,c,type,windowMs,extra){try{await ensureSecurity(env);const row=await env.DB.prepare("SELECT COUNT(*) n FROM security_events WHERE type=? AND ts>? AND ((ip<>'' AND ip=?) OR (device<>'' AND device=?))"+(extra?" AND detail=?":"")).bind(...(extra?[type,Date.now()-windowMs,c.ip||'',c.device||'',extra]:[type,Date.now()-windowMs,c.ip||'',c.device||''])).first();return row?row.n||0:0}catch(e){return 0}}
function ctEq(a,b){a=String(a||'');b=String(b||'');let d=a.length^b.length;const n=Math.max(a.length,b.length);for(let i=0;i<n;i++)d|=(a.charCodeAt(i%n||0)||0)^(b.charCodeAt(i%n||0)||0);return d===0&&a.length===b.length}
const memHits=new Map();
function memRate(key,limit,windowMs){const now=Date.now();let arr=(memHits.get(key)||[]).filter(t=>now-t<windowMs);arr.push(now);if(memHits.size>5000)memHits.clear();memHits.set(key,arr);return arr.length>limit}
function pushHostOk(endpoint){try{const h=new URL(endpoint).hostname;return h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com'||h==='web.push.apple.com'||/\.notify\.windows\.com$/.test(h)||/\.push\.apple\.com$/.test(h)}catch(e){return false}}
async function audit(env,c,action,detail,uid){await secLog(env,c,'admin_action',action+(detail?': '+String(detail).slice(0,120):''),'/admin',uid)}
const PROTECTIONS=[{k:'auto_defense',label:'ការពារស្វ័យប្រវត្តិ 24 ម៉ោង',on:true},{k:'injection_block',label:'បិទកូដវាយប្រហារ Script/SQL',on:true},{k:'bruteforce_ban',label:'សាក Password/កូដច្រើនដងត្រូវបិទ',on:true},{k:'escalating_ban',label:'វាយប្រហារម្ដងទៀត បិទកាន់តែយូរ 7/30/រហូត',on:true},{k:'owner_guard',label:'ក្លែងខ្លួនជា Owner/Admin មិនបាន',on:true},{k:'otp_guard',label:'កូដ 6 ខ្ទង់មិនធ្លាយទៅអ្នកដទៃ',on:true},{k:'password_hash',label:'Password ចាក់សោ PBKDF2',on:true},{k:'session_hash',label:'Session token ចាក់សោនៅ Server',on:true},{k:'refresh_rotation',label:'Device token ប្ដូរថ្មីរាល់ដង ប្រើចាស់វិញត្រូវបិទ',on:true},{k:'idor_guard',label:'មើលទិន្នន័យ Account អ្នកដទៃមិនបាន',on:true},{k:'upload_guard',label:'File upload ពិនិត្យប្រភេទ និងទំហំ',on:true},{k:'push_guard',label:'Push subscription មិនអាចលួច/ក្លែងបាន',on:true},{k:'rate_limit',label:'កំណត់ល្បឿនសំណើគ្រប់កន្លែងរសើប',on:true},{k:'ai_credit_atomic',label:'AI Credit រាប់ច្បាស់ លួចប្រើលើសមិនបាន',on:true},{k:'purchase_owner_only',label:'Approve ទិញបានតែ Admin',on:true},{k:'admin_audit',label:'Admin ធ្វើអ្វី កត់ទុកទាំងអស់',on:true},{k:'data_minimize',label:'ទិន្នន័យសម្ងាត់មិនផ្ញើចេញក្រៅ',on:true}];
const SEC_PATTERNS=[/<\s*script/i,/<\s*iframe/i,/<\s*(svg|img|body|video|audio|details|math)[^>]*\bon\w+\s*=/i,/\bon(error|load|click|mouseover|focus|toggle|animationstart)\s*=/i,/javascript\s*:/i,/document\s*\.\s*cookie/i,/union\s+(all\s+)?select/i,/drop\s+table/i,/insert\s+into\s+\w+\s+values/i,/delete\s+from\s+\w+/i,/'\s*or\s+1\s*=\s*1/i,/;\s*--/,/\.\.\/\.\.\//,/eval\s*\(\s*atob/i,/fromcharcode/i];
function secScan(v,depth){if(depth>4||v==null)return '';if(typeof v==='string'){if(v.length>4000||v.startsWith('data:'))return '';for(const re of SEC_PATTERNS)if(re.test(v))return v.slice(0,120);return ''}if(Array.isArray(v)){for(const x of v.slice(0,50)){const h=secScan(x,depth+1);if(h)return h}return ''}if(typeof v==='object'){for(const k of Object.keys(v)){if(/image|receipt|screenshot|avatar|data|url|prompt|result|photo|banner|cover/i.test(k))continue;const h=secScan(v[k],depth+1);if(h)return h}}return ''}
async function isOwner(env,uid){if(!uid)return false;try{const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();return !!ow}catch(e){return false}}
/* PBKDF2 password hashing (was single-round SHA-256: too fast to brute
   force if the database ever leaked). Legacy hashes still verify and are
   upgraded on next login. */
async function hashPw(pw,salt){const k=await crypto.subtle.importKey('raw',enc.encode(String(pw)),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:10000},k,256);return 'pbk2$10000$'+[...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function verifyPw(user,pw){if(!user||!user.pass_hash)return false;const h=String(user.pass_hash);if(h.startsWith('pbk2$')){const parts=h.split('$');const iter=parts.length===3?Number(parts[1])||10000:100000;const k=await crypto.subtle.importKey('raw',enc.encode(String(pw)),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(user.salt),iterations:iter},k,256);return ctEq(parts[parts.length-1],[...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join(''))}return ctEq(user.pass_hash,await hash(user.salt+pw))}
/* ---- Persistent device session (Oun 2026-12-26) ----
   Owner kept seeing a password reconnect box in AI Agent because the short
   session token was lost on the phone while the local account stayed signed
   in. Login/signup also issue a long-lived device refresh token (only its
   SHA-256 hash stored). App stores it redundantly and exchanges it
   automatically for a fresh session token - no password prompt. Logout
   revokes it. A previously authenticated push subscription endpoint held by
   this device can recover a session once, migrating phones whose old token
   is already gone. */
async function ensureDeviceSessions(env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS device_sessions(refresh_hash TEXT PRIMARY KEY,user_id TEXT,created_at INTEGER,expires_at INTEGER,last_used_at INTEGER)').run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_device_sessions_user ON device_sessions(user_id)').run()}
function newRefreshPlaintext(){return 'pandy_dev_'+b64u(crypto.getRandomValues(new Uint8Array(32)))}
async function issueSession(env,uid,withRefresh=true){const tok=id();await env.DB.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await hash(tok),uid,Date.now()+180*864e5).run();let refresh_token='';if(withRefresh){await ensureDeviceSessions(env);refresh_token=newRefreshPlaintext();await env.DB.prepare('INSERT INTO device_sessions VALUES(?,?,?,?,?)').bind(await hash(refresh_token),uid,Date.now(),Date.now()+730*864e5,Date.now()).run()}return{token:tok,refresh_token}}
async function sessionUserOut(env,uid){const u=await env.DB.prepare('SELECT id,name,username,avatar,created_at FROM users WHERE id=?').bind(uid).first();if(!u)return null;const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();let gl=null;try{gl=await env.DB.prepare("SELECT email,name FROM account_links WHERE user_id=? AND provider='google'").bind(uid).first()}catch(e){}return{id:u.id,name:u.name,username:u.username,avatar:u.avatar||'',created_at:u.created_at,is_owner:!!ow,google_email:gl?gl.email||'':'',google_name:gl?gl.name||'':''}}
async function bump(env,uid,cat,score){if(cat)await env.DB.prepare('INSERT INTO interests VALUES(?,?,?) ON CONFLICT(user_id,category) DO UPDATE SET score=score+excluded.score').bind(uid,cat,score).run()}

/* ---- Web Push (VAPID + RFC8291 aes128gcm) ---- */
const b64u=b=>{const u=b instanceof Uint8Array?b:new Uint8Array(b);let t='';for(const c of u)t+=String.fromCharCode(c);return btoa(t).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const b64d=t=>{t=String(t).replace(/-/g,'+').replace(/_/g,'/');while(t.length%4)t+='=';const s=atob(t),u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);return u};
async function hkdf(ikm,salt,info,len){const k=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},k,len*8))}
async function vapidKeys(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS push_keys(id INTEGER PRIMARY KEY,public_b64 TEXT,private_jwk TEXT)').run();
 let row=await env.DB.prepare('SELECT * FROM push_keys WHERE id=1').first();
 if(!row){const kp=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const pub=new Uint8Array(await crypto.subtle.exportKey('raw',kp.publicKey));
  const jwk=await crypto.subtle.exportKey('jwk',kp.privateKey);
  await env.DB.prepare('INSERT OR REPLACE INTO push_keys VALUES(1,?,?)').bind(b64u(pub),JSON.stringify(jwk)).run();
  row={public_b64:b64u(pub),private_jwk:JSON.stringify(jwk)}}
 return row}
async function vapidJWT(env,aud){const keys=await vapidKeys(env);
 const head=b64u(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
 const pay=b64u(enc.encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1000)+12*3600,sub:'https://movai-78r6.onrender.com/pandy.html'})));
 const key=await crypto.subtle.importKey('jwk',JSON.parse(keys.private_jwk),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,enc.encode(head+'.'+pay));
 return {jwt:head+'.'+pay+'.'+b64u(sig),pub:keys.public_b64}}
async function sendPush(env,sub,payload){
 try{
  const uaPub=b64d(sub.p256dh),auth=b64d(sub.auth);
  const eph=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const asPub=new Uint8Array(await crypto.subtle.exportKey('raw',eph.publicKey));
  const uaKey=await crypto.subtle.importKey('raw',uaPub,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const secret=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:uaKey},eph.privateKey,256));
  const info=new Uint8Array([...enc.encode('WebPush: info\0'),...uaPub,...asPub]);
  const ikm=await hkdf(secret,auth,info,32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const cek=await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16);
  const nonce=await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12);
  const plain=new Uint8Array([...enc.encode(JSON.stringify(payload)),2]);
  const aesKey=await crypto.subtle.importKey('raw',cek,{name:'AES-GCM'},false,['encrypt']);
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},aesKey,plain));
  const rs=new Uint8Array(4);new DataView(rs.buffer).setUint32(0,4096);
  const bodyBytes=new Uint8Array([...salt,...rs,asPub.length,...asPub,...cipher]);
  const aud=new URL(sub.endpoint).origin;
  const v=await vapidJWT(env,aud);
  const r=await fetch(sub.endpoint,{method:'POST',headers:{'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm','TTL':'86400','Urgency':'high','Authorization':'vapid t='+v.jwt+', k='+v.pub},body:bodyBytes,signal:(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)?AbortSignal.timeout(6000):undefined});
  if(r.status===404||r.status===410){await env.DB.prepare('DELETE FROM push_subs WHERE endpoint=?').bind(sub.endpoint).run()}
  return r.status;
 }catch(e){return 0}}
async function pushTo(env,where,binds,payload){
 try{await env.DB.prepare('CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY,user_id TEXT,username TEXT,name TEXT,phone TEXT,p256dh TEXT,auth TEXT,lang TEXT,created_at INTEGER,updated_at INTEGER)').run();
  const rows=await env.DB.prepare('SELECT * FROM push_subs WHERE '+where+' LIMIT 20').bind(...binds).all();
  let sent=0;for(const sub of rows.results||[]){const st=await sendPush(env,sub,payload);if(st>=200&&st<300)sent++}
  return sent}catch(e){return 0}}
async function pushToUser(env,userId,payload){return pushTo(env,'user_id=?',[userId],payload)}
async function ensureOwnerReportsTable(env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS owner_reports(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,username TEXT,message TEXT,view TEXT,theme TEXT,status TEXT,created_at INTEGER,image TEXT,done_at INTEGER,result_image TEXT,result_text TEXT,approval_status TEXT,approval_text TEXT,approval_requested_at INTEGER,approval_decided_at INTEGER)').run();try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN image TEXT').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN done_at INTEGER').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN result_image TEXT').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN result_text TEXT').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN approval_status TEXT').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN approval_text TEXT').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN approval_requested_at INTEGER').run()}catch(e){}try{await env.DB.prepare('ALTER TABLE owner_reports ADD COLUMN approval_decided_at INTEGER').run()}catch(e){}await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_owner_reports_time ON owner_reports(created_at DESC)').run()}
async function ensureNotifTable(env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT,kind TEXT,actor_id TEXT,actor_name TEXT,body TEXT,url TEXT,created_at INTEGER,read_at INTEGER)').run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_notifications_user_time ON notifications(user_id,created_at DESC)').run()}
async function notifyUser(env,opt){
 await ensureNotifTable(env);
 const userId=String(opt.userId||'');if(!userId||userId===String(opt.actorId||''))return {sent:0,notification_id:null,deduped:false};
 const kind=String(opt.kind||'post').slice(0,30),actorId=String(opt.actorId||''),now=Date.now();
 const dedupeMs=opt.dedupeMs==null?(kind==='follow'?864e5:0):opt.dedupeMs;
 if(dedupeMs>0&&actorId){const old=await env.DB.prepare('SELECT id FROM notifications WHERE user_id=? AND kind=? AND actor_id=? AND created_at>? ORDER BY created_at DESC LIMIT 1').bind(userId,kind,actorId,now-dedupeMs).first();if(old)return {sent:0,notification_id:old.id,deduped:true}}
 const nid=id(),body=String(opt.body||'មានដំណឹងថ្មីក្នុង PANDY').slice(0,240),url=String(opt.url||'pandy.html').slice(0,200);
 await env.DB.prepare('INSERT INTO notifications VALUES(?,?,?,?,?,?,?,?,0)').bind(nid,userId,kind,actorId,String(opt.actorName||'').slice(0,80),body,url,now).run();
 const target=await env.DB.prepare('SELECT username,name FROM users WHERE id=?').bind(userId).first();
 let where='user_id=?',binds=[userId];
 if(target&&target.username){where+=' OR username=?';binds.push(target.username)}
 else if(target&&target.name){where+=' OR name=?';binds.push(target.name)}
 let actorUsername='';try{if(actorId){const ar=await env.DB.prepare('SELECT username FROM users WHERE id=?').bind(actorId).first();actorUsername=ar?ar.username||'':''}}catch(e){}
 const sent=opt.noPush?0:await pushTo(env,where,binds,{title:opt.title||'PANDY',body,kind,actor_id:actorId,actor_username:actorUsername,actor_name:String(opt.actorName||''),notification_id:nid,tag:'pandy-'+kind+'-'+nid.slice(0,8),url});
 return {sent,notification_id:nid,deduped:false}}
async function notifyOwners(env,opt){const rows=await env.DB.prepare('SELECT user_id FROM owners').all();let sent=0,ids=[];for(const row of rows.results||[]){const r=await notifyUser(env,{...opt,title:'PANDY Admin',url:'pandy-admin.html',userId:row.user_id});sent+=r.sent||0;if(r.notification_id)ids.push(r.notification_id)}return {sent,notification_ids:ids}}

/* ---- PANDY Channel owner API (external AI posts as the owner) ----
   Oun order 2026-12-26: an external AI/website creates a video and posts
   it straight into PANDY Channel under the OWNER account. It must never
   use the owner's account password: the owner creates a server-generated
   API key in PANDY Admin, only its SHA-256 hash is stored, the plaintext
   is shown once, and the key can be revoked any time. The key's scope is
   only posting videos to PANDY Channel as that owner. */
async function ensureChannelApiTables(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS channel_api_keys(id TEXT PRIMARY KEY,owner_id TEXT,name TEXT,key_hash TEXT UNIQUE,key_prefix TEXT,scopes TEXT,created_at INTEGER,last_used_at INTEGER,revoked_at INTEGER)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS channel_posts(id TEXT PRIMARY KEY,owner_id TEXT,title TEXT,description TEXT,video_url TEXT,yt_id TEXT,thumbnail_url TEXT,category TEXT,duration TEXT,source TEXT,external_id TEXT,status TEXT,created_at INTEGER)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_channel_posts_time ON channel_posts(created_at DESC)').run();
 await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_posts_external ON channel_posts(owner_id,external_id) WHERE external_id IS NOT NULL AND external_id<>\'\'').run();
}
function newApiKeyPlaintext(){
 const bytes=crypto.getRandomValues(new Uint8Array(32));
 return 'pandy_live_'+b64u(bytes);
}
async function channelApiKeyAuth(r,env){
 await ensureChannelApiTables(env);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS client_errors(id TEXT PRIMARY KEY,fingerprint TEXT,kind TEXT,message TEXT,view TEXT,theme TEXT,count INTEGER DEFAULT 1,first_at INTEGER,last_at INTEGER)').run();
 const headerKey=String(r.headers.get('X-API-Key')||'').trim();
 const bearer=String(r.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'').trim();
 const presented=headerKey||(bearer.startsWith('pandy_live_')?bearer:'');
 if(!presented||!presented.startsWith('pandy_live_')||presented.length<30)return null;
 const row=await env.DB.prepare('SELECT * FROM channel_api_keys WHERE key_hash=? AND (revoked_at IS NULL OR revoked_at=0)').bind(await hash(presented)).first();
 if(!row)return null;
 if(!String(row.scopes||'').split(',').includes('channel:post'))return null;
 await env.DB.prepare('UPDATE channel_api_keys SET last_used_at=? WHERE id=?').bind(Date.now(),row.id).run();
 const owner=await env.DB.prepare('SELECT id,name,username FROM users WHERE id=?').bind(row.owner_id).first();
 if(!owner)return null;
 const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(row.owner_id).first();
 if(!ow)return null;
 return {key:row,owner};
}
function ytIdFromUrl(v){
 const m=String(v||'').match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/);
 return m?m[1]:'';
}
function channelPostOut(row){
 return {id:row.id,title:row.title,description:row.description||'',video_url:row.video_url||'',yt_id:row.yt_id||'',thumbnail_url:row.thumbnail_url||'',category:row.category||'long',duration:row.duration||'',source:row.source||'api',external_id:row.external_id||'',channel:'PANDY Channel',owner_name:row.owner_name||'',owner_username:row.owner_username||'',views:row.views||0,created_at:row.created_at};
}


async function ensureChatAccountTables(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS chat_messages(id TEXT PRIMARY KEY,sender_id TEXT,recipient_id TEXT,recipient_key TEXT,sender_key TEXT,client_id TEXT,type TEXT,text TEXT,data TEXT,dur REAL,reply_text TEXT,created_at INTEGER,read_at INTEGER)').run();
 await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_client ON chat_messages(sender_id,client_id) WHERE client_id IS NOT NULL AND client_id<>\'\'').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_chat_time ON chat_messages(created_at DESC)').run();
 try{await env.DB.prepare('ALTER TABLE chat_messages ADD COLUMN meta_updated_at INTEGER DEFAULT 0').run()}catch(e){}
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS account_data(user_id TEXT,key TEXT,value TEXT,updated_at INTEGER,PRIMARY KEY(user_id,key))').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS call_signals(id TEXT PRIMARY KEY,call_id TEXT,sender_id TEXT,recipient_id TEXT,kind TEXT,data TEXT,created_at INTEGER)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_call_signals_recipient ON call_signals(recipient_id,created_at)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS account_links(user_id TEXT,provider TEXT,provider_id TEXT,email TEXT,name TEXT,linked_at INTEGER,PRIMARY KEY(provider,provider_id))').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_creations(user_id TEXT,id TEXT,kind TEXT,url TEXT,title TEXT,prompt TEXT,meta TEXT,created_at INTEGER,updated_at INTEGER,deleted INTEGER DEFAULT 0,PRIMARY KEY(user_id,id))').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ai_creations_user_time ON ai_creations(user_id,created_at DESC)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS presence(user_id TEXT PRIMARY KEY,last_seen INTEGER,online INTEGER DEFAULT 0,status TEXT DEFAULT \'\',status_peer TEXT DEFAULT \'\',status_at INTEGER DEFAULT 0)').run();
}
/* Live presence (Oun 2026-12-27): green online while inside the app,
   offline when they leave, plus typing / recording voice / sending
   image activity shown to the other side. Status expires server-side
   so a stuck indicator never lingers. */
function presenceOut(row,now){if(!row)return{online:false,status:'',status_peer:''};
 const online=!!row.online&&(now-(row.last_seen||0)<45000);
 let status=row.status||'';const age=now-(row.status_at||0);
 if(!online||(status==='sending'?age>60000:age>15000))status='';
 return{online,status:status||'',status_peer:status?(row.status_peer||''):''}}
async function presenceList(env,uid,now){
 const rows=await env.DB.prepare("SELECT presence.*,users.username FROM presence JOIN users ON users.id=presence.user_id WHERE presence.user_id<>? AND lower(users.username) NOT LIKE 'test%' AND lower(users.username) NOT LIKE 'pandytest%' AND lower(users.username) NOT LIKE 'testqa%' AND lower(users.username) NOT LIKE 'qacall%' AND lower(users.username) NOT LIKE 'qa%' AND users.name NOT LIKE 'QA %' AND (presence.last_seen>? OR presence.status_at>?) LIMIT 200").bind(uid,now-600000,now-60000).all();
 return (rows.results||[]).map(x=>({id:x.user_id,username:x.username||'',...presenceOut(x,now)}))}
/* Bate Ai feature switches (Oun 2026-12-27): Admin On/Off for
   Bate Ai Builder + Bate Ai Create Games. Stored server-side in D1;
   default ON when no row exists. Off = section disappears from the
   website AND the server rejects new Builder/Game submissions. */
async function ensureAppSettings(env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER,updated_by TEXT)').run()}
let ffCache=null,ffAt=0;
async function featureFlags(env){if(ffCache&&Date.now()-ffAt<300000)return ffCache;await ensureAppSettings(env);const rows=await env.DB.prepare("SELECT key,value FROM app_settings WHERE key IN ('bate_ai_builder','bate_ai_create_games','music_discount','music_discount_price')").all();const m={};for(const r of rows.results||[])m[r.key]=r.value;const dp=parseFloat(m.music_discount_price);const out={bate_ai_builder:m.bate_ai_builder!=='0',bate_ai_create_games:m.bate_ai_create_games!=='0',music_discount:m.music_discount==='1',music_discount_price:(dp>0&&dp<2.99)?dp:0.99};try{out.discounts=await discounts4(env);out.update_announce=await updateAnnounce4(env);out.add_friend=await addFriendCfg4(env)}catch(e){}ffCache=out;ffAt=Date.now();return out}
/* Oun 2026-12-30 web285: DB3<->DB4 AUTO-ROTATE back and forth.
   DB4 now also serves the DB3-owned settings so either database can
   take over while the other is at its Free limit: update announce
   (moved to DB4, dual-written), Add Friend bot switch, people
   search, Discount, appeal/copyright, profile sync. Same account
   identity both sides; video stays DB1+DB2 only (410 here). */
async function settingGet(env,key,fb){try{await ensureAppSettings(env);const row=await env.DB.prepare('SELECT value FROM app_settings WHERE key=?').bind(key).first();if(row&&row.value)return JSON.parse(row.value)}catch(e){}return fb}
async function settingSet(env,key,val,uid){await ensureAppSettings(env);await env.DB.prepare('INSERT INTO app_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind(key,JSON.stringify(val),Date.now(),uid||'').run()}
let annCache=null,annAt=0;
async function updateAnnounce4(env){if(annCache&&Date.now()-annAt<30000)return annCache;
 const j=await settingGet(env,'update_announce',null)||{};
 const out={on:j.on===true,id:+j.id||0,webVersion:+j.webVersion||0,apkVersionCode:+j.apkVersionCode||0,apkVersionName:String(j.apkVersionName||''),at:+j.at||0};
 annCache=out;annAt=Date.now();return out}
async function addFriendCfg4(env){const j=await settingGet(env,'add_friend',null)||{};
 return{closed:j.closed===true,closed_at:+j.closed_at||0,daily_limit:Math.min(3,Math.max(1,Math.round(+j.daily_limit)||3)),scope:'bot_only',real_unaffected:true,updated_at:+j.updated_at||0}}
const PKG_PRICES4={music:2.99,verify:2.99,'credit-starter':4.99,'credit-pro':9.99,'credit-premium':18.99,'image-pro-7':1.99,'image-unlimited':4.99,'lyrics-pro':1.99};
async function discounts4(env){const j=await settingGet(env,'discounts',null)||{};const out={};
 for(const pkg in PKG_PRICES4){const d=j[pkg]||{};const full=PKG_PRICES4[pkg];
  out[pkg]={on:d.on===true&&(+d.expires_at||0)>Date.now(),price:Math.round(Math.min(full-0.01,Math.max(0.01,+d.price||Math.max(0.01,full-2)))*100)/100,days:Math.min(90,Math.max(1,Math.round(+d.days||7))),expires_at:+d.expires_at||0,full:full}}
 return out}
async function ensureRequests4(env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS db4_requests(id TEXT PRIMARY KEY,kind TEXT,user_id TEXT,payload TEXT,status TEXT,created_at INTEGER,decided_at INTEGER)').run()}
/* Schema ensures run once per isolate, not on every request. Running ~30
   D1 statements (incl. ALTERs that throw) before every request made even
   /health slow (1.5-3.5s) and intermittently fail with Cloudflare error
   1102 (worker resource limit), which the app reported as repeated
   'server health check failed'. /health and /client-error now run light;
   other routes ensure the schema once per isolate. */
let schemaReady=null;
async function schemaComplete(env){
 try{
  const need=['otp_log','owners','verify_reqs','push_subs','monetize_apps','real_views','notifications','owner_reports','chat_messages','account_data','account_links','purchase_reqs','channel_api_keys','channel_posts','removed_songs','saved_posts','client_errors','ai_creations','app_settings','presence','idx_ai_creations_user_time','idx_notifications_user_time','idx_owner_reports_time','idx_chat_client','idx_chat_time','idx_channel_posts_time','idx_channel_posts_external'];
  const [objs,orCols,prCols,usCols]=await Promise.all([
   env.DB.prepare("SELECT name FROM sqlite_master WHERE name IN ("+need.map(()=>'?').join(',')+")").bind(...need).all(),
   env.DB.prepare('PRAGMA table_info(owner_reports)').all(),
   env.DB.prepare('PRAGMA table_info(purchase_reqs)').all(),
   env.DB.prepare('PRAGMA table_info(users)').all()]);
  const have=new Set((objs.results||[]).map(r=>r.name));
  if(!need.every(n=>have.has(n)))return false;
  const cols=r=>new Set((r.results||[]).map(x=>x.name));
  const oc=cols(orCols),pc=cols(prCols),uc=cols(usCols);
  return ['image','done_at','result_image','result_text','approval_status','approval_text','approval_requested_at','approval_decided_at'].every(c=>oc.has(c))
   &&['receipt','decided_at','until','credits','reason'].every(c=>pc.has(c))&&uc.has('banned');
 }catch(e){return false}}
async function ensureSchemaOnce(env){
 if(!schemaReady){schemaReady=(async()=>{
  if(await schemaComplete(env))return;
  for(const ddl of [
   'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT,username TEXT UNIQUE,phone TEXT UNIQUE,pass_hash TEXT,salt TEXT,avatar TEXT,location TEXT,dob TEXT,interests TEXT,created_at INTEGER,banned INTEGER DEFAULT 0)',
   'CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT,expires_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY,user_id TEXT,text TEXT,category TEXT,type TEXT,media_key TEXT,created_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS likes(post_id TEXT,user_id TEXT,PRIMARY KEY(post_id,user_id))',
   'CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY,post_id TEXT,user_id TEXT,text TEXT,created_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS follows(follower_id TEXT,followee_id TEXT,PRIMARY KEY(follower_id,followee_id))',
   'CREATE TABLE IF NOT EXISTS interests(user_id TEXT,category TEXT,score REAL DEFAULT 0,PRIMARY KEY(user_id,category))',
   'CREATE TABLE IF NOT EXISTS device_sessions(refresh_hash TEXT PRIMARY KEY,user_id TEXT,created_at INTEGER,expires_at INTEGER,last_used_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS refresh_tombstones(refresh_hash TEXT PRIMARY KEY,user_id TEXT,used_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS device_claims(user_id TEXT PRIMARY KEY,claimed_at INTEGER,local_id TEXT)',
   'CREATE TABLE IF NOT EXISTS push_keys(id INTEGER PRIMARY KEY,public_b64 TEXT,private_jwk TEXT)',
   'CREATE TABLE IF NOT EXISTS voice_samples(character TEXT PRIMARY KEY,data TEXT,updated_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS cv_files(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,html TEXT,created_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS dub_videos(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,type TEXT,size INTEGER,duration REAL,chunk_size INTEGER,total_chunks INTEGER,status TEXT,stream_hash TEXT,created_at INTEGER,updated_at INTEGER,kind TEXT DEFAULT \'orig\',orig_id TEXT)',
   'CREATE TABLE IF NOT EXISTS dub_video_chunks(video_id TEXT,idx INTEGER,data TEXT,bytes INTEGER,PRIMARY KEY(video_id,idx))',
   'CREATE TABLE IF NOT EXISTS dub_audio(id TEXT PRIMARY KEY,user_id TEXT,report_id TEXT,created_at INTEGER)',
   'CREATE TABLE IF NOT EXISTS dub_audio_chunks(audio_id TEXT,idx INTEGER,data TEXT,PRIMARY KEY(audio_id,idx))',
   'CREATE TABLE IF NOT EXISTS security_events(id TEXT PRIMARY KEY,ts INTEGER,ip TEXT,device TEXT,user_id TEXT,type TEXT,detail TEXT,path TEXT)',
   'CREATE TABLE IF NOT EXISTS security_bans(kind TEXT,value TEXT,reason TEXT,until INTEGER,created_at INTEGER,strikes INTEGER DEFAULT 1,PRIMARY KEY(kind,value))',
   'CREATE INDEX IF NOT EXISTS idx_db4_chat_sender ON chat_messages(sender_id,created_at DESC)',
   'CREATE INDEX IF NOT EXISTS idx_db4_chat_recipient ON chat_messages(recipient_id,created_at DESC)',
   'CREATE INDEX IF NOT EXISTS idx_db4_sessions_user ON sessions(user_id)',
   'CREATE INDEX IF NOT EXISTS idx_db4_users_username_lower ON users(lower(username))',
   'CREATE INDEX IF NOT EXISTS idx_db4_real_views_time ON real_views(created_at DESC)',
   'CREATE INDEX IF NOT EXISTS idx_db4_call_sender ON call_signals(sender_id,created_at)'
  ]){try{await env.DB.prepare(ddl).run()}catch(e){}}
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS otp_log(id TEXT PRIMARY KEY,phone TEXT,code TEXT,delivered TEXT,status TEXT,created_at INTEGER,expires_at INTEGER)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS owners(user_id TEXT PRIMARY KEY,created_at INTEGER)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS verify_reqs(id TEXT PRIMARY KEY,user_id TEXT,amount REAL,screenshot TEXT,status TEXT,created_at INTEGER,until INTEGER)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY,user_id TEXT,username TEXT,name TEXT,phone TEXT,p256dh TEXT,auth TEXT,lang TEXT,created_at INTEGER,updated_at INTEGER)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS monetize_apps(id TEXT PRIMARY KEY,user_id TEXT,tier TEXT,status TEXT,created_at INTEGER)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS real_views(id TEXT PRIMARY KEY,user_id TEXT,post_id TEXT,country TEXT,created_at INTEGER)').run();
  await ensureNotifTable(env);
  await ensureOwnerReportsTable(env);await ensureChatAccountTables(env);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS purchase_reqs(id TEXT PRIMARY KEY,user_id TEXT,package TEXT,amount REAL,status TEXT,created_at INTEGER)').run();
  for(const c of ['receipt TEXT','decided_at INTEGER','until INTEGER','credits INTEGER','reason TEXT']){try{await env.DB.prepare('ALTER TABLE purchase_reqs ADD COLUMN '+c).run()}catch(e){}}
  try{await env.DB.prepare('ALTER TABLE users ADD COLUMN banned INTEGER DEFAULT 0').run()}catch(e){}
  await ensureChannelApiTables(env);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS removed_songs(url TEXT PRIMARY KEY,title TEXT,removed_by TEXT,removed_at INTEGER)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS saved_posts(user_id TEXT,post_id TEXT,snapshot TEXT,saved_at INTEGER,updated_at INTEGER,deleted INTEGER DEFAULT 0,PRIMARY KEY(user_id,post_id))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS client_errors(id TEXT PRIMARY KEY,fingerprint TEXT,kind TEXT,message TEXT,view TEXT,theme TEXT,count INTEGER DEFAULT 1,first_at INTEGER,last_at INTEGER)').run();
  await ensureAppSettings(env);
 })();schemaReady.catch(()=>{schemaReady=null})}
 return schemaReady}
let healthCache=null,healthAt=0;
async function healthResponse(env){
 if(healthCache&&Date.now()-healthAt<60000)return json(healthCache);
 const run=async()=>{await env.DB.prepare('SELECT 1').first();const er=await env.DB.prepare('SELECT COALESCE(SUM(count),0) n FROM client_errors WHERE last_at>?').bind(Date.now()-864e5).first();const pr=await env.DB.prepare("SELECT COUNT(*) n,COALESCE(MAX(created_at),0) latest FROM owner_reports WHERE status='pending'").first();const pa=await env.DB.prepare("SELECT SUM(CASE WHEN approval_status='waiting' THEN 1 ELSE 0 END) waiting,COALESCE(MAX(approval_decided_at),0) latest_decision FROM owner_reports").first();return{ok:true,service:'pandy-db4',db:'db4',db4_fixed:false,db34_rotate:true,auto_rotate:true,video:false,creation:true,update_announce:true,time:Date.now(),db:true,client_errors_24h:er?er.n||0:0,pending_reports:pr?pr.n||0:0,latest_pending_report_at:pr?pr.latest||0:0,pending_approvals:pa?pa.waiting||0:0,latest_approval_decision_at:pa?pa.latest_decision||0:0}};
 try{const h=await run();healthCache=h;healthAt=Date.now();return json(h)}catch(e){try{await ensureSchemaOnce(env);const h=await run();healthCache=h;healthAt=Date.now();return json(h)}catch(e2){return json({ok:false,service:'pandy-db4',db:'db4',video:false,time:Date.now(),db:false,client_errors_24h:0,pending_reports:0,latest_pending_report_at:0,pending_approvals:0,latest_approval_decision_at:0},503)}}}

/* ---- Ai Dub character voices (Oun approved 1,6,7 on 2026-12-28;
   2-5 not rejected). Real neural male/female voices per language
   (Khmer: Piseth male / Sreymom female) with the exact approved
   recipes: man rate-5% pitch-8Hz, old man rate-22% pitch-18Hz,
   old woman rate-20% pitch-12Hz. Edge read-aloud WS, no key;
   any failure falls back to Google TTS below. ---- */
let edgeLastErr='';
const EDGE_TOKEN='6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_VOICES={km:['km-KH-PisethNeural','km-KH-SreymomNeural'],en:['en-US-ChristopherNeural','en-US-AriaNeural'],zh:['zh-CN-YunxiNeural','zh-CN-XiaoxiaoNeural'],vi:['vi-VN-NamMinhNeural','vi-VN-HoaiMyNeural'],ko:['ko-KR-InJoonNeural','ko-KR-SunHiNeural'],ja:['ja-JP-KeitaNeural','ja-JP-NanamiNeural'],fr:['fr-FR-HenriNeural','fr-FR-DeniseNeural'],es:['es-ES-AlvaroNeural','es-ES-ElviraNeural'],pt:['pt-PT-DuarteNeural','pt-PT-RaquelNeural'],de:['de-DE-ConradNeural','de-DE-KatjaNeural'],it:['it-IT-DiegoNeural','it-IT-ElsaNeural'],ru:['ru-RU-DmitryNeural','ru-RU-SvetlanaNeural'],ar:['ar-SA-HamedNeural','ar-SA-ZariyahNeural'],hi:['hi-IN-MadhurNeural','hi-IN-SwaraNeural'],id:['id-ID-ArdiNeural','id-ID-GadisNeural'],ms:['ms-MY-OsmanNeural','ms-MY-YasminNeural'],fil:['fil-PH-AngeloNeural','fil-PH-BlessicaNeural'],lo:['lo-LA-ChanthavongNeural','lo-LA-KeomanyNeural'],my:['my-MM-ThihaNeural','my-MM-NilarNeural'],bn:['bn-BD-PradeepNeural','bn-BD-NabanitaNeural']};
const EDGE_CHARS={man:[0,'-5%','-8Hz'],woman:[1,'+0%','+0Hz'],boy:[1,'+12%','+35%'],girl:[1,'+16%','+55%'],teen:[1,'+2%','-10%'],oldman:[0,'-22%','-18Hz'],oldwoman:[1,'-20%','-12Hz']};
/* Sec-MS-GEC v2 (root cause web183: old v1 token 1-130 rejected by
   Microsoft -> silent Google fallback, same voice for every character).
   Port verified byte-exact against edge-tts 7.4.3 generate_sec_ms_gec_v2. */
const EDGE_K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
const EDGE_INIT=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const EDGE_STATE=[0xfd9fbea2,0x91243ce7,0xbe499094,0xcd2e1e0a,0x6c006f49,0x04bd35ab,0xfeb0a7e4,0x03effbd2];
const EDGE_SCHED=[0xeb24bf9e,0x1558691f,0xa0c09ee2,0x0cfa32ba,0xa622ee8c,0xd1dd9491,0xc0dd25a0,0xf9e70ab6,0xf0c31573,0x7058ce4e,0x7188e606,0x00e5ab33,0xd258b060,0x72766564];
const EDGE_ADJ=0xc9dc06a7;
const EDGE_COEF=[[0xe82e91b1,0xb32700d0],[0x44de24c6,0x88dff51d],[0x3beb65bc,0x29514038],[0xc89c5933,0xb328cbdf],[0x8d1ec211,0xd405b4d5],[0x314ef5d5,0x26e55f3c],[0xe92491b1,0x607801c6],[0xf0a5b9d5,0x82b2c1fb],[0x06064cf3,0xfa51a3da],[0xda79fa60,0x207cc464],[0xbed20560,0x3c3c74f3],[0x89f9c9f8,0xd2d14b61],[0x35fa38c6,0xbb04a2c1],[0xcb49e3c6,0xc5626167]];
const rotr=(x,n)=>((x>>>n)|(x<<(32-n)))>>>0;
const rol16=x=>(((x<<16)|(x>>>16))>>>0);
const sigma0=x=>(rotr(x,7)^rotr(x,18)^(x>>>3))>>>0;
const sigma1=x=>(rotr(x,17)^rotr(x,19)^(x>>>10))>>>0;
function expand(words,first){for(let i=first;i<64;i++){words[i]=(sigma1(words[i-2])+words[i-7]+sigma0(words[i-15])+words[i-16])>>>0}}
function rounds(state,words,first){
 let [a,b,c,d,e,f,g,h]=state;
 const consts=first===14?EDGE_K.slice(0,14).concat([EDGE_ADJ],EDGE_K.slice(15)):EDGE_K;
 for(let i=first;i<64;i++){
  const S1=rotr(e,6)^rotr(e,11)^rotr(e,25);
  const ch=(e&f)^(~e&g);
  const t1=(h+S1+ch+consts[i]+words[i])>>>0;
  const S0=rotr(a,2)^rotr(a,13)^rotr(a,22);
  const maj=(a&b)^(a&c)^(b&c);
  const t2=(S0+maj)>>>0;
  h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
 }
 return [a,b,c,d,e,f,g,h];
}
function shaInit(data){ // data Uint8Array first 7
 const words=new Array(14).fill(0);
 words.push((data[0]<<16)|(data[1]<<8)|data[2]);
 words.push(((data[3]<<24)|(data[4]<<16)|(data[5]<<8)|data[6])>>>0);
 for(let i=16;i<30;i++){
  let v=EDGE_SCHED[i-16];
  if(i-2>=14)v+=(i===16?(sigma1(words[i-2])^0x000b92c0)>>>0:sigma1(words[i-2]));
  if(i-7>=14)v+=words[i-7];
  if(i-15>=14)v+=(i===29?(sigma0(words[i-15])^0x059c0b80)>>>0:sigma0(words[i-15]));
  words.push(v>>>0);
 }
 words.push((sigma1(words[28])+words[23]+sigma0(words[15])+words[14]+EDGE_ADJ-EDGE_K[14])>>>0);
 expand(words,31);
 const working=rounds(EDGE_STATE,words,14);
 return EDGE_INIT.map((x,i)=>(x+working[i])>>>0);
}
function shaDigest(data){
 const length=57+data.length;
 const rest=data.slice(7);
 const padLen=((55-length)%64+64)%64;
 const padded=new Uint8Array(rest.length+1+padLen+8);
 padded.set(rest);padded[rest.length]=0x80;
 const dv=new DataView(padded.buffer);dv.setUint32(padded.length-4,length*8);
 let state=shaInit(data.slice(0,7));
 for(let off=0;off<padded.length;off+=64){
  const words=[];for(let i=0;i<16;i++)words.push(dv.getUint32(off+i*4));
  expand(words,16);
  const working=rounds(state,words,0);
  state=state.map((x,i)=>(x+working[i])>>>0);
 }
 const out=new Uint8Array(32);const odv=new DataView(out.buffer);
 state.forEach((x,i)=>odv.setUint32(i*4,x));
 return out;
}
function cs64(data,digest){
 const dv=new DataView(digest.buffer,digest.byteOffset,32);
 let keyA=(dv.getUint32(0,true)|1)>>>0, keyB=(dv.getUint32(4,true)|1)>>>0;
 const factors=[Math.imul(keyA,0x82893933)>>>0,Math.imul(keyB,0x82893933)>>>0];
 const terms=EDGE_COEF.map((c,i)=>Math.imul(c[0],factors[i%2])>>>0);
 const offsets=EDGE_COEF.map(c=>c[1]);
 const src=new Uint8Array(data.length+1);src.set(data,1);
 const paddedLen=Math.ceil(src.length/4)*4;
 let words=[];for(let i=0;i<paddedLen;i+=4){words.push(((src[i]||0)|((src[i+1]||0)<<8)|((src[i+2]||0)<<16)|((src[i+3]||0)<<24))>>>0)}
 if(words.length%2)words.push(0);
 words.forEach((word,index)=>{
  let term=Math.imul(word,index%2===0?keyA:keyB)>>>0;
  let offset=Math.imul(rol16(word),index%2===0?0xef0569fb:0xc31713db)>>>0;
  if(index===0){term=(term+Math.imul(0xf2f90b1a,factors[0]))>>>0;offset=(offset+0x0b1a0000)>>>0}
  terms.push(term);offsets.push(offset);
 });
 let swapAcc=0,swapLast=0,state=0,acc=0;
 for(let index=0;index<terms.length;index+=2){
  const x=terms[index],y=terms[index+1];
  let t=rol16((offsets[index]+x)>>>0);
  let q=Math.imul(t,0x76f50f34)>>>0;
  swapAcc=(swapAcc+((Math.imul(rol16(q),0xc3efea97)>>>0)+q))>>>0;
  t=rol16((offsets[index+1]+y)>>>0);
  q=Math.imul(t,0x1881ce3c)>>>0;
  swapLast=(Math.imul(rol16(q),0x35bd1ec9)>>>0)+q>>>0;
  swapAcc=(swapAcc+swapLast)>>>0;
  state=(Math.imul(state,keyA)+x)>>>0;
  state=Math.imul(rol16(state),0xcf98b111)>>>0;
  state=Math.imul(rol16(state),0x87085b9f)>>>0;
  state=Math.imul(rol16(state),0x12ceb96d)>>>0;
  state=Math.imul(rol16(state),0x257e1d83)>>>0;
  acc=(acc+state)>>>0;
  t=(Math.imul(state,keyB)+y)>>>0;
  t=Math.imul(rol16(t),0xa27416f5)>>>0;
  t=Math.imul(rol16(t),0xd38396ff)>>>0;
  state=Math.imul(rol16((Math.imul(rol16(t),0x7c932b89)>>>0)),0xbfa49f69)>>>0;
  acc=(acc+state)>>>0;
 }
 return [(swapLast^state)>>>0,(swapAcc^acc)>>>0];
}
function edgeGecV2(ts){
 let ticks=Math.floor(ts)+11644473600;ticks-=ticks%300;const data=new TextEncoder().encode(String(ticks)+'0000000'+'6A5AA1D4EAFF4E9FB37E23D68491D6F4');
 const digest=shaDigest(data);
 const [w1,w2]=cs64(data,digest);
 const le=w=>[w&255,(w>>>8)&255,(w>>>16)&255,(w>>>24)&255].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
 const sha=[...digest].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
 return le(w1)+le(w2)+'-'+sha;
}

function edgeGec(){return edgeGecV2(Date.now()/1000)}
async function edgeTTS(text,lang,character){
 const pair=EDGE_VOICES[lang],ch=EDGE_CHARS[character];
 if(!pair||!ch)return null;
 const voice=pair[ch[0]],locale=voice.slice(0,5);
 const url='https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken='+EDGE_TOKEN+'&Sec-MS-GEC='+edgeGec()+'&Sec-MS-GEC-Version=2-143.0.3650.75&ConnectionId='+id().replaceAll('-','');
 const resp=await fetch(url,{headers:{Upgrade:'websocket',Origin:'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold','User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0','Sec-CH-UA':'" Not;A Brand";v="99", "Microsoft Edge";v="143", "Chromium";v="143"','Sec-CH-UA-Mobile':'?0','Sec-CH-UA-Platform':'"Windows"',Cookie:'muid='+id().replaceAll('-','').toUpperCase()+';'}});
 const ws=resp.webSocket;if(!ws){edgeLastErr='status'+resp.status;return null}
 ws.accept();
 const audio=[];let total=0;edgeLastErr='open';const dbg=[];
 const done=new Promise((resolve)=>{
  const to=setTimeout(()=>resolve(audio.length>0),18000);
  let ended=false,pending=0;
  const maybe=()=>{if(ended&&pending===0){clearTimeout(to);resolve(audio.length>0)}};
  ws.addEventListener('message',async(e)=>{
   if(typeof e.data==='string'){if(e.data.includes('turn.end')){ended=true;maybe()}return}
   /* CF Workers deliver binary WS frames as Blob, not ArrayBuffer:
      Uint8Array(blob) is empty - that was why no audio ever arrived. */
   pending++;
   try{
    const ab=e.data instanceof ArrayBuffer?e.data:await e.data.arrayBuffer();
    const buf=new Uint8Array(ab);
    const sep='Path:audio\r\n';let idx=-1;
    outer:for(let i=0;i+sep.length<=buf.length;i++){for(let j=0;j<sep.length;j++)if(buf[i+j]!==sep.charCodeAt(j))continue outer;idx=i;break}
    if(idx>=0){const part=buf.subarray(idx+sep.length);audio.push(part);total+=part.length}
   }catch(err){}
   pending--;maybe();
  });
  ws.addEventListener('error',()=>{clearTimeout(to);resolve(audio.length>0)});
  ws.addEventListener('close',()=>{ended=true;maybe()});
 });
 const ts=new Date().toUTCString();
 ws.send('X-Timestamp:'+ts+'\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}');
 const esc=text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const ssml='<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="'+locale+'"><voice name="'+voice+'"><prosody rate="'+ch[1]+'" pitch="'+ch[2]+'">'+esc+'</prosody></voice></speak>';
 ws.send('X-RequestId:'+id().replaceAll('-','')+'\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:'+ts+'\r\nPath:ssml\r\n\r\n'+ssml);
 const ok=await done;
 try{ws.close()}catch(e){}
 if(!ok||!total)return null;
 const out=new Uint8Array(total);let off=0;
 for(const part of audio){out.set(part,off);off+=part.length}
 return out.buffer;
}

/* Oun 2026-12-29: Karaoke 5000 + auto channel watch. Every discovered
   karaoke channel is watched: when it posts a new karaoke video, the
   link is pulled into PANDY automatically (official embed only, never
   download/repost, original title/channel kept). Worker cron +
   opportunistic refresh rotate through channels via YouTube RSS. */
let karReady=false;let karTotalCache={n:0,at:0},karChanCache={n:0,at:0};
/* ---- DB4 creation queue (web273, kept exact; Muse creates images) ---- */
const CORS_C={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization,X-Watcher-Key','Access-Control-Max-Age':'86400'};
function jsonC(o,s=200){return new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...CORS_C}})}
let creationReady=false;
async function ensureCreation(env){if(creationReady)return;
 await env.DB.batch([
  env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_image_queue(id TEXT PRIMARY KEY,account_key TEXT,client_id TEXT,prompt TEXT,count INTEGER,status TEXT,result_text TEXT,created_at INTEGER,done_at INTEGER)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_queue(id TEXT PRIMARY KEY,account_key TEXT,kind TEXT,prompt TEXT,payload TEXT,status TEXT,result_text TEXT,created_at INTEGER,done_at INTEGER)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_image_result_chunks(job_id TEXT,idx INTEGER,data TEXT,PRIMARY KEY(job_id,idx))'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_image_face_chunks(job_id TEXT,idx INTEGER,data TEXT,PRIMARY KEY(job_id,idx))'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_db4_img_status ON ai_image_queue(status,created_at ASC)'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_db4_img_acct ON ai_image_queue(account_key,status,done_at DESC)'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_db4_q_status ON ai_queue(status,created_at ASC)'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_db4_q_acct ON ai_queue(account_key,status,done_at DESC)')]);
 creationReady=true}
const rateC=new Map();
function memRateC(k,lim,win){const now=Date.now();const a=(rateC.get(k)||[]).filter(t=>now-t<win);a.push(now);rateC.set(k,a);return a.length>lim}
function watcherOk(r,env){const k=r.headers.get('X-Watcher-Key')||'';return !!env.WATCHER_KEY&&k===env.WATCHER_KEY}
async function imgChunks(env,id){const ch=await env.DB.prepare('SELECT data FROM ai_image_result_chunks WHERE job_id=? ORDER BY idx ASC').bind(id).all();return (ch.results||[]).map(x=>x.data).join('')}
async function faceChunks(env,id){try{const ch=await env.DB.prepare('SELECT data FROM ai_image_face_chunks WHERE job_id=? ORDER BY idx ASC').bind(id).all();return (ch.results||[]).map(x=>x.data).join('')}catch(e){return ''}}
async function storeFaceChunks(env,id,img){await env.DB.prepare('DELETE FROM ai_image_face_chunks WHERE job_id=?').bind(id).run();for(let i=0,idx=0;i<img.length;i+=180000,idx++)await env.DB.prepare('INSERT INTO ai_image_face_chunks VALUES(?,?,?)').bind(id,idx,img.slice(i,i+180000)).run()}
async function storeImgChunks(env,id,img){await env.DB.prepare('DELETE FROM ai_image_result_chunks WHERE job_id=?').bind(id).run();
 for(let i=0,idx=0;i<img.length;i+=180000,idx++)await env.DB.prepare('INSERT INTO ai_image_result_chunks VALUES(?,?,?)').bind(id,idx,img.slice(i,i+180000)).run()}

async function handleCreation(r,env,p,u){

 if(r.method==='OPTIONS')return new Response(null,{status:204,headers:CORS_C});
 try{
  if(p==='/catalog'||p.startsWith('/catalog/')||p==='/karaoke'||p.startsWith('/karaoke/')||p==='/search'||p.startsWith('/video/'))
   return jsonC({ok:false,error:'video_not_db4',db:'db4'},410);
  await ensureCreation(env);
  if(p==='/ai-image/queue'&&r.method==='POST'){const ip=r.headers.get('CF-Connecting-IP')||'x';if(memRateC('q:'+ip,20,6e4))return jsonC({ok:false,error:'too many requests'},429);
   const b=await r.json().catch(()=>({}));const acct=String(b.account_key||'').slice(0,120),prompt=String(b.prompt||'').slice(0,4000);
   if(!acct||!prompt)return jsonC({ok:false,error:'account_key and prompt required'},400);
   const id='db4img-'+crypto.randomUUID();const count=Math.min(10,Math.max(1,+b.count||1));
   const face=String(b.face_image||'');if(face&&(!/^data:image\/(jpeg|png|webp);base64,/.test(face)||face.length>1400000))return jsonC({ok:false,error:'face_image invalid'},400);
   await env.DB.prepare('INSERT INTO ai_image_queue VALUES(?,?,?,?,?,?,?,?,?)').bind(id,acct,String(b.client_id||'').slice(0,120),prompt,count,'pending','',Date.now(),0).run();
   if(face)await storeFaceChunks(env,id,face);
   return jsonC({ok:true,id,status:'pending',db:'db4'})}
  if(p==='/ai-image/job'&&r.method==='GET'){const id=String(u.searchParams.get('id')||''),acct=String(u.searchParams.get('account_key')||'');
   const row=await env.DB.prepare('SELECT id,status,result_text,created_at,done_at FROM ai_image_queue WHERE id=? AND account_key=?').bind(id,acct).first();
   if(!row)return jsonC({ok:false,error:'not found'},404);
   return jsonC({ok:true,id:row.id,status:row.status,result_text:row.result_text||'',result_image:row.status==='done'?await imgChunks(env,id):'',db:'db4'})}
  if(p==='/ai-image/pending'&&r.method==='GET'){if(!watcherOk(r,env))return jsonC({ok:false,error:'watcher auth required'},401);
   const rows=await env.DB.prepare("SELECT id,account_key,prompt,count,created_at FROM ai_image_queue WHERE status='pending' ORDER BY created_at ASC LIMIT 20").all();
   const jobs=[];for(const row of(rows.results||[]))jobs.push({...row,face_image:await faceChunks(env,row.id)});return jsonC({ok:true,jobs,db:'db4'})}
  if(p==='/ai-image/complete'&&r.method==='POST'){if(!watcherOk(r,env))return jsonC({ok:false,error:'watcher auth required'},401);
   const b=await r.json().catch(()=>({}));const id=String(b.id||''),img=String(b.result_image||'');
   if(!id||!img)return jsonC({ok:false,error:'id and result_image required'},400);
   await storeImgChunks(env,id,img);
   const upd=await env.DB.prepare("UPDATE ai_image_queue SET status='done',result_text=?,done_at=? WHERE id=?").bind(String(b.result_text||'').slice(0,500),Date.now(),id).run();try{await env.DB.prepare('DELETE FROM ai_image_face_chunks WHERE job_id=?').bind(id).run()}catch(e){}
   return jsonC({ok:!!(upd.meta&&upd.meta.changes),id,status:'done',db:'db4'})}
  if(p==='/ai-image/mine'&&r.method==='GET'){const acct=String(u.searchParams.get('account_key')||'');
   if(!acct)return jsonC({ok:false,error:'account_key required'},400);
   const since=+u.searchParams.get('since')||0;
   const rows=await env.DB.prepare("SELECT id,prompt,count,created_at,done_at FROM ai_image_queue WHERE account_key=? AND status='done' AND done_at>? ORDER BY done_at DESC LIMIT 5").bind(acct,since).all();
   const jobs=[];for(const row of(rows.results||[])){const img=await imgChunks(env,row.id);if(img)jobs.push({id:row.id,prompt:row.prompt,result_image:img,done_at:row.done_at})}
   return jsonC({ok:true,jobs,db:'db4'})}
  if(p==='/ai-queue/submit'&&r.method==='POST'){const ip=r.headers.get('CF-Connecting-IP')||'x';if(memRateC('qq:'+ip,30,6e4))return jsonC({ok:false,error:'too many requests'},429);
   const b=await r.json().catch(()=>({}));const acct=String(b.account_key||'').slice(0,120),kind=String(b.kind||'ai').slice(0,40),prompt=String(b.prompt||'').slice(0,20000);
   if(!acct||!prompt)return jsonC({ok:false,error:'account_key and prompt required'},400);
   const id='db4ai-'+crypto.randomUUID();
   await env.DB.prepare('INSERT INTO ai_queue VALUES(?,?,?,?,?,?,?,?,?)').bind(id,acct,kind,prompt,JSON.stringify(b.payload||{}).slice(0,20000),'pending','',Date.now(),0).run();
   return jsonC({ok:true,id,status:'pending',db:'db4'})}
  if(p==='/ai-queue/job'&&r.method==='GET'){const id=String(u.searchParams.get('id')||''),acct=String(u.searchParams.get('account_key')||'');
   const row=await env.DB.prepare('SELECT id,kind,status,result_text FROM ai_queue WHERE id=? AND account_key=?').bind(id,acct).first();
   if(!row)return jsonC({ok:false,error:'not found'},404);
   return jsonC({ok:true,id:row.id,kind:row.kind,status:row.status,result_text:row.result_text||'',result_image:row.status==='done'?await imgChunks(env,id):'',db:'db4'})}
  if(p==='/ai-queue/pending'&&r.method==='GET'){if(!watcherOk(r,env))return jsonC({ok:false,error:'watcher auth required'},401);
   const rows=await env.DB.prepare("SELECT id,account_key,kind,prompt,payload,created_at FROM ai_queue WHERE status='pending' ORDER BY created_at ASC LIMIT 20").all();
   return jsonC({ok:true,jobs:rows.results||[],db:'db4'})}
  if(p==='/ai-queue/complete'&&r.method==='POST'){if(!watcherOk(r,env))return jsonC({ok:false,error:'watcher auth required'},401);
   const b=await r.json().catch(()=>({}));const id=String(b.id||''),img=String(b.result_image||'');
   if(!id)return jsonC({ok:false,error:'id required'},400);
   if(img)await storeImgChunks(env,id,img);
   const upd=await env.DB.prepare("UPDATE ai_queue SET status='done',result_text=?,done_at=? WHERE id=?").bind(String(b.result_text||'').slice(0,60000),Date.now(),id).run();
   return jsonC({ok:!!(upd.meta&&upd.meta.changes),id,status:'done',db:'db4'})}
  return jsonC({ok:false,error:'unknown route',db:'db4'},404);
 }catch(e){return jsonC({ok:false,error:String(e&&e.message||e).slice(0,300),db:'db4'},500)}
}

let dvReady=false;
/* web275 Oun 2026-12-30: Add Friend -> phone system notification
   immediately; Confirm -> phone system notification immediately.
   DB4 owns notifications/push (DB3 people/account, DB1+DB2 video).
   Real people only: starter/bot/channel targets never get outside
   push. One request row per pair, notify only on real state change,
   so repeats never duplicate. */
async function ensureFriendTable(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS friend_requests(id TEXT PRIMARY KEY,from_id TEXT,to_id TEXT,status TEXT,created_at INTEGER,decided_at INTEGER)').run();
 await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_pair ON friend_requests(from_id,to_id)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_friend_to ON friend_requests(to_id,status,created_at DESC)').run();
 await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_friend_from ON friend_requests(from_id,status,created_at DESC)').run();
}
function friendPersonOut(u){
 const av=(u&&typeof u.avatar==='string'&&u.avatar.length>20&&u.avatar.length<300000)?u.avatar:'';
 return{id:u.id,name:u.name||'PANDY',user:u.username||'',username:u.username||'',photo:av,avatarData:av,avatar:av};
}
async function friendResolveTarget(env,b){
 const toId=String(b.to_user_id||b.target_id||'').slice(0,80);
 const toUser=String(b.to_username||'').replace(/^@/,'').slice(0,80);
 const toName=String(b.to_name||'').slice(0,80);
 let t=null;
 if(toId)t=await env.DB.prepare('SELECT id,name,username,avatar FROM users WHERE id=?').bind(toId).first();
 if(!t&&toUser)t=await env.DB.prepare('SELECT id,name,username,avatar FROM users WHERE lower(username)=lower(?)').bind(toUser).first();
 if(!t&&toName){const rows=await env.DB.prepare('SELECT id,name,username,avatar FROM users WHERE name=? LIMIT 2').bind(toName).all();
  if((rows.results||[]).length===1)t=rows.results[0];}
 return t;
}
function friendIsBotRow(u){
 if(!u)return true;
 const un=String(u.username||'').toLowerCase(),nm=String(u.name||'');
 return /^auto\d+_\d+$/.test(String(u.id||''))||/^(pandytest|test\d|qa)/.test(un)||nm==='PANDY Channel'||nm==='PANDY Music';
}

export default{async fetch(r,env,ctx){
 reqOrigin=r.headers.get('Origin')||'';
 if(r.method==='OPTIONS')return json({});
 const u=new URL(r.url),p=u.pathname;
 /* web274 fixed assignment: video (karaoke/catalog/search) is DB1+DB2
    daily pulling only - never DB4. Creation queue stays DB4. */
 if(p==='/karaoke'||p.startsWith('/karaoke/')||p==='/catalog'||p.startsWith('/catalog/')||p==='/search'||p.startsWith('/search/')||p.startsWith('/video/'))
  return json({ok:false,error:'video_not_db4',db:'db4'},410);
 if(p.startsWith('/ai-image/')||p.startsWith('/ai-queue/'))return handleCreation(r,env,p,u);if(Number(r.headers.get('Content-Length')||0)>16000000)return json({error:'payload too large'},413);const b=(r.method==='GET'||p==='/dub-video/chunkbin'||p==='/dub-video/play-chunk')?{}:await body(r);
 const sc=secCtx(r);
 try{
  if(p==='/health')return await healthResponse(env);
  if(!p.startsWith('/dub-video'))await ensureSchemaOnce(env);
  /* Ban gate: blocked everywhere on this site/API. Owner exempt. */
  const banHit=(p.startsWith('/dub-video')&&r.method==='GET')?null:await secBanned(env,sc,'');
  if(banHit){const buid=await auth(r,env);if(!(buid&&await isOwner(env,buid)))return json({error:'disabled',message:'⛔ គណនី/ឧបករណ៍នេះត្រូវបានបិទ ដោយសារការព្យាយាមវាយប្រហារ PANDY។',reason:banHit.reason,until:banHit.until},403)}
  /* Injection scan: embedded hack HTML/script/SQL in fields. Owner
     Report + AI builder/game prompts legitimately discuss code - exempt. */
  if(r.method==='POST'&&!['/owner/report','/ai-creations/sync','/ai-creations/item','/client-error','/channel/videos','/cv-file','/translate','/tts','/dub-asr','/dub-video/init','/dub-video/chunk','/dub-video/complete'].includes(p)){
   const hit=secScan(b,0)||secScan(Object.fromEntries(u.searchParams),0);
   if(hit){const huid=await auth(r,env);if(!(huid&&await isOwner(env,huid))){
     if(/^\/(login|signup|otp|auth|session|admin|account)/.test(p)){await secLog(env,sc,'injection',hit,p,huid||'');await secBan(env,sc,'injection '+p,7,huid||'')}
     else await secStrike(env,sc,'injection',hit,p,huid||'',3,7);
     return json({error:'disabled',message:'⛔ ត្រូវបានបិទ៖ រកឃើញកូដវាយប្រហារ (script/SQL injection)។'},403)}}}

  if(p==='/client-error'&&r.method==='POST'){if(await secCount(env,sc,'client_error',36e5)>=60)return json({ok:true,recorded:false});await secLog(env,sc,'client_error','','/client-error','');await env.DB.prepare('CREATE TABLE IF NOT EXISTS client_errors(id TEXT PRIMARY KEY,fingerprint TEXT,kind TEXT,message TEXT,view TEXT,theme TEXT,count INTEGER DEFAULT 1,first_at INTEGER,last_at INTEGER)').run();
   const kind=String(b.kind||'error').slice(0,30),message=String(b.message||'').slice(0,300),view=String(b.view||'').slice(0,40),theme=String(b.theme||'').slice(0,10);
   if(!message)return json({error:'message required'},400);
   const fp=(await hash(kind+'|'+message+'|'+view)).slice(0,24),now=Date.now();
   const old=await env.DB.prepare('SELECT id,count FROM client_errors WHERE fingerprint=? AND last_at>? ORDER BY last_at DESC LIMIT 1').bind(fp,now-864e5).first();
   if(old){await env.DB.prepare('UPDATE client_errors SET count=count+1,last_at=? WHERE id=?').bind(now,old.id).run();return json({ok:true,deduped:true,count:(old.count||1)+1})}
   await env.DB.prepare('INSERT INTO client_errors VALUES(?,?,?,?,?,?,1,?,?)').bind(id(),fp,kind,message,view,theme,now,now).run();
   await env.DB.prepare('DELETE FROM client_errors WHERE id IN (SELECT id FROM client_errors ORDER BY last_at DESC LIMIT -1 OFFSET 500)').run();
   try{await notifyOwners(env,{kind:'client_error',actorId:fp,actorName:'PANDY Health',body:'⚠️ PANDY មានបញ្ហា ('+kind+'): '+message.slice(0,100),url:'pandy.html',dedupeMs:864e5})}catch(e){}
   return json({ok:true,recorded:true})}
  if(p==='/stats'){const dayStart=Math.floor((Date.now()+7*36e5)/864e5)*864e5-7*36e5; /* Cambodia midnight */
   const ru=await env.DB.prepare("SELECT COUNT(*) n FROM users WHERE username NOT GLOB 'test[0-9]*'").first();
   const rut=await env.DB.prepare("SELECT COUNT(*) n FROM users WHERE username NOT GLOB 'test[0-9]*' AND created_at>=?").bind(dayStart).first();
   const rv=await env.DB.prepare('SELECT COUNT(*) n FROM real_views').first();
   const rvt=await env.DB.prepare('SELECT COUNT(*) n FROM real_views WHERE created_at>=?').bind(dayStart).first();
   const byc=await env.DB.prepare('SELECT country,COUNT(*) n FROM real_views GROUP BY country').all();
   const views_by_country={};for(const row of byc.results||[])views_by_country[row.country||'KH']=row.n;
   return json({ok:true,real_users:ru.n||0,real_users_today:rut.n||0,real_views:rv.n||0,real_views_today:rvt.n||0,views_by_country})}

  if(p==='/translate'&&r.method==='POST'){const uidTr=await auth(r,env);if(!uidTr)return json({error:'login required'},401);if(memRate('translate:'+uidTr,180,36e5))return json({error:'too many requests'},429);
   const TR_LANGS={km:'km',en:'en',zh:'zh-CN',vi:'vi',ko:'ko',ja:'ja',fr:'fr',es:'es',pt:'pt',de:'de',it:'it',ru:'ru',ar:'ar',hi:'hi',id:'id',ms:'ms',fil:'tl',lo:'lo',my:'my',bn:'bn'};
   const tl=TR_LANGS[String(b.lang||'').slice(0,8)];const text=String(b.text||'').trim().slice(0,1400);
   if(!tl||!text)return json({error:'text or language invalid'},400);
   try{const up=await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl='+encodeURIComponent(tl)+'&dt=t&q='+encodeURIComponent(text),{headers:{'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15'}});
   if(!up.ok)return json({error:'translate unavailable'},502);
   const d=await up.json();const out=(Array.isArray(d)&&Array.isArray(d[0]))?d[0].map(x=>x&&x[0]?x[0]:'').join('').trim():'';
   if(!out)return json({error:'translate unavailable'},502);
   return json({ok:true,text:out,from:(d[2]||''),lang:String(b.lang||'')})}catch(e){return json({error:'translate unavailable'},502)}}

  /* Oun 2026-12-29 06:36: Ai Dub movie is uploaded INTO his server
     (chunked, account-owned, resumable) so the server knows the video,
     streams it back fast with Range, and playback is not broken.
     D1 chunks (R2 not enabled); one current movie per account. */
  if(p.startsWith('/dub-video')){
   const DV_CHUNK=524288,DV_MAX=314572800;
   const dvTables=async()=>{if(dvReady)return;await env.DB.prepare('CREATE TABLE IF NOT EXISTS dub_videos(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,type TEXT,size INTEGER,duration REAL,chunk_size INTEGER,total_chunks INTEGER,status TEXT,stream_hash TEXT,created_at INTEGER,updated_at INTEGER)').run();try{await env.DB.prepare("ALTER TABLE dub_videos ADD COLUMN kind TEXT DEFAULT 'orig'").run()}catch(e){}try{await env.DB.prepare('ALTER TABLE dub_videos ADD COLUMN orig_id TEXT').run()}catch(e){}await env.DB.prepare('CREATE TABLE IF NOT EXISTS dub_video_chunks(video_id TEXT,idx INTEGER,data TEXT,bytes INTEGER,PRIMARY KEY(video_id,idx))').run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_dub_videos_user ON dub_videos(user_id,updated_at DESC)').run();dvReady=true};
   const dvToken=async(row)=>{const tok=b64u(crypto.getRandomValues(new Uint8Array(32)));await env.DB.prepare('UPDATE dub_videos SET stream_hash=? WHERE id=?').bind(await hash(tok),row.id).run();return tok};
   const dvOut=(row,tok)=>({ok:true,id:row.id,name:row.name,type:row.type,size:row.size,duration:row.duration||0,chunk_size:row.chunk_size,total_chunks:row.total_chunks,status:row.status,kind:row.kind||'orig',orig_id:row.orig_id||'',stream_token:tok||''});
   if(p==='/dub-video/init'&&r.method==='POST'){const uidDv=await auth(r,env);if(!uidDv)return json({error:'login required'},401);await dvTables();
    const size=Math.floor(Number(b.size)||0),name=String(b.name||'video.mp4').slice(0,180),type=String(b.type||'video/mp4').slice(0,80);
    if(size<1024||size>DV_MAX)return json({error:'វីដេអូធំពេក សូមដាក់វីដេអូក្រោម 300MB'},413);
    if(!/^video\//.test(type)&&!/\.(mp4|mov|m4v|webm|mkv)$/i.test(name))return json({error:'video invalid'},400);
    const total=Math.ceil(size/DV_CHUNK),now=Date.now();
    /* Resume the same unfinished upload (same account/name/size). */
    let row=await env.DB.prepare("SELECT * FROM dub_videos WHERE user_id=? AND name=? AND size=? AND status='uploading' ORDER BY updated_at DESC LIMIT 1").bind(uidDv,name,size).first().catch(()=>null);
    if(!row){const vid='vid-'+id();await env.DB.prepare('INSERT INTO dub_videos(id,user_id,name,type,size,duration,chunk_size,total_chunks,status,stream_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(vid,uidDv,name,type,size,Number(b.duration)||0,DV_CHUNK,total,'uploading','',now,now).run();row={id:vid,user_id:uidDv,name,type,size,duration:Number(b.duration)||0,chunk_size:DV_CHUNK,total_chunks:total,status:'uploading'}}
    else if(row.chunk_size!==DV_CHUNK){await env.DB.prepare('DELETE FROM dub_video_chunks WHERE video_id=?').bind(row.id).run();await env.DB.prepare('UPDATE dub_videos SET chunk_size=?,total_chunks=?,duration=?,updated_at=? WHERE id=?').bind(DV_CHUNK,total,Number(b.duration)||row.duration||0,now,row.id).run();row.chunk_size=DV_CHUNK;row.total_chunks=total}
    else await env.DB.prepare('UPDATE dub_videos SET duration=?,updated_at=? WHERE id=?').bind(Number(b.duration)||row.duration||0,now,row.id).run();
    const got=await env.DB.prepare('SELECT idx FROM dub_video_chunks WHERE video_id=? ORDER BY idx ASC').bind(row.id).all();
    return json({...dvOut(row,''),received:(got.results||[]).map(x=>x.idx)})}
   if(p==='/dub-video/chunk'&&r.method==='POST'){const uidDv=await auth(r,env);if(!uidDv)return json({error:'login required'},401);if(memRate('dubvid:'+uidDv,30000,36e5))return json({error:'too many requests'},429);await dvTables();
    const vid=String(b.id||'').slice(0,80),idx=Math.floor(Number(b.idx)),data=String(b.data||'');
    if(!/^vid-[A-Za-z0-9-]+$/.test(vid)||idx<0||data.length<100||data.length>900000||!/^[A-Za-z0-9+/=]+$/.test(data))return json({error:'chunk invalid'},400);
    const row=await env.DB.prepare('SELECT * FROM dub_videos WHERE id=?').bind(vid).first().catch(()=>null);
    if(!row)return json({error:'video not found'},404);
    if(row.user_id!==uidDv&&!(await isOwner(env,uidDv)))return json({error:'owner only'},403);
    if(idx>=row.total_chunks)return json({error:'chunk invalid'},400);
    let bytes=0;try{bytes=atob(data).length}catch(e){return json({error:'chunk invalid'},400)}
    const expect=Math.min(row.chunk_size,row.size-idx*row.chunk_size);
    if(bytes!==expect)return json({error:'chunk size mismatch'},400);
    await env.DB.prepare('INSERT OR REPLACE INTO dub_video_chunks VALUES(?,?,?,?)').bind(vid,idx,data,bytes).run();
    await env.DB.prepare('UPDATE dub_videos SET updated_at=? WHERE id=?').bind(Date.now(),vid).run();
    return json({ok:true,idx,bytes})}
   if(p==='/dub-video/chunkbin'&&r.method==='POST'){const uidDv=await auth(r,env);if(!uidDv)return json({error:'login required'},401);await dvTables();
    const vid=String(u.searchParams.get('id')||'').slice(0,80),idx=Math.floor(Number(u.searchParams.get('idx')));
    if(!/^vid-[A-Za-z0-9-]+$/.test(vid)||idx<0)return json({error:'chunk invalid'},400);
    const row=await env.DB.prepare('SELECT * FROM dub_videos WHERE id=?').bind(vid).first().catch(()=>null);
    if(!row)return json({error:'video not found'},404);
    if(row.user_id!==uidDv&&!(await isOwner(env,uidDv)))return json({error:'owner only'},403);
    if(idx>=row.total_chunks)return json({error:'chunk invalid'},400);
    const buf=new Uint8Array(await r.arrayBuffer());
    const expect=Math.min(row.chunk_size,row.size-idx*row.chunk_size);
    if(buf.length!==expect)return json({error:'chunk size mismatch'},400);
    try{await env.DB.prepare('INSERT OR REPLACE INTO dub_video_chunks VALUES(?,?,?,?)').bind(vid,idx,buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),buf.length).run()}catch(e){return json({error:'chunk store',detail:String(e&&e.message||e).slice(0,200)},500)}
    return json({ok:true,idx,bytes:buf.length})}
   if(p==='/dub-video/complete'&&r.method==='POST'){const uidDv=await auth(r,env);if(!uidDv)return json({error:'login required'},401);await dvTables();
    const vid=String(b.id||'').slice(0,80);
    const row=await env.DB.prepare('SELECT * FROM dub_videos WHERE id=?').bind(vid).first().catch(()=>null);
    if(!row)return json({error:'video not found'},404);
    if(row.user_id!==uidDv&&!(await isOwner(env,uidDv)))return json({error:'owner only'},403);
    const agg=await env.DB.prepare('SELECT COUNT(*) n,COALESCE(SUM(bytes),0) total,MIN(idx) mn,MAX(idx) mx FROM dub_video_chunks WHERE video_id=?').bind(vid).first();
    if(!agg||agg.n!==row.total_chunks||agg.total!==row.size||agg.mn!==0||agg.mx!==row.total_chunks-1)return json({error:'upload incomplete',received:agg?agg.n:0,total_chunks:row.total_chunks},409);
    const dur=Number(b.duration)||row.duration||0;
    await env.DB.prepare("UPDATE dub_videos SET status='ready',duration=?,updated_at=? WHERE id=?").bind(dur,Date.now(),vid).run();
    /* Keep only the current movie per account: free old chunk space. */
    try{const olds=await env.DB.prepare('SELECT id FROM dub_videos WHERE user_id=? AND id<>? AND COALESCE(orig_id,\'\')<>?').bind(row.user_id,vid,vid).all();for(const o of olds.results||[]){await env.DB.prepare('DELETE FROM dub_video_chunks WHERE video_id=?').bind(o.id).run();await env.DB.prepare('DELETE FROM dub_videos WHERE id=?').bind(o.id).run()}}catch(e){}
    row.status='ready';row.duration=dur;
    return json(dvOut(row,await dvToken(row)))}
   if(p==='/dub-video/latest'&&r.method==='GET'){const uidDv=await auth(r,env);if(!uidDv)return json({error:'login required'},401);await dvTables();
    const row=await env.DB.prepare("SELECT * FROM dub_videos WHERE user_id=? AND status='ready' ORDER BY (kind='play') DESC,updated_at DESC LIMIT 1").bind(uidDv).first().catch(()=>null);
    if(!row)return json({ok:true,video:null});
    return json({ok:true,video:dvOut(row,await dvToken(row))})}
  if(p.startsWith('/dub-video/play-')){
   /* FFmpeg 720p play copy uploaded binary by Muse hook (report_id
      is the credential: must be a pending [AI_DUB_TRANSCODE] report
      whose user owns the original). Binary chunks = cheap stream. */
   const rid=String(u.searchParams.get('rid')||'').slice(0,80),orig=String(u.searchParams.get('orig')||'').slice(0,80);
   const rep=await env.DB.prepare('SELECT user_id,message,status FROM owner_reports WHERE id=?').bind(rid).first().catch(()=>null);
   if(!rep||!['pending','done'].includes(rep.status)||!String(rep.message||'').startsWith('[AI_DUB_TRANSCODE]'))return json({error:'report invalid'},403);
   const orow=await env.DB.prepare('SELECT * FROM dub_videos WHERE id=?').bind(orig).first().catch(()=>null);
   if(!orow||orow.user_id!==rep.user_id)return json({error:'video not found'},404);
   await dvTables();
   if(p==='/dub-video/play-init'&&r.method==='POST'){
    const size=Math.floor(Number(b.size)||0);if(size<1024||size>DV_MAX)return json({error:'size invalid'},400);
    const cs=262144,total=Math.ceil(size/cs),now=Date.now();
    const olds=await env.DB.prepare("SELECT id FROM dub_videos WHERE orig_id=? AND kind='play'").bind(orig).all();
    for(const o of olds.results||[]){await env.DB.prepare('DELETE FROM dub_video_chunks WHERE video_id=?').bind(o.id).run();await env.DB.prepare('DELETE FROM dub_videos WHERE id=?').bind(o.id).run()}
    const vid='vid-'+id();const name=(orow.name.replace(/\.[^.]+$/,'')||'video')+'-720p.mp4';
    await env.DB.prepare('INSERT INTO dub_videos(id,user_id,name,type,size,duration,chunk_size,total_chunks,status,stream_hash,created_at,updated_at,kind,orig_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(vid,rep.user_id,name,'video/mp4',size,Number(b.duration)||orow.duration||0,cs,total,'uploading','',now,now,'play',orig).run();
    return json({ok:true,id:vid,chunk_size:cs,total_chunks:total})}
   if(p==='/dub-video/play-chunk'&&r.method==='POST'){
    const vid=String(u.searchParams.get('id')||'').slice(0,80),idx=Math.floor(Number(u.searchParams.get('idx')));
    const row=await env.DB.prepare("SELECT * FROM dub_videos WHERE id=? AND kind='play' AND orig_id=?").bind(vid,orig).first().catch(()=>null);
    if(!row||idx<0||idx>=row.total_chunks)return json({error:'chunk invalid'},400);
    const buf=new Uint8Array(await r.arrayBuffer());
    const expect=Math.min(row.chunk_size,row.size-idx*row.chunk_size);
    if(buf.length!==expect)return json({error:'chunk size mismatch'},400);
    await env.DB.prepare('INSERT OR REPLACE INTO dub_video_chunks VALUES(?,?,?,?)').bind(vid,idx,buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),buf.length).run();
    return json({ok:true,idx,bytes:buf.length})}
   if(p==='/dub-video/play-complete'&&r.method==='POST'){
    const vid=String(b.id||'').slice(0,80);
    const row=await env.DB.prepare("SELECT * FROM dub_videos WHERE id=? AND kind='play' AND orig_id=?").bind(vid,orig).first().catch(()=>null);
    if(!row)return json({error:'video not found'},404);
    const agg=await env.DB.prepare('SELECT COUNT(*) n,COALESCE(SUM(bytes),0) total FROM dub_video_chunks WHERE video_id=?').bind(vid).first();
    if(!agg||agg.n!==row.total_chunks||agg.total!==row.size)return json({error:'upload incomplete',received:agg?agg.n:0},409);
    await env.DB.prepare("UPDATE dub_videos SET status='ready',updated_at=? WHERE id=?").bind(Date.now(),vid).run();
    row.status='ready';return json(dvOut(row,''))}
   return json({error:'not found'},404)}
   if(p==='/dub-video'&&(r.method==='GET'||r.method==='HEAD')){await dvTables();
    const vid=String(u.searchParams.get('id')||'').slice(0,80),tok=String(u.searchParams.get('t')||'').slice(0,120);
    const row=await env.DB.prepare('SELECT * FROM dub_videos WHERE id=?').bind(vid).first().catch(()=>null);
    if(!row||row.status!=='ready')return json({error:'video not found'},404);
    let allowed=false;
    if(tok&&row.stream_hash&&ctEq(await hash(tok),row.stream_hash))allowed=true;
    if(!allowed){const uidDv=await auth(r,env);if(uidDv&&(row.user_id===uidDv||await isOwner(env,uidDv)))allowed=true}
    if(!allowed)return json({error:'login required'},401);
    const size=row.size;let start=0,end=size-1,partial=false;
    const range=r.headers.get('Range')||'';
    const m=/^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if(m&&(m[1]!==''||m[2]!=='')){partial=true;
     if(m[1]===''){const suf=Math.min(size,Number(m[2])||0);start=size-suf;end=size-1}
     else{start=Number(m[1]);end=m[2]===''?size-1:Math.min(size-1,Number(m[2]))}
     if(start>end||start>=size)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size,'Accept-Ranges':'bytes'}});
     /* Cap one response so a small phone streams, never downloads all. */
     if(end-start+1>262144)end=start+262143;
    }else if(size>262144){partial=true;end=262143}
    const h={'Content-Type':row.type||'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff','Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key,X-Device-Id,Range','Access-Control-Allow-Methods':'GET,HEAD,OPTIONS','Access-Control-Expose-Headers':'Content-Range,Accept-Ranges,Content-Length','Vary':'Origin,Range','Content-Length':String(end-start+1)};
    if(partial)h['Content-Range']='bytes '+start+'-'+end+'/'+size;
    if(/^https:\/\/(movai-78r6\.onrender\.com|pandy\.[a-z0-9-]+\.workers\.dev|hoeunsok138\.github\.io)$/.test(reqOrigin))h['Access-Control-Allow-Origin']=reqOrigin;
    if(r.method==='HEAD')return new Response(null,{status:partial?206:200,headers:h});
    const cs=row.chunk_size,first=Math.floor(start/cs),last=Math.floor(end/cs);
    const rows=await env.DB.prepare('SELECT idx,data FROM dub_video_chunks WHERE video_id=? AND idx>=? AND idx<=? ORDER BY idx ASC').bind(vid,first,last).all();
    const parts=(rows.results||[]).map(x=>{if(typeof x.data!=='string')return new Uint8Array(x.data);const bin=atob(x.data),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u});
    if(parts.length!==last-first+1)return json({error:'video incomplete'},409);
    const bin=new Uint8Array(end-start+1);let off=0;
    for(let i=0;i<parts.length;i++){const chunkStart=(first+i)*cs;const a=Math.max(start,chunkStart)-chunkStart;const b2=Math.min(end,chunkStart+parts[i].length-1)-chunkStart;bin.set(parts[i].subarray(a,b2+1),off);off+=b2-a+1}
    return new Response(bin,{status:partial?206:200,headers:h})}
  }
  if(p==='/dub-audio'&&r.method==='GET'){const uidDa=await auth(r,env);if(!uidDa)return json({error:'login required'},401);
   const aid=String(u.searchParams.get('id')||'').slice(0,80);
   if(!/^[A-Za-z0-9-]+$/.test(aid))return json({error:'audio invalid'},400);
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS dub_audio(id TEXT PRIMARY KEY,user_id TEXT,report_id TEXT,created_at INTEGER)').run();
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS dub_audio_chunks(audio_id TEXT,idx INTEGER,data TEXT,PRIMARY KEY(audio_id,idx))').run();
   const meta=await env.DB.prepare('SELECT user_id FROM dub_audio WHERE id=?').bind(aid).first().catch(()=>null);
   if(!meta)return json({error:'audio not found'},404);
   if(meta.user_id!==uidDa&&!(await isOwner(env,uidDa)))return json({error:'owner only'},403);
   const rows=await env.DB.prepare('SELECT data FROM dub_audio_chunks WHERE audio_id=? ORDER BY idx ASC').bind(aid).all();
   const parts=(rows.results||[]).map(x=>typeof x.data==='string'?Uint8Array.from(atob(x.data),c=>c.charCodeAt(0)):new Uint8Array(x.data));
   const total=parts.reduce((n,x)=>n+x.length,0);if(!total)return json({error:'audio not found'},404);
   const bin=new Uint8Array(total);let offDa=0;for(const x of parts){bin.set(x,offDa);offDa+=x.length}
   const h={'Content-Type':'audio/mpeg','Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff','Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key,X-Device-Id,X-Watcher-Key','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Vary':'Origin'};
   if(/^https:\/\/(movai-78r6\.onrender\.com|pandy\.[a-z0-9-]+\.workers\.dev|hoeunsok138\.github\.io)$/.test(reqOrigin))h['Access-Control-Allow-Origin']=reqOrigin;
   return new Response(bin,{status:200,headers:h})}
  if(p==='/voice-sample'&&r.method==='GET'){const uidVs=await auth(r,env);if(!uidVs)return json({error:'login required'},401);
   const character=String(u.searchParams.get('character')||'').slice(0,16);
   if(!EDGE_CHARS[character])return json({error:'character invalid'},400);
   const row=await env.DB.prepare('SELECT data FROM voice_samples WHERE character=?').bind(character).first().catch(()=>null);
   if(!row||!row.data)return json({error:'sample not found'},404);
   const bin=Uint8Array.from(atob(row.data),c=>c.charCodeAt(0));
   const h={'Content-Type':'audio/mpeg','Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff','Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key,X-Device-Id,X-Watcher-Key','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Expose-Headers':'X-Pandy-Voice','Vary':'Origin','X-Pandy-Voice':'approved-'+character};
   if(/^https:\/\/(movai-78r6\.onrender\.com|pandy\.[a-z0-9-]+\.workers\.dev|hoeunsok138\.github\.io)$/.test(reqOrigin))h['Access-Control-Allow-Origin']=reqOrigin;
   return new Response(bin,{status:200,headers:h})}
  if(p==='/tts'&&r.method==='POST'){const uidTts=await auth(r,env);if(!uidTts)return json({error:'login required'},401);if(memRate('tts:'+uidTts,1200,36e5))return json({error:'too many requests'},429);
   const TTS_LANGS={km:'km',en:'en',zh:'zh-CN',vi:'vi',ko:'ko',ja:'ja',fr:'fr',es:'es',pt:'pt',de:'de',it:'it',ru:'ru',ar:'ar',hi:'hi',id:'id',ms:'ms',fil:'tl',lo:'lo',my:'my',bn:'bn'};
   const tl=TTS_LANGS[String(b.lang||'').slice(0,8)];const text=String(b.text||'').trim().slice(0,200);
   if(!tl||!text)return json({error:'text or language invalid'},400);
   const character=String(b.character||'').slice(0,16);
   if(EDGE_CHARS[character]){
    /* Oun: preview voice must be EXACTLY the dub voice, never a
       different substituted voice. Neural only, retry, else honest error. */
    for(let att=0;att<4;att++){
     try{const neural=await edgeTTS(text,String(b.lang||'').slice(0,8),character);
      if(neural&&neural.byteLength>500){
       const h={'Content-Type':'audio/mpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key,X-Device-Id,X-Watcher-Key','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Expose-Headers':'X-Pandy-Voice','Vary':'Origin','X-Pandy-Voice':'neural-'+character};
       if(/^https:\/\/(movai-78r6\.onrender\.com|pandy\.[a-z0-9-]+\.workers\.dev|hoeunsok138\.github\.io)$/.test(reqOrigin))h['Access-Control-Allow-Origin']=reqOrigin;
       return new Response(neural,{status:200,headers:h})}
     }catch(e){}
    }
    return json({error:'សំឡេងតួអង្គមិនទាន់បាន សូមសាកម្ដងទៀត'},502);
   }
   const up=await fetch('https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl='+encodeURIComponent(tl)+'&q='+encodeURIComponent(text),{headers:{'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15'}});
   if(!up.ok||!(up.headers.get('Content-Type')||'').includes('audio'))return json({error:'voice unavailable'},502);
   const h={'Content-Type':'audio/mpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key,X-Device-Id,X-Watcher-Key','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Vary':'Origin'};
   if(/^https:\/\/(movai-78r6\.onrender\.com|pandy\.[a-z0-9-]+\.workers\.dev|hoeunsok138\.github\.io)$/.test(reqOrigin))h['Access-Control-Allow-Origin']=reqOrigin;
   const buf=await up.arrayBuffer();return new Response(buf,{status:200,headers:h})}
  if(p==='/dub-asr'&&r.method==='POST'){const uidAsr=await auth(r,env);if(!uidAsr)return json({error:'login required'},401);if(memRate('dubasr:'+uidAsr,900,36e5))return json({error:'too many requests'},429);
   const ASR_LANGS={km:'km-KH',en:'en-US',zh:'zh-CN',vi:'vi-VN',ko:'ko-KR',ja:'ja-JP',fr:'fr-FR',es:'es-ES',pt:'pt-PT',de:'de-DE',it:'it-IT',ru:'ru-RU',ar:'ar-SA',hi:'hi-IN',id:'id-ID',ms:'ms-MY',fil:'fil-PH',lo:'lo-LA',my:'my-MM',bn:'bn-BD'};
   const tl=ASR_LANGS[String(b.lang||'').slice(0,8)];const audio=String(b.audio||'');
   if(!tl||audio.length<1000||audio.length>1200000||!/^[A-Za-z0-9+/=]+$/.test(audio))return json({error:'audio or language invalid'},400);
   try{const bin=Uint8Array.from(atob(audio),c=>c.charCodeAt(0));
   let up=null;for(let att=0;att<4;att++){up=await fetch('https://www.google.com/speech-api/v2/recognize?client=chromium&lang='+encodeURIComponent(tl)+'&maxAlternatives=3&pFilter=0&key=AIzaSyBOti4mM-6x9WDnZIjIeyEU21OpBXqWBgw',{method:'POST',headers:{'Content-Type':'audio/l16; rate=16000','User-Agent':'Mozilla/5.0'},body:bin});if(up.ok)break}
   if(!up||!up.ok)return json({error:'speech unavailable'},502);
   const txt=await up.text();let best=null;
   for(const line of txt.split('\n')){if(!line.trim())continue;try{const d=JSON.parse(line);const alt=d&&d.result&&d.result[0]&&d.result[0].alternative&&d.result[0].alternative[0];if(alt&&alt.transcript)best=alt}catch(e){}}
   return json({ok:true,text:best?String(best.transcript).trim():'',confidence:best?Number(best.confidence||0):0,lang:String(b.lang||'')})}catch(e){return json({error:'speech unavailable'},502)}}
  if(p==='/cv-file'&&r.method==='POST'){const uidCv=await auth(r,env);if(!uidCv)return json({error:'login required'},401);if(memRate('cvfile:'+uidCv,30,36e5))return json({error:'too many requests'},429);
   const html=String(b.html||'');if(html.length<100||html.length>200000||!/<html[\s>]/i.test(html))return json({error:'cv file invalid'},400);
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS cv_files(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,html TEXT,created_at INTEGER)').run();
   const cid=id();await env.DB.prepare('INSERT INTO cv_files VALUES(?,?,?,?,?)').bind(cid,uidCv,String(b.name||'CV').slice(0,80),html,Date.now()).run();
   return json({ok:true,id:cid},201)}
  if(p.startsWith('/cv-file/')&&r.method==='GET'){const cid=p.slice(9);if(!/^[A-Za-z0-9-]{8,64}$/.test(cid))return json({error:'not found'},404);
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS cv_files(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,html TEXT,created_at INTEGER)').run();
   const row=await env.DB.prepare('SELECT name,html,created_at FROM cv_files WHERE id=?').bind(cid).first();
   if(!row)return json({error:'not found'},404);
   return json({ok:true,name:row.name,html:row.html,created_at:row.created_at})}
  if(p==='/push/vapid'){const k=await vapidKeys(env);return json({ok:true,publicKey:k.public_b64})}
  if(p==='/push/subscribe'&&r.method==='POST'){const sub=b.subscription||b;const endpoint=String(sub.endpoint||'');const keys=sub.keys||{};
   if(!endpoint.startsWith('https://')||endpoint.length>2000||!pushHostOk(endpoint)||!keys.p256dh||!keys.auth||String(keys.p256dh).length>300||String(keys.auth).length>100)return json({error:'subscription invalid'},400);if(memRate('pushsub:'+sc.ip,30,36e5))return json({error:'too many requests'},429);
   const uid2=await auth(r,env);
   let subUser=String(b.username||'').slice(0,80),subName=String(b.name||'').slice(0,80),subPhone=String(b.phone||'').slice(0,40);
   if(uid2){const ur=await env.DB.prepare('SELECT username,name,phone FROM users WHERE id=?').bind(uid2).first();if(ur){subUser=ur.username||subUser;subName=ur.name||subName;subPhone=ur.phone||subPhone}}
   else{/* Unauthenticated subscribe must never claim an existing account's
      identity (that stole OTP push codes) nor overwrite a bound endpoint. */
    const bound=await env.DB.prepare('SELECT user_id FROM push_subs WHERE endpoint=?').bind(endpoint).first();
    if(bound&&bound.user_id)return json({error:'login required'},401);
    if(subUser||subName||subPhone){const exU=await env.DB.prepare('SELECT id FROM users WHERE username=? OR name=? OR phone=?').bind(subUser,subName,subPhone).first();if(exU){subUser='';subName='';subPhone=''}}}
   const bound2=await env.DB.prepare('SELECT user_id FROM push_subs WHERE endpoint=?').bind(endpoint).first();
   /* web299: presenting this device endpoint while authenticated is device proof; rebind to current account (account switch / pre-login subscribe) so chat push reaches the right person. */
   await env.DB.prepare('INSERT OR REPLACE INTO push_subs VALUES(?,?,?,?,?,?,?,?,?,?)').bind(endpoint,uid2||'',subUser,subName,subPhone,String(keys.p256dh),String(keys.auth),String(b.lang||'kh').slice(0,8),Date.now(),Date.now()).run();
   return json({ok:true,subscribed:true,user_id:uid2||'',username:subUser})}
  if(p==='/push/unsubscribe'&&r.method==='POST'){const uidU=await auth(r,env);const epU=String(b.endpoint||'');const rowU=await env.DB.prepare('SELECT user_id FROM push_subs WHERE endpoint=?').bind(epU).first();if(rowU&&rowU.user_id&&rowU.user_id!==uidU)return json({error:'login required'},401);await env.DB.prepare('DELETE FROM push_subs WHERE endpoint=?').bind(epU).run();return json({ok:true})}
  if(p==='/push/test'&&r.method==='POST'){const uidT=await auth(r,env);if(!uidT)return json({error:'login required'},401);if(memRate('pushtest:'+uidT,10,36e5))return json({error:'too many requests'},429);const row=await env.DB.prepare('SELECT * FROM push_subs WHERE endpoint=? AND user_id=?').bind(String(b.endpoint||''),uidT).first();
   if(!row)return json({error:'not subscribed yet'},404);
   const st=await sendPush(env,row,{title:'PANDY',body:String(b.body||'ដំណឹងទូរស័ព្ទ PANDY ភ្ជាប់ហើយ 🔔').slice(0,180),tag:'pandy-test',url:'pandy.html'});
   return json({ok:st>=200&&st<300,push_status:st})}
  if(p==='/otp/send'&&r.method==='POST'){const identity=String(b.identity||(b.phone?'phone:'+b.phone:'')).slice(0,160);if(!/^(google|facebook|phone|user):.+/.test(identity))return json({error:'identity invalid'},400);
   if(await secCount(env,sc,'otp_send',600000,identity)>=5||await secCount(env,sc,'otp_send',600000)>=15)return json({error:'too many codes, wait a little'},429);
   await secLog(env,sc,'otp_send',identity,'/otp/send','');
   const code=String(Math.floor(100000+Math.random()*900000));
   await env.DB.prepare('INSERT OR REPLACE INTO otps VALUES(?,?,?,0)').bind(identity,await hash(code+identity),Date.now()+5*60e3).run();
   await env.DB.prepare('INSERT INTO otp_log VALUES(?,?,?,?,?,?,?)').bind(id(),identity,await hash(code+identity),'admin-bell','sent',Date.now(),Date.now()+5*60e3).run();
   await pushTo(env,'username=? OR name=? OR phone=?',[identity.replace(/^(user|phone|google|facebook):/,''),identity.replace(/^(user|phone|google|facebook):/,''),identity.replace(/^phone:/,'')],{title:'PANDY',body:'កូដពី Admin PANDY របស់អ្នកគឺ '+code,tag:'pandy-otp',url:'pandy.html'});
   /* Never hand the code to whoever asks when the identity already has
      an account - that let anyone read another person's code. New
      signups still see it slide from the in-app bell (Oun design). */
   const identVal=identity.replace(/^(user|phone|google|facebook):/,'');
   const existing=await env.DB.prepare('SELECT id FROM users WHERE username=? OR phone=? OR name=?').bind(identVal,identVal,identVal).first();
   if(existing)return json({ok:true,delivered:'admin-bell',expires_in:300,message:'Code sent to the account bell'});
   return json({ok:true,delivered:'admin-bell',bell_code:code,expires_in:300,message:'Code generated by PANDY Admin server, delivered to in-app bell, not SMS'})}
  if(p==='/otp/verify'&&r.method==='POST'){const identity=String(b.identity||(b.phone?'phone:'+b.phone:''));const row=await env.DB.prepare('SELECT * FROM otps WHERE phone=?').bind(identity).first();
   if(!row||row.expires_at<Date.now())return json({error:'OTP expired'},400);
   if((row.attempts||0)>=5){await env.DB.prepare('DELETE FROM otps WHERE phone=?').bind(identity).run();await secStrike(env,sc,'otp_bruteforce',identity,'/otp/verify','',3,1);return json({error:'OTP locked, request a new code'},429)}
   if(!ctEq(row.code_hash,await hash(String(b.code)+identity))){await env.DB.prepare('UPDATE otps SET attempts=attempts+1 WHERE phone=?').bind(identity).run();await env.DB.prepare("UPDATE otp_log SET status='wrong_code' WHERE phone=? AND status='sent'").bind(identity).run();return json({error:'OTP wrong'},400)}
   await env.DB.prepare('DELETE FROM otps WHERE phone=?').bind(identity).run();await env.DB.prepare("UPDATE otp_log SET status='verified' WHERE phone=? AND status IN ('sent','wrong_code')").bind(identity).run();return json({ok:true,verified:true})}
  if(p==='/signup'&&r.method==='POST'){const uid=id(),salt=id();
   const suName=String(b.name||'').trim().slice(0,80),suUser=String(b.username||'').trim().replace(/^@/,'').toLowerCase().slice(0,40),suPass=String(b.password||'');
   if(!suName||!/^[a-z0-9._-]{3,40}$/.test(suUser)||suPass.length<4)return json({error:'name, username or password invalid'},400);
   if(await secCount(env,sc,'signup',36e5)>=8)return json({error:'too many signups, wait a little'},429);
   await secLog(env,sc,'signup',suUser,'/signup','');
   const dupU=await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(suUser).first();if(dupU)return json({error:'username taken'},409);
   if(b.phone){const dupP=await env.DB.prepare('SELECT id FROM users WHERE phone=?').bind(String(b.phone)).first();if(dupP)return json({error:'phone taken'},409)}
   const ownCount=await env.DB.prepare('SELECT COUNT(*) n FROM owners').first();
   if(suName==='បងមូវ'&&ownCount.n){await secStrike(env,sc,'owner_impersonate',suUser,'/signup','',2,7);return json({error:'name reserved for the owner'},403)}
   b.name=suName;b.username=suUser;
   const suAvatar=String(b.avatar||'');if(suAvatar.length>900000||(suAvatar&&!/^(data:image\/(jpeg|png|webp);base64,|https:\/\/)/.test(suAvatar)))return json({error:'avatar invalid'},400);const suInterests=(Array.isArray(b.interests)?b.interests:[]).slice(0,12).map(x=>String(x).slice(0,40));await env.DB.prepare('INSERT INTO users(id,name,username,phone,pass_hash,salt,avatar,location,dob,interests,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(uid,b.name,b.username,b.phone?String(b.phone).slice(0,40):null,await hashPw(suPass,salt),salt,suAvatar,String(b.location||'').slice(0,120),String(b.dob||'').slice(0,20),JSON.stringify(suInterests),Date.now()).run();
   for(const c of suInterests)await bump(env,uid,c,6);
   let isOwner=false;const own=await env.DB.prepare('SELECT COUNT(*) n FROM owners').first();if(!own.n&&!/^test\d+$/.test(b.username||'')){await env.DB.prepare('INSERT INTO owners VALUES(?,?)').bind(uid,Date.now()).run();isOwner=true}
   const sess=await issueSession(env,uid);return json({ok:true,token:sess.token,refresh_token:sess.refresh_token,user:{id:uid,name:b.name,username:b.username,is_owner:isOwner}})}
  if(p==='/login'&&r.method==='POST'){if(memRate('login:'+sc.ip,60,900000))return json({error:'too many requests'},429);const user=await env.DB.prepare('SELECT * FROM users WHERE username=? OR name=? OR phone=?').bind(b.login,b.login,b.login).first();if(user&&!await isOwner(env,user.id)){try{await ensureSecurity(env);const af=await env.DB.prepare("SELECT COUNT(*) n FROM security_events WHERE type='login_fail' AND user_id=? AND ts>?").bind(user.id,Date.now()-900000).first();if(af&&(af.n||0)>=30)return json({error:'too many attempts, wait a little'},429)}catch(e){}}
   if(!user||!await verifyPw(user,String(b.password||''))){const fails=await secCount(env,sc,'login_fail',900000);await secLog(env,sc,'login_fail',String(b.login||'').slice(0,60),'/login',user?user.id:'');if(fails+1>=15&&!(user&&await isOwner(env,user.id)))await secBan(env,sc,'login brute force',1,'');return json({error:'name or password wrong'},401)}
   if(user.banned)return json({error:'account banned'},403);
   if(!String(user.pass_hash).startsWith('pbk2$')){try{const ns=id();await env.DB.prepare('UPDATE users SET pass_hash=?,salt=? WHERE id=?').bind(await hashPw(String(b.password||''),ns),ns,user.id).run()}catch(e){}}
   const sess=await issueSession(env,user.id);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(user.id).first();return json({ok:true,token:sess.token,refresh_token:sess.refresh_token,user:{id:user.id,name:user.name,username:user.username,avatar:user.avatar,is_owner:!!ow}})}

  if(p==='/auth/google'&&r.method==='POST'){if(memRate('google:'+sc.ip,30,36e5))return json({error:'too many requests'},429);const tok=String(b.id_token||'');if(!tok)return json({error:'google token required'},400);
   const gr=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(tok));const gj=await gr.json().catch(()=>({}));
   if(!gr.ok||!gj.sub)return json({error:'google token invalid'},401);
   if(gj.aud!=='280046437602-16mnff5qtpeb2jk4r5cass8rmaaj2vof.apps.googleusercontent.com')return json({error:'google audience mismatch'},401);
   if(gj.exp&&Number(gj.exp)*1000<Date.now())return json({error:'google token expired'},401);
   /* Google login (Oun 2026-12-26): a Google account already linked to a
      PANDY account signs back into THAT account - never a new one. The
      old code only checked the phone's local users, so when local data
      was gone it pushed the owner into the create-new-account wizard
      even though his Gmail was linked to «បងមូវ» on the server. Lookup
      by Google sub first, then by verified email (and heal the stored
      sub). Admin stays protected: admin endpoints check owner, and the
      Admin page checks is_owner on this response. */
   let link=await env.DB.prepare('SELECT user_id FROM account_links WHERE provider=? AND provider_id=?').bind('google',String(gj.sub)).first();
   if(!link&&gj.email&&(gj.email_verified===true||gj.email_verified==='true')){
    link=await env.DB.prepare('SELECT user_id FROM account_links WHERE provider=? AND lower(email)=lower(?)').bind('google',String(gj.email)).first();
    if(link){try{await env.DB.prepare('UPDATE account_links SET provider_id=?,email=?,name=? WHERE user_id=? AND provider=?').bind(String(gj.sub),String(gj.email||'').slice(0,160),String(gj.name||'').slice(0,120),link.user_id,'google').run()}catch(e){}}}
   if(!link&&b.android_auto===true){
    /* Android Google straight Home (Oun 2026-12-28): a Google account
       not linked yet gets its PANDY account created automatically from
       the verified Google profile and linked in the same step - no
       wizard, no permissions, no interests. Name/photo are edited
       later in Profile Edit. Only sent by the Android client; iOS and
       normal signup are unchanged. A linked Google never reaches here,
       so the same old account/data is always returned, no duplicate. */
    if(await secCount(env,sc,'signup',36e5)>=8)return json({error:'too many signups, wait a little'},429);
    const gName=(String(gj.name||'').trim().slice(0,80))||'PANDY';
    let gBase=String(gj.email||'').split('@')[0].toLowerCase().replace(/[^a-z0-9._-]+/g,'.').replace(/^[._-]+|[._-]+$/g,'').slice(0,32);
    if(gBase.length<3)gBase=('pandy.'+gBase).slice(0,32);
    let gUser=gBase,gN=1;
    while(await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(gUser).first()){gUser=(gBase.slice(0,36)+'.'+(++gN)).slice(0,40)}
    const gUid=id(),gSalt=id();
    const gAvatar=/^https:\/\//.test(String(gj.picture||''))?String(gj.picture).slice(0,500):'';
    await env.DB.prepare('INSERT INTO users(id,name,username,phone,pass_hash,salt,avatar,location,dob,interests,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(gUid,gName,gUser,null,await hashPw(id()+id(),gSalt),gSalt,gAvatar,'','','[]',Date.now()).run();
    await env.DB.prepare('INSERT OR REPLACE INTO account_links VALUES(?,?,?,?,?,?)').bind(gUid,'google',String(gj.sub),String(gj.email||'').slice(0,160),gName.slice(0,120),Date.now()).run();
    await secLog(env,sc,'signup',gUser,'/auth/google','android_auto');
    link={user_id:gUid}}
   if(!link)return json({error:'google not linked',linked:false},404);
   const userG=await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(link.user_id).first();
   if(!userG)return json({error:'google not linked',linked:false},404);
   if(userG.banned)return json({error:'account banned'},403);
   const sessG=await issueSession(env,link.user_id);const outG=await sessionUserOut(env,link.user_id);
   return json({ok:true,token:sessG.token,refresh_token:sessG.refresh_token,user:outG})}
  if(p==='/session/refresh'&&r.method==='POST'){await ensureDeviceSessions(env);if(memRate('refresh:'+sc.ip,60,36e5))return json({error:'too many requests'},429);const presented=String(b.refresh_token||'');if(!presented.startsWith('pandy_dev_')||presented.length<30)return json({error:'login required'},401);const rh=await hash(presented);await env.DB.prepare('CREATE TABLE IF NOT EXISTS refresh_tombstones(refresh_hash TEXT PRIMARY KEY,user_id TEXT,used_at INTEGER)').run();const tomb=await env.DB.prepare('SELECT user_id FROM refresh_tombstones WHERE refresh_hash=?').bind(rh).first();if(tomb){/* Reused old device token = possible theft: revoke all sessions of that account. */await env.DB.prepare('DELETE FROM device_sessions WHERE user_id=?').bind(tomb.user_id).run();await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(tomb.user_id).run();await secLog(env,sc,'refresh_reuse','old device token reused','/session/refresh',tomb.user_id);return json({error:'login required'},401)}const row=await env.DB.prepare('SELECT user_id,expires_at FROM device_sessions WHERE refresh_hash=?').bind(rh).first();if(!row||row.expires_at<Date.now()){if(row)await env.DB.prepare('DELETE FROM device_sessions WHERE refresh_hash=?').bind(rh).run();return json({error:'login required'},401)}
   await env.DB.prepare('DELETE FROM device_sessions WHERE refresh_hash=?').bind(rh).run();await env.DB.prepare('INSERT OR IGNORE INTO refresh_tombstones VALUES(?,?,?)').bind(rh,row.user_id,Date.now()).run();await env.DB.prepare('DELETE FROM refresh_tombstones WHERE used_at<?').bind(Date.now()-90*864e5).run();const sess=await issueSession(env,row.user_id);const user=await sessionUserOut(env,row.user_id);if(!user)return json({error:'login required'},401);return json({ok:true,token:sess.token,refresh_token:sess.refresh_token,user})}
  if(p==='/session/recover-push'&&r.method==='POST'){if(memRate('recover:'+sc.ip,10,36e5))return json({error:'too many requests'},429);const endpoint=String(b.endpoint||'');const login=String(b.login||'').trim();if(!endpoint.startsWith('https://')||endpoint.length<40)return json({error:'login required'},401);
   /* web286: the endpoint itself is the secret device proof (the
      login name is public, it added no strength but broke Oun's
      announce when his local username differed from the server row
      while DB3 was limited). Endpoint-only recovery, same account. */
   const row=await env.DB.prepare("SELECT push_subs.user_id AS uid FROM push_subs JOIN users ON users.id=push_subs.user_id WHERE push_subs.endpoint=? AND push_subs.user_id<>''").bind(endpoint).first();if(!row||!row.uid)return json({error:'login required'},401);const sess=await issueSession(env,row.uid);const user=await sessionUserOut(env,row.uid);if(!user)return json({error:'login required'},401);return json({ok:true,token:sess.token,refresh_token:sess.refresh_token,user,recovered:'push'})}
  if(p==='/session/claim-device'&&r.method==='POST'){if(memRate('claim:'+sc.ip,10,36e5))return json({error:'too many requests'},429);await ensureDeviceSessions(env);
   /* One-time migration for phones signed in before device refresh tokens
      existed and whose old token was cleared: the app must present the
      exact server user id (UUID, never shown in UI) plus username, name
      and date of birth stored on that phone. Allowed once per account and
      only while the account has no device session yet. */
   const uidC=String(b.user_id||''),unameC=String(b.username||''),nameC=String(b.name||''),dobC=String(b.dob||'');
   if(!/^[0-9a-f-]{36}$/i.test(uidC)||!unameC||!nameC||!dobC)return json({error:'login required'},401);
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS device_claims(user_id TEXT PRIMARY KEY,claimed_at INTEGER)').run();
   const claimed=await env.DB.prepare('SELECT user_id FROM device_claims WHERE user_id=?').bind(uidC).first();if(claimed)return json({error:'login required'},401);
   const hasDev=await env.DB.prepare('SELECT refresh_hash FROM device_sessions WHERE user_id=? LIMIT 1').bind(uidC).first();if(hasDev)return json({error:'login required'},401);
   const urow=await env.DB.prepare('SELECT id,name,username,dob,phone,location FROM users WHERE id=?').bind(uidC).first();
   if(!urow||urow.username!==unameC||urow.name!==nameC||!urow.dob||urow.dob!==dobC)return json({error:'login required'},401);
   if(b.phone&&urow.phone&&String(b.phone).replace(/[^0-9]/g,'')!==String(urow.phone).replace(/[^0-9]/g,''))return json({error:'login required'},401);
   await env.DB.prepare('INSERT INTO device_claims VALUES(?,?)').bind(uidC,Date.now()).run();
   const sess=await issueSession(env,uidC);const user=await sessionUserOut(env,uidC);if(!user)return json({error:'login required'},401);
   try{await notifyUser(env,{userId:uidC,kind:'session_recovered',actorId:'pandy',actorName:'PANDY',body:'🔐 គណនី PANDY របស់អ្នកបានភ្ជាប់ទៅ Server ស្វ័យប្រវត្តិវិញហើយ',url:'pandy.html',dedupeMs:864e5})}catch(e){}
   return json({ok:true,token:sess.token,refresh_token:sess.refresh_token,user,recovered:'device-claim'})}
  if(p==='/session/claim-local'&&r.method==='POST'){if(memRate('claim:'+sc.ip,20,36e5))return json({error:'too many requests'},429);await ensureDeviceSessions(env);
   /* Local-only account migration (Oun 2026-12-26): the owner's real
      account «បងមូវ» existed only on his phone - it was never in D1 (only
      test accounts were), so claim-device by server UUID could never work
      and image creation kept failing auto-reconnect. The signed-in phone
      presents its local account (name, username, dob, local id) plus a
      device secret generated and kept on that phone; if the username is
      not on the server yet, the account is created there with that secret
      as its password and a session is issued - no password prompt. If the
      account already exists, recovery is allowed only for the same local
      id + dob recorded at claim time. The owner name claims real owner
      rights once and removes test-account owners. */
   const nameL=String(b.name||'').trim().slice(0,80),unameL=String(b.username||'').trim().replace(/^@/,'').toLowerCase().slice(0,80),dobL=String(b.dob||'').slice(0,20),localIdL=String(b.local_id||'').slice(0,80),secretL=String(b.device_secret||'');
   if(!nameL||!unameL||!dobL||!localIdL||secretL.length<24)return json({error:'login required'},401);
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS device_claims(user_id TEXT PRIMARY KEY,claimed_at INTEGER)').run();
   try{await env.DB.prepare('ALTER TABLE device_claims ADD COLUMN local_id TEXT').run()}catch(e){}
   let urowL=await env.DB.prepare('SELECT * FROM users WHERE username=?').bind(unameL).first();
   if(urowL){
    const cl=await env.DB.prepare('SELECT local_id FROM device_claims WHERE user_id=?').bind(urowL.id).first();
    if(!cl||cl.local_id!==localIdL||urowL.name!==nameL||!urowL.dob||urowL.dob!==dobL)return json({error:'login required'},401);
   }else{
    const uidL=id(),saltL=id();let phoneL=String(b.phone||'').trim().slice(0,40)||null;
    if(phoneL){const ph=await env.DB.prepare('SELECT id FROM users WHERE phone=?').bind(phoneL).first();if(ph)phoneL=null}
    const interestsL=Array.isArray(b.interests)?b.interests.slice(0,12):[];
    await env.DB.prepare('INSERT INTO users(id,name,username,phone,pass_hash,salt,avatar,location,dob,interests,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(uidL,nameL,unameL,phoneL,await hashPw(secretL,saltL),saltL,'',String(b.location||'').slice(0,120),dobL,JSON.stringify(interestsL),Number(b.local_created)||Date.now()).run();
    for(const c of interestsL)await bump(env,uidL,c,6);
    await env.DB.prepare('INSERT OR REPLACE INTO device_claims(user_id,claimed_at,local_id) VALUES(?,?,?)').bind(uidL,Date.now(),localIdL).run();
    urowL=await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(uidL).first();
   }
   if(nameL==='បងមូវ'){
    /* SECURITY FIX: this used to grant owner rights to ANY new account
       claiming the owner name. Now only when no owner exists yet. */
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS owners(user_id TEXT PRIMARY KEY,created_at INTEGER)').run();
    const owEx=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(urowL.id).first();
    const owAny=await env.DB.prepare('SELECT COUNT(*) n FROM owners').first();
    if(!owEx&&!owAny.n){await env.DB.prepare('INSERT OR IGNORE INTO owners VALUES(?,?)').bind(urowL.id,Date.now()).run();
     try{await env.DB.prepare("DELETE FROM owners WHERE user_id IN (SELECT id FROM users WHERE username LIKE 'test%' OR username LIKE 'pandytest%')").run()}catch(e){}}
    else if(!owEx){await secStrike(env,sc,'owner_impersonate',unameL,'/session/claim-local',urowL.id,2,7);return json({error:'login required'},401)}
   }
   const sessL=await issueSession(env,urowL.id);const userL=await sessionUserOut(env,urowL.id);if(!userL)return json({error:'login required'},401);
   return json({ok:true,token:sessL.token,refresh_token:sessL.refresh_token,user:userL,recovered:'claim-local'})}
  if(p==='/session/device'&&r.method==='POST'){const uidD=await auth(r,env);if(!uidD)return json({error:'login required'},401);await ensureDeviceSessions(env);const refresh_token=newRefreshPlaintext();await env.DB.prepare('INSERT INTO device_sessions VALUES(?,?,?,?,?)').bind(await hash(refresh_token),uidD,Date.now(),Date.now()+730*864e5,Date.now()).run();return json({ok:true,refresh_token})}
  if(p==='/logout'&&r.method==='POST'){const t=(r.headers.get('Authorization')||'').replace('Bearer ','');if(t)await env.DB.prepare('DELETE FROM sessions WHERE token=? OR token=?').bind(await hash(t),t).run();const presented=String(b.refresh_token||'');if(presented.startsWith('pandy_dev_')){await ensureDeviceSessions(env);await env.DB.prepare('DELETE FROM device_sessions WHERE refresh_hash=?').bind(await hash(presented)).run()}return json({ok:true})}

  /* PANDY Channel owner API: public list + key-authenticated posting.
     These sit before the session gate because the API key itself is the
     credential; it posts only into PANDY Channel as the key's owner. */
  if(p==='/feature-flags'&&r.method==='GET'){return json({ok:true,features:await featureFlags(env),db:'db4'})}
  /* web285 announce on DB4 (rotate 3<->4): public check, owner write below */
  if(p==='/update-announce'&&r.method==='GET'){return json({ok:true,announce:await updateAnnounce4(env),db:'db4'})}
  /* web289 Oun: video link metadata - original title/description/
     thumbnail auto-fill Create post. SSRF-guarded public pages only,
     bounded read, og:/twitter:/title/meta-description parse. */
  if(p==='/video-meta'&&r.method==='GET'){const target=String(u.searchParams.get('url')||'').trim().slice(0,2000);
   let tu;try{tu=new URL(target)}catch(e){return json({ok:false,error:'bad url'},400)}
   const host=tu.hostname.toLowerCase();
   if(!/^https?:$/.test(tu.protocol)||host==='localhost'||host.endsWith('.local')||host.endsWith('.internal')||/^\d+\.\d+\.\d+\.\d+$/.test(host)||host.includes(':'))return json({ok:false,error:'bad url'},400);
   const ipM=sc.ip||'x';if(memRate('vmeta:'+ipM,60,6e4))return json({error:'too many requests'},429);
   const dec=s=>String(s||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;|&apos;/g,"'").replace(/&#(\d+);/g,(m,n)=>String.fromCharCode(+n)).trim();
   const meta=(html,keys)=>{for(const k of keys){const re=new RegExp('<meta[^>]+(?:property|name)=["\x27]'+k+'["\x27][^>]*>','i');const m=html.match(re);
     if(m){const c=m[0].match(/content=["']([^"']*)["']/i)||m[0].match(/content=([^\s>]+)/i);if(c&&dec(c[1]))return dec(c[1])}}return ''};
   try{const up=await fetch(tu.href,{redirect:'follow',headers:{'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15','Accept-Language':'km,en;q=0.8'},signal:(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)?AbortSignal.timeout(8000):undefined});
    const reader=up.body&&up.body.getReader?up.body.getReader():null;let html='';
    if(reader){const td=new TextDecoder();let total=0;
     while(total<524288){const{done,value}=await reader.read();if(done)break;total+=value.length;html+=td.decode(value,{stream:true});
      if(html.includes('</head>'))break}
     try{await reader.cancel()}catch(e){}}
    else html=(await up.text()).slice(0,524288);
    let title=meta(html,['og:title','twitter:title']);
    if(!title){const tm=html.match(/<title[^>]*>([^<]*)<\/title>/i);if(tm)title=dec(tm[1])}
    title=title.replace(/\s*-\s*YouTube$/,'').slice(0,300);
    let description=meta(html,['og:description','twitter:description','description']).slice(0,1000);
    let thumbnail=meta(html,['og:image','twitter:image']).slice(0,1000);
    const genericT=/^(youtube|facebook|tiktok|vimeo|dailymotion)$/i.test(title);
    if(!title||genericT||/^https?:\/\//.test(title)||!description||!thumbnail){
     const oe=/youtube\.com|youtu\.be/.test(host)?'https://www.youtube.com/oembed?format=json&url='+encodeURIComponent(tu.href)
      :/tiktok\.com/.test(host)?'https://www.tiktok.com/oembed?url='+encodeURIComponent(tu.href)
      :/dailymotion\.com|dai\.ly/.test(host)?'https://www.dailymotion.com/services/oembed?format=json&url='+encodeURIComponent(tu.href)
      :/vimeo\.com/.test(host)?'https://vimeo.com/api/oembed.json?url='+encodeURIComponent(tu.href):'';
     if(oe){try{const oj=await (await fetch(oe,{signal:(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)?AbortSignal.timeout(6000):undefined})).json();
      if(oj){if(!title||genericT||/^https?:\/\//.test(title))title=String(oj.title||title).slice(0,300);
       if(oj.author_name&&(genericT||!description))description=String(oj.description||oj.author_name).slice(0,1000);
       if(!thumbnail)thumbnail=String(oj.thumbnail_url||'').slice(0,1000)}}catch(e){}}}
    return json({ok:!!(title||description||thumbnail),title:title,description:description,thumbnail_url:thumbnail,db:'db4'})}
   catch(e){return json({ok:false,error:'fetch failed'},502)}}
  if(p==='/add-friend'&&r.method==='GET'){return json({ok:true,add_friend:await addFriendCfg4(env),db:'db4'})}
  if(p==='/people/search'&&r.method==='GET'){const q=String(u.searchParams.get('q')||'').trim().replace(/^@/,'').slice(0,60);
   if(!q)return json({ok:true,people:[],db:'db4'});
   const ipS=sc.ip||'x';if(memRate('psearch4:'+ipS,60,6e4))return json({error:'too many requests'},429);
   const like=q.replace(/[%_\\]/g,'')+'%';
   const ownerQ=/^(\u1794\u1784\u1798\u17bc\u179c|bong ?mov|mov|oun)$/i.test(q);
   let rows=[];try{const rs=await env.DB.prepare("SELECT users.id,users.name,users.username,users.avatar,(SELECT COUNT(*) FROM owners WHERE owners.user_id=users.id) is_owner,(SELECT email FROM account_links WHERE account_links.user_id=users.id AND provider='google' LIMIT 1) google_email FROM users WHERE (users.name LIKE ? OR users.username LIKE ?) AND lower(users.username) NOT LIKE 'test%' AND lower(users.username) NOT LIKE 'pandytest%' ORDER BY is_owner DESC,users.created_at ASC LIMIT 10").bind(like,like).all();rows=rs.results||[]}catch(e){rows=[]}
   if(ownerQ&&!rows.some(x=>x.is_owner)){try{const ow=await env.DB.prepare("SELECT users.id,users.name,users.username,users.avatar,1 is_owner,'' google_email FROM owners JOIN users ON users.id=owners.user_id LIMIT 1").first();if(ow)rows.unshift(ow)}catch(e){}}
   const people=rows.slice(0,10).map(x=>{const av=(typeof x.avatar==='string'&&x.avatar.length<300000&&(x.avatar.indexOf('data:image')===0||x.avatar.indexOf('https://')===0))?x.avatar:'';
    return{id:x.id,name:x.is_owner?'\u1794\u1784\u1798\u17bc\u179c':(x.name||x.username||'PANDY'),user:x.username||'',username:x.username||'',avatar:av,avatarData:av,photo:av,cover:'',followers:0,isOwner:!!x.is_owner,is_owner:!!x.is_owner,verified:!!x.is_owner}});
   return json({ok:true,people:people,db:'db4'})}
  if(p==='/music/removed'&&r.method==='GET'){
   const rows=await env.DB.prepare('SELECT url,title,removed_at FROM removed_songs ORDER BY removed_at DESC LIMIT 500').all();
   return json({ok:true,removed:rows.results||[]})}
  if(p==='/channel/videos'&&r.method==='GET'){
   const rows=await env.DB.prepare(`SELECT channel_posts.*,users.name owner_name,users.username owner_username,(SELECT COUNT(*) FROM real_views WHERE real_views.post_id='channel:'||channel_posts.id) views FROM channel_posts JOIN users ON users.id=channel_posts.owner_id WHERE channel_posts.status='published' ORDER BY channel_posts.created_at DESC LIMIT 100`).all();
   return json({ok:true,channel:'PANDY Channel',videos:(rows.results||[]).map(channelPostOut)})}
  if(p==='/channel/me'&&r.method==='GET'){
   const ka=await channelApiKeyAuth(r,env);
   if(!ka)return json({error:'invalid or revoked API key'},401);
   return json({ok:true,channel:'PANDY Channel',owner:{name:ka.owner.name,username:ka.owner.username},scopes:['channel:post'],post_endpoint:'/channel/videos'})}
  if(p==='/channel/videos'&&r.method==='POST'){
   const ka=await channelApiKeyAuth(r,env);
   if(!ka){if(memRate('apikeyfail:'+sc.ip,20,36e5))return json({error:'too many requests'},429);return json({error:'invalid or revoked API key'},401)}
   const title=String(b.title||'').trim().slice(0,200);
   const rawUrl=String(b.video_url||b.url||b.youtube_url||'').trim().slice(0,2000);
   if(!title)return json({error:'title required'},400);
   if(!/^https:\/\/[^\s]+$/.test(rawUrl))return json({error:'video_url must be a public https URL'},400);
   const ytId=ytIdFromUrl(rawUrl);
   const thumb=String(b.thumbnail_url||b.poster||'').trim().slice(0,2000);
   if(thumb&&!/^https:\/\/[^\s]+$/.test(thumb))return json({error:'thumbnail_url must be a public https URL'},400);
   const externalId=String(b.external_id||'').trim().slice(0,160);
   if(externalId){
    const ex=await env.DB.prepare('SELECT channel_posts.*,users.name owner_name,users.username owner_username,0 views FROM channel_posts JOIN users ON users.id=channel_posts.owner_id WHERE channel_posts.owner_id=? AND channel_posts.external_id=?').bind(ka.owner.id,externalId).first();
    if(ex)return json({ok:true,deduped:true,channel:'PANDY Channel',video:channelPostOut(ex)})}
   const recent=await env.DB.prepare('SELECT COUNT(*) n FROM channel_posts WHERE owner_id=? AND created_at>?').bind(ka.owner.id,Date.now()-36e5).first();
   if((recent.n||0)>=60)return json({error:'rate limit: max 60 channel posts per hour'},429);
   let category=String(b.category||'long').trim().toLowerCase().slice(0,30);
   if(!/^[a-z0-9-]+$/.test(category))category='long';
   let duration=String(b.duration||'').trim().slice(0,12);
   const durSec=Math.max(0,Math.floor(Number(b.duration_seconds)||0));
   if(!duration&&durSec)duration=Math.floor(durSec/60)+':'+String(durSec%60).padStart(2,'0');
   const pid=id(),now=Date.now();
   await env.DB.prepare('INSERT INTO channel_posts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(pid,ka.owner.id,title,String(b.description||b.text||'').slice(0,2000),ytId?'':rawUrl,ytId,thumb||(ytId?'https://i.ytimg.com/vi/'+ytId+'/hqdefault.jpg':''),category,duration,String(b.source||'external-ai').slice(0,80),externalId,'published',now).run();
   await notifyUser(env,{userId:ka.owner.id,kind:'post',actorId:'channel-api',actorName:'PANDY Channel API',body:'🎬 AI បានផុសវីដេអូថ្មីចូល PANDY Channel របស់អ្នក៖ '+title.slice(0,100),url:'pandy.html',dedupeMs:0});
   const row=await env.DB.prepare('SELECT channel_posts.*,users.name owner_name,users.username owner_username,0 views FROM channel_posts JOIN users ON users.id=channel_posts.owner_id WHERE channel_posts.id=?').bind(pid).first();
   return json({ok:true,channel:'PANDY Channel',owner:{name:ka.owner.name,username:ka.owner.username},video:channelPostOut(row),watch_url:'https://movai-78r6.onrender.com/pandy.html'},201)}
  if(p==='/presence'&&r.method==='POST'){
   let puid=await auth(r,env);
   if(!puid&&b.token)puid=await authToken(env,String(b.token))
   if(!puid)return json({error:'login required'},401);
   const nowP=Date.now(),state=b.state==='offline'?'offline':'online';
   const hasStatus=Object.prototype.hasOwnProperty.call(b,'status');
   const status=['typing','recording','sending'].includes(b.status)?b.status:'';
   const peer=String(b.peer||'').replace(/^@/,'').slice(0,80);
   if(state==='offline'){
    await env.DB.prepare("INSERT INTO presence(user_id,last_seen,online,status,status_peer,status_at) VALUES(?,?,0,'','',0) ON CONFLICT(user_id) DO UPDATE SET last_seen=excluded.last_seen,online=0,status='',status_peer='',status_at=0").bind(puid,nowP).run();
   }else if(hasStatus){
    await env.DB.prepare('INSERT INTO presence(user_id,last_seen,online,status,status_peer,status_at) VALUES(?,?,1,?,?,?) ON CONFLICT(user_id) DO UPDATE SET last_seen=excluded.last_seen,online=1,status=excluded.status,status_peer=excluded.status_peer,status_at=excluded.status_at').bind(puid,nowP,status,status?peer:'',status?nowP:0).run();
   }else{
    await env.DB.prepare("INSERT INTO presence(user_id,last_seen,online,status,status_peer,status_at) VALUES(?,?,1,'','',0) ON CONFLICT(user_id) DO UPDATE SET last_seen=excluded.last_seen,online=1").bind(puid,nowP).run();
   }
   return json({ok:true,online:state==='online',status:state==='online'?status:''})}
  const uid=await auth(r,env);if(!uid)return json({error:'login required'},401);
  const uidBan=await secBanned(env,sc,uid);if(uidBan&&!await isOwner(env,uid))return json({error:'disabled',message:'⛔ គណនីនេះត្រូវបានបិទ ដោយសារការព្យាយាមវាយប្រហារ PANDY។',reason:uidBan.reason,until:uidBan.until},403);
  if(p.startsWith('/admin/')&&!['/admin/report-one','/admin/report-image'].includes(p)&&!await isOwner(env,uid)){await secStrike(env,sc,'admin_probe',p,p,uid,5,7);return json({error:'owner only'},403)}
  if(p==='/admin/security'&&r.method==='GET'){await ensureSecurity(env);const ev=await env.DB.prepare('SELECT ts,ip,device,user_id,type,detail,path FROM security_events ORDER BY ts DESC LIMIT 100').all();const bn=await env.DB.prepare('SELECT kind,value,reason,until,created_at,strikes FROM security_bans WHERE until>? ORDER BY created_at DESC LIMIT 100').bind(Date.now()).all();const cnt=await env.DB.prepare('SELECT type,COUNT(*) n FROM security_events WHERE ts>? GROUP BY type').bind(Date.now()-864e5).all();return json({ok:true,events:ev.results||[],bans:bn.results||[],counts_24h:cnt.results||[],protections:PROTECTIONS})}
  if(p==='/admin/security/unban'&&r.method==='POST'){await ensureSecurity(env);await audit(env,sc,'security_unban',String(b.kind||'')+':'+String(b.value||''),uid);await env.DB.prepare('DELETE FROM security_bans WHERE kind=? AND value=?').bind(String(b.kind||''),String(b.value||'')).run();secBanCache={at:0,rows:[]};await secLog(env,sc,'admin_unban',String(b.kind||'')+':'+String(b.value||''),p,uid);return json({ok:true})}
  if(p==='/admin/security/ban'&&r.method==='POST'){const kind=['ip','device','user'].includes(b.kind)?b.kind:'ip';const val=String(b.value||'').slice(0,80);if(!val)return json({error:'value required'},400);if(kind==='user'&&await isOwner(env,val))return json({error:'owner protected'},400);await ensureSecurity(env);const mdays=Number(b.days);await env.DB.prepare('INSERT INTO security_bans VALUES(?,?,?,?,?,?) ON CONFLICT(kind,value) DO UPDATE SET reason=excluded.reason,until=excluded.until,strikes=excluded.strikes').bind(kind,val,String(b.reason||'Admin ban').slice(0,120),mdays===0?SEC_PERMANENT:Date.now()+(mdays||7)*864e5,Date.now(),mdays===0?3:mdays>=30?2:1).run();secBanCache={at:0,rows:[]};await audit(env,sc,'security_ban',kind+':'+val,uid);return json({ok:true})}
  /* web285 rotate: DB3-owned writes DB4 can serve while DB3 limited */
  if(p==='/admin/update-announce'&&r.method==='POST'){
   const on=b.announce!==false&&b.on!==false;const nowA=Date.now();
   const ann=on?{on:true,id:+b.id||nowA,webVersion:Math.max(0,Math.round(+b.webVersion||0)),apkVersionCode:Math.max(0,Math.round(+b.apkVersionCode||0)),apkVersionName:String(b.apkVersionName||'').slice(0,20),at:nowA}
                :{on:false,id:+b.id||nowA,webVersion:0,apkVersionCode:0,apkVersionName:'',at:nowA};
   await settingSet(env,'update_announce',ann,uid);annCache=ann;annAt=nowA;ffCache=null;
   await audit(env,sc,'update_announce','web'+ann.webVersion+' apk'+ann.apkVersionCode,uid);
   return json({ok:true,db:'db4',announce:ann})}
  if(p==='/admin/add-friend'&&r.method==='POST'){
   const prev=await addFriendCfg4(env);const closed=b.closed===true;
   const cfg={closed:closed,closed_at:closed?(prev.closed&&prev.closed_at?prev.closed_at:Date.now()):0,
    daily_limit:Math.min(3,Math.max(1,Math.round(+b.daily_limit)||3)),scope:'bot_only',real_unaffected:true,updated_at:Date.now()};
   await settingSet(env,'add_friend',cfg,uid);ffCache=null;
   return json({ok:true,db:'db4',add_friend:cfg})}
  if(p==='/friends/add'&&r.method==='POST'){
   const cfg=await addFriendCfg4(env);const target=String(b.target_id||'').slice(0,120);
   if(!target)return json({ok:false,error:'target required',db:'db4'},400);
   const meRow=await env.DB.prepare('SELECT id,name,username FROM users WHERE id=?').bind(uid).first();
   const bot=!!(meRow&&!/^auto\d+_\d+$/.test(String(meRow.id||''))===false)&&!(await isOwner(env,uid));
   const isBot=bot||!!(meRow&&/^(pandytest|test\d|qa)/.test(String(meRow.username||'').toLowerCase()));
   if(cfg.closed&&isBot)return json({ok:false,error:'add_friend_bot_closed',add_friend:cfg,db:'db4'},403);
   const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   let rec={day:day,ids:[]};
   try{const row=await env.DB.prepare("SELECT value FROM account_data WHERE user_id=? AND key='add_friend_targets'").bind(uid).first();
    if(row&&row.value){const j=JSON.parse(row.value)||{};if(j.day===day&&Array.isArray(j.ids))rec=j}}catch(e){}
   if(!rec.ids.includes(target)){
    if(isBot&&rec.ids.length>=cfg.daily_limit)return json({ok:false,error:'add_friend_daily_limit',limit:cfg.daily_limit,used:rec.ids.length,add_friend:cfg,db:'db4'},429);
    rec.ids.push(target);
    try{await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(uid,'add_friend_targets',JSON.stringify(rec),Date.now()).run()}catch(e){}}
   return json({ok:true,db:'db4',used:rec.ids.length,limit:cfg.daily_limit,add_friend:cfg})}
  if(p==='/profile/sync'&&r.method==='POST'){
   const photo=(typeof b.photo==='string'&&b.photo.length<300000&&(b.photo.indexOf('data:image')===0||b.photo.indexOf('https://')===0))?b.photo
     :((typeof b.avatarData==='string'&&b.avatarData.length<300000&&(b.avatarData.indexOf('data:image')===0||b.avatarData.indexOf('https://')===0))?b.avatarData:'');
   if(photo&&b.clearPhoto!==true)await env.DB.prepare('UPDATE users SET avatar=? WHERE id=?').bind(photo,uid).run();
   if(b.clearPhoto===true)await env.DB.prepare("UPDATE users SET avatar='' WHERE id=?").bind(uid).run();
   return json({ok:true,db:'db4'})}
  if((p==='/appeal/request'||p==='/copyright/request')&&r.method==='POST'){
   await ensureRequests4(env);const kind=p==='/appeal/request'?'appeal':'copyright';
   const rid='db4'+kind+'-'+id();
   await env.DB.prepare('INSERT INTO db4_requests VALUES(?,?,?,?,?,?,0)').bind(rid,kind,uid,JSON.stringify(b||{}).slice(0,8000),kind+'-pending',Date.now()).run();
   return json({ok:true,id:rid,status:'pending',db:'db4'})}
  if((p==='/admin/appeal'||p==='/admin/copyright')&&r.method==='POST'){
   await ensureRequests4(env);const kind=p==='/admin/appeal'?'appeal':'copyright';
   const st=b.approve===true?kind+'-approved':kind+'-rejected';
   if(b.id)await env.DB.prepare('UPDATE db4_requests SET status=?,decided_at=? WHERE id=?').bind(st,Date.now(),String(b.id)).run();
   return json({ok:true,db:'db4',status:st})}
  if(p==='/admin/discount'&&r.method==='POST'){
   const pkg=String(b.package||'music');if(!PKG_PRICES4[pkg])return json({ok:false,error:'unknown package',db:'db4'},400);
   const days=Math.min(90,Math.max(1,Math.round(+b.days||7)));const on=b.enabled===true||b.on===true;
   const discs=await discounts4(env);
   discs[pkg]={on:on,price:Math.min(PKG_PRICES4[pkg]-0.01,Math.max(0.01,+b.price||0.99)),days:days,expires_at:on?Date.now()+days*864e5:0,full:PKG_PRICES4[pkg]};
   await settingSet(env,'discounts',discs,uid);ffCache=null;
   return json({ok:true,db:'db4',features:await featureFlags(env)})}
  if(p==='/me'&&r.method==='GET'){const meRow=await env.DB.prepare('SELECT id,name,username,avatar,created_at FROM users WHERE id=?').bind(uid).first();if(!meRow)return json({error:'login required'},401);const owMe=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();let gl=null;try{gl=await env.DB.prepare("SELECT email,name FROM account_links WHERE user_id=? AND provider='google'").bind(uid).first()}catch(e){}return json({ok:true,user:{id:meRow.id,name:meRow.name,username:meRow.username,avatar:meRow.avatar||'',created_at:meRow.created_at,is_owner:!!owMe,google_email:gl?gl.email||'':'',google_name:gl?gl.name||'':''}})}

  /* Change/set password (Oun 2026-12-27 22:31): NO old password needed -
     a signed-in account (incl. Google-only owner) sets a new password in
     two fields; next login can use name+password on the SAME account. */
  if(p==='/account/password'&&r.method==='POST'){const pw=String(b.password||''),cf=String(b.confirm||'');
   if(pw.length<4)return json({error:'password too short'},400);
   if(pw!==cf)return json({error:'passwords do not match'},400);
   const salt2=id();await env.DB.prepare('UPDATE users SET pass_hash=?,salt=? WHERE id=?').bind(await hashPw(pw,salt2),salt2,uid).run();try{const curT=(r.headers.get('Authorization')||'').replace('Bearer ','');await env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token<>? AND token<>?').bind(uid,await hash(curT),curT).run();await ensureDeviceSessions(env);await env.DB.prepare('DELETE FROM device_sessions WHERE user_id=?').bind(uid).run()}catch(e){}
   await secLog(env,sc,'password_change','','/account/password',uid);
   try{await notifyUser(env,{userId:uid,kind:'security',actorId:'pandy-security',actorName:'PANDY Security',body:'🔐 Password គណនីរបស់អ្នកត្រូវបានប្ដូរ។ បើមិនមែនអ្នកទេ សូមទាក់ទង Admin ភ្លាម។',url:'pandy.html',dedupeMs:0})}catch(e){}
   return json({ok:true,password_set:true})}
  /* Admin Verify grant (Oun 2026-12-27 22:31): owner picks any user and
     taps Verify -> green check everywhere (verify_reqs approved, far
     future) + ONE notification (in-app + Push via notifyUser). Already
     verified = no second notification. Revoke clearly labelled in Admin;
     owner permanent verify can never be revoked here. */
  if(p==='/admin/verify-user'&&r.method==='POST'){await audit(env,sc,'verify_user',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const target=String(b.user_id||'');if(!target)return json({error:'user required'},400);
   const tu=await env.DB.prepare('SELECT id,name,username FROM users WHERE id=?').bind(target).first();if(!tu)return json({error:'user not found'},404);
   const tow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(target).first();
   if(b.action==='revoke'){if(tow)return json({error:'owner protected'},400);
    await env.DB.prepare("UPDATE verify_reqs SET status='revoked',until=0 WHERE user_id=? AND status='approved'").bind(target).run();
    return json({ok:true,verified:false,until:0})}
   if(tow)return json({ok:true,verified:true,already:true,owner:true,until:4102444800000});
   const cur=await env.DB.prepare("SELECT MAX(until) until FROM verify_reqs WHERE user_id=? AND status='approved'").bind(target).first();
   if(cur&&Number(cur.until||0)>Date.now())return json({ok:true,verified:true,already:true,until:Number(cur.until)});
   const until=4102444800000;
   await env.DB.prepare('INSERT INTO verify_reqs VALUES(?,?,?,?,?,?,?)').bind(id(),target,0,'','approved',Date.now(),until).run();
   let notified=null;try{notified=await notifyUser(env,{userId:target,kind:'verify',actorId:'pandy-admin',actorName:'PANDY Admin',body:'✅ អ្នកបានទទួលសញ្ញា Verify ពី PANDY ហើយ',url:'pandy.html',dedupeMs:0})}catch(e){}
   return json({ok:true,verified:true,already:false,until,notified:!!(notified&&notified.notification_id),push_sent:notified?notified.sent:0})}

  /* Owner Report to Muse (Oun 2026-12-26): the owner writes a problem
     report inside PANDY (Admin/Settings); it is stored on the server,
     listed in PANDY Admin, and the owner gets an in-app + Lock Screen
     notification. It does not magically appear in Muse chat by itself:
     Muse reads this Admin list when Oun asks / in a later session. */
  if(p==='/owner/report'&&r.method==='POST'){const rawMsg=String(b.message||'').trim();const message=rawMsg.slice(0,/^\[(AI_DUB|AI_LYRICS|AI_BUILDER|AI_GAME|AI_TRANSLATE|AI_CV|HENDA_AI_IMAGE)(\s|\])/.test(rawMsg)?60000:2000);
   if(message.length<3)return json({error:'message required'},400);const owR=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!owR&&!/^\[(HENDA_AI_IMAGE|AI_LYRICS|AI_BUILDER|AI_GAME|AI_TRANSLATE|AI_CV|AI_DUB)(\s|\])/.test(message))return json({error:'owner only'},403);
   if(/^\[AI_BUILDER(\s|\])/.test(message)||/^\[AI_GAME(\s|\])/.test(message)){const ff=await featureFlags(env);
    if(/^\[AI_BUILDER(\s|\])/.test(message)&&!ff.bate_ai_builder)return json({error:'Bate Ai Builder បិទហើយ',feature_off:'bate_ai_builder'},403);
    if(/^\[AI_GAME(\s|\])/.test(message)&&!ff.bate_ai_create_games)return json({error:'Bate Ai Create Games បិទហើយ',feature_off:'bate_ai_create_games'},403)}
   /* Idempotent retry (Oun 2026-12-26 "Load failed" with an image): the
      phone retries a dropped send with the same client_id, so a retry
      after the server already stored it returns the same report instead
      of creating a duplicate. */
   const clientId=/^[A-Za-z0-9-]{8,64}$/.test(String(b.client_id||''))?String(b.client_id):'';
   if(clientId){const dup=await env.DB.prepare('SELECT id,status,created_at FROM owner_reports WHERE id=? AND user_id=?').bind(clientId,uid).first();
    if(dup)return json({ok:true,id:dup.id,status:dup.status,created_at:dup.created_at,duplicate:true},200)}
   const rawImage=typeof b.image==='string'?b.image:'';
   if(rawImage&&(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(rawImage)||rawImage.length>1400000))
    return json({error:'image too large',max_image_chars:1400000},413);
   const image=rawImage;
   const recent=await env.DB.prepare('SELECT COUNT(*) n FROM owner_reports WHERE user_id=? AND created_at>?').bind(uid,Date.now()-36e5).first();
   if((recent.n||0)>=20)return json({error:'rate limit: max 20 reports per hour'},429);
   const meRow=await env.DB.prepare('SELECT name,username FROM users WHERE id=?').bind(uid).first();
   const rid=clientId||id(),now=Date.now();
   await env.DB.prepare('INSERT INTO owner_reports(id,user_id,name,username,message,view,theme,status,created_at,image) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(rid,uid,meRow?meRow.name:'',meRow?meRow.username:'',message,String(b.view||'').slice(0,40),String(b.theme||'').slice(0,10),'pending',now,image).run();
   /* Notify after responding: a slow push endpoint must never make the
      phone think the report send itself failed. */
   /* Oun 2026-12-27: image creation request = NO bell. One bell only
      when every image in the batch is done (see report-status). */
   if(!/^\[(HENDA_AI_IMAGE|AI_BUILDER|AI_GAME|AI_CV|AI_TRANSLATE|AI_DUB)(\s|\])/.test(message)){
   const notifyP=notifyOwners(env,{kind:'owner_report',actorId:'muse-report:'+rid,actorName:'Report ទៅ Muse',body:'📩 Report ទៅ Muse៖ '+message.slice(0,140),url:'pandy.html',dedupeMs:0}).catch(()=>null);
   if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP);else await Promise.race([notifyP,new Promise(res=>setTimeout(res,4000))]);}
   return json({ok:true,id:rid,status:'pending',created_at:now,image_saved:!!image},201)}
  if(p==='/admin/reports'&&r.method==='GET'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const rows=await env.DB.prepare("SELECT id,name,username,message,view,theme,status,created_at,done_at,result_text,approval_status,approval_text,approval_requested_at,approval_decided_at,(image IS NOT NULL AND image<>'') has_image,COALESCE(length(image),0) image_len,(result_image IS NOT NULL AND result_image<>'') has_result_image,COALESCE(length(result_image),0) result_image_len FROM owner_reports ORDER BY created_at DESC LIMIT 30").all();
   const pend=await env.DB.prepare("SELECT COUNT(*) n FROM owner_reports WHERE status='pending'").first();
   return json({ok:true,reports:rows.results||[],pending:pend?pend.n||0:0})}
  if(p==='/admin/report-one'&&r.method==='GET'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();const row=await env.DB.prepare("SELECT id,user_id,status,result_text,(result_image IS NOT NULL AND result_image<>'') has_result_image FROM owner_reports WHERE id=?").bind(String(u.searchParams.get('id')||'')).first();if(row&&!ow&&row.user_id!==uid)return json({error:'owner only'},403);
   if(!row)return json({error:'not found'},404);
   return json({ok:true,report:row})}
  if(p==='/admin/report-image'&&r.method==='GET'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();const ownR=await env.DB.prepare('SELECT user_id FROM owner_reports WHERE id=?').bind(String(u.searchParams.get('id')||'')).first();if(!ow&&(!ownR||ownR.user_id!==uid))return json({error:'owner only'},403);
   const kind=u.searchParams.get('kind')==='result'?'result':'report';
   const row=await env.DB.prepare(kind==='result'?'SELECT result_image image FROM owner_reports WHERE id=?':'SELECT image FROM owner_reports WHERE id=?').bind(String(u.searchParams.get('id')||'')).first();
   if(!row)return json({error:'not found'},404);
   return json({ok:true,kind,image:row.image||''})}
  if(p==='/admin/report-status'&&r.method==='POST'){await audit(env,sc,'report_status',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const st=b.status==='done'?'done':'pending';
   const rawResultImage=typeof b.result_image==='string'?b.result_image:'';
   if(rawResultImage&&(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(rawResultImage)||rawResultImage.length>1400000))
    return json({error:'result image too large',max_image_chars:1400000},413);
   const resultText=typeof b.result_text==='string'?b.result_text.trim().slice(0,2000):null;
   const beforeRow=await env.DB.prepare('SELECT user_id,message,status FROM owner_reports WHERE id=?').bind(String(b.id||'')).first();
   const upd=await env.DB.prepare('UPDATE owner_reports SET status=?,done_at=?,result_image=CASE WHEN ?<>\'\' THEN ? ELSE result_image END,result_text=CASE WHEN ? IS NOT NULL THEN ? ELSE result_text END WHERE id=?').bind(st,st==='done'?Date.now():null,rawResultImage,rawResultImage,resultText,resultText,String(b.id||'')).run();
   if(typeof b.approval_text==='string'&&b.approval_text.trim()){
    await env.DB.prepare("UPDATE owner_reports SET approval_status='waiting',approval_text=?,approval_requested_at=?,approval_decided_at=NULL WHERE id=?").bind(b.approval_text.trim().slice(0,1000),Date.now(),String(b.id||'')).run();
    const notifyP=notifyOwners(env,{kind:'owner_report_approval',actorId:'muse-approval:'+String(b.id||''),actorName:'Report ទៅ Muse',body:'🔐 Muse សុំការអនុញ្ញាតក្នុង Report៖ '+b.approval_text.trim().slice(0,140),url:'pandy.html',dedupeMs:0}).catch(()=>null);
    if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP)}
   if(st==='done'&&beforeRow&&beforeRow.status!=='done'){
    const bm=String(beforeRow.message||'').match(/^\[HENDA_AI_IMAGE batch=([A-Za-z0-9-]+) idx=(\d+) total=(\d+)\]/);
    if(bm){const total=Math.max(1,Math.min(10,+bm[3]||1));
     const sib=await env.DB.prepare("SELECT status FROM owner_reports WHERE user_id=? AND message LIKE ?").bind(beforeRow.user_id,'[HENDA_AI_IMAGE batch='+bm[1]+' %').all();
     const rows=sib.results||[];
     if(rows.length>=total&&rows.every(x=>x.status==='done')){
      const notifyP=notifyUser(env,{userId:beforeRow.user_id,kind:'ai_image_done',actorId:'ai-image-batch:'+bm[1],actorName:'PANDY',body:'រូបភាពរបស់អ្នក '+total+' រូបបង្កើតរួចហើយ',url:'pandy.html',dedupeMs:864e5}).catch(()=>null);
      if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP);else await notifyP;}}
    else if(/^\[AI_GAME(\s|\])/.test(String(beforeRow.message||''))){
      const notifyP=notifyUser(env,{userId:beforeRow.user_id,kind:'ai_game_done',actorId:'ai-game:'+String(b.id||''),actorName:'PANDY',body:'ហ្គេមរបស់អ្នកបង្កើតរួចហើយ',url:'pandy.html',dedupeMs:864e5}).catch(()=>null);
      if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP);else await notifyP;}
    else if(/^\[AI_BUILDER(\s|\])/.test(String(beforeRow.message||''))){
      const notifyP=notifyUser(env,{userId:beforeRow.user_id,kind:'ai_builder_done',actorId:'ai-builder:'+String(b.id||''),actorName:'PANDY',body:'វេបសាយរបស់អ្នកបង្កើតរួចហើយ',url:'pandy.html',dedupeMs:864e5}).catch(()=>null);
      if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP);else await notifyP;}
    else if(/^\[HENDA_AI_IMAGE(\s|\])/.test(String(beforeRow.message||''))){
      const notifyP=notifyUser(env,{userId:beforeRow.user_id,kind:'ai_image_done',actorId:'ai-image-one:'+String(b.id||''),actorName:'PANDY',body:'រូបភាពរបស់អ្នក 1 រូបបង្កើតរួចហើយ',url:'pandy.html',dedupeMs:864e5}).catch(()=>null);
      if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP);else await notifyP;}}
   return json({ok:true,status:st,updated:!!(upd.meta&&upd.meta.changes>0),result_image_saved:!!rawResultImage,approval_waiting:!!(typeof b.approval_text==='string'&&b.approval_text.trim())})}
  if(p==='/admin/report-approval'&&r.method==='POST'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const decision=b.decision==='allow'?'approved':(b.decision==='deny'?'denied':'');
   if(!decision)return json({error:'decision required'},400);
   const now=Date.now();
   const upd=await env.DB.prepare("UPDATE owner_reports SET approval_status=?,approval_decided_at=? WHERE id=? AND approval_status='waiting'").bind(decision,now,String(b.id||'')).run();
   const changed=!!(upd.meta&&upd.meta.changes>0);
   if(changed){const notifyP=notifyOwners(env,{kind:'owner_report_approval_decision',actorId:'owner-approval:'+String(b.id||'')+':'+now,actorName:'Report ទៅ Muse',body:decision==='approved'?'✅ Oun បានចុច Allow ក្នុង Report ហើយ Muse អាចធ្វើបន្តបាន':'❌ Oun មិនអនុញ្ញាតក្នុង Report ទេ',url:'pandy.html',dedupeMs:0}).catch(()=>null);
    if(ctx&&ctx.waitUntil)ctx.waitUntil(notifyP)}
   return json({ok:true,approval_status:decision,approval_decided_at:now,updated:changed})}
  if(p==='/admin/channel-api-keys'&&r.method==='GET'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const rows=await env.DB.prepare('SELECT id,name,key_prefix,scopes,created_at,last_used_at,revoked_at FROM channel_api_keys WHERE owner_id=? ORDER BY created_at DESC LIMIT 50').bind(uid).all();
   return json({ok:true,keys:rows.results||[]})}
  if(p==='/admin/channel-api-key'&&r.method==='POST'){await audit(env,sc,'api_key_create',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const plain=newApiKeyPlaintext(),kid=id(),now=Date.now();
   await env.DB.prepare('INSERT INTO channel_api_keys VALUES(?,?,?,?,?,?,?,?,0)').bind(kid,uid,String(b.name||'External AI').slice(0,80),await hash(plain),plain.slice(0,19)+'…','channel:post',now,0).run();
   return json({ok:true,id:kid,api_key:plain,key_prefix:plain.slice(0,19)+'…',scopes:['channel:post'],created_at:now,warning:'Copy this API key now. It is shown only once and cannot be recovered; create a new one if lost.'},201)}
  if(p==='/admin/channel-api-key/revoke'&&r.method==='POST'){await audit(env,sc,'api_key_revoke',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const upd=await env.DB.prepare('UPDATE channel_api_keys SET revoked_at=? WHERE id=? AND owner_id=? AND (revoked_at IS NULL OR revoked_at=0)').bind(Date.now(),String(b.id||''),uid).run();
   return json({ok:true,revoked:!!(upd.meta&&upd.meta.changes>0)})}

  /* Telegram-fast chat + account sync (Oun 2026-12-26): messages are
     saved on the phone instantly AND on the server tied to the account,
     so the same account on another phone sees the same chats, playlist,
     purchases and profile. Google can be linked to an existing account. */
  if(p==='/chat/people'&&r.method==='GET'){
   /* Chat shows real people only (Oun 2026-12-26): accounts actually
      registered on the server, never starter/auto people. Test accounts
      and banned accounts are excluded; no phone/password/private data. */
   const rows=await env.DB.prepare("SELECT users.id,users.name,users.username,users.avatar,users.location,users.created_at,presence.last_seen,presence.online,presence.status,presence.status_peer,presence.status_at,(SELECT COUNT(*) FROM owners WHERE owners.user_id=users.id) is_owner,(SELECT MAX(until) FROM verify_reqs WHERE verify_reqs.user_id=users.id AND status='approved') verify_until FROM users LEFT JOIN presence ON presence.user_id=users.id WHERE users.id<>? AND COALESCE(users.banned,0)=0 AND lower(users.username) NOT LIKE 'test%' AND lower(users.username) NOT LIKE 'pandytest%' AND lower(users.username) NOT LIKE 'testqa%' AND lower(users.username) NOT LIKE 'qacall%' AND lower(users.username) NOT LIKE 'qa%' AND users.name NOT LIKE 'QA %' ORDER BY users.created_at DESC LIMIT 200").bind(uid).all();
   const profRows=await env.DB.prepare("SELECT user_id,value FROM account_data WHERE key='profile'").all();const profAv={};for(const pr of profRows.results||[]){try{const pv=JSON.parse(pr.value);if(pv&&pv.avatarData)profAv[pr.user_id]=pv.avatarData}catch(e){}}
   return json({ok:true,people:(rows.results||[]).map(x=>({id:x.id,name:x.name||x.username||'PANDY',username:x.username||x.id,avatar:profAv[x.id]||x.avatar||'',location:x.location||'',created_at:x.created_at||0,is_owner:!!x.is_owner,verified:!!x.is_owner||Number(x.verify_until||0)>Date.now(),...presenceOut(x,Date.now())}))})}
  if(p==='/chat/send'&&r.method==='POST'){if(memRate('chat:'+uid,180,60000))return json({error:'too many messages, wait a little'},429);
   const toUser=String(b.to_username||'').replace(/^@/,'').slice(0,80),toId=String(b.to_user_id||'').slice(0,80);
   await ensureChatAccountTables(env);
   const type=['text','image','voice','call'].includes(b.type)?b.type:'text';
   const text=String(b.text||'').slice(0,4000),data=String(b.data||'');
   if(type==='text'&&!text.trim())return json({error:'text required'},400);
   if(data.length>700000)return json({error:'media too large'},413);if(type==='image'&&data&&!/^data:image\/(jpeg|png|webp);base64,/.test(data)&&!/^https:\/\//.test(data))return json({error:'image invalid'},400);if(type==='voice'&&data&&!/^data:audio\//.test(data)&&!/^https:\/\//.test(data))return json({error:'voice invalid'},400);
   let target=null;
   if(toId)target=await env.DB.prepare('SELECT id,name,username,COALESCE(banned,0) banned FROM users WHERE id=?').bind(toId).first();
   if(!target&&toUser)target=await env.DB.prepare('SELECT id,name,username,COALESCE(banned,0) banned FROM users WHERE lower(username)=lower(?)').bind(toUser).first();
   if(!target&&toUser){const byName=await env.DB.prepare('SELECT id,name,username,COALESCE(banned,0) banned FROM users WHERE name=? LIMIT 2').bind(toUser).all();if(byName.results&&byName.results.length===1)target=byName.results[0]}
   if(!target||target.id===uid||target.banned||/^(test|pandytest|testqa|qacall|qa)/i.test(target.username||'')||/^QA\b/.test(target.name||''))return json({error:'real person not found'},404);
   const meRow=await env.DB.prepare('SELECT name,username FROM users WHERE id=?').bind(uid).first();
   const clientId=String(b.client_id||id()).slice(0,80),now=Date.now();
   const ex=await env.DB.prepare('SELECT id,created_at,read_at FROM chat_messages WHERE sender_id=? AND client_id=?').bind(uid,clientId).first();
   if(ex)return json({ok:true,id:ex.id,client_id:clientId,created_at:ex.created_at,read_at:ex.read_at||0,delivered:!!target,deduped:true});
   const mid=id();
   await env.DB.prepare('INSERT INTO chat_messages(id,sender_id,recipient_id,recipient_key,sender_key,client_id,type,text,data,dur,reply_text,created_at,read_at,meta_updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,0)').bind(mid,uid,target.id,target.username||toUser,meRow?meRow.username:'',clientId,type,text,data,Number(b.dur)||0,String(b.reply_text||'').slice(0,300),now).run();
   let sent=0;
   if(target&&target.id!==uid&&type!=='call'){const nr=await notifyUser(env,{userId:target.id,kind:'chat',actorId:uid,actorName:meRow?meRow.name:'',body:(meRow?meRow.name+' ':'')+(type==='voice'?'បានផ្ញើសារសំឡេង 🎤':type==='image'?'បានផ្ញើរូបភាព 🖼️':'បានផ្ញើសារ: '+text.slice(0,80)),url:'pandy.html?chat='+encodeURIComponent(meRow?meRow.username||uid:uid),dedupeMs:0});sent=nr.sent||0}
   return json({ok:true,id:mid,client_id:clientId,created_at:now,delivered:!!target,push_sent:sent},201)}
  if(p==='/chat/sync'&&r.method==='GET'){
   await ensureChatAccountTables(env);
   const since=Math.max(0,Number(u.searchParams.get('since')||0)||0);
   const rows=await env.DB.prepare(`SELECT chat_messages.*,su.name sender_name,su.username sender_username,ru.name recipient_name,ru.username recipient_username FROM chat_messages LEFT JOIN users su ON su.id=chat_messages.sender_id LEFT JOIN users ru ON ru.id=chat_messages.recipient_id WHERE (chat_messages.sender_id=? OR chat_messages.recipient_id=?) AND (chat_messages.created_at>? OR COALESCE(chat_messages.meta_updated_at,0)>?) ORDER BY chat_messages.created_at ASC LIMIT 300`).bind(uid,uid,since,since).all();
   const meRow=await env.DB.prepare('SELECT username FROM users WHERE id=?').bind(uid).first();
   const pres=await presenceList(env,uid,Date.now());
   return json({ok:true,me_username:meRow?meRow.username:'',presence:pres,messages:(rows.results||[]).map(m=>({id:m.id,client_id:m.client_id,from_me:m.sender_id===uid,sender_username:m.sender_username||m.sender_key||'',sender_name:m.sender_name||'',recipient_username:m.recipient_username||m.recipient_key||'',recipient_name:m.recipient_name||'',type:m.type,text:m.text||'',data:m.data||'',dur:m.dur||0,reply_text:m.reply_text||'',created_at:m.created_at,read_at:m.read_at||0}))})}
  if(p==='/chat/call-update'&&r.method==='POST'){
   await ensureChatAccountTables(env);
   const cid=String(b.client_id||'').slice(0,80),text=String(b.text||'').slice(0,300);
   if(!cid||!text)return json({error:'call history required'},400);
   const row=await env.DB.prepare("SELECT id FROM chat_messages WHERE client_id=? AND type='call' AND (sender_id=? OR recipient_id=?)").bind(cid,uid,uid).first();
   if(!row)return json({error:'call history not found'},404);
   await env.DB.prepare('UPDATE chat_messages SET text=?,dur=?,meta_updated_at=? WHERE id=?').bind(text,Number(b.dur)||0,Date.now(),row.id).run();
   return json({ok:true})}
  if(p==='/chat/read'&&r.method==='POST'){
   const peer=String(b.peer_username||'').replace(/^@/,'').slice(0,80);
   await env.DB.prepare('UPDATE chat_messages SET read_at=? WHERE recipient_id=? AND sender_key=? AND read_at=0').bind(Date.now(),uid,peer).run();
   return json({ok:true})}

  /* PANDY voice/video calls (Oun 2026-12-27): WebRTC signaling only.
     Media goes phone-to-phone; server stores short-lived signals. */
  if(p==='/call/signal'&&r.method==='POST'){if(memRate('call:'+uid,240,60000))return json({error:'too many requests'},429);
   await ensureChatAccountTables(env);
   const toUser=String(b.to_username||'').replace(/^@/,'').slice(0,80),toId=String(b.to_user_id||'').slice(0,80);
   const kind=['invite','accept','reject','offer','answer','ice','end','busy'].includes(b.kind)?b.kind:'';
   const callId=String(b.call_id||'').slice(0,80),data=String(b.data||'');
   if(!kind||!callId)return json({error:'call signal required'},400);
   if(data.length>60000)return json({error:'signal too large'},413);
   let target=null;
   if(toId)target=await env.DB.prepare('SELECT id,name,username,COALESCE(banned,0) banned FROM users WHERE id=?').bind(toId).first();
   if(!target&&toUser)target=await env.DB.prepare('SELECT id,name,username,COALESCE(banned,0) banned FROM users WHERE username=?').bind(toUser).first();
   if(!target||target.id===uid||target.banned||/^(test|pandytest|testqa|qacall|qa)/i.test(target.username||'')||/^QA\b/.test(target.name||''))return json({error:'real person not found'},404);
   const meRow=await env.DB.prepare('SELECT name,username FROM users WHERE id=?').bind(uid).first();
   const now=Date.now();
   await env.DB.prepare('DELETE FROM call_signals WHERE created_at<?').bind(now-864e5).run();
   await env.DB.prepare('INSERT INTO call_signals VALUES(?,?,?,?,?,?,?)').bind(id(),callId,uid,target.id,kind,data,now).run();
   let sent=0;
   if(kind==='invite'){
     let video=false;try{video=!!JSON.parse(data||'{}').video}catch(e){}
     const nr=await notifyUser(env,{userId:target.id,kind:'call',actorId:uid,actorName:meRow?meRow.name:'',body:(meRow?meRow.name+' ':'')+(video?'កំពុងខលវីដេអូមកអ្នក 📹':'កំពុងខលសំឡេងមកអ្នក 📞'),url:'pandy.html?chat='+encodeURIComponent(meRow?meRow.username||uid:uid),dedupeMs:0});sent=nr.sent||0}
   return json({ok:true,created_at:now,push_sent:sent},201)}
  if(p==='/call/poll'&&r.method==='GET'){
   await ensureChatAccountTables(env);
   const since=Math.max(0,Number(u.searchParams.get('since')||0)||0);
   const rows=await env.DB.prepare(`SELECT call_signals.*,su.name sender_name,su.username sender_username,su.avatar sender_avatar FROM call_signals LEFT JOIN users su ON su.id=call_signals.sender_id WHERE call_signals.recipient_id=? AND call_signals.created_at>? ORDER BY call_signals.created_at ASC LIMIT 100`).bind(uid,since).all();
   return json({ok:true,signals:(rows.results||[]).map(m=>({id:m.id,call_id:m.call_id,kind:m.kind,data:m.data||'',sender_id:m.sender_id,sender_name:m.sender_name||'',sender_username:m.sender_username||'',sender_avatar:m.sender_avatar||'',created_at:m.created_at}))})}

  if(p==='/ai-creations/sync'&&r.method==='POST'){
   await ensureChatAccountTables(env);
   const incoming=Array.isArray(b.items)?b.items.slice(0,30):[];const ffSync=await featureFlags(env);
   let saved=0;
   for(const x of incoming){
    if(!x||!x.id||!x.url)continue;
    const cid=String(x.id).slice(0,160),kind=['image','song','video','builder','game'].includes(x.kind)?x.kind:'image';
    const url=String(x.url||'');
    if(url.length>2500000)continue;
    if(!/^(data:image\/|https:\/\/)/.test(url)&&kind==='image')continue;
    if((kind==='builder'||kind==='game')&&!/^data:text\/html/.test(url))continue;
    if(kind==='builder'&&!ffSync.bate_ai_builder){const exB=await env.DB.prepare('SELECT id FROM ai_creations WHERE user_id=? AND id=?').bind(uid,cid).first();if(!exB)continue}
    if(kind==='game'&&!ffSync.bate_ai_create_games){const exG=await env.DB.prepare('SELECT id FROM ai_creations WHERE user_id=? AND id=?').bind(uid,cid).first();if(!exG)continue}
    const created=Math.max(0,Number(x.time||x.created_at)||Date.now());
    const metaObj={};['quality','engine','style','provider','postedMusic','enhanced','jobId','preview','template','platform'].forEach(k=>{if(x[k]!=null)metaObj[k]=x[k]});
    await env.DB.prepare(`INSERT INTO ai_creations(user_id,id,kind,url,title,prompt,meta,created_at,updated_at,deleted) VALUES(?,?,?,?,?,?,?,?,?,0)
      ON CONFLICT(user_id,id) DO UPDATE SET kind=excluded.kind,url=CASE WHEN length(excluded.url)>length(ai_creations.url) THEN excluded.url ELSE ai_creations.url END,title=CASE WHEN excluded.title<>'' THEN excluded.title ELSE ai_creations.title END,prompt=CASE WHEN excluded.prompt<>'' THEN excluded.prompt ELSE ai_creations.prompt END,meta=excluded.meta,created_at=CASE WHEN ai_creations.created_at=0 THEN excluded.created_at ELSE ai_creations.created_at END,updated_at=excluded.updated_at,deleted=0`).bind(uid,cid,kind,url,String(x.title||'').slice(0,500),String(x.prompt||'').slice(0,2000),JSON.stringify(metaObj),created,Date.now()).run();
    saved++;
   }
   /* Restore every finished owner Create Image result already on the server
      (owner_reports.result_image) into this account permanently. This is
      idempotent by report id and never deletes anything. */
   let restored=0;
   try{
    const reps=await env.DB.prepare("SELECT id,message,result_text,result_image,created_at,done_at FROM owner_reports WHERE user_id=? AND status='done' AND length(COALESCE(result_image,''))>100 ORDER BY created_at ASC LIMIT 300").bind(uid).all();
    for(const rep of reps.results||[]){
     const msg=String(rep.message||'');
     let prompt='';
     const m=msg.match(/<<<OUN_TEXT>>>\n([\s\S]*?)\n<<<END_OUN_TEXT>>>/);
     if(m)prompt=m[1].trim();
     else if(!msg.startsWith('[HENDA_AI_IMAGE]'))prompt=msg.trim();
     else{const lines=msg.split('\n').map(v=>v.trim()).filter(Boolean);prompt=lines.find(v=>v&&!v.startsWith('[HENDA')&&!v.includes('PANDY AI Pro')&&!v.includes('Create Image')&&!v.includes('Report'))||''}
     const title=(prompt||'Create Image').slice(0,500);
     const cid='report-'+rep.id;
     const ex=await env.DB.prepare('SELECT id FROM ai_creations WHERE user_id=? AND id=?').bind(uid,cid).first();
     await env.DB.prepare(`INSERT INTO ai_creations(user_id,id,kind,url,title,prompt,meta,created_at,updated_at,deleted) VALUES(?,?,?,?,?,?,?,?,?,0)
       ON CONFLICT(user_id,id) DO UPDATE SET url=CASE WHEN length(excluded.url)>length(ai_creations.url) THEN excluded.url ELSE ai_creations.url END,title=CASE WHEN ai_creations.title='' OR ai_creations.title='Create Image' THEN excluded.title ELSE ai_creations.title END,prompt=CASE WHEN ai_creations.prompt='' THEN excluded.prompt ELSE ai_creations.prompt END,updated_at=excluded.updated_at,deleted=0`).bind(uid,cid,'image',String(rep.result_image||''),title,prompt.slice(0,2000),JSON.stringify({engine:'henda',quality:'fullhd',restored:true}),Number(rep.done_at||rep.created_at)||Date.now(),Date.now()).run();
     if(!ex)restored++;
    }
   }catch(e){}
   const rows=await env.DB.prepare('SELECT id,kind,title,prompt,meta,created_at,updated_at,length(url) bytes FROM ai_creations WHERE user_id=? AND COALESCE(deleted,0)=0 ORDER BY created_at DESC LIMIT 300').bind(uid).all();
   const items=(rows.results||[]).map(row=>{let meta={};try{meta=JSON.parse(row.meta||'{}')}catch(e){}return Object.assign({},meta,{id:row.id,kind:row.kind,title:row.title||'',prompt:row.prompt||'',time:row.created_at||0,updated_at:row.updated_at||0,bytes:row.bytes||0,server:true})});
   return json({ok:true,saved,restored,items});
  }
  if(p==='/ai-creations/item'&&r.method==='GET'){
   await ensureChatAccountTables(env);
   const cid=String(u.searchParams.get('id')||'').slice(0,160);
   const row=await env.DB.prepare('SELECT id,kind,url,title,prompt,meta,created_at FROM ai_creations WHERE user_id=? AND id=? AND COALESCE(deleted,0)=0').bind(uid,cid).first();
   if(!row)return json({error:'creation not found'},404);
   let meta={};try{meta=JSON.parse(row.meta||'{}')}catch(e){}
   return json({ok:true,item:Object.assign({},meta,{id:row.id,kind:row.kind,url:row.url,title:row.title||'',prompt:row.prompt||'',time:row.created_at||0,server:true})});
  }
  if(p==='/account/sync'&&r.method==='POST'){
   const items=(b.items&&typeof b.items==='object')?b.items:{};
   const allowed=['chats','follows','interest','playlist','music_taste','profile','quality','lang','theme','saved_meta'];/* music_sub/music_until are server-authoritative (Admin grant/disconnect) — client sync must never overwrite them */
   for(const k of allowed){const it=items[k];if(!it)continue;let val=typeof it.value==='string'?it.value:JSON.stringify(it.value==null?null:it.value);
    if(val.length>900000)continue;let upd=Math.max(0,Number(it.updated_at)||Date.now());
    if(k==='profile'&&it.value&&typeof it.value==='object'){
     /* Profile media restore: a Google initial picture must never erase the
        chosen/uploaded PANDY avatar or banner already synced. Media present
        on either side is kept unless a newer profile explicitly removes it. */
     const cur=await env.DB.prepare('SELECT value,updated_at FROM account_data WHERE user_id=? AND key=?').bind(uid,k).first();
     let old={};try{old=cur?JSON.parse(cur.value):{}}catch(e){}
     const inc=Object.assign({},it.value),isNewer=!cur||upd>=Number(cur.updated_at||0);
     const google=v=>/^https:\/\/lh3\.googleusercontent\.com\//.test(String(v||''));
     if(google(inc.avatarData)&&(inc.avatarIdx!=null||old.avatarIdx!=null||(old.avatarData&&!google(old.avatarData))))inc.avatarData=(old.avatarData&&!google(old.avatarData))?old.avatarData:null;
     if(inc.avatarIdx==null&&old.avatarIdx!=null)inc.avatarIdx=old.avatarIdx;
     if(!inc.avatarData&&old.avatarData&&!google(old.avatarData)&&!(isNewer&&inc.profileVersion>=2&&inc.avatarIdx!=null))inc.avatarData=old.avatarData;
     if(!inc.cover&&old.cover&&!(isNewer&&inc.profileVersion>=2&&Object.prototype.hasOwnProperty.call(inc,'cover'))) {inc.cover=old.cover;inc.coverColor=old.coverColor||inc.coverColor||''}
     if(!isNewer&&(inc.cover!==old.cover||inc.avatarData!==old.avatarData||inc.avatarIdx!==old.avatarIdx))upd=Number(cur.updated_at||upd)+1;
     val=JSON.stringify(inc);if(val.length>900000)continue;
     /* Real profile photo must show as the real photo everywhere
        (Oun 2026-12-27): keep users.avatar in step with the synced
        profile so chat/people never fall back to a generated avatar. */
     try{const av=String(inc.avatarData||'');if(av&&av.length<=900000&&/^(data:image\/(jpeg|png|webp);base64,|https:\/\/)/.test(av))await env.DB.prepare('UPDATE users SET avatar=? WHERE id=?').bind(av,uid).run();
     if(inc.name&&String(inc.name).trim()!=='បងមូវ'||inc.name&&await isOwner(env,uid))await env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(String(inc.name).slice(0,120),uid).run()}catch(e){}
    }
    await env.DB.prepare('INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at WHERE excluded.updated_at>=account_data.updated_at').bind(uid,k,val,upd).run()}
   const rows=await env.DB.prepare('SELECT key,value,updated_at FROM account_data WHERE user_id=?').bind(uid).all();
   const out={};for(const row of rows.results||[]){try{out[row.key]={value:JSON.parse(row.value),updated_at:row.updated_at}}catch(e){out[row.key]={value:row.value,updated_at:row.updated_at}}}
   const links=await env.DB.prepare('SELECT provider,email,name,linked_at FROM account_links WHERE user_id=?').bind(uid).all();
   const pr=await env.DB.prepare('SELECT id,package,amount,status,created_at,decided_at,until FROM purchase_reqs WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(uid).all();
   const vr=await env.DB.prepare('SELECT id,amount,status,created_at,until FROM verify_reqs WHERE user_id=? ORDER BY created_at DESC LIMIT 20').bind(uid).all();
   return json({ok:true,items:out,links:links.results||[],purchases:pr.results||[],verify:vr.results||[]})}
  if(p==='/account/link-google'&&r.method==='POST'){
   if(memRate('google:'+sc.ip,30,36e5))return json({error:'too many requests'},429);const tok=String(b.id_token||'');if(!tok)return json({error:'google token required'},400);
   const gr=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(tok));
   const gj=await gr.json().catch(()=>({}));
   if(!gr.ok||!gj.sub)return json({error:'google token invalid'},401);
   if(gj.aud!=='280046437602-16mnff5qtpeb2jk4r5cass8rmaaj2vof.apps.googleusercontent.com')return json({error:'google audience mismatch'},401);
   if(gj.exp&&Number(gj.exp)*1000<Date.now())return json({error:'google token expired'},401);
   const ex=await env.DB.prepare('SELECT user_id FROM account_links WHERE provider=? AND provider_id=?').bind('google',String(gj.sub)).first();
   if(ex&&ex.user_id!==uid)return json({error:'google already linked to another PANDY account'},409);
   await env.DB.prepare('INSERT OR REPLACE INTO account_links VALUES(?,?,?,?,?,?)').bind(uid,'google',String(gj.sub),String(gj.email||'').slice(0,160),String(gj.name||'').slice(0,120),Date.now()).run();
   return json({ok:true,provider:'google',email:gj.email||'',name:gj.name||''})}
  if(p==='/account/links'&&r.method==='GET'){
   const links=await env.DB.prepare('SELECT provider,email,name,linked_at FROM account_links WHERE user_id=?').bind(uid).all();
   return json({ok:true,links:links.results||[]})}
  if(p==='/saved/sync'&&r.method==='POST'){
   const entries=Array.isArray(b.entries)?b.entries.slice(0,200):[];
   for(const e of entries){if(!e||!e.post||!e.post.id)continue;const postId=String(e.post.id).slice(0,160);
    const snapshot=JSON.stringify(e.post);if(snapshot.length>30000)continue;
    const savedAt=Math.max(0,Number(e.savedAt)||0),updatedAt=Math.max(0,Number(e.updatedAt)||0),deleted=e.deleted?1:0;
    await env.DB.prepare(`INSERT INTO saved_posts VALUES(?,?,?,?,?,?)
      ON CONFLICT(user_id,post_id) DO UPDATE SET snapshot=excluded.snapshot,saved_at=excluded.saved_at,updated_at=excluded.updated_at,deleted=excluded.deleted
      WHERE excluded.updated_at>=saved_posts.updated_at`).bind(uid,postId,snapshot,savedAt,updatedAt,deleted).run()}
   const rows=await env.DB.prepare('SELECT snapshot,saved_at,updated_at,deleted FROM saved_posts WHERE user_id=? ORDER BY saved_at DESC,updated_at DESC LIMIT 200').bind(uid).all();
   const out=[];for(const row of rows.results||[]){try{out.push({post:JSON.parse(row.snapshot),savedAt:row.saved_at||0,updatedAt:row.updated_at||0,deleted:!!row.deleted})}catch(e){}}
   return json({ok:true,entries:out})}
  if(p==='/views'&&r.method==='POST'){if(memRate('views:'+uid,600,36e5))return json({ok:true,deduped:true});const postId=String(b.post_id||'').slice(0,120);if(!postId)return json({error:'post_id required'},400);
   const country=/^[A-Z]{2}$/.test(String((r.cf&&r.cf.country)||''))?r.cf.country:'KH';
   await env.DB.prepare('INSERT INTO real_views VALUES(?,?,?,?,?)').bind(id(),uid,postId,country,Date.now()).run();
   const dayStart=Math.floor((Date.now()+7*36e5)/864e5)*864e5-7*36e5;
   const rv=await env.DB.prepare('SELECT COUNT(*) n FROM real_views').first();
   const rvt=await env.DB.prepare('SELECT COUNT(*) n FROM real_views WHERE created_at>=?').bind(dayStart).first();
   return json({ok:true,real_views:rv.n||0,real_views_today:rvt.n||0})}
  /* web275 friend request + confirm: DB4 notifications/push owner.
     Phone system push (Web Push VAPID: Android Chrome/Home Screen +
     iPhone Home Screen PWA Allow; APK native bridge while alive). */
  if(p.indexOf('/friends/')===0){
   await ensureFriendTable(env);await ensureNotifTable(env);
   const meRow=await env.DB.prepare('SELECT id,name,username,avatar FROM users WHERE id=?').bind(uid).first();
   if(!meRow)return json({error:'login required'},401);
   if(p==='/friends/requests'&&r.method==='GET'){
    const inc=await env.DB.prepare("SELECT fr.id,fr.created_at,u.id AS pid,u.name,u.username,u.avatar FROM friend_requests fr JOIN users u ON u.id=fr.from_id WHERE fr.to_id=? AND fr.status='pending' ORDER BY fr.created_at DESC LIMIT 50").bind(uid).all();
    const out=await env.DB.prepare("SELECT fr.id,fr.created_at,u.id AS pid,u.name,u.username,u.avatar FROM friend_requests fr JOIN users u ON u.id=fr.to_id WHERE fr.from_id=? AND fr.status='pending' ORDER BY fr.created_at DESC LIMIT 50").bind(uid).all();
    const acc=await env.DB.prepare("SELECT fr.id,fr.decided_at,u.id AS pid,u.name,u.username,u.avatar FROM friend_requests fr JOIN users u ON u.id=CASE WHEN fr.from_id=? THEN fr.to_id ELSE fr.from_id END WHERE (fr.from_id=? OR fr.to_id=?) AND fr.status='accepted' ORDER BY fr.decided_at DESC LIMIT 200").bind(uid,uid,uid).all();
    const map=rows=>(rows.results||[]).map(x=>({request_id:x.id,created_at:x.created_at||x.decided_at||0,...friendPersonOut({id:x.pid,name:x.name,username:x.username,avatar:x.avatar})}));
    return json({ok:true,incoming:map(inc),outgoing:map(out),friends:map(acc),db:'db4'});
   }
   if(p==='/friends/request'&&r.method==='POST'){
    if(memRate('friendreq:'+uid,60,36e5))return json({error:'too many requests'},429);
    const target=await friendResolveTarget(env,b);
    if(!target)return json({ok:true,status:'local',recipient_found:false,db:'db4'});
    if(target.id===uid)return json({ok:true,status:'self',db:'db4'});
    if(friendIsBotRow(target))return json({ok:true,status:'local',recipient_found:false,bot:true,db:'db4'});
    const rev=await env.DB.prepare('SELECT * FROM friend_requests WHERE from_id=? AND to_id=?').bind(target.id,uid).first();
    if(rev&&rev.status==='accepted')return json({ok:true,status:'accepted',request_id:rev.id,person:friendPersonOut(target),db:'db4'});
    if(rev&&rev.status==='pending')return json({ok:true,status:'incoming_pending',request_id:rev.id,person:friendPersonOut(target),db:'db4'});
    const ex=await env.DB.prepare('SELECT * FROM friend_requests WHERE from_id=? AND to_id=?').bind(uid,target.id).first();
    if(ex&&ex.status==='pending')return json({ok:true,status:'pending',request_id:ex.id,deduped:true,person:friendPersonOut(target),db:'db4'});
    if(ex&&ex.status==='accepted')return json({ok:true,status:'accepted',request_id:ex.id,person:friendPersonOut(target),db:'db4'});
    const rid=ex?ex.id:id(),now=Date.now();
    /* web308 Oun: Add Friend only 2/day; accept only recipient (respond checks to_id=uid), never auto-accept */
    const _dayStart=(()=>{const d=new Date(now+7*36e5);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-7*36e5})();
    const _sent=await env.DB.prepare("SELECT COUNT(*) AS c FROM friend_requests WHERE from_id=? AND created_at>=? AND status IN ('pending','accepted')").bind(uid,_dayStart).first();
    if(_sent&&+_sent.c>=2)return json({ok:false,error:'add_friend_daily_limit',status:'daily_limit',limit:2,db:'db4'},429);
    if(ex)await env.DB.prepare("UPDATE friend_requests SET status='pending',created_at=?,decided_at=0 WHERE id=?").bind(now,rid).run();
    else await env.DB.prepare("INSERT INTO friend_requests VALUES(?,?,?,'pending',?,0)").bind(rid,uid,target.id,now).run();
    const nr=await notifyUser(env,{userId:target.id,kind:'friend_request',actorId:uid,actorName:meRow.name||'',body:(meRow.name||'PANDY')+' បាន Add Friend មកអ្នក សូមចុច Confirm',url:'pandy.html?friend='+encodeURIComponent(meRow.username||uid),dedupeMs:0});
    return json({ok:true,status:'pending',request_id:rid,person:friendPersonOut(target),sent:nr.sent||0,notification_id:nr.notification_id,db:'db4'});
   }
   if(p==='/friends/respond'&&r.method==='POST'){
    if(memRate('friendresp:'+uid,120,36e5))return json({error:'too many requests'},429);
    const rid=String(b.request_id||'').slice(0,80),fromId=String(b.from_id||'').slice(0,80);
    let row=null;
    if(rid)row=await env.DB.prepare('SELECT * FROM friend_requests WHERE id=? AND to_id=?').bind(rid,uid).first();
    if(!row&&fromId)row=await env.DB.prepare("SELECT * FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").bind(fromId,uid).first();
    if(!row)return json({error:'request not found'},404);
    const other=await env.DB.prepare('SELECT id,name,username,avatar FROM users WHERE id=?').bind(row.from_id).first();
    if(row.status!=='pending')return json({ok:true,status:row.status,request_id:row.id,deduped:true,person:other?friendPersonOut(other):null,db:'db4'});
    const accept=b.accept!==false,now=Date.now();
    await env.DB.prepare('UPDATE friend_requests SET status=?,decided_at=? WHERE id=? AND status=\'pending\'').bind(accept?'accepted':'declined',now,row.id).run();
    let nr={sent:0,notification_id:null};
    if(accept){
     try{await env.DB.prepare('INSERT OR IGNORE INTO follows VALUES(?,?)').bind(uid,row.from_id).run();
         await env.DB.prepare('INSERT OR IGNORE INTO follows VALUES(?,?)').bind(row.from_id,uid).run();}catch(e){}
     nr=await notifyUser(env,{userId:row.from_id,kind:'friend_accept',actorId:uid,actorName:meRow.name||'',body:(meRow.name||'PANDY')+' បាន Confirm Add Friend របស់អ្នកហើយ ឥឡូវអ្នកជាមិត្តភក្តិគ្នា',url:'pandy.html?friend='+encodeURIComponent(meRow.username||uid),dedupeMs:0});
    }
    return json({ok:true,status:accept?'accepted':'declined',request_id:row.id,person:other?friendPersonOut(other):null,sent:nr.sent||0,notification_id:nr.notification_id,db:'db4'});
   }
   if(p==='/friends/cancel'&&r.method==='POST'){
    const target=await friendResolveTarget(env,b);
    if(target)await env.DB.prepare("DELETE FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").bind(uid,target.id).run();
    return json({ok:true,status:'cancelled',db:'db4'});
   }
   if(p==='/friends/remove'&&r.method==='POST'){
    const target=await friendResolveTarget(env,b);
    if(target){
     await env.DB.prepare("DELETE FROM friend_requests WHERE status='accepted' AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))").bind(uid,target.id,target.id,uid).run();
     try{await env.DB.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').bind(uid,target.id).run();}catch(e){}
    }
    return json({ok:true,status:'removed',db:'db4'});
   }
   return json({error:'not found'},404);
  }
  if(p==='/notifications'&&r.method==='GET'){await ensureNotifTable(env);const since=Math.max(0,Number(u.searchParams.get('since')||0)||0);
   const rows=await env.DB.prepare('SELECT id,kind,actor_id,actor_name,body,url,created_at,read_at FROM notifications WHERE user_id=? AND created_at>? ORDER BY created_at DESC LIMIT 50').bind(uid,since).all();
   const un=await env.DB.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at=0').bind(uid).first();
   return json({ok:true,notifications:rows.results||[],unread:un.n||0})}
  if(p==='/notifications/read'&&r.method==='POST'){await ensureNotifTable(env);await env.DB.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at=0').bind(Date.now(),uid).run();return json({ok:true})}
  if(p==='/push/notify'&&r.method==='POST'){if(memRate('notify:'+uid,60,36e5))return json({error:'too many requests'},429);const kind=['like','share','comment','follow','friend','post'].includes(b.kind)?b.kind:'post';
   const toName=String(b.to_name||'').slice(0,80),toUser=String(b.to_username||'').slice(0,80),toId=String(b.to_user_id||'').slice(0,80);
   const meRow=await env.DB.prepare('SELECT name,username FROM users WHERE id=?').bind(uid).first();
   let target=null;
   if(toId)target=await env.DB.prepare('SELECT id,name,username FROM users WHERE id=?').bind(toId).first();
   if(!target&&toUser)target=await env.DB.prepare('SELECT id,name,username FROM users WHERE username=?').bind(toUser).first();
   if(!target&&toName){const rows=await env.DB.prepare('SELECT id,name,username FROM users WHERE name=? LIMIT 2').bind(toName).all();if((rows.results||[]).length===1)target=rows.results[0]}
   if(target&&target.id===uid)return json({ok:true,sent:0,self:true});
   const bodies={like:'បាន Like អ្នក ❤️',share:'បាន Share ការផុសរបស់អ្នក',comment:'បាន Comment អ្នក',follow:'បាន Follow អ្នក',friend:'បានបន្ថែមអ្នកជាមិត្ត',post:'មានការផុសថ្មី'};
   const body=(meRow?meRow.name+' ':'')+(bodies[kind]||bodies.post);
   if(target){const r2=await notifyUser(env,{userId:target.id,kind,actorId:uid,actorName:meRow?meRow.name:'',body,url:'pandy.html'});return json({ok:true,sent:r2.sent,notification_id:r2.notification_id,deduped:!!r2.deduped,recipient_found:true})}
   const sent=await pushTo(env,'username=? OR name=?',[toUser,toName],{title:'PANDY',body,kind,actor_name:meRow?meRow.name:'',tag:'pandy-'+kind+'-'+Date.now(),url:'pandy.html'});
   return json({ok:true,sent,recipient_found:false})}
  if(p==='/verify/request'&&r.method==='POST'){if(memRate('verifyreq:'+uid,10,864e5))return json({error:'too many requests'},429);const shot=String(b.screenshot||'');if(!/^data:image\/(jpeg|png|webp);base64,/.test(shot)||shot.length>900000)return json({error:'payment screenshot required'},400);
   const vid=id();await env.DB.prepare('INSERT INTO verify_reqs VALUES(?,?,?,?,?,?,?)').bind(vid,uid,2.99,shot,'pending',Date.now(),0).run();
   const buyer=await env.DB.prepare('SELECT name,username FROM users WHERE id=?').bind(uid).first();
   const on=await notifyOwners(env,{kind:'purchase',actorId:uid,actorName:buyer?buyer.name:'',body:'🛒 '+(buyer?buyer.name:'អ្នកប្រើ')+' បានស្នើទិញកញ្ចប់ Verify $2.99/ខែ សូមចូល PANDY Admin ពិនិត្យ Screenshot បង់ប្រាក់',url:'pandy.html',dedupeMs:0});
   return json({ok:true,id:vid,status:'pending',price:2.99,months:1,owner_notified:on.sent,owner_notification_ids:on.notification_ids})}
  if((p==='/ai/plan'||p==='/ai/use')){
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_usage(user_id TEXT,kind TEXT,day TEXT,n INTEGER,PRIMARY KEY(user_id,kind,day))').run();
   const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   const owA=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();
   const getK=async k=>{const r=await env.DB.prepare('SELECT value FROM account_data WHERE user_id=? AND key=?').bind(uid,k).first();return r?r.value:''};
   const now=Date.now();let imgPlan=await getK('ai_image_plan'),imgUntil=+await getK('ai_image_until')||0,lyrUntil=+await getK('ai_lyrics_until')||0;
   if(imgUntil<=now)imgPlan='free';const lyrPro=lyrUntil>now;
   const used=async k=>{const r=await env.DB.prepare('SELECT n FROM ai_usage WHERE user_id=? AND kind=? AND day=?').bind(uid,k,day).first();return r?r.n||0:0};
   /* Oun: image counters are separate per plan — buying a package starts
      that plan at 0 (0/50Day or 0/∞), the Free 20 counter disappears while
      the package is active, and returns to Free 20/day after expiry.
      Legacy 'image' rows count only toward Free, never toward Pro 50. */
   const imgKind='image_'+imgPlan;
   let iu=await used(imgKind)+(imgPlan==='free'?await used('image'):0),lu=await used('lyrics');
   const imgLim=owA||imgPlan==='unlimited'?null:imgPlan==='pro7'?50:20,lyrLim=lyrPro?100:20; /* Oun: Ai lyrics Free 20/day, owner/Admin also must buy Pro */
   if(p==='/ai/use'&&r.method==='POST'){const kind=b.kind==='lyrics'?'lyrics':'image';const lim=kind==='image'?imgLim:lyrLim,cur=kind==='image'?iu:lu;
    const count=Math.min(10,Math.max(1,Math.floor(+b.count)||1));
    const batchMax=kind==='image'?(owA||imgPlan!=='free'?10:2):1;
    if(count>batchMax)return json({ok:false,error:'batch locked',batch_max:batchMax,image_plan:imgPlan,image_owner_unlimited:!!owA,image_used:iu,image_limit:imgLim,lyrics_pro:lyrPro,lyrics_owner_unlimited:false,lyrics_used:lu,lyrics_limit:lyrLim},403);
    if(lim!=null&&cur+count>lim)return json({ok:false,error:'daily limit',image_plan:imgPlan,image_owner_unlimited:!!owA,image_used:iu,image_limit:imgLim,lyrics_pro:lyrPro,lyrics_owner_unlimited:false,lyrics_used:lu,lyrics_limit:lyrLim},429);
    const updU=await env.DB.prepare('INSERT INTO ai_usage VALUES(?,?,?,?) ON CONFLICT(user_id,kind,day) DO UPDATE SET n=n+excluded.n WHERE ? IS NULL OR ai_usage.n+excluded.n<=?').bind(uid,kind==='image'?imgKind:kind,day,count,lim,lim).run();if(!(updU.meta&&updU.meta.changes>0))return json({ok:false,error:'daily limit',image_plan:imgPlan,image_owner_unlimited:!!owA,image_used:iu,image_limit:imgLim,lyrics_pro:lyrPro,lyrics_owner_unlimited:false,lyrics_used:lu,lyrics_limit:lyrLim},429);
    if(kind==='image')iu+=count;else lu+=count}
   return json({ok:true,image_plan:imgPlan,image_owner_unlimited:!!owA,image_until:imgUntil,image_used:iu,image_limit:imgLim,lyrics_pro:lyrPro,lyrics_owner_unlimited:false,lyrics_until:lyrUntil,lyrics_used:lu,lyrics_limit:lyrLim,day})}
  if(p==='/purchase/request'&&r.method==='POST'){const DIAMONDS={diamonds600:{amount:5,diamonds:600,bonus:0,label:'600 Diamonds $5'},diamonds1200:{amount:10,diamonds:1200,bonus:50,label:'1,200 + 50 Diamonds $10'},diamonds6000:{amount:49,diamonds:6000,bonus:200,label:'6,000 + 200 Diamonds $49'},'credit-starter':{amount:4.99,diamonds:550,bonus:0,label:'Starter 550 Song Credits $4.99'},'credit-pro':{amount:9.99,diamonds:1120,bonus:0,label:'Pro 1,120 Song Credits $9.99'},'credit-premium':{amount:18.99,diamonds:2360,bonus:0,label:'Premium 2,360 Song Credits $18.99'}};const AI_PACKS={'image-pro-7':1.99,'image-unlimited':4.99,'lyrics-pro':1.99};const pkg=['music','verify',...Object.keys(DIAMONDS),...Object.keys(AI_PACKS)].includes(b.package)?b.package:'music';const amount=DIAMONDS[pkg]?DIAMONDS[pkg].amount:AI_PACKS[pkg]||2.99;
   if(memRate('purchasereq:'+uid,30,864e5))return json({error:'too many requests'},429);const receipt=String(b.receipt||b.screenshot||'');if(receipt&&(!/^data:image\/(jpeg|png|webp);base64,/.test(receipt)||receipt.length>900000))return json({error:'receipt image too large'},413);
   await env.DB.prepare("UPDATE purchase_reqs SET status='expired',decided_at=? WHERE user_id=? AND status='pending' AND created_at<=?").bind(Date.now(),uid,Date.now()-864e5).run();
   const ex=await env.DB.prepare("SELECT id,created_at FROM purchase_reqs WHERE user_id=? AND package=? AND status='pending' AND created_at>? ORDER BY created_at DESC LIMIT 1").bind(uid,pkg,Date.now()-864e5).first();
   if(ex){if(receipt)await env.DB.prepare('UPDATE purchase_reqs SET receipt=? WHERE id=?').bind(receipt,ex.id).run();return json({ok:true,id:ex.id,status:'pending',package:pkg,amount,deduped:true,has_receipt:!!receipt,created_at:ex.created_at,expires_at:ex.created_at+864e5})}
   const pid=id(),nowMs=Date.now();await env.DB.prepare('INSERT INTO purchase_reqs(id,user_id,package,amount,status,created_at,receipt,credits) VALUES(?,?,?,?,?,?,?,?)').bind(pid,uid,pkg,amount,'pending',nowMs,receipt||null,DIAMONDS[pkg]?DIAMONDS[pkg].diamonds+DIAMONDS[pkg].bonus:0).run();
   const buyer=await env.DB.prepare('SELECT name,username FROM users WHERE id=?').bind(uid).first();
   const label=DIAMONDS[pkg]?DIAMONDS[pkg].label:(pkg==='music'?'PANDY Music $2.99/ខែ':'Verify $2.99/ខែ');
   const on=await notifyOwners(env,{kind:'purchase',actorId:uid,actorName:buyer?buyer.name:'',body:'🛒 '+(buyer?buyer.name:'អ្នកប្រើ')+' បានស្នើទិញកញ្ចប់ '+label+' សូមចូល PANDY Admin ពិនិត្យការបង់ប្រាក់',url:'pandy.html',dedupeMs:0});
   return json({ok:true,id:pid,status:'pending',package:pkg,amount,created_at:nowMs,expires_at:nowMs+864e5,diamonds:DIAMONDS[pkg]?DIAMONDS[pkg].diamonds+DIAMONDS[pkg].bonus:0,owner_notified:on.sent,owner_notification_ids:on.notification_ids})}
  if(p==='/purchase/status'){
   await env.DB.prepare("UPDATE purchase_reqs SET status='expired',decided_at=? WHERE user_id=? AND status='pending' AND created_at<=?").bind(Date.now(),uid,Date.now()-864e5).run();
   const pr=await env.DB.prepare('SELECT id,package,amount,status,created_at,decided_at,until,credits,reason FROM purchase_reqs WHERE user_id=? ORDER BY created_at DESC LIMIT 20').bind(uid).all();
   return json({ok:true,purchases:pr.results||[],now:Date.now()})}
  if(p==='/verify/status'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();
   if(ow)return json({ok:true,status:'approved',until:0,owner:true});
   const v=await env.DB.prepare('SELECT status,until,created_at FROM verify_reqs WHERE user_id=? ORDER BY created_at DESC LIMIT 1').bind(uid).first();
   if(!v)return json({ok:true,status:'none',until:0});
   const st=(v.status==='approved'&&v.until<=Date.now())?'expired':v.status;
   return json({ok:true,status:st,until:v.until||0})}
  if(p==='/monetize/apply'&&r.method==='POST'){const tier=b.tier==='tier2'?'tier2':'tier1';
   const ex=await env.DB.prepare('SELECT id,status FROM monetize_apps WHERE user_id=? AND tier=? ORDER BY created_at DESC LIMIT 1').bind(uid,tier).first();
   if(ex&&(ex.status==='pending'||ex.status==='approved'))return json({ok:true,id:ex.id,status:ex.status});
   const mid=id();await env.DB.prepare('INSERT INTO monetize_apps VALUES(?,?,?,?,?)').bind(mid,uid,tier,'pending',Date.now()).run();
   return json({ok:true,id:mid,status:'pending'})}
  if(p==='/monetize/status'){const rows=await env.DB.prepare('SELECT tier,status,created_at FROM monetize_apps WHERE user_id=? ORDER BY created_at DESC LIMIT 10').bind(uid).all();
   return json({ok:true,apps:rows.results})}
  if(p==='/admin/verify'&&r.method==='POST'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   if(b.action==='approve'){const until=Date.now()+180*864e5;await env.DB.prepare("UPDATE verify_reqs SET status='approved',until=? WHERE id=?").bind(until,b.id).run();return json({ok:true,status:'approved',until})}
   await env.DB.prepare("UPDATE verify_reqs SET status='rejected' WHERE id=?").bind(b.id).run();return json({ok:true,status:'rejected'})}
  if(p==='/admin/monetize'&&r.method==='POST'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const st=b.action==='approve'?'approved':'rejected';await env.DB.prepare('UPDATE monetize_apps SET status=? WHERE id=?').bind(st,b.id).run();return json({ok:true,status:st})}

  if((p==='/admin/purchase'||p==='/admin/purchase-decision')&&r.method==='POST'){await audit(env,sc,'purchase_decision',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const row=await env.DB.prepare('SELECT * FROM purchase_reqs WHERE id=?').bind(String(b.id||'')).first();if(!row)return json({error:'not found'},404);
   if(row.status==='pending'&&row.created_at<=Date.now()-864e5){await env.DB.prepare("UPDATE purchase_reqs SET status='expired',decided_at=? WHERE id=?").bind(Date.now(),row.id).run();return json({ok:true,status:'expired',already:true})}
   if(row.status!=='pending')return json({ok:true,status:row.status,already:true});
   const now=Date.now();
   if(b.action!=='approve'){const reason=String(b.reason||'').trim().slice(0,500);if(!reason)return json({error:'reason required'},400);
    await env.DB.prepare("UPDATE purchase_reqs SET status='rejected',decided_at=?,reason=? WHERE id=?").bind(now,reason,row.id).run();
    try{await notifyUser(env,{userId:row.user_id,kind:'purchase',actorId:'pandy-admin',actorName:'PANDY Admin',body:'❌ '+reason,url:'pandy.html',dedupeMs:0})}catch(e){}
    return json({ok:true,status:'rejected',reason})}
   let until=0,credits=row.credits||0;
   if(row.package==='music'){until=now+30*864e5;await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value='1',updated_at=excluded.updated_at").bind(row.user_id,'music_sub','1',now).run();
    await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(row.user_id,'music_until',String(until),now).run()}
   else if(row.package==='verify'){until=now+30*864e5;await env.DB.prepare('INSERT INTO verify_reqs VALUES(?,?,?,?,?,?,?)').bind(id(),row.user_id,2.99,row.receipt||'','approved',now,until).run()}
   else if(row.package==='image-pro-7'||row.package==='image-unlimited'||row.package==='lyrics-pro'){const days=row.package==='image-pro-7'?7:30;until=now+days*864e5;const setK=async(k,v)=>env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(row.user_id,k,String(v),now).run();
    if(row.package==='lyrics-pro')await setK('ai_lyrics_until',until);else{await setK('ai_image_plan',row.package==='image-unlimited'?'unlimited':'pro7');await setK('ai_image_until',until)}}
   else{const cur=await env.DB.prepare("SELECT value FROM account_data WHERE user_id=? AND key='song_credits'").bind(row.user_id).first();const bal=(Number(cur&&cur.value)||0)+credits;
    await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(row.user_id,'song_credits',String(bal),now).run()}
   await env.DB.prepare("UPDATE purchase_reqs SET status='approved',decided_at=?,until=? WHERE id=?").bind(now,until,row.id).run();
   try{await notifyUser(env,{userId:row.user_id,kind:'purchase',actorId:'pandy-admin',actorName:'PANDY Admin',body:'✅ សំណើទិញ '+row.package+' ត្រូវបានអនុម័តហើយ',url:'pandy.html',dedupeMs:0})}catch(e){}
   return json({ok:true,status:'approved',until,credits})}
  if(p==='/admin/purchase-receipt'&&r.method==='GET'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const row=await env.DB.prepare('SELECT receipt FROM purchase_reqs WHERE id=?').bind(String(u.searchParams.get('id')||'')).first();
   return json({ok:true,receipt:row?row.receipt||'':''})}
  if(p==='/admin/user-action'&&r.method==='POST'){await audit(env,sc,'user_action',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const target=String(b.user_id||'');if(!target)return json({error:'user required'},400);const tow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(target).first();if(tow)return json({error:'owner protected'},400);
   const tu=await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(target).first();if(!tu)return json({error:'user not found'},404);
   if(b.action==='ban'){await env.DB.prepare('UPDATE users SET banned=1 WHERE id=?').bind(target).run();try{await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(target).run()}catch(e){}try{await ensureDeviceSessions(env);await env.DB.prepare('DELETE FROM device_sessions WHERE user_id=?').bind(target).run()}catch(e){}return json({ok:true,banned:1})}
   await env.DB.prepare('UPDATE users SET banned=0 WHERE id=?').bind(target).run();return json({ok:true,banned:0})}
  if(p==='/admin/music-plan'&&r.method==='POST'){await audit(env,sc,'music_plan',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const target=String(b.user_id||'');if(!target)return json({error:'user required'},400);
   const tu=await env.DB.prepare('SELECT id,name FROM users WHERE id=?').bind(target).first();if(!tu)return json({error:'user not found'},404);
   const now=Date.now();
   if(b.action==='disconnect'){const tow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(target).first();if(tow)return json({error:'owner protected'},400);
    const reason=String(b.reason||'').trim().slice(0,500);if(!reason)return json({error:'reason required'},400);
    await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value='0',updated_at=excluded.updated_at").bind(target,'music_sub','0',now).run();
    await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value='0',updated_at=excluded.updated_at").bind(target,'music_until','0',now).run();
    await env.DB.prepare('INSERT INTO purchase_reqs(id,user_id,package,amount,status,created_at,decided_at,reason) VALUES(?,?,?,?,?,?,?,?)').bind(id(),target,'music',2.99,'rejected',now,now,reason).run();
    try{await notifyUser(env,{userId:target,kind:'purchase',actorId:'pandy-admin',actorName:'PANDY Admin',body:'❌ '+reason,url:'pandy.html',dedupeMs:0})}catch(e){}
    return json({ok:true,action:'disconnect',music_sub:'0',music_until:0,reason})}
   const cur=await env.DB.prepare("SELECT value FROM account_data WHERE user_id=? AND key='music_until'").bind(target).first();
   const curSub=await env.DB.prepare("SELECT value FROM account_data WHERE user_id=? AND key='music_sub'").bind(target).first();
   const base=(curSub&&curSub.value==='1'&&Number(cur&&cur.value)>now)?Number(cur.value):now;
   const until=base+30*864e5;
   await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value='1',updated_at=excluded.updated_at").bind(target,'music_sub','1',now).run();
   await env.DB.prepare("INSERT INTO account_data VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(target,'music_until',String(until),now).run();
   try{await notifyUser(env,{userId:target,kind:'purchase',actorId:'pandy-admin',actorName:'PANDY Admin',body:'🎵✅ PANDY Music $2.99/ខែ ១ ខែ ដល់ '+new Date(until).toLocaleDateString('en-GB'),url:'pandy.html',dedupeMs:0})}catch(e){}
   return json({ok:true,action:'grant',music_sub:'1',music_until:until})}
  if(p==='/admin/music-remove'&&r.method==='POST'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const url=String(b.url||'').trim().slice(0,2000);if(!/^https:\/\/[^\s]+$/.test(url))return json({error:'song url required'},400);
   await env.DB.prepare('INSERT INTO removed_songs VALUES(?,?,?,?) ON CONFLICT(url) DO UPDATE SET title=excluded.title,removed_by=excluded.removed_by,removed_at=excluded.removed_at').bind(url,String(b.title||'').slice(0,300),uid,Date.now()).run();
   return json({ok:true,removed:url})}
  if(p==='/admin/music-restore'&&r.method==='POST'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const url=String(b.url||'').trim().slice(0,2000);if(!url)return json({error:'song url required'},400);
   const del=await env.DB.prepare('DELETE FROM removed_songs WHERE url=?').bind(url).run();
   return json({ok:true,restored:url,changed:!!(del.meta&&del.meta.changes>0)})}
  if(p==='/admin/music-removed'&&r.method==='GET'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const rows=await env.DB.prepare('SELECT url,title,removed_at FROM removed_songs ORDER BY removed_at DESC LIMIT 500').all();
   return json({ok:true,removed:rows.results||[]})}
  if(p==='/admin/feature-toggle'&&r.method==='POST'){await audit(env,sc,'feature_toggle',String(b.action||b.feature||b.id||b.user_id||'').slice(0,80),uid);const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const key=b.feature==='builder'?'bate_ai_builder':b.feature==='game'?'bate_ai_create_games':'';
   if(!key)return json({error:'feature required'},400);
   const enabled=b.enabled===true||b.enabled===1||b.enabled==='1';
   await ensureAppSettings(env);
   await env.DB.prepare('INSERT INTO app_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind(key,enabled?'1':'0',Date.now(),uid).run();
   return json({ok:true,feature:b.feature,enabled,features:await featureFlags(env)})}
  if(p==='/admin/music-discount'&&r.method==='POST'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const price=Math.round(parseFloat(b.price)*100)/100;if(!(price>0&&price<2.99))return json({error:'price must be under 2.99'},400);
   const enabled=b.enabled===true||b.enabled===1||b.enabled==='1';await ensureAppSettings(env);
   await env.DB.prepare('INSERT INTO app_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind('music_discount',enabled?'1':'0',Date.now(),uid).run();
   await env.DB.prepare('INSERT INTO app_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind('music_discount_price',String(price),Date.now(),uid).run();
   return json({ok:true,features:await featureFlags(env)})}
  if(p==='/admin/overview'){const ow=await env.DB.prepare('SELECT user_id FROM owners WHERE user_id=?').bind(uid).first();if(!ow)return json({error:'owner only'},403);
   const otps=await env.DB.prepare("SELECT phone,'••••••' code,delivered,status,created_at,expires_at FROM otp_log ORDER BY created_at DESC LIMIT 50").all();
   const us=await env.DB.prepare("SELECT users.id,users.name,users.username,users.phone,users.created_at,COALESCE(users.banned,0) banned,(SELECT COUNT(*) FROM owners WHERE owners.user_id=users.id) is_owner,(SELECT email FROM account_links WHERE account_links.user_id=users.id AND provider='google' LIMIT 1) google_email,(SELECT MAX(until) FROM verify_reqs WHERE verify_reqs.user_id=users.id AND status='approved') verify_until,(SELECT value FROM account_data WHERE account_data.user_id=users.id AND key='song_credits') song_credits,(SELECT value FROM account_data WHERE account_data.user_id=users.id AND key='music_sub') music_sub,(SELECT value FROM account_data WHERE account_data.user_id=users.id AND key='music_until') music_until FROM users ORDER BY users.created_at DESC LIMIT 200").all();
   const vr=await env.DB.prepare('SELECT verify_reqs.id,verify_reqs.amount,verify_reqs.screenshot,verify_reqs.status,verify_reqs.created_at,verify_reqs.until,users.name,users.username FROM verify_reqs JOIN users ON users.id=verify_reqs.user_id ORDER BY verify_reqs.created_at DESC LIMIT 50').all();
   const ma=await env.DB.prepare('SELECT monetize_apps.id,monetize_apps.tier,monetize_apps.status,monetize_apps.created_at,users.name,users.username FROM monetize_apps JOIN users ON users.id=monetize_apps.user_id ORDER BY monetize_apps.created_at DESC LIMIT 50').all();
   await env.DB.prepare("UPDATE purchase_reqs SET status='expired',decided_at=? WHERE status='pending' AND created_at<=?").bind(Date.now(),Date.now()-864e5).run();
   const pr=await env.DB.prepare("SELECT purchase_reqs.id,purchase_reqs.package,purchase_reqs.amount,purchase_reqs.status,purchase_reqs.created_at,purchase_reqs.decided_at,purchase_reqs.until,purchase_reqs.credits,purchase_reqs.reason,(purchase_reqs.receipt IS NOT NULL AND purchase_reqs.receipt<>'') has_receipt,users.name,users.username FROM purchase_reqs JOIN users ON users.id=purchase_reqs.user_id ORDER BY CASE WHEN purchase_reqs.status='pending' THEN 0 ELSE 1 END,purchase_reqs.created_at DESC LIMIT 100").all();
   const ce=await env.DB.prepare('SELECT kind,message,view,theme,count,first_at,last_at FROM client_errors ORDER BY last_at DESC LIMIT 50').all();
   const ce24=await env.DB.prepare('SELECT COALESCE(SUM(count),0) n FROM client_errors WHERE last_at>?').bind(Date.now()-864e5).first();
   const reps=await env.DB.prepare("SELECT id,name,username,message,view,theme,status,created_at,done_at,result_text,approval_status,approval_text,approval_requested_at,approval_decided_at,(image IS NOT NULL AND image<>'') has_image,COALESCE(length(image),0) image_len,(result_image IS NOT NULL AND result_image<>'') has_result_image,COALESCE(length(result_image),0) result_image_len FROM owner_reports ORDER BY created_at DESC LIMIT 30").all();
   const pend=await env.DB.prepare("SELECT COUNT(*) n FROM owner_reports WHERE status='pending'").first();
   const rms=await env.DB.prepare('SELECT url,title,removed_at FROM removed_songs ORDER BY removed_at DESC LIMIT 500').all();
   return json({ok:true,features:await featureFlags(env),removed_songs:rms.results||[],otp_requests:otps.results,users:us.results,verify_requests:vr.results,monetize_apps:ma.results,purchase_requests:pr.results,client_errors:ce.results||[],owner_reports:reps.results||[],owner_reports_pending:pend?pend.n||0:0,health:{db:true,client_errors_24h:ce24?ce24.n||0:0,time:Date.now()}})}
  if(p==='/posts'&&r.method==='POST'){if(memRate('post:'+uid,60,36e5))return json({error:'too many requests'},429);const pid=id();await env.DB.prepare('INSERT INTO posts VALUES(?,?,?,?,?,?,?)').bind(pid,uid,String(b.text||'').slice(0,4000),String(b.category||'general').slice(0,40),['text','image','video'].includes(b.type)?b.type:'text',String(b.media_key||'').slice(0,300),Date.now()).run();return json({ok:true,id:pid})}
  if(p==='/feed'){const rows=await env.DB.prepare(`SELECT posts.*,users.name,users.username,COALESCE(i.score,0) interest,(SELECT COUNT(*) FROM likes WHERE post_id=posts.id) likes FROM posts JOIN users ON users.id=posts.user_id LEFT JOIN interests i ON i.user_id=? AND i.category=posts.category ORDER BY interest DESC,likes DESC,posts.created_at DESC LIMIT 50`).bind(uid).all();return json({ok:true,posts:rows.results})}
  let m;
  if(m=p.match(/^\/posts\/([^/]+)\/like$/)){const post=await env.DB.prepare('SELECT category,user_id FROM posts WHERE id=?').bind(m[1]).first();await env.DB.prepare('INSERT OR IGNORE INTO likes VALUES(?,?)').bind(m[1],uid).run();await bump(env,uid,post?.category,b.double?5:3);if(post&&post.user_id!==uid){const ar=await env.DB.prepare('SELECT name FROM users WHERE id=?').bind(uid).first();await notifyUser(env,{userId:post.user_id,kind:'like',actorId:uid,actorName:ar?ar.name:'',body:(ar?ar.name+' ':'')+'បាន Like អ្នក ❤️',url:'pandy.html',dedupeMs:600000})}return json({ok:true})}
  if(m=p.match(/^\/posts\/([^/]+)\/comment$/)){if(memRate('comment:'+uid,120,36e5))return json({error:'too many requests'},429);const post=await env.DB.prepare('SELECT category,user_id FROM posts WHERE id=?').bind(m[1]).first();await env.DB.prepare('INSERT INTO comments VALUES(?,?,?,?,?)').bind(id(),m[1],uid,String(b.text||'').slice(0,2000),Date.now()).run();await bump(env,uid,post?.category,2);if(post&&post.user_id!==uid){const ar=await env.DB.prepare('SELECT name FROM users WHERE id=?').bind(uid).first();await notifyUser(env,{userId:post.user_id,kind:'comment',actorId:uid,actorName:ar?ar.name:'',body:(ar?ar.name+' ':'')+'បាន Comment អ្នក: '+String(b.text||'').slice(0,80),url:'pandy.html',dedupeMs:0})}return json({ok:true})}
  if(m=p.match(/^\/follow\/([^/]+)$/)){const target=await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(m[1]).first();if(!target)return json({error:'user not found'},404);const ins=await env.DB.prepare('INSERT OR IGNORE INTO follows VALUES(?,?)').bind(uid,m[1]).run();let notified=null;if(m[1]!==uid&&ins.meta&&ins.meta.changes>0){const ar=await env.DB.prepare('SELECT name FROM users WHERE id=?').bind(uid).first();notified=await notifyUser(env,{userId:m[1],kind:'follow',actorId:uid,actorName:ar?ar.name:'',body:(ar?ar.name+' ':'')+'បាន Follow អ្នក',url:'pandy.html'})}return json({ok:true,new_follow:!!(ins.meta&&ins.meta.changes>0),sent:notified?notified.sent:0,notification_id:notified?notified.notification_id:null})}
  if(p==='/media'&&r.method==='PUT'){if(Number(r.headers.get('Content-Length')||0)>25000000)return json({error:'file too large'},413);const ctype=String(r.headers.get('Content-Type')||'');if(ctype&&!/^(image\/(jpeg|png|gif|webp)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|wav|ogg|x-m4a))/.test(ctype))return json({error:'file type not allowed'},400);const fname=String(u.searchParams.get('name')||'file');if(!/\.(jpe?g|png|gif|webp|mp4|webm|mov|mp3|m4a|wav|ogg)$/i.test(fname)){await secStrike(env,sc,'bad_upload',fname,p,uid,3,7);return json({error:'file type not allowed'},400)}const key=id()+'-'+fname.replace(/[^A-Za-z0-9._-]/g,'_');if(!env.MEDIA)return json({ok:false,error:'media_storage_not_enabled'},503);await env.MEDIA.put(key,r.body);return json({ok:true,key})}
  return json({error:'not found'},404);
 }catch(e){try{await secLog(env,sc,'server_error',String(e&&e.message||e).slice(0,160),p,'')}catch(_){}return json({error:'server error'},500)}
}}
