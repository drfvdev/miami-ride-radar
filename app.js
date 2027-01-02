(() => {
"use strict";
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const TZ = "America/New_York";
const HOUR = 3600000;
const STALE_AFTER_HOURS = 48;
let events = [], updatedAt = "", currentView = "", range = "7", selectedDate, monthYear, monthIndex;
let searchTerm = "", area = "all", category = "all", highOnly = false, pendingEventId = "";
let now = Date.now();

// ---------- Miami dates and times ----------
const miamiDate = ms => {
  const parts = new Intl.DateTimeFormat("en-US",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(ms));
  const z = Object.fromEntries(parts.filter(x => x.type !== "literal").map(x => [x.type, x.value]));
  return z.year+"-"+z.month+"-"+z.day;
};
// Rideshare earnings days run until 4 AM, so the site's "today" does too:
// at 1 AM Sunday it still shows Saturday night's events.
const DAY_ROLLOVER_HOUR = 4;
const drivingDay = ms => miamiDate(ms - DAY_ROLLOVER_HOUR*HOUR);
let today = drivingDay(Date.now());
selectedDate = today;
monthYear = Number(today.slice(0,4));
monthIndex = Number(today.slice(5,7))-1;
const nextDate = (iso,days) => {const t = new Date(iso+"T12:00:00Z");t.setUTCDate(t.getUTCDate()+days);return t.toISOString().slice(0,10)};
const dayOfWeek = iso => new Date(iso+"T12:00:00Z").getUTCDay();
const dateFmt = (d,opt={}) => new Intl.DateTimeFormat("en-US",{timeZone:"UTC",...opt}).format(new Date(d+"T12:00:00Z"));
const fullDate = d => dateFmt(d,{weekday:"long",month:"long",day:"numeric"});
const mediumDate = d => dateFmt(d,{weekday:"short",month:"short",day:"numeric"});
const shortDate = d => dateFmt(d,{month:"short",day:"numeric"});
const weekday = d => dateFmt(d,{weekday:"short"});
const timeOf = ms => new Intl.DateTimeFormat("en-US",{timeZone:TZ,hour:"numeric",minute:"2-digit"}).format(new Date(ms));
const hourOf = ms => new Intl.DateTimeFormat("en-US",{timeZone:TZ,hour:"numeric"}).format(new Date(ms)).replace(" ","").toLowerCase();
const relativeDay = d => d===today ? "Today" : d===nextDate(today,1) ? "Tomorrow" : weekday(d);
// Miami's UTC offset (minutes) on a calendar day, so times stay right across daylight saving changes
const offsetCache = {};
const miamiOffset = iso => {
  if(iso in offsetCache) return offsetCache[iso];
  let offset = -300;
  try{
    const name = new Intl.DateTimeFormat("en-US",{timeZone:TZ,timeZoneName:"shortOffset"}).formatToParts(new Date(iso+"T16:00:00Z")).find(p=>p.type==="timeZoneName").value;
    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
    if(m) offset = (m[1]==="-"?-1:1)*(Number(m[2])*60+Number(m[3]||0));
  }catch{}
  return offsetCache[iso] = offset;
};
const miamiTime = (iso,minutes) => {const [y,mo,d] = iso.split("-").map(Number);return Date.UTC(y,mo-1,d,0,minutes) - miamiOffset(iso)*60000};
const hhmm = s => /^\d{2}:\d{2}$/.test(s||"") ? Number(s.slice(0,2))*60+Number(s.slice(3)) : null;
const duration = ms => {
  const mins = Math.max(1,Math.ceil(ms/60000));
  if(mins < 60) return mins+" min";
  const h = Math.floor(mins/60), m = mins%60;
  return h+"h"+(m?" "+m+"m":"");
};

// ---------- Pickup windows ----------
// Reads "10:15–11:45 PM" or "10:30 PM–12:15 AM" into timestamps. Optional window_start / window_end ("22:15") win if present.
const toMinutes = (h,m,ap) => (Number(h)%12 + (ap==="PM"?12:0))*60 + Number(m);
function parseWindow(e){
  let start, end;
  if(hhmm(e.window_start)!==null && hhmm(e.window_end)!==null){start = hhmm(e.window_start);end = hhmm(e.window_end)}
  else{
    const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?\s*[–—-]\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(e.window||"");
    if(!m) return null;
    const ap2 = m[6].toUpperCase(), ap1 = (m[3]||ap2).toUpperCase();
    start = toMinutes(m[1],m[2],ap1);end = toMinutes(m[4],m[5],ap2);
  }
  // An early-morning window for an evening event belongs to the following night
  const eventStart = hhmm(e.start);
  // (with no start time, a window before 5 AM is taken as after midnight)
  if(eventStart!==null ? start < eventStart-60 : start < 300){start += 1440;end += 1440}
  if(end <= start) end += 1440;
  return {start:miamiTime(e.date,start), end:miamiTime(e.date,end)};
}
// A club night or party with no confirmed end: no pickup hours to show
const noEnd = e => !e._win && /not confirmed/i.test(e.window||"");
function windowText(e){
  const w = e._win;
  if(!w) return {time:e.window||"Not available", day:"", text:true};
  const a = timeOf(w.start), b = timeOf(w.end);
  const time = a.slice(-2)===b.slice(-2) ? a.slice(0,-3)+"–"+b : a+"–"+b;
  const startDay = miamiDate(w.start);
  return {time, day:startDay!==e.date ? weekday(startDay) : "", text:false};
}
function status(e){
  const w = e._win, L = e._live;
  // Live score: a game still going is never "passed", however long it runs
  if(L && L.late) return {key:"open", label:"Game on · "+gameClock(e)+" · early leavers now, main wave at the final"};
  if(L && L.state==="in" && (!w || now >= w.start-45*60000)) return {key:"soon", label:"Game on · "+gameClock(e)+" · pickups at the final whistle"};
  if(L && L.finalAt && w && now >= w.start && now < w.end) return {key:"open", label:"Final · pickup window open · "+duration(w.end-now)+" left"};
  if(!w) return null;
  if(now >= w.end) return {key:"done", label:"Window passed · crowds may still be leaving"};
  if(now >= w.start) return {key:"open", label:"Pickup window open · "+duration(w.end-now)+" left"};
  if(w.start-now < 18*HOUR) return {key:"soon", label:"Pickups start in "+duration(w.start-now)};
  return null;
}
const windowLabel = e => noEnd(e) ? "Pickup hours unknown · check with the venue" : e._live?.finalAt ? "Pickup window · from the live final" : /rough/i.test(e.window_type||"") ? "Pickup window · rough estimate" : "Pickup window · estimate";
const statusLine = e => {const s = status(e);return s ? '<p class="status s-'+s.key+'">'+(s.key==="open"?'<i class="dot" aria-hidden="true"></i>':"")+'<span data-st="'+esc(e.id)+'">'+esc(s.label)+'</span></p>' : ""};

// ---------- Event helpers ----------
const esc = x => String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const clock = s => {const v = hhmm(s);if(v===null)return "";const h = Math.floor(v/60), m = v%60;return (h%12||12)+":"+String(m).padStart(2,"0")+" "+(h>=12?"PM":"AM")};
const active = (e,d) => e.date <= d && (e.date_end||e.date) >= d;
// Still relevant: on today's calendar or later, or last night's event whose pickup window hasn't closed
// An event stays listed through the whole earnings day (until 4 AM) in which its pickup window ends,
// crossed out once the window passes, so its address is always one tap away.
// (a club night with no confirmed end stays until noon the next day)
const lastDay = e => e._win ? drivingDay(e._win.end) : noEnd(e) && now < miamiTime(e.date,36*60) ? nextDate(e.date,1) : (e.date_end||e.date);
const current = e => (e.date_end||e.date) >= today || lastDay(e) >= today;
const onToday = e => active(e,today) || (e.date < today && lastDay(e) >= today);
const isHigh = e => e.priority === "High";
// An official end earlier than the start (a 5 AM club close) is the next morning
const endDay = e => e.end_date && e.end_date!==e.date ? e.end_date : (hhmm(e.end)!==null && hhmm(e.start)!==null && hhmm(e.end) < hhmm(e.start) ? nextDate(e.date,1) : "");
const endHTML = e => e._live?.state==="in" ? '<span data-clock="'+esc(e.id)+'">'+esc(gameClock(e))+'</span><span class="official">Live</span>'
  : e._live?.finalAt ? esc(timeOf(e._live.finalAt))+'<span class="official">Live final</span>'
  : e._live?.state==="post" && e._live.detail ? esc(e._live.detail)+'<span class="official">Live score</span>'
  : e.end_verified && clock(e.end)
  ? esc(clock(e.end))+(endDay(e) ? " "+esc(weekday(endDay(e))) : "")+'<span class="official">Official</span>'
  : '<span class="unpublished">Not published</span>';
const endPlain = e => e.end_verified && clock(e.end) ? clock(e.end)+(endDay(e) ? " "+weekday(endDay(e)) : "")+" (official)" : "Not published";
const place = e => e.address||e.venue||"Miami, FL";
const mapURL = e => "https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(place(e));
const wazeURL = e => "https://waze.com/ul?navigate=yes&q="+encodeURIComponent(place(e));
const officialURL = e => /^https:\/\//i.test(e.source||"") ? e.source : "https://www.google.com/search?q="+encodeURIComponent(e.title+" "+e.venue);
const sorted = arr => [...arr].sort((a,b)=>a.date.localeCompare(b.date)||(a.start||"99:99").localeCompare(b.start||"99:99")||Number(isHigh(b))-Number(isHigh(a)));
// Today: open windows first, then soonest, passed windows last
const byWindow = arr => [...arr].sort((a,b)=>{
  const da = status(a)?.key==="done", db = status(b)?.key==="done";
  if(da !== db) return da ? 1 : -1;
  return (a._win?.start ?? Infinity)-(b._win?.start ?? Infinity) || Number(isHigh(b))-Number(isHigh(a));
});
const filtered = arr => sorted(arr.filter(e => (area==="all"||e.area===area)&&(category==="all"||e.category===category)&&(!highOnly||isHigh(e))&&(!searchTerm||[e.title,e.venue,e.area,e.category,e.address].join(" ").toLowerCase().includes(searchTerm))));
const plural = (n,word) => n+" "+word+(n===1?"":"s");

// ---------- Building blocks ----------
// App icons drawn after the Waze and Google Maps logos so drivers recognize them at a glance
const WAZE_ICON = '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.2 3.6c-4.6 0-8 3.1-8 7.3 0 1.3.3 2.4.9 3.3-.5 1-1.4 1.7-2.5 2 .9.9 2.5 1.4 4 1.1 1.3.9 3 1.4 4.8 1.4h1.1c4.6-.2 7.6-3.3 7.6-7.5 0-4.4-3.4-7.6-7.9-7.6z" fill="#fff" stroke="#0b0b0b" stroke-width="1.5" stroke-linejoin="round"/><circle cx="10" cy="9.6" r="1.05" fill="#0b0b0b"/><circle cx="15" cy="9.6" r="1.05" fill="#0b0b0b"/><path d="M9.4 12.4c.8 1.2 1.9 1.8 3.1 1.8s2.3-.6 3.1-1.8" fill="none" stroke="#0b0b0b" stroke-width="1.4" stroke-linecap="round"/><circle cx="8.3" cy="19.4" r="2.1" fill="#0b0b0b"/><circle cx="16.3" cy="19.4" r="2.1" fill="#0b0b0b"/></svg>';
const GMAPS_ICON = '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><g clip-path="url(#gm-pin)"><rect x="0" y="0" width="12" height="9.1" fill="#ea4335"/><rect x="12" y="0" width="12" height="9.1" fill="#4285f4"/><rect x="0" y="9.1" width="12" height="15" fill="#fbbc04"/><rect x="12" y="9.1" width="12" height="15" fill="#34a853"/></g><circle cx="12" cy="9.1" r="3.2" fill="#fff"/></svg>';
const navButtons = e =>
  '<a class="btn btn-waze" href="'+esc(wazeURL(e))+'" target="_blank" rel="noopener noreferrer" aria-label="Navigate to '+esc(e.venue)+' with Waze">'+WAZE_ICON+'Waze</a>'
  +'<a class="btn btn-gmaps" href="'+esc(mapURL(e))+'" target="_blank" rel="noopener noreferrer" aria-label="Open '+esc(e.venue)+' in Google Maps">'+GMAPS_ICON+'Google Maps</a>';
function card(e){
 const s = status(e), w = windowText(e);
 const runs = e.date_end && e.date_end!==e.date ? '<div><dt>Runs</dt><dd>'+esc(shortDate(e.date))+' – '+esc(shortDate(e.date_end))+'</dd></div>' : "";
 return '<article class="opp'+(s?" is-"+s.key:"")+'">'
  +'<div class="opp-top"><div>'+statusLine(e)
  +'<p class="opp-window'+(w.text?" is-text":w.time.length>14?" is-long":"")+'">'+esc(w.time)+(w.day?'<span class="opp-day">'+esc(w.day)+'</span>':"")+'</p>'
  +'<p class="opp-sub">'+esc(windowLabel(e))+'</p></div>'
  +(isHigh(e)?'<span class="level level-high">High</span>':e.priority?'<span class="level">'+esc(e.priority)+'</span>':"")+'</div>'
  +'<h3><button type="button" class="title-link" data-event="'+esc(e.id)+'">'+esc(e.title)+'</button></h3>'
  +'<p class="opp-place">'+esc(e.venue)+' · '+esc(e.area||"Miami")+'</p>'
  +'<dl class="facts"><div><dt>Starts</dt><dd>'+(clock(e.start)?esc(clock(e.start)):'<span class="unpublished">Not published</span>')+'</dd></div><div><dt>'+(e._live?.state==="in"?"Game clock":"Ends")+'</dt><dd>'+endHTML(e)+'</dd></div>'+runs+'</dl>'
  +'<div class="actions">'+navButtons(e)
  +'<button type="button" class="btn btn-more" data-event="'+esc(e.id)+'" aria-label="Details for '+esc(e.title)+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></div></article>';
}
function row(e,showDate=true){
 const w = windowText(e);
 const d = e.date<today ? today : e.date;
 return '<button type="button" class="row'+(showDate?"":" no-date")+'" data-event="'+esc(e.id)+'">'
  +(showDate?'<span class="row-date"><b>'+esc(weekday(d))+'</b><span>'+Number(d.slice(8))+'</span></span>':"")
  +'<span><span class="row-title">'+esc(e.title)+'</span><span class="row-sub">'+(isHigh(e)?'<span class="hi">High</span> · ':"")+esc(e.venue)+'</span></span>'
  +'<span class="row-time">'+(noEnd(e)?'<small>End not confirmed</small>':w.text?'<small>Daytime</small>':'<b>'+esc(w.time)+'</b>'+(w.day?'<small>'+esc(w.day)+'</small>':""))+'</span></button>';
}
const list = (items,showDate=true) => '<div class="list">'+items.map(e=>row(e,showDate)).join("")+'</div>';
const groupHead = (title,meta="") => '<div class="group-h"><h2>'+esc(title)+'</h2><span>'+esc(meta)+'</span></div>';
const empty = (title,text,action="") => '<div class="empty"><h3>'+esc(title)+'</h3><p>'+esc(text)+'</p>'+action+'</div>';

// ---------- Today ----------
function renderToday(){
 const items = byWindow(events.filter(onToday));
 const ahead = items.filter(e=>status(e)?.key!=="done").length;
 $("#todayDate").textContent = fullDate(today)+(miamiDate(now)!==today?" · until 4 AM":"");
 $("#todayCount").textContent = !items.length ? "" : plural(items.length,"event")+(ahead===0?", windows passed":ahead<items.length?", "+ahead+" still ahead":"");
 const live = items.filter(e=>status(e)?.key!=="done"), passed = items.filter(e=>status(e)?.key==="done");
 if(items.length) $("#todayEvents").innerHTML = live.map(card).join("")
  +(passed.length?'<div class="group-h passed-h"><h2>Window passed</h2><span>Listed until 4 AM</span></div>'+passed.map(card).join(""):"");
 else{
  const next = sorted(events.filter(e=>e.date>today))[0];
  $("#todayEvents").innerHTML = empty("No major events tracked today","This feed lists large events only, so it isn't a complete city calendar."+(next?" The next one is below.":""))
   +(next?'<div style="margin-top:12px">'+list([next])+'</div>':"");
 }
 renderTimeline(items);
 renderAhead();
}
// Tomorrow, then this week / weekend buckets up to 7 days out, then the next few later events
function renderAhead(){
 const groups = [];
 const tomorrow = nextDate(today,1);
 const tItems = sorted(events.filter(e=>e.date===tomorrow));
 if(tItems.length) groups.push({title:"Tomorrow", meta:fullDate(tomorrow), items:tItems, showDate:false});
 const base = dayOfWeek(today)===0 ? tomorrow : today;  // on Sunday, "this week" means the week starting tomorrow
 const mondayOf = d => nextDate(d,-((dayOfWeek(d)+6)%7));
 const thisMonday = mondayOf(base);
 for(let i=2;i<=7;i++){
  const d = nextDate(today,i), dow = dayOfWeek(d), weekend = dow===0||dow===5||dow===6;
  const sameWeek = mondayOf(d)===thisMonday;
  const title = weekend ? (sameWeek?"This weekend":"Next weekend") : (sameWeek?"This week":"Next week");
  const dayItems = sorted(events.filter(e=>e.date===d));
  if(!dayItems.length) continue;
  let g = groups[groups.length-1];
  if(!g || g.title!==title){g = {title, items:[], showDate:true, from:d};groups.push(g)}
  g.items.push(...dayItems);g.to = d;
 }
 groups.forEach(g=>{if(g.from) g.meta = g.from===g.to ? mediumDate(g.from) : shortDate(g.from)+" – "+shortDate(g.to)});
 const later = sorted(events.filter(e=>e.date>nextDate(today,7))).slice(0,3);
 if(later.length) groups.push({title:"Later", meta:"Next "+plural(later.length,"event"), items:later, showDate:true});
 $("#ahead").innerHTML = groups.length
  ? groups.map(g=>groupHead(g.title,g.meta)+list(g.items,g.showDate)).join("")
  : groupHead("Coming up")+empty("Nothing else in the feed","Tap refresh later, or check the calendar.");
}
// One time axis for today's pickup windows, so overlapping or back-to-back pickups stand out
function renderTimeline(items){
 const box = $("#timeline");
 const withWin = items.filter(e=>e._win && e._win.end>now-2*HOUR && e._win.start<now+24*HOUR);
 if(withWin.length < 2){box.hidden = true;box.innerHTML = "";return}
 const earliest = Math.min(...withWin.map(e=>e._win.start));
 const from = Math.floor(Math.min(earliest-HOUR, now<earliest && earliest-now<3*HOUR ? now : Infinity)/HOUR)*HOUR;
 const to = Math.ceil(Math.max(...withWin.map(e=>e._win.end))/HOUR)*HOUR + HOUR;
 const span = to-from, pct = t => ((t-from)/span*100).toFixed(2)+"%";
 const step = Math.max(1,Math.ceil(span/HOUR/5));
 let ticks = "";
 for(let t=from+HOUR*step;t<to;t+=HOUR*step) ticks += '<span class="tick" style="left:'+pct(t)+'">'+esc(hourOf(t))+'</span>';
 const rows = byWindow(withWin).map(e=>{
  const s = status(e);
  return '<button type="button" class="tl-row" data-event="'+esc(e.id)+'"><span class="tl-name">'+esc(e.title)+'</span><span class="tl-track"><span class="tl-bar'+(isHigh(e)?" is-high":"")+(s?" is-"+s.key:"")+'" style="left:'+pct(e._win.start)+';width:'+pct(from+e._win.end-e._win.start)+'"><span class="sr-only">'+esc(windowText(e).time)+'</span></span></span></button>';
 }).join("");
 const nowLine = now>=from && now<=to ? '<span class="tl-now" style="left:'+pct(now)+'"><span>Now</span></span>' : "";
 box.innerHTML = groupHead("Pickup windows at a glance")
  +'<div class="tl"><div class="tl-axis"><span></span><span class="tl-track">'+ticks+'</span></div>'+rows
  +'<div class="tl-overlay"><span></span><span class="tl-track">'+nowLine+'</span></div></div>';
 box.hidden = false;
}

// ---------- Upcoming ----------
function buildFilters(){
 for(const [selector,key,allLabel] of [["#areaFilter","area","All areas"],["#categoryFilter","category","All types"]]){
  const sel = $(selector), prior = sel.value, values = [...new Set(events.map(e=>e[key]).filter(Boolean))].sort();
  sel.innerHTML = '<option value="all">'+allLabel+'</option>'+values.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("");
  sel.value = values.includes(prior)?prior:"all";
 }
 area = $("#areaFilter").value;category = $("#categoryFilter").value;
}
function renderUpcoming(){
 const max = range==="7"?nextDate(today,6):range==="30"?nextDate(today,29):"9999-12-31";
 const matching = filtered(events.filter(e=>e.date<=max));
 const filtersOn = searchTerm||area!=="all"||category!=="all"||highOnly;
 $("#resultsLabel").textContent = plural(matching.length,"event")+(range==="all"?"":" in the next "+range+" days");
 if(!matching.length){
  $("#upcomingEvents").innerHTML = empty("No matching events","Try a longer date range or a different area.",filtersOn?'<button type="button" class="btn" id="clearFilters">Clear filters</button>':"");
  return;
 }
 const group = new Map();
 matching.forEach(e=>{const key = e.date<today?today:e.date;if(!group.has(key))group.set(key,[]);group.get(key).push(e)});
 $("#upcomingEvents").innerHTML = [...group].map(([day,items])=>{
  const near = day===today||day===nextDate(today,1);
  return groupHead(near?relativeDay(day):weekday(day)+", "+shortDate(day),near?mediumDate(day):"")+list(items,false);
 }).join("");
}

// ---------- Calendar ----------
function monthMove(by){
 monthIndex += by;
 if(monthIndex<0){monthIndex = 11;monthYear--}
 if(monthIndex>11){monthIndex = 0;monthYear++}
 renderCalendar();
}
function renderCalendar(){
 $("#monthTitle").textContent = new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(Date.UTC(monthYear,monthIndex,1)));
 const startWeekday = new Date(Date.UTC(monthYear,monthIndex,1)).getUTCDay();
 const monthDays = new Date(Date.UTC(monthYear,monthIndex+1,0)).getUTCDate();
 const total = Math.ceil((startWeekday+monthDays)/7)*7;
 const monthKey = monthYear+"-"+String(monthIndex+1).padStart(2,"0");
 let buttons = "";
 for(let i=0;i<total;i++){
  const iso = new Date(Date.UTC(monthYear,monthIndex,i-startWeekday+1)).toISOString().slice(0,10);
  const dayEvents = events.filter(e=>active(e,iso));
  const count = dayEvents.length, high = dayEvents.filter(isHigh).length;
  const marks = Array.from({length:Math.min(count,3)},(_,k)=>'<i'+(k<high?' class="h"':"")+'></i>').join("");
  const cls = [iso.slice(0,7)!==monthKey&&"other", iso<today&&"past", count&&"has", iso===selectedDate&&"selected", iso===today&&"today"].filter(Boolean).join(" ");
  buttons += '<button type="button" class="'+cls+'" data-day="'+iso+'" aria-label="'+esc(fullDate(iso)+", "+plural(count,"event"))+'" aria-pressed="'+(iso===selectedDate)+'">'+Number(iso.slice(8))+'<span class="marks" aria-hidden="true">'+marks+'</span></button>';
 }
 $("#monthGrid").innerHTML = buttons;
 renderCalendarDay();
}
function renderCalendarDay(){
 const matching = sorted(events.filter(e=>active(e,selectedDate)));
 $("#selectedDayTitle").textContent = (selectedDate===today||selectedDate===nextDate(today,1)?relativeDay(selectedDate)+", ":"")+fullDate(selectedDate);
 $("#selectedDayCount").textContent = matching.length ? plural(matching.length,"event") : "";
 $("#selectedDayEvents").innerHTML = matching.length ? list(matching,false) : empty("No tracked events","Nothing in the feed for this date.");
}

// ---------- Freshness ----------
function renderFreshness(){
 const d = new Date(updatedAt);
 if(!updatedAt || Number.isNaN(d.getTime())){
  $("#footerUpdated").textContent = "Listing update time unknown.";
  showNotice("Listing update time unknown","Check official event pages before driving.");
  return;
 }
 const label = new Intl.DateTimeFormat("en-US",{timeZone:TZ,month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(d);
 $("#footerUpdated").textContent = "Listings last changed "+label+"."+(typeof checkLabel==="function" && checkLabel() ? " "+checkLabel()+"." : "");
 const hours = (now-d.getTime())/HOUR;
 if(hours > STALE_AFTER_HOURS) showNotice("Listings may be out of date","Last updated "+label+" ("+Math.floor(hours/24)+" days ago). Confirm times on the official event pages before driving.");
 else $("#feedNotice").hidden = true;
}
function showNotice(title,text){
 $("#feedNotice").innerHTML = '<strong>'+esc(title)+'</strong>'+esc(text);
 $("#feedNotice").hidden = false;
}

function render(){renderToday();renderUpcoming();renderCalendar();renderFreshness();renderRadar()}

// ---------- Navigation ----------
const VIEWS = ["today","upcoming","calendar","radar"];
function navigate(view,{push=true}={}){
 if(!VIEWS.includes(view)) view = "today";
 const changed = view!==currentView;
 currentView = view;
 $$(".view").forEach(v=>v.hidden = v.id!==view+"View");
 $$(".tabs [data-view], .tabbar [data-view]").forEach(b=>{const on = b.dataset.view===view;b.classList.toggle("active",on);if(on)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 if(push && location.hash.slice(1)!==view) history.pushState(null,"","#"+view);
 if(changed) window.scrollTo({top:0,behavior:"instant"});
 if(view==="radar"){if(changed)startRadar(true)}else stopRadar();
}
// #today, #upcoming, #calendar, or a shared link like #event=some-id
function route(){
 const hash = location.hash.slice(1);
 if(!hash.startsWith("event=")){navigate(hash||"today",{push:false});return}
 const id = decodeURIComponent(hash.slice(6));
 const view = currentView||"today";
 history.replaceState(null,"","#"+view);
 navigate(view,{push:false});
 if(events.length) showDetail(id); else pendingEventId = id;
}
window.addEventListener("popstate",route);

// ---------- Detail sheet ----------
let detailEvent = null;
function showDetail(id){
 const e = events.find(item=>item.id===id);if(!e)return;
 detailEvent = e;
 const w = windowText(e);
 $("#sheetKicker").textContent = (e.category||"Event")+" · "+(e.area||"Miami");
 $("#sheetTitle").textContent = e.title;
 $("#sheetDate").textContent = fullDate(e.date)+(e.date_end && e.date_end!==e.date?" – "+fullDate(e.date_end):"");
 $("#sheetStatus").innerHTML = statusLine(e);
 $("#sheetWindow").textContent = w.time+(w.day?" "+w.day:"");
 $("#sheetWindowNote").textContent = e.window_type ? e.window_type.charAt(0).toUpperCase()+e.window_type.slice(1) : "Planning estimate";
 $("#sheetStart").textContent = clock(e.start)||"Not published";
 $("#sheetEnd").innerHTML = endHTML(e);
 $("#sheetEnd").previousElementSibling.textContent = e._live?.state==="in" ? "Game clock" : "Official end";
 $("#sheetLevel").textContent = e.priority ? e.priority : "Not rated";
 $("#sheetAddress").textContent = e.venue+(e.address?", "+e.address:"");
 $("#sheetNotes").textContent = e.note||"Check the official event page for road closures and pickup areas before driving.";
 $("#sheetNav").innerHTML = navButtons(e);
 $("#sheetSource").href = officialURL(e);
 const sheet = $("#sheet");if(!sheet.open)sheet.showModal();
 sheet.scrollTop = 0;
}
const icsText = x => String(x||"").replace(/\\/g,"\\\\").replace(/[,;]/g,m=>"\\"+m).replace(/\r?\n/g,"\\n");
const icsStamp = ms => new Date(ms).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
function downloadCalendar(e){
 let when;
 if(e._win) when = "DTSTART:"+icsStamp(e._win.start-15*60000)+"\r\nDTEND:"+icsStamp(e._win.end);
 else if(hhmm(e.start)!==null){const s = miamiTime(e.date,hhmm(e.start));when = "DTSTART:"+icsStamp(s)+"\r\nDTEND:"+icsStamp(s+3*HOUR)}
 else when = "DTSTART;VALUE=DATE:"+e.date.replace(/-/g,"")+"\r\nDTEND;VALUE=DATE:"+nextDate(e.date_end||e.date,1).replace(/-/g,"");
 const ics = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Miami Ride Radar//EN","BEGIN:VEVENT",
  "UID:"+e.id+"@miami-ride-radar","DTSTAMP:"+icsStamp(Date.now()),when,
  "SUMMARY:"+icsText((e._win?"Pickup: ":"")+e.title),"LOCATION:"+icsText(place(e)),
  "DESCRIPTION:"+icsText("Suggested pickup window: "+(e.window||"n/a")+" ("+(e.window_type||"planning estimate")+").\nOfficial end: "+endPlain(e)+"\n"+(e.note||"")+"\n"+officialURL(e)),
  "BEGIN:VALARM","TRIGGER:-PT30M","ACTION:DISPLAY","DESCRIPTION:"+icsText("Head toward "+e.venue),"END:VALARM",
  "END:VEVENT","END:VCALENDAR"].join("\r\n");
 const a = document.createElement("a");
 a.href = URL.createObjectURL(new Blob([ics],{type:"text/calendar"}));
 a.download = e.id+".ics";
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}
async function shareEvent(e){
 const url = location.href.split("#")[0]+"#event="+encodeURIComponent(e.id);
 const w = windowText(e);
 const text = e.title+", "+mediumDate(e.date)+" at "+e.venue+(noEnd(e)?". End time not confirmed.":". Pickup window: "+w.time+(w.day?" "+w.day:"")+".");
 try{
  if(navigator.share){await navigator.share({title:e.title,text,url});return}
  await navigator.clipboard.writeText(text+"\n"+url);
  toast("Link copied");
 }catch(err){if(err?.name!=="AbortError")toast("Couldn't share this event")}
}
let toastTimer;
function toast(message){
 let el = $("#toast");
 if(!el){el = document.createElement("div");el.id = "toast";el.className = "toast";el.setAttribute("role","status");document.body.appendChild(el)}
 el.textContent = message;el.classList.add("show");
 clearTimeout(toastTimer);toastTimer = setTimeout(()=>el.classList.remove("show"),2200);
}

// ---------- Theme ----------
// The site follows the device's light/dark setting, live. The theme button overrides it for this visit only,
// and the override is dropped as soon as the device switches theme.
const OVERRIDE_KEY = "ride-radar-theme-override";
const deviceTheme = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
const systemTheme = () => deviceTheme && deviceTheme.matches ? "dark" : "light";
function applyTheme(value){
 document.documentElement.dataset.theme = value;
 $("#themeToggle").setAttribute("aria-label",value==="dark"?"Switch to light mode":"Switch to dark mode");
 $("#themeToggle").title = value==="dark"?"Light mode":"Dark mode";
 $('meta[name="theme-color"]').content = value==="dark"?"#0d0e10":"#f3f2ee";
}
function readOverride(){try{const v = sessionStorage.getItem(OVERRIDE_KEY);return v==="light"||v==="dark"?v:null}catch{return null}}
function setOverride(value){try{if(value)sessionStorage.setItem(OVERRIDE_KEY,value);else sessionStorage.removeItem(OVERRIDE_KEY)}catch{}}
let lastSystem = systemTheme();
applyTheme(readOverride()||lastSystem);
const onDeviceThemeChange = () => {lastSystem = systemTheme();setOverride(null);applyTheme(lastSystem)};
if(deviceTheme){
 if(deviceTheme.addEventListener) deviceTheme.addEventListener("change",onDeviceThemeChange);
 else if(deviceTheme.addListener) deviceTheme.addListener(onDeviceThemeChange);  // older Safari
}
// Backup for browsers that miss the change event (e.g. a theme switch while the page was in the background):
// re-check on return to the page and every few seconds while it's open
function syncTheme(){
 const sys = systemTheme();
 if(sys!==lastSystem){lastSystem = sys;onDeviceThemeChange();return}
 if(!readOverride() && document.documentElement.dataset.theme!==sys) applyTheme(sys);
}
window.addEventListener("pageshow",syncTheme);
window.addEventListener("focus",syncTheme);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)syncTheme()});
setInterval(syncTheme,4000);

// ---------- Radar ----------
// A working radar: every blip is a real listing from events.json, placed at its venue.
const R_CENTER = {lat:25.90, lng:-80.235}, R_MILES = 25, SWEEP_MS = 4800, TRAIL = Math.PI/3;
const KM_LAT = 111.0, KM_LNG = 111.32*Math.cos(25.9*Math.PI/180), KM_MI = 1.609;
// [match text in venue/address, lat, lng, short label]
const VENUE_COORDS = [
 ["kaseya",25.7814,-80.1870,"Kaseya Center"],["hard rock stadium",25.9580,-80.2389,"Hard Rock Stadium"],
 ["amerant",26.1584,-80.3256,"Amerant Bank Arena"],["hard rock live",26.0517,-80.2110,"Hard Rock Live"],
 ["seminole hard rock",26.0517,-80.2110,"Hard Rock Live"],["guitar hotel",26.0517,-80.2110,"Hard Rock Hollywood"],
 ["bayfront",25.7753,-80.1860,"Bayfront Park"],["fpl solar",25.7753,-80.1860,"Bayfront Park"],
 ["chase stadium",26.1930,-80.1610,"Chase Stadium"],["loandepot",25.7781,-80.2196,"loanDepot park"],
 ["fiu stadium",25.7525,-80.3791,"FIU Stadium"],["pitbull stadium",25.7525,-80.3791,"Pitbull Stadium"],
 ["watsco",25.7136,-80.2790,"Watsco Center"],["fillmore",25.7915,-80.1325,"The Fillmore"],
 ["arsht",25.7880,-80.1896,"Arsht Center"],["knight center",25.7712,-80.1913,"Knight Center"],
 ["bandshell",25.8526,-80.1203,"MB Bandshell"],["mana wynwood",25.8017,-80.1990,"Mana Wynwood"],
 ["factory town",25.8170,-80.2590,"Factory Town"],["convention center",25.7952,-80.1335,"MB Convention Ctr"],
 ["fontainebleau",25.8180,-80.1225,"Fontainebleau"],["e11even",25.7849,-80.1932,"E11EVEN"],
 ["club space",25.7867,-80.1925,"Club Space"],["1235 washington",25.7835,-80.1327,"M2"],["4441 collins",25.8180,-80.1225,"LIV"],["clevelander",25.7801,-80.1307,"Clevelander"],
 ["hard rock cafe",25.7790,-80.1870,"Bayside"],["bayside",25.7785,-80.1867,"Bayside"],
 ["miami-dade county fair",25.7530,-80.3830,"Fair Expo Center"],["fair expo",25.7530,-80.3830,"Fair Expo Center"],
 ["homestead-miami speedway",25.4520,-80.4090,"Homestead Speedway"],["miami international autodrome",25.9581,-80.2389,"Autodrome"],
 ["marlins park",25.7781,-80.2196,"loanDepot park"],["frost science",25.7853,-80.1872,"Frost Science"],
 ["pérez art museum",25.7859,-80.1863,"PAMM"],["perez art museum",25.7859,-80.1863,"PAMM"],
 ["broward center",26.1194,-80.1490,"Broward Center"],["war memorial",26.1371,-80.1374,"War Memorial"],
 ["las olas",26.1190,-80.1370,"Las Olas"],["fort lauderdale beach",26.1220,-80.1040,"FTL Beach"]
];
const AREA_COORDS = {
 "downtown":[25.7750,-80.1920],"brickell":[25.7600,-80.1930],"miami beach":[25.7900,-80.1320],"south beach":[25.7800,-80.1310],
 "wynwood":[25.8010,-80.1990],"little havana":[25.7700,-80.2200],"coral gables":[25.7210,-80.2680],"coconut grove":[25.7290,-80.2410],
 "doral":[25.8190,-80.3550],"hialeah":[25.8570,-80.2780],"miami gardens":[25.9420,-80.2460],"north miami":[25.8900,-80.1870],
 "aventura":[25.9560,-80.1390],"sunny isles":[25.9500,-80.1220],"bal harbour":[25.8910,-80.1270],"hollywood":[26.0110,-80.1490],
 "hallandale":[25.9810,-80.1480],"fort lauderdale":[26.1220,-80.1430],"sunrise":[26.1570,-80.2860],"pembroke pines":[26.0080,-80.2960],
 "miramar":[25.9780,-80.2820],"davie":[26.0760,-80.2520],"pompano beach":[26.2380,-80.1250],"kendall":[25.6790,-80.3600],
 "homestead":[25.4680,-80.4770],"key biscayne":[25.6930,-80.1630],"miami":[25.7750,-80.1920]
};
// Simplified coastline: mainland plus Miami Beach as one shape, Biscayne Bay cut in, Key Biscayne separate.
const LAND = [[26.42,-80.70],[26.42,-80.066],[26.35,-80.070],[26.26,-80.079],[26.20,-80.094],[26.12,-80.104],[26.09,-80.108],[26.03,-80.114],[25.98,-80.118],[25.93,-80.120],[25.90,-80.122],[25.85,-80.119],[25.81,-80.122],[25.79,-80.127],[25.768,-80.131],[25.768,-80.141],[25.79,-80.146],[25.83,-80.141],[25.86,-80.137],[25.89,-80.133],[25.905,-80.138],[25.88,-80.160],[25.85,-80.175],[25.82,-80.183],[25.79,-80.186],[25.765,-80.189],[25.745,-80.205],[25.725,-80.235],[25.70,-80.255],[25.67,-80.276],[25.62,-80.305],[25.57,-80.325],[25.52,-80.335],[25.45,-80.338],[25.38,-80.36],[25.38,-80.70]];
const KEY_BISCAYNE = [[25.735,-80.165],[25.722,-80.152],[25.69,-80.153],[25.665,-80.157],[25.672,-80.171],[25.705,-80.168],[25.73,-80.173]];
const ROADS = [
 ["I-95",[[26.42,-80.098],[26.28,-80.118],[26.20,-80.150],[26.10,-80.160],[26.00,-80.170],[25.955,-80.200],[25.90,-80.207],[25.85,-80.207],[25.80,-80.205],[25.775,-80.201],[25.752,-80.208]]],
 ["TPK",[[26.42,-80.165],[26.27,-80.178],[26.15,-80.205],[26.03,-80.207],[25.96,-80.238],[25.90,-80.290],[25.80,-80.335],[25.70,-80.385],[25.60,-80.400],[25.47,-80.440]]],
 ["I-595",[[26.10,-80.380],[26.090,-80.250],[26.085,-80.160]]],
 ["I-75",[[26.15,-80.370],[26.10,-80.375],[26.00,-80.345],[25.93,-80.330],[25.875,-80.320]]],
 ["SR 836",[[25.79,-80.395],[25.785,-80.300],[25.780,-80.215],[25.785,-80.190]]]
];
const PLACES = [["Fort Lauderdale",26.135,-80.175],["Hollywood",26.011,-80.180],["Sunrise",26.172,-80.300],["Pembroke Pines",26.040,-80.400],["Miami Gardens",25.915,-80.300],["Hialeah",25.857,-80.290],["Doral",25.820,-80.360],["Downtown",25.760,-80.232],["Miami Beach",25.805,-80.108],["Coral Gables",25.715,-80.280],["Kendall",25.670,-80.360],["Aventura",25.975,-80.150]];

const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : {matches:false};
const C_ACC = "#f5b942", C_LIVE = "#4fd08a", C_YOU = "#7fd7ff", C_DIM = "#737a80";
const LOC_KEY = "ride-radar-locate";
let radarRange = "today", radarItems = [], blips = [], selectedKey = "", lockAt = 0;
const view = {lat:R_CENTER.lat, lng:R_CENTER.lng, mi:R_MILES};
let me = null, watchId = null;
let scanStart = 0, scanDone = false, rafId = 0, typeTimer = 0, radarFinal = "", lastFound = -1, lastClock = "", lastBrg = "";
let W = 0, CX = 0, RR = 0, BZ = 22, dpr = 1, baseLayer = null;
const canvas = $("#radarCanvas"), g2 = canvas.getContext("2d");
const MONO = () => getComputedStyle(document.documentElement).getPropertyValue("--mono").trim()||"monospace";

function coordsOf(e){
 if(typeof e.lat==="number" && typeof e.lng==="number") return {lat:e.lat,lng:e.lng,label:e.venue||""};
 const hay = ((e.venue||"")+" "+(e.address||"")+" "+(e.title||"")).toLowerCase();
 for(const [k,lat,lng,label] of VENUE_COORDS) if(hay.includes(k)) return {lat,lng,label};
 const a = AREA_COORDS[(e.area||"").toLowerCase()];
 return a ? {lat:a[0],lng:a[1],label:e.venue||e.area} : null;
}
const milesBetween = (a,b) => Math.hypot((a.lat-b.lat)*KM_LAT,(a.lng-b.lng)*KM_LNG)/KM_MI;
const bearingDeg = (from,to) => ((Math.atan2((to.lng-from.lng)*KM_LNG,(to.lat-from.lat)*KM_LAT)*180/Math.PI)+360)%360;
const compass = (from,to) => ["N","NE","E","SE","S","SW","W","NW"][Math.round(bearingDeg(from,to)/45)%8];
const fmtMi = d => (d<10 ? d.toFixed(1) : Math.round(d))+" mi";
const shortLabel = s => s.length>18 ? s.slice(0,17)+"…" : s;
function agoLabel(){
 const t = Date.parse(updatedAt);if(isNaN(t))return "";
 const m = Math.max(0,Math.round((Date.now()-t)/60000));
 return m<1 ? "just now" : m<60 ? m+" min ago" : m<1440 ? Math.floor(m/60)+"h "+(m%60?String(m%60).padStart(2,"0")+"m ":"")+"ago" : shortDate(miamiDate(t))+" "+timeOf(t);
}

function radarSets(){
 const tomorrow = nextDate(today,1), weekEnd = nextDate(today,6);
 return {
  today: byWindow(events.filter(onToday)),
  tomorrow: byWindow(events.filter(e=>active(e,tomorrow))),
  week: sorted(events.filter(e=>onToday(e) || (e.date<=weekEnd && (e.date_end||e.date)>=today)))
 };
}
function shortStatus(e){
 const s = status(e);
 if(e._live?.state==="in" && s && s.key!=="done") return [s.key,"Live · "+gameClock(e)];
 if(s?.key==="open") return ["open","Open · "+duration(e._win.end-now)+" left"];
 if(s?.key==="soon") return ["soon","In "+duration(e._win.start-now)];
 if(s?.key==="done") return ["done","Passed"];
 return ["later",(e.date===today?"Today":weekday(e.date))+(e._win?" "+timeOf(e._win.start):"")];
}
const RANK = {open:0,soon:1,later:2,done:3};
const leadOf = items => [...items].sort((a,b)=>RANK[shortStatus(a)[0]]-RANK[shortStatus(b)[0]])[0];
const origin = () => me && milesBetween(me,R_CENTER)<=60 ? me : null;

function computeRadar(){
 if(!events.length) return;
 const sets = radarSets();
 $("#rCountToday").textContent = sets.today.length;
 $("#rCountTomorrow").textContent = sets.tomorrow.length;
 $("#rCountWeek").textContent = sets.week.length;
 const openNow = sets.today.filter(e=>status(e)?.key==="open").length;
 $("#teaserText").textContent = (openNow ? openNow+" open now · " : "")+sets.today.length+" today · "+sets.week.length+" this week";
 $$("[data-radar-range]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.radarRange===radarRange));
 radarItems = sets[radarRange];
 const groups = new Map();
 radarItems.forEach((e,i)=>{
  e._n = i+1;
  const c = coordsOf(e);if(!c)return;
  const key = c.lat.toFixed(3)+","+c.lng.toFixed(3);
  if(!groups.has(key)) groups.set(key,{key,lat:c.lat,lng:c.lng,label:c.label,items:[]});
  groups.get(key).items.push(e);
 });
 blips = [...groups.values()];
 blips.forEach(b=>{b.lead = leadOf(b.items);b.n = Math.min(...b.items.map(e=>e._n))});
 if(selectedKey && !blips.some(b=>b.key===selectedKey)) selectedKey = "";
 const o = origin();
 $("#contactsCount").textContent = plural(radarItems.length,"target");
 $("#radarContacts").innerHTML = radarItems.length ? radarItems.map(e=>{
  const [cls,label] = shortStatus(e), w = windowText(e), c = coordsOf(e);
  const key = c ? c.lat.toFixed(3)+","+c.lng.toFixed(3) : "";
  const dist = o && c ? fmtMi(milesBetween(o,c))+" "+compass(o,c) : (e.area||"");
  const meta = [radarRange==="today"?"":relativeDay(e.date), e.venue, w.time+(w.day?" "+w.day:""), dist].filter(Boolean).join(" · ");
  return '<li><button type="button" class="tgt'+(cls==="done"?" is-done":"")+(key&&key===selectedKey?" is-sel":"")+'" '+(key?'data-target="'+esc(key)+'"':'data-event="'+esc(e.id)+'"')+'>'
   +'<span class="t-id">'+String(e._n).padStart(2,"0")+'</span>'
   +'<span class="t-main"><span class="t-title">'+esc(e.title)+'</span><span class="t-meta">'+esc(meta)+'</span></span>'
   +'<span class="t-st st-'+cls+'"><i></i><span data-short="'+esc(e.id)+'">'+esc(label)+'</span></span></button></li>';
 }).join("") : '<li class="t-empty">No targets in this range. Try Next 7 days.</li>';
 radarFinal = radarMessage(sets);
 $("#rdrSys").textContent = liveGames ? plural(liveGames,"game")+" live" : checkLabel() || "Researched "+(agoLabel()||"…");
 $("#radarSub").textContent = [checkLabel(), updatedAt ? "Last change "+agoLabel() : "", "Countdowns and game scores live"].filter(Boolean).join(" · ");
 if(scanDone) setReadout(radarFinal,false);
 renderLock();
 if(reduceMotion.matches) drawFrame(performance.now());
}
function radarMessage(sets){
 const list = radarItems, highs = list.filter(isHigh).length;
 if(radarRange==="today"){
  if(!list.length){
   const next = sorted(events.filter(e=>e.date>today))[0];
   return "Quiet tonight. No major events on the radar."+(next?" Next target: "+next.title+", "+(next.date===nextDate(today,1)?"tomorrow":fullDate(next.date).split(",")[0])+" at "+next.venue+".":"");
  }
  const open = list.filter(e=>status(e)?.key==="open"), soon = list.filter(e=>status(e)?.key==="soon"), live = list.filter(e=>status(e)?.key!=="done");
  let msg = plural(list.length,"event")+" on the radar today"+(highs?", "+highs+" high-opportunity":"")+". ";
  if(open.length) msg += "Pickups open now: "+open.map(e=>e.venue+" ("+duration(e._win.end-now)+" left)").join(", ")+".";
  else if(soon.length) msg += "First pickups at "+timeOf(soon[0]._win.start)+", "+soon[0].venue+".";
  else if(!live.length) msg += "All of tonight's windows have passed. Crowds may still be leaving.";
  return msg;
 }
 if(radarRange==="tomorrow"){
  if(!list.length) return "Nothing major tomorrow. "+sets.week.length+" events in the next 7 days.";
  const top = list.find(isHigh)||list[0], w = windowText(top);
  return plural(list.length,"event")+" tomorrow"+(highs?", "+highs+" high-opportunity":"")+". Biggest: "+top.title+" at "+top.venue+(noEnd(top)?", end time not confirmed.":", pickups "+w.time+".");
 }
 if(!list.length) return "No major events in the next 7 days yet. The radar re-scans every morning.";
 const perDay = {};list.forEach(e=>{perDay[e.date]=(perDay[e.date]||0)+1});
 const [busy,count] = Object.entries(perDay).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0];
 return plural(list.length,"event")+" in the next 7 days, "+highs+" high-opportunity. Busiest: "+(busy===today?"tonight":fullDate(busy).split(",")[0])+" with "+count+".";
}
function setReadout(text,animate){
 clearInterval(typeTimer);
 $("#radarMsgSr").textContent = text;
 const el = $("#radarMsg");
 if(!animate || reduceMotion.matches){el.textContent = text;return}
 let i = 0;el.textContent = "";
 typeTimer = setInterval(()=>{i += 2;el.textContent = text.slice(0,i);if(i>=text.length)clearInterval(typeTimer)},20);
}

// ----- Target lock card -----
function renderLock(){
 const card = $("#lockCard"), b = blips.find(x=>x.key===selectedKey);
 $$("#radarContacts .tgt").forEach(r=>r.classList.toggle("is-sel",!!b && r.dataset.target===b.key));
 if(!b){card.hidden = true;card.innerHTML = "";return}
 const o = origin(), where = o ? fmtMi(milesBetween(o,b))+" "+compass(o,b)+" of you" : (b.lead.area||"");
 card.innerHTML = '<div class="lk-head"><span class="lk-tag">TGT '+String(b.n).padStart(2,"0")+'</span><span class="lk-where">'+esc(b.label)+(where?' · '+esc(where):'')+'</span>'
  +'<button type="button" class="lk-x" id="lockClose" aria-label="Clear target"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>'
  +b.items.map(e=>{const [cls,label] = shortStatus(e), w = windowText(e);
   return '<button type="button" class="lk-item" data-event="'+esc(e.id)+'"><span class="lk-title">'+esc(e.title)+'</span>'
    +'<span class="lk-row"><span class="lk-win">'+esc(w.time+(w.day?" "+w.day:""))+'</span><span class="t-st st-'+cls+'"><i></i><span data-short="'+esc(e.id)+'">'+esc(label)+'</span></span><span class="lk-more">Details</span></span></button>'}).join("")
  +'<div class="actions lk-nav">'+navButtons(b.lead)+'</div>';
 card.hidden = false;
}
function selectTarget(key,{scroll=false}={}){
 selectedKey = key;lockAt = performance.now();
 renderLock();
 if(scroll) $(".scope-wrap").scrollIntoView({behavior:reduceMotion.matches?"auto":"smooth",block:"center"});
 if(reduceMotion.matches) drawFrame(performance.now());
}

// ----- Projection: miles from the view centre, north up -----
const toXY = (lat,lng) => [CX+((lng-view.lng)*KM_LNG/KM_MI)/view.mi*RR, CX-((lat-view.lat)*KM_LAT/KM_MI)/view.mi*RR];
const toLL = (x,y) => [view.lat-((y-CX)/RR*view.mi)*KM_MI/KM_LAT, view.lng+((x-CX)/RR*view.mi)*KM_MI/KM_LNG];
function inPoly(lat,lng,poly){
 let inside = false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const [yi,xi] = poly[i], [yj,xj] = poly[j];
  if((yi>lat)!==(yj>lat) && lng < (xj-xi)*(lat-yi)/(yj-yi)+xi) inside = !inside;
 }
 return inside;
}
function sizeScope(){
 const w = Math.round($(".scope-wrap").clientWidth);
 if(!w) return false;
 const d = Math.min(2,window.devicePixelRatio||1);
 if(w===W && d===dpr && baseLayer) return true;
 W = w;dpr = d;BZ = W<380 ? 20 : 24;CX = W/2;RR = CX-BZ;
 canvas.width = W*dpr;canvas.height = W*dpr;
 drawBase();
 return true;
}
const ringSet = mi => mi<=10 ? [2,4,6,8] : mi<=25 ? [5,10,15,20] : [10,20,30];
function drawBase(){
 if(!W) return;
 baseLayer = document.createElement("canvas");
 baseLayer.width = W*dpr;baseLayer.height = W*dpr;
 const g = baseLayer.getContext("2d"), mono = MONO();
 g.scale(dpr,dpr);
 const path = pts => {g.beginPath();pts.forEach(([la,ln],i)=>{const [x,y] = toXY(la,ln);i?g.lineTo(x,y):g.moveTo(x,y)})};
 const bg = g.createRadialGradient(CX,CX,0,CX,CX,RR);
 bg.addColorStop(0,"#0c110f");bg.addColorStop(1,"#040605");
 g.beginPath();g.arc(CX,CX,RR,0,Math.PI*2);g.fillStyle = bg;g.fill();
 g.save();g.clip();
 // Land as a dot matrix, anchored to the map so it doesn't swim when the view moves
 const step = Math.max(4.4,W/88), dotMi = step/RR*view.mi;
 const latStep = dotMi*KM_MI/KM_LAT, lngStep = dotMi*KM_MI/KM_LNG;
 const [latTop,lngLeft] = toLL(CX-RR,CX-RR), [latBot,lngRight] = toLL(CX+RR,CX+RR);
 g.fillStyle = "rgba(245,185,66,.34)";
 for(let la=Math.ceil(latBot/latStep)*latStep; la<=latTop; la+=latStep){
  for(let ln=Math.ceil(lngLeft/lngStep)*lngStep; ln<=lngRight; ln+=lngStep){
   const [x,y] = toXY(la,ln);
   if((x-CX)**2+(y-CX)**2 > RR*RR) continue;
   if(inPoly(la,ln,LAND)||inPoly(la,ln,KEY_BISCAYNE)) g.fillRect(x-.65,y-.65,1.3,1.3);
  }
 }
 // coastline
 [LAND,KEY_BISCAYNE].forEach(p=>{path(p);g.closePath();g.strokeStyle = "rgba(245,185,66,.5)";g.lineWidth = 1;g.stroke()});
 // highways
 g.strokeStyle = "rgba(227,232,228,.14)";g.lineWidth = 1;
 ROADS.forEach(([,pts])=>{path(pts);g.stroke()});
 // county line
 g.setLineDash([3,5]);g.strokeStyle = "rgba(227,232,228,.28)";
 path([[25.957,-80.9],[25.957,-80.119]]);g.stroke();g.setLineDash([]);
 const fs = n => Math.max(8,Math.round(W/n));
 g.font = "700 "+fs(52)+"px "+mono;g.fillStyle = "rgba(227,232,228,.34)";g.textAlign = "left";
 const [cx0,cy0] = toXY(25.957,-80.56);
 g.fillText("BROWARD",cx0,cy0-6);g.fillText("MIAMI-DADE",cx0,cy0+fs(52)+5);
 g.font = "600 "+fs(60)+"px "+mono;g.fillStyle = "rgba(227,232,228,.36)";
 PLACES.forEach(([name,la,ln])=>{const [x,y] = toXY(la,ln);g.fillText(name.toUpperCase(),x,y)});
 const [ax,ay] = toXY(25.86,-80.02);g.fillStyle = "rgba(127,215,255,.30)";g.fillText("ATLANTIC",ax,ay);
 // range rings, spokes, crosshair
 g.strokeStyle = "rgba(245,185,66,.14)";
 ringSet(view.mi).forEach(m=>{g.beginPath();g.arc(CX,CX,RR*m/view.mi,0,Math.PI*2);g.stroke()});
 g.strokeStyle = "rgba(245,185,66,.07)";
 for(let d=0;d<180;d+=30){const a = d*Math.PI/180;g.beginPath();g.moveTo(CX-Math.sin(a)*RR,CX+Math.cos(a)*RR);g.lineTo(CX+Math.sin(a)*RR,CX-Math.cos(a)*RR);g.stroke()}
 g.fillStyle = "rgba(245,185,66,.7)";g.font = "600 "+fs(62)+"px "+mono;g.textAlign = "center";
 const ra = 232*Math.PI/180;
 ringSet(view.mi).forEach(m=>g.fillText(m+" MI",CX+Math.sin(ra)*RR*m/view.mi,CX-Math.cos(ra)*RR*m/view.mi));
 g.restore();
 // bezel
 g.beginPath();g.arc(CX,CX,RR,0,Math.PI*2);g.strokeStyle = "rgba(245,185,66,.6)";g.lineWidth = 1.2;g.stroke();
 g.beginPath();g.arc(CX,CX,CX-1.5,0,Math.PI*2);g.strokeStyle = "rgba(245,185,66,.16)";g.lineWidth = 1;g.stroke();
 for(let d=0;d<360;d+=2){
  const a = d*Math.PI/180, len = d%30===0 ? 7 : d%10===0 ? 4.5 : 2.2;
  g.beginPath();g.moveTo(CX+Math.sin(a)*RR,CX-Math.cos(a)*RR);g.lineTo(CX+Math.sin(a)*(RR+len),CX-Math.cos(a)*(RR+len));
  g.strokeStyle = d%30===0 ? "rgba(245,185,66,.8)" : "rgba(245,185,66,.38)";g.lineWidth = 1;g.stroke();
 }
 g.textBaseline = "middle";
 for(let d=0;d<360;d+=30){
  const a = d*Math.PI/180, card = {0:"N",90:"E",180:"S",270:"W"}[d];
  g.font = (card?"700 ":"600 ")+fs(card?44:58)+"px "+mono;
  g.fillStyle = card ? C_ACC : "rgba(245,185,66,.55)";
  g.fillText(card||String(d).padStart(3,"0"),CX+Math.sin(a)*(RR+BZ*.62),CX-Math.cos(a)*(RR+BZ*.62));
 }
}

