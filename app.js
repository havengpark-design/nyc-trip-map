const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPES = {
  breakfast: { n: 'Breakfast', c: '#ff9f0a', t: 'B', def: '09:00' },
  lunch: { n: 'Lunch', c: '#34c759', t: 'L', def: '12:30' },
  dinner: { n: 'Dinner', c: '#ff3b30', t: 'D', def: '19:00' },
  sweets: { n: 'Sweets', c: '#af52de', t: 'S', def: '15:30' },
  place: { n: 'Place', c: '#007aff', t: '', def: '15:00' }
};
const DAYS = [['27', 'Sun, Dec 27'], ['28', 'Mon, Dec 28'], ['29', 'Tue, Dec 29'], ['', 'Not decided yet']];
const FIELDS = ['name', 'type', 'day', 'time', 'notes', 'link', 'lat', 'lng'];

// ---------- local identity (no accounts) ----------
const store = {
  get(k) { try { return localStorage.getItem(k) } catch { return null } },
  set(k, v) { try { localStorage.setItem(k, v) } catch { } }
};
let myId = store.get('nyc-uid');
if (!myId) { myId = Math.random().toString(36).slice(2, 12); store.set('nyc-uid', myId) }
let myName = store.get('nyc-name') || '';

// ---------- data layer: Firebase when configured, else browser-only demo ----------
const cfg = window.TRIP_CONFIG?.firebase || {};
const SHARED = !!(cfg.apiKey && cfg.projectId);
let api;

async function firebaseApi() {
  const V = '10.12.2';
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const db = fs.getFirestore(initializeApp(cfg));
  const col = fs.collection(db, 'pins');
  return {
    subscribe: (ok, bad) => fs.onSnapshot(col, s => ok(s.docs.map(d => ({ ...d.data(), id: d.id }))), bad),
    create: (id, data) => fs.setDoc(fs.doc(db, 'pins', id), data),
    update: (id, data) => fs.updateDoc(fs.doc(db, 'pins', id), data),
    remove: id => fs.deleteDoc(fs.doc(db, 'pins', id)),
    vote: (id, on) => fs.updateDoc(fs.doc(db, "pins", id), { votes: on ? fs.arrayUnion(myId) : fs.arrayRemove(myId) })
  };
}

function demoApi() {
  const KEY = 'nyc-demo-pins';
  let data = {}; try { data = JSON.parse(store.get(KEY) || '{}') } catch { }
  let cb = () => { };
  const emit = () => { store.set(KEY, JSON.stringify(data)); cb(Object.entries(data).map(([id, d]) => ({ ...d, id }))) };
  return {
    subscribe: ok => { cb = ok; setTimeout(emit, 0); return () => { } },
    create: async (id, d) => { data[id] = d; emit() },
    update: async (id, d) => { data[id] = { ...data[id], ...d }; emit() },
    remove: async id => { delete data[id]; emit() },
    vote: async (id, on) => { const v = new Set(data[id].votes || []); on ? v.add(myId) : v.delete(myId); data[id].votes = [...v]; emit() }
  };
}

