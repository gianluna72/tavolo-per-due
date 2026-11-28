/* Tavolo per Due: app di coppia per trovare, salvare e valutare ristoranti e bar. */
(() => {
'use strict';

/* ---------- utilità ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }
};
const enc = encodeURIComponent;
const fmt1 = n => n == null || isNaN(n) ? '–' : (Math.round(n * 10) / 10).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const avg = a => { const v = a.filter(x => typeof x === 'number' && !isNaN(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
let toastT;
function toast(msg, ms = 2600) {
  const t = $('#map-status'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => t.hidden = true, ms);
}

/* ---------- configurazione ---------- */
const LOCAL_CFG = LS.get('rist.cfg', {});
const CFG = Object.assign({}, window.APP_CONFIG || {});
for (const k of ['supabaseUrl', 'supabaseAnonKey', 'googleApiKey']) if (LOCAL_CFG[k]) CFG[k] = LOCAL_CFG[k];
const PERSONE = (CFG.persone || [{ id: 'lui', nome: 'Lui', colore: '#1f4fd1' }, { id: 'lei', nome: 'Lei', colore: '#b8326a' }])
  .map(p => ({ ...p, nome: (LOCAL_CFG.nomi || {})[p.id] || p.nome }));
const nomeDi = id => (PERSONE.find(p => p.id === id) || {}).nome || id;
let ME = LS.get('rist.me', null);
const GKEY = () => CFG.googleApiKey || '';

const CATS = [['cibo', 'Cibo'], ['servizio', 'Servizio'], ['atmosfera', 'Atmosfera'], ['qualita_prezzo', 'Qualità/prezzo']];
const TIPI = [
  ['ristorante', 'Ristorante'], ['pizzeria', 'Pizzeria'], ['pesce', 'Pesce'], ['sushi', 'Sushi e asiatico'],
  ['carne', 'Carne e braceria'], ['bar', 'Bar e caffè'], ['pub', 'Pub e birreria'], ['vino', 'Vino e cocktail'],
  ['dolci', 'Gelati e dolci'], ['street', 'Street food'], ['veg', 'Vegetariano']
];
const tipoLabel = t => (TIPI.find(x => x[0] === t) || [, 'Locale'])[1];
const PREZZI = ['€', '€€', '€€€', '€€€€'];

/* ---------- orari ---------- */
// Formato interno: { periods: [{s, e}] in minuti della settimana (domenica 00:00 = 0), testo }
const WEEK = 7 * 1440;
function isOpenAt(orari, date) {
  if (!orari || !Array.isArray(orari.periods) || !orari.periods.length) return null;
  const t = date.getDay() * 1440 + date.getHours() * 60 + date.getMinutes();
  return orari.periods.some(p => (t >= p.s && t < p.e) || (t + WEEK >= p.s && t + WEEK < p.e));
}
function fromGoogleHours(h) {
  if (!h || !h.periods) return null;
  const periods = [];
  for (const p of h.periods) {
    if (!p.open) continue;
    if (!p.close) { periods.push({ s: 0, e: WEEK }); continue; }
    const s = p.open.day * 1440 + (p.open.hour || 0) * 60 + (p.open.minute || 0);
    let e = p.close.day * 1440 + (p.close.hour || 0) * 60 + (p.close.minute || 0);
    if (e <= s) e += WEEK;
    periods.push({ s, e });
  }
  return { periods, testo: (h.weekdayDescriptions || []).join('\n') };
}
const OSM_DAYS = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
const OSM_ORDER = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
function fromOsmHours(raw) {
  if (!raw) return null;
  const testo = raw;
  try {
    if (raw.trim() === '24/7') return { periods: [{ s: 0, e: WEEK }], testo: 'Sempre aperto' };
    const byDay = {};
    for (let rule of raw.split(';')) {
      rule = rule.trim(); if (!rule) continue;
      const m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)(?:\s*-\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?\s*,?\s*)+)(.*)$/);
      let days = [0, 1, 2, 3, 4, 5, 6], rest = rule;
      if (m) {
        days = []; rest = m[2].trim();
        for (const part of m[1].split(',')) {
          const [a, b] = part.trim().split(/\s*-\s*/);
          if (a === 'PH' || !a) continue;
          if (b) { let i = OSM_ORDER.indexOf(a); const j = OSM_ORDER.indexOf(b); if (i < 0 || j < 0) return { periods: [], testo }; for (let k = 0; k < 7; k++) { days.push(OSM_DAYS[OSM_ORDER[i]]); if (i === j) break; i = (i + 1) % 7; } }
          else if (a in OSM_DAYS) days.push(OSM_DAYS[a]);
        }
      } else if (/[A-Za-z]/.test(rule.replace(/off|closed/gi, ''))) return { periods: [], testo };
      if (/^(off|closed)$/i.test(rest)) { days.forEach(d => byDay[d] = []); continue; }
      const times = [...rest.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\+?/g)];
      if (!times.length) return { periods: [], testo };
      days.forEach(d => byDay[d] = times.map(t => [(+t[1]) * 60 + (+t[2]), (+t[3]) * 60 + (+t[4])]));
    }
    const periods = [];
    for (const d in byDay) for (const [o, c] of byDay[d]) {
      const s = d * 1440 + o; let e = d * 1440 + c; if (e <= s) e += 1440; periods.push({ s, e });
    }
    return { periods, testo };
  } catch { return { periods: [], testo }; }
}

/* ---------- tipi di locale ---------- */
function tipoFromOsm(t) {
  const c = (t.cuisine || '').toLowerCase(), a = t.amenity;
  if (a === 'ice_cream' || /ice_cream|gelato|pastry|cake|dessert/.test(c)) return 'dolci';
  if (a === 'pub' || a === 'biergarten' || /beer/.test(c)) return 'pub';
  if (a === 'bar') return /wine|cocktail/.test(c + (t['drink:wine'] || '')) ? 'vino' : 'bar';
  if (a === 'cafe') return 'bar';
  if (a === 'fast_food') return /pizza/.test(c) ? 'pizzeria' : /sushi|japanese/.test(c) ? 'sushi' : 'street';
  if (/pizza/.test(c)) return 'pizzeria';
  if (/seafood|fish/.test(c)) return 'pesce';
  if (/sushi|japanese|chinese|asian|thai|korean|vietnamese|poke|ramen|indian/.test(c)) return 'sushi';
  if (/steak|grill|barbecue|meat|bbq/.test(c)) return 'carne';
  if (/vegan|vegetarian/.test(c)) return 'veg';
  if (/burger|kebab|sandwich|panini|focaccia/.test(c)) return 'street';
  return 'ristorante';
}
function tipoFromGoogle(types = []) {
  const s = types.join(' ');
  if (/ice_cream|dessert|bakery|confectionery|pastry/.test(s)) return 'dolci';
  if (/pizza/.test(s)) return 'pizzeria';
  if (/seafood/.test(s)) return 'pesce';
  if (/sushi|japanese|chinese|asian|thai|korean|vietnamese|ramen|indian/.test(s)) return 'sushi';
  if (/steak|barbecue/.test(s)) return 'carne';
  if (/vegan|vegetarian/.test(s)) return 'veg';
  if (/wine_bar|cocktail/.test(s)) return 'vino';
  if (/\bpub\b|brewery|beer/.test(s)) return 'pub';
  if (/fast_food|sandwich|hamburger|kebab|meal_takeaway/.test(s)) return 'street';
  if (/\brestaurant\b|_restaurant/.test(s)) return 'ristorante';
  if (/\bbar\b|cafe|coffee/.test(s)) return 'bar';
  return 'ristorante';
}
const FOOD_RE = /restaurant|bar|cafe|coffee|food|bakery|pub|ice_cream|dessert|brewery|meal|pizza/;

/* ---------- stato ---------- */
const S = {
  places: {},      // id -> locale salvato (condiviso)
  ratings: {},     // place_id -> { persona -> valutazione }
  photos: {},      // place_id -> [foto]
  results: new Map(), // risultati di ricerca (non salvati)
  mode: 'tutti',
  listTab: 'da_provare',
  filters: LS.get('rist.filters', { tipi: [], prezzi: [], aperto: '', quando: '', votoMin: 0 }),
  userPos: null,
  details: {}      // cache dettagli Google
};

function personScore(r) { return r ? avg(CATS.map(c => r[c[0]])) : null; }
function coupleScore(pid) {
  const rs = S.ratings[pid] || {};
  return avg(PERSONE.map(p => personScore(rs[p.id])));
}
function torneremmo(pid) {
  const rs = S.ratings[pid] || {};
  const v = PERSONE.map(p => rs[p.id] && rs[p.id].torneremmo).filter(x => x === true || x === false);
  if (!v.length) return null;
  const yes = v.filter(Boolean).length;
  return yes === v.length ? 'Sì' : yes === 0 ? 'No' : 'Forse';
}
const getPlace = id => S.places[id] || S.results.get(id);

/* ---------- archivio: locale o Supabase ---------- */
const PLACE_COLS = ['id', 'google_id', 'nome', 'lat', 'lng', 'indirizzo', 'citta', 'tipo', 'cucina', 'prezzo', 'telefono', 'sito', 'maps_url', 'google_rating', 'google_count', 'orari', 'fonte', 'stato', 'priorita', 'note', 'consigliato_da', 'aggiunto_da', 'creato_il', 'proposto_da'];
const RATING_COLS = ['place_id', 'persona', 'cibo', 'servizio', 'atmosfera', 'qualita_prezzo', 'commento', 'torneremmo', 'data_visita'];
const pick = (o, cols) => Object.fromEntries(cols.filter(c => o[c] !== undefined).map(c => [c, o[c]]));

class LocalStore {
  constructor() { this.kind = 'local'; }
  async load() {
    const d = LS.get('rist.data', { places: {}, ratings: {}, photos: {} });
    S.places = d.places || {}; S.ratings = d.ratings || {}; S.photos = d.photos || {};
  }
  persist() { if (!LS.set('rist.data', { places: S.places, ratings: S.ratings, photos: S.photos })) toast('Memoria del telefono piena: collega il cloud per salvare le foto', 4000); }
  async upsertPlace(p) { S.places[p.id] = pick(p, PLACE_COLS); this.persist(); }
  async deletePlace(id) { delete S.places[id]; delete S.ratings[id]; delete S.photos[id]; this.persist(); }
  async upsertRating(r) { (S.ratings[r.place_id] ||= {})[r.persona] = pick(r, RATING_COLS); this.persist(); }
  async addPhoto(pid, blob) {
    const url = await blobToDataUrl(await resizeImage(blob, 900, .72));
    (S.photos[pid] ||= []).push({ id: uid(), place_id: pid, persona: ME, data: url, creato_il: new Date().toISOString() });
    this.persist();
  }
  async deletePhoto(ph) { S.photos[ph.place_id] = (S.photos[ph.place_id] || []).filter(x => x.id !== ph.id); this.persist(); }
  async photoUrl(ph) { return ph.data; }
}