const modA = a => ((a%(Math.PI*2))+Math.PI*2)%(Math.PI*2);
function blipColor(b){
 const k = shortStatus(b.lead)[0];
 return k==="open" ? C_LIVE : k==="done" ? C_DIM : C_ACC;
}
function brackets(g,x,y,s,len){
 [[-1,-1],[1,-1],[1,1],[-1,1]].forEach(([sx,sy])=>{
  g.beginPath();g.moveTo(x+sx*s,y+sy*(s-len));g.lineTo(x+sx*s,y+sy*s);g.lineTo(x+sx*(s-len),y+sy*s);g.stroke();
 });
}
function drawFrame(t){
 if(!W || !baseLayer) return;
 const g = g2, still = reduceMotion.matches, mono = MONO(), fs = n => Math.max(8.5,Math.round(W/n));
 g.setTransform(dpr,0,0,dpr,0,0);
 g.clearRect(0,0,W,W);
 g.drawImage(baseLayer,0,0,W,W);
 const elapsed = still ? Math.PI*2 : (t-scanStart)/SWEEP_MS*Math.PI*2;
 const a = -Math.PI/2 + (still ? Math.PI*.3 : elapsed);
 // sweep
 g.save();g.beginPath();g.arc(CX,CX,RR,0,Math.PI*2);g.clip();
 if(g.createConicGradient){
  const grad = g.createConicGradient(a-TRAIL,CX,CX), f = TRAIL/(Math.PI*2);
  grad.addColorStop(0,"rgba(245,185,66,0)");grad.addColorStop(f*.7,"rgba(245,185,66,.06)");grad.addColorStop(f,"rgba(245,185,66,.26)");grad.addColorStop(Math.min(1,f+.0005),"rgba(245,185,66,0)");grad.addColorStop(1,"rgba(245,185,66,0)");
  g.fillStyle = grad;g.beginPath();g.moveTo(CX,CX);g.arc(CX,CX,RR,a-TRAIL,a);g.closePath();g.fill();
 }else{
  for(let i=0;i<24;i++){g.beginPath();g.moveTo(CX,CX);g.arc(CX,CX,RR,a-TRAIL*(i+1)/24,a-TRAIL*i/24);g.closePath();g.fillStyle = "rgba(245,185,66,"+(.26*(1-i/24)).toFixed(3)+")";g.fill()}
 }
 const lg = g.createLinearGradient(CX,CX,CX+Math.cos(a)*RR,CX+Math.sin(a)*RR);
 lg.addColorStop(0,"rgba(255,221,150,.15)");lg.addColorStop(1,"rgba(255,221,150,1)");
 g.strokeStyle = lg;g.lineWidth = 1.5;g.shadowColor = C_ACC;g.shadowBlur = 8;
 g.beginPath();g.moveTo(CX,CX);g.lineTo(CX+Math.cos(a)*RR,CX+Math.sin(a)*RR);g.stroke();g.shadowBlur = 0;
 g.restore();
 // driver
 const o = origin();
 if(o){
  const [x,y] = toXY(o.lat,o.lng), accPx = me.acc ? me.acc/1609/view.mi*RR : 0;
  g.save();
  if(accPx>6 && accPx<RR*.5){g.beginPath();g.arc(x,y,accPx,0,Math.PI*2);g.fillStyle = "rgba(127,215,255,.07)";g.fill();g.strokeStyle = "rgba(127,215,255,.25)";g.stroke()}
  if(!still){const ph = (t%2400)/2400;g.beginPath();g.arc(x,y,5+ph*14,0,Math.PI*2);g.strokeStyle = "rgba(127,215,255,"+(.5*(1-ph)).toFixed(3)+")";g.lineWidth = 1.2;g.stroke()}
  g.beginPath();g.arc(x,y,4,0,Math.PI*2);g.fillStyle = C_YOU;g.shadowColor = C_YOU;g.shadowBlur = 10;g.fill();g.shadowBlur = 0;
  g.beginPath();g.arc(x,y,4,0,Math.PI*2);g.strokeStyle = "#04121a";g.lineWidth = 1.5;g.stroke();
  g.font = "700 "+fs(48)+"px "+mono;g.fillStyle = C_YOU;g.textAlign = "left";g.textBaseline = "middle";g.fillText("YOU",x+9,y+11);
  g.restore();
 }
 // targets
 let found = 0;
 const placed = [], vis = [];
 const sel = blips.find(b=>b.key===selectedKey);
 blips.forEach(b=>{
  let [x,y] = toXY(b.lat,b.lng);
  const d = Math.hypot(x-CX,y-CX), off = d > RR*.93;
  if(off){x = CX+(x-CX)*RR*.9/d;y = CX+(y-CX)*RR*.9/d}
  b.x = x;b.y = y;
  const ang = Math.atan2(y-CX,x-CX);
  if(!still && modA(ang+Math.PI/2) > elapsed) return;
  found += b.items.length;
  const since = still ? .5 : modA(a-ang)/(Math.PI*2), age = since*SWEEP_MS;
  const glow = still ? 1 : .5+.5*Math.pow(1-since,2);
  const col = blipColor(b), big = b.items.some(isHigh), s = big ? 7 : 5.5;
  g.save();
  // ping when the sweep crosses
  if(!still && age<1100){const k = age/1100;g.beginPath();g.arc(x,y,4+k*22,0,Math.PI*2);g.strokeStyle = col;g.globalAlpha = .55*(1-k);g.lineWidth = 1.2;g.stroke();g.globalAlpha = 1}
  if(col===C_LIVE && !still){const ph = (t%1600)/1600;g.beginPath();g.arc(x,y,s+ph*10,0,Math.PI*2);g.strokeStyle = "rgba(79,208,138,"+(.5*(1-ph)).toFixed(3)+")";g.lineWidth = 1;g.stroke()}
  g.globalAlpha = glow;g.strokeStyle = col;g.fillStyle = col;g.lineWidth = 1.3;
  if(off){
   const ux = (x-CX)/RR/.9, uy = (y-CX)/RR/.9;
   g.beginPath();g.moveTo(x+ux*8,y+uy*8);g.lineTo(x-uy*5-ux*2,y+ux*5-uy*2);g.lineTo(x+uy*5-ux*2,y-ux*5-uy*2);g.closePath();g.fill();
  }else{
   g.shadowColor = col;g.shadowBlur = 10*glow;
   g.beginPath();g.arc(x,y,big?2.8:2.3,0,Math.PI*2);g.fill();g.shadowBlur = 0;
   brackets(g,x,y,s,3);
  }
  vis.push({b,x,y,s,col,glow,off});
  g.restore();
 });

 // callouts, most important first; a label that would cover another is left off (tap the marker to see it)
 vis.sort((p,q)=>(q.b.key===selectedKey)-(p.b.key===selectedKey) || RANK[shortStatus(p.b.lead)[0]]-RANK[shortStatus(q.b.lead)[0]] || q.b.items.some(isHigh)-p.b.items.some(isHigh));
 vis.forEach(v=>placed.push([v.x-v.s,v.y-v.s,v.s*2,v.s*2]));
 const o2 = origin();
 vis.forEach(({b,x,y,s,col,glow,off})=>{
  if(off && shortStatus(b.lead)[0]==="done" && b.key!==selectedKey) return;
  const dist = off ? " · "+Math.round(milesBetween(o2||view,b))+" MI" : "";
  const l1 = shortLabel(b.label||"").toUpperCase()+(b.items.length>1?" ×"+b.items.length:"")+dist;
  const l2 = shortStatus(b.lead)[1].toUpperCase();
  const f1 = fs(44), f2 = fs(52);
  g.save();
  g.font = "700 "+f1+"px "+mono;const w1 = g.measureText(l1).width;
  g.font = "600 "+f2+"px "+mono;const w2 = g.measureText(l2).width;
  const bw = Math.max(w1,w2)+10, bh = f1+f2+9, pref = x > CX+RR*.2 ? -1 : 1;
  const own = [x-s,y-s,s*2,s*2];
  let spot = null;
  for(const [dir,up] of [[pref,-1],[pref,1],[-pref,-1],[-pref,1]]){
   let bx = dir>0 ? x+s+9 : x-s-9-bw, by = up<0 ? y-s-9-bh : y+s+9;
   bx = Math.max(2,Math.min(W-bw-2,bx));by = Math.max(16,Math.min(W-bh-16,by));
   if(!placed.some(r=>r!==own && r[0]!==own[0] && bx<r[0]+r[2]+2&&bx+bw+2>r[0]&&by<r[1]+r[3]+2&&by+bh+2>r[1])){spot = [bx,by,dir,up];break}
  }
  if(!spot && b.key===selectedKey){const bx = Math.max(2,Math.min(W-bw-2,x+s+9)), by = Math.max(2,Math.min(W-bh-2,y-s-9-bh));spot = [bx,by,1,-1]}
  if(spot){
   const [bx,by,dir,up] = spot;
   placed.push([bx,by,bw,bh]);
   g.globalAlpha = Math.max(.85,glow);
   g.beginPath();g.moveTo(x+dir*s,y+up*s);g.lineTo(dir>0?bx:bx+bw,up<0?by+bh:by);g.strokeStyle = col;g.lineWidth = 1;g.stroke();
   g.fillStyle = "rgba(5,8,7,.88)";g.fillRect(bx,by,bw,bh);
   g.globalAlpha *= .5;g.strokeStyle = col;g.strokeRect(bx+.5,by+.5,bw-1,bh-1);g.globalAlpha = Math.max(.85,glow);
   g.textAlign = "left";g.textBaseline = "top";
   g.font = "700 "+f1+"px "+mono;g.fillStyle = "#eef2ef";g.fillText(l1,bx+5,by+4);
   g.font = "600 "+f2+"px "+mono;g.fillStyle = col;g.fillText(l2,bx+5,by+5+f1);
  }
  g.restore();
 });
 // target lock
 if(sel && sel.x!==undefined){
  const k = still ? 1 : Math.min(1,(t-lockAt)/380), s = 26-13*k*(2-k), col = blipColor(sel);
  g.save();g.strokeStyle = col;g.lineWidth = 1.6;g.shadowColor = col;g.shadowBlur = 6;
  brackets(g,sel.x,sel.y,s,5);g.shadowBlur = 0;
  if(!still){g.setLineDash([2,4]);g.lineDashOffset = -t/40;g.beginPath();g.arc(sel.x,sel.y,s+6,0,Math.PI*2);g.globalAlpha = .6;g.stroke();g.setLineDash([]);g.globalAlpha = 1}
  const from = origin() ? toXY(me.lat,me.lng) : [CX,CX];
  g.setLineDash([4,4]);g.globalAlpha = .55;g.beginPath();g.moveTo(from[0],from[1]);g.lineTo(sel.x,sel.y);g.stroke();g.setLineDash([]);
  g.restore();
 }
 // HUD
 const total = blips.reduce((n,b)=>n+b.items.length,0);
 if(found!==lastFound){lastFound = found;$("#hudCount").innerHTML = "TGT <b>"+found+"</b>/"+total}
 if(!scanDone && elapsed >= Math.PI*2){scanDone = true;setReadout(radarFinal||"Scan complete.",true)}
 const brg = String(Math.round(modA(a+Math.PI/2)*180/Math.PI)%360).padStart(3,"0")+"°";
 if(brg!==lastBrg){lastBrg = brg;$("#hudBrg").textContent = brg}
 const clockText = new Intl.DateTimeFormat("en-GB",{timeZone:TZ,hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date())+" ET";
 if(clockText!==lastClock){lastClock = clockText;$("#hudClock").textContent = clockText}
}
function loop(t){drawFrame(t);rafId = reduceMotion.matches ? 0 : requestAnimationFrame(loop)}
function startRadar(fresh=true){
 if(currentView!=="radar" || document.hidden) return;
 if(!sizeScope()) return;
 if(fresh){
  scanStart = performance.now();scanDone = reduceMotion.matches;lastFound = -1;
  setReadout(scanDone ? radarFinal : events.length ? "Plotting today's listings…" : "Loading listings…",false);
 }
 resumeLocate();
 cancelAnimationFrame(rafId);clearInterval(startRadar.clock);
 if(reduceMotion.matches){drawFrame(performance.now());startRadar.clock = setInterval(()=>drawFrame(performance.now()),1000)}
 else rafId = requestAnimationFrame(loop);
}
function stopRadar(){cancelAnimationFrame(rafId);rafId = 0;clearInterval(startRadar.clock);startRadar.clock = 0;pauseLocate()}
function renderRadar(){computeRadar();if(currentView==="radar" && !rafId && !startRadar.clock) startRadar(true)}

// ----- Driver position (only when the driver turns it on; this site only) -----
function setLocState(state){
 const b = $("#radarLocate");
 b.setAttribute("aria-pressed",state==="on");
 b.dataset.state = state;
 $("#locLabel").textContent = state==="on" ? "Centered on you" : state==="pending" ? "Finding you…" : "Locate me";
}
function recenter(force){
 const o = origin();
 const c = o || R_CENTER;
 if(force || milesBetween(c,view) > view.mi*.03){view.lat = c.lat;view.lng = c.lng;drawBase()}
}
function startLocate(){
 if(!navigator.geolocation){showLocHelp(true);return}
 if(watchId!==null) return;
 setLocState(me?"on":"pending");
 watchId = navigator.geolocation.watchPosition(pos=>{
  const first = !me;
  me = {lat:pos.coords.latitude,lng:pos.coords.longitude,acc:pos.coords.accuracy};
  try{localStorage.setItem(LOC_KEY,"on")}catch{}
  showLocHelp(false);setLocState("on");
  if(first){
   if(!origin()) toast("You're outside the radar's area, so it stays on Miami");
   else{const live = radarItems.filter(e=>status(e)?.key!=="done"), pool = live.length ? live : radarItems;
    const far = Math.max(0,...pool.map(e=>{const c = coordsOf(e);return c?milesBetween(me,c):0}));view.mi = far<=9 ? 10 : far<=23 ? 25 : 40;syncRangeButtons()}
   recenter(true);computeRadar();
  }else{recenter(false);computeRadar()}
 },err=>{
  if(err.code===1){stopLocate(false);showLocHelp(true)}
  else if(!me){setLocState("off");toast("Couldn't get a GPS fix. Try again outside or in a moment.");pauseLocate()}
 },{enableHighAccuracy:true,maximumAge:15000,timeout:20000});
}
function pauseLocate(){if(watchId!==null){navigator.geolocation.clearWatch(watchId);watchId = null}}
function stopLocate(remember=true){
 pauseLocate();me = null;
 if(remember){try{localStorage.setItem(LOC_KEY,"off")}catch{}}
 setLocState("off");recenter(true);computeRadar();
}
function resumeLocate(){
 let want = false;try{want = localStorage.getItem(LOC_KEY)==="on"}catch{}
 if(!want || watchId!==null) return;
 if(navigator.permissions?.query) navigator.permissions.query({name:"geolocation"}).then(p=>{if(p.state==="granted")startLocate()}).catch(()=>{});
}
function showLocHelp(on){$("#locHelp").hidden = !on;if(on){setLocState("off");$("#locHelp").scrollIntoView({behavior:reduceMotion.matches?"auto":"smooth",block:"nearest"})}}
function syncRangeButtons(){$$("[data-mi]").forEach(b=>b.setAttribute("aria-pressed",Number(b.dataset.mi)===view.mi))}

// ----- Wiring -----
canvas.addEventListener("click",ev=>{
 const rect = canvas.getBoundingClientRect(), x = (ev.clientX-rect.left)*W/rect.width, y = (ev.clientY-rect.top)*W/rect.width;
 let best = null, bestD = 30;
 blips.forEach(b=>{if(b.x===undefined)return;const d = Math.hypot(b.x-x,b.y-y);if(d<bestD){bestD = d;best = b}});
 if(!best){if(selectedKey){selectedKey = "";renderLock();if(reduceMotion.matches)drawFrame(performance.now())}return}
 selectTarget(best.key===selectedKey && !$("#lockCard").hidden ? best.key : best.key);
});
$("#radarContacts").addEventListener("click",ev=>{const r = ev.target.closest("[data-target]");if(r)selectTarget(r.dataset.target,{scroll:true})});
$("#lockCard").addEventListener("click",ev=>{if(ev.target.closest("#lockClose")){selectedKey = "";renderLock();if(reduceMotion.matches)drawFrame(performance.now())}});
$$("[data-radar-range]").forEach(b=>b.addEventListener("click",()=>{radarRange = b.dataset.radarRange;selectedKey = "";computeRadar();startRadar(true)}));
$$("[data-mi]").forEach(b=>b.addEventListener("click",()=>{view.mi = Number(b.dataset.mi);syncRangeButtons();drawBase();if(reduceMotion.matches)drawFrame(performance.now())}));
$("#radarLocate").addEventListener("click",()=>{if(me || watchId!==null) stopLocate(); else startLocate()});
$("#locHelpClose").addEventListener("click",()=>{$("#locHelp").hidden = true});
if(window.ResizeObserver) new ResizeObserver(()=>{if(currentView==="radar"&&sizeScope()&&reduceMotion.matches)drawFrame(performance.now())}).observe($(".scope-wrap"));
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopRadar();else startRadar(false)});
syncRangeButtons();


