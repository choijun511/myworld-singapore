# MyWorld · 城市探索图鉴

在城市里走一走：地图上的每个问号都是一张卡牌，走到它 200 米以内就能收集，攒经验升级。

目前支持五座城市：新加坡、上海、北京、杭州、洛杉矶。收集卡牌只认手机的真实定位：定位时会自动切到你所在的城市；不在这些城市里，也可以点右上角切过去逛地图、翻图鉴，但收集不了。链接加 `?city=bj`（`sg` / `sh` / `bj` / `hz` / `la`）可直接打开某座城市。

本地开发（localhost）时可以点地图把自己放到某处，方便测试；线上版本关闭了这个功能。等级和经验在所有城市之间累计，图鉴和收集数按城市分开。

故事分五类：必看地标、历史现场、地名由来、冷知识、馆藏珍品，内容整理自 Wikipedia。

## 卡牌数值

每张卡牌有两个数值，都由公开的 Wikipedia 数据算出（`node scripts/build_cards.mjs <城市>` → `data/<城市>/cards.json`），卡牌详情里会列出依据。稀有度和重要性在每座城市内部排名，所以每座城市都有自己的稀有度金字塔。

| 数值 | 含义 | 怎么算 |
|---|---|---|
| 重要性 ★1–5 | 世界对它的关注 | 60% 有多少种语言的 Wikipedia 收录 + 40% 英文条目长度，按五分位分成 1–5 星 |
| 稀有度 普通 / 少见 / 稀有 / 史诗 / 传说 | 有多难遇到 | 50% 冷门程度（过去一年浏览量低）+ 50% 偏远程度（离市中心远、周围 1.5 km 内故事少；市中心见 `cities.js` 的 `centre`）；按 40 / 25 / 20 / 10 / 5% 的金字塔分档 |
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

登录后：本机已有的卡牌会合并进账号（同一张卡取最早的收集时间），之后每次收集都会同步；换设备登录同一个账号，进度会取回来。“重置进度”会同时清空云端。退出登录不会删除本机的卡牌。

限制：Google 不允许在微信、飞书等 App 的内置浏览器里登录，页面会提示用户换到系统浏览器打开；中国大陆的网络访问不了 Google 和 Firebase，登录按钮会提示连不上，进度仍保存在本机。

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
- `cities.js`：城市列表，包括每座城市的范围、初始视野和市中心
- `data/<城市>/stories/*.json`：精选故事（地标、历史、地名、冷知识、博物馆）
- `data/<城市>/cards.json`：每张卡牌的编号、稀有度、重要性、经验值和计算依据
- `data/<城市>/more-{en,zh}.json`：全城带坐标的 Wikipedia 条目（可选图层）
- `auth.js`、`firebase-config.js`、`firestore.rules`：Google 登录与云端保存
- `scripts/build_data.py <城市> <语言>`：重新生成可选图层
- `scripts/build_cards.mjs <城市>`：重新计算卡牌数值

### 加一座城市

1. 在 `cities.js` 里加一项，并在 `scripts/build_data.py` 的 `BBOXES` 里加同样的范围。
2. 在 `data/<城市>/stories/` 下写五个 JSON（格式参考新加坡），`id` 以城市代号开头，避免和别的城市重名。
3. 运行 `node scripts/build_cards.mjs <城市>`，以及 `python3 scripts/build_data.py <城市> en`、`... zh`。

注意：中国大陆访问不了 Wikipedia，在北京、上海、杭州实地使用时，卡牌图片和“延伸阅读”可能加载不出来，卡牌上的故事不受影响。

## 数据来源

故事与图片来自 [Wikipedia](https://www.wikipedia.org/)（CC BY-SA），地图来自 [OpenFreeMap](https://openfreemap.org/) 与 [OpenStreetMap](https://www.openstreetmap.org/copyright)。