class SupaStore {
  constructor(url, key) { this.kind = 'cloud'; this.sb = window.supabase.createClient(url, key); this.urls = {}; }
  async session() { const { data } = await this.sb.auth.getSession(); return data.session; }
  async load() {
    const [a, b, c] = await Promise.all([
      this.sb.from('places').select('*'), this.sb.from('valutazioni').select('*'), this.sb.from('foto').select('*')
    ]);
    const err = a.error || b.error || c.error; if (err) throw err;
    S.places = {}; S.ratings = {}; S.photos = {};
    a.data.forEach(p => S.places[p.id] = p);
    b.data.forEach(r => (S.ratings[r.place_id] ||= {})[r.persona] = r);
    c.data.forEach(f => (S.photos[f.place_id] ||= []).push(f));
  }
  subscribe(onChange) {
    this.sb.channel('coppia').on('postgres_changes', { event: '*', schema: 'public' }, ev => {
      const n = ev.new || {}, o = ev.old || {}, del = ev.eventType === 'DELETE';
      if (ev.table === 'places') { if (del) delete S.places[o.id]; else S.places[n.id] = n; }
      if (ev.table === 'valutazioni') {
        if (del) { if (S.ratings[o.place_id]) delete S.ratings[o.place_id][o.persona]; }
        else (S.ratings[n.place_id] ||= {})[n.persona] = n;
      }
      if (ev.table === 'foto') {
        if (del) { for (const k in S.photos) S.photos[k] = S.photos[k].filter(f => f.id !== o.id); }
        else { const arr = (S.photos[n.place_id] ||= []); if (!arr.some(f => f.id === n.id)) arr.push(n); }
      }
      onChange(ev.table, del ? o : n);
    }).subscribe();
  }
  async q(p) { const { error } = await p; if (error) { toast('Errore cloud: ' + error.message, 4000); throw error; } }
  async upsertPlace(p) { const row = pick(p, PLACE_COLS); S.places[p.id] = row; await this.q(this.sb.from('places').upsert(row)); }
  async deletePlace(id) { delete S.places[id]; delete S.ratings[id]; delete S.photos[id]; await this.q(this.sb.from('places').delete().eq('id', id)); }
  async upsertRating(r) { const row = pick(r, RATING_COLS); (S.ratings[r.place_id] ||= {})[r.persona] = row; await this.q(this.sb.from('valutazioni').upsert(row)); }
  async addPhoto(pid, blob) {
    const small = await resizeImage(blob, 1600, .82);
    const path = `${pid.replace(/[^a-z0-9]/gi, '_')}/${uid()}.jpg`;
    const up = await this.sb.storage.from('foto').upload(path, small, { contentType: 'image/jpeg' });
    if (up.error) { toast('Foto non caricata: ' + up.error.message, 4000); return; }
    const row = { id: uid(), place_id: pid, path, persona: ME };
    (S.photos[pid] ||= []).push(row);
    await this.q(this.sb.from('foto').insert(row));
  }
  async deletePhoto(ph) {
    S.photos[ph.place_id] = (S.photos[ph.place_id] || []).filter(x => x.id !== ph.id);
    await this.sb.storage.from('foto').remove([ph.path]);
    await this.q(this.sb.from('foto').delete().eq('id', ph.id));
  }
  async photoUrl(ph) {
    if (this.urls[ph.path]) return this.urls[ph.path];
    const { data } = await this.sb.storage.from('foto').createSignedUrl(ph.path, 3600 * 24);
    return (this.urls[ph.path] = data && data.signedUrl);
  }
}

function resizeImage(file, max, q) {
  return new Promise((res, rej) => {
    const img = new Image(); const u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
      c.toBlob(b => b ? res(b) : rej(new Error('img')), 'image/jpeg', q);
    };
    img.onerror = rej; img.src = u;
  });
}
const blobToDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });

let store = null;
let authNeeded = false;

/* ---------- mappa ---------- */
let map, layer, baseLayers = [];
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
const ESRI_ATTR = 'Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const MAP_STYLES = [
  { id: 'google', nome: 'Google Maps', desc: 'come l\'app Google Maps, con metro, treni e bus', google: 'roadmap', transit: true },
  { id: 'google-sat', nome: 'Google satellite', desc: 'foto aeree di Google con strade e nomi', google: 'hybrid' },
  { id: 'classica', nome: 'Classica', desc: 'OpenStreetMap, ricca di dettagli', layers: [['https://tile.openstreetmap.org/{z}/{x}/{y}.png', OSM_ATTR, 19]] },
  { id: 'strade', nome: 'Stile Google', desc: 'strade e colori simili a Google Maps', layers: [[ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', ESRI_ATTR, 19]] },
  { id: 'chiara', nome: 'Chiara', desc: 'grigio tenue, i locali risaltano', layers: [[ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', ESRI_ATTR, 16], [ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', '', 16]] },
  { id: 'scura', nome: 'Scura', desc: 'per la sera', layers: [[ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', ESRI_ATTR, 16], [ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', '', 16]] },
  { id: 'satellite', nome: 'Satellite', desc: 'foto aeree con i nomi dei luoghi', layers: [[ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Tiles &copy; Esri, Maxar, Earthstar Geographics', 19], [ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', '', 19]] },
  { id: 'umanitaria', nome: 'Colorata', desc: 'OpenStreetMap con colori vivaci', layers: [['https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', OSM_ATTR + ', tiles OSM France', 19]] }
];
let gmPromise = null, gmFailed = false;
function loadGoogleMaps() {
  if (window.google && google.maps && google.maps.Map) return Promise.resolve();
  if (gmPromise) return gmPromise;
  gmPromise = new Promise((res, rej) => {
    window.__gmReady = () => res();
    // Google chiama questa funzione se la chiave non può usare Maps JavaScript API
    window.gm_authFailure = () => {
      gmFailed = true;
      toast('La chiave Google non può ancora mostrare la mappa: attiva "Maps JavaScript API". Intanto uso la mappa classica.', 7000);
      setMapStyle('classica', false);
    };
    const sc = document.createElement('script');
    sc.src = `https://maps.googleapis.com/maps/api/js?key=${enc(GKEY())}&v=weekly&language=it&region=IT&loading=async&callback=__gmReady`;
    sc.async = true; sc.onerror = () => rej(new Error('Google Maps non raggiungibile'));
    document.head.appendChild(sc);
  });
  return gmPromise;
}
function setMapStyle(id, remember = true) {
  let st = MAP_STYLES.find(x => x.id === id) || MAP_STYLES.find(x => x.id === 'classica');
  if (st.google && (!GKEY() || gmFailed || !L.gridLayer.googleMutant)) st = MAP_STYLES.find(x => x.id === 'classica');
  baseLayers.forEach(l => map.removeLayer(l));
  if (st.google) {
    const g = L.gridLayer.googleMutant({ type: st.google, maxZoom: 21 });
    if (st.transit) g.addGoogleLayer('TransitLayer');
    baseLayers = [g.addTo(map)];
    loadGoogleMaps().catch(() => { gmFailed = true; toast('Google Maps non raggiungibile: uso la mappa classica', 4000); setMapStyle('classica', false); });
  } else {
    // oltre lo zoom nativo lo stile ingrandisce le tile invece di lasciare grigio
    baseLayers = st.layers.map(([url, attribution, maxNativeZoom]) => L.tileLayer(url, { attribution, maxNativeZoom, maxZoom: 20 }).addTo(map));
  }
  baseLayers.forEach(l => l.bringToBack());
  if (remember) LS.set('rist.mapstyle2', st.id);
  return st.id;
}
const currentStyle = () => LS.get('rist.mapstyle2', GKEY() ? 'google' : 'classica');
function initMap() {
  const last = LS.get('rist.view', null);
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView(last ? last.c : CFG.centro, last ? last.z : CFG.zoom);
  setMapStyle(currentStyle());
  layer = L.layerGroup().addTo(map);
  let moved = false;
  map.on('moveend', () => {
    const c = map.getCenter(); LS.set('rist.view', { c: [c.lat, c.lng], z: map.getZoom() });
    if (moved && S.mode === 'tutti') $('#btn-zona').hidden = false;
    moved = true;
  });
}
function pinIcon(p) {
  if (S.places[p.id]) {
    const tried = p.stato === 'provato'; const sc = coupleScore(p.id);
    return L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [4, 30], tooltipAnchor: [12, -18],
      html: `<div class="pin ${tried ? 'provato' : 'salvato'}"><span>${tried ? (sc != null ? fmt1(sc) : '✓') : '♥'}</span></div>` });
  }
  return L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8], tooltipAnchor: [8, 0], html: `<div class="dot ${p.fonte === 'google' ? 'google' : ''}"></div>` });
}
function visiblePlaces() {
  const saved = Object.values(S.places);
  let list;
  if (S.mode === 'salvati') list = saved;
  else if (S.mode === 'provati') list = saved.filter(p => p.stato === 'provato');
  else list = [...saved, ...[...S.results.values()].filter(p => !S.places[p.id])];
  return list.filter(passesFilters);
}
function renderMap() {
  if (!map) return;
  layer.clearLayers();
  for (const p of visiblePlaces()) {
    if (p.lat == null || p.lng == null) continue;
    L.marker([p.lat, p.lng], { icon: pinIcon(p), zIndexOffset: S.places[p.id] ? 1000 : 0 })
      .bindTooltip(`<b>${esc(p.nome)}</b><br>${esc(genere(p))}${ratingText(p) ? ' · ' + esc(ratingText(p)) : ''}`, { direction: 'top' })
      .on('click', e => { L.DomEvent.stopPropagation(e); showPreview(p.id); }).addTo(layer);
  }
  const n = visiblePlaces().length; $('#elenco-n').textContent = n ? `(${n})` : '';
  if (!$('#risultati').hidden) renderResults();
}
const genere = p => [tipoLabel(p.tipo), p.cucina && p.cucina.toLowerCase() !== tipoLabel(p.tipo).toLowerCase() ? p.cucina : null, p.prezzo ? PREZZI[p.prezzo - 1] : null].filter(Boolean).join(', ');
function ratingText(p) {
  const sc = coupleScore(p.id);
  return [sc != null ? `Noi ${fmt1(sc)}` : null, p.google_rating != null ? `Google ${fmt1(p.google_rating)}★` : null].filter(Boolean).join(', ');
}
function ratingTags(p) {
  const sc = coupleScore(p.id), open = isOpenAt(p.orari, new Date());
  return [
    sc != null ? `<span class="tag noi">Noi ${fmt1(sc)}/5</span>` : '',
    p.google_rating != null ? `<span class="tag g">Google ${fmt1(p.google_rating)} ★ <span style="opacity:.7">(${(p.google_count || 0).toLocaleString('it-IT')})</span></span>` : '',
    S.places[p.id] ? `<span class="tag">${p.stato === 'provato' ? 'Provato' : 'Da provare'}</span>` : '',
    open === true ? '<span class="tag open">Aperto ora</span>' : open === false ? '<span class="tag closed">Chiuso ora</span>' : ''
  ].join('');
}
let previewId = null;
function showPreview(id) {
  const p = getPlace(id); if (!p) return;
  previewId = id;
  const el = $('#preview'), saved = !!S.places[id];
  el.innerHTML = `<div class="t">${esc(p.nome)}</div><button class="x" data-x aria-label="Chiudi">✕</button>
    <div class="s" style="grid-column:1/-1">${esc(genere(p))}${p.indirizzo ? ' · ' + esc(p.indirizzo) : ''}</div>
    <div class="r">${ratingTags(p) || '<span class="hint">Ancora nessun voto</span>'}</div>
    <div class="go">${saved ? '' : '<button class="ghost-btn" data-save>Salva</button>'}<button class="primary-btn" data-open>Apri scheda</button></div>`;
  el.hidden = false;
  el.onclick = async e => {
    if (e.target.closest('[data-x]')) { hidePreview(); return; }
    if (e.target.closest('[data-save]')) {
      await store.upsertPlace({ ...p, stato: 'da_provare', priorita: 2, aggiunto_da: ME, creato_il: new Date().toISOString() });
      toast('Aggiunto a "Da provare"'); renderAll(); showPreview(id); return;
    }
    hidePreview(); openDetail(id);
  };
}
function hidePreview() { $('#preview').hidden = true; previewId = null; }
function renderResults() {
  const sort = $('#rp-sort').value, c = map.getCenter();
  const list = visiblePlaces().filter(p => p.lat != null).map(p => ({ p, d: map.distance(c, [p.lat, p.lng]) / 1000, v: coupleScore(p.id) ?? p.google_rating ?? -1 }));
  if (sort === 'voto') list.sort((a, b) => b.v - a.v || a.d - b.d);
  else if (sort === 'nome') list.sort((a, b) => a.p.nome.localeCompare(b.p.nome, 'it'));
  else list.sort((a, b) => a.d - b.d);
  $('#rp-title').textContent = `${list.length} ${list.length === 1 ? 'locale' : 'locali'}`;
  $('#rp-list').innerHTML = list.length ? list.map(({ p, d }) => {
    const sc = coupleScore(p.id);
    const box = sc != null ? `<div class="score">${fmt1(sc)}<small>NOI</small></div>` : p.google_rating != null ? `<div class="score g">${fmt1(p.google_rating)}<small>GOOGLE</small></div>` : `<div class="score none">–</div>`;
    const open = isOpenAt(p.orari, new Date());
    const sub = [genere(p), d < 1 ? Math.round(d * 1000) + ' m' : fmt1(d) + ' km', open === true ? 'aperto ora' : open === false ? 'chiuso ora' : null].filter(Boolean).map(esc).join(', ');
    return `<button class="card" data-id="${esc(p.id)}"><div class="t">${S.places[p.id] ? (p.stato === 'provato' ? '✓ ' : '') : ''}${esc(p.nome)}</div>${box}<div class="s">${sub}</div></button>`;
  }).join('') : `<div class="empty"><b>Nessun locale in questa zona</b>Sposta la mappa e tocca "Cerca in questa zona", oppure togli qualche filtro.</div>`;
}