// ---------- Quick-check status (script check every 15 min, about 2 PM–4 AM) ----------
const STATUS_URL = "https://raw.githubusercontent.com/drfvdev/miami-ride-radar/status/status.json";
let checkStatus = null;
async function loadStatus(){
 try{
  const r = await fetch(STATUS_URL+"?t="+Math.floor(Date.now()/60000),{cache:"no-store"});
  if(!r.ok) return;
  const j = await r.json(), t = Date.parse(j.checked_at);
  if(isNaN(t)) return;
  const prev = checkStatus?.at;
  checkStatus = {at:t, ok:j.ok!==false};
  if(prev!==t){computeRadar();renderFreshness()}
  // A quick check that changed listings: pick them up (Pages needs a minute to publish)
  if(j.events_changed && t > lastLoad - 60000) setTimeout(load,90000);
 }catch{}
}
function checkLabel(){
 if(!checkStatus) return "";
 const m = Math.max(0,Math.round((Date.now()-checkStatus.at)/60000));
 if(m <= 40) return "Checked "+(m<1?"just now":m+" min ago")+(checkStatus.ok?"":" · a source didn't answer");
 const h = Number(new Intl.DateTimeFormat("en-US",{timeZone:TZ,hour:"numeric",hourCycle:"h23"}).format(new Date()));
 return h>=4 && h<14 ? "Next check 2 PM" : "Last check "+(m<120?m+" min":Math.round(m/60)+"h")+" ago";
}
setInterval(()=>{if(!document.hidden)loadStatus()},5*60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)loadStatus()});

