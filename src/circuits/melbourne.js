// 墨尔本阿尔伯特公园赛道（2026 澳大利亚大奖赛）档案。
// 资料与精度说明见 tools/melbourne-sources.md。
import * as THREE from 'three';
import { t } from '../i18n.js';
import { buildCars } from '../cars.js';
import { buildEnvironment } from '../environment.js';
import { seatColor, seatMatrix, seatWorld, seatFacing, SELECTED_COLOR } from '../seatkit.js';
import { buildTrack } from '../track.js';
import { canvasTex, std } from '../util.js';
import { buildStartGrid } from './sg/landmarks.js';
import { indexPath } from './suzuka/terrain.js';
import { buildPit, pitPath } from './melbourne/pit.js';
import { buildScenery } from './melbourne/scenery.js';
import { buildMelbourneStands } from './melbourne/stands.js';
import map from './melbourne/map-data.json';
import projection from './melbourne/projection.json';

const STANDS = [];
const TRUE_NORTH = [0, 1];
const venue = [-820, -880, 1180, -880, 1180, 1585, -820, 1585];
const TURNS = [
  [1, -176, 235],
  [2, -157, 285],
  [3, -509, 842],
  [4, -383, 874],
  [5, -379, 1092],
  [6, -3, 1300],
  [7, 52, 1255],
  [8, 257, 1181],
  [9, 488, 179],
  [10, 600, 175],
  [11, 930, -383],
  [12, 689, -469],
  [13, 532, -263],
  [14, 419, -354],
];
const groundAt = () => 0;

const fiaSource = 'https://www.fia.com/system/files/decision-document/2026_australian_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_and_quarantine_zone.pdf';
const gpTickets = 'https://www.grandprix.com.au/en/tickets';
const gpMap = 'https://www.grandprix.com.au/en/event/map';

function controlLine(scene, track, index) {
  const texture = canvasTex(128, 16, (g, w, h) => {
    for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? '#e9e7dd' : '#252726';
      g.fillRect((x * w) / 16, (y * h) / 2, w / 16, h / 2);
    }
  });
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(track.widthAt(index) * 2 - 0.86, 0.76).rotateX(-Math.PI / 2),
    std('#ffffff', { map: texture, depthWrite: false }, 0.8),
  );
  line.name = 'melbourne-control-line';
  line.position.copy(track.pts[index]).setY(0.208);
  line.rotation.y = Math.atan2(track.tan[index].x, track.tan[index].z);
  line.renderOrder = -0.95;
  scene.add(line);
}

