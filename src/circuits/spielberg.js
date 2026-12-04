// 斯皮尔伯格红牛环赛道（2026 奥地利大奖赛）档案。
// 资料与精度说明见 tools/spielberg-sources.md。
import * as THREE from 'three';
import { t } from '../i18n.js';
import { buildCars } from '../cars.js';
import { buildEnvironment } from '../environment.js';
import { seatColor, seatMatrix, seatWorld, seatFacing, SELECTED_COLOR } from '../seatkit.js';
import { buildTrack } from '../track.js';
import { canvasTex, std, V } from '../util.js';
import { buildStartGrid } from './sg/landmarks.js';
import { indexPath } from './suzuka/terrain.js';
import { buildTerrain, buildFarTerrain, groundAt } from './spielberg/terrain.js';
import { buildPit, pitPath } from './spielberg/pit.js';
import { buildSpielbergLandmarks } from './spielberg/landmarks.js';
import { buildScenery } from './spielberg/scenery.js';
import { buildSpielbergStands, standPlans } from './spielberg/stands.js';
import map from './spielberg/map-data.json';
import projection from './spielberg/projection.json';

const STANDS = [];
const TRUE_NORTH = [0, 1];
const venue = map.venue;

// 2026 奥地利大奖赛 FIA 官方顺时针 10 弯坐标 [弯号, x, n, 海拔相对高程 y]
const TURNS = [
  [1, -117.23, -359.88, 12.9],
  [2, -470.83, 227.25, 34.7],
  [3, -637.13, 411.64, 65.0],
  [4, 158.15, 344.23, 42.5],
  [5, -7.11, 203.90, 30.4],
  [6, -291.24, 173.70, 29.2],
  [7, -149.16, -50.44, 14.8],
  [8, -33.82, 32.19, 19.5],
  [9, 529.87, 72.00, 27.0],
  [10, 612.55, -128.04, 6.5],
];

const fiaSource = 'https://www.formula1.com/en/racing/2026/austria';
const gpTickets = 'https://www.redbullring.com/en/events-tickets/formula-1/';
const rbrSite = 'https://www.redbullring.com/en/';

const WALL_GAP = 3.0;

/** 依据各看台前沿多边形收缩外侧缓冲护墙，避免护墙或防撞网穿入 T1 Steiermark 等贴近赛道的看台。 */
function fitStandRunoffs(track, standSpecs) {
  const cross = (a, b) => a.x * b.z - a.z * b.x;
  const limits = [];
  for (const spec of standSpecs) {
    if (!spec.polygon?.length) continue;
    const points = spec.polygon.map(([x, n]) => V(x, n));
    track.pts.forEach((point, i) => {
      const normal = track.nor[i];
      for (let j = 0; j < points.length; j++) {
        const delta = points[j].clone().sub(point);
        const edge = points[(j + 1) % points.length].clone().sub(points[j]);
        const angle = cross(normal, edge);
        if (Math.abs(angle) < 1e-8) continue;
        const u = cross(delta, normal) / angle;
        const reach = cross(delta, edge) / angle;
        if (u < 0 || u > 1 || reach <= 0 || reach > 32) continue;
        limits.push({ distance: track.dist[i], width: reach - track.widthAt(i) - WALL_GAP - 0.8 });
      }
    });
  }
  track.gwL.forEach((width, i) => {
    for (const limit of limits) {
      const d = Math.abs(track.dist[i] - limit.distance);
      const wrap = Math.min(d, track.total - d);
      const taper = 0.28 * wrap;
      width = Math.min(width, Math.max(0, limit.width + taper));
    }
    track.gwL[i] = width;
  });
}

function controlLine(scene, track, index) {
  const texture = canvasTex(128, 16, (g, w, h) => {
    for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? '#e9e7dd' : '#252726';
      g.fillRect((x * w) / 16, (y * h) / 2, w / 16, h / 2);
    }
  });
  const N = track.N;
  const nor = track.nor[index];
  const prev = track.pts[(index + N - 1) % N];
  const next = track.pts[(index + 1) % N];
  const slope = next.clone().sub(prev).normalize();
  const normal = slope.y ? slope.clone().cross(nor).normalize() : new THREE.Vector3(0, 1, 0);
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(track.widthAt(index) * 2 - 0.86, 0.76).rotateX(-Math.PI / 2),
    std('#ffffff', { map: texture, depthWrite: false }, 0.8),
  );
  line.name = 'spielberg-control-line';
  line.applyMatrix4(
    new THREE.Matrix4()
      .makeBasis(nor, normal, slope)
      .setPosition(track.pts[index].clone().addScaledVector(normal, 0.214)),
  );
  line.renderOrder = -0.95;
  scene.add(line);
}

