// 新加坡看台的放置与建模。
// 位置：每个看台“在哪个弯道 / 哪两个弯道之间、行驶方向的哪一侧”取自官网各看台页面与官方 Circuit Park Map
// （singaporegp.sg/event-info/circuit-park-map，图上各看台红色标记所在的路段与一侧；该图“不按比例绘制”）。
// 官方没有公布的看台长度、进深、高度、座位数：按常见临时看台量级给出示意体量（阶梯状座席块），界面上注明“示意”；
// 座位按常规看台尺寸（座距 0.55 m、排距 0.85 m）排布，径向过道和出入口为示意。
// 造型：沿赛道曲线整体扫掠——每一排座席是一条与赛道平行的弧，后墙、端面连续，弯道处的看台是圆滑的弧形而不是拼接的直条。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TIER } from '../../engine/palette.js';
import { std, floodlit, lampMat } from '../../engine/util.js';
import { ROW_D, PITCH, seatGeometry, seatMatrix, seatColor } from '../../engine/seatkit.js';
import { buildHospitalityStand } from '../../kits/stand-catalog-kit.js';
import { meshBatch } from '../../kits/mesh-kit.js';
import { SG_STANDS } from './stands-data.js';

const FRONT = 11;   // 看台前沿离赛道中心线的距离：路面半宽 6.5 + 护墙与防护网约 2 + 通道
const BLOCK = 28;
const SG_ROW_D = 0.74;
const SG_PITCH = 0.50;
const AISLE_W = 2 * PITCH;
const ENTRY_W = 2.8;
const ENTRY_ROWS = 3;

