const el = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US');
const dataDays = {};
let ridesById = {};
let allDates = [];
let latestDate = '';
let selectedDate = '';
let currentView = 'week';
let mapInstance = null;
let routeLayer = null;
let selectedRideId = null;
let streetTilesEnabled = false;

// Date keys are Munich calendar dates; use UTC only for date-only arithmetic
// so the browser's time zone does not shift an already-local calendar date.
const parseDate = (s) => new Date(`${s}T00:00:00Z`);
const keyDate = (d) => d.toISOString().slice(0,10);
const addDays = (s, n) => { const d = parseDate(s); d.setUTCDate(d.getUTCDate() + n); return keyDate(d); };
const startOfWeek = (s) => addDays(s, -((parseDate(s).getUTCDay() + 6) % 7));
const dateLabel = (s, options = { weekday:'long', month:'long', day:'numeric', year:'numeric' }) => parseDate(s).toLocaleDateString(undefined, {...options, timeZone:'UTC'});
const sum = (arr, fn) => arr.reduce((a, x) => a + fn(x), 0);
const getDay = (s) => dataDays[s] || { steps:0, bikeKm:0, rides:[] };
const missingDistances = (ids) => ids.filter(id => ridesById[id]?.distanceKm == null).length;
const unknownDistanceLabel = (count) => `${count} ${count === 1 ? 'ride' : 'rides'} without distance`;
const rideDistanceLabel = (ride) => ride.distanceKm == null ? 'Distance unavailable' : `${ride.distanceKm.toFixed(2)} km`;
const rideSpeedLabel = (ride) => ride.avgSpeedKmh == null ? 'Avg speed unavailable' : `${ride.avgSpeedKmh.toFixed(1)} km/h avg`;
const periodDays = () => {
  if (currentView === 'day') return Array.from({length:7}, (_, i) => addDays(selectedDate, i - 3));
  if (currentView === 'week') { const monday = startOfWeek(selectedDate); return Array.from({length:7}, (_, i) => addDays(monday, i)); }
  const d = parseDate(selectedDate), y=d.getUTCFullYear(), m=d.getUTCMonth();
  const count = new Date(Date.UTC(y,m+1,0)).getUTCDate();
  return Array.from({length:count}, (_, i) => keyDate(new Date(Date.UTC(y,m,i+1))));
};
function setPeriodTitle() {
  if (currentView === 'day') el('period-title').textContent = dateLabel(selectedDate, {month:'short', day:'numeric', year:'numeric'});
  else if (currentView === 'week') {
    const start = startOfWeek(selectedDate), end = addDays(start,6);
    const opts = {month:'short', day:'numeric'};
    el('period-title').textContent = `${dateLabel(start,opts)} – ${dateLabel(end,{...opts, year:'numeric'})}`;
  } else el('period-title').textContent = dateLabel(selectedDate, {month:'long', year:'numeric'});
}
function setView(view) {
  currentView = view;
  document.querySelectorAll('.view-switch button').forEach(b => { b.classList.toggle('active', b.dataset.view === view); b.setAttribute('aria-selected', b.dataset.view === view); });
  render();
}
function periodTotals(dates) {
  const steps = sum(dates, d => getDay(d).steps);
  const km = sum(dates, d => getDay(d).bikeKm);
  const rideIds = dates.flatMap(d => getDay(d).rides);
  const active = new Set(dates.filter(d => getDay(d).rides.length));
  return { steps, km, rideCount:rideIds.length, unknown:missingDistances(rideIds), active:active.size, days:dates.length };
}
function renderSummary(dates) {
  const t = periodTotals(dates);
  el('total-steps').textContent = fmt.format(t.steps);
  const noDistance = t.rideCount > 0 && t.unknown === t.rideCount;
  el('total-km').textContent = noDistance ? '—' : t.km.toFixed(1);
  el('total-km-unit').hidden = noDistance;
  el('active-days').textContent = t.active;
  el('steps-foot').textContent = currentView === 'day' ? 'Steps on this day' : `Across ${t.days} calendar days`;
  el('rides-foot').textContent = t.unknown ? unknownDistanceLabel(t.unknown) : 'Recorded distance';
  el('steps-average').textContent = `${fmt.format(Math.round(t.steps / Math.max(t.days,1)))} / day`;
  el('ride-count').textContent = `${t.rideCount} ${t.rideCount === 1 ? 'ride' : 'rides'}`;
}
function renderChart(dates) {
  const box = el('chart');
  const values = dates.map(d => ({date:d, ...getDay(d)}));
  const maxSteps = Math.max(1000, ...values.map(x => x.steps));
  const maxKm = Math.max(1, ...values.map(x => x.bikeKm));
  const W = Math.max(600, box.clientWidth || 900), H = 218, top = 10, bottom = 37, plotH = H-top-bottom;
  const slot = W / values.length, barW = Math.min(currentView === 'month' ? 12 : 30, slot * .48);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Daily steps and bicycle distance">`;
  for (let g=0; g<3; g++) { const y=top+plotH*g/2; svg += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#eef0ea" stroke-width="1"/>`; }
  values.forEach((x,i) => {
    const cx = slot*i+slot/2, stepH = Math.max(x.steps ? 2 : 0, x.steps/maxSteps*(plotH-8)), bikeH = Math.max(x.bikeKm ? 3 : 0, x.bikeKm/maxKm*(plotH-8));
    const sx = cx-barW*.58, bx = cx+barW*.08, selected=x.date===selectedDate;
    if (selected) svg += `<rect x="${cx-slot*.42}" y="${top-4}" width="${slot*.84}" height="${plotH+11}" rx="8" fill="#f5f7f1"/>`;
    svg += `<rect x="${sx}" y="${top+plotH-stepH}" width="${barW*.62}" height="${stepH}" rx="${Math.min(5,barW*.25)}" fill="${selected?'#8eae79':'#c9dfb9'}"/>`;
    svg += `<rect x="${bx}" y="${top+plotH-bikeH}" width="${barW*.38}" height="${bikeH}" rx="${Math.min(4,barW*.2)}" fill="${selected?'#315f43':'#538564'}"/>`;
    let label = '';
    if (currentView === 'month') { const day = Number(x.date.slice(-2)); if (day===1 || day%5===0 || selected) label=String(day); }
    else label = dateLabel(x.date, {weekday:'short'});
    if (label) svg += `<text x="${cx}" y="${H-9}" text-anchor="middle" font-family="DM Mono,monospace" font-size="${currentView==='month'?9:10}" fill="${selected?'#45684c':'#959b91'}" font-weight="${selected?600:400}">${label}</text>`;
    if (selected) svg += `<circle cx="${cx}" cy="${H-27}" r="2.5" fill="#df8a55"/>`;
    const unknown = missingDistances(x.rides);
    const kmLabel = unknown && unknown === x.rides.length ? 'No distance recorded' : `${x.bikeKm.toFixed(2)} km recorded`;
    const tip = escapeHtml(`${dateLabel(x.date,{month:'short',day:'numeric'})} · ${fmt.format(x.steps)} steps · ${kmLabel}${unknown ? ` · ${unknownDistanceLabel(unknown)}` : ''}`);
    svg += `<rect class="chart-bar" data-date="${x.date}" tabindex="0" role="button" aria-label="${tip}" x="${slot*i}" y="0" width="${slot}" height="${H}" fill="transparent"><title>${tip}</title></rect>`;
  });
  svg += '</svg>'; box.innerHTML = svg;
  box.querySelectorAll('[data-date]').forEach(node => {
    const activate = () => { selectedDate = node.dataset.date; selectedRideId=null; render(); };
    node.addEventListener('click', activate);
    node.addEventListener('keydown', e => { if (e.key==='Enter' || e.key===' ') { e.preventDefault(); activate(); } });
  });
}
function activityScore(day) {
  return (day.steps / 60000 + day.bikeKm / 40) * 100;
}
function scoreLevel(score) {
  if (score <= 0) return 0;
  if (score < 10) return 1;
  if (score < 20) return 2;
  if (score < 35) return 3;
  return 4;
}
function renderActivityHeatmap(year) {
  const host = el('activity-heatmap');
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const dec31 = new Date(Date.UTC(year, 11, 31));
  const gridStart = new Date(jan1);
  gridStart.setUTCDate(gridStart.getUTCDate() - ((gridStart.getUTCDay() + 6) % 7));
  const gridEnd = new Date(dec31);
  gridEnd.setUTCDate(gridEnd.getUTCDate() + ((7 - gridEnd.getUTCDay()) % 7));
  const weekCount = Math.floor((gridEnd - gridStart) / (7 * 86400000)) + 1;
  const cell = 11, gap = 3, pitch = cell + gap, left = 31, top = 23;
  const width = left + weekCount * pitch + 2, height = top + 7 * pitch + 1;
  let svg = `<svg class="activity-heatmap-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="group" aria-label="${year} daily activity score calendar">`;
  for (const [index, label] of [[0,'Mon'],[2,'Wed'],[4,'Fri']]) {
    svg += `<text x="0" y="${top + index * pitch + cell - 1}" class="heatmap-weekday">${label}</text>`;
  }
  for (let week = 0; week < weekCount; week++) {
    for (let weekday = 0; weekday < 7; weekday++) {
      const date = new Date(gridStart);
      date.setUTCDate(gridStart.getUTCDate() + week * 7 + weekday);
      const key = keyDate(date);
      const inside = date >= jan1 && date <= dec31;
      if (inside && date.getUTCDate() === 1) {
        const month = date.toLocaleDateString(undefined, {month:'short', timeZone:'UTC'});
        svg += `<text x="${left + week * pitch}" y="11" class="heatmap-month">${month}</text>`;
      }
      if (!inside) continue;
      const day = dataDays[key];
      const score = day ? activityScore(day) : 0;
      const level = day ? scoreLevel(score) : 0;
      const unknown = day ? missingDistances(day.rides) : 0;
      const scoreText = `${score.toFixed(1)}% activity score`;
      const info = day
        ? `${fmt.format(day.steps)} steps; ${day.bikeKm.toFixed(2)} km recorded bike distance; ${scoreText}${unknown ? `; ${unknownDistanceLabel(unknown)} excluded because distance is unavailable` : ''}`
        : 'No exported activity data for this day';
      const label = `${dateLabel(key,{weekday:'long',month:'long',day:'numeric',year:'numeric'})}: ${info}`;
      const selected = key === selectedDate ? ' is-selected' : '';
      const cls = day ? `heatmap-day score-level-${level}${selected}` : `heatmap-day score-no-data${selected}`;
      svg += `<rect class="${cls}" data-activity-date="${key}" x="${left + week * pitch}" y="${top + weekday * pitch}" width="${cell}" height="${cell}" rx="2" tabindex="0" role="button" aria-label="${escapeHtml(label)}"${day ? ` data-score="${score.toFixed(1)}"` : ''}><title>${escapeHtml(label)}</title></rect>`;
    }
  }
  svg += '</svg>';
  host.innerHTML = svg;
  host.querySelectorAll('[data-activity-date]').forEach(square => {
    const selectDate = () => {
      selectedDate = square.dataset.activityDate;
      selectedRideId = null;
      setView('day');
      el('day-detail').scrollIntoView({behavior:'smooth', block:'start'});
    };
    square.addEventListener('click', selectDate);
    square.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectDate(); }
    });
  });
}
function setupActivityHeatmap() {
  const picker = el('activity-year');
  const years = [...new Set(allDates.map(day => Number(day.slice(0,4))))].sort((a,b) => b-a);
  years.forEach(year => picker.add(new Option(String(year), String(year))));
  const latestYear = Number(latestDate.slice(0,4));
  picker.value = String(latestYear);
  renderActivityHeatmap(latestYear);
  picker.addEventListener('change', () => renderActivityHeatmap(Number(picker.value)));
}
function renderDetail() {
  const day = getDay(selectedDate);
  const rides = day.rides.map(id => ridesById[id]).filter(Boolean);
  el('detail-date').textContent = dateLabel(selectedDate);
  el('date-picker').value = selectedDate;
  el('day-steps').textContent = fmt.format(day.steps);
  const unknown = missingDistances(day.rides);
  const noDistance = unknown > 0 && unknown === rides.length;
  el('day-km').textContent = noDistance ? '—' : day.bikeKm.toFixed(2);
  el('day-km-unit').hidden = noDistance;
  el('day-distance-note').hidden = !unknown;
  el('day-distance-note').textContent = unknown ? `${unknownDistanceLabel(unknown)} in this export.` : '';
  el('day-rides').textContent = `${rides.length} ${rides.length===1?'activity':'activities'}`;
  el('ride-pill').textContent = rides.length;
  const list = el('ride-list');
  if (!rides.length) {
    list.innerHTML = '<div class="no-rides">No bicycle activities recorded for this day.</div>';
    el('map-title').textContent = 'No ride selected'; el('map-distance').textContent='—';
    el('speed-chart').innerHTML='<div class="speed-placeholder">No ride speed data for this day</div>'; el('avg-speed').textContent='— km/h avg';
    drawMap(null); return;
  }
  const active = rides.find(r => r.id===selectedRideId) || rides[0]; selectedRideId=active.id;
  list.innerHTML = rides.map((r,i) => `<button class="ride-item ${r.id===active.id?'selected':''}" data-ride="${escapeHtml(r.id)}"><span class="ride-time">${timeOf(r.start)}</span><span class="ride-desc"><strong>Bicycle ride ${rides.length>1?i+1:''}</strong><small>${durationLabel(r.durationSec)} · ${rideSpeedLabel(r)}</small></span><span class="ride-distance">${rideDistanceLabel(r)}</span></button>`).join('');
  list.querySelectorAll('[data-ride]').forEach(btn => btn.addEventListener('click', () => { selectedRideId=btn.dataset.ride; renderDetail(); }));
  el('map-title').textContent = `Bicycle ride · ${timeOf(active.start)}`;
  el('map-distance').textContent = rideDistanceLabel(active);
  el('avg-speed').textContent = rideSpeedLabel(active);
  drawMap(active);
  drawSpeed(active);
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
// The builder outputs Munich wall-clock time before the ISO offset.
function timeOf(s) { return s && s.length>=16 ? s.slice(11,16) : 'Ride'; }
function durationLabel(sec) { const m=Math.round(sec/60); return m<60?`${m} min`:`${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`; }
function drawMap(ride) {
  const container = el('map');
  const toggle = el('toggle-map-tiles');
  const status = el('map-status');
  const hasRoute = ride?.points?.length >= 2;
  toggle.textContent = streetTilesEnabled ? 'Hide OpenStreetMap' : 'Show OpenStreetMap';
  toggle.disabled = !streetTilesEnabled && (!hasRoute || !window.L);
  if (!hasRoute) {
    if (mapInstance) { mapInstance.remove(); mapInstance=null; }
    status.textContent = '';
    container.innerHTML = ride
      ? '<div class="map-empty"><span>⌖</span><strong>No GPS route available</strong><small>This ride has no recorded route</small></div>'
      : '<div class="map-empty"><span>⌖</span><strong>No ride selected</strong><small>Select a day with a recorded bicycle activity</small></div>';
    return;
  }
  if (streetTilesEnabled && window.L) {
    const latlngs = ride.points.map(p => [p[0], p[1]]);
    const bounds = L.latLngBounds(latlngs).pad(.16);
    if (!mapInstance) {
      container.innerHTML = '';
      mapInstance = L.map(container, {scrollWheelZoom:false, maxZoom:19}).fitBounds(bounds, {maxZoom:17});
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom:19,
        attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      });
      let tileFailed = false;
      tiles.on('loading', () => { tileFailed = false; status.textContent = 'Loading street map…'; });
      tiles.on('tileerror', () => { tileFailed = true; status.textContent = 'Some street tiles could not load'; });
      tiles.on('load', () => { if (!tileFailed) status.textContent = 'Street map loaded'; });
      tiles.addTo(mapInstance);
      L.control.scale({imperial:false}).addTo(mapInstance);
      routeLayer = L.layerGroup().addTo(mapInstance);
    } else {
      mapInstance.fitBounds(bounds, {maxZoom:17, animate:false});
    }
    routeLayer.clearLayers();
    L.polyline(latlngs,{color:'#fff',weight:8,interactive:false}).addTo(routeLayer);
    L.polyline(latlngs,{color:'#326d4b',weight:5,interactive:false}).addTo(routeLayer);
    L.circleMarker(latlngs[0],{radius:6,color:'#fff',weight:2,fillColor:'#70aa75',fillOpacity:1}).bindTooltip('Start').addTo(routeLayer);
    L.circleMarker(latlngs[latlngs.length-1],{radius:6,color:'#fff',weight:2,fillColor:'#e18455',fillOpacity:1}).bindTooltip('Finish').addTo(routeLayer);
  } else {
    status.textContent = window.L ? 'Local route preview' : 'Local route preview · Map library unavailable';
    if (mapInstance) { mapInstance.remove(); mapInstance=null; }
    const pts=ride.points, lats=pts.map(p=>p[0]), lons=pts.map(p=>p[1]);
    const minLat=Math.min(...lats), maxLat=Math.max(...lats), minLon=Math.min(...lons), maxLon=Math.max(...lons);
    const project=p=>[18+(p[1]-minLon)/(maxLon-minLon||1)*564,18+(maxLat-p[0])/(maxLat-minLat||1)*254];
    const xy=pts.map(project), path=xy.map((p,i)=>`${i?'L':'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    container.innerHTML=`<svg viewBox="0 0 600 290" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;background:linear-gradient(135deg,#edf2e8,#e0e9e0)"><path d="M0 55H600M0 145H600M0 235H600M120 0V290M300 0V290M480 0V290" stroke="#d5e0d3" stroke-width="1"/><path d="${path}" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="${path}" fill="none" stroke="#326d4b" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${xy[0][0]}" cy="${xy[0][1]}" r="7" fill="#70aa75" stroke="white" stroke-width="3"/><circle cx="${xy[xy.length-1][0]}" cy="${xy[xy.length-1][1]}" r="7" fill="#e18455" stroke="white" stroke-width="3"/></svg>`;
  }
}
function drawSpeed(ride) {
  const box=el('speed-chart'), values=(ride.speed||[]).map(p=>p[1]).filter(Number.isFinite);
  if (values.length<2) { box.innerHTML='<div class="speed-placeholder">Speed readings were not recorded for this ride</div>'; return; }
  const W=Math.max(230,box.clientWidth||300),H=73,pad=4,max=Math.max(12,...values)*1.08;
  const pts=values.map((v,i)=>[pad+i/(values.length-1)*(W-pad*2),H-pad-(v/max)*(H-pad*2)]);
  const line=pts.map((p,i)=>`${i?'L':'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area=`${line} L ${pts[pts.length-1][0]},${H} L ${pts[0][0]},${H} Z`;
  box.innerHTML=`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Speed over time"><defs><linearGradient id="speedFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#9ec594" stop-opacity=".48"/><stop offset="1" stop-color="#9ec594" stop-opacity=".02"/></linearGradient></defs><path d="${area}" fill="url(#speedFill)"/><path d="${line}" fill="none" stroke="#4d8158" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/><line x1="0" y1="${H-1}" x2="${W}" y2="${H-1}" stroke="#e8ece4"/></svg>`;
}
function render() {
  setPeriodTitle();
  const dates=periodDays();
  renderSummary(currentView==='day' ? [selectedDate] : dates);
  el('chart-title').textContent = currentView==='day' ? 'Around this day' : currentView==='week' ? 'This week' : 'This month';
  renderChart(dates);
  if (el('activity-year').value) renderActivityHeatmap(Number(el('activity-year').value));
  renderDetail();
}
function movePeriod(amount) {
  if (currentView==='day') selectedDate=addDays(selectedDate,amount);
  else if (currentView==='week') selectedDate=addDays(selectedDate,amount*7);
  else { const d=parseDate(selectedDate), y=d.getUTCFullYear(), m=d.getUTCMonth()+amount; selectedDate=keyDate(new Date(Date.UTC(y,m,Math.min(d.getUTCDate(),new Date(Date.UTC(y,m+1,0)).getUTCDate())))); }
  selectedRideId=null; render();
}
function setupBikeHistory() {
  const picker = el('bike-year');
  const firstYear = Number(allDates[0].slice(0,4));
  const lastYear = Number(latestDate.slice(0,4));
  const daysByYear = new Map();
  for (const day of allDates) {
    const year = Number(day.slice(0,4));
    if (!daysByYear.has(year)) daysByYear.set(year, []);
    daysByYear.get(year).push(day);
  }
  for (let year = lastYear; year >= firstYear; year--) {
    const days = daysByYear.get(year) || [];
    const {km, rideCount, unknown} = periodTotals(days);
    const firstRide = days.find(day => getDay(day).rides.length);
    const distance = rideCount > unknown ? ` · ${fmt.format(Math.round(km))} km recorded` : '';
    picker.add(new Option(`${year} · ${rideCount} ${rideCount === 1 ? 'ride' : 'rides'}${distance}`, firstRide || days[0] || `${year}-01-01`));
  }
  picker.addEventListener('change', () => {
    if (!picker.value) return;
    selectedDate = picker.value;
    selectedRideId = null;
    picker.selectedIndex = 0;
    setView('month');
  });
}
async function init() {
  try {
    const response=await fetch('data.json', {cache:'no-cache'});
    if (!response.ok) throw new Error('Data file missing');
    const payload=await response.json();
    Object.assign(dataDays,payload.days||{});
    (payload.rides||[]).forEach(r=>ridesById[r.id]=r);
    allDates=Object.keys(dataDays).sort();
    if (!allDates.length) throw new Error('No activity data found');
    latestDate=allDates[allDates.length-1]; selectedDate=latestDate;
    const oldest=allDates[0];
    el('date-range').textContent=`${dateLabel(oldest,{month:'short',year:'numeric'})} — ${dateLabel(latestDate,{month:'short',year:'numeric'})}`;
    el('source-label').textContent='Your Samsung Health data';
    document.querySelectorAll('.view-switch button').forEach(b=>b.addEventListener('click',()=>setView(b.dataset.view)));
    el('previous').addEventListener('click',()=>movePeriod(-1));
    el('next').addEventListener('click',()=>movePeriod(1));
    el('latest').addEventListener('click',()=>{selectedDate=latestDate;selectedRideId=null;render();});
    el('date-picker').addEventListener('change',e=>{if(e.target.value){selectedDate=e.target.value;selectedRideId=null;render();}});
    el('toggle-map-tiles').addEventListener('click',()=>{streetTilesEnabled=!streetTilesEnabled;renderDetail();});
    window.addEventListener('resize',()=>renderChart(periodDays()));
    setupBikeHistory();
    setupActivityHeatmap();
    setView('week');
  } catch (err) {
    document.querySelector('main').innerHTML=`<section class="chart-card" style="margin-top:60px;padding:34px"><p class="eyebrow">SETUP NEEDED</p><h2>Couldn’t load your health data</h2><p style="color:#81887e">${escapeHtml(err.message)}. Run <code>.venv/bin/python dashboard/build_data.py</code> from the project folder, then start the local server using the instructions in <code>dashboard/README.md</code>.</p></section>`;
  }
}
init();