function hotelLandmark(hotel) {
  if (!hotel?.p?.length) return null;
  let sx = 0, sn = 0, gMax = -Infinity;
  for (const [x, n] of hotel.p) {
    sx += x;
    sn += n;
    gMax = Math.max(gMax, groundAt(x, -n));
  }
  const cx = sx / hotel.p.length;
  const cn = sn / hotel.p.length;
  const roofY = gMax + 11.2;
  return {
    name: '舍恩贝格霍夫酒店',
    nameEn: 'Landhotel Schönberghof',
    at: [cx, cn, roofY + 12],
    targetY: roofY - 1.5,
    view: [46, 32, 92],
  };
}

export default {
  id: 'at',
  STANDS,
  TURNS,
  TRUE_NORTH,
  projection,
  venue,
  currency: '€',
  passDays: 3,
  seatKit: { seatColor, seatMatrix, seatWorld, seatFacing, SELECTED_COLOR },
  osmData: { OSM_BUILDINGS: map.buildings },
  center: [0, 30],
  defaultNight: false,
  home: {
    span: [1180, 920],
    ref: 2450,
    offsets: (portrait) => ({
      target: [0, 22, 0],
      pos: portrait ? [0, 2100, 480] : [110, 1550, 1120],
    }),
  },
  minimap: { orient: 'north-up', turnOffset: 38, coneScale: 0.82, startLine: '' },
  landmarks: [],

  async build(scene, { renderer, step, tr }) {
    await step(0.18, tr('塑造施蒂利亚山谷地形', 'Shaping Styrian valley terrain'));
    const terrain = buildTerrain(scene);
    buildFarTerrain(scene);

    await step(0.32, tr('铺设红牛环赛道', 'Laying Red Bull Ring circuit'));
    const path = pitPath(map, groundAt);
    const pitAt = indexPath(path.pts, false, 20);
    const plans = standPlans();
    const track = buildTrack(scene, {
      points: map.track,
      pit: map.pit,
      hw: 6.5,
      pitSide: 'right',
      wallGap: WALL_GAP,
      runoff: true,
      runoffScale: 0.62,
      wallColor: '#aeb4b8',
      groundHeight: groundAt,
      prepareGround: (layout) => fitStandRunoffs(layout, plans),
      skipEdgeLine(i, side, layout) {
        if (side !== -1) return false;
        const p = layout.pts[i].clone().addScaledVector(layout.nor[i], -layout.widthAt(i) + 0.4);
        return (pitAt(p.x, p.z)?.d ?? Infinity) < 3.4;
      },
      finishAsphalt(material) {
        material.map.dispose();
        material.map = null;
        material.color.set('#383c3d');
      },
    });

    const [sx, sn] = map.landmarks?.start ?? [203.76, -276.34];
    const [fx, fn] = map.landmarks?.finish ?? [319.38, -245.03];
    const start = track.nearest(sx, -sn);
    const finish = track.nearest(fx, -fn);
    buildStartGrid(scene, track, TURNS, 0, { startTurn: 10, startIndex: start, slots: 22 });
    controlLine(scene, track, finish);
    const sp = track.pts[start], snor = track.nor[start], sw = track.widthAt(start) + 1;
    this.minimap.startLine = `<line class="mm-start" x1="${sp.x - snor.x * sw}" y1="${sp.z - snor.z * sw}" x2="${sp.x + snor.x * sw}" y2="${sp.z + snor.z * sw}"/>`;

    await step(0.48, tr('搭建维修区与核心地标', 'Building pit lane & landmarks'));
    const pit = buildPit(scene, track, map, path, groundAt, { startIndex: start });
    const land = buildSpielbergLandmarks(scene, groundAt, map);
    const hotelLm = hotelLandmark(map.hotel);
    this.landmarks = hotelLm ? [...land.landmarks, hotelLm] : [...land.landmarks];

    await step(0.65, tr('构建隧道、缓冲区与山地林景', 'Building tunnels, runoffs & valley woodland'));
    const scenery = buildScenery(scene, track, map);

    await step(0.80, tr('布置看台与山坡座席', 'Placing grandstands & hillside seating'));
    const { stands, hitboxes } = buildSpielbergStands(scene, track, map);
    STANDS.splice(0, STANDS.length, ...stands.map((stand) => stand.spec));

    // 2026-06-28 15:00 CEST (13:00 UTC) at 47.2225, 14.7625: NOAA azimuth 234.08° CW from true north, elevation 56.71°.
    const env = buildEnvironment(scene, track, stands, renderer, {
      center: this.center,
      trueNorth: TRUE_NORTH,
      sun: { az: 234.08, el: 56.71 },
      poles: false,
    });
    env.ground.visible = false;
    scene.fog = new THREE.Fog('#cfe4f5', 2200, 5600);
    env.sun.shadow.normalBias = 0.26;
    const cars = buildCars(scene, track);

    return {
      terrain,
      track,
      stands,
      hitboxes,
      env,
      cars,
      groundAt,
      camVenue: [-980, -680, 980, -680, 980, 860, -980, 860],
      camBuildings: [...scenery.camBuildings, ...pit.camBuildings, ...land.camBuildings],
      update(dt, camera) {
        pit.update(camera);
      },
    };
  },

  info: {
    facts: () => [
      [t('赛道长度', 'Track length'), '4.326 km'],
      [t('弯道', 'Corners'), t('10 个', '10')],
      [t('正赛圈数', 'Race laps'), '71'],
      [t('赛道方向', 'Direction'), t('顺时针', 'Clockwise')],
      [t('2026 年正赛', '2026 race'), t('6 月 28 日 · 当地 15:00 发车', 'Jun 28 · 15:00 CEST')],
      [t('正赛圈速纪录', 'Race lap record'), '1:07.924 (Piastri, 2025)'],
      [t('经典弯角', 'Signature corners'), t('T1 Niki Lauda · T3 Remus · T9 Rindt', 'T1 Niki Lauda · T3 Remus · T9 Rindt')],
    ],
    notes: () => [
      t('采用红牛环 10 弯顺时针现役布局（4.326 km），结合 Copernicus EU-DEM v1.1（25 m）与 OpenStreetMap 还原从发车直道经 T1→T3 约 65 米的山地爬坡高差，以及 T1/T9/T10 红白奥地利国旗缓冲区与 4 条下穿隧道。局部路肩、护墙与砂石区边界为示意。',
        'Uses the 10-corner clockwise Red Bull Ring layout (4.326 km), combining Copernicus EU-DEM v1.1 (25 m) and OpenStreetMap to model the ~65 m climb from the main straight through Turns 1–3, Austrian-flag runoffs at T1/T9/T10, and four underpass tunnels. Kerbs, barriers and trap edges are illustrative.'),
      t('按 FIA 2026 维修道图布置 11 支车队车房、Paddock Club 露台、Voestalpine Wing 迎宾翼楼、内场巨型红牛雕像（Der Bulle vom Spielberg）及 Landhotel Schönberghof。车房陈设与建筑立面为示意。',
        'Arranges all 11 2026 teams along the FIA pit lane, with the Paddock Club deck, Voestalpine Wing & Welcome Center, Der Bulle vom Spielberg sculpture and Landhotel Schönberghof. Interiors and facades are illustrative.'),
      t('收录 2026 奥地利大奖赛 12 处官方观赛区（Start-Ziel、Steiermark、Red Bull A–N、T3、Schönberg、Green Zone GA、Nord、Mitte、T8、T9、T10 与 Paddock Club）及三日周末 EUR 参考价，配套 Gates A–F 观众入口。模型排座为示意。',
        'Includes all 12 official 2026 viewing areas (Start-Ziel, Steiermark, Red Bull A–N, T3, Schönberg, Green Zone GA, Nord, Mitte, T8, T9, T10 and Paddock Club) with 3-day EUR reference prices and Gates A–F. Seats are schematic.'),
    ],
    trademarkNote: () => t(
      '场景中出现的 Red Bull Ring、Formula 1 Lenovo Austrian Grand Prix、Voestalpine Wing 与 Landhotel Schönberghof 等名称归各自权利人所有，仅作场馆与地标识别。',
      'Red Bull Ring, Formula 1 Lenovo Austrian Grand Prix, Voestalpine Wing and Landhotel Schönberghof belong to their respective owners and appear strictly for venue identification.',
    ),
    sources: () => `${t('赛事、票务与高程参考：', 'Event, ticketing & elevation references: ')}<a href="${fiaSource}" target="_blank" rel="noopener">Formula 1 2026</a>${t('、', ', ')}<a href="${gpTickets}" target="_blank" rel="noopener">${t('红牛环官方票务', 'Red Bull Ring tickets')}</a>${t('、', ', ')}<a href="${rbrSite}" target="_blank" rel="noopener">Red Bull Ring</a>${t('、Copernicus EU-DEM v1.1 (25m)', ', Copernicus EU-DEM v1.1 (25m)')}`,
    guide: {
      night: () => t('默认正赛发车日光（15:00 CEST），切夜赛可赏 Wing 幕墙与红牛雕像泛光。',
        'Opens in race-start daylight (15:00 CEST); switch to night for illuminated Wing facades and the Bull.'),
    },
  },
};