// ---------- map ----------
const map = L.map('map', { zoomControl: false, minZoom: 10, maxZoom: 19 }).setView([40.735, -73.985], 13);
L.control.zoom({ position: 'topright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, className: 'osm',
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);
new ResizeObserver(() => map.invalidateSize()).observe($('map'));

const pinSvg = T => `<svg width="28" height="36" viewBox="-14 -34 28 36"><path d="M0,0 C-3,-8 -12,-13 -12,-22 A12,12 0 1 1 12,-22 C12,-13 3,-8 0,0Z" fill="${T.c}" stroke="#fff" stroke-width="1.5"/>${T.t ? `<text y="-17.5" text-anchor="middle" fill="#fff" font-size="12" font-weight="700" font-family="-apple-system,system-ui,sans-serif">${T.t}</text>` : '<circle cy="-22" r="4.5" fill="#fff"/>'}</svg>`;
const icon = (p, s) => L.divIcon({ className: 'pin' + (s ? ' sel' : ''), html: pinSvg(TYPES[p.type] || TYPES.place), iconSize: [28, 36], iconAnchor: [14, 34] });
const markers = new Map();

// ---------- state ----------
let pins = [], sel = null, filter = 'all', dayF = 'all', placing = null, draft = null, loaded = false;
const toast = m => { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => t.style.display = 'none', 3500) };
const sortKey = p => p.time || TYPES[p.type]?.def || '15:00';
const typeOk = p => filter === 'all' || (filter === 'food' ? p.type !== 'place' : p.type === filter);
const dayKey = v => v === 'none' ? '' : v;
const dayOk = p => dayF === 'all' || (p.day || '') === dayKey(dayF);
const shown = p => typeOk(p) && dayOk(p);
const who = p => p.by ? p.by : (String(p.id).startsWith('s-') ? 'starter idea' : 'someone');
const gmaps = p => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.name + ' ' + p.lat + ',' + p.lng);
const safeLink = u => /^https:\/\//i.test(u || '') ? u : '';
const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}` };
const valid = p => p && typeof p.name === 'string' && p.name && isFinite(p.lat) && isFinite(p.lng);

function renderFilters() {
  const D = [['all', 'All days'], ['27', 'Sun 27'], ['28', 'Mon 28'], ['29', 'Tue 29'], ['none', 'Undecided']];
  const F = [['all', 'All'], ['food', 'All food'], ['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['sweets', 'Sweets'], ['place', 'Places']];
  const days = D.map(([v, n]) => {
    const c = pins.filter(p => v === 'all' || (p.day || '') === dayKey(v)).length;
    return `<button class="chip" data-d="${v}" aria-pressed="${dayF === v}">${n} · ${c}</button>`;
  }).join('');
  const types = F.map(([v, n]) => {
    const inDay = pins.filter(dayOk);
    const c = v === 'all' ? inDay.length : v === 'food' ? inDay.filter(p => p.type !== 'place').length : inDay.filter(p => p.type === v).length;
    return `<button class="chip" data-f="${v}" aria-pressed="${filter === v}">${n} ${c}</button>`;
  }).join('');
  $('filters').innerHTML = `<div class="chiprow" role="group" aria-label="Day">${days}</div><div class="chiprow" role="group" aria-label="Type">${types}</div>`;
}
$('filters').onclick = e => {
  const d = e.target.closest('[data-d]');
  if (d) { dayF = d.dataset.d; if (sel && !shown(pins.find(p => p.id === sel) || {})) sel = null; render(); fitShown(); return }
  const b = e.target.closest('[data-f]'); if (!b) return; filter = b.dataset.f; render();
};
function fitShown() {
  const ll = pins.filter(shown).map(p => [p.lat, p.lng]);
  const anim = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (ll.length > 1) map.flyToBounds(ll, { padding: [60, 60], maxZoom: 15, duration: anim ? 0.6 : 0 });
  else if (ll.length === 1) map.flyTo(ll[0], 15, { duration: anim ? 0.6 : 0 });
}

function renderMarkers() {
  const want = new Set(pins.filter(shown).map(p => p.id));
  for (const [id, m] of markers) if (!want.has(id)) { m.remove(); markers.delete(id) }
  for (const p of pins) {
    if (!want.has(p.id)) continue;
    const key = [p.type, p.lat, p.lng, p.id === sel].join('|');
    let m = markers.get(p.id);
    if (m && m._key === key) { m.setTooltipContent(esc(p.name)); continue }
    if (!m) {
      m = L.marker([p.lat, p.lng], { icon: icon(p, p.id === sel), keyboard: true, title: p.name, riseOnHover: true }).addTo(map);
      m.on('click', () => { if (!placing) select(p.id, false) });
      m.bindTooltip(esc(p.name), { direction: 'top', offset: [0, -34] });
      markers.set(p.id, m);
    } else { m.setLatLng([p.lat, p.lng]); m.setIcon(icon(p, p.id === sel)) }
    m.setZIndexOffset(p.id === sel ? 1000 : 0);
    m._key = key;
  }
}

function item(p) {
  const T = TYPES[p.type] || TYPES.place, v = p.votes || [], on = v.includes(myId);
  return `<li class="item${p.id === sel ? ' sel' : ''}" data-id="${esc(p.id)}"><i class="dot t-${esc(p.type)}"></i><div><b>${esc(p.name)}</b><small>${T.n}${p.time ? ' · ' + fmtTime(p.time) : ''} · ${esc(who(p))}</small>${p.notes ? `<small>${esc(p.notes)}</small>` : ''}</div><button class="vote${on ? ' on' : ''}" data-vote="${esc(p.id)}" aria-pressed="${on}" aria-label="Plus one ${esc(p.name)}">+1${v.length ? ' · ' + v.length : ''}</button></li>`;
}

function renderList() {
  $('days').innerHTML = DAYS.filter(([d]) => dayF === 'all' || d === dayKey(dayF)).map(([d, n]) => {
    const all = pins.filter(p => (p.day || '') === d);
    const list = all.filter(typeOk).sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || (b.votes?.length || 0) - (a.votes?.length || 0));
    if (d === '' && !all.length && dayF === 'all') return '';
    const np = all.filter(p => p.type === 'place').length;
    const slots = d ? `<div class="slots">${['breakfast', 'lunch', 'dinner', 'sweets'].map(t => { const c = all.filter(p => p.type === t).length, ok = c > 0; return `<span class="slot ${t}${ok ? ' ok' : ''}">${TYPES[t].n} ${c}</span>` }).join('')}<span class="slot${np ? ' ok' : ''}">Places ${np}</span></div>` : '';
    return `<section class="day${d ? "" : " undecided"}"><h2>${n}</h2>${slots}<ul>${list.map(item).join('') || `<li class="empty">${loaded ? 'Nothing here yet. Add a pin and pick this day.' : ''}</li>`}</ul></section>`;
  }).join('');
}

function renderDetail() {
  const p = pins.find(x => x.id === sel), el = $('detail');
  if (!p) { el.className = ''; el.innerHTML = ''; return }
  const T = TYPES[p.type] || TYPES.place, v = p.votes || [], on = v.includes(myId), day = (DAYS.find(x => x[0] === (p.day || '')) || DAYS[3])[1], lk = safeLink(p.link);
  el.className = 'on';
  el.innerHTML = `<h3><i class="dot t-${esc(p.type)}"></i>${esc(p.name)}</h3><div class="meta">${T.n} · ${esc(day)}${p.time ? ' · ' + fmtTime(p.time) : ''} · ${esc(who(p))}</div>${p.notes ? `<p class="notes">${esc(p.notes)}</p>` : ''}
  <div class="row"><button class="btn${on ? ' voted' : ''}" data-vote="${esc(p.id)}">+1${v.length ? ' · ' + v.length : ''}</button><button class="btn" data-edit="${esc(p.id)}">Edit</button><a class="btn" href="${esc(gmaps(p))}" target="_blank" rel="noopener">Google Maps</a>${lk ? `<a class="btn" href="${esc(lk)}" target="_blank" rel="noopener">Link</a>` : ''}<button class="btn del" data-del="${esc(p.id)}">Delete</button><button class="btn x" data-close aria-label="Close">✕</button></div>`;
}

function renderStatus() {
  const s = $('status');
  if (!loaded) return;
  if (!pins.length) {
    s.textContent = 'No pins yet. Search for a place or tap “+ Drop pin” to start.';
  } else s.innerHTML = SHARED ? '' : 'Demo mode: pins are saved in this browser only. Add the Firebase config to share them.';
}

function render() { renderFilters(); renderMarkers(); renderList(); renderDetail(); renderStatus() }

function select(id, center = true) {
  sel = id; render();
  const p = pins.find(x => x.id === id);
  if (p && center) map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 15), { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.6 });
  if (id && !center) document.querySelector(`li.item[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('click', e => {
  const v = e.target.closest('[data-vote]'); if (v) { e.stopPropagation(); return vote(v.dataset.vote) }
  const ed = e.target.closest('[data-edit]'); if (ed) return openForm(pins.find(p => p.id === ed.dataset.edit));
  if (e.target.closest('[data-close]')) return select(null);
  const dl = e.target.closest('[data-del]'); if (dl) return delPin(dl);
  const li = e.target.closest('li.item');
  if (li) { select(li.dataset.id); if (innerWidth <= 860) $('mapwrap').scrollIntoView({ behavior: 'smooth' }) }
});

// ---------- add / place ----------
function setPlacing(v) {
  placing = v; $('mapwrap').classList.toggle('adding', !!v);
  $('add').setAttribute('aria-pressed', !!v); $('add').textContent = v ? 'Cancel' : '+ Drop pin';
  $('hint').textContent = v === 'move' ? 'Tap the new spot' : 'Tap the map where it is';
}
$('add').onclick = () => {
  if (placing) { const m = placing; setPlacing(null); if (m === 'move' && draft) openForm(null, draft) }
  else { draft = null; select(null); setPlacing('new') }
};
map.on('click', e => {
  if (!placing) { if (sel) select(null); return }
  const { lat, lng } = e.latlng, mode = placing; setPlacing(null);
  if (mode === 'move' && draft) { draft.lat = lat; draft.lng = lng; openForm(null, draft) }
  else openForm(null, { lat, lng, type: filter in TYPES ? filter : '', day: ['27', '28', '29'].includes(dayF) ? dayF : '' });
});

// ---------- search (OpenStreetMap Nominatim; one request per search, never per keystroke) ----------
let lastSearch = 0, missed = ''; // missed: a name that had no match, reused when its address is searched next
const row = html => `<li><small style="padding:8px 10px">${html}</small></li>`;
const hitName = x => x.address1 || x.name || x.display_name.split(',')[0];
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const NTH = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];
// Splits "Name, 271 5th Ave, ..." and tidies an address into a form the map data understands.
function parseQuery(q) {
  const m = q.match(/^([^\d,][^,]*),\s*(\d.+)$/);
  let text = m ? m[2] : q;
  const num = (text.match(/^(\d+(?:-\d+)?)\s+\S/) || [])[1];
  if (num) text = text
    .replace(/,?\s*(#\s*\w+|\b(ground|lower|\d+(st|nd|rd|th))\s+(floor|fl|level)\b\.?|\b(suite|ste|unit|apt|floor|fl)\b\.?\s*#?\w+)/gi, '')
    .replace(/\b(\w+)(?=\s+(ave|avenue|st|street)\b)/gi, w => NTH[ORD.indexOf(w.toLowerCase())] || w);
  return { text, num, name: m ? m[1].trim() : '', zip: (text.match(/\b1[01]\d{3}\b(?!\s+\w+\s+(st|ave))/) || [])[0] };
}
// For an address search: the exact address first, then businesses in that building. Null if it isn't an address.
function addressHits(list, { num, zip }, q) {
  const same = list.filter(x => num && x.address?.house_number === num && x.address.road);
  if (!same.length || (list[0].name && q.toLowerCase().startsWith(list[0].name.toLowerCase()))) return null;
  const inZip = same.filter(x => x.address.postcode === zip), pool = inZip.length ? inZip : same;
  const area = x => x.address.neighbourhood || x.address.quarter || x.address.suburb || '';
  const seen = new Set(), out = [];
  for (const x of pool) {
    const key = x.address.road + (inZip.length ? '' : x.address.postcode);
    if (seen.has(key)) continue; seen.add(key);
    out.push({ lat: x.lat, lon: x.lon, address1: `${num} ${x.address.road}`, sub: [area(x), x.address.city_district || x.address.borough || x.address.suburb, x.address.postcode].filter((v, i, a) => v && a.indexOf(v) === i).join(', ') });
  }
  return [...out, ...pool.filter(x => x.name).map(x => ({ ...x, sub: `Business at ${num} ${x.address.road}` }))];
}
const inNYC = (lat, lng) => lat > 40.49 && lat < 40.92 && lng > -74.26 && lng < -73.68;
// A full Google Maps link carries the place's name and coordinates.
function fromGoogleLink(q) {
  let u; try { u = new URL(q) } catch { return null }
  if (!/(^|\.)google\.[a-z.]+$/.test(u.hostname) || !u.pathname.startsWith('/maps')) return null;
  const m = q.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/) || q.match(/@(-?[\d.]+),(-?[\d.]+)/);
  if (!m) return null;
  let name = (u.pathname.match(/\/place\/([^/]+)/) || [])[1] || '';
  try { name = decodeURIComponent(name.replace(/\+/g, ' ')) } catch { }
  return { lat: +m[1], lng: +m[2], name };
}
function newPinAt(lat, lng, name) {
  $('results').hidden = true; missed = ''; map.flyTo([lat, lng], 16, { duration: 0.5 });
  openForm(null, { lat, lng, name: name.slice(0, 80), type: filter in TYPES ? filter : '', day: ['27', '28', '29'].includes(dayF) ? dayF : '' });
}
$('search').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('q').value.trim(), out = $('results'); if (!q) return;
  if (/^https?:\/\//i.test(q)) {
    const g = fromGoogleLink(q);
    if (g && inNYC(g.lat, g.lng)) { $('q').value = ''; return newPinAt(g.lat, g.lng, g.name || missed) }
    out.hidden = false;
    out.innerHTML = row(g ? 'That link is outside NYC.' : 'That link has no location in it. Open it in a browser and copy the long link, or paste the address instead.');
    return;
  }
  const pq = parseQuery(q);
  const wait = 1100 - (Date.now() - lastSearch); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastSearch = Date.now();
  out.hidden = false; out.innerHTML = '<li><small style="padding:8px 10px">Searching…</small></li>';
  try {
    const u = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&bounded=1&viewbox=-74.26,40.92,-73.68,40.49&q=' + encodeURIComponent(pq.text);
    const r = await fetch(u, { headers: { 'Accept-Language': 'en' } });
    const found = (await r.json()).filter(x => isFinite(+x.lat) && isFinite(+x.lon));
    const list = addressHits(found, pq, pq.text) || found;
    if (pq.name) missed = pq.name; else if (list.length && !pq.num) missed = '';
    search.hits = list;
    out.innerHTML = list.length ? list.map((x, i) => { const nm = hitName(x); return `<li><button type="button" data-hit="${i}"><b>${esc(nm)}</b><small>${esc(x.sub ?? x.display_name.split(',').slice(1, 4).join(','))}</small></button></li>` }).join('')
      : row(`“${esc(q)}” isn't in the free map data. New places often aren't.<br><a href="https://www.google.com/maps/search/?api=1&query=${esc(encodeURIComponent(q + ' New York'))}" target="_blank" rel="noopener">Find it on Google Maps</a>, then paste its address or link here.`);
    if (!list.length && !pq.num) missed = pq.name || q;
  } catch { out.innerHTML = '<li><small style="padding:8px 10px">Search is unavailable right now. Drop the pin by hand instead.</small></li>' }
});
const search = {};
$('results').addEventListener('click', e => {
  const b = e.target.closest('[data-hit]'); if (!b) return;
  const x = search.hits[+b.dataset.hit];
  newPinAt(+x.lat, +x.lon, x.address1 ? missed : hitName(x));
});
document.addEventListener('click', e => { if (!e.target.closest('#search')) $('results').hidden = true });
$('q').addEventListener('keydown', e => { if (e.key === 'Escape') $('results').hidden = true });

