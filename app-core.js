const CONFIG = window.APP_CONFIG || {};
const TYPES = [
  ['rapid', 'Rapport rapide'], ['normal', 'Rapport normal'], ['normal_plus_plus', 'Rapport normal ++'], ['fell_express', 'Fellation express'],
  ['scenario', 'Soirée scénario'], ['anal', 'Rapport anal'], ['fell', 'Fellation'], ['scenario_anal', 'Soirée scénario avec anal']
];
const THRESHOLDS = [
  { max: 18, label: 'Aucune douleur', c: '#bbf7d0' },
  { max: 31, label: 'Douleurs', c: '#facc15' },
  { max: 43, label: 'Douleurs +', c: '#fb923c' },
  { max: 78, label: 'Douleurs ++', c: '#f87171' }
];
let sb, authMode='login', session=null, profile=null, couple=null, anchors=[], events=[], historyLimit=200, realtimeChannel=null;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const clamp=n=>Math.max(0,Math.min(78,n));
const status=n=>THRESHOLDS.find(x=>n<=x.max)||THRESHOLDS.at(-1);
const fmt=n=>(Math.round(Number(n)*10)/10).toLocaleString('fr-FR',{maximumFractionDigits:1});
const fmtHours=(n)=>{
  const value=Number(n);if(!Number.isFinite(value))return '—';
  const sign=value<0?'−':'';
  const totalMinutes=Math.round(Math.abs(value)*60);
  if(totalMinutes===0)return '0h';
  const hours=Math.floor(totalMinutes/60),minutes=totalMinutes%60;
  if(!hours)return `${sign}${minutes}min`;
  if(!minutes)return `${sign}${hours}h`;
  return `${sign}${hours}h${String(minutes).padStart(2,'0')}`;
};
const fmtHoursSigned=(n)=>{
  const value=Number(n);if(!Number.isFinite(value))return '—';
  if(Math.abs(value)<1/120)return '0h';
  return `${value>0?'+':''}${fmtHours(value)}`;
};
const localDay=(d=new Date())=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const typeInfo=k=>TYPES.find(x=>x[0]===k);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const isJwtFutureError=error=>/jwt issued at future/i.test(String(error?.message||error||''));
async function withJwtSkewRetry(operation){
  const waits=[0,5000,15000,30000];
  let lastResult;
  for(let i=0;i<waits.length;i++){
    if(waits[i])await sleep(waits[i]);
    lastResult=await operation();
    if(!isJwtFutureError(lastResult?.error))return lastResult;
  }
  return lastResult;
}
function toast(message){const t=$('#toast');t.textContent=message;t.classList.remove('hidden');setTimeout(()=>t.classList.add('hidden'),3200)}
function show(id){
  const active=document.activeElement;
  if(id!=='#authView'&&$('#authView').contains(active))active.blur();
  ['#startupView','#authView','#pairView','#appView'].forEach(x=>{
    const view=$(x);
    const hidden=x!==id;
    view.classList.toggle('hidden',hidden);
    view.hidden=hidden;
  });
}
function sessionViewReady(){return !$('#appView').classList.contains('hidden')||!$('#pairView').classList.contains('hidden')}
function anchorFor(at=new Date()){const ts=new Date(at).getTime();let found=null;for(const a of anchors){if(new Date(a.anchor_at).getTime()<=ts)found=a;else break}return found}
function rateAt(at=new Date()){
  const when=new Date(at),a=anchorFor(when);if(!a)return null;
  const aDate=new Date(a.anchor_at);let value=clamp(Number(a.score)),cursor=aDate;
  const relevant=events.filter(e=>{const d=new Date(e.occurred_at);return d>=aDate&&d<=when}).sort((x,y)=>new Date(x.occurred_at)-new Date(y.occurred_at));
  for(const e of relevant){
    const d=new Date(e.occurred_at);
    value=clamp(value+Math.max(0,Math.floor((d-cursor)/3600000)));
    value=clamp(value-Number(e.impact));
    cursor=d;
  }
  value=clamp(value+Math.max(0,Math.floor((when-cursor)/3600000)));
  return value;
}
function currentRate(at=new Date()){
  const when=new Date(at),a=anchorFor(when);if(!a)return 0;
  const aDate=new Date(a.anchor_at);let value=clamp(Number(a.score)),cursor=aDate;
  const relevant=events.filter(e=>{const d=new Date(e.occurred_at);return d>=aDate&&d<=when}).sort((x,y)=>new Date(x.occurred_at)-new Date(y.occurred_at));
  for(const e of relevant){
    const d=new Date(e.occurred_at);
    value=clamp(value+Math.max(0,Math.floor((d-cursor)/3600000)));
    value=clamp(value-Number(e.impact));
    cursor=d;
  }
  value=clamp(value+Math.max(0,Math.floor((when-cursor)/60000))/60);
  return value;
}
function resultRateForEvent(target){return rateAt(new Date(target.occurred_at))??0}
async function fetchAll(table,coupleId,orderColumn){const pageSize=1000;let from=0,all=[];while(true){const{data,error}=await withJwtSkewRetry(()=>sb.from(table).select('*').eq('couple_id',coupleId).order(orderColumn,{ascending:true}).range(from,from+pageSize-1));if(error)throw error;const rows=data||[];all=all.concat(rows);if(rows.length<pageSize)break;from+=pageSize}return all}
let reconnectTimer=null;
function showReconnectState(){
  $('#startupMessage').textContent='Reconnexion automatique…';
  show('#startupView');
}
function clearReconnectState(){
  if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}
  const card=$('#authView');
  if(card)card.classList.remove('reconnecting');
  const submit=$('#authSubmit');
  if(submit){submit.disabled=false;submit.textContent=authMode==='login'?'Se connecter':'Créer le compte';}
}
function scheduleSessionReconnect(){
  if(reconnectTimer)return;
  showReconnectState();
  reconnectTimer=setTimeout(async()=>{
    reconnectTimer=null;
    try{
      const ok=await restorePersistentSession();
      if(!ok){clearReconnectState();show('#authView');return;}
      if(sessionViewReady()){clearReconnectState();return;}
    }catch(_){}
    scheduleSessionReconnect();
  },15000);
}
async function restorePersistentSession(){
  if(!sb)return false;
  const{data,error}=await sb.auth.getSession();
  if(error)throw error;
  if(!data?.session)return false;
  const changedUser=!session||session.user?.id!==data.session.user?.id;
  session=data.session;
  if(changedUser||!profile||!sessionViewReady())await enterSession();
  return true;
}
async function init(){
  if(!CONFIG.SUPABASE_URL||!CONFIG.SUPABASE_ANON_KEY){toast('Configuration Supabase manquante.');show('#authView');return}
  sb=window.supabase.createClient(CONFIG.SUPABASE_URL,CONFIG.SUPABASE_ANON_KEY,{auth:{storage:window.localStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  try{
    const restored=await restorePersistentSession();
    if(!restored){clearReconnectState();show('#authView');}
    else if(!sessionViewReady())scheduleSessionReconnect();
  }catch(error){
    toast(error?.message||'Connexion temporairement indisponible.');
    scheduleSessionReconnect();
  }
  sb.auth.onAuthStateChange(async(_event,nextSession)=>{session=nextSession;if(!nextSession){clearReconnectState();cleanupRealtime();profile=null;couple=null;anchors=[];events=[];show('#authView')}});
  window.addEventListener('pageshow',()=>restorePersistentSession().catch(()=>{}));
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')restorePersistentSession().catch(()=>{})});
  if('serviceWorker'in navigator){navigator.serviceWorker.register('./sw.js?v=9',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{})}
}
async function enterSession(){const{data:p,error}=await withJwtSkewRetry(()=>sb.from('profiles').select('*').eq('id',session.user.id).maybeSingle());if(error){if(isJwtFutureError(error)){toast('Synchronisation Supabase temporairement indisponible. Reconnexion automatique en cours.');scheduleSessionReconnect();return;}return toast(error.message)}profile=p;if(!profile?.couple_id){clearReconnectState();show('#pairView');return}try{await loadAll();clearReconnectState();show('#appView');subscribeRealtime();renderAll()}catch(e){if(isJwtFutureError(e)){toast('Synchronisation Supabase temporairement indisponible. Reconnexion automatique en cours.');scheduleSessionReconnect();return;}toast(e.message||'Erreur de synchronisation')}}
async function loadAll(){ $('#syncBadge').textContent='Synchronisation…';const{data:c,error:coupleError}=await withJwtSkewRetry(()=>sb.from('couples').select('*').eq('id',profile.couple_id).single());if(coupleError)throw coupleError;const[allAnchors,allEvents]=await Promise.all([fetchAll('anchors',profile.couple_id,'anchor_at'),fetchAll('events',profile.couple_id,'occurred_at')]);couple=c;anchors=allAnchors;events=allEvents;$('#syncBadge').textContent='Synchronisé'}
function applyRealtimePayload(table,payload){if(table==='events'){if(payload.eventType==='INSERT'){if(!events.some(e=>e.id===payload.new.id))events.push(payload.new)}else if(payload.eventType==='UPDATE')events=events.map(e=>e.id===payload.new.id?payload.new:e);else if(payload.eventType==='DELETE')events=events.filter(e=>e.id!==payload.old.id);events.sort((a,b)=>new Date(a.occurred_at)-new Date(b.occurred_at))}if(table==='anchors'&&payload.eventType==='INSERT'){if(!anchors.some(a=>a.id===payload.new.id))anchors.push(payload.new);anchors.sort((a,b)=>new Date(a.anchor_at)-new Date(b.anchor_at))}renderAll()}
function subscribeRealtime(){cleanupRealtime();realtimeChannel=sb.channel(`couple-live-${profile.couple_id}`).on('postgres_changes',{event:'*',schema:'public',table:'events',filter:`couple_id=eq.${profile.couple_id}`},p=>applyRealtimePayload('events',p)).on('postgres_changes',{event:'*',schema:'public',table:'anchors',filter:`couple_id=eq.${profile.couple_id}`},p=>applyRealtimePayload('anchors',p)).subscribe(v=>{if(v==='SUBSCRIBED')$('#syncBadge').textContent='Synchronisé'})}
function cleanupRealtime(){if(realtimeChannel&&sb)sb.removeChannel(realtimeChannel);realtimeChannel=null}
async function createCouple(){const{data,error}=await sb.rpc('create_couple');if(error)return toast(error.message);$('#createdCode').textContent=data;$('#createdCode').classList.remove('hidden');toast('Couple créé. Partagez ce code uniquement avec votre partenaire.');await reloadProfile();await enterSession()}
async function joinCouple(){const code=$('#joinCode').value.trim().toUpperCase();if(!code)return;const{error}=await sb.rpc('join_couple',{p_code:code});if(error)return toast(error.message);toast('Compte rattaché au couple.');await reloadProfile();await enterSession()}
async function reloadProfile(){const{data,error}=await sb.from('profiles').select('*').eq('id',session.user.id).single();if(error)throw error;profile=data}
