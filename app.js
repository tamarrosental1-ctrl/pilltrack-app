const DB_KEY = "pilltrack-local-v1";
const $ = (id) => document.getElementById(id);
let state = loadState(), activeLogId = null, deferredInstall = null, reminderTimer = null;

function loadState(){
  try {
    const x = JSON.parse(localStorage.getItem(DB_KEY));
    if(x && Array.isArray(x.meds) && Array.isArray(x.logs)){
      x.deletedSlots=Array.isArray(x.deletedSlots)?x.deletedSlots:[];
      x.calendarMissed=x.calendarMissed&&typeof x.calendarMissed==="object"?x.calendarMissed:{};
      // Migrate older records that did not persist the selected schedule type.
      for(const m of x.meds){
        if(m.type!=="regular"||m.schedule) continue;
        const medLogs=x.logs.filter(l=>l.medId===m.id&&typeof l.slot==="string");
        const hasDoseSlots=medLogs.some(l=>/\|dose-\d+$/.test(l.slot));
        const hasClockSlots=medLogs.some(l=>/\|\d{2}:\d{2}$/.test(l.slot));
        m.schedule=hasClockSlots||Array.isArray(m.times)&&m.times.length?"fixed":hasDoseSlots?"interval":"interval";
      }
      return x;
    }
  } catch(e){}
  return {meds:[], logs:[], notified:[], deletedSlots:[], calendarMissed:{}};
}
function save(){ localStorage.setItem(DB_KEY, JSON.stringify(state)); render(); }
function saveCalendarState(){ localStorage.setItem(DB_KEY, JSON.stringify(state)); updateCalendarUi(); }
function uid(){ return crypto.randomUUID ? crypto.randomUUID() : String(Date.now())+Math.random().toString(16).slice(2); }
function dateKey(d){const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,"0")}-${String(x.getDate()).padStart(2,"0")}`;}
function localInputValue(d=new Date()){const x=new Date(d.getTime()-d.getTimezoneOffset()*60000);return x.toISOString().slice(0,16);}
function fmtDate(d){return new Intl.DateTimeFormat("he-IL",{weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date(d));}
function fmtTime(d){return new Intl.DateTimeFormat("he-IL",{hour:"2-digit",minute:"2-digit"}).format(new Date(d));}
function fmtStamp(d){return new Intl.DateTimeFormat("he-IL",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(d));}
function toast(s){const t=$("toast");t.textContent=s;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2600);}
function medById(id){return state.meds.find(m=>m.id===id);}
function tab(name){document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===name));document.querySelectorAll(".panel").forEach(p=>p.classList.toggle("active",p.id===name));}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>tab(b.dataset.tab)));

function render(){
  $("todayDate").textContent=fmtDate(new Date());
  const now=Date.now();
  const isActive=m=>!m.completedAt&&!(m.type==="regular"&&m.durationMode==="limited"&&m.createdAt+Number(m.durationDays||1)*86400000<=now);
  const active=state.meds.filter(isActive);
  const regular=active.filter(m=>m.type==="regular"), sos=active.filter(m=>m.type==="sos");
  $("regularList").innerHTML=regular.map(m=>medCard(m)).join("");
  $("sosList").innerHTML=sos.map(m=>medCard(m)).join("");
  $("emptyState").classList.toggle("hidden",active.length>0);
  $("manageList").innerHTML=state.meds.length?state.meds.map(m=>{
    const expired=m.type==="regular"&&m.durationMode==="limited"&&m.createdAt+Number(m.durationDays||1)*86400000<=now;
    const completed=!!m.completedAt;
    const duration=m.type==="regular"?(m.durationMode==="limited"?` · ${m.durationDays} ימים`:" · עד סימון סיום"):"";
    return `<div class="med-card"><div class="med-main"><div class="med-name">${esc(m.name)}</div><div class="med-sub">${m.type==="sos"?"SOS · ללא תזכורות":scheduleLabel(m)+duration}${completed?" · הושלמה":expired?" · הסתיימה התקופה":""}</div></div><div class="med-actions">${m.type==="regular"&&!completed&&!expired?`<button class="tiny-btn" data-complete="${m.id}">סיימתי</button>`:m.type==="regular"&&(completed||expired)?`<button class="tiny-btn" data-reactivate="${m.id}">הפעלה מחדש</button>`:""}<button class="tiny-btn" data-edit="${m.id}">עריכה</button><button class="tiny-btn" data-remove="${m.id}">הסרה</button></div></div>`;
  }).join(""):`<p class="muted">עדיין לא הוספת תרופות.</p>`;
  const sel=$("historyFilter"), old=sel.value;
  sel.innerHTML='<option value="all">כל התרופות</option>'+state.meds.map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join("");
  sel.value=state.meds.some(m=>m.id===old)?old:"all";
  renderHistory();
  updateCalendarUi();
  document.querySelectorAll("[data-take]").forEach(b=>b.addEventListener("click",()=>logNow(b.dataset.take,b.dataset.slot||"",b.dataset.dose||"")));
  document.querySelectorAll("[data-sos-toggle]").forEach(b=>b.addEventListener("click",()=>{const opts=document.getElementById(`sos-options-${b.dataset.sosToggle}`);if(opts)opts.classList.toggle("hidden");}));
  document.querySelectorAll("[data-sos-dose]").forEach(b=>b.addEventListener("click",()=>logNow(b.dataset.sosDose,"",b.dataset.dose||"")));
  document.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>openMed(b.dataset.edit)));
  document.querySelectorAll("[data-remove]").forEach(b=>b.addEventListener("click",()=>removeMed(b.dataset.remove)));
  document.querySelectorAll("[data-complete]").forEach(b=>b.addEventListener("click",()=>{const m=medById(b.dataset.complete);if(m){m.completedAt=Date.now();save();}}));
  document.querySelectorAll("[data-reactivate]").forEach(b=>b.addEventListener("click",()=>{const m=medById(b.dataset.reactivate);if(m){m.completedAt=null;m.createdAt=Date.now();save();}}));
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function scheduleLabel(m){return m.schedule==="interval"?`כל ${m.interval} שעות`:`שעות: ${(m.times||[]).join(", ")}`;}
function medCard(m){
  const palette=["#3157b7","#087e78","#8a4bb2","#b15b25","#3d718e","#8a5265"];
  const hue=palette[Math.abs([...m.id].reduce((a,c)=>a+c.charCodeAt(0),0))%palette.length];
  if(m.type==="sos"){
    if(m.multipleDoses && (m.doses||[]).length){
      const options=m.doses.map(d=>`<button class="sos-dose-option" data-sos-dose="${m.id}" data-dose="${esc(d)}">${esc(d)}</button>`).join("");
      return `<div class="med-tile"><button class="take-btn sos-take" style="--med-color:${hue}" data-sos-toggle="${m.id}">${esc(m.name)}</button><div class="sos-dose-options hidden" id="sos-options-${m.id}">${options}</div></div>`;
    }
    return `<div class="med-tile"><button class="take-btn sos-take" style="--med-color:${hue}" data-take="${m.id}" data-dose="${esc(m.singleDose||"")}"><span>${esc(m.name)}</span>${m.singleDose?`<small>${esc(m.singleDose)}</small>`:""}</button></div>`;
  }
  const today=new Date(); today.setHours(0,0,0,0);
  const slots=scheduledDoseStates(m,today,Date.now());
  return slots.map((s,index)=>{
    const doseCount=m.schedule==="fixed"?(m.times||[]).length:(Number(m.dosesPerDay)||1);
    const ordinal=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שביעי","שמיני"][s.index??index]||String((s.index??index)+1);
    const label=doseCount>1?`כדור ${ordinal}`:"";
    const prefix=label?`${label} · `:"";
    let status, cls="", disabled="";
    if(s.kind==="taken"){
      status=`${prefix}${fmtTime(s.log.at)}`; cls="taken"; disabled="disabled";
    }else if(s.kind==="late"){
      status=`${prefix}${fmtTime(s.log.at)}`; cls="late-dose"; disabled="disabled";
    }else if(s.kind==="missed"){
      status=`${prefix}${fmtTime(s.planned)}`; cls="missed-dose";
    }else{
      status=`${prefix}${fmtTime(s.planned)}`;
    }
    return `<div class="med-tile"><button class="take-btn dose-btn ${cls}" style="--med-color:${hue}" data-take="${m.id}" data-slot="${s.slotKey}" ${disabled}><span>${esc(m.name)}</span><small>${esc(status)}</small>${s.kind==="taken"?'<span class="take-check" aria-hidden="true">✓</span>':s.kind==="late"?'<span class="take-check" aria-hidden="true">!</span>':s.kind==="missed"?'<span class="missed-check" aria-hidden="true">×</span>':""}</button></div>`;
  }).join("");
}
function renderHistory(){
  renderTodayHistory();
  const filter=$("historyFilter").value;
  const view=localStorage.getItem("pilltrack-history-view")||"list";
  document.querySelectorAll(".view-btn").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
  $("historyPrev").classList.toggle("hidden",view==="list");$("historyNext").classList.toggle("hidden",view==="list");$("historyPeriod").classList.toggle("hidden",view==="list");
  if(view==="list"){
    const first=historyStartDate(filter),today=new Date();today.setHours(0,0,0,0);
    let html="";
    if(first>today){$("historyList").innerHTML='<div class="empty"><p>אין עדיין מועדי נטילה להצגה.</p></div>';return;}
    for(let d=new Date(today);d>=first;d.setDate(d.getDate()-1)){
      const entries=historyEntriesForDate(d,filter);
      if(!entries.length)continue;
      html+=`<div class="history-day">${fmtDate(d)}</div>${entries.map(x=>x.kind==="missed"?missedEntry(x):x.kind==="late"?lateEntry(x):historyEntry(x.log,medById(x.log.medId))).join("")}`;
    }
    $("historyList").innerHTML=html||'<div class="empty"><p>אין עדיין נטילות או מנות שהוחמצו.</p></div>';
  }else{
    let cursor=new Date(Number(localStorage.getItem("pilltrack-history-date"))||Date.now());
    let from,to,title;
    if(view==="month"){
      from=new Date(cursor.getFullYear(),cursor.getMonth(),1);to=new Date(cursor.getFullYear(),cursor.getMonth()+1,0);
      title=new Intl.DateTimeFormat("he-IL",{month:"long",year:"numeric"}).format(cursor);
    }else{
      from=new Date(cursor);from.setDate(from.getDate()-from.getDay());from.setHours(0,0,0,0);
      to=new Date(from);to.setDate(to.getDate()+6);
      title=`${from.getDate()}–${to.getDate()} ${new Intl.DateTimeFormat("he-IL",{month:"long",year:"numeric"}).format(to)}`;
    }
    $("historyPeriod").textContent=title;
    const days=["א׳","ב׳","ג׳","ד׳","ה׳","ו׳","ש׳"];
    let dates=[];
    if(view==="month"){
      const firstPad=from.getDay();const count=to.getDate();
      for(let i=0;i<firstPad;i++)dates.push(null);
      for(let d=1;d<=count;d++)dates.push(new Date(from.getFullYear(),from.getMonth(),d));
      while(dates.length%7)dates.push(null);
    }else{for(let i=0;i<7;i++){const d=new Date(from);d.setDate(from.getDate()+i);dates.push(d);}}
    let html=`<div class="calendar-grid ${view==="week"?"week-grid":""}">${days.map(d=>`<div class="calendar-weekday">${d}</div>`).join("")}`;
    for(const d of dates){
      if(!d){html+='<div class="calendar-day blank"></div>';continue;}
      const entries=historyEntriesForDate(d,filter);
      html+=`<div class="calendar-day"><div class="calendar-date">${d.getDate()}</div><div class="calendar-events">${entries.map(x=>x.kind==="missed"?missedEvent(x):x.kind==="late"?lateEvent(x):historyEvent(x.log)).join("")||'<span class="no-events">—</span>'}</div></div>`;
    }
    html+='</div>';$("historyList").innerHTML=html;
  }
}
function historyStartDate(filter){
  const meds=state.meds.filter(m=>m.type==="regular"&&(filter==="all"||m.id===filter));
  const starts=meds.map(m=>{
    const earliest=state.logs.filter(l=>l.medId===m.id).reduce((v,l)=>Math.min(v,l.at),Infinity);
    const t=m.createdAt|| (Number.isFinite(earliest)?earliest:Date.now());
    const d=new Date(t);d.setHours(0,0,0,0);return d;
  });
  const logs=state.logs.filter(l=>filter==="all"||l.medId===filter);
  if(logs.length){const e=Math.min(...logs.map(l=>l.at));const d=new Date(e);d.setHours(0,0,0,0);starts.push(d);}
  if(!starts.length){const d=new Date();d.setHours(0,0,0,0);return d;}
  return new Date(Math.min(...starts.map(d=>d.getTime())));
}
function scheduledDoseStates(m, day, now=Date.now()){
  const start=new Date(day); start.setHours(0,0,0,0);
  const end=new Date(start); end.setDate(end.getDate()+1);
  const medLogs=state.logs.filter(l=>l.medId===m.id&&l.at>=start.getTime()&&l.at<end.getTime()).sort((a,b)=>a.at-b.at);
  const allLogs=state.logs.filter(l=>l.medId===m.id).sort((a,b)=>a.at-b.at);
  const medStart=new Date(m.createdAt||allLogs[0]?.at||now); medStart.setHours(0,0,0,0);
  if(start<medStart) return [];
  const courseEnd=m.completedAt||((m.durationMode==="limited")?(m.createdAt+Number(m.durationDays||1)*86400000):Infinity);
  if(start.getTime()>=courseEnd) return [];
  const grace=3*3600000, used=new Set(), result=[];
  const addSlot=(planned,index,slotKey)=>{
    if(planned>=end || planned.getTime()>=courseEnd) return null;
    const explicit=medLogs.filter(l=>!used.has(l.id)&&typeof l.slot==="string"&&l.slot.endsWith(`|${slotKey}`));
    let match=explicit.sort((a,b)=>Math.abs(a.at-planned.getTime())-Math.abs(b.at-planned.getTime()))[0]||null;
    if(!match){
      const near=medLogs.filter(l=>!used.has(l.id)&&!(typeof l.slot==="string"&&/\|(dose-\d+|\d{2}:\d{2})$/.test(l.slot))&&Math.abs(l.at-planned.getTime())<=grace)
        .sort((a,b)=>Math.abs(a.at-planned.getTime())-Math.abs(b.at-planned.getTime()));
      match=near[0]||null;
    }
    let kind="pending";
    if(match){
      used.add(match.id);
      kind=Math.abs(match.at-planned.getTime())<=grace?"taken":"late";
    }else if(planned.getTime()+grace<=now){
      // Do not consume a later dose's log as a late record for this slot.
      // Interval schedules use explicit dose-N slot identifiers to preserve dose identity.
      kind="missed";
    }
    const slot={kind,log:match,planned:new Date(planned),slotKey,index};
    result.push(slot);
    return slot;
  };

  if(m.schedule==="fixed"){
    const fixedSlots=(m.times||[]).map((t,index)=>{
      const [h,min]=t.split(":").map(Number), planned=new Date(start);
      planned.setHours(h,min,0,0);
      return {t,index,planned,log:null,kind:"pending"};
    }).filter(x=>x.planned<end&&x.planned.getTime()<courseEnd);
    // Match all logs inside the grace window before assigning late logs.
    for(const slot of fixedSlots){
      const explicit=medLogs.filter(l=>!used.has(l.id)&&typeof l.slot==="string"&&l.slot.endsWith(`|${slot.t}`));
      const near=medLogs.filter(l=>!used.has(l.id)&&!(typeof l.slot==="string"&&/\|(dose-\d+|\d{2}:\d{2})$/.test(l.slot))&&Math.abs(l.at-slot.planned.getTime())<=grace);
      const match=(explicit.length?explicit:near).sort((a,b)=>Math.abs(a.at-slot.planned.getTime())-Math.abs(b.at-slot.planned.getTime()))[0];
      if(match){slot.log=match;slot.kind=Math.abs(match.at-slot.planned.getTime())<=grace?"taken":"late";used.add(match.id);}
    }
    // Assign remaining late logs to the nearest still-unfilled planned dose.
    for(const log of medLogs.filter(l=>!used.has(l.id))){
      const available=fixedSlots.filter(slot=>!slot.log&&log.at>slot.planned.getTime()+grace)
        .sort((a,b)=>Math.abs(a.planned.getTime()-log.at)-Math.abs(b.planned.getTime()-log.at));
      if(available.length){available[0].log=log;available[0].kind="late";used.add(log.id);}
    }
    for(const slot of fixedSlots){
      let kind=slot.kind;
      if(!slot.log&&slot.planned.getTime()+grace<=now)kind="missed";
      result.push({kind,log:slot.log,planned:slot.planned,slotKey:slot.t,index:slot.index});
    }
  }else{
    const count=Math.max(1,Number(m.dosesPerDay)||1);
    const [h,min]=(m.firstTime||"08:00").split(":").map(Number);
    const firstPlanned=new Date(start); firstPlanned.setHours(h,min,0,0);
    for(let index=0;index<count;index++){
      const planned=new Date(firstPlanned.getTime()+index*Number(m.interval||8)*3600000);
      if(planned>=end || planned.getTime()>=courseEnd) break;
      addSlot(planned,index,`dose-${index+1}`);
    }
  }
  return result;
}
function historyEntriesForDate(day,filter="all"){
  const start=new Date(day); start.setHours(0,0,0,0);
  const end=new Date(start); end.setDate(end.getDate()+1);
  const now=Date.now(), entries=[];
  const meds=state.meds.filter(m=>m.type==="regular"&&(filter==="all"||m.id===filter));
  for(const m of meds){
    for(const s of scheduledDoseStates(m,start,now)){
      if(s.kind==="taken") entries.push({kind:"taken",log:s.log,planned:s.planned,med:m});
      else if(s.kind==="late") entries.push({kind:"late",log:s.log,planned:s.planned,med:m});
      else if(s.kind==="missed") entries.push({kind:"missed",med:m,planned:s.planned});
    }
  }
  const used=new Set(entries.filter(x=>x.log).map(x=>x.log.id));
  const extra=state.logs.filter(l=>(filter==="all"||l.medId===filter)&&l.at>=start.getTime()&&l.at<end.getTime()&&!used.has(l.id));
  for(const log of extra) entries.push({kind:"taken",log,planned:new Date(log.at),med:medById(log.medId)});
  return entries.sort((a,b)=>(a.kind==="missed"?a.planned.getTime():a.log.at)-(b.kind==="missed"?b.planned.getTime():b.log.at));
}
window.PillTrackEntriesForLog=log=>historyEntriesForDate(new Date(log.at)).filter(x=>x.log?.id===log.id).map(x=>x.kind);
function recentMissedEntries(){
  const today=new Date();today.setHours(0,0,0,0);
  const yesterday=new Date(today);yesterday.setDate(yesterday.getDate()-1);
  return [...historyEntriesForDate(yesterday),...historyEntriesForDate(today)].filter(x=>x.kind==="missed");
}
function recentMissedWindow(){
  const start=new Date();start.setHours(0,0,0,0);start.setDate(start.getDate()-1);
  const end=new Date(start);end.setDate(end.getDate()+2);
  return {start:start.getTime(),end:end.getTime()};
}
function syncCalendarMissed(){
  if(!window.PillTrackCalendar?.isConnected())return;
  const windowRange=recentMissedWindow();
  void window.PillTrackCalendar.syncMissed(recentMissedEntries(),state.calendarMissed,windowRange.start,windowRange.end).then(saveCalendarState);
}
function nearestPlannedTime(log,slots){
  if(!slots.length)return new Date(log.at);
  return slots.reduce((best,s)=>Math.abs(s.planned-log.at)<Math.abs(best.planned-log.at)?s:best,slots[0]).planned;
}
function lateEntry(x){return `<div class="history-row late-row"><div class="late-mark" title="נלקחה באיחור">!</div><div class="history-name">${esc(x.med.name)}</div><div class="history-time">${fmtTime(x.log.at)}</div><button class="history-delete" title="מחיקת רישום" data-del-log="${x.log.id}">×</button></div>`;}
function lateEvent(x){const m=x.med;return `<div class="calendar-event late-event" title="${esc(m?.name||"תרופה")} · נלקחה באיחור"><span class="late-mark">!</span><span class="event-time">${fmtTime(x.log.at)}</span><span class="event-name">${esc(m?.name||"תרופה")}</span><button class="history-delete" title="מחיקת רישום" data-del-log="${x.log.id}">×</button></div>`;}
function missedEntry(x){return `<div class="history-row missed-row"><div class="missed-mark" title="לא נלקחה">×</div><div class="history-name">${esc(x.med.name)}</div><div class="history-time">${fmtTime(x.planned)}</div></div>`;}
function missedEvent(x){return `<div class="calendar-event missed-event" title="${esc(x.med.name)} · לא נלקחה"><span class="missed-mark">×</span><span class="event-time">${fmtTime(x.planned)}</span><span class="event-name">${esc(x.med.name)}</span></div>`;}
function historyEntry(l,m){return `<div class="history-row"><div class="history-name">${esc(m?.name||"תרופה שהוסרה")}${l.dose?`<span class="history-dose"> · ${esc(l.dose)}</span>`:""}</div><div class="history-time">${fmtTime(l.at)}</div><span class="history-state taken-state" title="נלקחה בזמן" aria-label="נלקחה בזמן">✓</span><button class="history-delete" title="מחיקת רישום" data-del-log="${l.id}">×</button></div>`;}
function historyEvent(l){const m=medById(l.medId);return `<div class="calendar-event" title="${esc(m?.name||"תרופה שהוסרה")}${l.dose?` · ${esc(l.dose)}`:""}"><span class="event-time">${fmtTime(l.at)}</span><span class="history-state taken-state" aria-hidden="true">✓</span><span class="event-name">${esc(m?.name||"תרופה שהוסרה")}${l.dose?` · ${esc(l.dose)}`:""}</span><button class="history-delete" title="מחיקת רישום" data-del-log="${l.id}">×</button></div>`;}
function renderTodayHistory(){
  const today=new Date();
  const entries=historyEntriesForDate(today,"all");
  $("todayHistory").innerHTML=entries.length?entries.map(x=>
    x.kind==="missed"?missedEntry(x):
    x.kind==="late"?lateEntry(x):
    historyEntry(x.log,medById(x.log.medId))
  ).join(""):'<div class="empty compact-empty"><p>עדיין לא הגיע מועד נטילה או שלא תועדו נטילות היום.</p></div>';
}
// מחיקה של רישום נטילה מטופלת במקום אחד בלבד. לאחר השמירה שני המסכים מתרעננים יחד.
document.addEventListener("click",e=>{
  const button=e.target.closest("[data-del-log]");
  if(!button)return;
  const logId=button.dataset.delLog;
  const log=state.logs.find(l=>String(l.id)===String(logId));
  if(!log)return;
  if(confirm("למחוק את רישום הנטילה הזה?")){
    void window.PillTrackCalendar?.removeLog(log);
    state.logs=state.logs.filter(l=>String(l.id)!==String(logId));
    state.notified=[];
    save();
    toast("הרישום נמחק");
  }
});
document.querySelectorAll(".view-btn").forEach(b=>b.addEventListener("click",()=>{localStorage.setItem("pilltrack-history-view",b.dataset.view);renderHistory();}));
$("historyFilter").addEventListener("change",()=>renderHistory());
$("historyPrev").addEventListener("click",()=>moveHistory(-1));
$("historyNext").addEventListener("click",()=>moveHistory(1));
function moveHistory(delta){const d=new Date(Number(localStorage.getItem("pilltrack-history-date"))||Date.now());const v=localStorage.getItem("pilltrack-history-view")||"list";if(v==="month"){d.setDate(1);d.setMonth(d.getMonth()+delta);}else d.setDate(d.getDate()+7*delta);localStorage.setItem("pilltrack-history-date",d.getTime());renderHistory();}
function openMed(id=null,forceType=null){
  const m=id?medById(id):null;
  $("medForm").reset();$("medId").value=m?.id||"";
  $("dialogTitle").textContent=m?"עריכת תרופה":"הוספת תרופה";
  $("medName").value=m?.name||"";
  $("medType").value=m?.type||forceType||"regular";
  $("sosMultiDose").value=m?.multipleDoses?"yes":"no";
  $("sosSingleDose").value=m?.singleDose||"";
  $("sosDosesList").innerHTML="";
  (m?.doses||[]).forEach(addSosDoseRow);
  $("durationMode").value=m?.durationMode||"ongoing";
  $("durationDays").value=m?.durationDays||7;
  $("durationDaysField").classList.toggle("hidden",$("durationMode").value!=="limited");
  $("scheduleType").value=m?.schedule||"fixed";
  $("frequencyType").value=(m?.schedule==="fixed"?(m?.times||[]).length:m?.dosesPerDay||1)>1?"multiple":"once";
  $("dosesPerDay").value=m?.schedule==="fixed"?(m?.times||[]).length:(m?.dosesPerDay||2);
  $("intervalHours").value=m?.interval||8;
  $("firstTime").value=m?.firstTime||"08:00";
  $("timesList").innerHTML="";
  (m?.times||["08:00"]).forEach(addTimeRow);
  updateMedFields();
  $("medDialog").showModal();
}
function addTimeRow(value="08:00"){
  const row=document.createElement("div");row.className="time-row";
  row.innerHTML=`<input type="time" value="${esc(value)}" required>`;
  $("timesList").append(row);
}
function syncTimeRows(){
  const count=$("frequencyType").value==="once"?1:Math.max(2,Math.min(8,Number($("dosesPerDay").value)||2));
  const values=[...$("timesList").querySelectorAll("input")].map(x=>x.value);
  $("timesList").innerHTML="";
  for(let i=0;i<count;i++)addTimeRow(values[i]||(["08:00","20:00","14:00","02:00"][i]||"08:00"));
}
function updateMedFields(){
  const isRegular=$("medType").value==="regular";
  $("scheduleFields").classList.toggle("hidden",!isRegular);
  $("sosDoseFields").classList.toggle("hidden",isRegular);
  updateSosDoseFields();
  $("doseCountField").classList.toggle("hidden",$("frequencyType").value!=="multiple");
  $("fixedFields").classList.toggle("hidden",$("scheduleType").value!=="fixed");
  $("intervalFields").classList.toggle("hidden",$("scheduleType").value!=="interval");
}
function addSosDoseRow(value=""){
  const row=document.createElement("div");row.className="time-row sos-dose-row";
  row.innerHTML=`<input type="text" maxlength="50" value="${esc(value)}" placeholder="למשל 0.5 מ״ג"><button type="button" aria-label="הסרת מינון">×</button>`;
  row.querySelector("button").addEventListener("click",()=>row.remove());$("sosDosesList").append(row);
}
function updateSosDoseFields(){
  const multi=$("sosMultiDose").value==="yes";
  $("sosSingleDoseField").classList.toggle("hidden",multi);
  $("sosMultipleDoseFields").classList.toggle("hidden",!multi);
}
$("sosMultiDose").addEventListener("change",updateSosDoseFields);
$("addSosDose").addEventListener("click",()=>addSosDoseRow());
$("medType").addEventListener("change",updateMedFields);$("scheduleType").addEventListener("change",updateMedFields);
$("frequencyType").addEventListener("change",()=>{updateMedFields();syncTimeRows();});
$("dosesPerDay").addEventListener("change",syncTimeRows);
$("addRegular").addEventListener("click",()=>openMed(null,"regular"));
$("addSos").addEventListener("click",()=>openMed(null,"sos"));
$("addAny").addEventListener("click",()=>openMed());
$("closeDialog").addEventListener("click",()=>$("medDialog").close());
$("cancelDialog").addEventListener("click",()=>$("medDialog").close());
$("medForm").addEventListener("submit",e=>{
  e.preventDefault();const id=$("medId").value;const type=$("medType").value;
  const existing=id?medById(id):null;
  const m={id:id||uid(),name:$("medName").value.trim(),type,createdAt:existing?.createdAt||Date.now()};
  if(type==="sos"){
    m.multipleDoses=$("sosMultiDose").value==="yes";
    if(m.multipleDoses){m.doses=[...$("sosDosesList").querySelectorAll("input")].map(x=>x.value.trim()).filter(Boolean);if(!m.doses.length){toast("יש להוסיף לפחות מינון אחד");return;}}
    else m.singleDose=$("sosSingleDose").value.trim();
  }
  if(type==="regular"){
    m.schedule=$("scheduleType").value;
    m.durationMode=$("durationMode").value;
    m.durationDays=m.durationMode==="limited"?Math.max(1,Math.min(3650,Number($("durationDays").value)||1)):null;
    m.completedAt=existing?.completedAt||null;
    m.dosesPerDay=$("frequencyType").value==="once"?1:Math.max(2,Math.min(8,Number($("dosesPerDay").value)||2));
    if(m.schedule==="fixed"){
      m.times=[...$("timesList").querySelectorAll("input")].map(x=>x.value).filter(Boolean).sort();
      if(m.times.length!==m.dosesPerDay){toast("יש להגדיר שעת נטילה לכל מנה");return;}
    }else{m.interval=Math.max(1,Math.min(48,Number($("intervalHours").value)||8));m.firstTime=$("firstTime").value||"08:00";}
  }
  if(!m.name){return;}
  if(id)state.meds=state.meds.map(x=>x.id===id?m:x);else state.meds.push(m);
  $("medDialog").close();save();toast(id?"התרופה עודכנה":"התרופה נוספה");
});
function removeMed(id){const m=medById(id);if(!m)return;if(confirm(`להסיר את ${m.name}? היסטוריית הנטילות תישמר.`)){state.meds=state.meds.filter(x=>x.id!==id);save();toast("התרופה הוסרה");}}

function logNow(id,slot="",dose=""){
  const m=medById(id);if(!m)return;
  const now=Date.now();
  const log={id:uid(),medId:id,at:now,slot:slot?`${dateKey(now)}|${slot}`:undefined,dose:dose||undefined};
  state.logs.push(log);
  state.notified=[];
  localStorage.setItem(DB_KEY,JSON.stringify(state));
  render();
  const kind=window.PillTrackEntriesForLog?.(log).includes("late")?"late":"taken";
  const windowRange=recentMissedWindow();
  void Promise.all([
    window.PillTrackCalendar?.syncLog(log,m,kind),
    window.PillTrackCalendar?.syncMissed(recentMissedEntries(),state.calendarMissed,windowRange.start,windowRange.end)
  ]).then(()=>save());
  const freshButton=[...document.querySelectorAll("[data-take]")].find(b=>b.dataset.take===id&&b.dataset.slot===slot);
  if(freshButton){freshButton.classList.remove("just-logged");void freshButton.offsetWidth;freshButton.classList.add("just-logged");setTimeout(()=>freshButton.classList.remove("just-logged"),850);}
  toast(`נרשמה נטילת ${m.name} · ${fmtTime(now)}`);
}

function updateCalendarUi(){
  const input=$("calendarClientId"),status=$("calendarStatus"),connect=$("calendarConnectBtn"),disconnect=$("calendarDisconnectBtn");
  if(!input||!status||!window.PillTrackCalendar)return;
  if(document.activeElement!==input)input.value=window.PillTrackCalendar.getClientId();
  const connected=window.PillTrackCalendar.isConnected();
  const pending=state.logs.filter(l=>l.calendarSyncStatus==="pending").length+Object.values(state.calendarMissed||{}).filter(x=>x?.status==="pending").length+window.PillTrackCalendar.pendingDeletes();
  connect.textContent=connected?"סנכרון עכשיו":"חיבור ל־Google Calendar";
  disconnect.classList.toggle("hidden",!connected);
  status.textContent=connected
    ? pending?`מחובר. ${pending} תיעודים ממתינים לסנכרון.`:"מחובר. תיעודים חדשים יתווספו ליומן PillTrack."
    : pending?`לא מחובר כרגע. ${pending} תיעודים יישארו במכשיר ויסתנכרנו אחרי התחברות מחדש.`
      :window.PillTrackCalendar.getClientId()?"לא מחובר כרגע. התחברי כדי להתחיל או להמשיך לסנכרן.":"החיבור עדיין לא הוגדר.";
}
$("calendarConnectBtn").addEventListener("click",async()=>{
  const button=$("calendarConnectBtn");button.disabled=true;
  try{
    await window.PillTrackCalendar.connect($("calendarClientId").value);
    const windowRange=recentMissedWindow();
    await window.PillTrackCalendar.syncAll(state.logs,medById,recentMissedEntries(),state.calendarMissed,windowRange.start,windowRange.end);
    save();toast("Google Calendar חובר והסנכרון הושלם");
  }catch(error){toast(error?.message||"לא הצלחתי להתחבר ל־Google Calendar");}
  finally{button.disabled=false;updateCalendarUi();}
});
$("calendarDisconnectBtn").addEventListener("click",()=>{
  window.PillTrackCalendar.disconnect();updateCalendarUi();toast("החיבור ל־Google Calendar נותק");
});

function getDueItems(now=new Date()){
  const due=[];
  for(const m of state.meds.filter(x=>x.type==="regular")){
    if(m.schedule==="fixed"){
      for(let offset=-1;offset<=0;offset++){
        const d=new Date(now);d.setDate(d.getDate()+offset);
        for(const t of (m.times||[])){
          const [h,min]=t.split(":").map(Number);d.setHours(h,min,0,0);
          if(d<=now && now-d<26*3600000){
            const key=`${m.id}|${dateKey(d)}|${t}`;
            const taken=state.logs.some(l=>l.medId===m.id&&Math.abs(l.at-d.getTime())<3*3600000);
            if(!taken)due.push({m,when:d,key});
          }
        }
      }
    } else {
      const count=Math.max(1,Number(m.dosesPerDay)||1);
      const [h,min]=(m.firstTime||"08:00").split(":").map(Number);
      for(let offset=-1;offset<=0;offset++){
        const day=new Date(now);day.setDate(day.getDate()+offset);day.setHours(0,0,0,0);
        for(let index=0;index<count;index++){
          const target=new Date(day);target.setHours(h,min,0,0);target.setTime(target.getTime()+index*Number(m.interval||8)*3600000);
          const key=`${m.id}|${dateKey(day)}|dose-${index+1}`;
          const logged=state.logs.some(l=>l.medId===m.id&&l.slot===key.slice(m.id.length+1));
          if(!logged&&target<=now&&now-target<26*3600000)due.push({m,when:target,key});
        }
      }
    }
  }
  return due.sort((a,b)=>a.when-b.when);
}
function checkReminders(){
  if(!("Notification" in window)||Notification.permission!=="granted")return;
  const now=new Date();
  for(const item of getDueItems(now)){
    if(now-item.when>24*3600000||state.notified.includes(item.key))continue;
    try{new Notification("PillTrack · תזכורת",{body:`הגיע מועד התרופה: ${item.m.name}`,icon:"icon-192.png",tag:item.key});state.notified.push(item.key);}
    catch(e){}
  }
  localStorage.setItem(DB_KEY,JSON.stringify(state));
}
$("notifyBtn").addEventListener("click",async()=>{
  if(!("Notification" in window)){toast("הדפדפן אינו תומך בהתראות");return;}
  const p=await Notification.requestPermission();$("notifyStatus").textContent=p==="granted"?"ההתראות אושרו. הן יופיעו כשהאפליקציה פעילה.": "לא ניתנה הרשאה להתראות.";
});
function updateNotifyStatus(){$("notifyStatus").textContent=!("Notification" in window)?"הדפדפן אינו תומך בהתראות":Notification.permission==="granted"?"ההתראות מאושרות בדפדפן.":"ההתראות עדיין לא אושרו.";}
$("exportBtn").addEventListener("click",()=>{
  const backup={...state,logs:state.logs.map(({calendarEventId,calendarSyncStatus,...log})=>log),exportedAt:new Date().toISOString()};
  delete backup.calendarMissed;
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`PillTrack-backup-${dateKey(new Date())}.json`;a.click();URL.revokeObjectURL(a.href);toast("קובץ הגיבוי נשמר");
});
$("importBtn").addEventListener("click",()=>$("importFile").click());
$("importFile").addEventListener("change",async e=>{
  const f=e.target.files[0];if(!f)return;
  try{const x=JSON.parse(await f.text());if(!Array.isArray(x.meds)||!Array.isArray(x.logs))throw Error();
    if(confirm("ייבוא הגיבוי יחליף את הנתונים הקיימים. להמשיך?")){state={meds:x.meds,logs:x.logs.map(({calendarEventId,calendarSyncStatus,...log})=>log),notified:[],deletedSlots:[],calendarMissed:{}};save();toast("הגיבוי שוחזר");}
  }catch(err){toast("קובץ הגיבוי אינו תקין");}e.target.value="";
});
$("clearBtn").addEventListener("click",()=>{if(confirm("למחוק את כל התרופות וההיסטוריה מהמכשיר? התיעודים שכבר נשלחו ליומן Google יישארו שם. לא ניתן לבטל את המחיקה מהמכשיר.")){state={meds:[],logs:[],notified:[],deletedSlots:[],calendarMissed:{}};save();toast("כל הנתונים נמחקו מהמכשיר");}});
window.addEventListener("focus",checkReminders);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkReminders();});
window.addEventListener("online",()=>{
  if(!window.PillTrackCalendar?.isConnected())return;
  const windowRange=recentMissedWindow();
  void window.PillTrackCalendar.syncAll(state.logs,medById,recentMissedEntries(),state.calendarMissed,windowRange.start,windowRange.end).then(()=>save());
});
if("serviceWorker" in navigator && location.protocol!=="file:"){navigator.serviceWorker.register("./sw.js").catch(()=>{});}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstall=e;$("installBtn").classList.remove("hidden");});
$("installBtn").addEventListener("click",async()=>{if(!deferredInstall)return;deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null;$("installBtn").classList.add("hidden");});
updateNotifyStatus();render();checkReminders();syncCalendarMissed();reminderTimer=setInterval(()=>{checkReminders();syncCalendarMissed();},60000);