// ---------- Live game status ----------
// ESPN's public scoreboard (no key, open to browsers). Games at local venues are matched by venue
// and date; when a game goes final while the app is open, the pickup window restarts from that moment.
const LIVE_FEEDS = [[/kaseya/i,["basketball/nba"]],[/amerant/i,["hockey/nhl"]],[/hard rock stadium/i,["football/nfl","football/college-football","soccer/fifa.friendly"]],
 [/loandepot/i,["baseball/mlb"]],[/chase stadium/i,["soccer/usa.1","soccer/concacaf.champions"]],[/watsco/i,["basketball/mens-college-basketball"]],[/fiu|pitbull/i,["football/college-football"]]];
const FINALS_KEY = "ride-radar-finals";
let finals = {};try{finals = JSON.parse(localStorage.getItem(FINALS_KEY)||"{}")}catch{}
const saveFinals = () => {try{localStorage.setItem(FINALS_KEY,JSON.stringify(finals))}catch{}};
const feedsFor = e => e.category==="Sports" ? (LIVE_FEEDS.find(([re])=>re.test(e.venue||""))||[])[1]||null : null;
const gameStart = e => hhmm(e.start)!==null ? miamiTime(e.date,hhmm(e.start)) : (e._est ? e._est.start-2.5*HOUR : null);
let liveGames = 0;
// Pickup window once the real final is known: from the whistle (or the earlier estimate) to 2.5 h after
function liveWin(fin,est){return {start:Math.min(fin,est?.start??fin), end:Math.max(fin+150*60000, est?.end??0)}}
// Last period of a game, when early leavers start heading out
const LAST_PERIOD = {nba:4, nhl:3, nfl:4, "college-football":4, "mens-college-basketball":2, mlb:8};
const latePeriod = (feed,p) => p >= (LAST_PERIOD[feed.split("/").pop()] ?? 2);

