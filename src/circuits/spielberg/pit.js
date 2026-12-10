// Red Bull Ring 维修区（格局参考 2026 奥地利大奖赛 FIA 官方维修区 V1，车队顺序按 2026 年终积分榜更新为 2027 赛季顺序）：
//   - 维修道 Boxenstraße (way 289111668) 位于主直道北侧内场，东端 Pit Entry (T9–T10 之间) → 西端 Pit Exit (T1 出口内侧)。
//   - 维修楼 Box (way 118364939) 长约 305 m，共 40 开间，由东(Pit Entry)向西(Pit Exit)排列：
//       FIA×3 + FOM + MARSHALS + WALKWAY → Mercedes(1-3) → Ferrari(4-6) → Red Bull(7-9) →
//       McLaren(10-12) → [Control Line] → Racing Bulls(12A/14/15) → Alpine(16-18) →
//       WALKWAY → Haas(19-21) → Audi(22-24) → Williams(25-27) → Aston Martin(28-30) → Cadillac(30-32)。
//   - 复用 buildPitConsoles（src/circuits/pit-consoles.js）与 garageInterior（src/garage-interior.js）。
//   - 含二层 Paddock Club 玻璃立面与露台、东侧赛会控制塔与领奖台、屋顶媒体区、起点发车灯架与 Paddock 内场服务铺面。
import * as THREE from 'three';
import { asGround } from '../../engine/osm.js';
import { groundDetail } from '../../engine/textures.js';
import { TEAMS } from '../../engine/teams.js';
import { lampMat, std, V } from '../../engine/util.js';
import { garageInterior } from '../../kits/garage-interior.js';
import { meshBatch, sign } from '../../kits/mesh-kit.js';
import {
  buildPitBays,
  buildPitSpeedSigns,
  buildStartGantry as buildPitStartGantry,
  buildTeamStopsAndConsoles,
  computePitApron,
  createPitLaneContext,
  drapeGroupY,
  emitLongBox,
  emitPitBayGrid,
  emitPitWallBeams,
  pitPathWithGround,
} from '../../kits/pit-kit.js';
import { groundAt as terrainGroundAt } from './terrain.js';

const SURFACE_OFF = 0.163;
const FAST_LEFT = 3.20;
const FAST_RIGHT = -0.55;
const ENTRY_RIGHT = 2.75;
const WALL_OFF = 5.55;
const BOOTH_OFF = 4.25;

// 奥地利大奖赛 FIA 维修区 40 开间格局，车队按 2026 年终积分榜（2027 赛季顺序）由 Pit Entry 东端 x=0 → Pit Exit 西端 x=length 排列
const BAYS = buildPitBays({
  mode: 'sections',
  sections: [
    'FIA', 'FIA', 'FIA', 'FOM', 'MARSHALS', 'WALKWAY',
    { baysPerTeam: 3, from: 0, to: 6 },
    'WALKWAY',
    { baysPerTeam: 3, from: 6 },
  ],
});
const CONTROL_AFTER_BAY = 17; // 实体 Control Line 位于 Bay 12 (idx 17，2027 赛季 McLaren) 与 Bay 12A (idx 18，2027 赛季 Racing Bulls) 之间

/** 沿 map.pit 按 ~1.7 m 加密采样并附带地形高度 */
export function pitPath(map, getGround = terrainGroundAt) {
  return pitPathWithGround(map, getGround, 1.7);
}

