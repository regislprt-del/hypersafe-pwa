async function toggleSlot(kind, slot) {
  const day = localDay();
  const existing = events.find(e => e.event_day === day && e.kind === kind && e.slot_no === slot);
  if (existing) {
    const { error } = await sb.from('events').delete().eq('id', existing.id);
    if (error) return toast(error.message);
    events = events.filter(e => e.id !== existing.id);
    toast('Événement supprimé');
  } else {
    const occurredAt = new Date().toISOString();
    const { data, error } = await sb.from('events').insert({ couple_id: profile.couple_id, event_day: day, kind, slot_no: slot, occurred_at: occurredAt, created_by: session.user.id }).select().single();
    if (error) { if (error.code === '23505') { await loadAll(); renderAll(); return toast('Ce +1 vient déjà d’être validé sur l’autre appareil.'); } return toast(error.message); }
    if (data && !events.some(e => e.id === data.id)) { events.push(data); events.sort((a,b) => new Date(a.occurred_at) - new Date(b.occurred_at)); }
    if (data?.id && typeof window.notifyPartnerOfChange === 'function') window.notifyPartnerOfChange('events', data.id);
    toast('Événement enregistré');
  }
  renderAll();
}
async function setAnchor() { let value=Number($('#anchorValue').value); if(!Number.isFinite(value))return; value=clamp(value); const {data,error}=await sb.from('anchors').insert({couple_id:profile.couple_id,score:value,created_by:session.user.id}).select().single(); if(error)return toast(error.message); if(data&&!anchors.some(a=>a.id===data.id)){anchors.push(data);anchors.sort((a,b)=>new Date(a.anchor_at)-new Date(b.anchor_at));} if(data?.id&&typeof window.notifyPartnerOfChange==='function')window.notifyPartnerOfChange('anchors',data.id); renderAll();toast('Nouvelle référence enregistrée'); }
function rateTierNumber(rate){return Math.max(1,THRESHOLDS.findIndex(x=>rate<=x.max)+1)}
function timeUntilNextTier(now,rate,tier){
  if(!anchors.length||tier>=THRESHOLDS.length)return null;
  const anchor=anchorFor(now);
  if(!anchor)return null;
  const boundary=THRESHOLDS[tier-1]?.max;
  if(!Number.isFinite(boundary))return null;

  const anchorAt=new Date(anchor.anchor_at);
  let cursor=anchorAt;
  const relevant=events
    .filter(e=>{const d=new Date(e.occurred_at);return d>=anchorAt&&d<=now;})
    .sort((a,b)=>new Date(a.occurred_at)-new Date(b.occurred_at));
  if(relevant.length)cursor=new Date(relevant[relevant.length-1].occurred_at);

  const incrementsNeeded=Math.max(1,Math.floor((boundary-rate)*60+1e-9)+1);
  const elapsed=Math.max(0,now.getTime()-cursor.getTime());
  const completedMinutes=Math.floor(elapsed/60000);
  const nextIncrementAt=cursor.getTime()+(completedMinutes+1)*60000;
  const targetAt=nextIncrementAt+(incrementsNeeded-1)*60000;
  return Math.max(0,targetAt-now.getTime());
}
function fmtRemainingMs(ms){
  if(!Number.isFinite(ms))return '—';
  const totalMinutes=Math.max(0,Math.ceil(ms/60000));
  const hours=Math.floor(totalMinutes/60),minutes=totalMinutes%60;
  if(hours&&minutes)return `${hours}h${String(minutes).padStart(2,'0')}`;
  if(hours)return `${hours}h`;
  return `${minutes}min`;
}
function averageRateOverDays(days=2,now=new Date()){
  if(!anchors.length)return null;
  const earliest=new Date(anchors[0].anchor_at);
  const requested=new Date(now.getTime()-days*86400000);
  const start=requested<earliest?earliest:requested;
  if(start>=now)return currentRate(now);
  const values=[];
  for(let t=start.getTime();t<now.getTime();t+=3600000){const value=rateAt(new Date(t));if(value!==null)values.push(Number(value))}
  const current=currentRate(now);if(Number.isFinite(current))values.push(current);
  return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
}
function averageRateBetween(start,end){
  if(!anchors.length||!(start instanceof Date)||!(end instanceof Date)||start>=end)return null;
  const earliest=new Date(anchors[0].anchor_at);
  const actualStart=start<earliest?earliest:start;
  if(actualStart>=end)return null;
  const values=[];
  for(let t=actualStart.getTime();t<end.getTime();t+=3600000){
    const value=rateAt(new Date(t));
    if(value!==null)values.push(Number(value));
  }
  return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
}
function formatElapsedSince(date,now=new Date()){
  if(!(date instanceof Date)||Number.isNaN(date.getTime()))return '—';
  const minutes=Math.max(0,Math.floor((now-date)/60000));
  if(minutes<1)return "à l’instant";
  if(minutes<60)return `il y a ${minutes} min`;
  const hours=Math.floor(minutes/60);
  if(hours<24)return `il y a ${hours}h`;
  const days=Math.floor(hours/24);
  return `il y a ${days}j`;
}
function renderHomeMetrics(now=new Date(),rate=currentRate(now)){
  const average=averageRateOverDays(2,now);
  const averageEl=$('#homeAverage7'),deltaEl=$('#homeAverageDelta'),deltaCard=$('#homeDeltaCard');
  if(averageEl){
    averageEl.textContent=average===null?'—':fmtHours(average);
    const averageCard=averageEl.closest('.home-kpi');
    if(averageCard){
      const avgColor=average===null?'#ffffff':average<=18?'#bbf7d0':average<=31?'#facc15':average<=43?'#fb923c':'#f87171';
      const avgBorder=average===null?'#e2e8f0':average<=18?'#86efac':average<=31?'#eab308':average<=43?'#f97316':'#ef4444';
      averageCard.style.background=avgColor;
      averageCard.style.borderColor=avgBorder;
      averageCard.style.color='#0f172a';
      averageCard.querySelectorAll('span,strong,small').forEach(el=>el.style.color='#0f172a');
    }
  }
  if(deltaEl&&deltaCard){
    deltaCard.classList.remove('delta-up','delta-down','delta-stable');
    const dayStart=new Date(now);dayStart.setHours(0,0,0,0);
    const avgToday=averageRateBetween(dayStart,now);
    const avg48=averageRateBetween(new Date(now.getTime()-48*3600000),now);
    if(avgToday===null||avg48===null){
      deltaEl.textContent='—';
      deltaCard.style.background='#ffffff';
      deltaCard.style.borderColor='#e2e8f0';
    }else{
      const delta=Math.round((avgToday-avg48)*10)/10;
      deltaEl.textContent=fmtHoursSigned(delta);
      const deltaColor=delta>0.05?'#f87171':delta<-0.05?'#4ade80':'#ffffff';
      const deltaBorder=delta>0.05?'#ef4444':delta<-0.05?'#22c55e':'#e2e8f0';
      deltaCard.style.background=deltaColor;
      deltaCard.style.borderColor=deltaBorder;
    }
    deltaCard.style.color='#0f172a';
    deltaCard.querySelectorAll('span,strong,small').forEach(el=>el.style.color='#0f172a');
  }

}
function renderAll(){renderRate();renderSlots();renderRecent();renderHistory();renderChart();$('#coupleCode').textContent=couple?.join_code||'—';$('#anchorValue').value=Math.round(currentRate()*10)/10;$('#todayLabel').textContent=new Date().toLocaleDateString('fr-FR',{weekday:'short',day:'2-digit',month:'2-digit'});}
function renderRate(){
  const now=new Date(),r=currentRate(now),s=status(r),tier=rateTierNumber(r);
  $('#currentRate').textContent=fmtHours(r);
  const rateCard=$('#rateCard');
  const rateColor=r<=18?'#bbf7d0':r<=31?'#facc15':r<=43?'#fb923c':'#f87171';
  rateCard.style.background=rateColor;rateCard.style.borderColor=rateColor;rateCard.style.color='#0f172a';
  const tierText=$('#rateTierText'),nextText=$('#rateNextText');
  if(tierText)tierText.textContent=`Palier ${tier} • ${s.label}`;
  if(nextText){
    if(r>=78)nextText.textContent='Maximum de 78h atteint';
    else{
      const nextTier=Math.min(THRESHOLDS.length,tier+1);
      const boundary=THRESHOLDS[tier-1]?.max??78;
      if(tier>=THRESHOLDS.length){
        const remaining=Math.max(0,Math.round((78-r)*10)/10);
        nextText.textContent=`${fmtHours(remaining)} avant le maximum`;
      }else{
        const remainingMs=timeUntilNextTier(now,r,tier);
        nextText.textContent=`Palier ${nextTier} après ${boundary}h • ${fmtRemainingMs(remainingMs)} avant le palier`;
      }
    }
  }
  renderHomeMetrics(now,r);
  const current24Start=new Date(now.getTime()-24*3600000);
  const previous24Start=new Date(now.getTime()-48*3600000);
  const avgCurrent24=averageRateBetween(current24Start,now);
  const avgPrevious24=averageRateBetween(previous24Start,current24Start);
  const arrow=$('#trendArrow'),label=$('#trendLabel'),value=$('#trendValue');
  if(!arrow||!label||!value)return;
  if(avgCurrent24===null||avgPrevious24===null){arrow.textContent='→';label.textContent='Stable';value.textContent='';value.style.display='none';return;}
  value.style.display='';
  const delta=Math.round((avgCurrent24-avgPrevious24)*10)/10;
  if(delta>0.05){arrow.textContent='↗';label.textContent='Hausse';arrow.className='trend-up';label.className='trend-up';}
  else if(delta<-0.05){arrow.textContent='↘';label.textContent='Baisse';arrow.className='trend-down';label.className='trend-down';}
  else{arrow.textContent='→';label.textContent='Stable';arrow.className='trend-stable';label.className='trend-stable';}
  value.textContent=fmtHoursSigned(delta);
}
const EVENT_IMPACT_LABELS={
  rapid:'−7h',
  normal:'−10h30',
  normal_plus_plus:'−22h',
  fell_express:'−20h',
  scenario:'−22h',
  anal:'−22h30',
  fell:'−22h30',
  scenario_anal:'−25h'
};
function renderSlots(){const grid=$('#eventGrid');grid.innerHTML='';const day=localDay();for(const[kind,name]of TYPES){const row=document.createElement('div');row.className='event-row';const impactLabel=EVENT_IMPACT_LABELS[kind]||'';row.innerHTML=`<div class="event-name"><span class="event-label">${name}</span>${impactLabel?`<span class="event-impact">(${impactLabel})</span>`:''}</div>`;for(let i=1;i<=3;i++){const e=events.find(x=>x.event_day===day&&x.kind===kind&&x.slot_no===i);const b=document.createElement('button');b.className='slot'+(e?' active':'');b.innerHTML=e?`✓ +1<span class="slot-time">${new Date(e.occurred_at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</span>`:'+1';b.onclick=()=>toggleSlot(kind,i);row.appendChild(b);}grid.appendChild(row);}}
function renderRecent(){const arr=[...events].sort((a,b)=>new Date(b.occurred_at)-new Date(a.occurred_at)).slice(0,12);$('#recentBody').innerHTML=arr.map(e=>`<tr><td>${new Date(e.occurred_at).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</td><td>${typeInfo(e.kind)?.[1]||e.kind}</td><td>${fmtHours(resultRateForEvent(e))}</td></tr>`).join('')||'<tr><td colspan="3">Aucun événement</td></tr>';}
function renderHistory(){const q=$('#historySearch').value.trim().toLowerCase();let arr=[...events].sort((a,b)=>new Date(b.occurred_at)-new Date(a.occurred_at));if(q)arr=arr.filter(e=>(typeInfo(e.kind)?.[1]||'').toLowerCase().includes(q));arr=arr.slice(0,historyLimit);$('#fullHistory').innerHTML=arr.map(e=>`<div class="history-item"><span>${new Date(e.occurred_at).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'})}</span><strong>${typeInfo(e.kind)?.[1]||e.kind}</strong><span class="rate">${fmtHours(resultRateForEvent(e))}</span></div>`).join('')||'<p class="muted">Aucun résultat.</p>';}
function renderChart(){const canvas=$('#curveCanvas');const dpr=window.devicePixelRatio||1;const rect=canvas.getBoundingClientRect();canvas.width=Math.max(300,rect.width*dpr);canvas.height=Math.max(220,rect.height*dpr);const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);const W=rect.width,H=rect.height,p={l:42,r:16,t:18,b:30};const iw=W-p.l-p.r,ih=H-p.t-p.b;c.clearRect(0,0,W,H);const bands=[[0,18,'#bbf7d0','Aucune douleur'],[18,31,'#facc15','Douleurs'],[31,43,'#fb923c','Douleurs +'],[43,78,'#f87171','Douleurs ++']];const y=v=>p.t+ih-(clamp(v)/78)*ih;bands.forEach(([a,b,col,name])=>{c.fillStyle=col;c.fillRect(p.l,y(b),iw,y(a)-y(b));c.fillStyle='rgba(15,23,42,.72)';c.font='600 11px sans-serif';c.textAlign='right';c.textBaseline='middle';c.fillText(name,W-p.r-6,(y(a)+y(b))/2);});c.textAlign='start';c.textBaseline='alphabetic';c.strokeStyle='#cbd5e1';c.lineWidth=1;[0,18,31,43,78].forEach(v=>{c.beginPath();c.moveTo(p.l,y(v));c.lineTo(W-p.r,y(v));c.stroke();c.fillStyle='#64748b';c.font='11px sans-serif';c.fillText(`${v}h`,4,y(v)+4);});if(!anchors.length)return;const now=new Date(),earliest=new Date(anchors[0].anchor_at),rangeValue=$('#historyRange').value;const requestedStart=rangeValue==='all'?earliest:new Date(now.getTime()-Number(rangeValue||168)*3600000);const start=requestedStart<earliest?earliest:requestedStart;const end=new Date(now.getTime()+70*3600000),span=Math.max(1,end-start);const x=t=>p.l+((new Date(t)-start)/span)*iw;const historyHours=Math.max(1,(now-start)/3600000),step=Math.max(1,Math.ceil(historyHours/320)),pts=[];for(let h=0;h<=historyHours;h+=step){const t=new Date(start.getTime()+h*3600000),v=rateAt(t);if(v!==null)pts.push([t,v]);}pts.push([now,currentRate(now)]);c.strokeStyle='#000000';c.lineWidth=2.6;c.beginPath();pts.forEach(([t,v],i)=>{const X=x(t),Y=y(v);i?c.lineTo(X,Y):c.moveTo(X,Y);});c.stroke();c.setLineDash([6,5]);c.strokeStyle='#7c3aed';c.beginPath();for(let h=0;h<=70;h++){const t=new Date(now.getTime()+h*3600000),v=clamp(currentRate(now)+h);h?c.lineTo(x(t),y(v)):c.moveTo(x(t),y(v));}c.stroke();c.setLineDash([]);c.strokeStyle='#0f172a55';c.beginPath();c.moveTo(x(now),p.t);c.lineTo(x(now),H-p.b);c.stroke();c.fillStyle='#0f172a';c.font='11px sans-serif';c.fillText('maintenant',Math.min(W-72,x(now)+5),H-8);}
$$('[data-auth-tab]').forEach(b=>b.onclick=()=>{authMode=b.dataset.authTab;$$('[data-auth-tab]').forEach(x=>x.classList.toggle('active',x===b));$('#authSubmit').textContent=authMode==='login'?'Se connecter':'Créer le compte';$('#password').autocomplete=authMode==='login'?'current-password':'new-password';});
$('#authForm').onsubmit=async e=>{e.preventDefault();if(!sb)return toast('Configuration Supabase manquante.');const email=$('#email').value.trim(),password=$('#password').value;const res=authMode==='login'?await sb.auth.signInWithPassword({email,password}):await sb.auth.signUp({email,password});if(res.error)return toast(res.error.message);if(authMode==='signup'&&!res.data.session)return toast('Compte créé : confirmez l’e-mail reçu, puis connectez-vous.');session=res.data.session;await enterSession();};
$('#createCouple').onclick=createCouple;$('#joinCouple').onclick=joinCouple;$('#logoutPair').onclick=()=>sb.auth.signOut();$('#logoutBtn').onclick=()=>sb.auth.signOut();$('#refreshBtn').onclick=async()=>{try{await loadAll();renderAll();toast('Actualisé');}catch(e){toast(e.message||'Erreur d’actualisation');}};$('#setAnchor').onclick=setAnchor;$('#historySearch').oninput=renderHistory;$('#loadMore').onclick=()=>{historyLimit+=200;renderHistory();};$('#historyRange').onchange=renderChart;window.addEventListener('resize',()=>requestAnimationFrame(renderChart));setInterval(()=>{if(!$('#appView').classList.contains('hidden')){renderRate();renderChart();}},60000);init();
