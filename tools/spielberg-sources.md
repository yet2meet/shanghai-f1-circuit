# 斯皮尔伯格红牛环赛道数据与验收

**版本** **2026 奥地利大奖赛**（Formula 1 Lenovo Austrian Grand Prix 2026），赛事窗口 6 月 25 至 28 日，官方 F1 赛程 **6 月 26 至 28 日**，正赛于 6 月 28 日当地时间 **15:00 CEST**（UTC+2，13:00 UTC）发车，**71 圈**，单圈全长 **4.326 km**（正赛总赛程 **307.026 km**，发车线较终点线前移 `120 m`），顺时针 **10 弯**。场景采用东向 `X`、北向 `N` 的米制平面投影（`LAT0 = 47.2225°`、`LON0 = 14.7625°`、`R = 6,371,000`、`M = [-500, 25]`，与 `src/satellite.js` 严格 `1:1` 对齐），Three.js 采用 `z = -N`，高程以 **DATUM = 679.0 m**（EU-DEM v1.1 25m）为模型 `y = 0` 基准（发车直道接近 `y ≈ 0.7 m`，T3 爬升至 `y ≈ +65 m`）。日光按赛道坐标（`47.2225°, 14.7625°`）与正赛发车时刻（`2026-06-28 13:00 UTC`）由 NOAA 太阳位置算法计算（儒略日 `2461220.041667`，赤纬 `+23.2603°`，均时差 `-3.3181 min`，真太阳时 `13:55`，时角 `+28.9330°`），正北顺时针方位约 **234.08°**、高度约 **56.71°**。

## 资料与对象