const inPoly = (x, n, p) => {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if ((p[i + 1] > n) !== (p[j + 1] > n) && x < ((p[j] - p[i]) * (n - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
  }
  return c;
};

function arcLength(at, last, depth) {
  const dist = [0];
  let prev = at(0, depth, 0);
  for (let j = 1; j <= last; j++) {
    const point = at(j, depth, 0);
    dist.push(dist[j - 1] + point.distanceTo(prev));
    prev = point;
  }
  return {
    total: dist[last],
    uAt(distance) {
      let lo = 0, hi = last;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (dist[mid] <= distance) lo = mid; else hi = mid;
      }
      return lo + (distance - dist[lo]) / Math.max(1e-6, dist[hi] - dist[lo]);
    },
    distanceAt(u) {
      const j = Math.min(Math.floor(u), last - 1);
      return THREE.MathUtils.lerp(dist[j], dist[j + 1], u - j);
    },
  };
}

function aisleLayout(arc) {
  const blocks = Math.max(2, Math.round((arc.total + AISLE_W) / (BLOCK * SG_PITCH + AISLE_W)));
  const blockWidth = (arc.total - (blocks - 1) * AISLE_W) / blocks;
  if (blockWidth < SG_PITCH) return [];
  const entryHalfWidth = Math.min(ENTRY_W / 2, (blockWidth + AISLE_W) / 3);
  return Array.from({ length: blocks - 1 }, (_, j) => {
    const center = (j + 1) * (blockWidth + AISLE_W) - AISLE_W / 2;
    return [-entryHalfWidth, -AISLE_W / 2, AISLE_W / 2, entryHalfWidth].map(d => arc.uAt(center + d));
  });
}

function rowSections(aisles, last, entry) {
  const sections = [];
  let start = 0;
  for (const [wideL, left, right, wideR] of aisles) {
    const a = entry ? wideL : left, b = entry ? wideR : right;
    sections.push({ a: start, b: a, kind: 'seat' });
    sections.push({ a, b, kind: entry ? 'entry' : 'aisle' });
    start = b;
  }
  sections.push({ a: start, b: last, kind: 'seat' });
  return sections;
}

function makeDeck(at, rows, front, backHeight, lowerLanding, backOpenings) {
  const pos = [], faces = [[], [], []], rowQuads = [], rails = [];
  const quad = (a, b, c, d, material) => {
    const start = pos.length / 3;
    for (const { x, y, z } of [a, b, c, d]) pos.push(x, y, z);
    faces[material].push(start, start + 1, start + 2, start, start + 2, start + 3);
  };
  const flank = (u, d0, d1, bottom, top, material) => {
    quad(at(u, d0, bottom), at(u, d1, bottom), at(u, d1, top), at(u, d0, top), material);
  };
  const across = (a, b, draw) => {
    for (let u = a; u < b - 1e-6;) {
      const v = Math.min(b, Math.floor(u) + 1);
      draw(u, v);
      u = v;
    }
  };
  const riser = (a, b, d, low, high, material) => {
    across(a, b, (u, v) => quad(at(u, d, low), at(u, d, high), at(v, d, high), at(v, d, low), material));
  };
  const tread = (a, b, d0, d1, y, material) => {
    across(a, b, (u, v) => quad(at(u, d0, y), at(u, d1, y), at(v, d1, y), at(v, d0, y), material));
  };
  const lastRow = rows.at(-1);
  const last = lastRow.sections.at(-1).b;
  const rail = (a, b, depth, base, height, postSpacing) => {
    if (a >= b) return;
    for (const y of [base + height * 0.48, base + height]) {
      across(a, b, (u, v) => rails.push([at(u, depth, y), at(v, depth, y)]));
    }
    const arc = arcLength(at, last, depth);
    const start = arc.distanceAt(a), end = arc.distanceAt(b);
    const count = Math.max(1, Math.ceil((end - start) / postSpacing));
    for (let j = 0; j <= count; j++) {
      const u = j === 0 ? a : j === count ? b : arc.uAt(THREE.MathUtils.lerp(start, end, j / count));
      rails.push([at(u, depth, base), at(u, depth, base + height)]);
    }
  };
  const entryStart = rows.findIndex(row => row.sections.some(section => section.kind === 'entry'));
  const entryEnd = entryStart + ENTRY_ROWS - 1;
  const entryFloor = rows[entryStart - 1]?.y;

  for (const [r, row] of rows.entries()) {
    const d0 = front + r * SG_ROW_D, d1 = d0 + SG_ROW_D;
    const prevY = rows[r - 1]?.y ?? lowerLanding;
    const rowFaces = [];
    for (const { a, b, kind } of row.sections) {
      if (b <= a) continue;
      if (kind === 'entry') {
        // 左、右、高侧共用同一墙顶标高，低侧朝过道开口。
        const wallTop = rows[entryEnd].y + 0.96;
        const thickness = (b - a) * 0.07;
        const left = a + thickness, right = b - thickness;
        const lastEntryRow = r === entryEnd;
        const rear = lastEntryRow ? d1 - 0.02 : d1;
        const openingEnd = lastEntryRow ? rear - 0.2 : rear;
        tread(left, right, d0, openingEnd, entryFloor, 2);
        for (const [outside, inside] of [[a, left], [b, right]]) {
          const from = Math.min(outside, inside), to = Math.max(outside, inside);
          tread(from, to, d0, rear, wallTop, 1);
          flank(outside, d0, rear, row.y, wallTop, 1);
          flank(inside, d0, openingEnd, entryFloor, wallTop, 1);
          if (r === entryStart) riser(from, to, d0, entryFloor, wallTop, 1);
        }
        if (lastEntryRow) {
          riser(left, right, openingEnd, entryFloor, row.y - 0.16, 2);
          riser(left, right, openingEnd, row.y - 0.16, wallTop, 1);
          tread(left, right, openingEnd, rear, wallTop, 1);
          riser(a, b, rear, row.y, wallTop, 1);
        }
        continue;
      }
      const material = kind === 'seat' ? 0 : 1;
      const steps = kind === 'aisle' ? 3 : 1;
      for (let step = 0; step < steps; step++) {
        const f0 = step / steps, f1 = (step + 1) / steps;
        const start = THREE.MathUtils.lerp(d0, d1, f0), end = THREE.MathUtils.lerp(d0, d1, f1);
        const y = THREE.MathUtils.lerp(prevY, row.y, f1);
        const below = THREE.MathUtils.lerp(prevY, row.y, f0);
        across(a, b, (u, v) => {
          const q = [at(u, start, y), at(u, end, y), at(v, end, y), at(v, start, y)];
          quad(...q, material);
          if (material === 0) rowFaces.push(q);
          quad(at(u, start, below), q[0], q[3], at(v, start, below), material);
          if (r === 0 && step === 0 && lowerLanding > 0) quad(at(u, start, 0), at(u, start, lowerLanding), at(v, start, lowerLanding), at(v, start, 0), 0);
          if (r === rows.length - 1 && step === steps - 1) {
            const height = backOpenings.has(a) ? row.y : backHeight;
            quad(at(u, end, 0), at(v, end, 0), at(v, end, height), at(u, end, height), material);
            if (height > row.y) {
              tread(u, v, end - 0.09, end, height, material);
              riser(u, v, end - 0.09, row.y, height, material);
            }
          }
        });
        if (y < row.y) {
          flank(a, start, end, y, row.y, 1);
          flank(b, start, end, y, row.y, 1);
        }
      }
    }
    flank(0, d0, d1, 0, row.y, 0);
    flank(row.sections.at(-1).b, d0, d1, 0, row.y, 0);
    rowQuads.push(rowFaces);
  }

  const rear = front + rows.length * SG_ROW_D - 0.045;
  let startOfRail = 0;
  for (const { a, b } of lastRow.sections) {
    if (!backOpenings.has(a)) continue;
    rail(startOfRail, a, rear, backHeight, 0.92, 2.4);
    startOfRail = b;
  }
  rail(startOfRail, last, rear, backHeight, 0.92, 2.4);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(faces.flat());
  let start = 0;
  faces.forEach((indices, material) => { geometry.addGroup(start, indices.length, material); start += indices.length; });
  geometry.computeVertexNormals();
  return { geometry, rowQuads, rails };
}

/**
 * @param track  buildTrack 的返回值
 * @param data   { turns: TURNS, buildings: [{p, h}], water: [{p}], deckUndersideAt, pitFace: { n0, n1 } 维修楼立面沿 n 的范围 }
 *               用来避开已有建筑与水面，并在高架桥下压低看台
 */
export function buildSGStands(scene, track, { turns, buildings, water, deckUndersideAt, pitFace, pitPoly }) {
  const N = track.N;
  const mPerPt = track.total / N;
  const turnIdx = (n) => { const [, x, y] = turns.find((t) => t[0] === n); return track.nearest(x, -y); };
  const fwd = (a, b) => (b - a + N) % N; // 沿行驶方向从 a 到 b 的点数
  const anchorIndex = (at) => {
    if (at.pitFace != null) { // 沿维修楼立面（车库段）的位置：0 = 入口端，1 = 出口端；Pit / Super Pit 看台“正对车库”
      const n = pitFace.n0 + at.pitFace * (pitFace.n1 - pitFace.n0);
      return track.nearest(track.pts[0].x, -n);
    }
    if (at.turn) return turnIdx(at.turn);
    if (at.between) { const a = turnIdx(at.between[0]), b = turnIdx(at.between[1]); return (a + Math.round(fwd(a, b) * (at.t ?? 0.5))) % N; }
    const a = turnIdx(19), b = turnIdx(1); // 起终点直道：19 号弯出弯 → 1 号弯入弯
    return (a + Math.round(fwd(a, b) * at.pit)) % N;
  };
  const solids = buildings.filter((b) => b.h > 2);
  const ptsOf = (i, L) => { const half = Math.max(2, Math.round(L / 2 / mPerPt)), ks = []; for (let t = -half; t <= half; t++) ks.push((i + t + N) % N); return ks; };

  /** 沿赛道扫掠足迹上的采样点：返回 [与建筑 / 水面重叠数, 在高架桥下的点数] */
  const probe = (i, side, L, D, shiftPts, frontOffset) => {
    const ks = ptsOf((i + shiftPts + N) % N, L);
    let bad = 0, under = 0, total = 0;
    for (let j = 0; j < ks.length; j += Math.max(1, Math.floor(ks.length / 7))) {
      const P = track.pts[ks[j]], nor = track.nor[ks[j]];
      for (let d = frontOffset; d <= frontOffset + D; d += D / 3) {
        const x = P.x + nor.x * side * d, n = -(P.z + nor.z * side * d);
        total++;
        if (solids.some((b) => inPoly(x, n, b.p)) || water.some((w) => inPoly(x, n, w.p))) bad++;
        const ceiling = deckUndersideAt(x, n);
        if (ceiling < 2.7) bad += 3;
        else if (Number.isFinite(ceiling)) under++;
      }
    }
    return [bad, under, total];
  };

  const seatGeo = seatGeometry();
  const seatMat = floodlit(new THREE.MeshStandardMaterial({ roughness: 0.55 }), 0.58);
  const stairMat = std('#bac0c8', { roughness: 0.85, side: THREE.DoubleSide }, 0.34);
  const entryMat = std('#22262d', { roughness: 0.92, side: THREE.DoubleSide }, 0.18);
  const railGeo = new THREE.BoxGeometry(1, 1, 1);
  const railMat = std('#c6ccd3', { roughness: 0.55, metalness: 0.35 }, 0.36);
  const railUp = new THREE.Vector3(0, 1, 0);
  const stands = [], hitboxes = [], byId = {}, bodyMat = new Map();
  const matFor = (color) => { if (!bodyMat.has(color)) bodyMat.set(color, std(color, { roughness: 0.7, side: THREE.DoubleSide }, 0.3)); return bodyMat.get(color); };
  const tri = (ray, a, b, c, tmp) => ray.intersectTriangle(a, b, c, false, tmp);

  for (const spec of SG_STANDS) {
    const [L, D0, H0] = spec.size;
    const parent = spec.behind && byId[spec.behind];
    const frontOffset = parent?.frontOffset ?? spec.frontOffset ?? FRONT;
    let i = parent ? parent.i : anchorIndex(spec.at);
    // 每个看台在官方位置附近（沿赛道 ±60 m）挑一个不压建筑、不入水的位置；没写明方向的看台两侧都试，优先赛道外侧；
    // 除了官网写明“在桥下”的 Bayfront，其余尽量避开高架桥的投影
    let side = spec.side === 'left' ? 1 : spec.side === 'right' ? -1 : 0, shift = 0;
    if (parent) side = parent.side;
    else {
      const sides = side ? [side] : [track.curv[i] < 0 ? 1 : -1, track.curv[i] < 0 ? -1 : 1]; // 曲率 < 0 为右弯，外侧在左
      let best = Infinity;
      for (const sd of sides) for (const sh of [0, 12, -12, 24, -24, 36, -36, 48, -48, 60, -60].map((m) => Math.round(m / mPerPt))) {
        const [bad, under, total] = probe(i, sd, L, D0, sh, frontOffset);
        const c = bad + (spec.id === 'BF' ? 0 : under * 0.6) + Math.abs(sh) * mPerPt * 0.02 + (sd === sides[0] ? 0 : 0.5) + (total ? 0 : 99);
        if (c < best) { best = c; side = sd; shift = sh; }
      }
    }
    if (!parent) i = (i + shift + N) % N;
    const ks = ptsOf(i, L);
    // 弯道内侧的看台：座席弧的半径不能小于到赛道中心线的距离，否则会折叠，把进深收到不折叠为止
    let D = D0;
    for (const k of ks) { const c = track.curv[k] * side; if (c > 1e-4) D = Math.min(D, Math.max(3, 1 / c - frontOffset - 3)); }
    // 在高架桥下的部分限高，不让座席穿过桥面
    const seatFront = frontOffset + (parent ? parent.depth + 0.15 : 0); // 上层座席在维修区看台后缘留出 15 cm 护栏净距
    const base = parent?.H ?? 0.3;
    let ceiling = Infinity;
    const rows = Math.max(3, Math.round(D / SG_ROW_D));
    for (const k of ks) {
      const P = track.pts[k], nor = track.nor[k];
      for (let row = 0; row <= rows; row++) {
        const offset = (seatFront + row * SG_ROW_D) * side;
        ceiling = Math.min(ceiling, deckUndersideAt(P.x + nor.x * offset, -(P.z + nor.z * offset)));
      }
    }
    const MAX_RISE = 0.56;
    const H = Math.min(H0, rows * MAX_RISE + (parent ? 0 : 0.3), Math.max(0.8, ceiling - base - 1.45));
    const rise = (H - (parent ? 0 : 0.3)) / rows;
    const topY = (r) => base + (r + 1) * rise;
    const last = ks.length - 1;
    const out = ks.map(k => new THREE.Vector3(track.nor[k].x * side, 0, track.nor[k].z * side));
    const at = (u, depth, y) => {
      const j = Math.min(Math.floor(u), last - 1);
      const a = track.pts[ks[j]], b = track.pts[ks[j + 1]];
      return a.clone().addScaledVector(out[j], depth).lerp(b.clone().addScaledVector(out[j + 1], depth), u - j).setY(y);
    };
    // 过道由同一条基准弧确定，所有排沿同一法线留空。
    const refArc = arcLength(at, last, seatFront + rows * SG_ROW_D / 2);
    const parentShift = parent ? (parent.last - last) / 2 : 0;
    const inherited = parent?.aisles.map(aisle => aisle.map(u => u - parentShift))
      .filter(([a, , , b]) => a > 0 && b < last);
    const aisles = inherited?.length ? inherited : aisleLayout(refArc);
    const entryStart = rows >= 9 ? Math.floor(rows / 2) : rows;
    const layout = Array.from({ length: rows }, (_, r) => ({
      y: topY(r),
      sections: rowSections(aisles, last, r >= entryStart && r < entryStart + ENTRY_ROWS),
    }));
    const upper = SG_STANDS.find(stand => stand.behind === spec.id);
    const backOpenings = new Set();
    if (upper) {
      const edge = (ks.length - ptsOf(i, upper.size[0]).length) / 2;
      for (const [wideL, left, , wideR] of aisles) if (wideL > edge && wideR < last - edge) backOpenings.add(left);
    }
    const { geometry, rowQuads, rails } = makeDeck(at, layout, seatFront, base + H + 0.5, parent?.deckTop ?? 0, backOpenings);
    const surface = new THREE.Mesh(geometry, [matFor(spec.color), stairMat, entryMat]);
    surface.castShadow = surface.receiveShadow = true;
    const railing = new THREE.InstancedMesh(railGeo, railMat, rails.length);
    railing.name = 'grandstand-railings';
    const railMatrix = new THREE.Matrix4(), railRotation = new THREE.Quaternion();
    const railLength = new THREE.Vector3(), railCenter = new THREE.Vector3(), railScale = new THREE.Vector3();
    rails.forEach(([a, b], index) => {
      railLength.subVectors(b, a);
      const length = railLength.length();
      railRotation.setFromUnitVectors(railUp, railLength.multiplyScalar(1 / length));
      railMatrix.compose(railCenter.copy(a).lerp(b, 0.5), railRotation, railScale.set(0.06, length + 0.04, 0.06));
      railing.setMatrixAt(index, railMatrix);
    });
    surface.add(railing);
    scene.add(surface);

    // 各座席区内按该排弧长排座，过道和出入口与座席面使用同一份分段。
    const seats = [], baseA = [], rotA = [], rowSpans = [];
    const segLen = Math.max(4, Math.round(25 / mPerPt)), nSeg = Math.ceil((ks.length - 1) / segLen);
    for (let r = 0; r < rows; r++) {
      const d = seatFront + (r + 0.5) * SG_ROW_D;
      const arc = arcLength(at, last, d);
      const first = seats.length;
      for (const { a, b, kind } of layout[r].sections) {
        if (kind !== 'seat') continue;
        const start = arc.distanceAt(a), end = arc.distanceAt(b);
        const count = Math.floor((end - start) / SG_PITCH);
        const firstSeat = (start + end - (count - 1) * SG_PITCH) / 2;
        for (let seat = 0; seat < count; seat++) {
          const u = arc.uAt(firstSeat + seat * SG_PITCH), j = Math.floor(u);
          const p = at(u, d, layout[r].y);
          const o = out[j].clone().lerp(out[j + 1], u - j);
          baseA.push(p.x, p.y, p.z); rotA.push(Math.atan2(o.x, o.z));
          seats.push({ zone: 'g', row: r + 1, num: 0, part: Math.min(nSeg - 1, Math.floor(j / segLen)), j: Math.random() });
        }
      }
      // 座号：面朝赛道从左往右数（左侧看台：顺行驶方向的反方向数；右侧看台：顺行驶方向数）
      const cnt = seats.length - first;
      for (let s2 = 0; s2 < cnt; s2++) seats[first + s2].num = side > 0 ? cnt - s2 : s2 + 1;
      rowSpans.push([first, seats.length]);
    }
    const mesh = new THREE.InstancedMesh(seatGeo, seatMat, seats.length);
    mesh.frustumCulled = false;
    const baseF = new Float32Array(baseA), rotF = new Float32Array(rotA);
    const sObj = { seats, base: baseF, rot: rotF };
    const m4 = new THREE.Matrix4(), col = new THREE.Color();
    for (let k = 0; k < seats.length; k++) { mesh.setMatrixAt(k, seatMatrix(sObj, k, 1, 0, m4)); mesh.setColorAt(k, seatColor(spec, seats[k], col)); }
    scene.add(mesh);

    // 点击用的不可见碰撞体、镜头防穿模用的分段轮廓：沿弧每约 25 m 一段
    const boxes = [], parts = [];
    for (let j = 0; j + 1 < ks.length; j += segLen) {
      const j1 = Math.min(ks.length - 1, j + segLen), jm = Math.floor((j + j1) / 2), a = track.pts[ks[j]], b = track.pts[ks[j1]], mid = track.pts[ks[jm]];
      const outd = out[jm], len = a.distanceTo(b) + 1, tan = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
      const frontMid = mid.clone().addScaledVector(outd, seatFront);
      const xAxis = side > 0 ? tan.clone().negate() : tan.clone();
      const m = new THREE.Matrix4().makeBasis(xAxis, new THREE.Vector3(0, 1, 0), outd).setPosition(frontMid.x, 0, frontMid.z);
      boxes.push(new THREE.BoxGeometry(len, base + H + 3, D + 2).translate(0, (base + H + 3) / 2, D / 2).applyMatrix4(m));
      parts.push({ front: frontMid, f: outd.clone().negate(), L: len, D, H: base + H, pick: { arc: true } });
    }
    const hit = new THREE.Mesh(mergeGeometries(boxes), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData.standId = spec.id; scene.add(hit); hitboxes.push(hit);

    const P = track.pts[i], outward = out[Math.floor(ks.length / 2)];
    const center = P.clone().addScaledVector(outward, seatFront + D / 2).setY((base + H) / 2);
    const f = outward.clone().negate();                      // 由看台指向赛道
    const tmp = new THREE.Vector3();
    const s = {
      spec, center, labelPos: center.clone().setY(base + H + 5), radius: Math.max(L, D) / 2 + 10, L, H: base + H, D, f,
      parts, i, side, seats, base: baseF, rot: rotF, mesh, carpet: new THREE.Object3D(), // 座位在远处隐藏，座席面一直在
      blocks: [{ zone: 'g', idx: 0, tier: 0, side: '', center: center.clone(), f, label: center.clone().setY(base + H + 3) }],
      /** 射线拾取座位：先与各排座席面求交，再在该排里找最近的座位 */
      pickTouchSeat(ray) {
        let bt = Infinity, br = -1;
        for (let r = 0; r < rowQuads.length; r++) for (const q of rowQuads[r]) {
          const h1 = tri(ray, q[0], q[1], q[2], tmp), h2 = h1 ? null : tri(ray, q[0], q[2], q[3], tmp);
          const h = h1 || h2;
          if (h) { const t = ray.origin.distanceTo(h); if (t < bt) { bt = t; br = r; var hx = h.x, hz = h.z; } }
        }
        if (br < 0) return -1;
        let best = -1, bd = 0.45 * 0.45;
        const [a, b] = rowSpans[br];
        for (let k = a; k < b; k++) { const dx = baseF[k * 3] - hx, dz = baseF[k * 3 + 2] - hz, dd = dx * dx + dz * dz; if (dd < bd) { bd = dd; best = k; } }
        return best;
      },
    };
    stands.push(s); byId[spec.id] = { i, side, H: base + H, frontOffset, depth: rows * SG_ROW_D, deckTop: topY(rows - 1), last, aisles };
  }

  // Add Paddock Club above Pit Building & Zone 4 Walkabout entry
  const pitPolygon = pitPoly || [[-543, -165], [-509, -165], [-509, 135], [-543, 135]];
  const padRes = buildHospitalityStand(scene, {
    spec: {
      id: 'PAD', code: 'PAD', name: 'F1 围场俱乐部', nameEn: 'Formula 1 Paddock Club',
      type: 'club', color: TIER.vip, covered: true,
      turns: '起终点直道内侧 · 维修楼上层', turnsEn: 'Inside pit straight · above pit building',
      gate: 'Paddock Club 贵宾入口', gateEn: 'Paddock Club Entrance',
      access: 'Zone 1 Paddock', accessEn: 'Zone 1 Paddock',
      desc: '位于 F1 Pit Building 车房上层的官方围场俱乐部套票区，俯瞰起终点发车格与维修区作业；独立价格需经官方渠道预订。',
      descEn: 'Official Formula 1 Paddock Club hospitality suites atop the F1 Pit Building overlooking the grid and pit lane; booked through official hospitality channels.',
      zones: { p: { name: '围场俱乐部', nameEn: 'Paddock Club', color: TIER.vip, price: null, day: null, tag: '官方预订', tagEn: 'Official hospitality', note: '贵宾套票需官方渠道预订', noteEn: 'Booked via official hospitality' } },
    },
    polygon: pitPolygon,
    target: [-495, -15],
    baseY: 6.0,
    height: 6.0,
  });
  stands.push({ ...padRes.stand, blocks: [], seats: [] });
  hitboxes.push(padRes.hitbox);

  const waRes = buildHospitalityStand(scene, {
    spec: {
      id: 'WA', code: 'WA', name: 'Zone 4 自由站票区', nameEn: 'Zone 4 Walkabout',
      type: 'walkabout', color: TIER.grass, covered: false,
      turns: 'Padang 场区与 9–14 号弯周边', turnsEn: 'Padang & Turns 9–14 viewing banks',
      gate: '3A、3B、4、5、6、7 号门', gateEn: 'Gates 3A, 3B, 4, 5, 6, 7',
      access: 'Zone 4', accessEn: 'Zone 4',
      desc: 'Zone 4 自由站票区（Walkabout），不对号入座，可沿 Padang 大草坪、Connaught 与市政区一带赛道旁观赛平台自由观赛并参加主舞台演出活动。位置与范围为示意。',
      descEn: 'Zone 4 Walkabout unreserved general admission across the Padang field, Civic District and trackside viewing platforms, including main stage concert access. Location and bounds are schematic.',
      zones: { g: { name: 'Zone 4 自由站票', nameEn: 'Zone 4 Walkabout', color: TIER.grass, price: null, day: null, tag: '官网售票', tagEn: 'Official GA', note: '自由站票不对号入座（可通行 Zone 4）', noteEn: 'Unreserved walkabout access (Zone 4)' } },
    },
    polygon: [[-1768, -20], [-1731, 32], [-1708, 16], [-1745, -36]],
    target: [-1830, 30],
    baseY: 0,
    height: 5.5,
    beforeHitbox: (frame) => addWalkaboutPlatform(scene, frame),
  });
  stands.push({ ...waRes.stand, blocks: [], seats: [] });
  hitboxes.push(waRes.hitbox);

  return { stands, hitboxes };
}

function addWalkaboutPlatform(scene, { center, f, L, D }) {
  const up = new THREE.Vector3(0, 1, 0);
  const rear = f.clone().negate();
  const right = new THREE.Vector3().crossVectors(up, rear).normalize();

  const group = new THREE.Group();
  group.name = 'sg-walkabout-platform';
  group.position.set(center.x, 0, center.z);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, rear));

  // Floodlit materials + emissive LED accents so Zone 4 stays crisp in SG Night Race mode
  const steel = std('#aeb6c2', { roughness: 0.45, metalness: 0.45 }, 0.36);
  const deck = std('#c8cfd8', { roughness: 0.72 }, 0.38);
  const accent = std(TIER.grass, { roughness: 0.65 }, 0.36);
  const rail = std('#dce2ea', { roughness: 0.4, metalness: 0.4 }, 0.40);
  const canopy = std('#f0f3f7', { roughness: 0.55 }, 0.40);
  const wood = std('#b58456', { roughness: 0.75 }, 0.32);
  const frameDark = std('#323946', { roughness: 0.55, metalness: 0.4 }, 0.28);
  const ledLight = lampMat('#ffffff', '#fff2d6', 2.8);
  const warmGlow = lampMat('#ffe8bc', '#ffd082', 1.35);
  const screenGlow = lampMat('#4c8db8', '#7ed3ff', 1.45);
  const f1Red = lampMat('#e10600', '#ff3b30', 1.85);
  const mb = meshBatch(group);

  // 1. Trackside elevated 4-tier Walkabout viewing deck (leaving green Padang lawn visible below)
  const deckW = L - 11;
  const deckX = 2.6;
  const deckFrontZ = -D * 0.25 - 3.8;
  const tierD = 1.9;
  const nTiers = 4;

  for (let t = 0; t < nTiers; t++) {
    const ty = 0.55 + t * 0.5;
    const tz = deckFrontZ + (t + 0.5) * tierD;
    mb.box(deck, deckX, ty - 0.1, tz, deckW, 0.2, tierD);
    if (t > 0) mb.box(steel, deckX, ty - 0.35, tz - tierD * 0.48, deckW - 0.4, 0.35, 0.1);
  }
  mb.box(accent, deckX, 0.52, deckFrontZ - 0.04, deckW + 0.2, 0.22, 0.08);
  mb.box(steel, deckX, 0.95, deckFrontZ + nTiers * tierD - 0.06, deckW - 0.2, 1.9, 0.12);

  // Open steel substructure legs & stringers under viewing deck
  const nLegs = 8;
  for (let i = 0; i < nLegs; i++) {
    const lx = deckX + (i / (nLegs - 1) - 0.5) * (deckW - 1.2);
    mb.box(steel, lx, 0.24, deckFrontZ + 0.35, 0.22, 0.48, 0.22);
    mb.box(steel, lx, 0.98, deckFrontZ + nTiers * tierD - 0.35, 0.24, 1.96, 0.24);
    mb.box(steel, lx, 0.28, deckFrontZ + nTiers * tierD * 0.5, 0.18, 0.18, nTiers * tierD - 0.6);
  }

  // Bright silver safety rails around deck perimeter
  const deckBackZ = deckFrontZ + nTiers * tierD;
  mb.box(rail, deckX, 1.48, deckFrontZ + 0.06, deckW, 0.07, 0.07);
  mb.box(rail, deckX, 1.04, deckFrontZ + 0.06, deckW, 0.05, 0.06);
  mb.box(rail, deckX, 2.98, deckBackZ - 0.06, deckW, 0.07, 0.07);
  mb.box(rail, deckX, 2.54, deckBackZ - 0.06, deckW, 0.05, 0.06);
  for (const ex of [deckX - deckW / 2 + 0.06, deckX + deckW / 2 - 0.06]) {
    mb.box(rail, ex, 2.25, deckFrontZ + nTiers * tierD * 0.5, 0.07, 0.07, nTiers * tierD);
    for (let t = 0; t < nTiers; t++) {
      mb.box(rail, ex, 1.05 + t * 0.5, deckFrontZ + (t + 0.5) * tierD, 0.08, 0.95, 0.08);
    }
  }
  const nPosts = 12;
  for (let i = 0; i <= nPosts; i++) {
    const px = deckX + (i / nPosts - 0.5) * (deckW - 0.4);
    mb.box(rail, px, 1.08, deckFrontZ + 0.06, 0.08, 0.92, 0.08);
    mb.box(rail, px, 2.55, deckBackZ - 0.06, 0.08, 0.92, 0.08);
  }

  // Rear entry stairs & gantry overhead LED lighting masts
  for (const sx of [deckX - deckW * 0.28, deckX + deckW * 0.28]) {
    for (let s = 0; s < 4; s++) {
      mb.box(deck, sx, 0.24 + s * 0.45, deckBackZ + 1.5 - s * 0.42, 2.6, 0.48 + s * 0.45, 0.45);
    }
  }
  const nMasts = 6;
  for (let i = 0; i < nMasts; i++) {
    const mx = deckX + (i / (nMasts - 1) - 0.5) * (deckW - 4.0);
    mb.box(steel, mx, 3.25, deckBackZ + 0.08, 0.22, 2.7, 0.22);
    mb.box(steel, mx, 4.55, deckBackZ - 0.45, 0.2, 0.18, 1.25);
    mb.box(ledLight, mx, 4.44, deckBackZ - 0.85, 1.6, 0.14, 0.36);
  }

  // 2. Giant Trackside LED Race Screen at left end of deck
  const scrX = -L * 0.42;
  const scrZ = -D * 0.23;
  mb.box(steel, scrX - 1.7, 3.1, scrZ, 0.34, 6.2, 0.34);
  mb.box(steel, scrX + 1.7, 3.1, scrZ, 0.34, 6.2, 0.34);
  mb.box(frameDark, scrX, 4.55, scrZ, 5.8, 3.4, 0.42);
  mb.box(screenGlow, scrX, 4.4, scrZ - 0.22, 5.3, 2.75, 0.08);
  mb.box(screenGlow, scrX, 4.4, scrZ + 0.22, 5.3, 2.75, 0.08);
  mb.box(f1Red, scrX, 5.95, scrZ - 0.22, 5.3, 0.34, 0.1);
  mb.box(f1Red, scrX, 5.95, scrZ + 0.22, 5.3, 0.34, 0.1);

  // 3. Padang Fan Village white festival canopies on rear lawn (open green grass preserved)
  const tentZ = D * 0.24;
  for (const tx of [-17, 0, 17]) {
    for (const [ox, oz] of [[-3.1, -3.1], [3.1, -3.1], [-3.1, 3.1], [3.1, 3.1]]) {
      mb.box(steel, tx + ox, 1.4, tentZ + oz, 0.18, 2.8, 0.18);
    }
    mb.box(warmGlow, tx, 2.75, tentZ, 6.4, 0.12, 6.4);
    mb.box(canopy, tx, 2.98, tentZ, 7.6, 0.34, 7.6);
    mb.box(canopy, tx, 3.38, tentZ, 4.2, 0.48, 4.2);
    mb.box(canopy, tx, 3.74, tentZ, 1.4, 0.32, 1.4);
    mb.box(wood, tx, 0.46, tentZ + 1.1, 3.6, 0.92, 0.9);
    mb.box(wood, tx - 1.6, 0.38, tentZ - 1.3, 2.2, 0.76, 0.75);
    mb.box(wood, tx + 1.6, 0.38, tentZ - 1.3, 2.2, 0.76, 0.75);
  }

  // 4. Dual Padang floodlight truss masts
  for (const fx of [-25.5, 25.5]) {
    mb.box(steel, fx, 4.1, tentZ, 0.38, 8.2, 0.38);
    mb.box(steel, fx, 8.15, tentZ, 2.4, 0.24, 0.36);
    mb.box(ledLight, fx, 8.05, tentZ - 0.16, 2.1, 0.46, 0.22);
    mb.box(ledLight, fx, 8.05, tentZ + 0.16, 2.1, 0.46, 0.22);
  }

  mb.flush();
  scene.add(group);
}