// Game clock. The feed moves in steps (each play, 8-20 s apart) and never says whether the clock is
// running. So the display counts down second by second towards the latest official reading and waits
// there: it can never run ahead during a timeout, and there is no error to build up.
const clocks = {};   // event id → {period, target, shown, at}
const COUNTS_DOWN = /basketball|hockey|football\//;
const CLOCK_RE = /^\s*\d+:\d{2}(?:\.\d+)?|^\s*\d{1,2}\.\d/;
const fmtClock = sec => {const t = Math.max(0,Math.floor(sec+1e-6));return Math.floor(t/60)+":"+String(t%60).padStart(2,"0")};
const gameClock = e => {
 const L = e._live, c = clocks[e.id];
 return c && L?.state==="in" && CLOCK_RE.test(L.detail) ? L.detail.replace(CLOCK_RE,fmtClock(c.shown)) : L?.detail||"";
};
function stepClock(c,t){
 const dt = (t-c.at)/1000, gap = c.shown-c.target;c.at = t;
 // Level, corrected upwards, back from the background, or far behind: go straight to the official time
 if(gap<=0 || gap>45 || dt>5 || dt<0) c.shown = c.target;
 else c.shown = Math.max(c.target, c.shown-dt*Math.max(1,gap/10));
}
function setClock(e,feed,st){
 const running = st.type?.state==="in" && COUNTS_DOWN.test(feed) && Number.isFinite(st.clock) && CLOCK_RE.test(st.type.shortDetail||"");
 if(!running){delete clocks[e.id];return}
 const c = clocks[e.id], t = Date.now();
 if(!c || c.period!==st.period) clocks[e.id] = {period:st.period,target:st.clock,shown:st.clock,at:t};
 else c.target = st.clock;
}
// How far a game has got, so an out-of-date copy of the feed can't wind the clock back
const progress = (feed,st) => ({pre:0,in:1,post:2}[st.type?.state]??0)*1e7 + (st.period||0)*1e4 + (COUNTS_DOWN.test(feed) ? -(st.clock||0) : (st.clock||0)/100);
const seenProgress = {}, asking = new Set();
function applyGame(e,feed,gid,st,src){
 const p = progress(feed,st), was = seenProgress[e.id];
 if(was && p < was.p){
  // An official correction shows up in reading after reading of the clock feed; a stale copy doesn't
  if(src!=="clock" || ++was.back < 3) return false;
 }
 seenProgress[e.id] = {p,back:0};
 const state = st.type?.state, rec = finals[e.id]||(finals[e.id] = {});
 if(state==="post" && !rec.finalAt && rec.seenIn){
  if(Date.now()-rec.seenIn < 90000) rec.finalAt = Date.now()-1000;
  else if(!asking.has(e.id)){asking.add(e.id);realFinal(e,feed,gid)}
 }
 if(state==="in") rec.seenIn = Date.now();
 setClock(e,feed,st);
 const live = {state, detail:st.type?.shortDetail||st.type?.detail||"", finalAt:rec.finalAt||null, late:state==="in" && latePeriod(feed,st.period||0), feed, gid};
 const shape = L => L ? [L.state,L.finalAt,L.late,L.state==="in" ? L.detail.replace(CLOCK_RE,"#") : L.detail].join("|") : "";
 const changed = shape(live)!==shape(e._live);
 e._live = live;
 e._win = live.finalAt ? liveWin(live.finalAt,e._est) : e._est;
 return changed;
}
// The game ended while the app was closed: use the time of its last play, not the time the app was reopened
async function realFinal(e,feed,gid){
 const rec = finals[e.id];
 try{
  const j = await getJSON("https://site.api.espn.com/apis/site/v2/sports/"+feed+"/summary?event="+gid);
  const last = (j.plays||[]).at(-1) || j.drives?.previous?.at(-1)?.plays?.at(-1), t = Date.parse(last?.wallclock||"");
  if(t && t<=Date.now() && t>=gameStart(e)){
   rec.finalAt = t;saveFinals();
   const cur = events.find(x=>x.id===e.id);
   if(cur?._live){cur._live.finalAt = t;cur._win = liveWin(t,cur._est);redrawLive()}
  }
 }catch{}
 setTimeout(()=>asking.delete(e.id),60000);
}
async function getJSON(url){
 const ctl = new AbortController(), timer = setTimeout(()=>ctl.abort(),8000);
 try{
  const r = await fetch(url,{signal:ctl.signal,cache:"no-store"});
  if(!r.ok) throw new Error(r.status);
  return await r.json();
 }finally{clearTimeout(timer)}
}
function redrawLive(){now = Date.now();renderToday();renderUpcoming();computeRadar()}
const countLive = () => {const n = events.filter(e=>e._live?.state==="in").length, diff = n!==liveGames;liveGames = n;return diff};

