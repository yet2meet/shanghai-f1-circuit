// 摩纳哥蒙特卡洛赛道 2026 紧凑型维修区：
//   - 维修道 Voie des stands + Sortie des stands (map.pit)：由南端 Rascasse/Anthony Noghes 入口（~+2.6 m）
//     沿港口东侧北行至 Boulevard Albert 1er 汇入段并延伸至 Sainte-Dévote 内侧出口。
//   - 弧形双层模块化维修楼 (map.pitBuilding.p, OSM way 1029383901，长约 207.6 m，深 ~9.4 m)：
//     位于 Boulevard Albert 1er 主发车直道与维修道之间，贴合道路弧线弯曲。
//   - 按 2026 FIA 摩纳哥大奖赛维修区顺序由南端 Pit Entry 向北端 Pit Exit 排列：
//       FIA×2 + FOM → McLaren → Mercedes → Red Bull → Ferrari → Williams → Racing Bulls →
//       Aston Martin → Haas → Cadillac → Audi → Alpine → MARSHALS（共 26 格，开间约 7.98 m）。
//   - 复用 garageInterior（< 320 m 显隐）与 buildPitConsoles 指挥台（东侧维修墙内侧）。
//   - 跨越 Boulevard Albert 1er 发车线搭建 FIA 发车信号灯架。
import * as THREE from 'three';
import { asGround } from '../../osm.js';
import { TEAMS } from '../../teams.js';
import { canvasTex, floodlit, lampMat, makePath, ribbon, std, V } from '../../util.js';
import { buildPitConsoles } from '../pit-consoles.js';
import { garageInterior } from '../../garage-interior.js';
import { meshBatch, sign } from '../../mesh-kit.js';
import { indexPath } from '../../circuit-kit.js';
import { groundAt as terrainGroundAt } from './terrain.js';

const SURFACE_OFF = 0.163;
const FAST_RIGHT = -2.85;  // 维修墙侧快车道外缘（-nor = 东侧/港湾侧）
const FAST_LEFT = 0.65;    // 快车道与车库工作区白色分隔线（+nor = 西侧/车库侧）
const ENTRY_LEFT = 2.65;   // 单车道进出口西缘偏移
const BOOTH_OFF = -3.75;   // 维修墙指挥台中心偏移（朝西面向车库）
const WALL_OFF = -4.95;    // 维修墙混凝土护墙偏移（东侧净空内）
const blend = THREE.MathUtils.smoothstep;

// 2026 FIA 摩纳哥站维修区顺序（南端 Pit Entry -> 北端 Pit Exit）
const MONACO_2026_ORDER = [
  'mclaren',
  'mercedes',
  'redbull',
  'ferrari',
  'williams',
  'racingbulls',
  'astonmartin',
  'haas',
  'cadillac',
  'audi',
  'alpine',
];

const TEAM_LABELS = {
  redbull: 'RED BULL',
  astonmartin: 'ASTON MARTIN',
  racingbulls: 'RACING BULLS',
};

function resolveMonacoBays() {
  const byId = new Map(TEAMS.map(t => [t.id, t]));
  const ordered = MONACO_2026_ORDER.map(id => byId.get(id)).filter(Boolean);
  return ['FIA', 'FIA', 'FOM', ...ordered.flatMap(t => [t, t]), 'MARSHALS'];
}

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

/**
 * 从 OSM 弧形轮廓 map.pitBuilding.p (way 1029383901) 解析沿维修道的弧长标架。
 * p[0..6] 为北->南东侧（维修道正面），p[7..13] 为南->北西侧（Boulevard Albert 1er 背面）。
 */
