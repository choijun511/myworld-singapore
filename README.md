# MyWorld · 新加坡探索图鉴

在新加坡走一走：地图上的每个问号都是一个故事，走到它 200 米以内就会解锁，收进你的图鉴。

故事分五类：必看地标、历史现场、地名由来、冷知识、馆藏珍品，共 113 个，内容整理自 Wikipedia。

## 本地运行

纯静态网站，无需构建：

```bash
python3 -m http.server 5173
```

然后打开 http://localhost:5173

## 目录

- `index.html`、`style.css`、`tokens.css`、`base.css`：页面与样式
- `app.js`：地图、解锁逻辑、详情面板
- `i18n.js`：中英文界面文字
- `events.js`：25 个历史事件及其发生地点
- `data/stories/*.json`：精选故事（地标、地名、冷知识、博物馆）
- `data/sg-{en,zh}.json`：全岛带坐标的 Wikipedia 条目（可选图层）
- `scripts/build_data.py`：重新生成 `data/sg-*.json`

## 数据来源

故事与图片来自 [Wikipedia](https://www.wikipedia.org/)（CC BY-SA），地图来自 [OpenFreeMap](https://openfreemap.org/) 与 [OpenStreetMap](https://www.openstreetmap.org/copyright)。
