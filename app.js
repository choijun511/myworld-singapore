// MyWorld, a walk-to-collect card game for the cities in cities.js.
// Every story is a card (data/cards.json: rarity 1–5, significance 1–5, xp). Cards wait on the map as
// face-down card backs; walking (or placing yourself) within DISCOVER_RADIUS collects them through a reveal.
// Progress lives in this browser and, once Firebase is configured (auth.js), in the player's account.

const CITY_IDS = Object.keys(CITIES);
const bounds = (id) => L.latLngBounds(CITIES[id].bounds);
const cityAt = (ll) => CITY_IDS.find((id) => bounds(id).contains(ll));
const DISCOVER_RADIUS = 200; // metres
const STORY_FILES = ['landmark', 'history', 'name', 'hidden', 'collection'];
const TYPES = ['landmark', 'history', 'name', 'hidden', 'collection'];
const MARKER_W = { 1: 18, 2: 21, 3: 24, 4: 28, 5: 32 }; // card-back marker width by significance
const NEARBY_ROWS = 30;
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const FOUND_KEY = 'myworld.found';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const sleep = (ms) => new Promise((r) => setTimeout(r, reduceMotion.matches ? 0 : ms));

// ---------- i18n ----------
let lang = 'zh';
try { lang = localStorage.getItem('myworld.lang') || (navigator.language.startsWith('zh') ? 'zh' : 'en'); } catch (e) { /* storage blocked */ }
const t = (key, vars = {}) => (I18N[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
const typeName = (ty) => t('t_' + ty);
const tierName = (r) => t('r' + r);

function applyI18n() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = t('title');
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
}

// ---------- state ----------
let city = 'sg';
try { city = localStorage.getItem('myworld.city') || city; } catch (e) { /* storage blocked */ }
const askedCity = new URLSearchParams(location.search).get('city');
if (CITIES[askedCity]) city = askedCity;
if (!CITIES[city]) city = 'sg';
const cityName = (id = city) => (lang === 'zh' ? CITIES[id].zh : CITIES[id].en);
let me = null;
let view = 'map';
let showMore = false;
let stories = [];
let cards = {}; // every city's cards, by key
const cityCards = {}; // city id -> keys of its cards
let total = 0;
let watchId = null;
let filter = { rarity: 0, type: 'all', own: 'all' };
let found = readLocal(); // { cardKey: ms collected }

function readLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem(FOUND_KEY) || '{}');
    if (Array.isArray(raw)) return Object.fromEntries(raw.map((k) => [k, Date.now()])); // older format
    return raw && typeof raw === 'object' ? raw : {};
  } catch (e) { return {}; }
}
function saveLocal() { try { localStorage.setItem(FOUND_KEY, JSON.stringify(found)); } catch (e) { /* storage blocked */ } }

const $ = (s) => document.querySelector(s);
const fmtDist = (d) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
const fmtNum = (n) => Number(n).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isFound = (s) => Object.prototype.hasOwnProperty.call(found, s.key);
const cardOf = (s) => cards[s.key] || { no: 0, rarity: 1, importance: 1, xp: 20, stats: null };
const byKey = (k) => stories.find((s) => s.key === k);

let toastTimer = null;
function toast(msg, ms = 2800) {
  const el = $('#toast');
  if (!msg) { el.hidden = true; return; }
  el.textContent = msg;
  el.hidden = false;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- level ----------
const xpFor = (level) => Math.round(60 * Math.pow(level - 1, 1.5)); // total xp needed to reach a level
function levelOf(xp) { let L = 1; while (xpFor(L + 1) <= xp) L++; return L; }
// XP and level count every city; the counters on screen count the current one.
const totalXP = () => Object.keys(found).reduce((n, k) => n + (cards[k]?.xp || 0), 0);

// ---------- map ----------
const map = L.map('map', { zoomControl: false, minZoom: 9, maxZoom: 19, maxBounds: bounds(city).pad(0.25) });
map.fitBounds(CITIES[city].view);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
const base = L.maplibreGL({
  style: MAP_STYLE,
  attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const gl = base.getMaplibreMap();

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Repaint the Liberty style in the game's bright palette; labels follow the UI language.
function themeMap() {
  if (!gl.isStyleLoaded()) return;
  const c = { land: cssVar('--m-land'), water: cssVar('--m-water'), green: cssVar('--m-green'), road: cssVar('--m-road'), building: cssVar('--m-building'), label: cssVar('--m-label'), halo: cssVar('--m-halo') };
  const set = (id, prop, val) => { try { gl.setPaintProperty(id, prop, val); } catch (e) { /* layer lacks prop */ } };
  const field = lang === 'zh'
    ? ['coalesce', ['get', 'name:zh-Hans'], ['get', 'name:zh'], ['get', 'name']]
    : ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
  for (const layer of gl.getStyle().layers) {
    const id = layer.id;
    if (layer.type === 'background') set(id, 'background-color', c.land);
    else if (layer.type === 'raster') set(id, 'raster-opacity', 0);
    else if (layer.type === 'fill' || layer.type === 'fill-extrusion') {
      const p = layer.type === 'fill' ? 'fill' : 'fill-extrusion';
      if (/water/.test(id)) set(id, `${p}-color`, c.water);
      else if (/park|wood|grass|landcover|forest|wetland|garden|cemetery/.test(id)) { set(id, `${p}-color`, c.green); set(id, 'fill-pattern', undefined); }
      else if (/building/.test(id)) set(id, `${p}-color`, c.building);
      else set(id, `${p}-color`, c.land);
    } else if (layer.type === 'line') {
      if (/water|river|stream/.test(id)) set(id, 'line-color', c.water);
      else if (/road|highway|bridge|tunnel|street|path|motorway|primary|secondary|minor/.test(id) && !/casing/.test(id)) set(id, 'line-color', c.road);
    } else if (layer.type === 'symbol') {
      if (/poi|transit|airport|shield/.test(id)) { gl.setLayoutProperty(id, 'visibility', 'none'); continue; }
      set(id, 'text-color', c.label);
      set(id, 'text-halo-color', c.halo);
      const tf = gl.getLayoutProperty(id, 'text-field');
      if (tf && JSON.stringify(tf).includes('name')) gl.setLayoutProperty(id, 'text-field', field);
    }
  }
}
document.body.classList.add('map-raw');
gl.on('load', () => { themeMap(); document.body.classList.remove('map-raw'); });

const meMarker = L.marker(CITIES[city].start, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [22, 22] }), zIndexOffset: 3000, keyboard: false });
const ring = L.circle(CITIES[city].start, { radius: DISCOVER_RADIUS, color: 'currentColor', weight: 2, dashArray: '6 8', fillColor: 'currentColor', fillOpacity: 0.08, className: 'ring', interactive: false });