function resolveCurvedPitFrame(pitBuilding) {
  const pts = pitBuilding.p;
  const eastSouthToNorth = pts.slice(0, 7).reverse().map(([x, n]) => V(x, n, 0));
  const westSouthToNorth = pts.slice(7, 14).map(([x, n]) => [x, -n]);
  const curve = new THREE.CatmullRomCurve3(eastSouthToNorth, false, 'centripetal');
  const SAMPLES = 220;
  const spaced = curve.getSpacedPoints(SAMPLES);

  // 计算累计弧长与切向/向西内法线（+nor）
  const sArr = [0];
  for (let i = 1; i < spaced.length; i++) {
    sArr.push(sArr[i - 1] + spaced[i].distanceTo(spaced[i - 1]));
  }
  const length = sArr[sArr.length - 1];

  const rayDepth = (origin, dir) => {
    let best = Infinity;
    for (let i = 0; i < westSouthToNorth.length - 1; i++) {
      const [ax, az] = westSouthToNorth[i];
      const [bx, bz] = westSouthToNorth[i + 1];
      const ex = bx - ax, ez = bz - az;
      const denom = dir.x * ez - dir.z * ex;
      if (Math.abs(denom) < 1e-6) continue;
      const dx = ax - origin.x, dz = az - origin.z;
      const t = (dx * ez - dz * ex) / denom;
      const u = (dx * dir.z - dz * dir.x) / denom;
      if (t > 4 && t < 16 && u >= -0.15 && u <= 1.15) best = Math.min(best, t);
    }
    return Number.isFinite(best) ? THREE.MathUtils.clamp(best, 8.6, 10.4) : 9.4;
  };

  const frames = spaced.map((pos, i) => {
    const a = spaced[Math.max(0, i - 1)];
    const b = spaced[Math.min(spaced.length - 1, i + 1)];
    const tan = b.clone().sub(a).setY(0).normalize();
    const inward = new THREE.Vector3(tan.z, 0, -tan.x); // 指向西侧 Boulevard Albert 1er
    const depth = rayDepth(pos, inward);
    const yaw = Math.atan2(tan.x, tan.z);
    return { s: sArr[i], pos, tan, inward, depth, yaw };
  });

  const sampleAt = (u) => {
    const clamped = THREE.MathUtils.clamp(u, 0, length);
    const f = (clamped / length) * SAMPLES;
    const i0 = Math.min(SAMPLES - 1, Math.floor(f));
    const t = f - i0;
    const f0 = frames[i0], f1 = frames[i0 + 1];
    const pos = f0.pos.clone().lerp(f1.pos, t);
    if (u < 0) pos.addScaledVector(f0.tan, u);
    else if (u > length) pos.addScaledVector(f1.tan, u - length);
    const tan = f0.tan.clone().lerp(f1.tan, t).normalize();
    const inward = new THREE.Vector3(tan.z, 0, -tan.x);
    const depth = THREE.MathUtils.lerp(f0.depth, f1.depth, t);
    const yaw = Math.atan2(tan.x, tan.z);
    return { pos, tan, inward, depth, yaw };
  };

  const avgDepth = frames.reduce((s, f) => s + f.depth, 0) / frames.length;
  return { length, avgDepth, sampleAt };
}

/** 跨越 Boulevard Albert 1er 发车线的 FIA 发车信号灯架 */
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
  root.name = 'monaco-start-gantry';
  root.position.copy(p);
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(n, upVec, slope));

  const hw = track.widthAt(index);
  const westOff = hw + 2.1;    // 赛道西侧人行道/看台边
  const eastOff = -(hw + 2.1); // 赛道东侧（与维修楼西墙保持净空）
  const span = westOff - eastOff;
  const midX = (westOff + eastOff) * 0.5;
  const beamY = 6.75;

  const steel = std('#d2d7de', { metalness: 0.56, roughness: 0.34 }, 0.35);
  const dark = std('#1d2228', { roughness: 0.45, metalness: 0.40 }, 0.25);
  const redHousing = std('#c41620', { roughness: 0.42 }, 0.45);
  const redLed = lampMat('#420a0a', '#ff1d12', 2.4, { roughness: 0.2 });
  const floodStrip = lampMat('#e8f0f8', '#fff0d4', 1.4, { roughness: 0.25 });

  const batch = meshBatch(root);
  for (const xCol of [eastOff, westOff]) {
    const wp = root.localToWorld(new THREE.Vector3(xCol, 0, 0));
    const footY = Math.min(-0.6, getGround(wp.x, wp.z) - p.y - 0.5);
    const colH = beamY + 0.5 - footY;
    batch.box(steel, xCol, footY + colH / 2, 0, 0.52, colH, 0.68);
    batch.box(dark, xCol, footY + 0.62, 0, 0.86, 1.24, 0.96);
    batch.box(redHousing, xCol, beamY - 0.48, 0, 0.64, 1.08, 0.78);
  }
  batch.box(dark, midX, beamY, 0, span + 1.0, 1.06, 0.88);
  batch.box(steel, midX, beamY + 0.58, 0, span + 1.1, 0.15, 0.96);
  batch.box(steel, midX, beamY - 0.56, 0, span + 1.1, 0.14, 0.96);
  batch.box(floodStrip, midX, beamY - 0.65, 0, span - 1.1, 0.05, 0.20);

  for (let i = -2; i <= 2; i++) {
    const lx = i * 1.24;
    batch.box(dark, lx, beamY - 1.0, 0, 0.88, 0.64, 0.58);
    batch.box(redHousing, lx, beamY - 1.0, -0.30, 0.80, 0.56, 0.04);
    for (const dy of [-0.13, 0.13]) {
      batch.add(
        redLed,
        new THREE.CylinderGeometry(0.10, 0.10, 0.06, 14)
          .rotateX(Math.PI / 2)
          .translate(lx - 0.17, beamY - 1.0 + dy, -0.32),
      );
      batch.add(
        redLed,
        new THREE.CylinderGeometry(0.10, 0.10, 0.06, 14)
          .rotateX(Math.PI / 2)
          .translate(lx + 0.17, beamY - 1.0 + dy, -0.32),
      );
    }
  }
  batch.flush();

  const bannerTex = canvasTex(1024, 128, (c, w, h) => {
    c.fillStyle = '#12161d';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#d4001a';
    c.fillRect(0, 0, w, 14);
    c.fillStyle = '#ffffff';
    c.fillRect(0, h - 14, w, 14);
    c.font = '800 50px "Helvetica Neue", Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('FORMULA 1 · CIRCUIT DE MONACO · MONTE CARLO', w / 2, h / 2 + 1, w - 40);
  });
  const bannerMat = floodlit(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.45 }), 0.78);
  for (const [zSide, yaw] of [[-0.455, Math.PI], [0.455, 0]]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(span - 0.7, 0.92), bannerMat);
    face.position.set(midX, beamY, zSide);
    face.rotation.y = yaw;
    root.add(face);
  }

  scene.add(root);
  return root;
}

