// Red Bull Ring 维修区（2026 奥地利大奖赛 FIA 官方维修区 V1 - 25/06/2026）：
//   - 维修道 Boxenstraße (way 289111668) 位于主直道北侧内场，东端 Pit Entry (T9–T10 之间) → 西端 Pit Exit (T1 出口内侧)。
//   - 维修楼 Box (way 118364939) 长约 305 m，共 40 开间，由东(Pit Entry)向西(Pit Exit)排列：
//       FIA×3 + FOM + MARSHALS + WALKWAY → McLaren(1-3) → Mercedes(4-6) → Red Bull(7-9) →
//       Ferrari(10-12) → [Control Line] → Williams(12A/14/15) → Racing Bulls(16-18) →
//       WALKWAY → Aston Martin(19-21) → Haas(22-24) → Audi(25-27) → Alpine(28-30) → Cadillac(30-32)。
//   - 复用 buildPitConsoles（src/circuits/pit-consoles.js）与 garageInterior（src/circuits/suzuka/garage-interior.js）。
//   - 含二层 Paddock Club 玻璃立面与露台、东侧赛会控制塔与领奖台、屋顶媒体区、起点发车灯架与 Paddock 内场服务铺面。
import * as THREE from 'three';
import { asGround } from '../../osm.js';
import { groundDetail } from '../../textures.js';
import { TEAMS } from '../../teams.js';
import { canvasTex, floodlit, lampMat, makePath, ribbon, std, V } from '../../util.js';
import { buildPitConsoles } from '../pit-consoles.js';
import { garageInterior } from '../suzuka/garage-interior.js';
import { meshBatch, sign } from '../suzuka/meshes.js';
import { indexPath } from '../../circuit-kit.js';
import { groundAt as terrainGroundAt } from './terrain.js';

const SURFACE_OFF = 0.163;
const FAST_LEFT = 3.20;
const FAST_RIGHT = -0.55;
const ENTRY_RIGHT = 2.75;
const WALL_OFF = 5.55;
const BOOTH_OFF = 4.25;
const blend = THREE.MathUtils.smoothstep;

// 2026 奥地利大奖赛 FIA 维修区 40 开间顺序（由 Pit Entry 东端 x=0 → Pit Exit 西端 x=length）
const BY_ID = Object.fromEntries(TEAMS.map(t => [t.id, t]));
const BAYS = [
  'FIA', 'FIA', 'FIA', 'FOM', 'MARSHALS', 'WALKWAY',
  ...Array(3).fill(BY_ID.mclaren),
  ...Array(3).fill(BY_ID.mercedes),
  ...Array(3).fill(BY_ID.redbull),
  ...Array(3).fill(BY_ID.ferrari),
  ...Array(3).fill(BY_ID.williams),
  ...Array(3).fill(BY_ID.racingbulls),
  'WALKWAY',
  ...Array(3).fill(BY_ID.astonmartin),
  ...Array(3).fill(BY_ID.haas),
  ...Array(3).fill(BY_ID.audi),
  ...Array(3).fill(BY_ID.alpine),
  ...Array(3).fill(BY_ID.cadillac),
];
const CONTROL_AFTER_BAY = 17; // Ferrari Bay 12 (idx 17) 与 Williams Bay 12A (idx 18) 之间