/** 细分二维形状网格并贴合地形高度（避免大跨度内场多边形穿模/悬空） */
function drapedPolygonGeometry(polygon, getGround, yOffset = 0.04, maxEdge = 11) {
  const shape = new THREE.Shape(polygon.map(([x, n]) => new THREE.Vector2(x, n)));
  let geo = new THREE.ShapeGeometry(shape, 1).rotateX(-Math.PI / 2);
  geo = geo.index ? geo.toNonIndexed() : geo;
  let pos = Array.from(geo.attributes.position.array);

  for (let pass = 0; pass < 4; pass++) {
    const next = [];
    let splitAny = false;
    for (let i = 0; i < pos.length; i += 9) {
      const ax = pos[i], az = pos[i + 2];
      const bx = pos[i + 3], bz = pos[i + 5];
      const cx = pos[i + 6], cz = pos[i + 8];
      const ab = Math.hypot(bx - ax, bz - az);
      const bc = Math.hypot(cx - bx, cz - bz);
      const ca = Math.hypot(ax - cx, az - cz);
      const mx = Math.max(ab, bc, ca);
      if (mx <= maxEdge) {
        next.push(ax, 0, az, bx, 0, bz, cx, 0, cz);
        continue;
      }
      splitAny = true;
      if (ab >= bc && ab >= ca) {
        const dx = (ax + bx) * 0.5, dz = (az + bz) * 0.5;
        next.push(ax, 0, az, dx, 0, dz, cx, 0, cz, dx, 0, dz, bx, 0, bz, cx, 0, cz);
      } else if (bc >= ab && bc >= ca) {
        const dx = (bx + cx) * 0.5, dz = (bz + cz) * 0.5;
        next.push(ax, 0, az, bx, 0, bz, dx, 0, dz, ax, 0, az, dx, 0, dz, cx, 0, cz);
      } else {
        const dx = (cx + ax) * 0.5, dz = (cz + az) * 0.5;
        next.push(ax, 0, az, bx, 0, bz, dx, 0, dz, dx, 0, dz, bx, 0, bz, cx, 0, cz);
      }
    }
    pos = next;
    if (!splitAny) break;
  }

  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], z = pos[i + 2];
    pos[i + 1] = getGround(x, z) + yOffset;
    const vi = i / 3;
    uv[vi * 2] = x / 16;
    uv[vi * 2 + 1] = z / 16;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.computeVertexNormals();
  return out;
}

/** 跨起终点直道发车信号门架（含 5×2 FIA 发车红灯组与赛会横幅） */
export function buildStartGantry(scene, track, index, getGround = terrainGroundAt) {
  return buildPitStartGantry(scene, track, index, getGround, {
    name: 'spielberg-start-gantry',
    sidePad: [2.8, 2.2],
    beamY: 6.95,
    colSize: [0.56, 0.72],
    plinthSize: [0.92, 1.30, 1.04],
    endCaps: [0.68, 1.15, 0.84],
    beamSize: [1.1, 1.12, 0.92],
    capW: 1.2,
    topCap: [0.16, 1.02],
    botCap: [0.14, 1.02],
    stripSize: [1.2, 0.05, 0.22, 0.69],
    lightStep: 1.32,
    boxSize: [0.92, 0.68, 0.62],
    facePlate: [0.84, 0.60, 0.32],
    ledRadius: 0.105,
    ledOffX: 0.18,
    ledOffY: 0.14,
    ledZ: -0.34,
    lightDropY: 1.05,
    steelHex: '#cfd5db',
    darkHex: '#1e2329',
    redHousingHex: '#b51a24',
    bannerTitle: 'FORMULA 1 · RED BULL RING · AUSTRIA',
    bannerBottomColor: '#e10600',
    bannerFont: '800 54px "Helvetica Neue", Arial, sans-serif',
    bannerTextYOffset: 2,
    bannerFlood: 0.75,
    bannerSize: [0.8, 0.96, 0.475],
  });
}

/** 从 OSM Box (118364939) 解析维修楼基准框架（x=0 东端 Pit Entry → x=length 西端 Pit Exit） */
function resolvePitBuildingFrame(pitBuilding) {
  const pts = pitBuilding.p;
  // p[0] = NE (东端围场角), p[13] = NW (西端围场角), p[7]..p[8] 为南侧主立面 (depth = 23.62 m)
  const pNE = V(...pts[0]);
  const pNW = V(...pts[13]);
  const length = pNE.distanceTo(pNW);
  const along = pNW.clone().sub(pNE).setY(0).normalize(); // 东 -> 西
  const inward = new THREE.Vector3(-along.z, 0, along.x); // 指向北侧围场（+Z）
  const depth = 23.6;
  const a = pNE.clone().addScaledVector(inward, -depth); // 东端维修区侧前沿 (x=0)
  const d = pNW.clone().addScaledVector(inward, -depth); // 西端维修区侧前沿 (x=length)
  return { a, d, along, inward, length, depth };
}