export default {
  id: 'au',
  STANDS,
  TURNS,
  TRUE_NORTH,
  projection,
  venue,
  currency: 'A$',
  passDays: 4,
  seatKit: { seatColor, seatMatrix, seatWorld, seatFacing, SELECTED_COLOR },
  osmData: { OSM_BUILDINGS: map.buildings },
  center: [200, 400],
  defaultNight: false,
  home: {
    span: [1100, 960],
    ref: 2450,
    offsets: (portrait) => ({
      target: [0, 0, 0],
      pos: portrait ? [0, 3200, 260] : [140, 2900, 560],
    }),
  },
  minimap: { orient: 'north-up', turnOffset: 40, coneScale: 0.85, startLine: '' },
  landmarks: [],

  async build(scene, { renderer, step, tr }) {
    await step(0.24, tr('铺设阿尔伯特公园赛道', 'Laying Albert Park circuit'));
    const path = pitPath(map);
    const pitAt = indexPath(path.pts, false, 20);
    const track = buildTrack(scene, {
      points: map.track,
      pit: map.pit,
      hw: 6.5,
      pitSide: 'right',
      wallGap: 3.2,
      runoff: true,
      runoffScale: 0.48,
      vergeColor: '#8ba36e',
      wallColor: '#aeb4b8',
      groundHeight: groundAt,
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

    const start = track.nearest(44, -6);
    buildStartGrid(scene, track, TURNS, 0, { startTurn: 14, startIndex: start, slots: 22 });
    controlLine(scene, track, start);
    const p = track.pts[start], normal = track.nor[start], w = track.widthAt(start) + 1;
    this.minimap.startLine = `<line class="mm-start" x1="${p.x - normal.x * w}" y1="${p.z - normal.z * w}" x2="${p.x + normal.x * w}" y2="${p.z + normal.z * w}"/>`;

    await step(0.42, tr('搭建维修区与车房', 'Building pit lane & garages'));
    const pit = buildPit(scene, track, map, path);

    await step(0.60, tr('构建湖泊与场馆', 'Building lake & venue'));
    const scenery = buildScenery(scene, track, map);
    this.landmarks = scenery.landmarks;

    await step(0.76, tr('布置看台与座席', 'Placing grandstands & seats'));
    const { stands, hitboxes } = buildMelbourneStands(scene, track, map);
    STANDS.splice(0, STANDS.length, ...stands.map((stand) => stand.spec));

    // 2026-03-08 15:00 AEDT (04:00 UTC) at -37.8497, 144.968: azimuth 322.86° CW from true north, elevation 51.31°.
    const env = buildEnvironment(scene, track, stands, renderer, {
      center: this.center,
      trueNorth: TRUE_NORTH,
      sun: { az: 322.86, el: 51.31 },
      poles: false,
    });
    env.ground.material.dispose();
    env.ground.material = std('#d4dbd0', { depthWrite: false }, 0.08);
    env.sun.shadow.normalBias = 0.25;
    const cars = buildCars(scene, track);

    return {
      track,
      stands,
      hitboxes,
      env,
      cars,
      groundAt,
      camBuildings: [...scenery.camBuildings, ...pit.camBuildings],
      update(dt, camera) {
        pit.update(camera);
      },
    };
  },

  info: {
    facts: () => [
      [t('赛道长度', 'Track length'), '5.278 km'],
      [t('弯道', 'Corners'), t('14 个', '14')],
      [t('正赛圈数', 'Race laps'), '58'],
      [t('赛道方向', 'Direction'), t('顺时针', 'Clockwise')],
      [t('2026 年正赛', '2026 race'), t('3 月 8 日 · 当地 15:00 发车', 'Mar 8 · 15:00 AEDT')],
      [t('正赛圈速纪录', 'Race lap record'), '1:19.813 (Leclerc, 2024)'],
      [t('经典弯角', 'Signature corners'), t('T1 Jones · T6 In Her Corner · T14 Prost', 'T1 Jones · T6 In Her Corner · T14 Prost')],
    ],
    notes: () => [
      t('现役赛道采用 2022 年改建后的 14 弯顺时针布局（5.278 km），取消原 9–10 号慢弯并改建为湖畔高速直道。场地为平面基准，局部路宽、路肩、护墙与缓冲区为示意。',
        'Uses the 2022+ 14-corner clockwise layout (5.278 km) featuring the fast lakeside straight to Turns 9–10. The site uses a flat datum; widths, kerbs, barriers and runoffs are illustrative.'),
      t('包含 2026 年 17 座现役对号看台（含新设 Piastri 看台，已剔除 2026 停用的 Moss 看台）、Paddock Club 上层平台与 Park Pass 自由观赛区。看台台体、顶棚边界、出入口和模型排座均为示意。',
        'Includes all 17 active 2026 reserved grandstands (including the new Piastri stand, excluding Moss removed for 2026), Paddock Club and Park Pass GA. Stand geometry, canopies, gates and seat counts are illustrative.'),
      t('维修区沿用 FIA 2026 澳大利亚大奖赛维修道图排列 11 支车队车房（北端 Pit Exit → 南端 Pit Entry：McLaren 至 Cadillac）。园区开放 Gate 1、2、3、5、8、9、10 七处观众入口及跨赛道人行桥。',
        'The pit building arranges all 11 2026 teams per the FIA diagram (Pit Exit to Pit Entry: McLaren through Cadillac). Seven active spectator gates (1, 2, 3, 5, 8, 9, 10) and track footbridges are modeled.'),
    ],
    disclaimer: () => t('本网站为独立爱好者作品，与 Formula 1、FIA、Australian Grand Prix Corporation 及各车队均无关联。票价为 2026 年公开资料整理，购票与现场入场请以官方发布为准。',
      'This is an independent fan project unaffiliated with Formula 1, the FIA, the Australian Grand Prix Corporation or any team. Prices reflect published 2026 figures; consult official channels for tickets and access.'),
    trademarks: () => t('场馆、赛事及车队名称归各自权利人所有。', 'Venue, event and team names belong to their respective owners.'),
    sources: () => `${t('地图数据', 'Map data')} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (ODbL) · <a href="https://github.com/bacinger/f1-circuits" target="_blank" rel="noopener">bacinger/f1-circuits</a> (MIT) · <a href="${fiaSource}" target="_blank" rel="noopener">FIA 2026</a> · <a href="${gpTickets}" target="_blank" rel="noopener">${t('官方票务', 'Official tickets')}</a> · <a href="${gpMap}" target="_blank" rel="noopener">${t('官方园区图', 'Official event map')}</a>`,
    guide: {
      night: () => t('默认正赛发车日光（15:00 AEDT），可切夜赛示意。',
        'Opens in race-start daylight (15:00 AEDT); night mode is illustrative.'),
    },
  },
};