/* ---------- filtri ---------- */
function filterDate() {
  const f = S.filters;
  if (f.aperto === 'ora') return new Date();
  if (f.aperto === 'alle' && f.quando) return new Date(f.quando);
  return null;
}
function passesFilters(p) {
  const f = S.filters;
  if (f.tipi.length && !f.tipi.includes(p.tipo)) return false;
  if (f.prezzi.length && p.prezzo && !f.prezzi.includes(p.prezzo)) return false;
  const d = filterDate();
  if (d) { const o = isOpenAt(p.orari, d); if (o === false) return false; }
  if (f.votoMin) { const sc = coupleScore(p.id); if (sc == null || sc < f.votoMin) return false; }
  return true;
}
const filtersActive = () => { const f = S.filters; return !!(f.tipi.length || f.prezzi.length || f.aperto || f.votoMin); };
function renderFilterUI() {
  const f = S.filters;
  $('#f-tipi').innerHTML = TIPI.map(([k, l]) => `<button class="chip ${f.tipi.includes(k) ? 'on' : ''}" data-v="${k}">${l}</button>`).join('');
  $('#f-prezzo').innerHTML = PREZZI.map((l, i) => `<button class="chip ${f.prezzi.includes(i + 1) ? 'on' : ''}" data-v="${i + 1}">${l}</button>`).join('');
  $$('#f-aperto .chip').forEach(b => b.classList.toggle('on', b.dataset.v === f.aperto));
  $('#f-quando').hidden = f.aperto !== 'alle';
  if (!f.quando) { const d = new Date(); d.setHours(20, 30, 0, 0); f.quando = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }
  $('#f-quando').value = f.quando;
  $('#f-voto').innerHTML = [[0, 'Qualsiasi'], [3, '3+'], [3.5, '3,5+'], [4, '4+'], [4.5, '4,5+']]
    .map(([v, l]) => `<button class="chip ${f.votoMin === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('');
}
function bindFilters() {
  const open = () => { renderFilterUI(); $('#filtri').hidden = false; };
  $('#btn-filtri').onclick = open; $('#btn-filtri-2').onclick = open;
  $('#f-tipi').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; const a = S.filters.tipi; const i = a.indexOf(b.dataset.v); i < 0 ? a.push(b.dataset.v) : a.splice(i, 1); renderFilterUI(); };
  $('#f-prezzo').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; const v = +b.dataset.v, a = S.filters.prezzi; const i = a.indexOf(v); i < 0 ? a.push(v) : a.splice(i, 1); renderFilterUI(); };
  $('#f-aperto').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; S.filters.aperto = b.dataset.v; renderFilterUI(); };
  $('#f-quando').onchange = e => S.filters.quando = e.target.value;
  $('#f-voto').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; S.filters.votoMin = +b.dataset.v; renderFilterUI(); };
  $('#f-reset').onclick = () => { S.filters = { tipi: [], prezzi: [], aperto: '', quando: '', votoMin: 0 }; renderFilterUI(); };
  $('#f-ok').onclick = () => { $('#filtri').hidden = true; applyFilters(); };
  $('#filtri').onclick = e => { if (e.target.id === 'filtri') { $('#filtri').hidden = true; applyFilters(); } };
}
function applyFilters() {
  LS.set('rist.filters', S.filters);
  const on = filtersActive(); $('#filtri-badge').hidden = !on; $('#filtri-badge-2').hidden = !on;
  renderAll();
}

/* ---------- ricerca ---------- */
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function overpass(b) {
  const bb = `${b.getSouth()},${b.getWest()},${b.getNorth()},${b.getEast()}`;
  const q = `[out:json][timeout:25];(nwr["amenity"~"^(restaurant|bar|cafe|pub|fast_food|ice_cream|biergarten)$"]["name"](${bb}););out center tags 600;`;
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + enc(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      return j.elements.map(osmToPlace).filter(Boolean);
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
function osmToPlace(el) {
  const t = el.tags || {}; const lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
  if (lat == null || !t.name) return null;
  return {
    id: `osm:${el.type}/${el.id}`, fonte: 'osm', nome: t.name, lat, lng,
    indirizzo: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ') || null,
    citta: t['addr:city'] || null, tipo: tipoFromOsm(t), cucina: t.cuisine ? t.cuisine.replace(/_/g, ' ').replace(/;/g, ', ') : null,
    telefono: t.phone || t['contact:phone'] || null, sito: safeUrl(t.website || t['contact:website']) || null,
    orari: fromOsmHours(t.opening_hours), prezzo: null
  };
}
const G_FIELDS = 'places.id,places.displayName,places.location,places.formattedAddress,places.shortFormattedAddress,places.addressComponents,places.rating,places.userRatingCount,places.priceLevel,places.types,places.primaryTypeDisplayName,places.regularOpeningHours,places.googleMapsUri,places.nationalPhoneNumber,places.websiteUri,places.photos';
const PRICE = { PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
async function gFetch(path, body, fields) {
  const r = await fetch('https://places.googleapis.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': GKEY(), 'X-Goog-FieldMask': fields },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || 'Google ' + r.status);
  return j;
}
function gToPlace(g) {
  const comp = g.addressComponents || [];
  const city = (comp.find(c => (c.types || []).includes('locality')) || {}).longText || null;
  return {
    id: 'g:' + g.id, google_id: g.id, fonte: 'google', nome: g.displayName?.text || 'Senza nome',
    lat: g.location?.latitude, lng: g.location?.longitude,
    indirizzo: g.shortFormattedAddress || g.formattedAddress || null, citta: city,
    tipo: tipoFromGoogle(g.types), cucina: g.primaryTypeDisplayName?.text || null,
    prezzo: PRICE[g.priceLevel] || null, google_rating: g.rating ?? null, google_count: g.userRatingCount ?? null,
    telefono: g.nationalPhoneNumber || null, sito: safeUrl(g.websiteUri) || null, maps_url: safeUrl(g.googleMapsUri) || null,
    orari: fromGoogleHours(g.regularOpeningHours), _photos: (g.photos || []).slice(0, 8).map(p => p.name)
  };
}
async function googleSearch(q, b) {
  if (q) {
    const j = await gFetch('places:searchText', {
      textQuery: q, languageCode: 'it', regionCode: 'IT', maxResultCount: 20,
      locationBias: { rectangle: { low: { latitude: b.getSouth(), longitude: b.getWest() }, high: { latitude: b.getNorth(), longitude: b.getEast() } } }
    }, G_FIELDS);
    return (j.places || []).filter(g => FOOD_RE.test((g.types || []).join(' '))).map(gToPlace);
  }
  const c = b.getCenter(); const radius = Math.min(50000, Math.max(300, c.distanceTo(b.getNorthEast())));
  const j = await gFetch('places:searchNearby', {
    includedTypes: ['restaurant', 'bar', 'cafe', 'pub', 'ice_cream_shop', 'wine_bar', 'pizza_restaurant', 'seafood_restaurant'],
    maxResultCount: 20, rankPreference: 'POPULARITY', languageCode: 'it', regionCode: 'IT',
    locationRestriction: { circle: { center: { latitude: c.lat, longitude: c.lng }, radius } }
  }, G_FIELDS);
  return (j.places || []).map(gToPlace);
}
const SYN = { sushi: 'sushi', giapponese: 'sushi', cinese: 'sushi', asiatico: 'sushi', pizza: 'pizzeria', pizzeria: 'pizzeria', pesce: 'pesce', mare: 'pesce', carne: 'carne', braceria: 'carne', bar: 'bar', caffe: 'bar', caffè: 'bar', colazione: 'bar', pub: 'pub', birra: 'pub', vino: 'vino', enoteca: 'vino', cocktail: 'vino', gelato: 'dolci', gelateria: 'dolci', dolci: 'dolci', pasticceria: 'dolci', panino: 'street', panini: 'street', burger: 'street', street: 'street', vegano: 'veg', vegetariano: 'veg', ristorante: 'ristorante', trattoria: 'ristorante', osteria: 'ristorante' };
function osmMatch(p, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every(w => (p.nome || '').toLowerCase().includes(w) || (p.cucina || '').toLowerCase().includes(w) || SYN[w] === p.tipo);
}
async function geocode(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=it&q=${enc(q)}`);
  const j = await r.json(); return j[0] ? [+j[0].lat, +j[0].lon] : null;
}
let searching = false;
async function searchZone(q = '') {
  if (searching) return; searching = true;
  $('#btn-zona').hidden = true;
  try {
    if (!GKEY() && map.getZoom() < 13 && !q) { toast('Avvicina un po\' la mappa per cercare in zona'); return; }
    toast('Cerco…', 0);
    let res;
    if (GKEY()) res = await googleSearch(q, map.getBounds());
    else {
      const all = map.getZoom() >= 12 ? await overpass(map.getBounds()) : [];
      res = q ? all.filter(p => osmMatch(p, q)) : all;
    }
    if (q && !res.length) {
      const pos = await geocode(q);
      if (pos) { map.setView(pos, 15); await new Promise(r => setTimeout(r, 350)); searching = false; return searchZone(''); }
    }
    S.results = new Map(res.map(p => [p.id, p]));
    if (S.mode !== 'tutti') setMode('tutti');
    renderMap();
    const shown = visiblePlaces().length;
    toast(res.length ? `${res.length} locali trovati${filtersActive() ? `, ${shown} con i filtri` : ''}` : 'Nessun locale trovato qui');
    if (q && res.length && GKEY()) { const b = L.latLngBounds(res.map(p => [p.lat, p.lng])); if (!map.getBounds().contains(b)) map.fitBounds(b.pad(.1)); }
  } catch (e) {
    console.error(e); toast('Ricerca non riuscita: ' + (e.message || 'rete'), 4000);
  } finally { searching = false; }
}