// Once a minute: the scoreboard, to find each game and catch starts and finals
let polling = false;
async function pollLive(){
 if(document.hidden || !events.length || polling) return;
 polling = true;
 try{
  const t0 = Date.now();
  const due = events.filter(e=>{
   const f = feedsFor(e), t = gameStart(e);
   if(!f || t===null || t0 < t-30*60000 || t0 > t+9*HOUR) return false;
   return !(e._live?.finalAt && t0 > e._live.finalAt+2*HOUR);
  });
  const boards = {};
  await Promise.all([...new Set(due.flatMap(e=>feedsFor(e).map(f=>f+"|"+e.date)))].map(async k=>{
   const [f,d] = k.split("|");
   try{boards[k] = (await getJSON("https://site.api.espn.com/apis/site/v2/sports/"+f+"/scoreboard?dates="+d.replace(/-/g,"")+(f.includes("college-football")?"&groups=80":"")+"&limit=200")).events||[]}catch{}
  }));
  let changed = false;
  due.forEach(({id})=>{
   const e = events.find(x=>x.id===id);if(!e) return;   // listings may have reloaded meanwhile
   const word = (e.venue||"").toLowerCase().split(/\s+/).slice(0,2).join(" ");
   for(const f of feedsFor(e)){
    const game = word && (boards[f+"|"+e.date]||[]).find(ev=>(ev.competitions?.[0]?.venue?.fullName||"").toLowerCase().includes(word));
    if(game){if(applyGame(e,f,game.id,game.status||{},"board")) changed = true;break}
   }
  });
  if(due.length) saveFinals();
  if(countLive() || changed) redrawLive();
 }finally{polling = false}
}
// Every 4 seconds during a game: its clock only (about 250 bytes)
let clocking = false;
async function pollClocks(){
 if(document.hidden || clocking) return;
 const on = events.filter(e=>e._live?.state==="in" && e._live.gid);
 if(!on.length) return;
 clocking = true;
 try{
  let changed = false;
  await Promise.all(on.map(async ({id,_live:{feed,gid}})=>{
   try{
    const [sport,league] = feed.split("/");
    const st = await getJSON("https://sports.core.api.espn.com/v2/sports/"+sport+"/leagues/"+league+"/events/"+gid+"/competitions/"+gid+"/status");
    const e = events.find(x=>x.id===id);
    if(e && applyGame(e,feed,gid,st,"clock")) changed = true;
   }catch{}
  }));
  saveFinals();
  if(countLive() || changed) redrawLive();
 }finally{clocking = false}
}
// Writes the seconds and countdowns in place, without redrawing the cards
function beat(){
 if(document.hidden || !events.length) return;
 now = Date.now();
 Object.values(clocks).forEach(c=>stepClock(c,now));
 const byId = new Map(events.map(e=>[e.id,e]));let stale = false;
 const put = (attr,text) => $$("["+attr+"]").forEach(el=>{
  const e = byId.get(el.getAttribute(attr)), v = e ? text(e) : null;
  if(v==null) return;
  if(el.textContent!==v) el.textContent = v;
 });
 put("data-st",e=>{
  const s = status(e), key = s?.key||"";
  if(e._key!==undefined && e._key!==key) stale = true;
  e._key = key;
  return s?.label;
 });
 put("data-clock",gameClock);
 put("data-short",e=>shortStatus(e)[1]);
 if(stale) tick();   // a window just opened or closed: re-sort the cards
}
setInterval(beat,250);
setInterval(pollClocks,4000);
setInterval(pollLive,60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden){beat();pollClocks();pollLive()}});
// ---------- Wiring ----------
$("#themeToggle").addEventListener("click",()=>{
 const next = document.documentElement.dataset.theme==="dark"?"light":"dark";
 setOverride(next===systemTheme()?null:next);
 applyTheme(next);
});
$("#refreshButton").addEventListener("click",load);
document.addEventListener("click",e=>{
 const viewLink = e.target.closest("[data-view]");
 if(viewLink){e.preventDefault();navigate(viewLink.dataset.view);return}
 const target = e.target.closest("[data-event]");
 if(target) showDetail(target.dataset.event);
});
$$("[data-range]").forEach(b=>b.addEventListener("click",()=>{range = b.dataset.range;$$("[data-range]").forEach(x=>x.setAttribute("aria-pressed",x.dataset.range===range));renderUpcoming()}));
$("#highOnly").addEventListener("click",e=>{highOnly = !highOnly;e.currentTarget.setAttribute("aria-pressed",highOnly);renderUpcoming()});
$("#searchEvents").addEventListener("input",e=>{searchTerm = e.target.value.trim().toLowerCase();renderUpcoming()});
$("#areaFilter").addEventListener("change",e=>{area = e.target.value;renderUpcoming()});
$("#categoryFilter").addEventListener("change",e=>{category = e.target.value;renderUpcoming()});
$("#upcomingEvents").addEventListener("click",e=>{
 if(!e.target.closest("#clearFilters"))return;
 searchTerm = "";area = "all";category = "all";highOnly = false;
 $("#searchEvents").value = "";$("#areaFilter").value = "all";$("#categoryFilter").value = "all";
 $("#highOnly").setAttribute("aria-pressed","false");
 renderUpcoming();
});
$("#prevMonth").addEventListener("click",()=>monthMove(-1));
$("#nextMonth").addEventListener("click",()=>monthMove(1));
$("#jumpToday").addEventListener("click",()=>{monthYear = Number(today.slice(0,4));monthIndex = Number(today.slice(5,7))-1;selectedDate = today;renderCalendar()});
$("#monthGrid").addEventListener("click",e=>{
 const button = e.target.closest("[data-day]");if(!button)return;
 selectedDate = button.dataset.day;
 monthYear = Number(selectedDate.slice(0,4));monthIndex = Number(selectedDate.slice(5,7))-1;
 renderCalendar();
 $('[data-day="'+selectedDate+'"]')?.focus();
});
$("#sheetClose").addEventListener("click",()=>$("#sheet").close());
$("#sheet").addEventListener("click",e=>{if(e.target===$("#sheet"))$("#sheet").close()});
$("#sheetCalendar").addEventListener("click",()=>detailEvent&&downloadCalendar(detailEvent));
$("#sheetShare").addEventListener("click",()=>detailEvent&&shareEvent(detailEvent));

