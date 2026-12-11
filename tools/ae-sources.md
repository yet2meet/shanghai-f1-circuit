# 亚斯码头赛道资料与模型基准

## 赛事与坐标

- **目标版本**为 2026 年阿布扎比大奖赛，12 月 6 日当地时间 17:00 发车，58 圈。采用 2021 年改建后的 **5.281 km、16 弯、逆时针**布局。以 FIA 赛图核对 T5 发夹弯、T6–T7 减速弯、T9 Marsa Corner、房车工作区和 T1 的维修出口交叉。 [F1 正赛日程](https://www.formula1.com/en/latest/article/formula-1-etihad-airways-abu-dhabi-grand-prix-2026.5mmDojxBdiltjPgeIxAKOq) · [FIA 2026 文件 8，第 2–3 页](https://www.fia.com/system/files/decision-document/2026_abu_dhabi_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_red_zone.pdf)
- **投影原点**为北纬 **24.4672°**、东经 **54.6031°**，与启动页地球定位一致。数据为米制 `[东, 北]`，Three.js 的北向为 `-z`。地面以 `y = 0` 为场内相对基准，水面用 **−2.25 m** 示意。OSM 折线闭合后 **5,296.97 m**，Three.js 采样叠加局部桥面高差后 **5,298.06 m**，相对官方值分别高 **0.30%**、**0.32%**。
- **中心线**取 OSM 关系 `19882715` 的 6 条连续道路。维修道顺序为 `176695254 → 176695255 → 176695253`，其中 `176695255` 标为 `tunnel=yes, layer=-1`。维修道接点、上下关系及车房分配再对照 FIA 2026 图。 [OSM 现役环线](https://www.openstreetmap.org/relation/19882715) · [OSM 维修出口隧道](https://www.openstreetmap.org/way/176695255)
- **可复现数据**保留于 `tools/osm-raw-ae/venue.osm.gz`，来自 OSM API 分四框查询并集，按道路、建筑、绿地、岸线和手工核对的地物白名单过滤。四框分别以纬线 `24.469`、经线 `54.602` 分割总范围 `54.589,24.457,54.616,24.483`。初次整框请求超过 API 的节点上限，分框后均取得有效 XML。运行 `python -X utf8 tools/gen-ae.py` 生成 `public/circuits/ae/map-data.json`。地形为平面基准加局部工程高差，未使用区域 DEM。 [OpenStreetMap 数据许可](https://www.openstreetmap.org/copyright)

## 官方看台与票区对照

2026 年 **四日票**公开起价以各产品页和官方总目录收录，单位 **AED**。目录记录参考票期和起价，库存、税费分拆及现场座号以主办方为准。官方媒体图用于核对实体台体、常规区、GA、款待区和步行动线。 [2026 官方票务](https://www.abudhabigp.com/en/formula1/tickets-2026/) · [官方媒体手册，第 11 印刷页](https://www.fia.com/sites/default/files/document.pdf#page=12)

| 入口 | 官方票区 | 实体与观赛方向 | AED 起价 |
| --- | --- | --- | ---: |
| M | [Main Grandstand](https://www.abudhabigp.com/en/formula1/tickets-2026/main-grandstand-4day) | OSM `188731381`，对着起终点直道 | 6,200 |
| N | North Grandstand | OSM `168411369`，T5 连续弧段 | 2,595 |
| W | [West Grandstand](https://www.abudhabigp.com/en/formula1/tickets-2026/west-grandstand-4day) | OSM `133907352`，T6 侧和 T7 侧分区共用入口 | 4,500 |
| S | South Grandstand | OSM `133907081`，T9 码头弯 | 2,495 |
| MAR | [Marina Grandstand](https://www.abudhabigp.com/en/formula1/tickets-2026/marina-grandstand-4day) | OSM `133907079`，码头赛段 | 2,395 |
| NS | [North Straight Grandstand](https://www.abudhabigp.com/en/web/abu-dhabi-grand-prix/formula1/tickets-2026/north-straight-grandstand-4day) | 官方观众图，T5 后长直道外侧 | 2,400 |
| WS | West Straight Grandstand | 官方观众图，T6 刹车区外侧 | 2,395 |
| HILL | [Abu Dhabi Hill](https://www.abudhabigp.com/en/formula1/tickets-2026/abudhabi-hill-4day) | T2–T6 内场分级草坪、看台屏与照明 | 1,995 |
| PC | F1 Paddock Club | 维修楼上层平台及玻璃包厢 | — |
| D2 | [Deck at Two](https://www.abudhabigp.com/en/formula1/tickets-2026/deck-at-two-4day) | T2 旗坡旁 | 13,995 |
| SUN | Sunset Lounge | Yas Central 朝赛道的一面设观赛露台，H3 为活动入口标记 | — |
| CC | F1 Champions Club | 西入口 H4，T5–T6 后直道外侧的 Trackside Terrace 与屋顶露台 | — |
| D9 | [Deck at Nine](https://www.abudhabigp.com/en/formula1/tickets-2026/deck-at-nine-4day) | T9 外侧观景台 | 13,595 |
| LUNA | [Luna Lounge](https://www.yasmarinacircuit.com/en/venue-hire1) | 官方图 H6，亚斯会议中心的屋顶露台，使用 OSM 标记为 Media Center 的建筑轮廓 | — |
| 16360 | [16/360](https://www.abudhabigp.com/en/web/abu-dhabi-grand-prix/formula1/tickets-2026/16-360-4day) | T16 附近的平台（官方图 H7） | — |
| SHAMS | [Shams Suite](https://www.es-sport.ae/f1-shams-suite/) | T5 北看台楼顶观赛套房，面向发夹弯设露台 | 11,295 |
| HOUSE | The House | Marina 和 South 看台之间的分层观赛区，所在建筑按活动图和模型视线估定 | 2,995 |
| SC | [South Club](https://www.abudhabigp.com/en/formula1/tickets-2026/south-grandstand-club-4day) | 南看台观赛座席与后场室内酒廊 | 3,095 |
| NSC | [North Straight Grandstand Club](https://www.yasisland.com/en/packages-and-offers/f1-abu-dhabi-grand-prix-tickets) | 北直道看台观赛座席与 T5 端的楼梯式露天酒廊，两处均有看向长直道的视线 | 2,595 |

五座永久看台保留白色张拉膜顶棚和背侧支撑，北看台由同一平滑前缘和局部法线扫掠。两座直道看台依 2026 媒体图落位。模型共 **19 个观赛入口**，其中 7 个可选座入口（西看台两段）和 12 个草地或款待入口。Etihad 公布 **60,000** 的场馆参考容量，该资料沿用改建前的赛道介绍。模型按约 **55,000–60,000** 个对号座位做总量校准，**57,702 席**为模型计数。逐看台官方容量及 2026 排座图未取得，草坡及款待区不计入座椅模型总量。 [Etihad 场馆介绍](https://www.etihad.com/en-it/abu-dhabi/formula-1/your-guide-to-yas-marina-circuit)

## 地标与工程构造

| 地物 | 基准 | 模型边界 |
| --- | --- | --- |
| 维修楼与车库 | FIA 2026 车道及 40 开间、OSM `133907082` 车房轮廓 | 厂房开间与工作区为模型尺度。车库标牌从维修区入口按 2026 赛季最终车队排名排序，使用项目共用车队目录。 [F1 最终车队积分榜](https://www.formula1.com/en/results/2026/team) |
| 地下维修区出口 | OSM 地下道路及 FIA T1 出口路线，按模型沿里程插入下坡、顶板与上坡 | 公开资料缺纵坡、洞口和断面图，所有净空、坡度与洞口位置为模型量测值。 |
| W Abu Dhabi – Yas Island | OSM `1228229328`、`520940413` 双翼基底及建筑师、网壳工程方资料 | 双翼有逐层收分的窗格与层带、码头侧入口雨棚和屋顶泳池。跨线连廊为圆角壳体。网壳采用独立菱形玻璃、钢格、V 形支撑与分区流光，几何尺寸、灯色及节奏为模型示意。 [Asymptote](https://asymptote.net/projects/yas-marina-and-hotel/) · [sbp 网壳结构](https://www.sbp.de/en/project/yas-hotel/) · [Marriott 实景图库](https://www.marriott.com/en-us/hotels/auhwh-w-abu-dhabi-yas-island/photos/) |
| 游艇码头 | OSM 岸线、浮桥 `188466584` 与 `188732724`，配合官方平面图 | 按水域布置游艇群，泊位船只与灯光为示意。 [Yas Marina 2026 泊位手册](https://raceweekend.ae/wp-content/uploads/2026/11/YM_Race-Week-2026_Berth-Holders-Guidebook.pdf#page=25) |
| 太阳塔、围场与天桥 | OSM `1473728616`、`188732722`、官方观众和车房图 | 太阳塔为维修出口一侧独立地标，按施工方资料还原约 60 m 的含旗杆轮廓、白色三角外立面、深色双层观景带与入口。道路共用 OSM 端点，桥上与桥下用各自模型标高。 [Mannesmann 施工记录](https://www.mannesmann.com/fileadmin/footage/MEDIA/gesellschaften/mannesmann/documents/mlp/HFI_Global_02_en_Web.pdf#page=6) · [Arts Island 2021 外立面翻修](https://artsco.ae/wp-content/uploads/2026/01/ARTS-ISLAND-COMPANY-PROFILE-2025-NEW.pdf#page=49) |
| 法拉利世界 | OSM `139010069` 屋顶轮廓、Esri World Imagery 匹配漏斗和盾标位置、设计方照片与钢结构资料 | 复刻红色三翼曲面、银色檐带、立面窗格、钢构与直径约 100 m 的玻璃漏斗。入口细部与灯光按公开照片示意。 [Benoy 项目资料](https://www.benoy.com/projects/ferrari-world) · [ArcelorMittal 结构与围护](https://constructalia.arcelormittal.com/en/case-study-gallery/united-arab-emirates/iconic-roof-structure-with-arcelormittal-steel-ferrari-world-abu-dhabi) |

场景由 `sceneBoundary` 限定，保留赛道、亚斯码头、邻接道路和法拉利世界范围。东北侧超出范围的空地及海峡对岸底板裁去，道路和步道同步裁切。全景镜头按该范围限制平移，拉远时提高俯视角度。远处海面在相机裁剪面之前逐渐融入天际线。

## 自动检查与几何实测

`node tools/check-circuit-seats.mjs` 全站 10 条赛道通过，`ae` 验证 21 个座椅实例射线命中。`node tools/check-ae-geometry.mjs` 用 Node SSR 构建场景，检查全部 57,702 个座椅矩阵，**badScale = 0，badNaN = 0**。相邻中心距按水平投影取最小值，跨入口空间分箱确认 **≥ 0.85 m**。

| 入口 | 模型座位 | 最小相邻中心距 m | 座椅至赛道中心线最小距离 m |
| --- | ---: | ---: | ---: |
| M | 11,317 | 0.5100 | 18.42 |
| N | 14,176 | 0.5138 | 18.96 |
| W | 7,568 | 0.5100 | 29.17 |
| S | 6,438 | 0.5100 | 29.25 |
| MAR | 7,988 | 0.5100 | 23.88 |
| NS | 6,095 | 0.5099 | 24.52 |
| WS | 4,120 | 0.5100 | 45.58 |

模型列距为直段 **0.51 m**、北看台前缘 **0.54 m**，基准排深 **0.85 m**。裁排经 `standTuning` 传给排布、台体和地基。以维修道起点为 0，降坡段为 **594.63–648.63 m**、顶板段为 **648.63–719.34 m**、升坡段为 **719.34–776.34 m**。最大下坡 **17.91%**，最大上坡 **16.97%**。按约 1 m 纵向采样及三条横断射线测得顶板净空最小 **5.187 m**，W 酒店连廊底 **10.240 m**。这些数值描述模型，现场工程精度取决于公开图纸。

### 酒廊与草地复验

围场俱乐部从维修楼顶层露台观看起终点。Luna Lounge 在会议中心屋面使用开放露台。根据 2026 年活动照片，日落酒廊接入 Yas Central 的赛道侧，沙姆斯套房设在 T5 北看台的高层观景平台。冠军俱乐部在后直道 Trackside Terrace 建筑上设置玻璃包厢及露台。South Club 与 North Straight Club 的门票分别含对应看台的座席。北直道俱乐部的露天酒廊位置按北直道看台范围、票务说明与赛道视线建在靠 T5 的端部，公开活动图未单列它的建筑轮廓。 [官方场馆租赁指南](https://www.yasmarinacircuit.com/en/venue-hire1) · [官方款待说明](https://www.yasmarinacircuit.com/en/formula1/corporate-and-group-bookings) · [Sunset Lounge 2026 现场照片](https://www.es-sport.ae/f1-sunset-lounge/) · [Shams Suite 2026 现场照片](https://www.es-sport.ae/f1-shams-suite/) · [BDP 围场俱乐部与西入口改造](https://www.bdp.com/us/projects/yas-marina-circuit-expansion-at-the-paddock-club)

有标注的场内建筑使用 OSM 平面、建筑用途、层数或高度。另按场馆照片及公开说明补建可辨的玻璃立面、分层窗格、立柱、雨棚、车库开口、屋面构件与室外桌椅。缺少照片或立面图的辅助建筑按用途细化，窗格、楼层高度和屋顶设备为模型示意。公开资料可确认各款待区与赛道、看台及建筑的空间关系，现场包厢边界和室内平面仍以主办方资料为准。

草地使用标注为草地、花园或公园的 OSM 边界。各片草地在场地内沿赛道及缓冲区、维修道与围场铺面、道路、建筑、看台和相邻观赛区逐项裁切。Abu Dhabi Hill 的每层草坡也使用裁切后的同一范围。SSR 沿主赛道路幅、维修道和 OSM 道路投射向下射线核对实际草地网格，并测量全部 11 个款待入口的中心及四角承托关系。