/**
 * 构建 Red Bull Ring 维修区（维修道、维修楼 Box、Paddock Club、车房内景、指挥台、起点门架、围场服务铺面）。
 */
export function buildPit(scene, track, map, pathArg, groundArg, opts = {}) {
  const getGround = typeof groundArg === 'function' ? groundArg : (opts.groundAt ?? terrainGroundAt);
  const path = pathArg ?? pitPath(map, getGround);

  const root = new THREE.Group();
  root.name = 'spielberg-pit';

  const { a, d, along, inward, length, depth } = resolvePitBuildingFrame(map.pitBuilding);
  const garages = new THREE.Group();
  garages.name = 'spielberg-pit-garages';
  garages.position.copy(a).setY(0);
  garages.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), inward));
  root.add(garages);
  root.updateMatrixWorld(true);

  const concrete = std('#c8c4bb', {}, 0.38);
  const line = std('#f3f1e8', {}, 0.66);
  const glass = lampMat('#4b7384', '#ffe1af', 1.15, { roughness: 0.22, metalness: 0.38 });
  const dark = std('#262c32', {}, 0.28);
  const fascia = std('#dcddd6', {}, 0.32);
  const rails = std('#859398', { metalness: 0.36 }, 0.28);
  const maroon = std('#88323f', {}, 0.44);
  const redAccent = std('#c81428', {}, 0.52);

  const surfaceAt = (x, z) => getGround(x, z) + SURFACE_OFF;
  const position = (i, off, relY = 0) => {
    const p = path.pts[i].clone().addScaledVector(path.nor[i], off);
    return p.setY(getGround(p.x, p.z) + relY);
  };
  const { laneAt, joins, addPavement, paint } = createPitLaneContext(scene, root, track, path, { position });

  // ── 1. 维修道沥青、工作区扩展带、标线与红白防滑带 ──
  const apron = computePitApron(path, a, along, inward, length, { minWidth: ENTRY_RIGHT, pad: 0.14, dirSign: -1 });
  addPavement('spielberg-pit-pavement', {
    offA: FAST_LEFT,
    offB: i => -apron[i],
    heightAt: (x, z) => surfaceAt(x, z),
    uv: 16,
  });

  // 快车道外缘（赛道侧）白线：进出并线处为虚线
  paint(
    FAST_LEFT - 0.22,
    FAST_LEFT - 0.06,
    line,
    i => joins(i, 0, -0.8) || (joins(i, FAST_LEFT) && path.dist[i] % 9 > 5),
    { heightAt: surfaceAt },
  );
  // 入口/出口单车道内缘线
  paint(-ENTRY_RIGHT + 0.06, -ENTRY_RIGHT + 0.22, line, i => joins(i, -ENTRY_RIGHT) || apron[i] > 3.15, { heightAt: surfaceAt });
  // 维修楼前快车道与工作道分隔线
  paint(FAST_RIGHT - 0.16, FAST_RIGHT, line, i => joins(i, FAST_RIGHT) || apron[i] < 3.55, { heightAt: surfaceAt });
  // 车库门口红棕色工作坪防滑带
  paint(-5.15, -3.55, maroon, i => apron[i] < 5.15, { heightAt: surfaceAt });

  // ── 2. 维修墙、防护网、限速标牌与出口绿灯 ──
  const batch = meshBatch(root);
  const { wallStart, wallEnd } = emitPitWallBeams(batch, concrete, rails, path, position, {
    wallOff: WALL_OFF,
    wallRelY: SURFACE_OFF + 0.45,
    railRelY: SURFACE_OFF + 1.41,
    postBotRelY: SURFACE_OFF + 0.85,
    postTopRelY: SURFACE_OFF + 1.47,
    skip: i => joins(i, WALL_OFF, 0.40),
  });

  // Pit Entry 80 km/h 限速线 + 标牌；Pit Exit 绿灯信号柱 + 解除限速线
  buildPitSpeedSigns(root, batch, path, position, {
    entryIdx: Math.max(wallStart + 6, Math.round(path.N * 0.22)),
    exitIdx: Math.min(wallEnd - 6, Math.round(path.N * 0.78)),
    wallOff: WALL_OFF,
    surfaceOff: SURFACE_OFF,
    lineMat: line,
    railsMat: rails,
    darkMat: dark,
  });

  // ── 3. 维修楼 Box（底层车房 + 二层 Paddock Club + 东端赛会塔与领奖台 + 屋顶媒体区）──
  const body = meshBatch(garages);
  const interiorDepth = Math.min(depth - 0.4, 16.4);
  const bayWidth = length / BAYS.length;

  // 分段生成纵向构件，使基座、楼板、幕墙与屋面平滑贴合发车直道纵向起伏而不悬空/凸穿车房地面
  const longBox = (mat, xCenter, y, z, spanX, h, d, maxSeg = bayWidth) => emitLongBox(body, mat, xCenter, y, z, spanX, h, d, maxSeg);

  // 底层基座裙边顶面低于车房地面 (0.012 m) 3.7 cm，深入地面 -2.3 m
  longBox(concrete, length / 2, -1.175, depth / 2, length + 0.1, 2.30, depth + 0.1);
  // 底层后墙 & 车库背墙 & 两端山墙
  longBox(fascia, length / 2, 2.35, depth - 0.22, length, 4.70, 0.45);
  longBox(dark, length / 2, 2.35, (interiorDepth + depth) / 2, length - 0.4, 4.58, depth - interiorDepth - 0.55);
  longBox(glass, length / 2, 2.45, depth + 0.02, length - 1.2, 2.95, 0.14);
  for (const xEnd of [0, length]) body.box(fascia, xEnd, 2.33, depth / 2, 0.42, 4.66, depth);

  // 二层 Paddock Club 悬挑露台与通透双面玻璃幕墙
  longBox(concrete, length / 2, 4.85, depth / 2, length + 0.60, 0.52, depth + 4.40);
  longBox(dark, length / 2, 7.52, depth / 2, length - 0.40, 4.86, depth - 0.80);
  longBox(glass, length / 2, 7.65, 0.05, length - 0.50, 3.65, 0.35);
  longBox(glass, length / 2, 7.65, depth - 0.05, length - 0.50, 3.65, 0.35);
  for (const zBal of [-2.10, depth + 2.10]) {
    longBox(rails, length / 2, 6.18, zBal, length + 0.36, 0.11, 0.14);
    longBox(glass, length / 2, 5.64, zBal, length + 0.36, 0.98, 0.09);
  }

  // 屋顶遮阳挑檐、屋顶媒体区与玻璃栏板
  longBox(fascia, length / 2, 10.18, depth / 2, length + 1.50, 0.44, depth + 4.60);
  longBox(redAccent, length / 2, 10.22, -2.28, length + 1.50, 0.18, 0.08);
  longBox(redAccent, length / 2, 10.22, depth + 2.28, length + 1.50, 0.18, 0.08);
  for (const zPar of [-2.16, depth + 2.16]) {
    longBox(rails, length / 2, 11.24, zPar, length + 1.20, 0.10, 0.12);
    longBox(glass, length / 2, 10.80, zPar, length + 1.20, 0.82, 0.08);
  }
  // 屋顶媒体区与空调/转播设备集群
  longBox(dark, length * 0.46, 11.75, depth * 0.52, 72, 2.75, 11.5);
  longBox(glass, length * 0.46, 11.82, depth * 0.52 - 5.78, 66, 1.95, 0.18);
  longBox(fascia, length * 0.46, 13.24, depth * 0.52, 75, 0.28, 12.6);
  for (let i = 0; i < 16; i++) {
    const mx = 14 + i * 17.5;
    if (Math.abs(mx - length * 0.46) < 38) continue;
    body.box(rails, mx, 10.95, depth * 0.50 + (i % 2 ? 3.2 : -2.6), 3.4, 1.15, 2.2);
  }

  // 东侧赛会控制塔与领奖台（呼应 OSM way 118364939 东侧凸起轮廓 x=26..72 m）
  const rcX = 42.0;
  longBox(dark, rcX, 12.15, depth * 0.44, 34.0, 3.60, 14.0);
  longBox(glass, rcX, 12.30, depth * 0.44 - 7.02, 31.0, 2.45, 0.22);
  longBox(fascia, rcX, 14.10, depth * 0.44, 36.0, 0.34, 15.6);
  longBox(redAccent, rcX, 14.12, depth * 0.44 - 7.82, 36.0, 0.16, 0.10);
  // 领奖台悬挑阳台（面朝发车直道）
  longBox(fascia, 36.0, 5.25, -3.15, 16.5, 0.40, 4.4);
  longBox(redAccent, 36.0, 6.75, -1.10, 16.0, 2.4, 0.24);
  for (const [px, ph] of [[36.0, 0.95], [33.5, 0.65], [38.5, 0.45]]) {
    body.box(fascia, px, 5.45 + ph / 2, -3.45, 2.1, ph, 1.5);
  }

  for (const [zSide, yaw] of [[-2.33, Math.PI], [depth + 2.33, 0]]) {
    const clubSign = sign('FORMULA 1 PADDOCK CLUB · RED BULL RING', 24, 0.68, '#171c22');
    clubSign.position.set(length * 0.56, 10.18, zSide);
    clubSign.rotation.y = yaw;
    garages.add(clubSign);
  }
  const rcSign = sign('RED BULL RING · RACE CONTROL', 15, 0.72, '#171c22');
  rcSign.position.set(rcX, 14.12, depth * 0.44 - 7.88);
  rcSign.rotation.y = Math.PI;
  garages.add(rcSign);

  // ── 4. 40 个开间分隔柱、非车队卷帘门/通道、车队队色门楣与车牌 ──
  const teamColors = new Map(TEAMS.map(team => [team, std(team.color, {}, 0.58)]));
  emitPitBayGrid(body, garages, {
    bays: BAYS,
    length,
    bayWidth,
    depth,
    dark,
    rails,
    concrete,
    teamColors,
    nonTeamSign: { pad: 0.65, h: 0.46, bg: '#232830', y: 4.24, z: -0.245 },
  });

  // Control Line（位于 Bay 12 / McLaren 与 Bay 12A / Racing Bulls 之间）
  {
    const xCtrl = (CONTROL_AFTER_BAY + 1) * bayWidth;
    const ctrlFront = garages.localToWorld(new THREE.Vector3(xCtrl, 0, 0));
    const lane = laneAt(ctrlFront.x, ctrlFront.z);
    if (lane) {
      const k = lane.i;
      const aCtrl = position(k, -8.5, SURFACE_OFF + 0.045);
      const bCtrl = position(k, FAST_LEFT - 0.15, SURFACE_OFF + 0.045);
      batch.beam(line, aCtrl, bCtrl, 0.26);
      const post = position(k, WALL_OFF - 0.15, SURFACE_OFF);
      batch.box(dark, post.x, post.y + 1.5, post.z, 0.14, 3.0, 0.14);
      const clSign = sign('CONTROL LINE', 2.2, 0.46, '#1a2026');
      clSign.position.set(post.x, post.y + 3.1, post.z);
      clSign.rotation.y = Math.atan2(path.tan[k].x, path.tan[k].z) + Math.PI;
      root.add(clSign);
    }
  }

  for (const [labelText, baysSpan] of [['FIA', [0, 2]], ['FOM', [3, 3]], ['MARSHALS', [4, 4]]]) {
    const cx = ((baysSpan[0] + baysSpan[1] + 1) * 0.5) * bayWidth;
    const bw = (baysSpan[1] - baysSpan[0] + 1) * bayWidth - 0.6;
    const opSign = sign(labelText, Math.min(bw, 8.5), 0.48, '#1a2026');
    opSign.position.set(cx, 4.91, -2.25);
    opSign.rotation.y = Math.PI;
    garages.add(opSign);
  }

  buildTeamStopsAndConsoles({
    root,
    garages,
    bays: BAYS,
    bayWidth,
    laneAt,
    joins,
    path,
    position,
    trackPoints: map.track,
    dark,
    rails,
    offset: BOOTH_OFF,
    surfaceY: SURFACE_OFF,
    prefix: 'spielberg-pit-consoles',
    trackLabel: { name: 'RED BULL RING', km: '4.326 km' },
    seed: 2026,
    beforeConsoles: () => body.flush(),
    onTeam: ({ team, x, spanCx, spanW, labelText }) => {
      // 二层挑檐前端队色标识条 + 宽幅车队门牌（主直道、看台与俯瞰清晰可见，不被露台挑檐遮挡）
      body.box(teamColors.get(team), spanCx, 4.63, -2.22, spanW - 0.28, 0.11, 0.08);
      const fasciaLogo = sign(labelText, Math.min(spanW - 1.1, 13.5), 0.48, '#1a2026');
      fasciaLogo.position.set(spanCx, 4.90, -2.25);
      fasciaLogo.rotation.y = Math.PI;
      garages.add(fasciaLogo);
      return {
        onLane: (lane) => {
          // 工作道换胎停靠框线
          const stopZ = -Math.min(2.75, lane.d - 1.5);
          body.box(line, x, 0.045, stopZ - 0.85, 4.4, 0.016, 0.12);
          for (const side of [-1, 1]) body.box(line, x + side * 2.18, 0.045, stopZ, 0.12, 0.016, 1.8);
        },
      };
    },
  });

  const teamBays = BAYS.map(slot => (typeof slot === 'object' && slot !== null ? slot : undefined));
  const { room } = garageInterior(
    garages,
    teamBays,
    bayWidth,
    interiorDepth,
    map.track,
    { name: 'RED BULL RING', km: '4.326 km' },
  );

  // 将维修楼与车房内景沿地形纵向高程曲线逐顶点贴合，消除悬空或埋地
  const frontYAtLocalX = (lx) => {
    const wx = a.x + along.x * THREE.MathUtils.clamp(lx, -2, length + 2);
    const wz = a.z + along.z * THREE.MathUtils.clamp(lx, -2, length + 2);
    return surfaceAt(wx, wz);
  };
  drapeGroupY(garages, frontYAtLocalX);
  drapeGroupY(room, frontYAtLocalX);

  // ── 5. Paddock 内场服务铺面（OSM 118364941）──
  const paddockArea = map.roads?.find(r => r.id === 118364941)
    ?? map.areas?.find(r => r.id === 118364941);
  if (paddockArea?.p?.length >= 4) {
    const padMat = groundDetail(std('#44484e', { roughness: 0.92 }, 0.35), 'asphalt', { size: 4, k: 0.4, mk: 0.08 });
    const padMesh = new THREE.Mesh(drapedPolygonGeometry(paddockArea.p, getGround, 0.045, 11), padMat);
    padMesh.name = 'spielberg-paddock-apron';
    root.add(asGround(padMesh, -1.19));
  }

  // ── 6. 跨起终点直道发车信号门架 ──
  if (opts.gantry !== false) {
    const [sx, sn] = map.landmarks?.start ?? [203.76, -276.34];
    const startIdx = opts.startIndex ?? track.nearest(sx, -sn);
    buildStartGantry(scene, track, startIdx, getGround);
  }

  batch.flush();
  scene.add(root);

  const garageCenter = a.clone().addScaledVector(along, length * 0.5).addScaledVector(inward, depth * 0.5);
  const maxRoofY = Math.max(
    frontYAtLocalX(0),
    frontYAtLocalX(length * 0.5),
    frontYAtLocalX(length),
  ) + 14.3;

  return {
    root,
    camBuildings: [
      { p: map.pitBuilding.p.flat(), h: maxRoofY, m: 0 },
    ],
    update(camera) {
      room.visible = camera.position.distanceToSquared(garageCenter) < 420 ** 2;
    },
  };
}