// Keep countdowns live and roll over to the new day after midnight
function tick(){
 now = Date.now();
 if(!events.length) return;
 const day = drivingDay(now);
 if(day!==today){today = day;selectedDate = day;render();return}
 renderToday();
 if(currentView==="radar") computeRadar();
}
setInterval(tick,30000);
// Pick up new listings on their own while the app is open
let lastLoad = 0;
setInterval(()=>{if(!document.hidden && Date.now()-lastLoad > 9*60000) load()},60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)tick()});

async function load(){
 lastLoad = Date.now();
 const btn = $("#refreshButton");
 btn.disabled = true;btn.classList.add("spinning");
 try{
  const response = await fetch("./events.json?t="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw new Error("Could not load events");
  const payload = await response.json();
  if(!Array.isArray(payload.events))throw new Error("Invalid events feed");
  now = Date.now();today = drivingDay(now);
  events = sorted(payload.events.filter(e=>e.date && e.title).map(e=>{const w = parseWindow(e), old = events.find(x=>x.id===e.id), L = old?._live;return {...e,_win:L?.finalAt?liveWin(L.finalAt,w):w,_est:w,_live:L}}).filter(current));
  updatedAt = payload.updated_at||"";
  buildFilters();render();pollLive();loadStatus();
  if(pendingEventId){showDetail(pendingEventId);pendingEventId = ""}
 }catch(err){
  if(!events.length){
   $("#todayEvents").innerHTML = empty("Couldn't load events","Check your connection, then tap refresh.");
   $("#ahead").innerHTML = "";$("#upcomingEvents").innerHTML = "";$("#selectedDayEvents").innerHTML = "";
  }
  showNotice("Couldn't refresh listings","Showing what was loaded before. Check your connection and try again.");
 }finally{
  btn.disabled = false;
  setTimeout(()=>btn.classList.remove("spinning"),300);
 }
}
$("#todayDate").textContent = fullDate(today);
route();
load();
})();