| 对象 | 依据 | 项目中的精度 |
| --- | --- | --- |
| **现役赛道（10 弯）** | [F1 官方赛事页](https://www.formula1.com/en/racing/2026/austria) · [Red Bull Ring 官方资料](https://www.redbullring.com/en/) · [2026 奥地利大奖赛条目](https://en.wikipedia.org/wiki/2026_Austrian_Grand_Prix) · OSM relation `5309181` | 顺时针闭合 10 弯（7 右 3 左）：T1 Niki Lauda（右）、T2 上坡左折（左）、T3 Remus 发卡弯（右）、T4 Rauch（右）、T5（右）、T6（左）、T7（左）、T8 Würth（右）、T9 Jochen Rindt（右）、T10 Red Bull Mobile（右）。FIA 核定单圈 `4.326 km`（71 圈 `307.026 km`）。官方正赛单圈纪录为 Oscar Piastri（McLaren）于 2025 年第 59 圈创下的 **`1:07.924`**；2026 正赛冠军 George Russell（Mercedes），2026 最快圈 Kimi Antonelli（Mercedes）**`1:10.374`**（第 59 圈）。 |
| **地形高程与卫星对齐** | OpenTopoData `eudem25m`（EU-DEM v1.1 25m，71×64 网格，步长 40 m） · `tools/osm-raw-spielberg/eudem25m.json.gz` | 覆盖 `[-1400..1400] × [-1160..1360]`，海拔 `661.17 m–1053.87 m`（相对 `DATUM = 679.0 m` 约 `-17.8 m..+374.9 m`）。轨道走廊与维修楼平台经局部顺滑融合进 `terrain-data.json`，`terrainMesh` 顶点直接位于世界空间 `(x, y, -n)` 供 `src/satellite.js` 克隆贴合。 |
| **维修区、维修楼与核心地标** | FIA 2026 奥地利大奖赛维修道图（V1） · OSM `289111668`（`Boxenstraße`）、`118364939`（`Box`）、`5443064309`（`Der Bulle vom Spielberg`） | 主直道行驶方向由东向西，维修道位于北侧内场。从 Pit Entry（东）到 Pit Exit（西）沿 FIA 格局布置 FIA×3 + FOM + Marshals + Walkway，并按 2026 年终车队积分榜（2027 赛季顺序）排列 11 支车队开间（Mercedes → Ferrari → Red Bull → McLaren → Racing Bulls → Alpine → Haas → Audi → Williams → Aston Martin → Cadillac）；维修楼南侧还原 Voestalpine Wing 悬挑翼片与 Welcome Center，内场高地还原巨型钢铁红牛雕塑。车房门洞与设备尺寸为示意。 |
| **看台、颜色分区与 2026 票价** | [Red Bull Ring 官方票务](https://www.redbullring.com/en/events-tickets/formula-1/) · [Oversteer48 红牛环看台指引](https://oversteer48.com/red-bull-ring-f1-tickets-guide/) · `src/circuits/spielberg/stands-catalog.json` | 收录 **12 个官方入口**：`SZ` Start-Ziel（有顶棚，A–C / O–Q €540、D–N €680，Yellow Zone）、`ST` Steiermark（€680，Blue Zone）、`RB` Red Bull（由 OSM 南段 `118364945` A–H 与北段 `604402038` I–N 合并为同一 `AT-RB` 入口，A €680 / B €540 / C–E €410 / F–I €345 / J–N €275，Blue Zone）、`T3`（OSM `1228485529`，€540，Blue Zone）、`SB` Schönberg（€380，Green Zone）、`GA` General Admission 绿区自由草坡（€160，Green Zone）、`NO` Nord（OSM `565072384`，有顶棚，€325，Yellow Zone）、`MI` Mitte（OSM `1077517159`，€279，Yellow Zone）、`T8`（€380，Yellow Zone）、`T9` Ost（OSM `1077423719`，€475，Yellow Zone）、`T10`（OSM `1077423720`，€420，Yellow Zone）及维修楼上层 `PAD` Paddock Club（公开单价未公布 `null`）。台体轮廓、坡度基座、顶棚边界与模型排座均为示意。 |
| **缓冲区、下穿隧道、路网与山地林景** | [OpenStreetMap](https://www.openstreetmap.org/)（ODbL）`tools/osm-raw-spielberg/venue.osm.gz` | 还原 T1（Niki Lauda）与 T9/T10（Rindt / Red Bull Mobile）标志性**红白奥地利国旗涂装缓冲区**及各弯 `natural=shingle` 砂石缓冲区；还原 OSM 4 条下穿隧道（`118320673`、`118196515`、`380480377`、`380480405`）降坡通道与混凝土洞口；还原 Driving Center 动态场地、水塘、直升机坪 `1187847636`、Landhotel Schönberghof（`155581853`）、Gates A–F 观众入口牌坊，以及沿施蒂利亚山谷地形生长的针叶/混交林批处理植被（严格关闭树干与树冠阴影投射 `castShadow = false` 并避让赛道、缓冲区、道路、建筑与看台前方视线）。 |

## 看台、票区与入口映射

下表按顺时针赛道顺序列出 2026 年奥地利大奖赛全部 12 处看台与观赛区（结构化数据见 [`stands-catalog.json`](../src/circuits/spielberg/stands-catalog.json)）：

| 代码 | 看台 / 票区 | 位置与侧别 | 颜色分区 | 顶棚覆盖 | 推荐入口 | 2026 三日票价 (EUR) |
| --- | --- | --- | --- | --- | --- | --- |
| **SZ** | 起终点看台 · Start-Ziel | 主直道南侧（外侧 · 正对发车格与维修区） | Yellow Zone | 有（全段悬挑顶棚） | Gate A / Gate B | `€540`（A–C / O–Q）· `€680`（D–N） |
| **ST** | 施泰尔马克看台 · Steiermark | 1 号弯（Niki Lauda 弯）外侧 | Blue Zone | 无（露天） | Gate B | `€680` |
| **RB** | 红牛看台 · Red Bull | T1→T3 上坡外侧（南段 A–H + 北段 I–N） | Blue Zone | 无（露天） | Gate C / Gate B | `€680`（A）/ `€540`（B）/ `€410`（C–E）/ `€345`（F–I）/ `€275`（J–N） |
| **T3** | 3 号弯看台 · T3 / Remus | 3 号弯外侧（赛道最高点发卡弯） | Blue Zone | 无（露天） | Gate D | `€540` |
| **SB** | 舍恩贝格看台 · Schönberg | T3→T4 Schönberg-Gerade 北侧草坡 | Green Zone | 无（露天） | Gate D / Gate E | `€380` |
| **GA** | 绿区自由草坡 · General Admission | T3→T4 北侧自然山坡草坪（Stehplatz） | Green Zone | 无（露天草坡） | Gate D / Gate E | `€160` |
| **NO** | 北看台 · Nord | 4 号弯（Rauch 弯）外侧 | Yellow Zone | 有（全段顶棚） | Gate E | `€325` |
| **MI** | 中心内场看台 · Mitte | 内场中心山丘（紧邻巨型红牛雕像） | Yellow Zone | 无（露天） | Gate E | `€279` |
| **T8** | 8 号弯看台 · Turn 8 | 8 号弯出口北侧 | Yellow Zone | 无（露天） | Gate E | `€380` |
| **T9** | 9 号弯看台 · T9 / Ost | 9–10 号弯外侧（Rindt 弯） | Yellow Zone | 无（露天） | Gate F | `€475` |
| **T10** | 10 号弯看台 · Turn 10 | 10 号末弯外侧（Red Bull Mobile 弯） | Yellow Zone | 无（露天） | Gate F | `€420` |
| **PAD** | F1 围场俱乐部 · Paddock Club | 维修楼（Box）车房上层（内侧） | VIP / Hospitality | 有（室内包厢及屋顶露台） | Gate A | `null`（未在常规看台价目表公开） |

## 离线重建

```powershell
# 仅在需要重新抓取原始数据时运行
python -X utf8 tools/osm-raw-spielberg/fetch_osm.py   # 输出 tools/osm-raw-spielberg/venue.osm.gz 与 at-1969.geojson
python -X utf8 tools/osm-raw-spielberg/fetch_dem.py   # 输出 tools/osm-raw-spielberg/eudem25m.json.gz

# 从离线快照重新生成 Red Bull Ring 投影、地图与地形网格数据
python -X utf8 tools/gen-spielberg.py
```

- 原始快照目录：`tools/osm-raw-spielberg/`（`venue.osm.gz` 含 19,256 nodes / 1,718 ways / 48 relations；`eudem25m.json.gz` 含 EU-DEM v1.1 71×64 网格；`at-1969.geojson` 为 bacinger 参考线）。OSM 数据 © [OpenStreetMap 贡献者](https://www.openstreetmap.org/copyright)（ODbL）；高程数据源自 Copernicus EU-DEM v1.1 (25m) via OpenTopoData。
