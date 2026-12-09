# 墨尔本阿尔伯特公园赛道数据与验收

**版本** **2026 澳大利亚大奖赛**（Formula 1 Qatar Airways Australian Grand Prix 2026），赛事窗口 3 月 5 至 8 日，官方 F1 赛程 3 月 6 至 8 日，正赛于 3 月 8 日当地时间 **15:00 AEDT**（UTC+11，04:00 UTC）开始，58 圈，全长 **5.278 km**（总赛程 **306.124 km**），顺时针 **14 弯**。场景为东向 `X`、北向 `N` 的米制平面投影，Three.js 采用 `z = −N`，地面基准为 `0 m`。日光按阿尔伯特公园坐标（`−37.8497°, 144.968°`）与正赛发车时刻（`2026-03-08 04:00 UTC`）由 NOAA 太阳位置算法计算（儒略日 `2461107.666667`，赤纬 `−4.90°`，均时差 `−10.83 min`，真太阳时 `13:29`，时角 `+22.26°`），正北顺时针方位约 **322.9°**（`322.86°`）、高度约 **51.3°**（`51.31°`）。

## 任务卡

| 对象或区域 | 版本与参考 | 要落地的部件 | 怎么判过关 |
| --- | --- | --- | --- |
| **现役赛道（14 弯）** | [FIA 2026 澳大利亚大奖赛文件 5，赛道图 v2](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf#page=2) · [F1 官方赛事页](https://www.formula1.com/en/racing/2026/australia) · OSM | 顺时针闭合中心线、T1–T14 弯号锚点、起终点线（与控制线重合 `0.0 m`）、分段路幅、路肩与护墙 | 投影闭环全长与 FIA 公布 `5,278 m` 误差在 `±20 m` 内；T9–T10 高速弯与 T11–T12 减速弯符合 2022+ 现役线形 |
| **维修区、维修楼与围场** | [FIA 2026 文件 5，维修道图 v1](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf#page=3) · [文件 5 围场与电池隔离图](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf#page=5) · OSM | 主直道东侧（内圈）维修道、维修楼、11 支车队工位、围场及 F1 Paddock Club 上层平台 | 维修道入/出口顺接主赛道；按 FIA 图示方向与 2026 年终车队积分榜（2027 赛季顺序）从 Pit Exit 至 Pit Entry 依序落位（Mercedes → Cadillac） |
| **看台与观赛区** | [官方票务总览](https://www.grandprix.com.au/en/tickets) · [Oversteer48 2026 看台指引](https://oversteer48.com/australian-grand-prix-tickets/) · `stands-catalog.json` | 17 座现役对号看台台体、Paddock Club 及 Park Pass 观赛土坡、局部顶棚与座席 | 2026 现役清单完整且剔除已停用的 Moss 看台；外侧/内侧与 T1–T14 及主直道位置一致；顶棚标注与实况吻合 |
| **观众入口、人行桥与园内道路** | [官方观众地图](https://www.grandprix.com.au/en/event/map) · [进场指引](https://www.grandprix.com.au/en/event/getting-here) · [入口门位置整理](https://oversteer48.com/albert-park-gates-entrances-f1/) · OSM | Gate 1、2、3、5、8、9、10 检票门、跨赛道步行桥、Aughtie Drive / Lakeside Drive 与园内步道网 | 7 个编号入口落位明确；内圈看台（Brabham、Ricciardo、Webber）具备跨赛道人行接驳 |
| **阿尔伯特公园湖与周边地标** | OSM 水域、岛屿与建筑 · [Albert Park Circuit 资料](https://en.wikipedia.org/wiki/Albert_Park_Circuit) | 阿尔伯特公园湖（含 Gunn Island 等内岛孔洞）、湖畔码头、MSAC 体育中心、Lakeside 体育场、高尔夫球场与树林 | 湖面与孔洞闭合无破面；环湖重点建筑和绿地与 OSM 一致且不侵入赛道及缓冲区 |

## 资料与对象

| 对象 | 依据 | 项目中的精度 |
| --- | --- | --- |
| **赛程与正赛时刻** | [FIA 2026 文件 2，竞赛签证](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_visa.pdf) · [FIA 2026 文件 31，赛程表 v4](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_timetable_v4.pdf) · [FIA 2026 文件 68，正赛最终成绩](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_final_race_classification.pdf) | FP1 3 月 6 日 `12:30–13:30`、FP2 `16:00–17:00`；FP3 3 月 7 日 `12:50–13:50`（V4 调整）、排位赛 `16:00–17:00`；正赛 3 月 8 日 `15:00 AEDT`（58 圈 / `306.124 km`）。2026 正赛冠军 George Russell（Mercedes），2026 正赛最快圈 Max Verstappen `1:22.091`（第 43 圈）。 |
| **现役赛道、14 弯与单圈纪录** | [FIA 2026 文件 5，赛道图 v2](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf#page=2) · [F1 官方赛事页](https://www.formula1.com/en/racing/2026/australia) · [2026 澳大利亚大奖赛条目](https://en.wikipedia.org/wiki/2026_Australian_Grand_Prix) · [Albert Park Circuit 条目](https://en.wikipedia.org/wiki/Albert_Park_Circuit) | 顺时针，**14 弯**（2022+ 线形）：T1 右（Jones/Brabham）、T2 左（Brabham）、T3 右（Sports Centre/Hill）、T4 左（Ricciardo/AmEx）、T5 右（Stewart）、T6 右（**In Her Corner**，2026 年正式命名致敬女工程师 Laura Mueller 与 Hannah Schmitz）、T7 左（Lakeside）、T8 右（Button/Clark）、T9 左–T10 右（Waite 高速连续弯）、T11 右（Vettel/Webber）、T12 右（Lauda）、T13 左（Schumacher）、T14 右（Prost 末弯）。官方正赛单圈纪录为 Charles Leclerc（Ferrari）于 2024 年第 56 圈创下的 **`1:19.813`**。 |
| **维修区与 11 队工位顺序** | [FIA 2026 文件 5，维修道图 v1](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf#page=3) · [FIA 2026 文件 5，围场与车房平面](https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf#page=5) | 维修道位于主直道东侧（内圈），限速 `80 km/h`。按 2026 年终车队积分榜（2027 赛季顺序），由南向北（比赛方向，Pit Entry → Pit Exit）经 **Cadillac → Aston Martin → Williams → Audi → Haas → Alpine → Racing Bulls → McLaren → Red Bull → Ferrari → Mercedes**；即由北侧 Pit Exit 端（FOM A–C 旁）向南侧 Pit Entry 端（FIA 37–41 旁）依次为 Mercedes 至 Cadillac。具体车房开间门洞与前场设备尺度为示意。 |
| **看台、顶棚与 2026 票价** | [官方票务总览](https://www.grandprix.com.au/en/tickets) · [Oversteer48 看台总览](https://oversteer48.com/australian-grand-prix-tickets/) · [Piastri 看台](https://oversteer48.com/piastri-grandstand-australian-grand-prix/) · [AmEx 看台](https://oversteer48.com/amex-grandstand-australian-grand-prix-melbourne/) · `src/circuits/melbourne/stands-catalog.json` | 2026 年共 **17 座现役对号看台**（含新设 Piastri 看台与 2025 年增设的 AmEx 看台；原 **Moss** 看台于 2026 年取消并改设 Jones 无障碍平台），另含维修楼上层的 **Paddock Club** 与环湖 **Park Pass** 自由观赛区。2026 年 4 日套票官方标准价（AUD）：Piastri `$1,045`；Fangio / Prost / Brabham / Jones `$825`；Lauda / Schumacher / Senna / Stewart / Hill / Ricciardo / AmEx `$690`；Button / Clark / Vettel / Waite / Webber `$565`；Park Pass `$385`（单日 Thu `$45` / Fri `$90` / Sat `$160` / Sun `$210`）。设有后排/上层顶棚的高级（Premium）分档及 Paddock Club 未公布 2026 单独公开标价，目录记为 `null`（`not published`）。注：当前官网部分实时页面已切换至 2027 赛事，目录仅采信已核实的 2026 年价格。 |
| **观众入口与园内动线** | [官方观众地图](https://www.grandprix.com.au/en/event/map) · [进场指引](https://www.grandprix.com.au/en/event/getting-here) · [入口门指南](https://oversteer48.com/albert-park-gates-entrances-f1/) | 园区开放 **Gate 1、2、3、5、8、9、10** 共 7 处观众门（无 4、6、7 号门）。Gate 1–2 沿 Canterbury Road，Gate 3、5 沿 Albert Road，Gate 8–10 沿 Queens Road。 |

## 看台、票区与入口映射

下表按顺时针赛道顺序列出 2026 年澳大利亚大奖赛全部现役看台、贵宾区与自由观赛区（已验证细节见 [`stands-catalog.json`](../src/circuits/melbourne/stands-catalog.json)）。

| 代码 | 看台 / 票区 | 位置与侧别 | 顶棚覆盖 | 推荐入口 | 2026 4 日票价 (AUD) |
| --- | --- | --- | --- | --- | --- |
| **PIA** | 皮亚斯特里看台 · Piastri | 主直道北段（外侧 · 起终点线旁） | 部分（Standard A–N 露天；Premium AA–NN 有顶） | Gate 1 · Canterbury Rd | `$1,045`（Standard 起；Premium 未公开） |
| **FAN** | 方吉奥看台 · Fangio | 主直道（外侧 · 正对维修区与发车格） | 部分（Standard A–N 露天；Premium AA–NN 有顶） | Gate 1 · Canterbury Rd | `$825`（Standard；Premium 未公开） |
| **JON** | 琼斯看台 · Jones | 1 号弯制动区（外侧） | 无（仅顶部 VIP 包厢有顶） | Gate 1 · Canterbury Rd | `$825` |
| **BRA** | 布拉汉姆看台 · Brabham | 1–2 号弯（内侧） | 无（仅顶部包厢有顶） | Gate 1 · Canterbury Rd | `$825` |
| **HIL** | 希尔看台 · Hill | 3 号弯（外侧） | 无（2023 年重建后全露天） | Gate 3 · Albert Rd | `$690` |
| **RIC** | 里卡多看台 · Ricciardo | 3–4 号弯（内侧 · 过人行桥可达） | 部分（主体露天；A–D 区后排 K–T 有顶） | Gate 2 · Canterbury Rd | `$690`（Standard；Premium 未公开） |
| **AMX** | 美国运通看台 · American Express | 4 号弯（外侧） | 无 | Gate 3 · Albert Rd | `$690` |
| **STE** | 斯图尔特看台 · Stewart | 5 号弯出口（外侧） | 无 | Gate 3 · Albert Rd | `$690` |
| **BUT** | 巴顿看台 · Button | 8 号弯高速右弯（外侧） | 部分（Standard A–H 露天；Premium AA–GG 有顶） | Gate 5 · Albert Rd | `$565`（Standard；Premium 未公开） |
| **CLA** | 克拉克看台 · Clark | 8–9 号弯之间湖畔直道（外侧） | 部分（Standard A–F 露天；Premium AA–GG 有顶） | Gate 8 · Queens Rd / Gate 5 | `$565`（Standard；Premium 未公开） |
| **WAI** | 怀特看台 · Waite | 9–10 号弯高速连续弯（外侧） | 无 | Gate 8 · Queens Rd | `$565` |
| **VET** | 维特尔看台 · Vettel | 11 号弯入口（外侧） | 无 | Gate 9 · Queens Rd | `$565` |
| **WEB** | 韦伯看台 · Webber | 11 号弯（内侧） | 无 | Gate 9 / Gate 10 · Queens Rd | `$565` |
| **LAU** | 劳达看台 · Lauda | 12 号弯（外侧） | 无 | Gate 10 · Queens Rd | `$690` |
| **SCH** | 舒马赫看台 · Schumacher | 13–14 号弯之间（外侧 · 对向维修道入口） | 部分（Standard A–N 露天；2026 Premium 后半段 AA–NN 有顶） | Gate 10 · Queens Rd | `$690`（Standard；Premium 未公开） |
| **PRO** | 普罗斯特看台 · Prost | 14 号末弯（外侧 · 对向维修道入口） | 部分（Standard A–N 露天；2026 Premium 后半段 AA–NN 有顶） | Gate 10 · Queens Rd | `$825`（Standard；Premium 未公开） |
| **SEN** | 塞纳看台 · Senna | 主直道南段 / 14 号弯出口（外侧） | 部分（Standard A–N 露天；2026 Premium 后半段 AA–NN 有顶） | Gate 10 · Queens Rd / Gate 1 | `$690`（Standard；Premium 未公开） |
| **PAD** | F1 围场俱乐部 · Paddock Club | 主直道维修楼车房上方（内侧） | 有（室内包厢 + 屋顶观景平台） | Gate 1 · Canterbury Rd | `null`（未在常规看台价目表公开） |
| **GA** | Park Pass 自由观赛区 | 环湖土坡 A（T2 内）、B（T8 外）、C（T9 外）及 D–N | 无（露天草坡与低阶观赛点） | 全园区入口（Gate 1–10） | `$385`（4 日；单日 `$45 / $90 / $160 / $210`） |

- **已停用看台说明**：**Moss 看台**（原位于 1 号弯外侧琼斯看台旁）于 2026 赛季取消，原址改设 Jones 看台无障碍观赛平台，因此未列入 2026 现役看台生成列表。

## 离线重建

```powershell
# 由离线 OSM 快照与 GeoJSON 重新生成墨尔本赛道及坐标投影
python tools/osm-raw-melbourne/fetch_osm.py   # 仅需刷新原始 OSM 数据时运行（输出 tools/osm-raw-melbourne/venue.osm.gz）
python -X utf8 tools/gen-melbourne.py
```

- 原始快照与辅助边界：`tools/osm-raw-melbourne/venue.osm.gz`、`tools/osm-raw-melbourne/au-1953.geojson`
- 坐标基准：`src/circuits/melbourne/projection.json`（`center: [200, 400]`，`M: [-500, 25]`，与 `src/satellite.js` 1:1 对齐；`TRUE_NORTH = [0, 1]`）
- 实测生成结果：145 点顺时针闭合赛道 `5,273.19 m`（FIA 官标 `5,278 m`）、`pit` `710.73 m`、`bounds: [-820.0, -880.0, 1180.0, 1585.0]`（含北端 Queens Rd / St Kilda Rd 街角补全，已裁除 St Kilda Rd 东侧 Fawkner Park 绿地与 Canterbury Rd 西南外围住宅路网）、阿尔伯特公园湖（235 外环点 + 3 岛内环）、664 栋建筑、7 座码头、284 块区域、1,107 条道路、4 条步行连接、35 处人行横道、3 座天桥、12 个入口门点、2,451 棵原始树点、12 条林带

## 本地生产验收

- 生产构建：`npm run build` 退出码 `0`（120 模块，生成 `dist/assets/melbourne-DR_izwcv.js` 521.25 kB）
- 运行预览：`npm run preview -- --host 127.0.0.1 --port 4173`（访问入口 `http://127.0.0.1:4173/?c=au`）
- 模块级自检：
  - `pit.js`：214 个网格、0 NaN、进/出口合流偏移 `0.666 m` / `0.303 m`、`8.32 m` 维修区通道、52 个车位（4 FIA + 11×4 车队 + 4 FOM）与 Paddock Club 上层露台
  - `scenery.js` + `crossing.js`：3 座跨赛道天桥与 2 座 MSAC 步行天桥（实测最小净高 `5.39 m`）、湖泊 + 3 岛 + 7 座码头、664 栋建筑（含阶梯蓝椅/过道/媒体席/悬挑桁架顶棚/草皮白线的湖畔体育场细化看台）、20 个果岭旗杆、7 个开放检票门（1/2/3/5/8/9/10 号门）、全部 18 处看台及前方视野零树遮挡
  - `stands.js`：19 个官方目录条目（17 座模型看台共 33,313 席 + `PAD` + `GA` 自然草坡与前缘矮护栏/野餐垫/木长椅）、72 个选座碰撞体、0 自相交与看台重叠，最小距赛道 `17.21 m`、距湖岸 `22.70 m`
- 浏览器多端走查（`0` 控制台/脚本错误、`0` 个 HTTP ≥ 400 请求）：
  - `1440×900` 与 `430×900` 复核：`FAN`（方吉奥看台）`Standard (Rows A–N)` 与 `Premium (Rows AA–NN)` 分区视角均完全避开维修楼遮挡
  - `1440×900` 场馆总览与北角补全：`BUT` 上方北端（公园尖端、Mac.Rob 女中建筑群与 Queens Rd 塔楼）补全自然无外溢，东侧 Fawkner Park 绿地与西南外围住宅路网已裁除；地标标签仅保留 `阿尔伯特公园湖（冈恩岛）` 与 `湖畔体育场`（已移除 `维修楼与围场`）
  - `1440×900` 湖畔体育场与看台清树：`湖畔体育场` 双侧看台阶梯蓝座、过道、玻璃媒体间、钢桁架顶棚及足球场白线/照明塔清晰；`BUT`、`WAI`、`JON`、`RIC` 与 `GA` 均无树木穿模或挡视，`GA` 草坡衔接自然
  - `1440×900` 夜间 + `EN` + 分享与切换：黑夜照明、英文界面、`#shareBtn` 二维码海报及 `#brand` 切换 Monza (`it`) 后切回墨尔本 (`au`) 均正常
