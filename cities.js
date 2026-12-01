// The cities the game covers. Each has its own data/<id>/ folder:
//   stories/{landmark,history,name,hidden,collection}.json  curated cards
//   cards.json                                              card values (scripts/build_cards.mjs <id>)
//   more-en.json, more-zh.json                              the optional Wikipedia layer (scripts/build_data.py <id> <lang>)
// bounds: the playable box (also used by both build scripts). view: the first view of the map.
// start: where you are put when you are not in the city. centre: what the "km from" card stat measures from.
window.CITIES = {
  sg: {
    zh: '新加坡', en: 'Singapore',
    bounds: [[1.15, 103.59], [1.48, 104.10]],
    view: [[1.205, 103.6], [1.475, 104.045]],
    start: [1.2903, 103.8520], startZh: '大草场', startEn: 'the Padang',
    centre: [1.2840, 103.8515], centreZh: '莱佛士坊', centreEn: 'Raffles Place',
  },
  sh: {
    zh: '上海', en: 'Shanghai',
    bounds: [[30.95, 121.10], [31.45, 121.80]],
    view: [[31.14, 121.38], [31.30, 121.58]],
    start: [31.2400, 121.4903], startZh: '外滩', startEn: 'the Bund',
    centre: [31.2317, 121.4740], centreZh: '人民广场', centreEn: "People's Square",
  },
  bj: {
    zh: '北京', en: 'Beijing',
    bounds: [[39.60, 115.90], [40.50, 116.80]],
    view: [[39.84, 116.27], [40.01, 116.50]],
    start: [39.9055, 116.3976], startZh: '天安门广场', startEn: 'Tiananmen Square',
    centre: [39.9055, 116.3976], centreZh: '天安门广场', centreEn: 'Tiananmen Square',
  },
  hz: {
    zh: '杭州', en: 'Hangzhou',
    bounds: [[30.10, 119.90], [30.45, 120.40]],
    view: [[30.19, 120.07], [30.33, 120.24]],
    start: [30.2590, 120.1650], startZh: '湖滨', startEn: 'Hubin, by West Lake',
    centre: [30.2590, 120.1650], centreZh: '西湖湖滨', centreEn: 'Hubin on West Lake',
  },
  la: {
    zh: '洛杉矶', en: 'Los Angeles',
    bounds: [[33.70, -118.70], [34.35, -118.10]],
    view: [[33.95, -118.52], [34.16, -118.15]],
    start: [34.0565, -118.2380], startZh: '奥维拉街', startEn: 'Olvera Street',
    centre: [34.0537, -118.2427], centreZh: '洛杉矶市政厅', centreEn: 'Los Angeles City Hall',
  },
};