// ---------- form ----------
const dlg = $('dlg');
function openForm(p, d) {
  draft = d ? { ...d } : { id: p.id, ...Object.fromEntries(FIELDS.map(f => [f, p[f] ?? ''])) };
  $('ftitle').textContent = draft.id ? 'Edit pin' : 'New pin';
  $('fname').value = draft.name || ''; for (const t in TYPES) $('ty-' + t).checked = draft.type === t;
  $('fday').value = draft.day || ''; $('ftime').value = draft.time || ''; $('fnotes').value = draft.notes || ''; $('flink').value = draft.link || '';
  $('floc').textContent = `Pinned at ${(+draft.lat).toFixed(4)}, ${(+draft.lng).toFixed(4)}`;
  $('fdel').style.display = draft.id ? '' : 'none';
  if (!dlg.open) dlg.showModal(); $('fname').focus();
}
function readForm() {
  Object.assign(draft, { name: $('fname').value.trim(), type: (document.querySelector('[name=type]:checked') || {}).value || '', day: $('fday').value, time: $('ftime').value, notes: $('fnotes').value.trim(), link: $('flink').value.trim() });
}
dlg.addEventListener('input', () => { if (draft) readForm() });
$('fcancel').onclick = () => { draft = null; dlg.close() };
$('fmove').onclick = () => { readForm(); setPlacing('move'); dlg.close(); if (innerWidth <= 860) $('mapwrap').scrollIntoView({ behavior: 'smooth' }) };
$('f').addEventListener('submit', async e => {
  e.preventDefault(); readForm();
  if (!draft.name) { toast('Add a name'); return $('fname').focus() }
  // A half-filled time (e.g. only the hour) reads as blank; time is optional, so save without it.
  const halfTime = $('ftime').validity.badInput;
  if (halfTime) { $('ftime').value = ''; draft.time = '' }
  if (!draft.type) return toast('Pick breakfast, lunch, dinner or place');
  if (draft.link && !safeLink(draft.link)) return toast('Links need to start with https://');
  if (!api) return toast('Still connecting… try again in a moment');
  const data = { name: draft.name, type: draft.type, day: draft.day, time: draft.time, notes: draft.notes, link: draft.link, lat: +(+draft.lat).toFixed(6), lng: +(+draft.lng).toFixed(6) };
  $('fsave').disabled = true;
  try {
    if (draft.id) { await api.update(draft.id, data); sel = draft.id }
    else {
      if (!myName) await askName();
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      await api.create(id, { ...data, by: myName, created: Date.now(), votes: [] }); sel = id;
    }
    draft = null; dlg.close(); render();
    if (halfTime) toast('Saved without a time. Fill in the hour and minutes to add one.');
  } catch (err) { toast('Could not save: ' + (err?.message || 'unknown error')) }
  finally { $('fsave').disabled = false }
});
$('fdel').onclick = async () => {
  const id = draft?.id, b = $('fdel'); if (!id) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Delete' }, 3000); return }
  try { await api.remove(id); draft = null; dlg.close(); sel = null; render(); toast('Pin deleted') } catch (err) { toast('Could not delete: ' + (err?.message || 'unknown error')) }
};