/** 将直立局部坐标系 (x ∈ [0, length], y, z ∈ [0, D]) 几何弯曲贴合到弧形维修楼与地面高程 */
function warpGroupToPitCurve(group, frame, baseDepth, surfaceAt, zMapper = (lz, depth) => lz * (depth / baseDepth)) {
  const qRot = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const vNorm = new THREE.Vector3();
  // 本地直立系中 +X 为 along(0,0,-1) 方向 -> 世界旋转角 = yaw - Math.PI/2
  const baseYawOffset = -Math.PI / 2;

  for (const child of group.children) {
    if (!child.isMesh || !child.geometry) continue;
    // 若标牌本身以 position/rotation 定位且为简单 PlaneGeometry，先行烘烤其局部变换
    if (child.position.lengthSq() > 0 || child.rotation.x !== 0 || child.rotation.y !== 0 || child.rotation.z !== 0) {
      child.updateMatrix();
      child.geometry = child.geometry.clone();
      child.geometry.applyMatrix4(child.matrix);
      child.position.set(0, 0, 0);
      child.rotation.set(0, 0, 0);
      child.scale.set(1, 1, 1);
      child.updateMatrix();
    }
    const pos = child.geometry.attributes.position;
    const norm = child.geometry.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      const s = frame.sampleAt(lx);
      const zMap = zMapper(lz, s.depth);
      const wx = s.pos.x + s.inward.x * zMap;
      const wz = s.pos.z + s.inward.z * zMap;
      const wy = ly + surfaceAt(s.pos.x, s.pos.z);
      pos.setXYZ(i, wx, wy, wz);
      if (norm) {
        vNorm.fromBufferAttribute(norm, i);
        qRot.setFromAxisAngle(up, s.yaw + baseYawOffset);
        vNorm.applyQuaternion(qRot);
        norm.setXYZ(i, vNorm.x, vNorm.y, vNorm.z);
      }
    }
    pos.needsUpdate = true;
    if (norm) norm.needsUpdate = true;
    child.geometry.computeBoundingBox();
    child.geometry.computeBoundingSphere();
  }
}

/** 构建分段细分平面（使较长的标牌能平滑跟随维修楼弧度） */
function curvedSign(text, width, height, bg = '#172425', segs = 12) {
  const map = canvasTex(512, 96, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff6ee';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 50px system-ui';
    g.fillText(text, w / 2, h / 2, w - 20);
  });
  return new THREE.Mesh(
    new THREE.PlaneGeometry(width, height, segs, 1),
    new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide }),
  );
}

