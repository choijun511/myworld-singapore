#!/usr/bin/env python3
"""Build a city-wide dataset of geotagged Wikipedia articles (the optional "more" map layer).

Usage:  python3 scripts/build_data.py <city> <lang>   -> data/<city>/more-<lang>.json
        e.g. python3 scripts/build_data.py sh zh

Requests are throttled (Wikipedia rate-limits bursts). Re-run any time to refresh.
"""
import json, math, os, subprocess, sys, time, urllib.parse

CITY = sys.argv[1] if len(sys.argv) > 1 else 'sg'
LANG = sys.argv[2] if len(sys.argv) > 2 else 'en'
API = f'https://{LANG}.wikipedia.org/w/api.php'
UA = 'MyWorld-demo/0.1 (local data build script)'
# lat0, lon0, lat1, lon1: the same boxes as `bounds` in cities.js
BBOXES = {
    'sg': (1.15, 103.59, 1.48, 104.10),
    'la': (33.70, -118.70, 34.35, -118.10),
    'bj': (39.60, 115.90, 40.50, 116.80),
    'hz': (30.10, 119.90, 30.45, 120.40),
    'sh': (30.95, 121.10, 31.45, 121.80),
}
BBOX = BBOXES[CITY]
DELAY = 1.2
KM_LAT = 110.574
KM_LON = 111.320 * math.cos(math.radians((BBOX[0] + BBOX[2]) / 2))

_last = 0.0


def call(params):
    global _last
    params = {**params, 'format': 'json', 'formatversion': 2}
    if LANG == 'zh':
        params['variant'] = 'zh-cn'
    url = API + '?' + urllib.parse.urlencode(params)
    for attempt in range(12):
        wait = _last + DELAY - time.time()
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
        # Wikipedia's edge rejects Python's urllib client; curl is accepted.
        r = subprocess.run(['curl', '-s', '-m', '60', '-A', UA, '-w', '\n%{http_code}', url], capture_output=True, text=True)
        body, _, code = r.stdout.rpartition('\n')
        if code == '200':
            return json.loads(body)
        if code in ('403', '429', '503', '000'):
            back = 15 * (attempt + 1)
            print(f'  rate limited ({code}), sleeping {back}s', flush=True)
            time.sleep(back)
            continue
        raise RuntimeError(f'HTTP {code}: {url}')
    raise RuntimeError('too many retries: ' + url)


def geosearch_cell(lat, lon, half_km, found, depth=0):
    """Cover a square cell; subdivide when the 500-result cap is hit."""
    radius = min(10000, int(half_km * math.sqrt(2) * 1000) + 50)
    g = call({'action': 'query', 'list': 'geosearch', 'gscoord': f'{lat}|{lon}',
              'gsradius': radius, 'gslimit': 500})['query']['geosearch']
    for x in g:
        if BBOX[0] <= x['lat'] <= BBOX[2] and BBOX[1] <= x['lon'] <= BBOX[3]:
            found[x['pageid']] = (x['lat'], x['lon'], x['title'])
    print(f'  {"  " * depth}cell {lat:.3f},{lon:.3f} r={radius}m -> {len(g)} (total {len(found)})', flush=True)
    if len(g) >= 500 and half_km > 0.6:
        h = half_km / 2
        for dy in (-h, h):
            for dx in (-h, h):
                geosearch_cell(lat + dy / KM_LAT, lon + dx / KM_LON, h, found, depth + 1)


def main():
    found = {}
    half = 7.0  # km -> 14 km cells
    lat0, lon0, lat1, lon1 = BBOX
    lat = lat0 + half / KM_LAT
    print(f'[{LANG}] geosearch grid', flush=True)
    while lat - half / KM_LAT < lat1:
        lon = lon0 + half / KM_LON
        while lon - half / KM_LON < lon1:
            geosearch_cell(lat, lon, half, found)
            lon += 2 * half / KM_LON
        lat += 2 * half / KM_LAT

    ids = list(found)
    print(f'[{LANG}] {len(ids)} articles, fetching details', flush=True)
    pages = {}
    for i in range(0, len(ids), 50):
        chunk = ids[i:i + 50]
        base = {'action': 'query', 'pageids': '|'.join(map(str, chunk)),
                'prop': 'description|pageimages|categories', 'clshow': '!hidden', 'cllimit': 'max',
                'piprop': 'thumbnail', 'pithumbsize': 240, 'pilimit': 'max'}
        cont = {}
        while True:
            data = call({**base, **cont})
            for p in data.get('query', {}).get('pages', []):
                cur = pages.setdefault(p['pageid'], {'cats': []})
                if p.get('description'):
                    cur['d'] = p['description']
                if p.get('thumbnail'):
                    cur['img'] = p['thumbnail']['source'].split('?')[0]
                cur['cats'] += [c['title'].split(':', 1)[1] for c in p.get('categories', [])]
            if 'continue' not in data:
                break
            cont = data['continue']
        print(f'  {min(i + 50, len(ids))}/{len(ids)}', flush=True)

    out = []
    for pid, (lat, lon, title) in found.items():
        p = pages.get(pid, {})
        row = {'id': pid, 't': title, 'lat': round(lat, 5), 'lon': round(lon, 5), 'c': p.get('cats', [])}
        if p.get('d'):
            row['d'] = p['d']
        if p.get('img'):
            row['img'] = p['img']
        out.append(row)
    os.makedirs(f'data/{CITY}', exist_ok=True)
    path = f'data/{CITY}/more-{LANG}.json'
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'lang': LANG, 'built': time.strftime('%Y-%m-%d'), 'pages': out}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'[{LANG}] wrote {path} ({len(out)} pages, {os.path.getsize(path) // 1024} KB)', flush=True)


if __name__ == '__main__':
    main()
