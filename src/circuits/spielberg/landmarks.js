// Red Bull Ring 核心地标：
//   1. 巨型红牛雕像（Der Bulle vom Spielberg）：OSM node 5443064309（Mitte 看台东北侧草坡山顶），
//      总高约 18 m、双曲拱形钢环跨度约 23 m，跃起奔牛朝向西南偏西，带石砌/草坡基座与夜间泛光。
//   2. Voestalpine Wing & Welcome Center：位于 Start-Ziel 主看台中心偏西段南侧（OSM 312030921
//      中部凸起翼形段 [141.8,-340.8]..[256.1,-309.8]，全长约 92 m、宽约 20 m），模拟两片式上扬
//      F1 空气动力学尾翼、两侧斜倾端板、下层 Welcome Center 玻璃展厅与广场、二层媒体中心发光幕墙。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex, floodlit, lampMat, std, V } from '../../util.js';
import { meshBatch, sign } from '../suzuka/meshes.js';
import { groundAt as terrainGroundAt } from './terrain.js';

const UP = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;

// ───────────── 通用几何与曲面构建工具 ─────────────

function safeMerge(list) {
  const clean = list.filter(Boolean).map((geo) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') g.deleteAttribute(key);
    }
    return g;
  });
  return clean.length ? mergeGeometries(clean) : null;
}

/** 沿路径点计算正交标架（平行传输，避免万向节翻转） */
function parallelFrames(points, upHint = UP) {
  const n = points.length;
  const tangents = [], rights = [], ups = [];
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    tangents.push(t);
  }
  let r0 = new THREE.Vector3().crossVectors(upHint, tangents[0]);
  if (r0.lengthSq() < 1e-6) r0 = new THREE.Vector3(1, 0, 0);
  r0.normalize();
  let u0 = new THREE.Vector3().crossVectors(tangents[0], r0).normalize();
  rights.push(r0);
  ups.push(u0);
  for (let i = 1; i < n; i++) {
    const prevT = tangents[i - 1], curT = tangents[i];
    const q = new THREE.Quaternion().setFromUnitVectors(prevT, curT);
    const r = rights[i - 1].clone().applyQuaternion(q).normalize();
    const u = new THREE.Vector3().crossVectors(curT, r).normalize();
    rights.push(r);
    ups.push(u);
  }
  return { tangents, rights, ups };
}

/**
 * 沿三维脊线进行超椭圆截面放样（外法线严格朝外并封口）。
 * stations: [{ pos: [x,y,z] | Vector3, rx, ry, p?: 2.4, up?: Vector3, twist?: 0 }]
 */