// A cluster takes the colour of the rarest face-down card inside it, so rare finds pull you in.
const storyCluster = L.markerClusterGroup({
  maxClusterRadius: 44, disableClusteringAtZoom: 15, showCoverageOnHover: false, spiderfyOnMaxZoom: true,
  iconCreateFunction: (cl) => {
    const kids = cl.getAllChildMarkers();
    const top = Math.max(1, ...kids.filter((m) => !m.options.found).map((m) => m.options.rarity || 1));
    const n = kids.length;
    const size = n < 10 ? 38 : n < 40 ? 44 : 52;
    return L.divIcon({ className: '', html: `<div class="cl r${top}">${n}</div>`, iconSize: [size, size] });
  },
}).addTo(map);
const moreCluster = L.markerClusterGroup({
  maxClusterRadius: 40, disableClusteringAtZoom: 17, showCoverageOnHover: false, chunkedLoading: true,
  iconCreateFunction: (cl) => L.divIcon({ className: '', html: `<div class="cl cl--more">${cl.getChildCount()}</div>`, iconSize: [32, 32] }),
});

// ---------- Wikipedia API ----------
async function api(params, l = lang) {
  const url = new URL(`https://${l}.wikipedia.org/w/api.php`);
  Object.entries({ format: 'json', origin: '*', formatversion: 2, ...params }).forEach(([k, v]) => url.searchParams.set(k, v));
  if (l === 'zh') url.searchParams.set('variant', 'zh-cn');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Wikipedia API ${res.status}`);
  return res.json();
}

// ---------- stories and cards ----------
// Every city's card values load up front: they are small, and the level counts cards from all cities.
const cardsReady = Promise.all(CITY_IDS.map((id) =>
  fetch(`data/${id}/cards.json`).then((r) => (r.ok ? r.json() : { cards: {} })).catch(() => ({ cards: {} }))
    .then((d) => { Object.assign(cards, d.cards || {}); cityCards[id] = Object.keys(d.cards || {}); })));

let loadToken = 0;
async function loadStories() {
  const token = ++loadToken;
  const id = city;
  const [files] = await Promise.all([
    Promise.allSettled(STORY_FILES.map((f) => fetch(`data/${id}/stories/${f}.json`).then((r) => (r.ok ? r.json() : [])))),
    cardsReady,
  ]);
  if (token !== loadToken) return;
  const curated = files.flatMap((r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []));
  stories = curated
    .filter((s) => TYPES.includes(s.type) && Number.isFinite(s.lat) && Number.isFinite(s.lon))
    .map((s) => ({ ...s, key: `story:${s.type}:${s.id}`, ll: L.latLng(s.lat, s.lon) }))
    .sort((a, b) => cardOf(a).no - cardOf(b).no);
  total = stories.length;
  pickPreviews();
  announcePreviews();
  if (me) discover();
  renderAll();
  loadStoryMeta().then(() => { if (token === loadToken) renderAll(); });
}

// Card art and zh article titles, 50 English titles per request.
async function loadStoryMeta() {
  const titles = [...new Set(stories.map((s) => s.wiki_en).filter(Boolean))];
  const meta = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    try {
      const data = await api({
        action: 'query', titles: titles.slice(i, i + 50).join('|'), redirects: 1,
        prop: 'pageimages|langlinks', piprop: 'thumbnail', pithumbsize: 400, pilimit: 'max', lllang: 'zh', lllimit: 'max',
      }, 'en');
      const back = new Map();
      (data.query.normalized || []).forEach((r) => back.set(r.to, r.from));
      (data.query.redirects || []).forEach((r) => back.set(r.to, back.get(r.from) || r.from));
      for (const p of data.query.pages || []) meta.set(back.get(p.title) || p.title, { thumb: p.thumbnail?.source, zh: p.langlinks?.[0]?.title });
    } catch (e) { console.warn('story metadata unavailable', e); }
  }
  for (const s of stories) {
    const m = meta.get(s.wiki_en) || {};
    s.thumb = m.thumb;
    s.wiki_zh = s.wiki_zh || m.zh;
  }
}

const L10N = (s) => ({
  title: (lang === 'zh' ? s.title_zh : s.title_en) || s.title_en || s.title_zh,
  hook: lang === 'zh' ? s.hook_zh : s.hook_en,
  story: lang === 'zh' ? s.story_zh : s.story_en,
  where: lang === 'zh' ? s.where_zh : s.where_en,
});
const glyph = (s) => (s.type === 'history' ? String(s.year) : ({ landmark: '★', name: lang === 'zh' ? '名' : 'Aa', hidden: '!', collection: '◆' })[s.type]);
const starRow = (n, cls = 'tc-stars') => `<span class="${cls}" role="img" aria-label="${esc(t('importance'))} ${n}/5">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
const gems = (r) => `<span class="tc-gems" aria-hidden="true">${'◆'.repeat(r)}<span class="off">${'◆'.repeat(5 - r)}</span></span>`;

// ---------- today's previews ----------
// Each day every city turns a few uncollected cards face up, so you can see what you would be walking to.
// A preview is not a collected card: it earns no XP and stays face down in the card book.
const PEEK_COUNT = 3;
function seeded(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
const today = () => new Date().toISOString().slice(0, 10);
let peekSet = new Set();
function pickPreviews() {
  const rand = seeded(`${today()}:${city}`);
  const pool = stories.filter((s) => !isFound(s)).map((s) => ({ s, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.s);
  // One of them is epic or legendary when the city still has one waiting: that is the lure.
  const rare = pool.find((s) => cardOf(s).rarity >= 4);
  const picks = rare ? [rare, ...pool.filter((s) => s !== rare)] : pool;
  peekSet = new Set(picks.slice(0, PEEK_COUNT).map((s) => s.key));
}
const isPeek = (s) => !isFound(s) && peekSet.has(s.key);
function announcePreviews() {
  const mark = `${today()}:${city}`;
  let seen = '';
  try { seen = localStorage.getItem('myworld.peek') || ''; } catch (e) { /* storage blocked */ }
  if (!peekSet.size || seen === mark) return;
  try { localStorage.setItem('myworld.peek', mark); } catch (e) { /* storage blocked */ }
  setTimeout(() => toast(t('peek_toast', { n: peekSet.size }), 4200), 1200);
}

// A trading card: a front and a back in one flipping element. `back` shows it face down.
function cardHTML(s, { mini = false, back = !isFound(s), rarity } = {}) {
  const c = cardOf(s);
  const r = rarity || c.rarity;
  const { title, hook } = L10N(s);
  const art = s.thumb ? `<img src="${esc(s.thumb)}" alt="" loading="lazy" width="400" height="300">` : `<span class="tc-glyph" aria-hidden="true">${esc(glyph(s))}</span>`;
  const peek = !back && isPeek(s);
  return `<div class="tcard r${r}${mini ? ' tcard--mini' : ''}${back ? ' is-back' : ''}${peek ? ' is-peek' : ''}">
    <div class="tcard-inner">
      <div class="tcard-face tcard-front">
        ${peek ? `<span class="tc-peek">${esc(t('peek_badge'))}</span>` : ''}
        <div class="tc-top"><span class="tc-type">${esc(typeName(s.type))}</span>${starRow(c.importance)}</div>
        <div class="tc-art">${art}</div>
        <div class="tc-name">${esc(title)}</div>
        <div class="tc-rar">${gems(c.rarity)}<span>${esc(tierName(c.rarity))}</span></div>
        <div class="tc-flavor">${esc(hook || '')}</div>
        <div class="tc-foot"><span>No.${String(c.no).padStart(3, '0')}/${total}</span><span>+${c.xp} XP</span></div>
      </div>
      <div class="tcard-face tcard-back">
        <div class="tc-emblem">?</div>
        <div class="tc-back-foot"><span class="tc-tier">${esc(tierName(r))}</span>${starRow(c.importance)}</div>
      </div>
    </div>
  </div>`;
}

// Pointer tilt and holo shine for a big card.
function tiltable(el) {
  const card = el.querySelector('.tcard');
  if (!card || reduceMotion.matches) return;
  const move = (e) => {
    const r = card.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    card.classList.add('is-tilting');
    card.style.setProperty('--ry', `${(x - 0.5) * 26}deg`);
    card.style.setProperty('--rx', `${(0.5 - y) * 22}deg`);
    card.style.setProperty('--mx', `${x * 100}%`);
    card.style.setProperty('--my', `${y * 100}%`);
  };
  const leave = () => {
    card.classList.remove('is-tilting');
    ['--rx', '--ry'].forEach((p) => card.style.removeProperty(p));
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('pointerup', leave);
  el.addEventListener('pointercancel', leave); // a swipe that turns into a scroll
}

// ---------- discovery and the reveal ----------
const queue = [];
let revealing = false;

function discover() {
  if (!me) return [];
  const fresh = stories.filter((s) => !isFound(s) && me.distanceTo(s.ll) <= DISCOVER_RADIUS);
  const now = Date.now();
  const before = levelOf(totalXP());
  fresh.forEach((s) => { found[s.key] = now; });
  if (fresh.length) {
    persist();
    // Save the best for last: commons first, the legendary at the end.
    queue.push(...fresh.sort((a, b) => cardOf(a).rarity - cardOf(b).rarity));
    queue.levelFrom = queue.levelFrom ?? before;
    if (!revealing) runReveal();
  }
  return fresh;
}

function setRevealRarity(r) {
  const box = $('#reveal');
  box.className = `reveal r${r}${box.classList.contains('is-in') ? ' is-in' : ''}`;
}

async function runReveal() {
  revealing = true;
  const box = $('#reveal');
  const stage = $('#reveal-stage');
  const btn = $('#reveal-btn');
  const more = $('#reveal-more');
  const totalCount = queue.length;
  let index = 0;
  box.hidden = false;
  while (queue.length) {
    const s = queue.shift();
    index++;
    const c = cardOf(s);
    // 1. a plain card back drops in above a row of five rarity gems
    setRevealRarity(1);
    box.classList.remove('is-open', 'is-in', 'is-lock', 'is-shake');
    box.scrollTop = 0;
    stage.innerHTML = cardHTML(s, { back: true, rarity: 1 });
    $('#reveal-title').textContent = t('new_card');
    const sub = $('#reveal-sub');
    sub.innerHTML = `<span class="ladder" aria-hidden="true">${[1, 2, 3, 4, 5].map((r) => `<i class="gem r${r}"></i>`).join('')}</span><span class="ladder-label"></span>`;
    const gemEls = sub.querySelectorAll('.gem');
    const label = sub.querySelector('.ladder-label');
    $('#reveal-hook').textContent = '';
    more.hidden = true;
    btn.hidden = true;
    void box.offsetWidth;
    box.classList.add('is-in');
    await sleep(650);
    // 2. the gems light one by one, quicker each step, and the back takes each tier's colour
    const card = stage.querySelector('.tcard');
    const STEP = [0, 460, 400, 340, 300];
    for (let r = 1; r <= c.rarity; r++) {
      setRevealRarity(r);
      card.className = `tcard r${r} is-back`;
      card.querySelector('.tc-tier').textContent = tierName(r);
      gemEls[r - 1].classList.add('on');
      label.textContent = tierName(r);
      label.className = 'ladder-label';
      void label.offsetWidth;
      label.classList.add('is-step');
      if (r > 1) {
        stageFx(stage, 'pulse');
        stageFx(stage, 'stage-flash');
        box.classList.remove('is-charge');
        void box.offsetWidth;
        box.classList.add('is-charge');
      }
      await sleep(r === c.rarity ? 260 : STEP[r]);
    }
    // 3. lock in on the real tier: a bigger pulse, and a shake for epic and legendary
    box.classList.remove('is-charge');
    box.classList.add('is-lock');
    if (c.rarity >= 4) box.classList.add('is-shake');
    stageFx(stage, 'pulse pulse--big');
    label.className = 'ladder-label is-final';
    $('#reveal-title').textContent = c.rarity >= 3 ? t('new_rare', { r: tierName(c.rarity) }) : t('new_card');
    await sleep(c.rarity >= 4 ? 700 : 420);
    // 4. wait for a tap to flip
    btn.hidden = false;
    btn.textContent = t('tap_flip');
    await new Promise((resolve) => {
      const go = () => { stage.removeEventListener('click', go); btn.removeEventListener('click', go); resolve(); };
      stage.addEventListener('click', go);
      btn.addEventListener('click', go);
      btn.focus({ preventScroll: true });
    });
    // 5. flip, flash and burst
    card.classList.remove('is-back');
    box.classList.add('is-open');
    burst(box, 10 + c.rarity * 6);
    $('#reveal-title').textContent = c.rarity >= 3 ? t('new_rare', { r: tierName(c.rarity) }) : L10N(s).title;
    $('#reveal-sub').textContent = t('xp_gain', { xp: c.xp });
    $('#reveal-hook').textContent = L10N(s).story || '';
    stageFx(stage, 'pulse pulse--big');
    tiltable(stage);
    await sleep(400);
    more.textContent = t('read_story');
    more.hidden = false;
    more.onclick = () => openCard(s, { fromReveal: true });
    btn.textContent = queue.length ? t('next_card', { i: index + 1, n: totalCount }) : t('collect');
    await new Promise((resolve) => btn.addEventListener('click', resolve, { once: true }));
  }
  box.hidden = true;
  box.classList.remove('is-in', 'is-open');
  more.onclick = null;
  revealing = false;
  const after = levelOf(totalXP());
  if (queue.levelFrom != null && after > queue.levelFrom) toast(t('level_up', { n: after }), 3600);
  else nudgeSignIn();
  queue.levelFrom = null;
  renderAll();
}

// Once, after the third card, suggest signing in so the cards are not tied to this phone.
function nudgeSignIn() {
  if (!window.Cloud?.enabled || Cloud.user || Object.keys(found).length < 3) return;
  try {
    if (localStorage.getItem('myworld.nudged')) return;
    localStorage.setItem('myworld.nudged', '1');
  } catch (e) { return; }
  toast(t('nudge_sign_in'), 5200);
}

function stageFx(stage, cls) {
  if (reduceMotion.matches) return;
  const el = document.createElement('div');
  el.className = cls;
  stage.appendChild(el);
  setTimeout(() => el.remove(), 1000);
}

function burst(box, n) {
  if (reduceMotion.matches) return;
  const flash = document.createElement('div');
  flash.className = 'reveal-flash';
  box.appendChild(flash);
  for (let i = 0; i < n; i++) {
    const p = document.createElement('span');
    p.className = 'spark';
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
    const d = 140 + Math.random() * 160;
    p.style.setProperty('--dx', `${Math.cos(a) * d}px`);
    p.style.setProperty('--dy', `${Math.sin(a) * d}px`);
    box.appendChild(p);
  }
  setTimeout(() => box.querySelectorAll('.spark, .reveal-flash').forEach((el) => el.remove()), 1000);
}

// ---------- persistence ----------
let saveTimer = null;
// replace: overwrite the cloud copy instead of merging into it (start over).
function persist({ replace = false } = {}) {
  saveLocal();
  if (!window.Cloud?.user) return;
  clearTimeout(saveTimer);
  setSync('syncing');
  saveTimer = setTimeout(() => {
    Cloud.save(found, { replace }).then(() => setSync('synced')).catch((e) => setSync('failed', e));
  }, replace ? 0 : 800);
}

// Sync state shown on the account card: idle | syncing | synced | failed.
let sync = { state: 'idle', e: null };
function setSync(state, e = null) {
  sync = { state, e };
  syncNote();
}

function syncNote() {
  const el = $('#sync-note');
  if (!el) return;
  const u = window.Cloud?.user;
  let text;
  if (!window.Cloud?.enabled) text = t('local_device');
  else if (!u) text = t(Cloud.inAppBrowser ? 'in_app_browser' : 'local_only');
  else if (sync.state === 'syncing') text = t('syncing');
  else if (sync.state === 'failed') text = t('sync_failed', { e: sync.e?.code || sync.e?.message || '' });
  else text = t('synced_n', { n: Object.keys(found).length });
  el.textContent = text;
  el.dataset.state = u ? sync.state : 'local';
}

const GOOGLE_G = '<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';

function renderAccount() {
  const box = $('#account-box');
  if (!window.Cloud?.enabled) { box.hidden = true; return; }
  box.hidden = false;
  const u = Cloud.user;
  if (u) {
    const initial = esc((u.displayName || u.email || '?').trim().charAt(0).toUpperCase());
    const avatar = u.photoURL
      ? `<img class="acct-avatar" src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer" />`
      : `<span class="acct-avatar acct-avatar--letter">${initial}</span>`;
    box.innerHTML = `<div class="acct-user">${avatar}
        <div class="acct-who"><p class="acct-name">${esc(u.displayName || t('explorer'))}</p><p class="acct-mail">${esc(u.email || '')}</p></div>
      </div>
      <p class="acct-sync" id="sync-note"></p>
      <button type="button" class="btn btn--ghost btn--small" id="account" data-act="out">${esc(t('sign_out'))}</button>`;
  } else {
    box.innerHTML = `<p class="acct-pitch">${esc(t('sign_in_pitch'))}</p>
      <button type="button" class="btn-google" id="account" data-act="in">${GOOGLE_G}<span>${esc(t('sign_in'))}</span></button>
      <p class="acct-sync" id="sync-note"></p>`;
  }
  syncNote();
}

async function onAuth(u) {
  renderAccount();
  renderHud();
  if (!u) { setSync('idle'); return; }
  setSync('syncing');
  try {
    const remote = await Cloud.load();
    const before = Object.keys(found).length;
    const localOnly = Object.keys(found).filter((k) => !(k in remote)).length;
    for (const [k, v] of Object.entries(remote)) found[k] = found[k] ? Math.min(found[k], v) : v;
    saveLocal();
    await Cloud.save(found);
    setSync('synced');
    renderAll();
    const added = Object.keys(found).length - before;
    if (justSignedIn) {
      justSignedIn = false;
      toast(t('signed_in', { name: u.displayName || u.email || '' }) + (localOnly ? t('merged_local', { n: localOnly }) : '') + (added ? t('merged_cloud', { n: added }) : ''), 4200);
    }
  } catch (e) {
    setSync('failed', e);
  }
}
let justSignedIn = false;

// ---------- "more" layer ----------
const SKIP = ['mrt station', 'lrt station', 'bus interchange', 'constituenc', 'planning area', 'subzone', 'schools in', '地铁站', '轻轨站', '选区'];
const datasets = {};
async function loadDataset(l) {
  const id = `${city}-${l}`;
  if (datasets[id]) return datasets[id];
  const res = await fetch(`data/${city}/more-${l}.json`);
  if (!res.ok) throw new Error(`data/${city}/more-${l}.json ${res.status}`);
  const { pages } = await res.json();
  datasets[id] = pages
    .filter((p) => !SKIP.some((k) => ((p.c || []).join(' | ') + ' | ' + (p.d || '') + ' | ' + p.t).toLowerCase().includes(k)))
    .map((p) => ({ key: `${l}:${p.id}`, more: true, wikiLang: l, title: p.t, hook: p.d, ll: L.latLng(p.lat, p.lon) }));
  return datasets[id];
}

async function renderMore() {
  moreCluster.clearLayers();
  if (!showMore) { moreCluster.remove(); return; }
  try {
    const want = city;
    const pages = await loadDataset(lang);
    if (want !== city || !showMore) return;
    const taken = new Set(stories.flatMap((s) => [s.wiki_en, s.wiki_zh]).filter(Boolean));
    moreCluster.addLayers(pages.filter((p) => !taken.has(p.title)).map((p) =>
      L.marker(p.ll, { icon: L.divIcon({ className: '', html: '<div class="mk-more"></div>', iconSize: [12, 12] }) })
        .bindTooltip(esc(p.title), { className: 'tip', direction: 'top' })
        .on('click', () => openMore(p))));
    moreCluster.addTo(map);
  } catch (e) {
    toast(t('load_failed', { e: e.message }));
  }
}

// ---------- render ----------
function renderAll() {
  renderHud();
  renderMarkers();
  if (view === 'nearby') renderNearby();
  if (view === 'book') renderBook();
  if (view === 'me') renderMe();
  if (view === 'cities') renderCities();
}

// ---------- cities ----------
function renderCities() {
  $('#city-list').innerHTML = CITY_IDS.map((id) => {
    const keys = cityCards[id] || [];
    const got = keys.filter((k) => k in found).length;
    return `<button type="button" class="city-row" data-city="${id}" aria-pressed="${id === city}">
      <span class="city-row-name">${esc(cityName(id))}</span>
      <span class="city-row-count">${keys.length ? esc(t('book_progress', { f: got, n: keys.length })) : ''}</span>
      <span class="nrow-bar"><span style="transform: scaleX(${keys.length ? (got / keys.length).toFixed(3) : 0})"></span></span>
    </button>`;
  }).join('');
}

function switchCity(id, { keepView = false, keepWatch = false } = {}) {
  if (!CITIES[id]) return;
  if (id !== city) {
    city = id;
    try { localStorage.setItem('myworld.city', id); } catch (e) { /* storage blocked */ }
    if (!keepWatch && watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; $('#locate').classList.remove('is-tracking'); }
    me = null;
    meMarker.remove();
    ring.remove();
    stories = [];
    total = 0;
    storyCluster.clearLayers();
    map.setMaxBounds(bounds(id).pad(0.25));
    if (!keepView) map.fitBounds(CITIES[id].view, { animate: false });
    loadStories();
    renderMore();
  }
  if (view === 'cities') go('map');
}

function renderHud() {
  const xp = totalXP();
  const L = levelOf(xp);
  const from = xpFor(L), to = xpFor(L + 1);
  $('#lv-badge').textContent = L;
  $('#hud-name').textContent = window.Cloud?.user?.displayName || t('explorer');
  $('#hud-xp').textContent = t('xp_of', { xp: fmtNum(xp), next: fmtNum(to) });
  $('#xp-fill').style.transform = `scaleX(${Math.min(1, (xp - from) / (to - from))})`;
  $('#count-num').textContent = stories.filter(isFound).length;
  $('#count-of').textContent = `/${total}`;
  $('#city-name').textContent = cityName();
}

function renderMarkers() {
  storyCluster.clearLayers();
  storyCluster.addLayers(stories.map((s) => {
    const f = isFound(s);
    const c = cardOf(s);
    let html, size;
    if (f) {
      size = [32, 32];
      html = `<div class="mk r${c.rarity}"><div class="mk-found">${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : esc(glyph(s)).slice(0, 2)}</div></div>`;
    } else if (isPeek(s)) {
      size = [40, 54];
      html = `<div class="mk mk--peek r${c.rarity}"><div class="mk-peek">${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : `<b>${esc(glyph(s)).slice(0, 4)}</b>`}<span>${esc(t('peek_badge'))}</span></div></div>`;
    } else {
      const w = MARKER_W[c.importance];
      size = [w, Math.round(w * 1.36)];
      html = `<div class="mk r${c.rarity}"><div class="mk-back">?</div></div>`;
    }
    const peek = isPeek(s);
    const tip = f || peek ? esc(L10N(s).title) : `${esc(tierName(c.rarity))} ${'★'.repeat(c.importance)}`;
    return L.marker(s.ll, { icon: L.divIcon({ className: '', html, iconSize: size }), found: f, rarity: c.rarity, zIndexOffset: f ? 0 : peek ? 1000 : c.rarity * 100 })
      .bindTooltip(tip, { className: 'tip', direction: 'top', offset: [0, -size[1] / 2] })
      .on('click', () => openCard(s));
  }));
}

function peekSection() {
  const peeks = stories.filter(isPeek);
  if (!peeks.length) return '';
  return `<section class="peek-block">
    <h3>${esc(t('peek_title'))}</h3>
    <p>${esc(t('peek_note'))}</p>
    <div class="peek-row">${peeks.map((s) => `<button type="button" data-key="${esc(s.key)}" aria-label="${esc(L10N(s).title)}">${cardHTML(s, { mini: true, back: false })}${me ? `<span class="peek-dist">${esc(fmtDist(me.distanceTo(s.ll)))}</span>` : ''}</button>`).join('')}</div>
  </section>`;
}

function renderNearby() {
  const list = $('#nearby-list');
  const head = peekSection();
  if (!me) { list.innerHTML = `${head}<p class="empty">${esc(t('need_pos'))}</p>`; return; }
  const locked = stories.filter((s) => !isFound(s)).map((s) => ({ s, d: me.distanceTo(s.ll) })).sort((a, b) => a.d - b.d);
  if (!locked.length) { list.innerHTML = `<p class="empty">${esc(t('nearby_empty'))}</p>`; return; }
  list.innerHTML = head + locked.slice(0, NEARBY_ROWS).map(({ s, d }) => {
    const c = cardOf(s);
    const near = Math.max(0.04, Math.min(1, DISCOVER_RADIUS / d));
    return `<button type="button" class="nrow r${c.rarity}" data-key="${esc(s.key)}">
      ${cardHTML(s, { mini: true, back: !isPeek(s) })}
      <span>
        <span class="nrow-title">${esc(isPeek(s) ? L10N(s).title : t('nearby_row', { r: tierName(c.rarity), c: typeName(s.type) }))}</span>
        <span class="nrow-sub">${starRow(c.importance, 'stars')} ${esc(t('meters_left', { d: fmtDist(Math.max(0, d - DISCOVER_RADIUS)) }))}</span>
        <span class="nrow-bar"><span style="transform: scaleX(${near.toFixed(3)})"></span></span>
      </span>
      <span class="nrow-dist">${esc(fmtDist(d))}</span>
    </button>`;
  }).join('');
}

function renderBook() {
  $('#book-progress').textContent = t('book_progress', { f: stories.filter(isFound).length, n: total });
  const rc = $('#rarity-chips');
  rc.innerHTML = [0, 1, 2, 3, 4, 5].map((r) => {
    const all = stories.filter((s) => !r || cardOf(s).rarity === r);
    const label = r ? `<span class="dot"></span>${esc(tierName(r))} ${all.filter(isFound).length}/${all.length}` : esc(t('r_all'));
    return `<button type="button" class="${r ? 'r' + r : ''}" data-rarity="${r}" aria-pressed="${filter.rarity === r}">${label}</button>`;
  }).join('');
  const tc = $('#type-chips');
  tc.innerHTML = ['all', ...TYPES].map((ty) =>
    `<button type="button" data-type="${ty}" aria-pressed="${filter.type === ty}">${esc(ty === 'all' ? t('t_all') : typeName(ty))}</button>`).join('');
  const got = stories.filter(isFound).length;
  $('#own-seg').innerHTML = [['all', 'own_all', total], ['got', 'own_got', got], ['left', 'own_left', total - got]]
    .map(([k, key, n]) => `<button type="button" data-own="${k}" aria-pressed="${filter.own === k}">${esc(t(key))} ${n}</button>`).join('');
  // Collected cards come first; each group keeps card-number order.
  const shown = stories
    .filter((s) => (!filter.rarity || cardOf(s).rarity === filter.rarity) && (filter.type === 'all' || s.type === filter.type)
      && (filter.own === 'all' || (filter.own === 'got') === isFound(s)))
    .sort((a, b) => isFound(b) - isFound(a) || cardOf(a).no - cardOf(b).no);
  $('#book-grid').innerHTML = shown.length
    ? shown.map((s) => `<button type="button" data-key="${esc(s.key)}" aria-label="${esc(isFound(s) ? L10N(s).title : t('unknown'))}">${cardHTML(s, { mini: true })}</button>`).join('')
    : `<p class="empty">${esc(t(filter.own === 'got' && !got ? 'book_empty_got' : 'book_empty'))}</p>`;
}

function renderMe() {
  const xp = totalXP();
  const L = levelOf(xp);
  $('#me-lv').textContent = L;
  $('#me-name').textContent = window.Cloud?.user?.displayName || t('explorer');
  $('#me-xp').textContent = t('xp_of', { xp: fmtNum(xp), next: fmtNum(xpFor(L + 1)) });
  const keys = Object.keys(cards);
  $('#rarity-tally').innerHTML = [1, 2, 3, 4, 5].map((r) => {
    const all = keys.filter((k) => cards[k].rarity === r);
    return `<li class="r${r}"><b>${all.filter((k) => k in found).length}/${all.length}</b>${esc(tierName(r))}</li>`;
  }).join('');
  syncNote();
  renderAccount();
  renderReset(false);
}

// ---------- views ----------
function go(name) {
  view = name;
  ['nearby', 'book', 'me', 'cities'].forEach((v) => { $('#' + v).hidden = v !== name; });
  document.querySelectorAll('.tabbar [data-go]').forEach((b) => {
    if (b.dataset.go === name || (name === 'me' && b.dataset.go === 'map')) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (name === 'nearby') renderNearby();
  if (name === 'book') renderBook();
  if (name === 'me') renderMe();
  if (name === 'cities') renderCities();
}

document.addEventListener('click', (e) => {
  const goBtn = e.target.closest('[data-go]');
  if (goBtn) { go(goBtn.dataset.go); return; }
  if (e.target.closest('[data-close]')) { go('map'); return; }
  const chipR = e.target.closest('[data-rarity]');
  if (chipR) { filter.rarity = +chipR.dataset.rarity; renderBook(); return; }
  const own = e.target.closest('[data-own]');
  if (own) { filter.own = own.dataset.own; renderBook(); $('#book-grid').scrollTop = 0; return; }
  const chipT = e.target.closest('[data-type]');
  if (chipT) { filter.type = chipT.dataset.type; renderBook(); return; }
  const keyed = e.target.closest('[data-key]');
  if (keyed && !keyed.closest('#reveal')) {
    const s = byKey(keyed.dataset.key);
    if (s) openCard(s);
  }
});
$('#open-me').addEventListener('click', () => go('me'));

// ---------- the card viewer ----------
const HISTORY_HEADING = /^(history|background|events|the (riots?|incident|attack|battle)|aftermath|历史|沿革|背景|经过|事件经过|歷史)/i;
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const YEAR_RE = new RegExp(
  `(?:\\b(?:in|In|since|Since|until|Until|by|By|from|From|to|during|During|of|early|late|mid-?|the|The)\\s+(?:the\\s+)?|\\b(?:${MONTHS})\\s+(?:\\d{1,2},?\\s+)?)(1[3-9]\\d\\d|20[0-2]\\d)\\b|(1[3-9]\\d\\d|20[0-2]\\d)\\s*年`);
const END_SECTIONS = /^(references|notes|see also|further reading|bibliography|external links|sources|citations|参考|参见|注释|外部链接|延伸阅读|參考|參見|外部連結)/i;

function parseSections(text) {
  const out = [{ level: 1, heading: '', body: [] }];
  for (const line of text.split('\n')) {
    const m = line.match(/^(={2,})\s*(.+?)\s*\1\s*$/);
    if (m) out.push({ level: m[1].length, heading: m[2], body: [] });
    else if (line.trim()) out.at(-1).body.push(line.trim());
  }
  return out;
}
function historyParas(sections) {
  const i = sections.findIndex((s) => s.level === 2 && HISTORY_HEADING.test(s.heading));
  if (i < 0) return [];
  const paras = [...sections[i].body];
  for (let j = i + 1; j < sections.length && sections[j].level > 2; j++) paras.push(...sections[j].body);
  return paras;
}
function timeline(text, wikiLang) {
  const lines = text.split('\n');
  const cut = lines.findIndex((l) => { const m = l.match(/^=+\s*(.+?)\s*=+$/); return m && END_SECTIONS.test(m[1]); });
  if (cut > 0) text = lines.slice(0, cut).join('\n');
  const sentences = wikiLang === 'zh' ? text.split(/(?<=[。！？])|\n+/) : text.split(/(?<=[a-z0-9)\]"'”]{2}[.!?])\s+(?=[A-Z0-9"'(])|\n+/);
  const seen = new Set();
  const rows = [];
  for (let s of sentences) {
    s = (s || '').replace(/^=+.*?=+\s*/, '').trim();
    const m = s.match(YEAR_RE);
    if (!m || s.length < 25) continue;
    const year = +(m[1] || m[2]);
    if (seen.has(year)) continue;
    seen.add(year);
    rows.push({ year, text: s.length > 180 ? s.slice(0, 177) + '…' : s });
  }
  rows.sort((a, b) => a.year - b.year);
  if (rows.length <= 8) return rows;
  const step = rows.length / 8;
  return Array.from({ length: 8 }, (_, k) => rows[Math.floor(k * step)]);
}
const paras = (list) => list.map((p) => `<p>${esc(p)}</p>`).join('');
let detailToken = 0;

function valueBlock(c) {
  if (!c.stats) return '';
  const st = c.stats;
  return `<section class="vs-block"><h3>${esc(t('why_value'))}</h3>
    <ul class="statlist">
      <li>${esc(t('stat_langs', { n: st.langs }))}</li>
      <li>${esc(t('stat_views', { n: fmtNum(st.views) }))}</li>
      <li>${esc(t('stat_km', { n: st.km, c: lang === 'zh' ? CITIES[city].centreZh : CITIES[city].centreEn }))}</li>
      <li>${esc(t('stat_nearby', { n: st.nearby }))}</li>
    </ul><p>${esc(t('value_note'))}</p></section>`;
}

function showViewer(cardMarkup, storyMarkup, flipIn, onTop = false) {
  const v = $('#viewer');
  v.classList.toggle('viewer--top', onTop);
  $('#viewer-card').innerHTML = cardMarkup;
  $('#viewer-story').innerHTML = storyMarkup;
  v.hidden = false;
  v.querySelector('.viewer-scroll').scrollTop = 0;
  tiltable($('#viewer-card'));
  if (flipIn) {
    const card = $('#viewer-card .tcard');
    card.classList.add('is-back');
    requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove('is-back')));
  }
  $('#viewer-close').focus({ preventScroll: true });
}

const mapBtn = (s) => `<button type="button" class="btn btn--ghost btn--small" data-fly="${esc(s.key)}">${esc(t('show_on_map'))}</button>`;

function openCard(s, { fromReveal = false } = {}) {
  const c = cardOf(s);
  if (isPeek(s)) {
    const d = me ? me.distanceTo(s.ll) : null;
    const { title, hook, story, where } = L10N(s);
    showViewer(cardHTML(s, { back: false }), `
      <div class="peek-banner r${c.rarity}"><b>${esc(t('peek_title'))}</b><p>${esc(t('peek_note'))}</p>${d != null ? `<p class="peek-banner-dist">${esc(t('locked_dist', { d: fmtDist(d) }))}</p>` : ''}</div>
      <div class="vs-meta r${c.rarity}"><span class="pill">${esc(tierName(c.rarity))}</span><span class="pill">${esc(typeName(s.type))}${s.year ? ' ' + s.year : ''}</span><span class="pill">+${c.xp} XP</span></div>
      <h2>${esc(title)}</h2>
      ${hook || story ? `<section class="vs-why"><h3>${esc(t('why'))}</h3><p>${esc(story || hook)}</p></section>` : ''}
      ${where ? `<p>${esc(t('where', { w: where }))}</p>` : ''}
      <div>${mapBtn(s)}</div>
      ${valueBlock(c)}`, true);
    ++detailToken;
    return;
  }
  if (!isFound(s)) {
    ++detailToken;
    const d = me ? me.distanceTo(s.ll) : null;
    const clue = L10N(s).hook;
    showViewer(cardHTML(s, { back: true }), `
      <div class="vs-meta r${c.rarity}"><span class="pill">${esc(tierName(c.rarity))}</span><span class="pill">${esc(typeName(s.type))}</span></div>
      <h2>${esc(t('unknown'))}</h2>
      ${clue ? `<section class="vs-why"><h3>${esc(t('clue'))}</h3><p>${esc(clue)}</p></section>` : ''}
      ${d != null ? `<p class="locked-big r${c.rarity}">${esc(fmtDist(d))}</p>` : ''}
      <p>${esc(t('locked_hint'))}</p>
      <div>${mapBtn(s)}</div>
      ${valueBlock(c)}`, false);
    return;
  }
  const { title, hook, story, where } = L10N(s);
  const highlights = (s.highlights || []).map((h) => {
    const name = (lang === 'zh' ? h.name_zh : h.name_en) || h.name_en;
    const why = lang === 'zh' ? h.why_zh : h.why_en;
    const link = h.wiki_en ? ` <a class="vs-link" href="https://en.wikipedia.org/wiki/${encodeURIComponent(h.wiki_en.replace(/ /g, '_'))}" target="_blank" rel="noopener">Wikipedia</a>` : '';
    return `<li><b>${esc(name)}</b>${why ? `<p>${esc(why)}${link}</p>` : link}</li>`;
  }).join('');
  const when = new Date(found[s.key]).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en');
  showViewer(cardHTML(s, { back: false }), `
    <div class="vs-meta r${c.rarity}"><span class="pill">${esc(tierName(c.rarity))}</span><span class="pill">${esc(typeName(s.type))}${s.year ? ' ' + s.year : ''}</span><span class="pill">+${c.xp} XP</span></div>
    <h2>${esc(title)}</h2>
    ${hook ? `<section class="vs-why"><h3>${esc(t('why'))}</h3><p>${esc(story || hook)}</p></section>` : ''}
    ${where ? `<p>${esc(t('where', { w: where }))}</p>` : ''}
    ${fromReveal ? '' : `<div>${mapBtn(s)}</div>`}
    ${highlights ? `<section class="vs-block"><h3>${esc(t('highlights'))}</h3><ol class="hl">${highlights}</ol></section>` : ''}
    <section class="vs-block wiki"><h3>${esc(t('further'))}</h3><div class="skel"></div><div class="skel"></div></section>
    ${valueBlock(c)}
    <p class="vs-foot">${esc(t('found_on', { d: when }))}${s.source ? '<br>' + esc(t('source', { s: s.source })) : ''}</p>`, true, fromReveal);
  const wiki = lang === 'zh' && s.wiki_zh ? { l: 'zh', title: s.wiki_zh } : s.wiki_en ? { l: 'en', title: s.wiki_en } : null;
  loadWiki(wiki, 2);
}

function openMore(p) {
  $('#viewer-card').innerHTML = '';
  showViewer('', `<h2>${esc(p.title)}</h2>${p.hook ? `<p>${esc(p.hook)}</p>` : ''}<section class="vs-block wiki"><h3>${esc(t('further'))}</h3><div class="skel"></div><div class="skel"></div></section>`, false);
  loadWiki({ l: p.wikiLang, title: p.title }, 3);
}

async function loadWiki(wiki, introParas) {
  const token = ++detailToken;
  const el = $('#viewer-story .wiki');
  if (!wiki) { el?.remove(); return; }
  try {
    const data = await api({
      action: 'query', prop: 'extracts|pageimages|info', titles: wiki.title, redirects: 1,
      explaintext: 1, exsectionformat: 'wiki', piprop: 'thumbnail', pithumbsize: 900, inprop: 'url',
    }, wiki.l);
    if (token !== detailToken) return;
    const p = data.query.pages[0];
    const sections = parseSections(p.extract || '');
    const intro = sections[0].body.slice(0, introParas);
    const hist = historyParas(sections);
    const tl = timeline(p.extract || '', wiki.l);
    const long = hist.join('').length > 700;
    el.innerHTML = `<h3>${esc(t('further'))}</h3>
      ${p.thumbnail ? `<img class="hero-img" src="${esc(p.thumbnail.source)}" alt="" width="${p.thumbnail.width}" height="${p.thumbnail.height}" loading="lazy">` : ''}
      ${paras(intro.length ? intro : [t('no_summary')])}
      ${hist.length ? `<h4>${esc(t('history_here'))}</h4><div class="clip${long ? ' clamped' : ''}">${paras(hist.slice(0, 8))}</div>${long ? `<button type="button" class="btn btn--ghost btn--small" data-expand>${esc(t('expand'))}</button>` : ''}` : ''}
      ${tl.length >= 2 ? `<h4>${esc(t('timeline'))}</h4><ol class="tl">${tl.map((r) => `<li><b>${r.year}</b><span>${esc(r.text)}</span></li>`).join('')}</ol>` : ''}
      <p><a class="vs-link" href="${esc(p.fullurl)}" target="_blank" rel="noopener">${esc(t('read_more'))}</a></p>`;
    el.querySelector('[data-expand]')?.addEventListener('click', (e) => { el.querySelector('.clip').classList.remove('clamped'); e.currentTarget.remove(); });
  } catch (e) {
    console.error(e);
    if (token === detailToken && el) el.innerHTML = `<h3>${esc(t('further'))}</h3><p>${esc(t('load_failed', { e: e.message }))}</p>`;
  }
}

$('#viewer-close').addEventListener('click', () => { $('#viewer').hidden = true; });
$('#viewer').addEventListener('click', (e) => {
  if (e.target.classList.contains('viewer-scroll')) { $('#viewer').hidden = true; return; }
  const fly = e.target.closest('[data-fly]');
  if (fly) {
    const s = byKey(fly.dataset.fly);
    $('#viewer').hidden = true;
    go('map');
    if (s) map.flyTo(s.ll, 17);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#viewer').hidden) $('#viewer').hidden = true;
  else if (view !== 'map') go('map');
});

// ---------- position ----------
function setMe(ll, { fly = false } = {}) {
  me = ll;
  meMarker.setLatLng(ll).addTo(map);
  ring.setLatLng(ll).addTo(map);
  if (fly) map.flyTo(ll, 16);
  $('#coach').hidden = true;
  discover();
  renderAll();
}

// Cards are collected only where you really are. Placing yourself by tapping the map works on a
// local development server, for testing, and nowhere else.
const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const cityList = () => CITY_IDS.map((id) => cityName(id)).join(lang === 'zh' ? '、' : ', ');

function startLocate({ quiet = false } = {}) {
  const btn = $('#locate');
  if (!navigator.geolocation) return toast(t('no_geo'), 4200);
  if (!quiet) toast(t('locating'));
  btn.setAttribute('aria-busy', 'true');
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  let first = true;
  watchId = navigator.geolocation.watchPosition(
    (p) => {
      btn.removeAttribute('aria-busy');
      const ll = L.latLng(p.coords.latitude, p.coords.longitude);
      const here = cityAt(ll);
      if (!here) {
        navigator.geolocation.clearWatch(watchId); watchId = null;
        btn.classList.remove('is-tracking');
        toast(t('not_in_city', { list: cityList() }), 6000);
        return;
      }
      if (here !== city) {
        switchCity(here, { keepView: true, keepWatch: true });
        toast(t('in_city', { c: cityName() }));
      }
      btn.classList.add('is-tracking');
      setMe(ll, { fly: first });
      if (first) toast(t('tracking'));
      first = false;
    },
    (err) => {
      btn.removeAttribute('aria-busy');
      if (!quiet || err.code !== err.PERMISSION_DENIED) toast(t(err.code === err.PERMISSION_DENIED ? 'geo_denied' : 'geo_failed'), 5000);
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
  );
}
$('#locate').addEventListener('click', () => startLocate());
// If location was allowed before, start following right away.
navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') startLocate({ quiet: true }); }).catch(() => {});

map.on('click', (e) => {
  if (!DEV) return;
  if (!bounds(city).contains(e.latlng)) return toast(t('only_city', { c: cityName() }));
  if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; $('#locate').classList.remove('is-tracking'); }
  setMe(e.latlng);
});

// ---------- profile controls ----------
$('#more').addEventListener('change', (e) => { showMore = e.target.checked; renderMore(); });

function renderReset(asking) {
  const row = $('#reset-row');
  const n = Object.keys(found).length;
  if (!asking || !n) {
    row.innerHTML = `<span>${esc(t('reset'))}</span><button type="button" class="btn btn--ghost btn--small" id="reset">${esc(t('reset'))}</button>`;
    $('#reset').addEventListener('click', () => renderReset(true));
    $('#reset').disabled = !n;
    return;
  }
  row.innerHTML = `<span>${esc(t('reset_confirm', { n }))}</span>
    <span><button type="button" class="btn btn--danger btn--small" id="reset-yes">${esc(t('reset_yes'))}</button>
    <button type="button" class="btn btn--ghost btn--small" id="reset-no">${esc(t('cancel'))}</button></span>`;
  $('#reset-no').addEventListener('click', () => renderReset(false));
  $('#reset-yes').addEventListener('click', () => {
    found = {};
    persist({ replace: true });
    renderAll();
    renderReset(false);
  });
  $('#reset-no').focus();
}

$('#account-box').addEventListener('click', async (e) => {
  const btn = e.target.closest('#account');
  if (!btn) return;
  btn.disabled = true;
  try {
    if (btn.dataset.act === 'out') {
      await Cloud.signOut();
      toast(t('signed_out'));
    } else {
      justSignedIn = true;
      await Cloud.signIn();
    }
  } catch (err) {
    justSignedIn = false;
    const code = (err.code || '').replace(/^auth\//, '');
    if (code === 'popup-closed-by-user' || code === 'cancelled-popup-request') return;
    const known = { 'in-app-browser': 'in_app_browser', unreachable: 'auth_unreachable', 'network-request-failed': 'auth_unreachable', 'unauthorized-domain': 'auth_domain' };
    toast(known[code] ? t(known[code]) : t('sign_in_failed', { e: code || err.message }), 5200);
  } finally {
    if (btn.isConnected) btn.disabled = false;
  }
});

document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.lang === lang) return;
  lang = b.dataset.lang;
  try { localStorage.setItem('myworld.lang', lang); } catch (e) { /* storage blocked */ }
  applyI18n();
  themeMap();
  renderAll();
  renderMore();
}));

// first-run hint
let coachSeen = false;
try { coachSeen = !!localStorage.getItem('myworld.coach'); } catch (e) { /* storage blocked */ }
if (!coachSeen) $('#coach').hidden = false;
$('#coach-ok').addEventListener('click', () => {
  $('#coach').hidden = true;
  try { localStorage.setItem('myworld.coach', '1'); } catch (e) { /* storage blocked */ }
});

$('#city-btn').addEventListener('click', () => go('cities'));
$('#cities').addEventListener('click', (e) => {
  const b = e.target.closest('[data-city]');
  if (b) switchCity(b.dataset.city);
});

applyI18n();
renderHud();
loadStories();
if (window.Cloud?.enabled) Cloud.ready.then((ok) => { if (ok) Cloud.onChange(onAuth); else renderAccount(); });
