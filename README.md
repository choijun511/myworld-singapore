# MyWorld · 新加坡探索图鉴

在新加坡走一走：地图上的每个问号都是一张卡牌，走到它 200 米以内就能收集，攒经验升级。

故事分五类：必看地标、历史现场、地名由来、冷知识、馆藏珍品，共 113 个，内容整理自 Wikipedia。

## 卡牌数值

每张卡牌有两个数值，都由公开的 Wikipedia 数据算出（`scripts/build_cards.mjs` → `data/cards.json`），卡牌详情里会列出依据。

| 数值 | 含义 | 怎么算 |
|---|---|---|
| 重要性 ★1–5 | 世界对它的关注 | 60% 有多少种语言的 Wikipedia 收录 + 40% 英文条目长度，按五分位分成 1–5 星 |
| 稀有度 普通 / 少见 / 稀有 / 史诗 / 传说 | 有多难遇到 | 50% 冷门程度（过去一年浏览量低）+ 50% 偏远程度（离莱佛士坊远、周围 1.5 km 内故事少）；按 40 / 25 / 20 / 10 / 5% 的金字塔分档 |
| 经验值 XP | 收集它能得到多少 | 稀有度底分（10 / 20 / 40 / 80 / 160）+ 每颗星 10 |

等级由累计经验决定：升到第 L 级需要 `60 × (L−1)^1.5` XP。

地图上未发现的卡牌以卡背出现：越大越重要，颜色代表稀有度（灰 / 绿 / 蓝 / 紫 / 金），史诗和传说会发光。收集时会进入揭晓动画：卡背逐级升到真实稀有度，再翻面。

## 开启 Google 登录和云端保存

不开启时，进度只保存在当前浏览器里。开启步骤：

1. 在 [Firebase 控制台](https://console.firebase.google.com/) 新建一个项目。
2. Authentication → Sign-in method → 启用 **Google**；Settings → Authorized domains 里加入 `choijun511.github.io`。
3. Firestore Database → 创建数据库（生产模式），把 `firestore.rules` 的内容粘贴到 Rules 并发布。
4. 项目设置 → 你的应用 → 添加 Web 应用，把它给出的 `firebaseConfig` 对象填进 `firebase-config.js`。
5. 提交并推送，GitHub Pages 更新后页面右上角会出现“用 Google 登录”。

这些配置值是公开标识，不是密钥；数据由 `firestore.rules` 保护，每个人只能读写自己的进度。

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
- `data/cards.json`：每张卡牌的编号、稀有度、重要性、经验值和计算依据
- `data/sg-{en,zh}.json`：全岛带坐标的 Wikipedia 条目（可选图层）
- `auth.js`、`firebase-config.js`、`firestore.rules`：Google 登录与云端保存
- `scripts/build_data.py`：重新生成 `data/sg-*.json`
- `scripts/build_cards.mjs`：重新计算卡牌数值

## 数据来源

故事与图片来自 [Wikipedia](https://www.wikipedia.org/)（CC BY-SA），地图来自 [OpenFreeMap](https://openfreemap.org/) 与 [OpenStreetMap](https://www.openstreetmap.org/copyright)。