/**
 * 构建 2026 摩纳哥蒙特卡洛维修区：
 *   - 维修道快车道/工作区沥青、分道线、Sortie des stands 并线标线；
 *   - 东侧混凝土维修墙、防护网、Pit Entry 80 限速牌、Pit Exit 绿灯信号柱；
 *   - 沿 OSM 真实弧形轮廓弯曲的双层模块化 F1 维修楼、Paddock Club 玻璃露台、
 *     2026 FIA 11 支车队车房门楣与 garageInterior 车房内景（<320m 显隐）；
 *   - 沿维修墙内侧的 buildPitConsoles 车队指挥台；
 *   - Boulevard Albert 1er FIA 发车信号灯架。
 */
export function buildPit(scene, track, map, pathArg, groundArg, opts = {}) {
  const getGround = typeof groundArg === 'function' ? groundArg : (opts.groundAt ?? terrainGroundAt);
  const path = pathArg ?? pitPath(map, getGround);

  const root = new THREE.Group();
  root.name = 'monaco-pit';

  const raceAt = indexPath(track.pts, true, 28);
  const laneAt = indexPath(path.pts, false, 48);
  const frame = resolveCurvedPitFrame(map.pitBuilding);
  const length = frame.length;
  const depth = frame.avgDepth;

  const asphalt = scene.getObjectByName('circuit-asphalt')?.material
    ?? std('#363a3e', { roughness: 0.92 }, 0.55);
  const concrete = std('#c9c5bc', {}, 0.38);
  const line = std('#f3f1e8', {}, 0.72);
  const yellowLine = std('#f5c638', {}, 0.78);
  const glass = lampMat('#486e82', '#ffe1af', 1.15, { roughness: 0.22, metalness: 0.38 });
  const dark = std('#232930', {}, 0.30);
  const fascia = std('#e6e3da', {}, 0.36);
  const rails = std('#859299', { metalness: 0.38 }, 0.30);
  const maroon = std('#8b2f3f', {}, 0.45);
  const redAccent = std('#d4001a', {}, 0.55);

  // 确保在 Entry/Exit 汇入主赛道处高程与主赛道完美衔接
  const surfaceAt = (x, z) => {
    const g = getGround(x, z) + SURFACE_OFF;
    const hit = raceAt(x, z);
    if (!hit) return g;
    const hw = track.widthAt(hit.i);
    if (hit.d >= hw + 6.5) return g;
    const w = blend(hit.d, hw + 6.5, hw + 0.5);
    return THREE.MathUtils.lerp(g, hit.height + 0.003, w);
  };

  const position = (i, off, relY = 0) => {
    const p = path.pts[i].clone().addScaledVector(path.nor[i], off);
    return p.setY(surfaceAt(p.x, p.z) - SURFACE_OFF + relY);
  };

  const joins = (i, off, tolerance = 0.65) => {
    const p = position(i, off, 0);
    const hit = raceAt(p.x, p.z);
    return Boolean(hit && hit.d < track.widthAt(hit.i) + tolerance);
  };

  // ── 1. 维修道铺面、工作区扩展带、标线与红白防滑带 ──
  // 沿维修道各采样点计算到弧形维修楼正面 (+nor 西侧) 的贴合宽度
  const frontPts = [];
  for (let s = 0; s <= length; s += 2.0) {
    const f = frame.sampleAt(s);
    frontPts.push({ s, p: f.pos, inward: f.inward });
  }
  const apron = path.pts.map((p, i) => {
    let bestD = Infinity, bestS = 0, bestF = null;
    for (const fp of frontPts) {
      const d = p.distanceTo(fp.p);
      if (d < bestD) { bestD = d; bestS = fp.s; bestF = fp; }
    }
    const reach = bestF.p.clone().sub(p).dot(path.nor[i]);
    const taper = blend(Math.min(bestS, length - bestS), -18, 2);
    // 维修区出口 Boulevard Albert 1er 共线段不额外加宽西侧
    if (joins(i, 0, -0.4)) return 2.2;
    return THREE.MathUtils.lerp(ENTRY_LEFT, Math.max(ENTRY_LEFT, reach + 0.25), taper);
  });

  const prevDepthWrite = asphalt.depthWrite;
  const lanes = new THREE.Mesh(
    ribbon(path, {
      offA: i => apron[i],
      offB: i => (apron[i] > 3.2 ? FAST_RIGHT : -2.6),
      heightAt: (x, z) => surfaceAt(x, z),
      uv: 16,
      skip: i => joins(i, 0, -0.8) && joins(i, -2.5, -0.2),
    }),
    asphalt,
  );
  lanes.name = 'monaco-pit-pavement';
  root.add(asGround(lanes, -1.18));
  asphalt.depthWrite = prevDepthWrite;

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

  // 维修区快车道东侧（维修墙侧）白线
  paint(
    FAST_RIGHT + 0.06,
    FAST_RIGHT + 0.22,
    line,
    i => joins(i, FAST_RIGHT, 0.3) || apron[i] < 3.15,
  );
  // 快车道与工作道分隔白线
  paint(
    FAST_LEFT,
    FAST_LEFT + 0.16,
    line,
    i => joins(i, FAST_LEFT, 0.3) || apron[i] < 3.4,
  );
  // 车库前暗红防滑工作带（紧凑适配 7 m 工作廊道）
  paint(4.15, 5.75, maroon, i => apron[i] < 5.75);
  // Sortie des stands 维修区出口虚实引导线（仅在脱离主赛道或右肩安全位置绘制）
  paint(
    -0.20,
    -0.04,
    yellowLine,
    i => i < 88 || joins(i, -0.1, -1.2) || (path.dist[i] % 7 > 4),
  );

  // ── 2. 东侧混凝土维修墙、防护网、Pit Entry 80 限速牌、Pit Exit 绿灯信号柱 ──
  const batch = meshBatch(root);
  let wallStart = -1;
  let wallEnd = -1;
  for (let i = 1; i < path.N; i++) {
    // 仅沿独立维修道（汇入 Boulevard Albert 1er 前）筑墙，绝不侵入主赛道或阻断 Pit Exit 出口
    if (path.dist[i] > 325) continue;
    if (joins(i, WALL_OFF, 0.85) || joins(i - 1, WALL_OFF, 0.85) || joins(i, 0, 1.0)) continue;
    if (wallStart < 0) wallStart = i;
    wallEnd = i;
    const p = position(i, WALL_OFF, SURFACE_OFF + 0.45);
    const q = position(i - 1, WALL_OFF, SURFACE_OFF + 0.45);
    batch.beam(concrete, p, q, 0.54);
    batch.beam(rails, p.clone().add(new THREE.Vector3(0, 0.94, 0)), q.clone().add(new THREE.Vector3(0, 0.94, 0)), 0.085);
    if (i % 3 === 0) {
      batch.beam(rails, p.clone().add(new THREE.Vector3(0, 0.38, 0)), p.clone().add(new THREE.Vector3(0, 0.98, 0)), 0.065);
    }
  }

  const speedTex = canvasTex(128, 128, (cx) => {
    cx.fillStyle = '#ffffff'; cx.beginPath(); cx.arc(64, 64, 60, 0, Math.PI * 2); cx.fill();
    cx.strokeStyle = '#d4001a'; cx.lineWidth = 14; cx.beginPath(); cx.arc(64, 64, 52, 0, Math.PI * 2); cx.stroke();
    cx.fillStyle = '#111111'; cx.font = 'bold 52px Arial, sans-serif';
    cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText('80', 64, 68);
  });
  const speedMat = floodlit(new THREE.MeshStandardMaterial({ map: speedTex, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide }), 0.85);

  // 寻找维修楼南端前 Pit Entry (d≈52 m) 与北端后 Pit Exit (d≈296 m) 对应索引
  const findIdxByDist = (targetD) => {
    let best = wallStart, bd = Infinity;
    for (let i = Math.max(1, wallStart); i <= wallEnd; i++) {
      const dd = Math.abs(path.dist[i] - targetD);
      if (dd < bd) { bd = dd; best = i; }
    }
    return best;
  };
  const entryIdx = findIdxByDist(54);
  const exitIdx = findIdxByDist(295);

  for (const [k, isExit] of [[entryIdx, false], [exitIdx, true]]) {
    if (k < 0) continue;
    const pt = position(k, 0.0, SURFACE_OFF + 0.04);
    const yaw = Math.atan2(path.tan[k].x, path.tan[k].z);
    const speedLine = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.42).rotateX(-Math.PI / 2), line);
    speedLine.position.copy(pt);
    speedLine.rotation.y = yaw + Math.PI / 2;
    root.add(asGround(speedLine, -0.96));

    const sp = position(k, WALL_OFF + 0.12, SURFACE_OFF);
    batch.box(rails, sp.x, sp.y + 1.35, sp.z, 0.13, 2.7, 0.13);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.40, 24), speedMat);
    disc.position.set(sp.x, sp.y + 2.65, sp.z);
    disc.rotation.y = yaw + Math.PI;
    root.add(disc);

    if (isExit) {
      const greenOn = lampMat('#09421c', '#26ff6e', 2.4, { roughness: 0.25 });
      const redOff = std('#3b0e0e', { roughness: 0.35 });
      batch.box(dark, sp.x, sp.y + 3.45, sp.z, 0.52, 1.02, 0.28);
      const faceX = sp.x - path.tan[k].x * 0.15;
      const faceZ = sp.z - path.tan[k].z * 0.15;
      const gLamp = new THREE.Mesh(new THREE.CircleGeometry(0.17, 16), greenOn);
      gLamp.position.set(faceX, sp.y + 3.22, faceZ);
      gLamp.rotation.y = yaw + Math.PI;
      const rLamp = new THREE.Mesh(new THREE.CircleGeometry(0.17, 16), redOff);
      rLamp.position.set(faceX, sp.y + 3.68, faceZ);
      rLamp.rotation.y = yaw + Math.PI;
      root.add(gLamp, rLamp);
    }
  }

  // ── 3. 弧形双层模块化 2026 F1 维修楼 & Paddock Club ──
  const bays = resolveMonacoBays();
  const bayWidth = length / bays.length; // ~7.98 m
  const garages = new THREE.Group();
  garages.name = 'monaco-pit-garages';
  const body = meshBatch(garages);

  const longBox = (mat, xCenter, y, z, spanX, h, d, maxSeg = bayWidth / 3) => {
    const count = Math.max(1, Math.ceil(spanX / maxSeg));
    const segW = spanX / count;
    const x0 = xCenter - spanX * 0.5;
    for (let s = 0; s < count; s++) {
      body.box(mat, x0 + (s + 0.5) * segW, y, z, segW + 0.02, h, d);
    }
  };

  // 基座裙边深入地面，防止沿码头微坡悬空
  longBox(concrete, length / 2, -1.12, depth / 2, length + 0.2, 2.20, depth + 0.12);
  // 底层后墙（朝西面向 Boulevard Albert 1er）与服务玻璃带
  longBox(fascia, length / 2, 2.35, depth - 0.22, length, 4.70, 0.44);
  longBox(glass, length / 2, 2.45, depth + 0.02, length - 1.0, 2.85, 0.12);
  for (const xEnd of [0, length]) body.box(fascia, xEnd, 2.35, depth / 2, 0.42, 4.70, depth);

  // 二层 Paddock Club 玻璃观赛露台与护栏（紧凑悬挑 1.5 m，避免侵占发车直道或维修道）
  longBox(concrete, length / 2, 4.82, depth / 2, length + 0.50, 0.48, depth + 3.00);
  longBox(dark, length / 2, 7.36, depth / 2, length - 0.40, 4.62, depth - 0.70);
  longBox(glass, length / 2, 7.45, 0.05, length - 0.50, 3.55, 0.30);
  longBox(glass, length / 2, 7.45, depth - 0.05, length - 0.50, 3.55, 0.30);
  for (const zBal of [-1.42, depth + 1.42]) {
    longBox(rails, length / 2, 6.08, zBal, length + 0.32, 0.10, 0.12);
    longBox(glass, length / 2, 5.56, zBal, length + 0.32, 0.94, 0.08);
  }

  // 屋顶遮阳挑檐、摩纳哥红白装饰带与屋顶观赛玻璃围栏
  longBox(fascia, length / 2, 9.86, depth / 2, length + 1.10, 0.42, depth + 3.20);
  longBox(redAccent, length / 2, 9.90, -1.58, length + 1.10, 0.16, 0.08);
  longBox(redAccent, length / 2, 9.90, depth + 1.58, length + 1.10, 0.16, 0.08);
  for (const zPar of [-1.48, depth + 1.48]) {
    longBox(rails, length / 2, 10.88, zPar, length + 0.90, 0.09, 0.11);
    longBox(glass, length / 2, 10.46, zPar, length + 0.90, 0.78, 0.08);
  }

  // 屋顶赛会控制室 & 媒体贵宾亭（靠近发车线北段）
  const rcX = length * 0.72;
  longBox(dark, rcX, 11.25, depth * 0.5, 36.0, 2.45, depth * 0.65);
  longBox(glass, rcX, 11.30, depth * 0.5 + depth * 0.325 + 0.04, 33.0, 1.85, 0.14);
  longBox(glass, rcX, 11.30, depth * 0.5 - depth * 0.325 - 0.04, 33.0, 1.85, 0.14);
  longBox(fascia, rcX, 12.60, depth * 0.5, 38.0, 0.28, depth * 0.72);
  for (let i = 0; i < 10; i++) {
    const mx = 12 + i * 19.0;
    if (Math.abs(mx - rcX) < 21) continue;
    body.box(rails, mx, 10.52, depth * 0.5, 2.8, 0.92, 1.9);
  }

  for (const [zSide, yaw] of [[-1.63, Math.PI], [depth + 1.63, 0]]) {
    const clubSign = curvedSign('FORMULA 1 PADDOCK CLUB · MONACO', 24, 0.62, '#171c22', 16);
    clubSign.position.set(length * 0.45, 9.86, zSide);
    clubSign.rotation.y = yaw;
    garages.add(clubSign);
  }
  const rcSign = curvedSign('MONACO RACE CONTROL', 14, 0.58, '#171c22', 10);
  rcSign.position.set(rcX, 12.60, depth * 0.5 + depth * 0.36 + 0.04);
  garages.add(rcSign);

  // ── 4. 26 个开间立柱、车队队色门楣、车房门牌与换胎停靠框 ──
  const colors = new Map(TEAMS.map(team => [team, std(team.color, {}, 0.58)]));
  for (const [i, slot] of bays.entries()) {
    const x = (i + 0.5) * bayWidth;
    const isTeam = typeof slot === 'object' && slot !== null;
    body.box(rails, i * bayWidth, 2.27, 0.02, 0.22, 4.54, 0.30);
    body.box(rails, i * bayWidth, 7.45, -0.12, 0.08, 3.55, 0.12);
    if (i % 2 === 0) body.box(rails, i * bayWidth, 7.45, depth + 0.12, 0.08, 3.55, 0.12);
    body.box(isTeam ? colors.get(slot) : dark, x, 4.29, -0.14, bayWidth - 0.26, 0.30, 0.12);

    if (!isTeam) {
      body.box(rails, x, 2.01, 0.02, bayWidth - 0.26, 4.02, 0.14);
      for (let y = 0.26; y < 3.88; y += 0.24) {
        body.box(dark, x, y, -0.05, bayWidth - 0.28, 0.024, 0.02);
      }
      const bayTag = sign(slot, bayWidth - 0.65, 0.44, '#232830');
      bayTag.position.set(x, 4.24, -0.22);
      bayTag.rotation.y = Math.PI;
      garages.add(bayTag);
    }
    body.box(concrete, x, -0.045, -0.20, bayWidth - 0.22, 0.09, 0.44);
  }
  body.box(rails, length, 2.27, 0.02, 0.22, 4.54, 0.30);
  body.box(rails, length, 7.45, -0.12, 0.08, 3.55, 0.12);
  body.box(rails, length, 7.45, depth + 0.12, 0.08, 3.55, 0.12);

  for (const [labelText, baysSpan] of [['FIA / FOM', [0, 2]], ['MARSHALS', [25, 25]]]) {
    const cx = ((baysSpan[0] + baysSpan[1] + 1) * 0.5) * bayWidth;
    const bw = (baysSpan[1] - baysSpan[0] + 1) * bayWidth - 0.6;
    const opSign = curvedSign(labelText, Math.min(bw, 8.2), 0.44, '#1a2026', 6);
    opSign.position.set(cx, 4.86, -1.56);
    opSign.rotation.y = Math.PI;
    garages.add(opSign);
  }

  const consoleSpots = [];
  for (const team of TEAMS) {
    const first = bays.indexOf(team);
    const last = bays.lastIndexOf(team);
    if (first < 0) continue;
    const x = ((first + last + 1) * 0.5) * bayWidth;
    const spanW = (last - first + 1) * bayWidth;
    const teamLabel = TEAM_LABELS[team.id] ?? team.name.toUpperCase();

    // 底层两开间门楣车牌
    for (let bi = first; bi <= last; bi++) {
      const bx = (bi + 0.5) * bayWidth;
      const logo = sign(teamLabel, bayWidth - 0.40, 0.50, '#252b30');
      logo.position.set(bx, 4.24, -0.22);
      logo.rotation.y = Math.PI;
      garages.add(logo);
    }

    // 二层露台外沿队色灯带与宽幅标牌
    longBox(colors.get(team), x, 4.60, -1.52, spanW - 0.24, 0.11, 0.08, 4.0);
    const fasciaLogo = curvedSign(teamLabel, Math.min(spanW - 0.8, 12.0), 0.45, '#1a2026', 8);
    fasciaLogo.position.set(x, 4.86, -1.56);
    fasciaLogo.rotation.y = Math.PI;
    garages.add(fasciaLogo);

    // 根据弧线正面定位维修道上的换胎停靠框与指挥台
    const sPt = frame.sampleAt(x);
    const lane = laneAt(sPt.pos.x, sPt.pos.z);
    if (!lane || lane.d < 3.5) continue;

    // 换胎停靠线贴合地面高程，置于工作区中线
    const stopPt = position(lane.i, 2.75, SURFACE_OFF + 0.044);
    const stopYaw = Math.atan2(path.tan[lane.i].x, path.tan[lane.i].z);
    const rightVec = path.nor[lane.i];
    const tanVec = path.tan[lane.i];
    const boxCenter = stopPt.clone();
    const boxFront = boxCenter.clone().addScaledVector(tanVec, 0.90);
    const boxBack = boxCenter.clone().addScaledVector(tanVec, -0.90);
    const fL = boxFront.clone().addScaledVector(rightVec, 1.95);
    const fR = boxFront.clone().addScaledVector(rightVec, -1.95);
    const bL = boxBack.clone().addScaledVector(rightVec, 1.95);
    const bR = boxBack.clone().addScaledVector(rightVec, -1.95);
    batch.beam(line, fL, fR, 0.11);
    batch.beam(line, fL, bL, 0.11);
    batch.beam(line, fR, bR, 0.11);
    void stopYaw;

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
      trackLabel: { name: 'CIRCUIT DE MONACO', km: '3.337 km' },
      dark,
      steel: rails,
      offset: BOOTH_OFF,
      surfaceY: SURFACE_OFF,
      prefix: 'monaco-pit-consoles',
      seed: 2026,
    });
  }

  // ── 5. 复用 garageInterior 车房内景并弯曲压缩后区以适配摩纳哥 ~9.4m 窄维修楼 ──
  const interiorDepth = 12.6;
  const teamBays = bays.map(slot => (typeof slot === 'object' && slot !== null ? slot : undefined));
  const { room } = garageInterior(
    garages,
    teamBays,
    bayWidth,
    interiorDepth,
    map.track,
    { name: 'CIRCUIT DE MONACO', km: '3.337 km' },
  );

  warpGroupToPitCurve(garages, frame, depth, surfaceAt);
  warpGroupToPitCurve(
    room,
    frame,
    depth,
    surfaceAt,
    (lz, localDepth) => (lz <= 9.1 ? lz * 0.94 : 8.554 + (lz - 9.1) * 0.28) * (localDepth / depth),
  );
  root.add(garages);

  // ── 6. 跨越 Boulevard Albert 1er 发车线信号门架 ──
  if (opts.gantry !== false) {
    const startIdx = opts.startIndex ?? track.nearest(-327.54, 246.1);
    buildStartGantry(scene, track, startIdx, getGround);
  }

  batch.flush();
  scene.add(root);

  const midFrame = frame.sampleAt(length * 0.5);
  const garageCenter = midFrame.pos.clone().addScaledVector(midFrame.inward, depth * 0.5);
  garageCenter.y = surfaceAt(garageCenter.x, garageCenter.z) + 4.0;
  const maxRoofY = Math.max(
    surfaceAt(frame.sampleAt(0).pos.x, frame.sampleAt(0).pos.z),
    surfaceAt(midFrame.pos.x, midFrame.pos.z),
    surfaceAt(frame.sampleAt(length).pos.x, frame.sampleAt(length).pos.z),
  ) + 13.0;

  return {
    root,
    camBuildings: [
      { p: map.pitBuilding.p.flat(), h: maxRoofY, m: 0 },
    ],
    update(camera) {
      room.visible = camera.position.distanceToSquared(garageCenter) < 320 ** 2;
    },
  };
}
