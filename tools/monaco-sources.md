# 摩纳哥蒙特卡洛赛道（Circuit de Monaco）建模与数据说明

本文件记录场馆 ID **`mc`**（直达参数 `?c=mc`）在 `D:\shanghai-f1-circuit` 中的数据快照、坐标高程基准、立体隧道建模方式、2026 赛季赛事/看台参考口径及离线重建命令。

## 1. 赛事与日照时间基准（2026 Season）

- **赛事名称**：2026 年 F1 摩纳哥大奖赛（Formula 1 Grand Prix de Monaco 2026）
- **竞赛日期**：2026-06-05 至 2026-06-07（正赛：2026 年 6 月 7 日 15:00 CEST / UTC+2）
- **赛道规格**：3.337 km · 19 个弯道 · 顺时针 · 78 圈（总赛程 260.286 km）
- **正赛最快圈速纪录**：1:12.909（Lewis Hamilton，Mercedes，2021）
- **投影与天文基准（NOAA Solar Calculator，43.7365°N, 7.4255°E）**：
  - 原点与投影：`src/circuits/monaco/projection.json`（`LAT0: 43.7365`, `lon0: 7.4255`, `R: 6371000`, `M: [-500, 25]`, `r: [1, 0]`, `d: [0, 1]`），与 `src/satellite.js` 严格保持 1:1 经纬度对齐。
  - 正赛日照（2026-06-07 15:00 CEST）：方位角 `229.10°`，高度角 `61.92°`
  - 黄昏预设（18:30 UTC）：方位角 `296.68°`，高度角 `5.36°`

## 2. 原始数据快照与高程处理

1. **OpenStreetMap（`tools/osm-raw-monaco/venue.osm.gz`）**
   - 经 Overpass DE 拉取覆盖 `7.4080°E..7.4420°E, 43.7240°N..43.7500°N` 的完整路网、建筑、水域、海岸线与防波堤/栈桥（131,535 节点 / 10,652 路径 / 55 关系）。
   - 提取蒙特卡洛大赌场、Hôtel de Paris、Café de Paris、Fairmont 酒店（含双天井）、Stade Nautique Rainier III 露天泳池、Sainte-Dévote 教堂、亲王宫（Palais Princier）、Yacht Club de Monaco、Grimaldi Forum 与 Boulevard Albert 1er 弧形维修楼（OSM `way/1029383901`）。
2. **赛道中心线（`tools/osm-raw-monaco/mc-1929.geojson`）**
   - 参考 `bacinger/f1-circuits`（MIT）顺时针几何并做 950 点等距平滑插值（实测投影二维周长 `3324.29 m`、三维周长 `3323.09 m`）。
3. **高程基准（Copernicus EU-DEM v1.1 25 m + 港湾海平校正）**
   - 离线快照位于 `tools/osm-raw-monaco/eudem25m.json.gz`（73×74 @ 40 m 近区）与 `eudem25m_far.json.gz`（53×45 @ 250 m 远山背景，最高峰约 +1126 m）。
   - **DSM 建筑屋顶畸变修正**：Copernicus EU-DEM 属于地表数字表面模型（DSM），在紧邻赫库勒港的海滨高层区域会受高层屋顶反射影响产生局部虚高，且海上网格返回 `null`。`tools/gen-monaco.py` 对地中海与赫库勒港水域强制归零（`0.00 m`）、对防波堤与码头设定 `+2.25 m` 水工基准，并结合赛道官方坡度锚点拟合出从 Piscine（`+2.30 m`）经 T1 Sainte-Dévote 攀升至 Casino Square（`+45.16 m`）再沿 Fairmont 发卡弯下穿 Tunnel Louis II 的平滑纵向高程曲线。
4. **Tunnel Louis II 上下穿结构（`terrain.js` + `tunnel-roads.js`）**
   - 隧道覆盖 `idx [436..539]`（在 1600 点渲染采样下对应 `i ∈ [735..909]`），北口高程 `+9.62 m`，南口高程 `+3.62 m`。
   - `terrain.js` 在 Tunnel Louis II 上方完整保留 `+18..+30 m` 地表覆土与 Fairmont/Portier 城市平台，仅跳过精准切入南北洞口净空截面的 16 个三角面元，确保卫星底图（`src/satellite.js` 复制 `terrain.geometry`）同时完美贴合上方山地与保持隧道洞口立体通透，洞内配备 24 小时可辨识暖光连续 LED 灯带及防撞矮墙。

