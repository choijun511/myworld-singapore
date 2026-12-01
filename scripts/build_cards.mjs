#!/usr/bin/env node
// Builds data/<city>/cards.json: one collectible card per story, with a data-driven value system.
//
//   importance (1–5 stars): how much the world writes about it
//       = 60% how many Wikipedia languages cover it + 40% how long the English article is
//   rarity (1–5 tiers): how hard it is to come by
//       = 50% obscurity (few page views) + 50% remoteness (far from the city centre, few other stories nearby)
//   Both are ranked within the city, so every city has its own pyramid of tiers.
//   xp: what a card is worth when unlocked = rarity base + 10 per importance star
//
// Every input is a public Wikipedia figure, saved beside the score so a card can say why it ranks.
// Usage: node scripts/build_cards.mjs <city>   e.g. sh   (throttled; takes a few minutes)

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const UA = 'MyWorld-demo/0.1 (card build script)';
const TYPES = ['landmark', 'history', 'name', 'hidden', 'collection'];
globalThis.window = {};
eval(readFileSync('cities.js', 'utf8'));
const CITY = process.argv[2] || 'sg';
if (!window.CITIES[CITY]) throw new Error('unknown city: ' + CITY);
const CENTRE = window.CITIES[CITY].centre;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wikipedia rejects some non-browser clients; curl is accepted.
async function get(url) {
  for (let attempt = 0; attempt < 12; attempt++) {
    await sleep(1100);
    try {
      const out = execFileSync('curl', ['-s', '-m', '60', '-A', UA, '-w', '\n%{http_code}', url], { encoding: 'utf8', maxBuffer: 64 << 20 });
      const i = out.lastIndexOf('\n');
      const code = out.slice(i + 1);
      if (code === '200') return JSON.parse(out.slice(0, i));
      if (code === '404') return null;
      console.log(`  HTTP ${code}, retrying`);
    } catch (e) { console.log('  curl failed, retrying'); }
    await sleep(15000 * (attempt + 1));
  }
  throw new Error('too many retries: ' + url);
}

function loadStories() {
  const out = [];
  for (const f of TYPES) {
    try { out.push(...JSON.parse(readFileSync(`data/${CITY}/stories/${f}.json`, 'utf8'))); } catch (e) { console.log(`  no ${f}.json`); }
  }
  return out.filter((s) => TYPES.includes(s.type)).map((s) => ({ ...s, key: `story:${s.type}:${s.id}` }));
}

function metres(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR, dLon = (b[1] - a[1]) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Percentile rank in [0, 1] of each value within the list.
function pct(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return values.map((v) => {
    const lo = sorted.indexOf(v), hi = sorted.lastIndexOf(v);
    return sorted.length > 1 ? (lo + hi) / 2 / (sorted.length - 1) : 0.5;
  });
}

async function main() {
  const stories = loadStories();
  const titles = [...new Set(stories.map((s) => s.wiki_en).filter(Boolean))];
  console.log(`${stories.length} stories, ${titles.length} articles`);

  // Language count and article length, 50 titles a request.
  const info = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    let cont = {};
    const back = new Map();
    for (;;) {
      const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'info|langlinks', lllimit: 'max', titles: batch.join('|'), ...cont });
      const data = await get('https://en.wikipedia.org/w/api.php?' + q);
      (data.query.normalized || []).forEach((r) => back.set(r.to, r.from));
      (data.query.redirects || []).forEach((r) => back.set(r.to, back.get(r.from) || r.from));
      for (const p of data.query.pages || []) {
        const key = back.get(p.title) || p.title;
        const cur = info.get(key) || { canonical: p.title, len: p.length || 0, langs: 1 };
        cur.langs += (p.langlinks || []).length;
        info.set(key, cur);
      }
      if (!data.continue) break;
      cont = data.continue;
    }
    console.log(`  info ${Math.min(i + 50, titles.length)}/${titles.length}`);
  }

  // Page views over the last twelve full months.
  const views = new Map();
  for (const [i, title] of titles.entries()) {
    const canonical = info.get(title)?.canonical || title;
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(canonical.replace(/ /g, '_'))}/monthly/20251101/20261031`;
    const data = await get(url);
    views.set(title, (data?.items || []).reduce((n, it) => n + it.views, 0));
    if ((i + 1) % 20 === 0) console.log(`  views ${i + 1}/${titles.length}`);
  }

  // Raw signals per story.
  const rows = stories.map((s) => {
    const inf = info.get(s.wiki_en) || { len: 0, langs: 1 };
    const here = [s.lat, s.lon];
    return {
      s,
      langs: inf.langs,
      len: inf.len,
      views: views.get(s.wiki_en) || 0,
      density: stories.filter((o) => o !== s && metres(here, [o.lat, o.lon]) <= 1500).length,
      distKm: metres(here, CENTRE) / 1000,
    };
  });

  const pLangs = pct(rows.map((r) => Math.log1p(r.langs)));
  const pLen = pct(rows.map((r) => Math.log1p(r.len)));
  const pObscure = pct(rows.map((r) => -Math.log1p(r.views)));
  const pFar = pct(rows.map((r) => r.distKm));
  const pLonely = pct(rows.map((r) => -r.density));

  const impScore = rows.map((_, i) => 0.6 * pLangs[i] + 0.4 * pLen[i]);
  const rarScore = rows.map((_, i) => 0.5 * pObscure[i] + 0.5 * (0.5 * pFar[i] + 0.5 * pLonely[i]));

  // Importance: quintiles. Rarity: a pyramid, 40 / 25 / 20 / 10 / 5 per cent.
  const impRank = pct(impScore);
  const rarRank = pct(rarScore);
  const importance = impRank.map((p) => Math.min(5, 1 + Math.floor(p * 5)));
  const rarity = rarRank.map((p) => (p >= 0.95 ? 5 : p >= 0.85 ? 4 : p >= 0.65 ? 3 : p >= 0.40 ? 2 : 1));
  const BASE = { 1: 10, 2: 20, 3: 40, 4: 80, 5: 160 };

  // Card numbers follow the field guide's order: by type, then west to east.
  const order = rows.map((r, i) => i).sort((a, b) =>
    TYPES.indexOf(rows[a].s.type) - TYPES.indexOf(rows[b].s.type) || rows[a].s.lon - rows[b].s.lon);

  const cards = {};
  order.forEach((i, n) => {
    const r = rows[i];
    cards[r.s.key] = {
      no: n + 1,
      rarity: rarity[i],
      importance: importance[i],
      xp: BASE[rarity[i]] + 10 * importance[i],
      stats: { langs: r.langs, len: r.len, views: r.views, nearby: r.density, km: +r.distKm.toFixed(1) },
    };
  });

  const dist = [1, 2, 3, 4, 5].map((k) => Object.values(cards).filter((c) => c.rarity === k).length);
  writeFileSync(`data/${CITY}/cards.json`, JSON.stringify({ built: new Date().toISOString().slice(0, 10), total: rows.length, cards }, null, 1));
  console.log(`wrote data/${CITY}/cards.json · rarity tiers 1–5: ${dist.join(' / ')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
