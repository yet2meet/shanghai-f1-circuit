# 拉斯维加斯街道赛道 · 数据来源与建模说明

本档案对应 **2026 年 Formula 1 喜力拉斯维加斯大奖赛（Formula 1 Heineken Las Vegas Grand Prix 2026）** 的 **拉斯维加斯大道街道赛道（Las Vegas Strip Circuit）** 场景（`id: 'lv'`）。

## 1. 赛事与赛道基线

- **赛程日期**：2026 年 11 月 19–21 日；正赛 **11 月 21 日（周六）当地时间 20:00 PST**（默认夜景开场）
- **正赛圈数**：50 圈
- **官方单圈长度**：6.201 km（3.853 miles）；投影后 `us-2023.geojson` 闭合长度 **6,220.7 m**（+0.32%）
- **弯道与方向**：17 个弯，**逆时针（Counter-clockwise）**行驶
- **正赛圈速纪录**：1:33.365（Max Verstappen，2025）；2026 正赛最快圈 1:35.591（Liam Lawson）
- **坐标投影**：`LAT0 = 36.1147`、`LON0 = -115.1680`、`R = 6371000`、`M = [-500, 25]`（与 `src/satellite.js` 严格对齐）
- **日间太阳角度**：按 2026-11-21 14:30 PST（22:30 UTC）NOAA 算法计算，方位角 `225.47°`、高度角 `19.05°`

## 2. 公开数据来源

| 内容 | 来源 | 说明 |
| --- | --- | --- |
| 赛道中心线 | [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) `us-2023.geojson`（MIT） | 99 点闭合中心线，按逆时针排列，起终点在 Grand Prix Plaza 直道 |
| 维修道与周边建筑/路网/水系 | [OpenStreetMap](https://www.openstreetmap.org/)（ODbL） | 3×3 分片拉取自 `api.openstreetmap.org/api/0.6/map`，保留在 `tools/osm-raw-vegas/venue.osm.gz`；含 `way 1223479152` 维修通道、`way 1198427833` Grand Prix Plaza（19.5 m / 4 层）、`way 976405284` Sphere、`way 402543930` High Roller、`way 27831699` 巴黎埃菲尔铁塔、`way 22971030` 百乐宫喷泉湖、单轨高架及过街天桥 |
| 核心地标尺寸 | 公开建筑与景区资料 | **Sphere**：高约 112 m（366 ft）、最大直径约 157 m（516 ft）；**High Roller 摩天轮**：总高 167.6 m（550 ft）、轮径 158.5 m（520 ft）、28 个轿厢；**Paris 埃菲尔铁塔**：高 164.6 m（540 ft）；**Grand Prix Plaza**：长约 304 m（~1,000 ft）、4 层、屋顶 F1 标志巨型 LED 展板（约 147 m / 481 ft） |
| 分区与票价参考 | Formula 1 / F1 Las Vegas GP 公开分区与三日票参考价（USD） | 收录 East Harmon（PG1 主看台 / T3）、Koval（KOV）、T-Mobile Sphere 区（SG1/SG3/SG5/SG7）、T12、Flamingo 自由观赛区、Bellagio Fountain Club、West Harmon（WH）及 Paddock Club |

## 3. 实测与示意边界

- **按 OSM 测绘定位**：主赛道走势、维修通道中心线、Grand Prix Plaza 位置与主尺度、Sphere / High Roller / 巴黎埃菲尔铁塔 / 百乐宫湖体位置及主要酒店塔楼轮廓。
- **模型示意项**：
  1. 赛道宽度（取 13 m，半宽 6.5 m）、路肩与连续防撞护墙高度、起终点线与 22 个发车格精确间距。
  2. Grand Prix Plaza 车房内景（按 2026 年终车队积分榜 / 2027 赛季 11 支车队顺序：Pit Exit 至 Pit Entry 为 Mercedes 至 Cadillac，分配 44 个车队开间及 FIA/FOM 开间）、维修墙指挥台与屋顶 F1 LED 发光图形为建筑示意。
  3. Sphere 外壳动态光影、百乐宫湖面水光与喷泉水柱阵列、酒店立面夜间窗光与霓虹冠顶为程序化夜景可视化效果。
  4. 各看台与观赛区台体轮廓、顶棚、阶梯过道、出入口、排座数量与参考票价口径（区段与起价归属参考公开资料，未公布单价的高端包厢如 Bellagio Fountain Club、Paddock Club 仅标注“未公布 / 未定价”）。

## 4. 数据重建命令

```bash
python -X utf8 tools/osm-raw-vegas/fetch_osm.py
python -X utf8 tools/gen-vegas.py
```