## 3. 19 弯对照与 2026 看台 / 票价参考

| 看台 / 观赛区 | 对应弯角与位置 | 2026 三日参考价（EUR） | 建模与口径说明 |
| --- | --- | --- | --- |
| **X1 / X2** | Boulevard Albert 1er 发车直道西侧 | €1,330（参考） | X1/X2 随 ACM 街道规划动态调整，排座与口径标为示意参考 |
| **A1** | T1 Sainte-Dévote 弯心外侧 | €1,420 | 露天梯级看台，俯瞰首弯重刹与 Beau Rivage 上坡 |
| **Z1** | Quai John F. Kennedy 阶梯区 | €300 起（参考） | 港湾边经济型阶梯观赛区，面向 T10–T12 直道 |
| **B** | T3–T4 赌场广场（Standard / Gold） | €1,600 / €1,780 | 正对蒙特卡洛大赌场、镜面喷泉与广场花园 |
| **C** | T8 Portier 弯角外侧 | €1,330 | 俯瞰赛车冲入 Tunnel Louis II 北洞口 |
| **K** | T12–T13 港湾大道（K1–2 / K3–6 / K Gold） | €1,420 / €1,330 / €1,600 | Quai Albert 1er 合并分段看台群，面对赫库勒港游艇群 |
| **L** | T15–T16 泳池南内场（Std / Gold） | €1,330 / €1,600 | 紧贴 Stade Nautique Rainier III 泳池南侧 |
| **M (E/M)** | T13–T14 泳池西北侧 | €1,330 | 近赏泳池入口高速变线 |
| **N / P** | 赫库勒港北/南栈桥（Panne Nord / Sud） | €1,015 | 架设于 Port Hercule 游艇码头栈桥平台（+2.35 m） |
| **O** | 赫库勒港中栈桥（O Basso / O Alto） | €1,015 / €1,330 | 含贴水下层与独立钢结构支撑上层高架台体 |
| **T** | T16–T17 维修区对面（Lower / Upper） | €1,330 / €1,530 | Upper 层带顶棚，西向正对 2026 赛季 11 队维修楼与指挥台 |
| **V** | T19 Antony Noghès 末弯外侧 | €1,420 | 俯瞰 Rascasse 出弯与冲线回发车直道 |
| **ROCHER** | 亲王宫北麓巨岩坡道（General Admission） | ~€250（周日 €130） | 自由观赛草坡岩阶（+30..+50 m），不对号入座 |
| **BEL** | L 看台上方高台（Belvédère 贵宾露台） | 未公布（官方渠道预订） | 覆盖泳池弯与赫库勒港视野的贵宾观赛区 |
| **PAD** | 阿尔贝一世大道维修楼上层（Paddock Club） | 未公布（官方渠道预订） | 维修区车房上层围场俱乐部贵宾套票区 |

> 维修区排序按 `src/teams.js` 最新 2027 赛季序列（即 2026 年终车队积分榜顺序，`stands-catalog.json` 中 `pitGarageOrderEntryToExit`：Mercedes → Ferrari → Red Bull Racing → McLaren → Racing Bulls → Alpine → Haas → Audi → Williams → Aston Martin → Cadillac）沿弧形维修楼自 Pit Entry 向 Pit Exit 布置。

## 4. 离线数据重建与校验命令

```bash
# 1. （可选）重新在线拉取 OSM 与 EU-DEM 快照到 tools/osm-raw-monaco/
python -X utf8 tools/osm-raw-monaco/fetch_osm.py
python -X utf8 tools/osm-raw-monaco/fetch_dem.py

# 2. 从离线快照生成地图、地形与投影文件
python -X utf8 tools/gen-monaco.py

# 3. 校验全部看台拾取与构建产物
node tools/check-circuit-seats.mjs
npm run build
```

## 5. 数据许可说明

- 道路、水岸、码头、建筑与部分广场多边形数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)（ODbL）。
- 赛道参考中心线源自 [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits)（MIT 许可，见 [f1-circuits-LICENSE.md](../public/third-party/f1-circuits-LICENSE.md)）。
- 山地高程源自 Copernicus EU-DEM v1.1（25 m，经 OpenTopoData 获取）；卫星底图源自 Esri World Imagery。