function spineLoft(stations, seg = 18) {
  const pts = stations.map(s => (s.pos instanceof THREE.Vector3 ? s.pos.clone() : new THREE.Vector3(...s.pos)));
  const { tangents, rights, ups } = parallelFrames(pts);
  const pos = [], uvs = [], idx = [];
  for (let k = 0; k < stations.length; k++) {
    const st = stations[k];
    let right = rights[k], up = ups[k];
    if (st.up) {
      const hint = (st.up instanceof THREE.Vector3 ? st.up : new THREE.Vector3(...st.up)).clone().normalize();
      right = new THREE.Vector3().crossVectors(hint, tangents[k]);
      if (right.lengthSq() > 1e-6) {
        right.normalize();
        up = new THREE.Vector3().crossVectors(tangents[k], right).normalize();
      }
    }
    if (st.twist) {
      right = right.clone().applyAxisAngle(tangents[k], st.twist);
      up = up.clone().applyAxisAngle(tangents[k], st.twist);
    }
    const pExp = st.p ?? 2.3;
    const vCoord = k / Math.max(1, stations.length - 1);
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const lx = st.rx * Math.sign(ca) * Math.abs(ca) ** (2 / pExp);
      const ly = st.ry * Math.sign(sa) * Math.abs(sa) ** (2 / pExp);
      const wp = pts[k].clone().addScaledVector(right, lx).addScaledVector(up, ly);
      pos.push(wp.x, wp.y, wp.z);
      uvs.push(i / seg, vCoord);
    }
  }
  for (let k = 0; k < stations.length - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i;
      const b = k * seg + ((i + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
  }
  for (const [k, flip] of [[0, true], [stations.length - 1, false]]) {
    const ci = pos.length / 3;
    pos.push(pts[k].x, pts[k].y, pts[k].z);
    uvs.push(0.5, k ? 1 : 0);
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i;
      const b = k * seg + ((i + 1) % seg);
      if (flip) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** 沿 CatmullRomCurve3 扫描任意逆时针闭合 2D 截面（支持沿曲线缩放或偏转） */
function sweepProfile(points3D, profile2D, segs = 32, { scaleFn = null, frameMode = 'parallel', cap = true } = {}) {
  const curve = new THREE.CatmullRomCurve3(points3D.map(p => (p instanceof THREE.Vector3 ? p : new THREE.Vector3(...p))));
  const pts = curve.getSpacedPoints(segs);
  const M = pts.length;
  const K = profile2D.length;
  const frames = parallelFrames(pts);
  const pos = [], uvs = [], idx = [];
  for (let m = 0; m < M; m++) {
    const t = m / (M - 1);
    let tang = frames.tangents[m], right = frames.rights[m], up = frames.ups[m];
    if (frameMode === 'vertical') {
      right = tang.clone().setY(0);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      // 垂直平面标架：局部 X 沿前进切向？不，crossSection X 沿垂直于切向的水平法向或纵深方向
      const side = new THREE.Vector3().crossVectors(UP, tang).normalize();
      right = side;
      up = new THREE.Vector3().crossVectors(tang, right).normalize();
    }
    const [sx, sy] = scaleFn ? scaleFn(t) : [1, 1];
    for (let k = 0; k < K; k++) {
      const [px, py] = profile2D[k];
      const wp = pts[m].clone().addScaledVector(right, px * sx).addScaledVector(up, py * sy);
      pos.push(wp.x, wp.y, wp.z);
      uvs.push(t, k / K);
    }
  }
  for (let m = 0; m < M - 1; m++) {
    for (let k = 0; k < K; k++) {
      const a = m * K + k;
      const b = m * K + ((k + 1) % K);
      const c = a + K;
      const d = b + K;
      idx.push(a, b, c, b, d, c);
    }
  }
  if (cap) {
    for (const [m, flip] of [[0, true], [M - 1, false]]) {
      const ci = pos.length / 3;
      pos.push(pts[m].x, pts[m].y, pts[m].z);
      uvs.push(m ? 1 : 0, 0.5);
      for (let k = 0; k < K; k++) {
        const a = m * K + k;
        const b = m * K + ((k + 1) % K);
        if (flip) idx.push(ci, b, a);
        else idx.push(ci, a, b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** 沿三维曲线变径圆管（用于牛角、牛尾、结构斜撑） */
function taperedTube(points3D, radiusFn, segs = 28, radialSegs = 12) {
  const curve = new THREE.CatmullRomCurve3(points3D.map(p => (p instanceof THREE.Vector3 ? p : new THREE.Vector3(...p))));
  const pts = curve.getSpacedPoints(segs);
  const stations = pts.map((pos, i) => {
    const r = Math.max(0.015, radiusFn(i / (pts.length - 1)));
    return { pos, rx: r, ry: r, p: 2.0 };
  });
  return spineLoft(stations, radialSegs);
}

/** 采样点周边地形极值，确保山坡建筑/基座不悬空 */
function sampleTerrainStats(groundAt, cx, cn, offsets) {
  let minY = Infinity, maxY = -Infinity;
  const centerY = groundAt(cx, -cn);
  for (const [dx, dn] of [[0, 0], ...offsets]) {
    const y = groundAt(cx + dx, -(cn + dn));
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { centerY, minY, maxY };
}

// ───────────── 1. 巨型红牛雕像（Der Bulle vom Spielberg）─────────────

/** 生成奔牛躯干、四肢、头颅、装甲肋片、金牛角与牛尾的局部几何（+Z 为跃起前进方向，基座顶 y=0） */
function buildBullAnimalGeometries() {
  const bodyParts = [];
  const accentParts = [];
  const hornParts = [];

  // 1) 主躯干脊线（从臀部经腰腹、深胸、高耸肩峰到低垂蓄力牛颈）
  bodyParts.push(spineLoft([
    { pos: [0, 10.1, -5.25], rx: 0.45, ry: 0.55, p: 2.2 },
    { pos: [0, 10.25, -4.45], rx: 1.48, ry: 1.72, p: 2.4 },
    { pos: [0, 10.05, -3.15], rx: 1.78, ry: 2.02, p: 2.5 },
    { pos: [0, 9.40, -1.35], rx: 1.46, ry: 1.72, p: 2.4 },
    { pos: [0, 9.05, 0.55], rx: 1.98, ry: 2.38, p: 2.4 },
    { pos: [0, 9.45, 2.35], rx: 2.18, ry: 2.72, p: 2.35 },
    { pos: [0.08, 9.10, 3.85], rx: 1.62, ry: 2.08, p: 2.3 },
    { pos: [0.24, 8.45, 4.95], rx: 1.24, ry: 1.48, p: 2.3 },
    { pos: [0.34, 7.95, 5.55], rx: 0.72, ry: 0.85, p: 2.2 },
  ], 22));

  // 胸前垂肉（Brisket / Dewlap）增强斗牛厚重前胸轮廓
  bodyParts.push(spineLoft([
    { pos: [0.02, 7.15, 1.35], rx: 0.48, ry: 0.42, p: 2.2 },
    { pos: [0.06, 6.95, 2.85], rx: 0.72, ry: 0.78, p: 2.3 },
    { pos: [0.18, 7.05, 4.35], rx: 0.55, ry: 0.65, p: 2.2 },
    { pos: [0.28, 7.35, 5.30], rx: 0.25, ry: 0.28, p: 2.0 },
  ], 14));

  // 2) 低首冲刺头部（略向 WSW 左侧偏转并低头顶角）
  const headGroup = new THREE.Matrix4().compose(
    new THREE.Vector3(0.36, 7.82, 5.42),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.56, 0.16, -0.05, 'YXZ')),
    new THREE.Vector3(1, 1, 1),
  );
  const headGeo = spineLoft([
    { pos: [0, 0.12, -0.55], rx: 0.92, ry: 1.05, p: 2.3 },
    { pos: [0, 0.08, 0.18], rx: 1.04, ry: 1.12, p: 2.4 },
    { pos: [0, -0.02, 0.92], rx: 0.78, ry: 0.88, p: 2.3 },
    { pos: [0, -0.10, 1.65], rx: 0.66, ry: 0.62, p: 2.5 },
    { pos: [0, -0.14, 2.12], rx: 0.52, ry: 0.44, p: 2.6 },
    { pos: [0, -0.16, 2.34], rx: 0.22, ry: 0.18, p: 2.2 },
  ], 18);
  headGeo.applyMatrix4(headGroup);
  bodyParts.push(headGeo);

  // 额顶眉骨装甲与双耳
  const brow = new THREE.BoxGeometry(1.78, 0.42, 0.95).translate(0, 0.86, 0.30).applyMatrix4(headGroup);
  bodyParts.push(brow);
  for (const side of [-1, 1]) {
    const ear = spineLoft([
      { pos: [side * 0.92, 0.42, -0.08], rx: 0.14, ry: 0.16, p: 2.1 },
      { pos: [side * 1.48, 0.34, -0.22], rx: 0.16, ry: 0.24, p: 2.2 },
      { pos: [side * 1.92, 0.25, -0.28], rx: 0.05, ry: 0.08, p: 2.0 },
    ], 10);
    ear.applyMatrix4(headGroup);
    accentParts.push(ear);

    // 3) 标志性金色双角（先向外展开，再有力向前上方挑起）
    const horn = taperedTube([
      [side * 0.60, 0.88, 0.12],
      [side * 1.52, 1.12, 0.46],
      [side * 2.28, 1.55, 1.15],
      [side * 2.22, 2.26, 2.02],
      [side * 1.72, 3.05, 2.60],
      [side * 1.24, 3.68, 2.80],
    ], t => 0.44 * (1 - 0.89 * t ** 1.15), 24, 12);
    horn.applyMatrix4(headGroup);
    hornParts.push(horn);
  }

  // 4) 跃起四肢（左前蹄前蹬，右前蹄收蓄，后双腿后蹬腾空）
  const legs = [
    // 左前腿（前伸蓄势）
    [
      { pos: [-1.42, 8.75, 2.40], rx: 0.95, ry: 1.08, p: 2.3 },
      { pos: [-1.62, 7.15, 3.55], rx: 0.64, ry: 0.72, p: 2.2 },
      { pos: [-1.48, 6.72, 5.18], rx: 0.42, ry: 0.46, p: 2.2 },
      { pos: [-1.36, 5.75, 6.28], rx: 0.30, ry: 0.33, p: 2.2 },
      { pos: [-1.30, 5.25, 6.68], rx: 0.36, ry: 0.28, p: 2.8 },
    ],
    // 右前腿（屈肘收拢在胸下）
    [
      { pos: [1.45, 8.85, 2.15], rx: 0.95, ry: 1.08, p: 2.3 },
      { pos: [1.68, 6.95, 1.45], rx: 0.62, ry: 0.70, p: 2.2 },
      { pos: [1.58, 5.52, 2.45], rx: 0.40, ry: 0.45, p: 2.2 },
      { pos: [1.50, 4.48, 1.98], rx: 0.30, ry: 0.32, p: 2.2 },
      { pos: [1.46, 4.02, 1.62], rx: 0.35, ry: 0.28, p: 2.8 },
    ],
    // 左后腿（猛力后蹬）
    [
      { pos: [-1.34, 10.05, -3.70], rx: 1.05, ry: 1.18, p: 2.3 },
      { pos: [-1.55, 8.35, -3.35], rx: 0.72, ry: 0.80, p: 2.2 },
      { pos: [-1.45, 7.05, -5.25], rx: 0.44, ry: 0.48, p: 2.2 },
      { pos: [-1.32, 5.55, -6.55], rx: 0.30, ry: 0.33, p: 2.2 },
      { pos: [-1.25, 4.95, -7.02], rx: 0.35, ry: 0.28, p: 2.8 },
    ],
    // 右后腿（高抬跃起）
    [
      { pos: [1.34, 10.20, -3.55], rx: 1.05, ry: 1.18, p: 2.3 },
      { pos: [1.58, 8.75, -2.85], rx: 0.72, ry: 0.80, p: 2.2 },
      { pos: [1.52, 7.82, -4.78], rx: 0.44, ry: 0.48, p: 2.2 },
      { pos: [1.40, 6.65, -6.12], rx: 0.30, ry: 0.33, p: 2.2 },
      { pos: [1.34, 6.15, -6.68], rx: 0.35, ry: 0.28, p: 2.8 },
    ],
  ];
  for (const leg of legs) bodyParts.push(spineLoft(leg, 14));

  // 5) 雕塑金属片层肋骨与肩峰脊棱（呼应实景奔牛的钢板肌理）
  const plateProfile = [
    [-0.14, -0.06], [0.14, -0.06], [0.18, 0.08], [-0.18, 0.08],
  ];
  for (const [zOff, rx, ry, yMid] of [
    [2.75, 2.28, 2.65, 9.55],
    [1.65, 2.15, 2.52, 9.35],
    [0.55, 2.02, 2.35, 9.15],
    [-0.55, 1.78, 2.08, 9.25],
    [-1.75, 1.56, 1.80, 9.55],
    [-3.15, 1.85, 2.08, 10.08],
  ]) {
    const arcPts = [];
    for (let s = 0; s <= 12; s++) {
      const a = THREE.MathUtils.lerp(-Math.PI * 0.68, Math.PI * 0.68, s / 12);
      arcPts.push([Math.sin(a) * rx, yMid + Math.cos(a) * ry, zOff]);
    }
    accentParts.push(sweepProfile(arcPts, plateProfile, 16, { cap: true }));
  }

  // 背脊中央流线脊刃
  accentParts.push(sweepProfile([
    [0, 11.75, -4.2],
    [0, 11.25, -1.6],
    [0, 11.65, 0.6],
    [0, 12.22, 2.4],
    [0.14, 11.25, 4.1],
  ], [[-0.18, -0.2], [0.18, -0.2], [0.09, 0.32], [-0.09, 0.32]], 18, { cap: true }));

  // 6) 凌空甩起的长尾
  bodyParts.push(taperedTube([
    [0, 11.35, -4.95],
    [0.18, 12.65, -6.15],
    [0.42, 14.05, -6.72],
    [0.58, 15.10, -6.05],
    [0.48, 15.65, -5.25],
  ], t => 0.24 * (1 - 0.68 * t) + 0.14 * Math.exp(-(((t - 0.92) / 0.08) ** 2)), 24, 10));

  return {
    bodyGeo: safeMerge(bodyParts),
    accentGeo: safeMerge(accentParts),
    hornGeo: safeMerge(hornParts),
  };
}

/**
 * 构建“Der Bulle vom Spielberg”巨型红牛雕像地标。
 * @param {THREE.Scene} scene
 * @param {(x:number, z:number)=>number} groundAt
 * @param {object} [opts]
 */
export function buildRedBullStatue(scene, groundAt = terrainGroundAt, opts = {}) {
  const [atX, atN] = opts.at ?? [-105.49, 82.94];
  const headingDeg = opts.headingDeg ?? 248; // 朝向西南偏西（WSW）
  const scale = opts.scale ?? 1;

  const sampleOffsets = [
    [-12, 0], [12, 0], [0, -12], [0, 12],
    [-9, -9], [9, -9], [-9, 9], [9, 9],
  ];
  const { centerY, minY, maxY } = sampleTerrainStats(groundAt, atX, atN, sampleOffsets);
  const baseFloor = minY - centerY - 3.6;    // 草坡基座裙边向下延伸扎入山体

  const root = new THREE.Group();
  root.name = 'spielberg-der-bulle';
  root.position.copy(V(atX, atN, centerY));
  // headingDeg: 地理顺时针方位角（0=北 +n/-z, 90=东 +x, 248=西南偏西），局部 +Z 对齐奔牛朝向
  const az = THREE.MathUtils.degToRad(headingDeg);
  root.rotation.y = Math.atan2(Math.sin(az), -Math.cos(az));
  if (scale !== 1) root.scale.setScalar(scale);

  // 材质：暗青铜/冷钢躯体 + 暖青铜肌理片层 + 亮金色牛角 + 暗玄武岩底座 + 山坡草坪 + 夜间暖光灯带
  const darkBronze = std('#56453a', { roughness: 0.35, metalness: 0.56 }, 0.44);
  const warmBronze = std('#85613f', { roughness: 0.30, metalness: 0.64 }, 0.50);
  const goldHorn = std('#ebb338', { roughness: 0.22, metalness: 0.84 }, 0.64);
  const archSteel = std('#545b65', { roughness: 0.34, metalness: 0.66 }, 0.38);
  const archTrim = std('#ca9640', { roughness: 0.26, metalness: 0.78 }, 0.52);
  const basalt = std('#55595e', { roughness: 0.88, metalness: 0.08 }, 0.22);
  const stoneCap = std('#8b8d88', { roughness: 0.78 }, 0.24);
  const grassMound = std('#6d8e4e', { roughness: 0.96 }, 0.14);
  const uplightMat = lampMat('#42382c', '#ffc966', 1.65, { roughness: 0.25 });

  // 1. 山坡草坡基座与石砌台基（向下扎根至山坡以下，向上平整托举拱架）
  const baseGroup = new THREE.Group();
  baseGroup.position.y = 0;
  const plinthBatch = meshBatch(baseGroup);

  const daisTop = Math.max(1.25, maxY - centerY + 0.95);
  const skirtH = daisTop - baseFloor;
  plinthBatch.add(
    grassMound,
    new THREE.CylinderGeometry(11.4, 15.2, skirtH, 24).translate(0, baseFloor + skirtH / 2, 0),
  );
  plinthBatch.add(
    basalt,
    new THREE.CylinderGeometry(11.6, 12.1, 1.35, 16).translate(0, daisTop - 0.55, 0),
  );
  plinthBatch.add(
    stoneCap,
    new THREE.CylinderGeometry(11.85, 11.75, 0.22, 16).translate(0, daisTop + 0.15, 0),
    new THREE.CylinderGeometry(8.2, 8.6, 0.55, 16).translate(0, daisTop + 0.48, 0),
  );

  // 拱架落脚的 4 座混凝土/玄武岩石墩
  const archFeet = [
    [-11.3, -3.2], [11.3, 3.0],
    [-10.4, 4.1], [10.6, -3.9],
  ];
  for (const [fx, fz] of archFeet) {
    plinthBatch.add(
      basalt,
      new THREE.CylinderGeometry(1.15, 1.48, daisTop + 2.2, 8).translate(fx, (daisTop + 2.2) / 2 - 1.2, fz),
    );
  }
  // 中心承托台墩与夜间洗墙地灯环
  plinthBatch.add(
    uplightMat,
    new THREE.TorusGeometry(8.35, 0.12, 8, 48).rotateX(Math.PI / 2).translate(0, daisTop + 0.78, 0),
  );
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const lx = Math.cos(a) * 9.8, lz = Math.sin(a) * 9.8;
    plinthBatch.box(basalt, lx, daisTop + 0.36, lz, 0.46, 0.24, 0.46);
    plinthBatch.box(uplightMat, lx, daisTop + 0.49, lz, 0.32, 0.05, 0.32);
  }
  plinthBatch.flush();
  root.add(baseGroup);

  // 2. 雕塑主体群（原点位于台基顶面 daisTop + 0.72）
  const sculpture = new THREE.Group();
  sculpture.position.y = daisTop + 0.72;
  root.add(sculpture);

  // 双曲拱形钢环（跨度约 23 m、顶点约 18 m，斜向交叉环绕奔牛）
  const archSection = [
    [-0.46, -0.32], [0.46, -0.32], [0.54, 0.0], [0.40, 0.34], [-0.40, 0.34], [-0.54, 0.0],
  ];
  const trimSection = [
    [-0.12, -0.36], [0.12, -0.36], [0.12, 0.38], [-0.12, 0.38],
  ];
  const arch1Pts = [
    [-11.3, -0.6, -3.2],
    [-9.8, 7.1, -1.8],
    [-5.2, 13.8, 0.1],
    [0.5, 16.1, 1.3],
    [5.8, 13.5, 2.2],
    [9.9, 6.8, 2.7],
    [11.3, -0.6, 3.0],
  ];
  const arch2Pts = [
    [-10.4, -0.6, 4.1],
    [-8.6, 6.4, 2.5],
    [-4.3, 12.8, 0.1],
    [-0.4, 15.1, -1.6],
    [4.6, 12.6, -2.7],
    [8.8, 6.1, -3.4],
    [10.6, -0.6, -3.9],
  ];

  const archGeos = [
    sweepProfile(arch1Pts, archSection, 44, {
      scaleFn: t => {
        const w = 1.0 - 0.28 * Math.sin(t * Math.PI);
        return [w, 1.05 - 0.15 * Math.sin(t * Math.PI)];
      },
    }),
    sweepProfile(arch2Pts, archSection, 44, {
      scaleFn: t => {
        const w = 0.88 - 0.22 * Math.sin(t * Math.PI);
        return [w, 0.92 - 0.12 * Math.sin(t * Math.PI)];
      },
    }),
  ];
  const trimGeos = [
    sweepProfile(arch1Pts, trimSection, 44, { scaleFn: () => [1.0, 1.12] }),
    sweepProfile(arch2Pts, trimSection, 44, { scaleFn: () => [0.9, 1.0] }),
  ];

  // 拱架与奔牛躯干之间的结构托架斜撑（使腾空雕塑力学闭合，无悬浮感）
  const struts = [
    taperedTube([[-0.15, -0.2, -0.3], [-0.25, 4.2, 0.2], [-0.15, 7.6, 0.7]], t => 0.42 * (1 - 0.35 * t), 14, 10),
    taperedTube([[0.15, -0.2, -0.8], [0.25, 4.6, -1.5], [0.1, 8.6, -2.0]], t => 0.38 * (1 - 0.35 * t), 14, 10),
    taperedTube([[-4.6, 12.6, 0.1], [-2.2, 11.4, 0.8], [-0.8, 10.1, 1.2]], t => 0.22, 10, 8),
    taperedTube([[4.2, 12.3, -2.4], [2.4, 11.2, -1.6], [0.9, 10.0, -1.0]], t => 0.22, 10, 8),
  ];
  // 拱环交叉处横向系杆
  const c1 = new THREE.CatmullRomCurve3(arch1Pts.map(p => new THREE.Vector3(...p)));
  const c2 = new THREE.CatmullRomCurve3(arch2Pts.map(p => new THREE.Vector3(...p)));
  for (const t of [0.18, 0.34, 0.50, 0.66, 0.82]) {
    struts.push(taperedTube([c1.getPointAt(t), c2.getPointAt(t)], () => 0.16, 6, 8));
  }

  const archMesh = new THREE.Mesh(safeMerge([...archGeos, ...struts]), archSteel);
  archMesh.castShadow = archMesh.receiveShadow = true;
  const archTrimMesh = new THREE.Mesh(safeMerge(trimGeos), archTrim);
  archTrimMesh.castShadow = true;
  sculpture.add(archMesh, archTrimMesh);

  // 奔牛实体几何
  const { bodyGeo, accentGeo, hornGeo } = buildBullAnimalGeometries();
  const bullBody = new THREE.Mesh(bodyGeo, darkBronze);
  const bullAccent = new THREE.Mesh(accentGeo, warmBronze);
  const bullHorns = new THREE.Mesh(hornGeo, goldHorn);
  for (const m of [bullBody, bullAccent, bullHorns]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  sculpture.add(bullBody, bullAccent, bullHorns);

  // 铭牌（位于西南偏西台基正面）
  const plaque = sign('DER BULLE VOM SPIELBERG', 5.8, 0.88, '#2b2420');
  plaque.position.set(0, daisTop + 0.56, 8.78);
  plaque.rotation.x = -0.32;
  root.add(plaque);

  scene.add(root);

  const topY = centerY + daisTop + 0.72 + 16.3;
  const worldFront = root.localToWorld(new THREE.Vector3(0, 0, 1));
  return {
    group: root,
    x: atX,
    n: atN,
    y: centerY,
    topY,
    facing: [worldFront.x - root.position.x, worldFront.z - root.position.z],
    camBuilding: {
      p: [
        atX - 14, atN - 14,
        atX + 14, atN - 14,
        atX + 14, atN + 14,
        atX - 14, atN + 14,
      ],
      m: 0,
      h: topY,
    },
    landmark: {
      name: '红牛巨型雕像',
      nameEn: 'Der Bulle vom Spielberg',
      at: [atX, atN, topY + 3.5],
      targetY: centerY + 10.5,
      view: [-38, 18, 42],
    },
  };
}

// ───────────── 2. Voestalpine Wing & Welcome Center ─────────────

/**
 * 构建 F1 流线型翼片截面（局部 X = 翼弦前缘->后缘，局部 Y = 厚度方向，闭合逆时针轮廓）。
 * 翼型自带上扬外倾拱度（camber），模拟 F1 尾翼主翼与 DRS 襟翼。
 */
function f1WingAirfoilProfile(chord, thick, camber = 0.09) {
  const pts = [];
  const N = 10;
  // 上表面（从后缘 -> 前缘，使轮廓在 (x, y) 平面逆时针绕行）
  for (let i = N; i >= 0; i--) {
    const u = i / N;
    const x = (u - 0.5) * chord;
    const yt = thick * (1.45 * Math.sqrt(Math.max(0, u)) * (1 - u * 0.78) + 0.08 * (1 - u));
    const yc = camber * chord * 4 * u * (1 - u);
    pts.push([x, yc + yt]);
  }
  // 下表面（从前缘略靠后 -> 后缘）
  for (let i = 1; i < N; i++) {
    const u = i / N;
    const x = (u - 0.5) * chord;
    const yt = thick * 0.65 * Math.sqrt(Math.max(0, u)) * (1 - u * 0.85);
    const yc = camber * chord * 4 * u * (1 - u);
    pts.push([x, yc - yt]);
  }
  return pts;
}

/** 从 Start-Ziel 主看台 OSM 多边形或默认实测坐标解析 Wing 局部坐标系 */
function resolveWingFrame(opts = {}) {
  if (opts.anchor && opts.along && opts.south) {
    return {
      anchor: opts.anchor,
      along: opts.along,
      south: opts.south,
      span: opts.span ?? 94,
      depth: opts.depth ?? 20,
    };
  }
  const poly = opts.polygon;
  if (Array.isArray(poly) && poly.length >= 17) {
    const [ax, an] = poly[1];
    const [bx, bn] = poly[5];
    const len = Math.hypot(bx - ax, bn - an) || 1;
    const along = [(bx - ax) / len, (bn - an) / len];
    const south = [along[1], -along[0]];
    const proj = poly.map(([x, n]) => [
      (x - ax) * along[0] + (n - an) * along[1],
      (x - ax) * south[0] + (n - an) * south[1],
    ]);
    const wingPts = proj.filter(([, d]) => d > 22);
    if (wingPts.length >= 3) {
      const uMin = Math.min(...wingPts.map(([u]) => u));
      const uMax = Math.max(...wingPts.map(([u]) => u));
      const dMax = Math.max(...wingPts.map(([, d]) => d));
      const uMid = (uMin + uMax) * 0.5;
      const rearDepth = 16.5;
      return {
        anchor: [ax + along[0] * uMid + south[0] * rearDepth, an + along[1] * uMid + south[1] * rearDepth],
        along,
        south,
        span: opts.span ?? Math.min(98, Math.max(88, (uMax - uMin) * 0.80)),
        depth: opts.depth ?? Math.max(18, dMax - rearDepth),
      };
    }
  }
  // 来自 OSM way 312030921 (Start/Ziel Tribüne) 实测主轴与中部凸起翼段 [141.8,-340.8]..[256.1,-309.8]
  const along = [0.9648, 0.2631];     // 西 -> 东沿主看台方向
  const south = [0.2631, -0.9648];    // 垂直主看台向南（面向 Red-Bull-Ring-Straße）
  const anchor = [195.90, -313.76];   // 看台后缘中心点（u = 132.5 m, south_depth = 16.5 m）
  return {
    anchor,
    along,
    south,
    span: opts.span ?? 94,
    depth: opts.depth ?? 20.0,
  };
}

/**
 * 构建 Voestalpine Wing & Welcome Center 地标建筑。
 * 局部坐标约定：+X = 沿看台向东，+Y = 向上，+Z = 向南伸出（背离赛道朝入口广场）。
 * @param {THREE.Scene} scene
 * @param {(x:number, z:number)=>number} groundAt
 * @param {object} [opts]
 */
export function buildVoestalpineWing(scene, groundAt = terrainGroundAt, opts = {}) {
  const { anchor, along, south, span, depth } = resolveWingFrame(opts);
  const [ax, an] = anchor;
  const xAxis = new THREE.Vector3(along[0], 0, -along[1]).normalize();
  const zAxis = new THREE.Vector3(south[0], 0, -south[1]).normalize();
  const halfSpan = span / 2; // ~47 m（含两侧端板约 96 m）

  // 采样区域地形高度，确保广场与建筑基础完全接地不悬空
  const footprintSamples = [];
  for (const fx of [-48, -24, 0, 24, 48]) {
    for (const fz of [0, 12, 24]) {
      footprintSamples.push([fx * along[0] + fz * south[0], fx * along[1] + fz * south[1]]);
    }
  }
  const { centerY, minY, maxY } = sampleTerrainStats(groundAt, ax, an, footprintSamples);
  const floorOffset = Math.max(0.32, maxY - centerY + 0.18);
  const skirtBottom = minY - centerY - 2.6;

  const root = new THREE.Group();
  root.name = 'spielberg-voestalpine-wing';
  root.position.copy(V(ax, an, centerY));
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, UP, zAxis));

  const building = new THREE.Group();
  building.position.y = floorOffset;
  root.add(building);

  // 材质：亮银金属翼面、钛灰端板、深碳钢框架、Welcome Center 玻璃、二层媒体中心发光幕墙
  const wingSilver = std('#d6dce3', { roughness: 0.25, metalness: 0.74 }, 0.36);
  const endplateMetal = std('#b3bac3', { roughness: 0.28, metalness: 0.68 }, 0.32);
  const darkSteel = std('#252a31', { roughness: 0.45, metalness: 0.56 }, 0.22);
  const soffitSteel = std('#3b424c', { roughness: 0.50, metalness: 0.45 }, 0.26);
  const plazaStone = std('#c6cacf', { roughness: 0.86 }, 0.22);
  const plazaAccent = std('#4c535c', { roughness: 0.82 }, 0.20);
  const redAccent = std('#c9182b', { roughness: 0.48 }, 0.45);
  const lowerGlass = lampMat('#496b80', '#ffd99e', 1.40, { roughness: 0.14, metalness: 0.52 });
  const mediaGlass = lampMat('#375a74', '#ffe8bd', 1.72, { roughness: 0.12, metalness: 0.60 });
  const ledStrip = lampMat('#eef6ff', '#fff0ce', 1.85, { roughness: 0.22 });

  const batch = meshBatch(building);

  // ── 1. Welcome Center 入口广场与建筑基础裙座 ──
  const plazaPts = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const x = THREE.MathUtils.lerp(-halfSpan - 5, halfSpan + 5, t);
    const z = 21.5 + 8.5 * Math.cos((t - 0.5) * Math.PI);
    plazaPts.push([x, z]);
  }
  plazaPts.push([halfSpan + 5, 0], [-halfSpan - 5, 0]);
  const plazaShape = new THREE.Shape(plazaPts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const skirtH = -skirtBottom + floorOffset + 0.02;
  const plazaGeo = new THREE.ExtrudeGeometry(plazaShape, { depth: skirtH, bevelEnabled: false })
    .rotateX(-Math.PI / 2)
    .translate(0, -skirtH + 0.02, 0);
  batch.add(plazaStone, plazaGeo);

  // 入口广场辐射状深色铺装纹路与迎宾台阶
  for (const ang of [-0.45, -0.22, 0, 0.22, 0.45]) {
    const stripe = new THREE.BoxGeometry(0.45, 0.04, 10.5)
      .rotateY(ang)
      .translate(Math.sin(ang) * 5.2, 0.03, 21.8 + Math.cos(ang) * 4.2);
    batch.add(plazaAccent, stripe);
  }
  // 广场南缘矮灯柱
  for (let i = -3; i <= 3; i++) {
    const bx = i * 11.5;
    const bz = 21.2 + 8.2 * Math.cos((i / 4) * 1.15);
    batch.box(darkSteel, bx, 0.45, bz, 0.22, 0.90, 0.22);
    batch.box(ledStrip, bx, 0.92, bz, 0.24, 0.08, 0.24);
  }

  // ── 2. 一层 Welcome Center 玻璃展厅（弧形退台幕墙 + 入口雨篷）与二层媒体中心发光幕墙 ──
  const bowZ = (x, peak, edge) => {
    const u = Math.min(1, Math.abs(x) / halfSpan);
    return THREE.MathUtils.lerp(peak, edge, u * u);
  };
  const buildCurvedCurtainWall = (mat, zPeak, zEdge, yBot, yTop, stepCount = 22) => {
    const pos = [], uvs = [], idx = [];
    for (let i = 0; i <= stepCount; i++) {
      const x = THREE.MathUtils.lerp(-halfSpan + 1.4, halfSpan - 1.4, i / stepCount);
      const z = bowZ(x, zPeak, zEdge);
      pos.push(x, yBot, z, x, yTop, z);
      uvs.push(i / stepCount, 0, i / stepCount, 1);
      if (i > 0) {
        const q = i * 2;
        idx.push(q - 2, q, q - 1, q - 1, q, q + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    batch.add(mat, g);
  };

  // 后部实体核心墙体（连接 Start-Ziel 看台后侧）
  batch.box(darkSteel, 0, 5.4, 4.6, span - 1.6, 10.8, 9.2);

  // 一层 Welcome Center 展厅玻璃幕墙 (y = 0..5.1 m) + 竖向钢立柱 + 入口门廊雨篷
  buildCurvedCurtainWall(lowerGlass, 17.4, 9.4, 0.05, 5.15, 24);
  for (let i = 0; i <= 18; i++) {
    const x = THREE.MathUtils.lerp(-halfSpan + 2.0, halfSpan - 2.0, i / 18);
    const z = bowZ(x, 17.48, 9.48);
    batch.box(darkSteel, x, 2.6, z, 0.20, 5.2, 0.28);
  }
  // 一层入口红白主门廊雨篷
  batch.box(darkSteel, 0, 4.35, 18.8, 19.5, 0.34, 3.8);
  batch.box(redAccent, 0, 4.56, 20.6, 19.5, 0.14, 0.18);
  batch.box(ledStrip, 0, 4.16, 19.8, 17.5, 0.06, 0.16);
  for (const sx of [-8.2, 8.2]) {
    batch.box(darkSteel, sx, 2.15, 20.3, 0.32, 4.3, 0.32);
  }

  // 二层悬挑楼板 + 媒体中心发光玻璃幕墙 (y = 5.35..10.6 m)
  const deckShape = new THREE.Shape();
  deckShape.moveTo(-halfSpan + 0.6, 0);
  deckShape.lineTo(halfSpan - 0.6, 0);
  for (let i = 20; i >= 0; i--) {
    const x = THREE.MathUtils.lerp(-halfSpan + 0.6, halfSpan - 0.6, i / 20);
    deckShape.lineTo(x, -bowZ(x, 19.4, 11.2));
  }
  deckShape.closePath();
  batch.add(
    soffitSteel,
    new THREE.ExtrudeGeometry(deckShape, { depth: 0.48, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, 5.12, 0),
  );
  batch.add(
    soffitSteel,
    new THREE.ExtrudeGeometry(deckShape, { depth: 0.42, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, 10.55, 0),
  );

  buildCurvedCurtainWall(mediaGlass, 18.8, 10.6, 5.55, 10.58, 24);
  // 二层立面斜向/竖向金属格栅与发光横楣
  for (let i = 0; i <= 24; i++) {
    const x = THREE.MathUtils.lerp(-halfSpan + 1.5, halfSpan - 1.5, i / 24);
    const z = bowZ(x, 18.90, 10.70);
    batch.box(wingSilver, x, 8.08, z, 0.15, 5.05, 0.24);
  }
  // 弧形二层灯带檐口
  for (let i = 0; i < 20; i++) {
    const x0 = THREE.MathUtils.lerp(-halfSpan + 1.4, halfSpan - 1.4, i / 20);
    const x1 = THREE.MathUtils.lerp(-halfSpan + 1.4, halfSpan - 1.4, (i + 1) / 20);
    batch.beam(ledStrip, new THREE.Vector3(x0, 5.28, bowZ(x0, 19.3, 11.1)), new THREE.Vector3(x1, 5.28, bowZ(x1, 19.3, 11.1)), 0.12);
    batch.beam(wingSilver, new THREE.Vector3(x0, 8.08, bowZ(x0, 18.95, 10.75)), new THREE.Vector3(x1, 8.08, bowZ(x1, 18.95, 10.75)), 0.14);
  }

  // 支撑挑出翼面的外倾 V 形钢柱
  for (const sx of [-32, -16, 16, 32]) {
    const zFoot = bowZ(sx, 17.5, 9.6) + 1.3;
    const zTop = bowZ(sx, 19.2, 11.0) + 0.6;
    batch.beam(wingSilver, new THREE.Vector3(sx, 0.02, zFoot), new THREE.Vector3(sx - Math.sign(sx) * 1.4, 5.22, zTop), 0.34);
    batch.beam(wingSilver, new THREE.Vector3(sx, 0.02, zFoot), new THREE.Vector3(sx + Math.sign(sx) * 1.4, 10.75, zTop - 0.5), 0.30);
  }

  // ── 3. 两片式上扬银色金属 F1 空气动力学主翼与襟翼 (y = 10.9..17.8 m) ──
  // 扫掠截面沿展向 X 布置：将二维翼型旋转映射到全局 (Z 弦向, Y 高度)，翼尖精准契合外倾端板内壁
  const endTilt = 0.19;
  const buildAirfoilPlane = (chordFn, thickFn, camber, yBaseFn, zLeadFn, pitchRad, segs = 26) => {
    const profBase = f1WingAirfoilProfile(1, 1, camber);
    const cp = Math.cos(pitchRad), sp = Math.sin(pitchRad);
    const pos = [], uvs = [], idx = [];
    const K = profBase.length;
    for (let m = 0; m <= segs; m++) {
      const f = m / segs;
      const u = Math.abs(f * 2 - 1);
      const chord = chordFn(u);
      const thick = thickFn(u);
      const zMid = zLeadFn(u) + chord * 0.5;
      const yMid = yBaseFn(u);
      const tipHalf = halfSpan - 1.15 + yMid * Math.sin(endTilt);
      const x = THREE.MathUtils.lerp(-tipHalf, tipHalf, f);
      for (let k = 0; k < K; k++) {
        const lx = profBase[k][0] * chord;
        const ly = profBase[k][1] * thick;
        // 正迎角 pitchRad：前缘 (-lx) 略低、后缘 (+lx) 上扬
        const rz = lx * cp - ly * sp;
        const ry = lx * sp + ly * cp;
        pos.push(x, yMid + ry, zMid + rz);
        uvs.push(f, k / K);
      }
    }
    for (let m = 0; m < segs; m++) {
      for (let k = 0; k < K; k++) {
        const a = m * K + k;
        const b = m * K + ((k + 1) % K);
        const c = a + K;
        const d = b + K;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };

  // 下片主翼：覆盖屋面并优雅上扬 (y ≈ 11.2 -> 14.3 m)
  const lowerWingGeo = buildAirfoilPlane(
    u => THREE.MathUtils.lerp(17.2, 11.4, u * u),
    u => THREE.MathUtils.lerp(1.45, 1.02, u),
    0.08,
    u => 12.1 + 0.55 * (1 - u * u),
    u => THREE.MathUtils.lerp(1.6, 2.2, u * u),
    0.16,
  );
  batch.add(wingSilver, lowerWingGeo);

  // 上片 DRS 襟翼：位于主翼后上方形成明显风道缝隙，大迎角上扬至 ~17.6 m
  const upperWingGeo = buildAirfoilPlane(
    u => THREE.MathUtils.lerp(9.6, 6.8, u * u),
    u => THREE.MathUtils.lerp(1.02, 0.72, u),
    0.10,
    u => 15.1 + 0.65 * (1 - u * u),
    u => THREE.MathUtils.lerp(11.4, 7.6, u * u),
    0.34,
  );
  batch.add(wingSilver, upperWingGeo);

  // 翼片下方结构肋架与夜间灯带（前缘/缝隙/后缘光带）
  for (let i = -4; i <= 4; i++) {
    const rx = i * 10.2;
    const u = Math.abs(rx) / halfSpan;
    const zSlot = THREE.MathUtils.lerp(12.2, 8.2, u * u);
    batch.beam(darkSteel, new THREE.Vector3(rx, 10.7, zSlot - 2.6), new THREE.Vector3(rx, 12.6, zSlot - 0.4), 0.24);
    batch.beam(darkSteel, new THREE.Vector3(rx, 12.9, zSlot + 0.8), new THREE.Vector3(rx, 14.9, zSlot + 2.2), 0.20);
  }
  // 中心“鹅颈”支撑背鳍（F1 尾翼特征）
  const spineShape = new THREE.Shape([
    [1.8, 10.6], [14.5, 10.6], [19.2, 15.8], [17.8, 17.1], [8.5, 13.6], [1.8, 11.4],
  ].map(([z, y]) => new THREE.Vector2(z, y)));
  const spineGeo = new THREE.ExtrudeGeometry(spineShape, { depth: 0.72, bevelEnabled: false })
    .rotateY(-Math.PI / 2)
    .translate(0.36, 0, 0);
  batch.add(darkSteel, spineGeo);

  for (let i = 0; i < 20; i++) {
    const f0 = i / 20, f1 = (i + 1) / 20;
    const u0 = Math.abs(f0 * 2 - 1), u1 = Math.abs(f1 * 2 - 1);
    const y0 = 16.9 + 0.65 * (1 - u0 * u0);
    const y1 = 16.9 + 0.65 * (1 - u1 * u1);
    const span0 = halfSpan - 1.15 + y0 * Math.sin(endTilt);
    const span1 = halfSpan - 1.15 + y1 * Math.sin(endTilt);
    const x0 = THREE.MathUtils.lerp(-span0, span0, f0);
    const x1 = THREE.MathUtils.lerp(-span1, span1, f1);
    const z0 = THREE.MathUtils.lerp(20.1, 13.7, u0 * u0);
    const z1 = THREE.MathUtils.lerp(20.1, 13.7, u1 * u1);
    batch.beam(ledStrip, new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1), 0.14);
  }

  // ── 4. 两侧斜倾 F1 尾翼端板（外倾 11° + 气动倒角与百叶窗切槽）──
  const endplateShape = new THREE.Shape([
    [0.0, 0.0],
    [13.4, 0.0],
    [14.8, 4.8],
    [18.2, 10.8],
    [18.8, 17.6],
    [12.8, 17.8],
    [6.4, 15.2],
    [1.2, 11.6],
    [0.0, 6.2],
  ].map(([z, y]) => new THREE.Vector2(z, y)));

  for (const side of [-1, 1]) {
    const pivotX = side * (halfSpan - 1.2);
    const mountPlate = geo => geo.rotateZ(-side * endTilt).translate(pivotX, 0, 0.4);
    const plate = new THREE.ExtrudeGeometry(endplateShape, {
      depth: 1.05,
      bevelEnabled: true,
      bevelSize: 0.16,
      bevelThickness: 0.14,
      bevelSegments: 2,
    })
      .rotateY(-Math.PI / 2)
      .translate(0.525, 0, 0);
    batch.add(endplateMetal, mountPlate(plate));

    // 端板后缘发光边条与气动百叶窗装饰条（与端板同轴斜倾）
    const ledBar = new THREE.BoxGeometry(0.18, 12.0, 0.22)
      .rotateX(-0.24)
      .translate(side * 0.56, 11.1, 16.9);
    batch.add(ledStrip, mountPlate(ledBar));

    for (let l = 0; l < 4; l++) {
      const slot = new THREE.BoxGeometry(1.42, 0.22, 3.4)
        .rotateX(0.32)
        .translate(0, 12.2 + l * 0.95, 13.4 + l * 0.35);
      batch.add(darkSteel, mountPlate(slot));
    }
  }

  batch.flush();

  // Welcome Center 入口标牌与双侧端板标识
  const centerSign = sign('VOESTALPINE WING · WELCOME CENTER', 14.8, 0.96, '#15222f');
  centerSign.position.set(0, 4.92, 20.72);
  building.add(centerSign);

  for (const side of [-1, 1]) {
    const wingBadge = sign('voestalpine wing', 7.4, 1.12, '#1d2732');
    const localPos = new THREE.Vector3(side * 0.72, 11.8, 9.8).applyAxisAngle(new THREE.Vector3(0, 0, 1), -side * endTilt);
    wingBadge.position.set(side * (halfSpan - 1.2) + localPos.x, localPos.y, 0.4 + localPos.z);
    wingBadge.rotation.order = 'ZYX';
    wingBadge.rotation.y = side * (Math.PI / 2);
    wingBadge.rotation.z = -side * endTilt;
    building.add(wingBadge);
  }

  scene.add(root);

  const worldCenter = root.localToWorld(new THREE.Vector3(0, 0, depth * 0.55));
  const corners = [
    [-halfSpan, 0], [halfSpan, 0], [halfSpan, depth], [-halfSpan, depth],
  ].map(([lx, lz]) => {
    const wp = root.localToWorld(new THREE.Vector3(lx, 0, lz));
    return [wp.x, -wp.z];
  }).flat();

  return {
    group: root,
    x: worldCenter.x,
    n: -worldCenter.z,
    y: centerY,
    topY: centerY + floorOffset + 17.8,
    camBuildings: [{ p: corners, m: 0, h: centerY + floorOffset + 17.8 }],
    landmark: {
      name: 'Voestalpine 翼楼与迎宾中心',
      nameEn: 'Voestalpine Wing & Welcome Center',
      at: [worldCenter.x, -worldCenter.z, centerY + floorOffset + 19.5],
      targetY: centerY + 8.5,
      view: [-34, 24, 74],
    },
  };
}

/**
 * 统一构建 Red Bull Ring 两大核心地标（巨型红牛雕像 + Voestalpine Wing）。
 * @param {THREE.Scene} scene
 * @param {(x:number, z:number)=>number | object} [groundOrMap]
 * @param {object} [map]
 */
export function buildSpielbergLandmarks(scene, groundOrMap = terrainGroundAt, map = {}) {
  const getGround = typeof groundOrMap === 'function' ? groundOrMap : terrainGroundAt;
  const mapData = typeof groundOrMap === 'function' ? map : (groundOrMap ?? {});
  const bullAt = mapData.landmarks?.bull ?? mapData.bull ?? [-105.49, 82.94];
  const bull = buildRedBullStatue(scene, getGround, { at: bullAt });
  const wingOpts = {
    polygon: mapData.stands?.['312030921']?.p,
    ...(mapData.landmarks?.wing ?? {}),
  };
  const wing = buildVoestalpineWing(scene, getGround, wingOpts);
  return {
    bull,
    wing,
    camBuildings: [bull.camBuilding, ...wing.camBuildings],
    landmarks: [bull.landmark],
  };
}