/* ---------- scheda locale ---------- */
let sheetId = null, ratingEdit = false, confirmDel = false;
function openDetail(id) {
  sheetId = id; ratingEdit = false; confirmDel = false;
  $('#sheet').hidden = false; renderDetail();
  const p = getPlace(id);
  if (p && p.google_id && GKEY() && !S.details[p.google_id]) loadGoogleDetails(p.google_id);
}
function closeDetail() { $('#sheet').hidden = true; sheetId = null; }
async function loadGoogleDetails(gid) {
  try {
    const j = await gFetch('places/' + enc(gid) + '?languageCode=it', null, 'rating,userRatingCount,reviews,photos,regularOpeningHours,priceLevel,websiteUri,nationalPhoneNumber,googleMapsUri');
    S.details[gid] = j;
    if (sheetId && getPlace(sheetId)?.google_id === gid) renderDetail();
  } catch (e) { S.details[gid] = { error: e.message }; }
}
const gPhoto = name => `https://places.googleapis.com/v1/${name}/media?maxHeightPx=400&key=${enc(GKEY())}`;
function stelle(n) { return n == null ? '' : '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n)); }
function ratingCard(pid, persona, i) {
  const r = (S.ratings[pid] || {})[persona];
  const nome = esc(nomeDi(persona));
  if (!r) return `<div class="rev"><span class="who p${i + 1}">${nome}</span> <span class="hint">non ha ancora votato</span></div>`;
  return `<div class="rev"><div class="row between"><span class="who p${i + 1}">${nome}</span><b>${fmt1(personScore(r))}</b></div>
    <div class="hint">${CATS.map(c => `${c[1]} ${r[c[0]] ?? '–'}`).join(', ')}${r.torneremmo != null ? ` · Ci tornerebbe: ${r.torneremmo ? 'sì' : 'no'}` : ''}${r.data_visita ? ` · ${new Date(r.data_visita).toLocaleDateString('it-IT')}` : ''}</div>
    ${r.commento ? `<div>${esc(r.commento)}</div>` : ''}</div>`;
}
function renderDetail() {
  const p = getPlace(sheetId); if (!p) { closeDetail(); return; }
  const saved = !!S.places[p.id], tried = p.stato === 'provato';
  const det = p.google_id ? S.details[p.google_id] : null;
  const orari = (det && det.regularOpeningHours) ? fromGoogleHours(det.regularOpeningHours) : p.orari;
  const openNow = isOpenAt(orari, new Date());
  const gRating = det?.rating ?? p.google_rating, gCount = det?.userRatingCount ?? p.google_count;
  const tel = p.telefono || det?.nationalPhoneNumber, site = safeUrl(p.sito || det?.websiteUri), mapsUrl = safeUrl(p.maps_url || det?.googleMapsUri);
  const where = [p.nome, p.citta || ''].join(' ').trim();
  const gPhotos = GKEY() ? ((det?.photos || []).map(x => x.name).slice(0, 8).length ? det.photos.map(x => x.name).slice(0, 8) : (p._photos || [])) : [];
  const ours = S.photos[p.id] || [];
  const sc = coupleScore(p.id); const rs = S.ratings[p.id] || {};
  const other = PERSONE.find(x => x.id !== ME);
  const blind = ME && !rs[ME] && other && rs[other.id];
  const fd = filterDate();
  const openAtFilter = fd && S.filters.aperto === 'alle' ? isOpenAt(orari, fd) : null;

  $('#sheet-inner').innerHTML = `
  <div class="sh-head"><div style="flex:1"><h2>${esc(p.nome)}</h2>
    <div class="hint">${esc(genere(p))}</div></div>
    <button class="close" id="sh-close" aria-label="Chiudi">✕</button></div>
  <div class="sh-body">
    ${(ours.length || gPhotos.length) ? `<div class="photos" id="sh-photos">${ours.map(ph => `<img data-ph="${esc(ph.id)}" alt="Foto nostra">`).join('')}${gPhotos.map(n => `<img src="${esc(gPhoto(n))}" alt="Foto da Google" loading="lazy">`).join('')}</div>` : ''}
    <div class="meta">
      ${openNow === true ? '<span class="tag open">Aperto ora</span>' : openNow === false ? '<span class="tag closed">Chiuso ora</span>' : ''}
      ${openAtFilter === true ? '<span class="tag open">Aperto la sera scelta</span>' : openAtFilter === false ? '<span class="tag closed">Chiuso la sera scelta</span>' : ''}
      ${gRating != null ? `<span class="tag">Google ${fmt1(gRating)} ★ (${gCount ?? 0})</span>` : ''}
      ${saved ? `<span class="tag">${tried ? 'Provato' : 'Da provare'}</span>` : ''}
      ${p.indirizzo ? `<span class="tag">${esc(p.indirizzo)}${p.citta ? ', ' + esc(p.citta) : ''}</span>` : ''}
    </div>
    <div class="actions">
      ${!saved ? `<button class="act" id="a-save"><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5h12v17l-6-4-6 4z"/></svg></b>Salva</button>` :
        `<button class="act ${tried ? 'tried' : 'on'}" id="a-stato"><b>${tried ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="M6 3.5h12v17l-6-4-6 4z"/></svg>'}</b>${tried ? 'Provato' : 'Segna provato'}</button>`}
      <a class="act" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}${p.google_id ? '&destination_place_id=' + enc(p.google_id) : ''}" target="_blank" rel="noopener"><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 3.5 3.5 10.6l7 2.9 2.9 7z"/></svg></b>Indicazioni</a>
      ${tel ? `<a class="act" href="tel:${esc(tel.replace(/\s/g, ''))}"><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h3.5l1.5 4-2 1.5a11 11 0 0 0 6.5 6.5l1.5-2 4 1.5V19a1.5 1.5 0 0 1-1.6 1.5C10.5 20 4 13.5 3.5 5.6A1.5 1.5 0 0 1 5 4z"/></svg></b>Chiama</a>` : ''}
      ${site ? `<a class="act" href="${esc(site)}" target="_blank" rel="noopener"><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.8 2.5 14.2 0 17M12 3.5c-2.5 2.8-2.5 14.2 0 17"/></svg></b>Sito</a>` : ''}
    </div>

    ${saved ? `<div class="box"><h3>Le nostre valutazioni</h3>
      ${sc != null ? `<div class="couple"><div class="big">${fmt1(sc)}<small>/5</small></div><div><b>Voto di coppia</b><div class="hint">Ci torneremmo? <b>${torneremmo(p.id) || '–'}</b></div></div></div>` : ''}
      ${blind ? `<p class="hint">${esc(other.nome)} ha già votato. Vota anche tu per vedere il suo giudizio.</p>${ratingCard(p.id, ME, PERSONE.findIndex(x => x.id === ME))}` : PERSONE.map((x, i) => ratingCard(p.id, x.id, i)).join('')}
      ${ME ? (ratingEdit ? ratingForm(p.id) : `<div style="margin-top:12px"><button class="primary-btn" id="a-rate">${rs[ME] ? 'Modifica il mio voto' : 'Lascia il mio voto'}</button></div>`) : '<p class="hint">Scegli chi sei in Profilo per votare.</p>'}
      <div style="margin-top:12px" class="row gap wrap"><label class="ghost-btn" style="cursor:pointer">＋ Aggiungi foto<input type="file" accept="image/*" multiple id="a-photo" hidden></label></div>
    </div>` : `<p class="hint">Salvalo per aggiungerlo alla vostra lista, votarlo e caricare le vostre foto.</p>`}

    <div class="box"><h3>Prenota</h3>
      <div class="platforms">
        <a href="https://www.google.com/search?q=${enc('site:thefork.it ' + where)}" target="_blank" rel="noopener">TheFork<small>apri la pagina del locale</small></a>
        <a href="${esc(mapsUrl || 'https://www.google.com/maps/search/?api=1&query=' + enc(where) + (p.google_id ? '&query_place_id=' + enc(p.google_id) : ''))}" target="_blank" rel="noopener">Google Maps<small>prenota se il locale lo offre</small></a>
        <a href="https://www.google.com/search?q=${enc('site:opentable.it OR site:opentable.com ' + where)}" target="_blank" rel="noopener">OpenTable<small>apri la pagina del locale</small></a>
        ${tel ? `<a href="tel:${esc(tel.replace(/\s/g, ''))}">Telefono<small>${esc(tel)}</small></a>` : ''}
      </div>
      <p class="hint">I tavoli liberi si vedono sulla pagina della piattaforma: TheFork e OpenTable non permettono ad altre app di leggerli. Per scegliere una serata usa il filtro "Aperto · Una sera…".</p>
    </div>

    <div class="box"><h3>Sulle piattaforme</h3>
      ${gRating != null ? `<p><b>Google ${fmt1(gRating)}</b> ${stelle(gRating)} <span class="hint">${gCount ?? 0} recensioni</span></p>` : `<p class="hint">${GKEY() ? 'Nessun voto Google per questo locale.' : 'Aggiungi la chiave Google in Profilo per vedere voti, foto e recensioni di Google.'}</p>`}
      ${(det?.reviews || []).slice(0, 5).map(rv => `<div class="rev"><div class="row between"><span class="who">${esc(rv.authorAttribution?.displayName || 'Utente Google')}</span><span>${stelle(rv.rating)}</span></div><div class="hint">${esc(rv.relativePublishTimeDescription || '')}</div><div>${esc((rv.text?.text || rv.originalText?.text || '').slice(0, 400))}</div></div>`).join('')}
      <div class="platforms" style="margin-top:10px">
        <a href="https://www.google.com/search?q=${enc('site:tripadvisor.it ' + where)}" target="_blank" rel="noopener">TripAdvisor<small>recensioni</small></a>
        <a href="https://www.google.com/search?q=${enc('site:thefork.it ' + where + ' recensioni')}" target="_blank" rel="noopener">TheFork<small>voto e recensioni</small></a>
        ${mapsUrl ? `<a href="${esc(mapsUrl)}" target="_blank" rel="noopener">Google<small>tutte le recensioni</small></a>` : ''}
      </div>
    </div>

    ${orari && orari.testo ? `<div class="box"><h3>Orari</h3><div class="hours">${esc(orari.testo)}</div></div>` : ''}

    ${saved ? notesForm(p) : ''}
  </div>`;

  // foto nostre (url asincroni)
  $$('#sh-photos img[data-ph]').forEach(async img => {
    const ph = ours.find(x => x.id === img.dataset.ph); if (!ph) return;
    img.src = await store.photoUrl(ph) || '';
    img.title = 'Foto di ' + nomeDi(ph.persona) + ' · tocca a lungo per eliminarla';
    let t; img.addEventListener('pointerdown', () => t = setTimeout(async () => {
      if (!img.dataset.arm) { img.dataset.arm = '1'; img.style.outline = '3px solid var(--red)'; toast('Tieni premuto di nuovo per eliminare la foto'); return; }
      await store.deletePhoto(ph); renderDetail(); toast('Foto eliminata');
    }, 800));
    ['pointerup', 'pointerleave'].forEach(ev => img.addEventListener(ev, () => clearTimeout(t)));
  });
  $('#sh-close').onclick = closeDetail;
  const save = $('#a-save'); if (save) save.onclick = async () => {
    await store.upsertPlace({ ...p, stato: 'da_provare', priorita: 2, aggiunto_da: ME, creato_il: new Date().toISOString() });
    toast('Aggiunto a "Da provare"'); renderAll(); renderDetail();
  };
  const st = $('#a-stato'); if (st) st.onclick = async () => {
    const nuovo = tried ? 'da_provare' : 'provato';
    await store.upsertPlace({ ...S.places[p.id], stato: nuovo });
    if (nuovo === 'provato' && ME && !rs[ME]) ratingEdit = true;
    renderAll(); renderDetail();
  };
  const rb = $('#a-rate'); if (rb) rb.onclick = () => { ratingEdit = true; renderDetail(); $('#rate-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  const ph = $('#a-photo'); if (ph) ph.onchange = async e => {
    const files = [...e.target.files]; if (!files.length) return;
    toast('Carico ' + files.length + (files.length > 1 ? ' foto…' : ' foto…'), 0);
    for (const f of files) { try { await store.addPhoto(p.id, f); } catch (err) { console.error(err); } }
    toast('Foto aggiunte'); renderDetail();
  };
  bindRatingForm(p); bindNotesForm(p);
}
function ratingForm(pid) {
  const r = (S.ratings[pid] || {})[ME] || {};
  const today = new Date().toISOString().slice(0, 10);
  return `<form id="rate-form" style="margin-top:14px">
    <h3>Il voto di ${esc(nomeDi(ME))}</h3>
    ${CATS.map(([k, l]) => `<div class="rate-row"><span>${l}</span><div class="stars" data-k="${k}">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" class="${(r[k] || 0) >= n ? 'on' : ''}" aria-label="${l} ${n}">${n}</button>`).join('')}</div></div>`).join('')}
    <div class="field"><label>Chi l'ha proposto?</label><div class="proposto" id="r-prop">${propostoButtons(S.places[pid] && S.places[pid].proposto_da)}</div>
      <span class="hint">Vale per il gioco dei regali. "Nessuno" lo lascia fuori dal gioco.</span></div>
    <div class="field"><label>Ci torneresti?</label><div class="yn" id="r-yn"><button type="button" data-v="1" class="${r.torneremmo === true ? 'on' : ''}">Sì</button><button type="button" data-v="0" class="no ${r.torneremmo === false ? 'on' : ''}">No</button></div></div>
    <div class="field"><label for="r-data">Quando ci siete stati</label><input type="date" id="r-data" value="${esc(r.data_visita || today)}"></div>
    <div class="field"><label for="r-comm">Commento</label><textarea id="r-comm" placeholder="Cosa avete preso, cosa ricordare…">${esc(r.commento || '')}</textarea></div>
    <div class="row gap end"><button type="button" class="ghost-btn" id="r-cancel">Annulla</button><button class="primary-btn" id="r-save">Salva voto</button></div>
  </form>`;
}
function bindRatingForm(p) {
  const f = $('#rate-form'); if (!f) return;
  const r = { ...((S.ratings[p.id] || {})[ME] || {}) };
  $$('.stars', f).forEach(row => row.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    r[row.dataset.k] = +b.dataset.n;
    $$('button', row).forEach(x => x.classList.toggle('on', +x.dataset.n <= r[row.dataset.k]));
  });
  $('#r-yn').onclick = e => { const b = e.target.closest('button'); if (!b) return; r.torneremmo = b.dataset.v === '1'; $$('#r-yn button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#r-cancel').onclick = () => { ratingEdit = false; renderDetail(); };
  let prop = S.places[p.id] && S.places[p.id].proposto_da;
  bindProposto($('#r-prop'), v => prop = v);
  f.onsubmit = async e => {
    e.preventDefault();
    if (CATS.some(([k]) => !r[k])) { toast('Dai un voto a tutte e quattro le voci'); return; }
    if (!prop) { toast('Indica chi l\'ha proposto, oppure "Nessuno"'); return; }
    await store.upsertRating({ ...r, place_id: p.id, persona: ME, commento: $('#r-comm').value.trim() || null, data_visita: $('#r-data').value || null });
    if (S.places[p.id].stato !== 'provato' || S.places[p.id].proposto_da !== prop) await store.upsertPlace({ ...S.places[p.id], stato: 'provato', proposto_da: prop });
    ratingEdit = false; toast('Voto salvato'); renderAll(); renderDetail();
  };
}
function notesForm(p) {
  return `<div class="box"><h3>Note di coppia</h3>
    <div class="field"><label>Priorità</label><div class="chips" id="n-prio">${[[1, 'Alta'], [2, 'Media'], [3, 'Bassa']].map(([v, l]) => `<button type="button" class="chip ${(p.priorita || 2) === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div></div>
    <div class="field"><label>Proposto da</label><div class="proposto" id="n-prop">${propostoButtons(p.proposto_da)}</div></div>
    <div class="field"><label for="n-cons">Consigliato da</label><input id="n-cons" value="${esc(p.consigliato_da || '')}" placeholder="Es. Marco, Instagram…"></div>
    <div class="field"><label for="n-note">Note</label><textarea id="n-note" placeholder="Da provare il crudo, prenotare in terrazza…">${esc(p.note || '')}</textarea></div>
    <div class="row gap wrap">
      <div class="field" style="flex:1 1 140px"><label for="n-tipo">Tipo</label><select id="n-tipo">${TIPI.map(([k, l]) => `<option value="${k}" ${p.tipo === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field" style="flex:1 1 120px"><label for="n-prezzo">Prezzo</label><select id="n-prezzo"><option value="">Non so</option>${PREZZI.map((l, i) => `<option value="${i + 1}" ${p.prezzo === i + 1 ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="row between gap wrap"><button class="${confirmDel ? 'primary-btn' : 'danger-btn'}" id="n-del" type="button">${confirmDel ? 'Tocca di nuovo per rimuovere' : 'Rimuovi dalla lista'}</button><button class="primary-btn" id="n-save" type="button">Salva note</button></div>
    ${p.aggiunto_da ? `<p class="hint">Aggiunto da ${esc(nomeDi(p.aggiunto_da))}${p.creato_il ? ' il ' + new Date(p.creato_il).toLocaleDateString('it-IT') : ''}</p>` : ''}
  </div>`;
}
function bindNotesForm(p) {
  if (!$('#n-save')) return;
  let prio = p.priorita || 2, nprop = p.proposto_da || null;
  bindProposto($('#n-prop'), v => nprop = v);
  $('#n-prio').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; prio = +b.dataset.v; $$('#n-prio .chip').forEach(x => x.classList.toggle('on', x === b)); };
  $('#n-save').onclick = async () => {
    await store.upsertPlace({ ...S.places[p.id], priorita: prio, proposto_da: nprop, consigliato_da: $('#n-cons').value.trim() || null, note: $('#n-note').value.trim() || null, tipo: $('#n-tipo').value, prezzo: +$('#n-prezzo').value || null });
    toast('Note salvate'); renderAll(); renderDetail();
  };
  $('#n-del').onclick = async () => {
    if (!confirmDel) { confirmDel = true; renderDetail(); return; }
    const copy = { ...S.places[p.id] }; delete copy.stato;
    await store.deletePlace(p.id);
    if (!S.results.has(p.id)) S.results.set(p.id, copy);
    confirmDel = false; toast('Rimosso dalla lista'); renderAll(); renderDetail();
  };
}

/* ---------- lista ---------- */
function distKm(p) { if (!S.userPos || p.lat == null) return null; return map.distance(S.userPos, [p.lat, p.lng]) / 1000; }
function renderList() {
  const all = Object.values(S.places);
  $('#cnt-dp').textContent = all.filter(p => p.stato !== 'provato').length || '';
  $('#cnt-pr').textContent = all.filter(p => p.stato === 'provato').length || '';
  const q = ($('#lista-q').value || '').toLowerCase().trim();
  let list = all.filter(p => (S.listTab === 'provato') === (p.stato === 'provato')).filter(passesFilters)
    .filter(p => !q || (p.nome + ' ' + (p.citta || '') + ' ' + (p.indirizzo || '') + ' ' + (p.note || '')).toLowerCase().includes(q));
  if (S.listTab === 'provato') list.sort((a, b) => (coupleScore(b.id) ?? -1) - (coupleScore(a.id) ?? -1));
  else list.sort((a, b) => (a.priorita || 2) - (b.priorita || 2) || String(b.creato_il || '').localeCompare(String(a.creato_il || '')));
  const el = $('#lista');
  if (!list.length) {
    el.innerHTML = all.length
      ? `<div class="empty"><b>Niente qui con questi filtri</b>Prova a togliere qualche filtro.</div>`
      : `<div class="empty"><b>La lista è vuota</b>Cerca un locale sulla mappa e tocca "Salva".</div>`;
    return;
  }
  el.innerHTML = list.map(p => {
    const sc = coupleScore(p.id), d = distKm(p);
    const sub = [tipoLabel(p.tipo), p.citta, p.prezzo ? PREZZI[p.prezzo - 1] : null, d != null ? (d < 1 ? Math.round(d * 1000) + ' m' : fmt1(d) + ' km') : null].filter(Boolean).map(esc).join(', ');
    const right = S.listTab === 'provato'
      ? (sc != null ? `<div class="score">${fmt1(sc)}</div>` : `<div class="score none">da votare</div>`)
      : `<div><span class="prio">${['Alta', 'Media', 'Bassa'][(p.priorita || 2) - 1]}</span></div>`;
    const extra = S.listTab === 'provato' ? [p.proposto_da && p.proposto_da !== 'nessuno' ? 'Proposto da ' + nomeDi(p.proposto_da) : '', torneremmo(p.id) ? `Ci torneremmo: ${torneremmo(p.id)}` : ''].filter(Boolean).join('. ') : [p.consigliato_da ? 'Consigliato da ' + p.consigliato_da : '', p.note || ''].filter(Boolean).join(', ');
    return `<button class="card" data-id="${esc(p.id)}"><div class="t">${esc(p.nome)}</div>${right}<div class="s">${sub}</div>${extra ? `<div class="n">${esc(extra)}</div>` : ''}</button>`;
  }).join('');
}

/* ---------- statistiche ---------- */
/* ---------- gioco dei regali ---------- */
function propostoButtons(cur) {
  return [...PERSONE.map(x => [x.id, x.nome, x.colore]), ['nessuno', 'Nessuno', 'var(--muted)']]
    .map(([v, l, c]) => `<button type="button" data-v="${esc(v)}" class="${cur === v ? 'on' : ''}" style="${cur === v ? 'background:' + esc(c) : ''}" data-c="${esc(c)}">${esc(l)}</button>`).join('');
}
function bindProposto(box, set) {
  if (!box) return;
  box.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    set(b.dataset.v);
    $$('button', box).forEach(x => { const on = x === b; x.classList.toggle('on', on); x.style.background = on ? x.dataset.c : ''; });
  };
}
// Regole: entra nel gioco un locale provato, proposto da uno dei due e votato da entrambi.
// In ordine di data della visita si riempiono turni da 4: 2 proposti da lui e 2 da lei.
// Se uno propone un terzo locale prima che il turno sia pieno, quel locale aspetta il turno dopo.
// Vince chi ha la media più alta dei voti di coppia dei suoi due locali; a pari media conta il locale migliore.
function gameState() {
  const [A, B] = PERSONE.map(x => x.id);
  const visita = p => {
    const ds = PERSONE.map(x => (S.ratings[p.id] || {})[x.id]).filter(Boolean).map(r => r.data_visita).filter(Boolean).sort();
    return (ds[0] || '') + '|' + (p.creato_il || '');
  };
  const inGame = p => p.stato === 'provato' && (p.proposto_da === A || p.proposto_da === B);
  const bothRated = p => PERSONE.every(x => (S.ratings[p.id] || {})[x.id]);
  const items = Object.values(S.places).filter(p => inGame(p) && bothRated(p)).sort((a, b) => visita(a).localeCompare(visita(b)));
  const attesaVoto = Object.values(S.places).filter(p => inGame(p) && !bothRated(p));
  const rounds = []; let cur = { [A]: [], [B]: [] }; const queue = { [A]: [], [B]: [] };
  const fill = () => {
    let moved = true;
    while (moved) {
      moved = false;
      for (const k of [A, B]) if (cur[k].length < 2 && queue[k].length) { cur[k].push(queue[k].shift()); moved = true; }
      if (cur[A].length === 2 && cur[B].length === 2) { rounds.push(closeRound(cur, A, B, rounds.length + 1)); cur = { [A]: [], [B]: [] }; moved = true; }
    }
  };
  for (const p of items) { queue[p.proposto_da].push(p); fill(); }
  return { rounds, cur, queue, attesaVoto, A, B };
}
function closeRound(cur, A, B, n) {
  const m = k => avg(cur[k].map(p => coupleScore(p.id)));
  const best = k => Math.max(...cur[k].map(p => coupleScore(p.id)));
  const r2 = x => Math.round(x * 100) / 100;
  const ma = r2(m(A)), mb = r2(m(B));
  let vince = ma > mb ? A : mb > ma ? B : null, spareggio = false;
  if (!vince) { const ba = r2(best(A)), bb = r2(best(B)); vince = ba > bb ? A : bb > ba ? B : null; spareggio = !!vince; }
  return { n, places: { [A]: [...cur[A]], [B]: [...cur[B]] }, medie: { [A]: ma, [B]: mb }, vince, perde: vince ? (vince === A ? B : A) : null, spareggio };
}
function esitoText(r) {
  const [A, B] = PERSONE.map(x => x.id);
  if (!r.vince) return `Pareggio perfetto, ${fmt1(r.medie[A])} a ${fmt1(r.medie[B])}: nessun regalo questa volta.`;
  return `Vince ${nomeDi(r.vince)}, ${fmt1(r.medie[r.vince])} contro ${fmt1(r.medie[r.perde])}${r.spareggio ? ' (deciso dal locale migliore)' : ''}. ${nomeDi(r.perde)} deve un regalo ${/^[aeiouAEIOU]/.test(nomeDi(r.vince)) ? 'ad' : 'a'} ${nomeDi(r.vince)}.`;
}
function slotHtml(p, colore) {
  if (!p) return `<div class="slot vuoto"><i></i>da proporre</div>`;
  return `<div class="slot"><div class="score">${fmt1(coupleScore(p.id))}</div><a href="#" data-open="${esc(p.id)}">${esc(p.nome)}</a></div>`;
}
function renderGioco() {
  const el = $('#gioco'); const g = gameState(); const { A, B } = g;
  const vinte = k => g.rounds.filter(r => r.vince === k).length;
  const persona = id => PERSONE.find(x => x.id === id);
  const col = id => esc(persona(id).colore);
  const waiting = [...g.queue[A], ...g.queue[B]];
  el.innerHTML = `
  <div class="tabellone">
    ${[A, B].map(k => `<div><b style="color:${col(k)}">${vinte(k)}</b><span>${vinte(k) === 1 ? 'turno vinto' : 'turni vinti'} da ${esc(nomeDi(k))}</span></div>`).join('')}
  </div>
  <div class="box"><h3>Turno ${g.rounds.length + 1}, in corso</h3>
    <div class="turno">
      ${[A, B].map(k => `<div><h3 style="color:${col(k)}">${esc(nomeDi(k))}</h3>${slotHtml(g.cur[k][0])}${slotHtml(g.cur[k][1])}</div>`).join('')}
    </div>
    ${waiting.length ? `<p class="hint">Aspettano il turno dopo: ${waiting.map(p => esc(p.nome) + ' (' + esc(nomeDi(p.proposto_da)) + ')').join(', ')}.</p>` : ''}
    ${g.attesaVoto.length ? `<p class="hint">Manca ancora un voto per: ${g.attesaVoto.map(p => esc(p.nome)).join(', ')}.</p>` : ''}
  </div>
  <div class="box"><h3>Regali</h3>
    ${g.rounds.length ? [...g.rounds].reverse().map(r => `<div class="esito"><b>Turno ${r.n}.</b> ${esc(esitoText(r))}<span class="hint">${[A, B].map(k => r.places[k].map(p => p.nome).join(' e ')).map(esc).join(' contro ')}</span></div>`).join('')
      : '<p class="hint">Il primo regalo arriva dopo quattro cene: due proposte da ciascuno.</p>'}
  </div>
  <details class="box regola"><summary><b>Come funziona</b></summary>
    <p style="margin-top:12px">Quando votate un locale indicate chi l'ha proposto. Se scegliete "Nessuno" il locale resta fuori dal gioco.</p>
    <p>Un locale entra in gioco quando l'avete votato entrambi. I locali si contano in ordine di visita, a turni di quattro: due proposti da ${esc(nomeDi(A))} e due da ${esc(nomeDi(B))}. Se uno propone un terzo locale prima che il turno sia completo, quel locale passa al turno successivo.</p>
    <p>Alla fine del turno vince chi ha la media più alta dei voti di coppia sui suoi due locali. Chi perde fa un regalo a chi vince. A pari media decide il locale migliore; se sono pari anche quelli, niente regali.</p>
  </details>`;
  $$('[data-open]', el).forEach(a => a.onclick = e => { e.preventDefault(); openDetail(a.dataset.open); });
}
function checkGameAlert() {
  const g = gameState(); const seen = LS.get('rist.gioco.visti', null);
  if (seen === null) { LS.set('rist.gioco.visti', g.rounds.length); return; } // prima apertura: niente avvisi arretrati
  if (g.rounds.length <= seen) { if (g.rounds.length < seen) LS.set('rist.gioco.visti', g.rounds.length); return; }
  const r = g.rounds[g.rounds.length - 1];
  LS.set('rist.gioco.visti', g.rounds.length);
  const v = r.vince ? PERSONE.find(x => x.id === r.vince) : null;
  $('#gioco-alert-card').innerHTML = `<h2>Turno ${r.n} finito</h2>
    <p class="premio" style="color:${v ? esc(v.colore) : 'inherit'}">${v ? 'Ha vinto ' + esc(v.nome) : 'Pareggio'}</p>
    <p>${esc(esitoText(r))}</p>
    <div class="row gap end" style="margin-top:16px"><button class="ghost-btn" id="ga-vedi">Vedi il gioco</button><button class="primary-btn" id="ga-ok">Ok</button></div>`;
  $('#gioco-alert').hidden = false;
  $('#ga-ok').onclick = () => $('#gioco-alert').hidden = true;
  $('#ga-vedi').onclick = () => { $('#gioco-alert').hidden = true; closeDetail(); setView('gioco'); };
}

function renderStats() {
  const el = $('#stats');
  const all = Object.values(S.places), tried = all.filter(p => p.stato === 'provato');
  const rated = tried.filter(p => coupleScore(p.id) != null);
  const both = rated.filter(p => PERSONE.every(x => (S.ratings[p.id] || {})[x.id]));
  const [A, B] = PERSONE;
  if (!rated.length) {
    el.innerHTML = `<div class="kpis"><div class="kpi"><b>${all.filter(p => p.stato !== 'provato').length}</b><span>da provare</span></div><div class="kpi"><b>${tried.length}</b><span>provati</span></div></div>
      <div class="empty"><b>Le statistiche arrivano dopo le prime cene</b>Segnate un locale come provato e votatelo entrambi: qui vedrete chi è più severo, dove siete in disaccordo e la vostra classifica.</div>`;
    return;
  }
  const tv = rated.map(p => torneremmo(p.id)).filter(Boolean);
  const yesPct = tv.length ? Math.round(100 * tv.filter(x => x === 'Sì').length / tv.length) : null;
  const catAvg = (pid, k) => avg(both.map(p => S.ratings[p.id][pid][k]));
  const diffs = CATS.map(([k, l]) => ({ l, a: catAvg(A.id, k), b: catAvg(B.id, k), d: avg(both.map(p => Math.abs(S.ratings[p.id][A.id][k] - S.ratings[p.id][B.id][k]))) }));
  const overallA = avg(both.map(p => personScore(S.ratings[p.id][A.id]))), overallB = avg(both.map(p => personScore(S.ratings[p.id][B.id])));
  const severo = both.length ? (Math.abs(overallA - overallB) < 0.05 ? 'Siete ugualmente severi' : `${esc((overallA < overallB ? A : B).nome)} è più severo/a di ${fmt1(Math.abs(overallA - overallB))} punti`) : 'Servono locali votati da entrambi';
  const maxD = diffs.reduce((m, x) => (x.d ?? -1) > (m.d ?? -1) ? x : m, diffs[0]);
  const top = [...rated].sort((a, b) => coupleScore(b.id) - coupleScore(a.id)).slice(0, 5);
  const liti = both.map(p => ({ p, d: Math.abs(personScore(S.ratings[p.id][A.id]) - personScore(S.ratings[p.id][B.id])) })).filter(x => x.d >= 0.5).sort((a, b) => b.d - a.d).slice(0, 3);
  const perTipo = {}; rated.forEach(p => { (perTipo[p.tipo] ||= []).push(coupleScore(p.id)); });
  const tipiRows = Object.entries(perTipo).map(([t, v]) => ({ t, n: v.length, m: avg(v) })).sort((a, b) => b.m - a.m);
  const perCitta = {}; tried.forEach(p => { const c = p.citta || 'Senza città'; perCitta[c] = (perCitta[c] || 0) + 1; });
  const cittaRows = Object.entries(perCitta).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxC = Math.max(...cittaRows.map(x => x[1]));
  const pct = v => v == null ? 0 : Math.max(2, (v / 5) * 100);

  el.innerHTML = `
  <div class="kpis">
    <div class="kpi"><b>${tried.length}</b><span>locali provati</span></div>
    <div class="kpi"><b>${all.length - tried.length}</b><span>ancora da provare</span></div>
    <div class="kpi"><b>${fmt1(avg(rated.map(p => coupleScore(p.id))))}</b><span>voto medio di coppia</span></div>
    <div class="kpi"><b>${yesPct == null ? '–' : yesPct + '%'}</b><span>dove tornereste entrambi</span></div>
  </div>
  <div class="box"><h3>Chi è più severo</h3><p>${severo}</p>
    <div class="legend"><span><i class="bg1"></i>${esc(A.nome)}</span><span><i class="bg2"></i>${esc(B.nome)}</span></div>
    ${diffs.map(x => `<div class="hbar"><span>${x.l}</span><div><div class="bar" style="margin-bottom:3px"><i class="bg1" style="width:${pct(x.a)}%"></i></div><div class="bar"><i class="bg2" style="width:${pct(x.b)}%"></i></div></div><span class="v">${fmt1(x.a)} · ${fmt1(x.b)}</span></div>`).join('')}
    <p class="hint">Medie sui ${both.length} locali votati da entrambi.</p>
  </div>
  <div class="box"><h3>Dove siete meno d'accordo</h3>
    ${both.length ? `<p>Su <b>${maxD.l.toLowerCase()}</b>: in media vi separano ${fmt1(maxD.d)} punti.</p>` : '<p class="hint">Servono locali votati da entrambi.</p>'}
    ${liti.map(x => `<div class="hbar"><span>${esc(x.p.nome)}</span><span class="hint">${fmt1(personScore(S.ratings[x.p.id][A.id]))} contro ${fmt1(personScore(S.ratings[x.p.id][B.id]))}</span><span class="v">±${fmt1(x.d)}</span></div>`).join('')}
  </div>
  <div class="box"><h3>La vostra classifica</h3>
    ${top.map((p, i) => `<div class="hbar" style="grid-template-columns:1.5em 1fr auto"><b>${i + 1}</b><a href="#" data-open="${esc(p.id)}" style="color:inherit">${esc(p.nome)}</a><span class="v">${fmt1(coupleScore(p.id))}</span></div>`).join('')}
  </div>
  <div class="box"><h3>Per tipo di locale</h3>
    ${tipiRows.map(r => `<div class="hbar"><span>${esc(tipoLabel(r.t))}</span><div class="bar"><i class="bg1" style="width:${pct(r.m)}%"></i></div><span class="v">${fmt1(r.m)} · ${r.n}</span></div>`).join('')}
    <p class="hint">Voto medio di coppia e numero di locali.</p>
  </div>
  <div class="box"><h3>Dove mangiate</h3>
    ${cittaRows.map(([c, n]) => `<div class="hbar"><span>${esc(c)}</span><div class="bar"><i class="bg2" style="width:${(n / maxC) * 100}%"></i></div><span class="v">${n}</span></div>`).join('')}
  </div>`;
  $$('[data-open]', el).forEach(a => a.onclick = e => { e.preventDefault(); openDetail(a.dataset.open); });
}

/* ---------- profilo ---------- */
async function renderProfilo() {
  const el = $('#profilo');
  const sess = store.kind === 'cloud' ? await store.session() : null;
  const hasLocal = Object.keys(LS.get('rist.data', { places: {} }).places || {}).length;
  el.innerHTML = `
  <div class="box"><h3>Chi sei</h3>
    <div class="col gap">${PERSONE.map(p => `<button class="person-btn" data-me="${esc(p.id)}" style="background:${esc(p.colore)};opacity:${ME === p.id ? 1 : .45}">${esc(p.nome)}${ME === p.id ? ' ✓' : ''}</button>`).join('')}</div>
    <div class="field" style="margin-top:12px"><label for="nome-lei">Come si chiama ${esc(PERSONE[1].nome === 'Lei' ? 'lei' : PERSONE[1].nome)}?</label><input id="nome-lei" value="${esc(PERSONE[1].nome)}"></div>
    <button class="ghost-btn" id="save-nome">Salva nome</button>
    <p class="hint">Il nome vale su questo telefono. Per vederlo su entrambi scrivilo in config.js.</p>
  </div>
  <div class="box"><h3>Lista condivisa in cloud</h3>
    ${store.kind === 'local' ? `
      <p>Ora i dati restano <b>solo su questo telefono</b>. Collega Supabase (gratis) per avere la stessa lista su entrambi i telefoni, aggiornata in tempo reale.</p>
      <div class="field"><label for="c-url">Project URL</label><input id="c-url" placeholder="https://xxxx.supabase.co" value="${esc(LOCAL_CFG.supabaseUrl || '')}"></div>
      <div class="field"><label for="c-key">Anon public key</label><input id="c-key" placeholder="eyJ…" value="${esc(LOCAL_CFG.supabaseAnonKey || '')}"></div>
      <button class="primary-btn" id="c-save">Collega</button>`
    : sess ? `<p class="ok">Collegato come ${esc(sess.user.email)}</p><p class="hint">Ogni modifica arriva subito anche sull'altro telefono.</p>
      <div class="row gap wrap">${hasLocal ? `<button class="ghost-btn" id="c-import">Copia nel cloud i ${hasLocal} locali salvati solo qui</button>` : ''}<button class="ghost-btn" id="c-out">Esci</button></div>`
    : `<p>Accedi con il vostro account. La prima volta tocca "Crea account" (uno per ciascuno).</p>
      <form id="login"><div class="field"><label for="l-mail">Email</label><input id="l-mail" type="email" autocomplete="email" required></div>
      <div class="field"><label for="l-pw">Password</label><input id="l-pw" type="password" autocomplete="current-password" minlength="6" required></div>
      <div class="row gap"><button class="primary-btn">Accedi</button><button type="button" class="ghost-btn" id="l-new">Crea account</button></div>
      <p id="l-msg" class="hint"></p></form>`}
    ${store.kind === 'cloud' && LOCAL_CFG.supabaseUrl ? `<p class="hint" style="margin-top:10px"><a href="#" id="c-reset">Scollega questo telefono dal cloud</a></p>` : ''}
  </div>
  <div class="box"><h3>Stile della mappa</h3>
    <div class="col gap" id="map-styles">${MAP_STYLES.map(st => `<button class="ghost-btn" data-style="${st.id}" style="text-align:left;${currentStyle() === st.id ? 'border-color:var(--red);box-shadow:inset 0 0 0 1px var(--red)' : ''}"><b>${st.nome}</b>${currentStyle() === st.id ? ' ✓' : ''}<br><span class="hint">${st.desc}</span></button>`).join('')}</div>
    <p class="hint">Vale solo su questo telefono. Gli stili Google usano la vostra chiave Google.</p>
  </div>
  <div class="box"><h3>Google (facoltativo)</h3>
    <p class="hint">${GKEY() ? '<span class="ok">Chiave attiva:</span> ricerca, voti, foto, recensioni, prezzi e orari arrivano da Google.' : 'Senza chiave la ricerca usa OpenStreetMap (gratis, ma senza voti, foto e prezzi). Con una chiave Google Places arrivano voti, foto e recensioni.'}</p>
    <div class="field"><label for="g-key">Chiave API Google</label><input id="g-key" value="${esc(LOCAL_CFG.googleApiKey || '')}" placeholder="AIza…"></div>
    <button class="ghost-btn" id="g-save">Salva chiave</button>
  </div>
  <div class="box"><h3>Installa sul telefono</h3>
    <p><b>iPhone:</b> apri il sito con Safari, tocca Condividi e poi "Aggiungi alla schermata Home".</p>
    <p><b>Android:</b> apri il sito con Chrome, menu ⋮ e poi "Installa app".</p>
  </div>
  <div class="box"><h3>Backup</h3>
    <div class="row gap wrap"><button class="ghost-btn" id="b-exp">Esporta i dati</button><label class="ghost-btn" style="cursor:pointer">Importa<input type="file" accept="application/json" id="b-imp" hidden></label></div>
    <p class="hint" id="b-msg"></p>
  </div>`;
  $$('[data-me]', el).forEach(b => b.onclick = () => { ME = b.dataset.me; LS.set('rist.me', ME); renderProfilo(); });
  $('#save-nome').onclick = () => { const c = LS.get('rist.cfg', {}); c.nomi = { ...(c.nomi || {}), [PERSONE[1].id]: $('#nome-lei').value.trim() || 'Lei' }; LS.set('rist.cfg', c); location.reload(); };
  const cs = $('#c-save'); if (cs) cs.onclick = () => { const c = LS.get('rist.cfg', {}); c.supabaseUrl = $('#c-url').value.trim(); c.supabaseAnonKey = $('#c-key').value.trim(); LS.set('rist.cfg', c); location.reload(); };
  const cr = $('#c-reset'); if (cr) cr.onclick = e => { e.preventDefault(); const c = LS.get('rist.cfg', {}); delete c.supabaseUrl; delete c.supabaseAnonKey; LS.set('rist.cfg', c); location.reload(); };
  $('#map-styles').onclick = e => { const b = e.target.closest('[data-style]'); if (!b) return; setMapStyle(b.dataset.style); toast('Stile mappa cambiato'); renderProfilo(); };
  $('#g-save').onclick = () => { const c = LS.get('rist.cfg', {}); c.googleApiKey = $('#g-key').value.trim(); LS.set('rist.cfg', c); location.reload(); };
  const out = $('#c-out'); if (out) out.onclick = async () => { await store.sb.auth.signOut(); location.reload(); };
  const lf = $('#login'); if (lf) {
    const go = async (signup) => {
      const email = $('#l-mail').value.trim(), password = $('#l-pw').value;
      if (!email || password.length < 6) { $('#l-msg').textContent = 'Email e password (almeno 6 caratteri).'; return; }
      $('#l-msg').textContent = '…';
      const { data, error } = signup ? await store.sb.auth.signUp({ email, password }) : await store.sb.auth.signInWithPassword({ email, password });
      if (error) { $('#l-msg').textContent = error.message; return; }
      if (signup && !data.session) { $('#l-msg').textContent = 'Account creato: conferma dal link nella mail, poi accedi.'; return; }
      location.reload();
    };
    lf.onsubmit = e => { e.preventDefault(); go(false); };
    $('#l-new').onclick = () => go(true);
  }
  const ci = $('#c-import'); if (ci) ci.onclick = async () => {
    const d = LS.get('rist.data', { places: {}, ratings: {} });
    for (const p of Object.values(d.places)) await store.upsertPlace(p);
    for (const pid in d.ratings) for (const per in d.ratings[pid]) await store.upsertRating(d.ratings[pid][per]);
    LS.set('rist.data', { places: {}, ratings: {}, photos: {} }); toast('Dati copiati nel cloud'); renderAll(); renderProfilo();
  };
  $('#b-exp').onclick = () => {
    const blob = new Blob([JSON.stringify({ places: S.places, ratings: S.ratings }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tavolo-per-due-backup.json'; a.click();
  };
  $('#b-imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text()); let n = 0;
      for (const p of Object.values(d.places || {})) { await store.upsertPlace(p); n++; }
      for (const pid in d.ratings || {}) for (const per in d.ratings[pid]) await store.upsertRating(d.ratings[pid][per]);
      $('#b-msg').textContent = `Importati ${n} locali.`; renderAll();
    } catch { $('#b-msg').textContent = 'File non valido.'; }
  };
}

/* ---------- navigazione ---------- */
function setView(v) {
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
  $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (v === 'mappa') setTimeout(() => map.invalidateSize(), 50);
  if (v === 'lista') renderList();
  if (v === 'stats') renderStats();
  if (v === 'gioco') renderGioco();
  if (v === 'profilo') renderProfilo();
}
function setMode(m) {
  hidePreview(); S.mode = m; $$('#mode-chips .chip').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('#btn-zona').hidden = true; renderMap();
  if (m !== 'tutti') {
    const pts = visiblePlaces().filter(p => p.lat != null).map(p => [p.lat, p.lng]);
    if (pts.length && !map.getBounds().contains(L.latLngBounds(pts))) map.fitBounds(L.latLngBounds(pts).pad(.15), { maxZoom: 15 });
    if (!pts.length) toast(m === 'provati' ? 'Nessun locale provato ancora' : 'Nessun locale salvato ancora');
  }
}
function renderAll() {
  renderMap();
  if ($('#view-lista').classList.contains('active')) renderList(); else { const all = Object.values(S.places); $('#cnt-dp').textContent = all.filter(p => p.stato !== 'provato').length || ''; $('#cnt-pr').textContent = all.filter(p => p.stato === 'provato').length || ''; }
  if ($('#view-stats').classList.contains('active')) renderStats();
  if ($('#view-gioco').classList.contains('active')) renderGioco();
  checkGameAlert();
}
function askWho() {
  if (ME && PERSONE.some(p => p.id === ME)) return;
  $('#chisei-btns').innerHTML = PERSONE.map(p => `<button class="person-btn" data-me="${esc(p.id)}" style="background:${esc(p.colore)}">${esc(p.nome)}</button>`).join('');
  $('#chisei').hidden = false;
  $('#chisei-btns').onclick = e => { const b = e.target.closest('[data-me]'); if (!b) return; ME = b.dataset.me; LS.set('rist.me', ME); $('#chisei').hidden = true; };
}

/* ---------- avvio ---------- */
async function start() {
  initMap();
  $('#tabbar').onclick = e => { const b = e.target.closest('button'); if (b) setView(b.dataset.view); };
  $('#mode-chips').onclick = e => { const b = e.target.closest('.chip'); if (b) setMode(b.dataset.mode); };
  $('#lista-tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.listTab = b.dataset.tab; $$('#lista-tabs button').forEach(x => x.classList.toggle('on', x === b)); renderList(); };
  $('#lista-q').oninput = renderList;
  $('#lista').onclick = e => { const c = e.target.closest('.card'); if (c) openDetail(c.dataset.id); };
  $('#search-form').onsubmit = e => { e.preventDefault(); $('#search-input').blur(); searchZone($('#search-input').value.trim()); };
  $('#btn-zona').onclick = () => searchZone('');
  map.on('click', hidePreview);
  $('#btn-elenco').onclick = () => { hidePreview(); renderResults(); $('#risultati').hidden = false; };
  $('#rp-close').onclick = () => $('#risultati').hidden = true;
  $('#rp-sort').onchange = renderResults;
  $('#rp-list').onclick = e => {
    const c = e.target.closest('.card'); if (!c) return; const p = getPlace(c.dataset.id); if (!p) return;
    $('#risultati').hidden = true; map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16)); openDetail(p.id);
  };
  $('#sheet').onclick = e => { if (e.target.id === 'sheet') closeDetail(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeDetail(); $('#filtri').hidden = true; } });
  $('#btn-locate').onclick = () => {
    if (!navigator.geolocation) return toast('Posizione non disponibile');
    navigator.geolocation.getCurrentPosition(pos => {
      S.userPos = [pos.coords.latitude, pos.coords.longitude];
      map.setView(S.userPos, 16);
      if (!window._me) window._me = L.circleMarker(S.userPos, { radius: 8, color: '#fff', weight: 3, fillColor: '#2b6fb3', fillOpacity: 1 }).addTo(map); else window._me.setLatLng(S.userPos);
      setTimeout(() => searchZone(''), 400);
    }, () => toast('Non riesco a leggere la posizione'), { enableHighAccuracy: true, timeout: 10000 });
  };
  bindFilters();
  $('#filtri-badge').hidden = $('#filtri-badge-2').hidden = !filtersActive();

  // archivio
  if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase) {
    try {
      store = new SupaStore(CFG.supabaseUrl, CFG.supabaseAnonKey);
      const sess = await store.session();
      if (sess) { await store.load(); store.subscribe(() => { renderAll(); if (sheetId && !ratingEdit) renderDetail(); if (previewId) showPreview(previewId); }); }
      else authNeeded = true;
    } catch (e) { console.error(e); toast('Cloud non raggiungibile: ' + e.message, 5000); store = new LocalStore(); await store.load(); }
  } else { store = new LocalStore(); await store.load(); }

  renderAll();
  if (authNeeded) { setView('profilo'); toast('Accedi per vedere la vostra lista', 4000); }
  askWho();
  searchZone('');
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
})();