/** 沿 map.pit 按 ~1.7 m 加密采样并附带地形高度 */
export function pitPath(map, getGround = terrainGroundAt) {
  const src = map.pit;
  const pts = [];
  for (let i = 0; i < src.length - 1; i++) {
    const [ax, an, ay = 0] = src[i];
    const [bx, bn, by = 0] = src[i + 1];
    const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bn - an) / 1.7));
    for (let j = 0; j < count; j++) {
      const t = j / count;
      const x = THREE.MathUtils.lerp(ax, bx, t);
      const n = THREE.MathUtils.lerp(an, bn, t);
      const y = getGround ? getGround(x, -n) : THREE.MathUtils.lerp(ay, by, t);
      pts.push(V(x, n, y));
    }
  }
  const [lx, ln, ly = 0] = src.at(-1);
  pts.push(V(lx, ln, getGround ? getGround(lx, -ln) : ly));
  return makePath(pts, false);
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
  const N = track.N;
  const p = track.pts[index];
  const n = track.nor[index];
  const prev = track.pts[(index - 1 + N) % N];
  const next = track.pts[(index + 1) % N];
  const slope = next.clone().sub(prev).normalize();
  const upVec = new THREE.Vector3().crossVectors(slope, n).normalize();
  if (upVec.y < 0) upVec.negate();

  const root = new THREE.Group();
  root.name = 'spielberg-start-gantry';
  root.position.copy(p);
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(n, upVec, slope));

  const hw = track.widthAt(index);
  const southOff = -(hw + 2.8);
  const northOff = hw + 2.2;
  const span = northOff - southOff;
  const midX = (southOff + northOff) * 0.5;
  const beamY = 6.95;

  const steel = std('#cfd5db', { metalness: 0.55, roughness: 0.34 }, 0.35);
  const dark = std('#1e2329', { roughness: 0.45, metalness: 0.40 }, 0.25);
  const redHousing = std('#b51a24', { roughness: 0.45 }, 0.42);
  const redLed = lampMat('#420a0a', '#ff1d12', 2.4, { roughness: 0.2 });
  const floodStrip = lampMat('#e8f0f8', '#fff0d4', 1.4, { roughness: 0.25 });

  const batch = meshBatch(root);
  for (const xCol of [southOff, northOff]) {
    const wp = root.localToWorld(new THREE.Vector3(xCol, 0, 0));
    const footY = Math.min(-0.6, getGround(wp.x, wp.z) - p.y - 0.5);
    const colH = beamY + 0.5 - footY;
    batch.box(steel, xCol, footY + colH / 2, 0, 0.56, colH, 0.72);
    batch.box(dark, xCol, footY + 0.65, 0, 0.92, 1.30, 1.04);
    batch.box(redHousing, xCol, beamY - 0.5, 0, 0.68, 1.15, 0.84);
  }
  // 主横梁桁架与下沿灯带
  batch.box(dark, midX, beamY, 0, span + 1.1, 1.12, 0.92);
  batch.box(steel, midX, beamY + 0.62, 0, span + 1.2, 0.16, 1.02);
  batch.box(steel, midX, beamY - 0.60, 0, span + 1.2, 0.14, 1.02);
  batch.box(floodStrip, midX, beamY - 0.69, 0, span - 1.2, 0.05, 0.22);

  // 5 组双联 FIA 起跑红灯灯箱（面向发车格即来车方向：-Z）
  for (let i = -2; i <= 2; i++) {
    const lx = i * 1.32;
    batch.box(dark, lx, beamY - 1.05, 0, 0.92, 0.68, 0.62);
    batch.box(redHousing, lx, beamY - 1.05, -0.32, 0.84, 0.60, 0.04);
    for (const dy of [-0.14, 0.14]) {
      batch.add(
        redLed,
        new THREE.CylinderGeometry(0.105, 0.105, 0.06, 14)
          .rotateX(Math.PI / 2)
          .translate(lx - 0.18, beamY - 1.05 + dy, -0.34),
      );
      batch.add(
        redLed,
        new THREE.CylinderGeometry(0.105, 0.105, 0.06, 14)
          .rotateX(Math.PI / 2)
          .translate(lx + 0.18, beamY - 1.05 + dy, -0.34),
      );
    }
  }
  batch.flush();

  const bannerTex = canvasTex(1024, 128, (c, w, h) => {
    c.fillStyle = '#12161d';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#e10600';
    c.fillRect(0, 0, w, 14);
    c.fillRect(0, h - 14, w, 14);
    c.fillStyle = '#ffffff';
    c.font = '800 54px "Helvetica Neue", Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('FORMULA 1 · RED BULL RING · AUSTRIA', w / 2, h / 2 + 2, w - 40);
  });
  const bannerMat = floodlit(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.45 }), 0.75);
  for (const [zSide, yaw] of [[-0.475, Math.PI], [0.475, 0]]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(span - 0.8, 0.96), bannerMat);
    face.position.set(midX, beamY, zSide);
    face.rotation.y = yaw;
    root.add(face);
  }

  scene.add(root);
  return root;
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

  const raceAt = indexPath(track.pts, true, 28);
  const laneAt = indexPath(path.pts, false, 48);
  const asphalt = scene.getObjectByName('circuit-asphalt')?.material
    ?? std('#383c3d', { roughness: 0.92 }, 0.55);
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

  // ── 1. 维修道沥青、工作区扩展带、标线与红白防滑带 ──
  const apron = path.pts.map((p, i) => {
    const alignment = -path.nor[i].dot(inward);
    const reach = p.clone().sub(a).dot(inward) / Math.max(alignment, 0.5);
    const mouth = p.clone().addScaledVector(path.nor[i], reach);
    const u = mouth.sub(a).dot(along);
    const taper = blend(Math.min(u, length - u), -22, 1);
    return THREE.MathUtils.lerp(ENTRY_RIGHT, Math.max(ENTRY_RIGHT, -reach + 0.14), taper);
  });

  const prevDepthWrite = asphalt.depthWrite;
  const lanes = new THREE.Mesh(
    ribbon(path, {
      offA: FAST_LEFT,
      offB: i => -apron[i],
      heightAt: (x, z) => surfaceAt(x, z),
      uv: 16,
    }),
    asphalt,
  );
  lanes.name = 'spielberg-pit-pavement';
  root.add(asGround(lanes, -1.18));
  asphalt.depthWrite = prevDepthWrite;

  const joins = (i, off, tolerance = 0.65) => {
    const p = position(i, off, 0);
    const hit = raceAt(p.x, p.z);
    return Boolean(hit && hit.d < track.widthAt(hit.i) + tolerance);
  };
  const paint = (lo, hi, mat, skip) => {
    const item = new THREE.Mesh(
      ribbon(path, {
        offA: hi,
        offB: lo,
        heightAt: (x, z) => surfaceAt(x, z) + 0.043,
        skip,
      }),
      mat,
    );
    root.add(asGround(item, -0.97));
  };

  // 快车道外缘（赛道侧）白线：进出并线处为虚线
  paint(
    FAST_LEFT - 0.22,
    FAST_LEFT - 0.06,
    line,
    i => joins(i, 0, -0.8) || (joins(i, FAST_LEFT) && path.dist[i] % 9 > 5),
  );
  // 入口/出口单车道内缘线
  paint(-ENTRY_RIGHT + 0.06, -ENTRY_RIGHT + 0.22, line, i => joins(i, -ENTRY_RIGHT) || apron[i] > 3.15);
  // 维修楼前快车道与工作道分隔线
  paint(FAST_RIGHT - 0.16, FAST_RIGHT, line, i => joins(i, FAST_RIGHT) || apron[i] < 3.55);
  // 车库门口红棕色工作坪防滑带
  paint(-5.15, -3.55, maroon, i => apron[i] < 5.15);

  // ── 2. 维修墙、防护网、限速标牌与出口绿灯 ──
  const batch = meshBatch(root);
  let wallStart = -1;
  let wallEnd = -1;
  for (let i = 1; i < path.N; i++) {
    if (joins(i, WALL_OFF, 0.40) || joins(i - 1, WALL_OFF, 0.40)) continue;
    if (wallStart < 0) wallStart = i;
    wallEnd = i;
    const p = position(i, WALL_OFF, SURFACE_OFF + 0.45);
    const q = position(i - 1, WALL_OFF, SURFACE_OFF + 0.45);
    batch.beam(concrete, p, q, 0.56);
    batch.beam(rails, p.clone().add(new THREE.Vector3(0, 0.96, 0)), q.clone().add(new THREE.Vector3(0, 0.96, 0)), 0.09);
    if (i % 3 === 0) {
      batch.beam(rails, p.clone().add(new THREE.Vector3(0, 0.40, 0)), p.clone().add(new THREE.Vector3(0, 1.02, 0)), 0.07);
    }
  }

  // Pit Entry 80 km/h 限速线 + 标牌；Pit Exit 绿灯信号柱 + 解除限速线
  const speedTex = canvasTex(128, 128, (cx) => {
    cx.fillStyle = '#ffffff'; cx.beginPath(); cx.arc(64, 64, 60, 0, Math.PI * 2); cx.fill();
    cx.strokeStyle = '#d4001a'; cx.lineWidth = 14; cx.beginPath(); cx.arc(64, 64, 52, 0, Math.PI * 2); cx.stroke();
    cx.fillStyle = '#111'; cx.font = 'bold 52px Arial, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText('80', 64, 68);
  });
  const speedMat = floodlit(new THREE.MeshStandardMaterial({ map: speedTex, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide }), 0.85);
  const entryIdx = Math.max(wallStart + 6, Math.round(path.N * 0.22));
  const exitIdx = Math.min(wallEnd - 6, Math.round(path.N * 0.78));
  for (const [k, isExit] of [[entryIdx, false], [exitIdx, true]]) {
    const pt = position(k, -0.2, SURFACE_OFF + 0.04);
    const yaw = Math.atan2(path.tan[k].x, path.tan[k].z);
    const speedLine = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 0.45).rotateX(-Math.PI / 2), line);
    speedLine.position.copy(pt);
    speedLine.rotation.y = yaw + Math.PI / 2;
    root.add(asGround(speedLine, -0.96));

    const sp = position(k, WALL_OFF - 0.1, SURFACE_OFF);
    batch.box(rails, sp.x, sp.y + 1.35, sp.z, 0.14, 2.7, 0.14);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), speedMat);
    disc.position.set(sp.x, sp.y + 2.65, sp.z);
    disc.rotation.y = yaw + Math.PI;
    root.add(disc);

    if (isExit) {
      const greenOn = lampMat('#09421c', '#26ff6e', 2.2, { roughness: 0.25 });
      const redOff = std('#3b0e0e', { roughness: 0.35 });
      batch.box(dark, sp.x, sp.y + 3.45, sp.z, 0.56, 1.05, 0.30);
      const faceX = sp.x - path.tan[k].x * 0.16;
      const faceZ = sp.z - path.tan[k].z * 0.16;
      const gLamp = new THREE.Mesh(new THREE.CircleGeometry(0.18, 16), greenOn);
      gLamp.position.set(faceX, sp.y + 3.22, faceZ);
      gLamp.rotation.y = yaw + Math.PI;
      const rLamp = new THREE.Mesh(new THREE.CircleGeometry(0.18, 16), redOff);
      rLamp.position.set(faceX, sp.y + 3.68, faceZ);
      rLamp.rotation.y = yaw + Math.PI;
      root.add(gLamp, rLamp);
    }
  }

  // ── 3. 维修楼 Box（底层车房 + 二层 Paddock Club + 东端赛会塔与领奖台 + 屋顶媒体区）──
  const body = meshBatch(garages);
  const interiorDepth = Math.min(depth - 0.4, 16.4);
  const bayWidth = length / BAYS.length;

  // 分段生成纵向构件，使基座、楼板、幕墙与屋面平滑贴合发车直道纵向起伏而不悬空/凸穿车房地面
  const longBox = (mat, xCenter, y, z, spanX, h, d, maxSeg = bayWidth) => {
    const count = Math.max(1, Math.ceil(spanX / maxSeg));
    const segW = spanX / count;
    const x0 = xCenter - spanX * 0.5;
    for (let s = 0; s < count; s++) {
      body.box(mat, x0 + (s + 0.5) * segW, y, z, segW + 0.02, h, d);
    }
  };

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
  const colors = new Map(TEAMS.map(team => [team, std(team.color, {}, 0.58)]));
  const teamLabels = {
    redbull: 'RED BULL',
    astonmartin: 'ASTON MARTIN',
    racingbulls: 'RACING BULLS',
  };

  for (const [i, slot] of BAYS.entries()) {
    const x = (i + 0.5) * bayWidth;
    const isTeam = typeof slot === 'object' && slot !== null;
    body.box(rails, i * bayWidth, 2.27, 0.02, 0.24, 4.54, 0.34);
    body.box(rails, i * bayWidth, 7.65, -0.15, 0.09, 3.66, 0.13);
    if (i % 2 === 0) body.box(rails, i * bayWidth, 7.65, depth + 0.15, 0.09, 3.66, 0.13);
    body.box(isTeam ? colors.get(slot) : dark, x, 4.29, -0.16, bayWidth - 0.28, 0.30, 0.13);
    if (!isTeam) {
      if (slot === 'WALKWAY') {
        // 贯通人行通道门洞
        body.box(dark, x, 2.2, 2.4, bayWidth - 0.4, 4.3, 4.8);
      } else {
        body.box(rails, x, 2.01, 0.02, bayWidth - 0.27, 4.02, 0.15);
        for (let y = 0.24; y < 3.90; y += 0.22) body.box(dark, x, y, -0.06, bayWidth - 0.30, 0.024, 0.02);
      }
      const bayTag = sign(slot, bayWidth - 0.65, 0.46, '#232830');
      bayTag.position.set(x, 4.24, -0.245);
      bayTag.rotation.y = Math.PI;
      garages.add(bayTag);
    }
    body.box(concrete, x, -0.045, -0.23, bayWidth - 0.24, 0.09, 0.50);
  }
  body.box(rails, length, 2.27, 0.02, 0.24, 4.54, 0.34);
  body.box(rails, length, 7.65, -0.15, 0.09, 3.66, 0.13);
  body.box(rails, length, 7.65, depth + 0.15, 0.09, 3.66, 0.13);

  // Control Line（位于 Ferrari 12 与 Williams 12A 之间）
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

  const consoleSpots = [];
  for (const [labelText, baysSpan] of [['FIA', [0, 2]], ['FOM', [3, 3]], ['MARSHALS', [4, 4]]]) {
    const cx = ((baysSpan[0] + baysSpan[1] + 1) * 0.5) * bayWidth;
    const bw = (baysSpan[1] - baysSpan[0] + 1) * bayWidth - 0.6;
    const opSign = sign(labelText, Math.min(bw, 8.5), 0.48, '#1a2026');
    opSign.position.set(cx, 4.91, -2.25);
    opSign.rotation.y = Math.PI;
    garages.add(opSign);
  }

  for (const team of TEAMS) {
    const first = BAYS.indexOf(team);
    const last = BAYS.lastIndexOf(team);
    if (first < 0) continue;
    const centerBay = Math.floor((first + last) / 2);
    const x = (centerBay + 0.5) * bayWidth;
    const spanW = (last - first + 1) * bayWidth;
    const teamCx = ((first + last + 1) * 0.5) * bayWidth;
    const teamLabel = teamLabels[team.id] ?? team.name.toUpperCase();

    // 车房门楣近景牌（维修道内部仰视可见）
    const logo = sign(teamLabel, bayWidth - 0.40, 0.52, '#252b30');
    logo.position.set(x, 4.24, -0.245);
    logo.rotation.y = Math.PI;
    garages.add(logo);

    // 二层挑檐前端队色标识条 + 宽幅车队门牌（主直道、看台与俯瞰清晰可见，不被露台挑檐遮挡）
    body.box(colors.get(team), teamCx, 4.63, -2.22, spanW - 0.28, 0.11, 0.08);
    const fasciaLogo = sign(teamLabel, Math.min(spanW - 1.1, 13.5), 0.48, '#1a2026');
    fasciaLogo.position.set(teamCx, 4.90, -2.25);
    fasciaLogo.rotation.y = Math.PI;
    garages.add(fasciaLogo);

    const front = garages.localToWorld(new THREE.Vector3(x, 0, 0));
    const lane = laneAt(front.x, front.z);
    if (!lane || lane.d < 3.5) continue;

    // 工作道换胎停靠框线
    const stopZ = -Math.min(2.75, lane.d - 1.5);
    body.box(line, x, 0.045, stopZ - 0.85, 4.4, 0.016, 0.12);
    for (const side of [-1, 1]) body.box(line, x + side * 2.18, 0.045, stopZ, 0.12, 0.016, 1.8);

    if (!joins(lane.i, BOOTH_OFF, 0.45)) consoleSpots.push({ team, i: lane.i });
  }
  body.flush();

  if (consoleSpots.length) {
    buildPitConsoles({
      root,
      spots: consoleSpots,
      path,
      position,
      trackPoints: map.track,
      trackLabel: { name: 'RED BULL RING', km: '4.326 km' },
      dark,
      steel: rails,
      offset: BOOTH_OFF,
      surfaceY: SURFACE_OFF,
      prefix: 'spielberg-pit-consoles',
      seed: 2026,
    });
  }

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
  for (const child of garages.children) {
    if (child.isMesh && child.geometry) {
      if (child.geometry.type === 'PlaneGeometry') {
        child.position.y += frontYAtLocalX(child.position.x);
      } else {
        const posAttr = child.geometry.attributes.position;
        for (let i = 0; i < posAttr.count; i++) {
          posAttr.setY(i, posAttr.getY(i) + frontYAtLocalX(posAttr.getX(i)));
        }
        posAttr.needsUpdate = true;
        child.geometry.computeBoundingBox();
        child.geometry.computeBoundingSphere();
      }
    }
  }
  for (const rChild of room.children) {
    if (!rChild.isMesh || !rChild.geometry) continue;
    const posAttr = rChild.geometry.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      posAttr.setY(i, posAttr.getY(i) + frontYAtLocalX(posAttr.getX(i)));
    }
    posAttr.needsUpdate = true;
    rChild.geometry.computeBoundingBox();
    rChild.geometry.computeBoundingSphere();
  }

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