async function delPin(b) {
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = 'Delete' } }, 3000); return }
  const id = b.dataset.del, p = pins.find(x => x.id === id);
  try { await api.remove(id); if (sel === id) sel = null; render(); toast(`Deleted ${p ? p.name : 'pin'}`) } catch (err) { toast('Could not delete: ' + (err?.message || 'unknown error')) }
}

async function vote(id) {
  const p = pins.find(x => x.id === id); if (!p || !api) return;
  const on = !(p.votes || []).includes(myId);
  p.votes = on ? [...(p.votes || []), myId] : (p.votes || []).filter(x => x !== myId); render();
  try { await api.vote(id, on) } catch { toast('Could not save your +1') }
}

// ---------- name ----------
const ndlg = $('namedlg');
function showName() { $('whoami').textContent = myName || 'set your name' }
function askName() {
  return new Promise(res => {
    $('nname').value = myName; ndlg.showModal(); $('nname').focus();
    ndlg.addEventListener('close', () => res(), { once: true });
  });
}
$('nf').addEventListener('submit', e => { e.preventDefault(); const n = $('nname').value.trim(); if (!n) return; myName = n.slice(0, 30); store.set('nyc-name', myName); showName(); ndlg.close() });
$('nskip').onclick = () => ndlg.close();
$('whoami').onclick = askName;
showName();

// ---------- start ----------
render();
const timer = setTimeout(() => { if (!loaded) $('status').textContent = 'Still connecting… pins will appear when the shared map loads.' }, 10000);
try {
  api = SHARED ? await firebaseApi() : demoApi();
  api.subscribe(list => {
    clearTimeout(timer); loaded = true;
    pins = list.filter(valid);
    if (sel && !pins.some(p => p.id === sel)) sel = null;
    render();
  }, err => { clearTimeout(timer); $('status').textContent = 'Could not load pins: ' + (err?.message || 'unknown error') });
} catch (err) {
  clearTimeout(timer); $('status').textContent = 'Could not connect to the shared map. Check your connection and reload.';
}
