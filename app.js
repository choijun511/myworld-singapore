// MyWorld · Singapore, an exploration field guide.
// Every curated story starts locked; walking (or placing yourself) within DISCOVER_RADIUS unlocks it.
// Stories: data/stories/*.json + events.js. Optional layer: data/sg-{lang}.json. Details: live Wikipedia API.

const SG_BOUNDS = L.latLngBounds([1.15, 103.59], [1.48, 104.1]);
const ISLAND_VIEW = L.latLngBounds([1.205, 103.6], [1.475, 104.045]);
const DEFAULT_POS = L.latLng(1.2903, 103.8520); // the Padang
const DISCOVER_RADIUS = 200; // metres
const STORY_FILES = ['landmark', 'name', 'hidden', 'collection'];
const TYPES = ['landmark', 'history', 'name', 'hidden', 'collection'];
const NEARBY_ROWS = 40;
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const FOUND_KEY = 'myworld.found';

// ---------- i18n ----------
let lang = localStorage.getItem('myworld.lang') || (navigator.language.startsWith('zh') ? 'zh' : 'en');
const t = (key, vars = {}) => (I18N[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
const typeName = (ty) => t('t_' + ty);

function applyI18n() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  document.querySelectorAll('.langswitch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
}

// ---------- state ----------
let me = null;
let tab = 'nearby';
let showMore = false;
let stories = [];
let watchId = null;
const found = new Set(JSON.parse(localStorage.getItem(FOUND_KEY) || '[]'));
const saveFound = () => localStorage.setItem(FOUND_KEY, JSON.stringify([...found]));

const $ = (s) => document.querySelector(s);
const status = (s) => { $('#status').textContent = s || ''; };
const fmtDist = (d) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isFound = (s) => found.has(s.key);

// ---------- map ----------
const map = L.map('map', { zoomControl: true, minZoom: 10, maxZoom: 19, maxBounds: SG_BOUNDS.pad(0.25) });
map.fitBounds(ISLAND_VIEW);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
const base = L.maplibreGL({
  style: MAP_STYLE,
  attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const gl = base.getMaplibreMap();

// Resolve a CSS token (OKLCH) to an rgb() string MapLibre can parse.
const probe = document.createElement('canvas').getContext('2d');
function tokenRGB(name, fallback = '--color-paper-2') {
  const css = getComputedStyle(document.documentElement);
  const v = css.getPropertyValue(name).trim() || css.getPropertyValue(fallback).trim();
  const el = document.createElement('i');
  el.style.color = v;
  document.body.appendChild(el);
  probe.fillStyle = getComputedStyle(el).color;
  el.remove();
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return `rgb(${r},${g},${b})`;
}

// Repaint the Liberty style in the field-guide greens; labels follow the UI language.
function themeMap() {
  if (!gl.isStyleLoaded()) return;
  const c = {
    land: tokenRGB('--color-paper'), water: tokenRGB('--color-map-water'), green: tokenRGB('--color-paper-3'),
    rule: tokenRGB('--color-rule'), muted: tokenRGB('--color-muted'), ink: tokenRGB('--color-ink-2'),
  };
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
      else if (/building/.test(id)) { set(id, `${p}-color`, c.green); set(id, `${p}-opacity`, 0.6); }
      else set(id, `${p}-color`, c.land);
    } else if (layer.type === 'line') {
      if (/water|river|stream/.test(id)) set(id, 'line-color', c.water);
      else if (/boundary|admin/.test(id)) set(id, 'line-color', c.muted);
      else { set(id, 'line-color', c.rule); set(id, 'line-pattern', undefined); }
    } else if (layer.type === 'symbol') {
      if (/poi|transit|airport|shield/.test(id)) { gl.setLayoutProperty(id, 'visibility', 'none'); continue; }
      set(id, 'text-color', /water/.test(id) ? c.muted : c.ink);
      set(id, 'text-halo-color', c.land);
      set(id, 'icon-opacity', 0);
      const tf = gl.getLayoutProperty(id, 'text-field');
      if (tf && JSON.stringify(tf).includes('name')) gl.setLayoutProperty(id, 'text-field', field);
    }
  }
}
gl.on('load', themeMap);

const meMarker = L.marker(DEFAULT_POS, { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [18, 18] }), zIndexOffset: 3000, keyboard: false });
const ring = L.circle(DEFAULT_POS, { radius: DISCOVER_RADIUS, color: 'currentColor', weight: 1.2, fill: false, className: 'ring', interactive: false });

const clusterIcon = (cls) => (cl) => {
  const n = cl.getChildCount();
  const size = n < 10 ? 30 : n < 50 ? 36 : 42;
  const anyFound = cls === 'cluster' && cl.getAllChildMarkers().some((m) => m.options.found);
  return L.divIcon({ className: '', html: `<div class="${cls}${anyFound ? ' cluster--found' : ''}">${n}</div>`, iconSize: [size, size] });
};
const storyCluster = L.markerClusterGroup({
  maxClusterRadius: 38, disableClusteringAtZoom: 15, showCoverageOnHover: false, spiderfyOnMaxZoom: true,
  iconCreateFunction: clusterIcon('cluster'),
}).addTo(map);
const moreCluster = L.markerClusterGroup({
  maxClusterRadius: 40, disableClusteringAtZoom: 17, showCoverageOnHover: false, chunkedLoading: true,
  iconCreateFunction: clusterIcon('cluster cluster--more'),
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

// ---------- stories ----------
async function loadStories() {
  const files = await Promise.allSettled(STORY_FILES.map((f) => fetch(`data/stories/${f}.json`).then((r) => (r.ok ? r.json() : []))));
  const curated = files.flatMap((r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []));
  const events = SG_EVENTS.map((e) => ({
    id: 'event-' + e.title, type: 'history', lat: e.lat, lon: e.lon, year: e.year,
    title_zh: e.titleZh, title_en: e.title, hook_zh: e.zh, hook_en: e.en,
    where_zh: e.where, where_en: e.whereEn, wiki_en: e.title,
  }));
  stories = [...curated, ...events]
    .filter((s) => TYPES.includes(s.type) && Number.isFinite(s.lat) && Number.isFinite(s.lon))
    .map((s) => ({ ...s, key: `story:${s.type}:${s.id}`, ll: L.latLng(s.lat, s.lon) }));
  loadStoryMeta().then(renderAll);
}

// Thumbnails + zh article titles, 50 English titles per request.
async function loadStoryMeta() {
  const titles = [...new Set(stories.map((s) => s.wiki_en).filter(Boolean))];
  const meta = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    try {
      const data = await api({
        action: 'query', titles: titles.slice(i, i + 50).join('|'), redirects: 1,
        prop: 'pageimages|langlinks', piprop: 'thumbnail', pithumbsize: 240, pilimit: 'max', lllang: 'zh', lllimit: 'max',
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
const glyph = (s) => (s.type === 'history' ? String(s.year).slice(-2) : t('glyph_' + s.type));

// ---------- discovery ----------
function discover() {
  if (!me) return [];
  const fresh = stories.filter((s) => !isFound(s) && me.distanceTo(s.ll) <= DISCOVER_RADIUS);
  fresh.forEach((s) => found.add(s.key));
  if (fresh.length) saveFound();
  return fresh;
}

function showFresh(fresh) {
  const box = $('#found-now');
  if (!fresh.length) { box.hidden = true; return; }
  box.innerHTML = `<p>${esc(t('new_found', { n: fresh.length }))}</p><ul></ul>`;
  const ul = box.querySelector('ul');
  fresh.forEach((s) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = L10N(s).title;
    b.addEventListener('click', () => openStory(s));
    li.appendChild(b);
    ul.appendChild(li);
  });
  box.hidden = false;
}

// ---------- "more" layer ----------
const SKIP = ['mrt station', 'lrt station', 'bus interchange', 'constituenc', 'planning area', 'subzone', 'schools in', '地铁站', '轻轨站', '选区'];
const datasets = {};
async function loadDataset(l) {
  if (datasets[l]) return datasets[l];
  const res = await fetch(`data/sg-${l}.json`);
  if (!res.ok) throw new Error(`data/sg-${l}.json ${res.status}`);
  const { pages } = await res.json();
  datasets[l] = pages
    .filter((p) => !SKIP.some((k) => ((p.c || []).join(' | ') + ' | ' + (p.d || '') + ' | ' + p.t).toLowerCase().includes(k)))
    .map((p) => ({ key: `${l}:${p.id}`, more: true, wikiLang: l, title: p.t, hook: p.d, ll: L.latLng(p.lat, p.lon) }));
  return datasets[l];
}

async function renderMore() {
  moreCluster.clearLayers();
  if (!showMore) { moreCluster.remove(); return; }
  try {
    const pages = await loadDataset(lang);
    const taken = new Set(stories.flatMap((s) => [s.wiki_en, s.wiki_zh]).filter(Boolean));
    moreCluster.addLayers(pages.filter((p) => !taken.has(p.title)).map((p) =>
      L.marker(p.ll, { icon: L.divIcon({ className: '', html: '<div class="pin pin--more"></div>', iconSize: [10, 10] }) })
        .bindTooltip(esc(p.title), { className: 'tip', direction: 'top' })
        .on('click', () => openMore(p))));
    moreCluster.addTo(map);
  } catch (e) {
    status(t('load_failed', { e: e.message }));
  }
}

// ---------- render ----------
function renderAll() {
  renderScore();
  renderMarkers();
  renderList();
}

function renderScore() {
  $('#found-count').textContent = stories.filter(isFound).length;
  $('#total-count').textContent = t('found_of', { n: stories.length });
  $('#tally').innerHTML = TYPES.map((ty) => {
    const all = stories.filter((s) => s.type === ty);
    return `<div><dt>${esc(typeName(ty))}</dt><dd>${all.filter(isFound).length} / ${all.length}</dd></div>`;
  }).join('');
}

function renderMarkers() {
  storyCluster.clearLayers();
  storyCluster.addLayers(stories.map((s) => {
    const f = isFound(s);
    const size = f ? 26 : 22;
    const html = f ? `<div class="pin pin--found">${esc(glyph(s))}</div>` : '<div class="pin pin--locked">?</div>';
    const tip = f ? `<b>${esc(L10N(s).title)}</b><br>${esc(L10N(s).hook || '')}` : esc(t('locked_row', { c: typeName(s.type) }));
    return L.marker(s.ll, { icon: L.divIcon({ className: '', html, iconSize: [size, size] }), found: f, zIndexOffset: f ? 1000 : 0 })
      .bindTooltip(tip, { className: 'tip', direction: 'top', offset: [0, -10] })
      .on('click', () => openStory(s));
  }));
}

function renderList() {
  const list = $('#list');
  list.innerHTML = '';
  if (tab === 'nearby') {
    if (!me) { list.innerHTML = `<p class="empty">${esc(t('need_pos'))}</p>`; return; }
    const locked = stories.filter((s) => !isFound(s)).map((s) => ({ s, d: me.distanceTo(s.ll) })).sort((a, b) => a.d - b.d);
    if (!locked.length) { list.innerHTML = `<p class="empty">${esc(t('nearby_empty'))}</p>`; return; }
    const ol = document.createElement('ol');
    locked.slice(0, NEARBY_ROWS).forEach(({ s, d }) => {
      const li = document.createElement('li');
      li.innerHTML = `<button type="button" class="row"><span class="row-dist">${esc(fmtDist(d))}</span>
        <span><span class="row-title">${esc(t('locked_row', { c: typeName(s.type) }))}</span>
        <span class="row-sub">${esc(t('locked_left', { d: fmtDist(Math.max(0, d - DISCOVER_RADIUS)) }))}</span></span></button>`;
      li.firstElementChild.addEventListener('click', () => { map.flyTo(s.ll, 16); openStory(s); });
      ol.appendChild(li);
    });
    list.appendChild(ol);
    return;
  }
  // field guide: found stories grouped by type
  const mine = stories.filter(isFound);
  if (!mine.length) { list.innerHTML = `<p class="empty">${esc(t('book_empty'))}</p>`; return; }
  for (const ty of TYPES) {
    const group = mine.filter((s) => s.type === ty);
    if (!group.length) continue;
    const total = stories.filter((s) => s.type === ty).length;
    const sec = document.createElement('section');
    sec.innerHTML = `<div class="group-head"><h2>${esc(typeName(ty))}</h2><span class="num">${group.length} / ${total}</span></div><ul></ul>`;
    const ul = sec.querySelector('ul');
    group.forEach((s) => {
      const { title, hook } = L10N(s);
      const li = document.createElement('li');
      li.innerHTML = `<button type="button" class="row row--found">${s.thumb ? `<img class="thumb" src="${esc(s.thumb)}" alt="" loading="lazy" width="56" height="56">` : `<span class="thumb thumb--none" aria-hidden="true">${esc(glyph(s))}</span>`}
        <span><span class="row-title">${esc(title)}</span><span class="row-sub">${esc(hook || '')}</span></span></button>`;
      li.firstElementChild.addEventListener('click', () => { map.flyTo(s.ll, 17); openStory(s); });
      ul.appendChild(li);
    });
    list.appendChild(sec);
  }
}

// ---------- detail ----------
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

function openPanel(html) {
  const box = $('#detail');
  $('#detail-body').innerHTML = html;
  box.hidden = false;
  box.scrollTop = 0;
}

function openStory(s) {
  if (!isFound(s)) return openLocked(s);
  const { title, hook, story, where } = L10N(s);
  const highlights = (s.highlights || []).map((h) => {
    const name = (lang === 'zh' ? h.name_zh : h.name_en) || h.name_en;
    const why = lang === 'zh' ? h.why_zh : h.why_en;
    const link = h.wiki_en ? `<a class="d-link" href="https://en.wikipedia.org/wiki/${encodeURIComponent(h.wiki_en.replace(/ /g, '_'))}" target="_blank" rel="noopener">Wikipedia</a>` : '';
    return `<li><b>${esc(name)}</b>${why ? `<p>${esc(why)}</p>` : ''}${link}</li>`;
  }).join('');
  openPanel(`<div class="hero-slot"></div>
    <div class="d-body">
      <p class="d-kind">${esc(typeName(s.type))}${s.year ? ' ' + s.year : ''}</p>
      <h2>${esc(title)}</h2>
      ${hook ? `<section class="why" aria-label="${esc(t('why'))}"><p class="why-hook">${esc(hook)}</p>${story ? `<p class="why-story">${esc(story)}</p>` : ''}</section>` : ''}
      ${where ? `<p class="d-where">${esc(t('where', { w: where }))}</p>` : ''}
      ${highlights ? `<section class="d-section"><h3>${esc(t('highlights'))}</h3><ol class="hl">${highlights}</ol></section>` : ''}
      <section class="d-section wiki"><h3>${esc(t('further'))}</h3><div class="skel"></div><div class="skel"></div><div class="skel"></div></section>
      <p class="d-foot">${me ? esc(t('distance', { d: fmtDist(me.distanceTo(s.ll)) })) : ''}${s.source ? `<br>${esc(t('source', { s: s.source }))}` : ''}</p>
    </div>`);
  const wiki = lang === 'zh' && s.wiki_zh ? { l: 'zh', title: s.wiki_zh } : s.wiki_en ? { l: 'en', title: s.wiki_en } : null;
  loadWiki(wiki, 2);
}

function openLocked(s) {
  ++detailToken;
  const d = me ? me.distanceTo(s.ll) : null;
  openPanel(`<div class="d-body">
      <p class="d-kind">${esc(typeName(s.type))}</p>
      <h2>${esc(t('locked_head', { c: typeName(s.type) }))}</h2>
      ${d != null ? `<p class="locked-figure">${esc(fmtDist(d))}</p>` : ''}
      <section class="why"><p class="why-story">${esc(t('locked_body', { r: fmtDist(DISCOVER_RADIUS) }))}${d != null ? ' ' + esc(t('locked_now', { d: fmtDist(d) })) : ''}</p></section>
    </div>`);
}

function openMore(p) {
  openPanel(`<div class="hero-slot"></div><div class="d-body"><h2>${esc(p.title)}</h2>${p.hook ? `<p class="d-kind">${esc(p.hook)}</p>` : ''}
    <section class="d-section wiki"><h3>${esc(t('further'))}</h3><div class="skel"></div><div class="skel"></div><div class="skel"></div></section></div>`);
  loadWiki({ l: p.wikiLang, title: p.title }, 3);
}

async function loadWiki(wiki, introParas) {
  const token = ++detailToken;
  const el = $('#detail-body .wiki');
  if (!wiki) { el?.remove(); return; }
  try {
    const data = await api({
      action: 'query', prop: 'extracts|pageimages|info', titles: wiki.title, redirects: 1,
      explaintext: 1, exsectionformat: 'wiki', piprop: 'thumbnail', pithumbsize: 800, inprop: 'url',
    }, wiki.l);
    if (token !== detailToken) return;
    const p = data.query.pages[0];
    if (p.thumbnail) $('#detail-body .hero-slot').innerHTML = `<img class="hero-img" src="${esc(p.thumbnail.source)}" alt="" width="${p.thumbnail.width}" height="${p.thumbnail.height}">`;
    const sections = parseSections(p.extract || '');
    const intro = sections[0].body.slice(0, introParas);
    const hist = historyParas(sections);
    const tl = timeline(p.extract || '', wiki.l);
    el.innerHTML = `<h3>${esc(t('further'))}</h3>${paras(intro.length ? intro : [t('no_summary')])}
      ${hist.length ? `<h4>${esc(t('history_here'))}</h4><div class="clip${hist.join('').length > 700 ? ' clamped' : ''}">${paras(hist.slice(0, 8))}</div>${hist.join('').length > 700 ? `<button type="button" class="btn btn--quiet" data-expand>${esc(t('expand'))}</button>` : ''}` : ''}
      ${tl.length >= 2 ? `<h4>${esc(t('timeline'))}</h4><ol class="tl">${tl.map((r) => `<li><b>${r.year}</b><span>${esc(r.text)}</span></li>`).join('')}</ol>` : ''}
      <p><a class="d-link" href="${esc(p.fullurl)}" target="_blank" rel="noopener">${esc(t('read_more'))}</a></p>`;
    el.querySelector('[data-expand]')?.addEventListener('click', (e) => { el.querySelector('.clip').classList.remove('clamped'); e.currentTarget.remove(); });
  } catch (e) {
    console.error(e);
    if (token === detailToken && el) el.innerHTML = `<h3>${esc(t('further'))}</h3><p>${esc(t('load_failed', { e: e.message }))}</p>`;
  }
}

// ---------- position ----------
function setMe(ll, { fly = false } = {}) {
  me = ll;
  meMarker.setLatLng(ll).addTo(map);
  ring.setLatLng(ll).addTo(map);
  if (fly) map.flyTo(ll, 16);
  const fresh = discover();
  showFresh(fresh);
  renderAll();
}

$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) return status(t('no_geo'));
  status(t('locating'));
  $('#locate').setAttribute('aria-busy', 'true');
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  let first = true;
  watchId = navigator.geolocation.watchPosition(
    (p) => {
      $('#locate').removeAttribute('aria-busy');
      const ll = L.latLng(p.coords.latitude, p.coords.longitude);
      if (!SG_BOUNDS.contains(ll)) {
        navigator.geolocation.clearWatch(watchId); watchId = null;
        setMe(DEFAULT_POS, { fly: true });
        status(t('not_in_sg'));
        return;
      }
      setMe(ll, { fly: first });
      first = false;
      status(t('tracking'));
    },
    () => { $('#locate').removeAttribute('aria-busy'); status(t('geo_failed')); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
  );
});

map.on('click', (e) => {
  if (!SG_BOUNDS.contains(e.latlng)) return status(t('only_sg'));
  if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  status('');
  setMe(e.latlng);
});

// ---------- controls ----------
function selectTab(name, focus) {
  tab = name;
  document.querySelectorAll('.tabs [role="tab"]').forEach((b) => {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  $('#list').setAttribute('aria-labelledby', 'tab-' + name);
  renderList();
}
document.querySelectorAll('.tabs [role="tab"]').forEach((b) => {
  b.addEventListener('click', () => selectTab(b.dataset.tab));
  b.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') selectTab(tab === 'nearby' ? 'book' : 'nearby', true);
  });
});

$('#more').addEventListener('change', (e) => { showMore = e.target.checked; renderMore(); });

$('#reset').addEventListener('click', () => {
  if (!found.size || !confirm(t('reset_confirm', { n: found.size }))) return;
  found.clear();
  saveFound();
  $('#found-now').hidden = true;
  $('#detail').hidden = true;
  renderAll();
});

document.querySelectorAll('.langswitch button').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.lang === lang) return;
  lang = b.dataset.lang;
  localStorage.setItem('myworld.lang', lang);
  applyI18n();
  themeMap();
  $('#detail').hidden = true;
  $('#found-now').hidden = true;
  renderAll();
  renderMore();
}));

$('#detail-close').addEventListener('click', () => { $('#detail').hidden = true; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#detail').hidden = true; });

applyI18n();
loadStories().then(renderAll);
