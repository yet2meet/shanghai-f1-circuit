// 2026 F1 Monaco Grand Prix (Circuit de Monaco, Monte Carlo) scenery:
// Terraced Mediterranean hillside & Riviera high-rise buildings (batched <= 25 draw calls),
// slope-anchored retaining plinths, Tunnel Louis II overburden & portal clearance,
// InstancedMesh Mediterranean cypresses / umbrella pines / olive trees / date palms (castShadow=false),
// and warm coastal streetlamps & hillside twilight/night/storm ambiance glow.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bounds, contains, indexPath, polygonIndex, sampleLine } from '../../circuit-kit.js';
import { meshBatch } from '../../mesh-kit.js';
import { canvasTex, floodlit, lampMat, night, nightEmissives, rng, std, V } from '../../util.js';
import { groundAt as defaultGroundAt } from './terrain.js';
import defaultStandLayout from './stand-layout.json';

const mix = THREE.MathUtils.lerp;

const LANDMARK_POLY_KEYS = [
  'casino',
  'casinoSquare',
  'fountain',
  'hotelDeParis',
  'cafeDeParis',
  'fairmont',
  'piscineComplex',
  'piscinePool',
  'chapelSainteDevote',
  'palaisPrincier',
  'yachtClub',
  'grimaldiForum',
];

const UTILITY_KINDS = new Set(['roof', 'shed', 'garage', 'kiosk', 'toilets', 'tent', 'greenhouse', 'parking']);
const TOWER_KINDS = new Set(['apartments', 'office', 'hotel', 'commercial']);

function toPairs(p) {
  if (!p?.length) return [];
  if (typeof p[0] === 'number') {
    const out = [];
    for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i], p[i + 1]]);
    return out;
  }
  return p;
}

function signedArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    a += ax * bn - bx * an;
  }
  return a * 0.5;
}

function polyAreaAbs(poly) {
  return Math.abs(signedArea(poly));
}

function ensureCCW(poly) {
  return signedArea(poly) < 0 ? [...poly].reverse() : poly;
}

function cleanPoly(raw, minArea = 4.0) {
  const pts = toPairs(raw);
  if (pts.length < 3) return null;
  const dedup = [];
  for (const [x, n] of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(n)) continue;
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(x - prev[0], n - prev[1]) >= 0.08) {
      dedup.push([x, n]);
    }
  }
  if (dedup.length >= 3 && Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) < 0.08) {
    dedup.pop();
  }
  if (dedup.length < 3 || polyAreaAbs(dedup) < minArea) return null;
  return ensureCCW(dedup);
}

function safeMerge(geos) {
  const list = geos.filter(Boolean).map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    }
    return ng;
  });
  return mergeGeometries(list);
}

function polyCentroid(poly) {
  let sx = 0;
  let sn = 0;
  for (const [x, n] of poly) {
    sx += x;
    sn += n;
  }
  return [sx / poly.length, sn / poly.length];
}

function distToSegSq2D(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  const rx = px - (ax + dx * t);
  const ry = py - (ay + dy * t);
  return rx * rx + ry * ry;
}

function distPointToPolyEdge(px, pn, poly) {
  let bd2 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const d2 = distToSegSq2D(px, pn, ax, an, bx, bn);
    if (d2 < bd2) bd2 = d2;
  }
  return Math.sqrt(bd2);
}

function segsIntersect2D(a, b, c, d) {
  const ccw = (p1, p2, p3) => (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function polysOverlapOrNear(polyA, bbA, cenA, polyB, bbB, pad = 0) {
  if (bbA[0] > bbB[2] + pad || bbA[2] < bbB[0] - pad || bbA[1] > bbB[3] + pad || bbA[3] < bbB[1] - pad) {
    return false;
  }
  if (contains(polyB, cenA[0], cenA[1])) return true;
  for (const [x, n] of polyA) {
    if (contains(polyB, x, n)) return true;
    if (pad > 0 && distPointToPolyEdge(x, n, polyB) < pad) return true;
  }
  for (const [x, n] of polyB) {
    if (contains(polyA, x, n)) return true;
    if (pad > 0 && distPointToPolyEdge(x, n, polyA) < pad) return true;
  }
  for (let i = 0; i < polyA.length; i++) {
    const a1 = polyA[i];
    const a2 = polyA[(i + 1) % polyA.length];
    for (let j = 0; j < polyB.length; j++) {
      const b1 = polyB[j];
      const b2 = polyB[(j + 1) % polyB.length];
      if (segsIntersect2D(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function isConvexPoly(poly) {
  if (poly.length < 3 || poly.length > 12) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const [cx, cn] = poly[(i + 2) % poly.length];
    const cross = (bx - ax) * (cn - bn) - (bn - an) * (cx - bx);
    if (Math.abs(cross) < 1e-4) continue;
    const s = cross > 0 ? 1 : -1;
    if (!sign) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function computeOBB(poly) {
  let maxL2 = 0;
  let ux = 1;
  let un = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const dx = bx - ax;
    const dn = bn - an;
    const l2 = dx * dx + dn * dn;
    if (l2 > maxL2) {
      maxL2 = l2;
      const len = Math.sqrt(l2) || 1;
      ux = dx / len;
      un = dn / len;
    }
  }
  const vx = -un;
  const vn = ux;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const [x, n] of poly) {
    const u = x * ux + n * un;
    const v = x * vx + n * vn;
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  const uc = (u0 + u1) * 0.5;
  const vc = (v0 + v1) * 0.5;
  return {
    ux,
    un,
    vx,
    vn,
    len: u1 - u0,
    span: v1 - v0,
    cx: uc * ux + vc * vx,
    cn: uc * un + vc * vn,
  };
}

function scaleBoxUVs(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  return geo;
}

function sampleGroundRange(poly, cx, cn, groundAt) {
  const gCen = groundAt(cx, -cn);
  let gMin = gCen;
  let gMax = gCen;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const ga = groundAt(ax, -an);
    if (ga < gMin) gMin = ga;
    if (ga > gMax) gMax = ga;
    const gm = groundAt((ax + bx) * 0.5, -(an + bn) * 0.5);
    if (gm < gMin) gMin = gm;
    if (gm > gMax) gMax = gm;
  }
  return { gMin, gMax, gCen };
}

function samplePolyPoints(poly, cx, cn) {
  const pts = [[cx, cn]];
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    pts.push([ax, an]);
    const len = Math.hypot(bx - ax, bn - an);
    const segs = Math.min(8, Math.ceil(len / 8));
    for (let s = 1; s < segs; s++) {
      const t = s / segs;
      pts.push([ax + (bx - ax) * t, an + (bn - an) * t]);
    }
  }
  return pts;
}

function buildBuildingVolume(poly, yBot, yTop, tileU = 10.4, tileV = 9.6, cap = true, uShift = 0) {
  if (yTop - yBot < 0.08) return null;
  const pos = [];
  const uvs = [];
  const idx = [];
  let uAcc = uShift * tileU;

  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bn - an);
    if (len < 1e-4) continue;
    const u0 = uAcc / tileU;
    uAcc += len;
    const u1 = uAcc / tileU;
    const v1 = Math.max(0.18, (yTop - yBot) / tileV);
    const base = pos.length / 3;
    pos.push(
      ax, yBot, -an,
      bx, yBot, -bn,
      bx, yTop, -bn,
      ax, yTop, -an,
    );
    uvs.push(u0, 0, u1, 0, u1, v1, u0, v1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  if (cap) {
    const contour = poly.map(([x, n]) => new THREE.Vector2(x, n));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    if (tris.length) {
      const roofBase = pos.length / 3;
      for (const [x, n] of poly) {
        pos.push(x, yTop, -n);
        uvs.push(x / tileU, n / tileU);
      }
      for (const [a, b, c] of tris) idx.push(roofBase + a, roofBase + b, roofBase + c);
    }
  }

  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function addOBBGableRoof(batch, roofMat, trimMat, obb, roofY, ridgeH, chimney = false) {
  const len = obb.len + 0.85;
  const span = obb.span + 0.85;
  const half = span * 0.5;
  const slopeLen = Math.hypot(half, ridgeH);
  const slopeAng = Math.atan2(ridgeH, half);
  const yaw = Math.atan2(obb.un, obb.ux);
  const mBase = new THREE.Matrix4()
    .makeTranslation(obb.cx, roofY, -obb.cn)
    .multiply(new THREE.Matrix4().makeRotationY(yaw));

  for (const side of [-1, 1]) {
    const plane = scaleBoxUVs(new THREE.BoxGeometry(len, 0.16, slopeLen), len / 2.6, slopeLen / 2.6);
    const m = mBase.clone()
      .multiply(new THREE.Matrix4().makeTranslation(0, ridgeH * 0.5, -side * half * 0.5))
      .multiply(new THREE.Matrix4().makeRotationX(side * slopeAng));
    batch.add(roofMat, plane.applyMatrix4(m));

    const fascia = new THREE.BoxGeometry(len + 0.06, 0.22, 0.14)
      .translate(0, -0.05, -side * (half - 0.04));
    batch.add(trimMat, fascia.applyMatrix4(mBase));
  }

  batch.add(trimMat, new THREE.BoxGeometry(len + 0.1, 0.2, 0.3)
    .translate(0, ridgeH + 0.06, 0)
    .applyMatrix4(mBase));

  const xh = obb.len * 0.5;
  const zh = obb.span * 0.5;
  const gPos = [
    xh, -0.05, zh,
    xh, -0.05, -zh,
    xh, ridgeH + 0.02, 0,
    -xh, -0.05, -zh,
    -xh, -0.05, zh,
    -xh, ridgeH + 0.02, 0,
  ];
  const gUvs = [
    0, 0, zh / 4, 0, zh / 8, (ridgeH + 0.07) / 6,
    0, 0, zh / 4, 0, zh / 8, (ridgeH + 0.07) / 6,
  ];
  const gableGeo = new THREE.BufferGeometry();
  gableGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  gableGeo.setAttribute('uv', new THREE.Float32BufferAttribute(gUvs, 2));
  gableGeo.computeVertexNormals();
  batch.add(trimMat, gableGeo.applyMatrix4(mBase));

  if (chimney && obb.len >= 6 && obb.span >= 5) {
    const chH = ridgeH * 0.5 + 0.95;
    const chX = obb.len * 0.22;
    const chZ = -obb.span * 0.16;
    batch.add(trimMat, new THREE.BoxGeometry(0.66, chH, 0.66)
      .translate(chX, ridgeH * 0.42 + chH * 0.5, chZ)
      .applyMatrix4(mBase));
    batch.add(roofMat, new THREE.BoxGeometry(0.84, 0.14, 0.84)
      .translate(chX, ridgeH * 0.42 + chH + 0.06, chZ)
      .applyMatrix4(mBase));
  }
}

function addFootprintHippedRoof(batch, roofMat, trimMat, poly, roofY, ridgeH, chimney = false) {
  const n = poly.length;
  const [cx, cn] = polyCentroid(poly);
  const [x0, n0, x1, n1] = bounds(poly);
  const inset = Math.min(3.2, Math.min(x1 - x0, n1 - n0) * 0.26);

  const eavePts = poly.map(([x, nn]) => {
    const d = Math.hypot(x - cx, nn - cn) || 1;
    return [x + ((x - cx) / d) * 0.48, nn + ((nn - cn) / d) * 0.48];
  });
  const topPts = poly.map(([x, nn]) => {
    const d = Math.hypot(x - cx, nn - cn) || 1;
    const f = Math.max(0.24, 1 - inset / d);
    return [cx + (x - cx) * f, cn + (nn - cn) * f];
  });

  const pos = [];
  const uvs = [];
  const idx = [];
  const trimPos = [];
  const trimUvs = [];
  const trimIdx = [];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, an] = eavePts[i];
    const [bx, bn] = eavePts[j];
    const [cxT, cnT] = topPts[j];
    const [dxT, dnT] = topPts[i];
    const edgeLen = Math.hypot(bx - ax, bn - an);
    const slopeLen = Math.hypot((cxT + dxT - ax - bx) * 0.5, (cnT + dnT - an - bn) * 0.5, ridgeH);
    const base = pos.length / 3;
    pos.push(
      ax, roofY - 0.08, -an,
      bx, roofY - 0.08, -bn,
      cxT, roofY + ridgeH, -cnT,
      dxT, roofY + ridgeH, -dnT,
    );
    uvs.push(0, 0, edgeLen / 2.6, 0, edgeLen / 2.6, slopeLen / 2.6, 0, slopeLen / 2.6);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);

    const tBase = trimPos.length / 3;
    trimPos.push(
      ax, roofY - 0.25, -an,
      bx, roofY - 0.25, -bn,
      bx, roofY - 0.04, -bn,
      ax, roofY - 0.04, -an,
    );
    trimUvs.push(0, 0, edgeLen / 2, 0, edgeLen / 2, 1, 0, 1);
    trimIdx.push(tBase, tBase + 1, tBase + 2, tBase, tBase + 2, tBase + 3);
  }

  const contour = topPts.map(([x, nn]) => new THREE.Vector2(x, nn));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  if (tris.length) {
    const topBase = pos.length / 3;
    for (const [x, nn] of topPts) {
      pos.push(x, roofY + ridgeH, -nn);
      uvs.push(x / 2.6, nn / 2.6);
    }
    for (const [a, b, c] of tris) idx.push(topBase + a, topBase + b, topBase + c);
  }

  if (idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    batch.add(roofMat, g);
  }
  if (trimIdx.length) {
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(trimPos, 3));
    tg.setAttribute('uv', new THREE.Float32BufferAttribute(trimUvs, 2));
    tg.setIndex(trimIdx);
    tg.computeVertexNormals();
    batch.add(trimMat, tg);
  }

  if (chimney) {
    const chH = 1.25;
    batch.add(trimMat, new THREE.BoxGeometry(0.68, chH, 0.68).translate(cx + 0.7, roofY + ridgeH + chH * 0.35, -cn + 0.5));
    batch.add(roofMat, new THREE.BoxGeometry(0.84, 0.14, 0.84).translate(cx + 0.7, roofY + ridgeH + chH * 0.85 + 0.06, -cn + 0.5));
  }
}

function addFlatRoofCap(batch, roofMat, trimMat, poly, roofY, addPenthouse = false, obb = null, area = 0) {
  const contour = poly.map(([x, n]) => new THREE.Vector2(x, n));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  if (tris.length) {
    const pos = [];
    const uvs = [];
    const idx = [];
    for (const [x, n] of poly) {
      pos.push(x, roofY, -n);
      uvs.push(x / 5.5, n / 5.5);
    }
    for (const [a, b, c] of tris) idx.push(a, b, c);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    batch.add(roofMat, g);
  }

  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bn - an);
    if (len < 0.9) continue;
    const yaw = Math.atan2(bn - an, bx - ax);
    const coping = new THREE.BoxGeometry(len + 0.14, 0.32, 0.28)
      .rotateY(yaw)
      .translate((ax + bx) * 0.5, roofY + 0.12, -(an + bn) * 0.5);
    batch.add(trimMat, coping);
  }

  if (addPenthouse && obb && area >= 180 && obb.len >= 9 && obb.span >= 7) {
    const pw = Math.min(obb.len * 0.42, 8.5);
    const pd = Math.min(obb.span * 0.42, 6.2);
    const ph = 2.1;
    const yaw = Math.atan2(obb.un, obb.ux);
    const m = new THREE.Matrix4()
      .makeTranslation(obb.cx, roofY + ph * 0.5, -obb.cn)
      .multiply(new THREE.Matrix4().makeRotationY(yaw));
    batch.add(trimMat, new THREE.BoxGeometry(pw, ph, pd).applyMatrix4(m));
    batch.add(roofMat, scaleBoxUVs(new THREE.BoxGeometry(pw + 0.35, 0.18, pd + 0.35), 1, 1)
      .translate(0, ph * 0.5 + 0.08, 0)
      .applyMatrix4(m));
  }
}

/**
 * Traditional Mediterranean stucco facade with Provençal louvered shutters,
 * wrought-iron French balconies, stone sills, and warm night-lit window emissiveMap.
 */
function makeMedFacadeMat({
  wall, shutter, trim = '#efe9dc', glass = '#364d61', seed = 1, cols = 4, rows = 3, litProb = 0.62,
}) {
  const r = rng(seed);
  const litMask = Array.from({ length: rows * cols }, () => r() < litProb);
  if (!litMask.some(Boolean)) litMask[0] = true;

  const drawSet = (c, w, h, emissiveOnly) => {
    if (emissiveOnly) {
      c.fillStyle = '#000000';
      c.fillRect(0, 0, w, h);
    } else {
      c.fillStyle = wall;
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 2200; i++) {
        c.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.036)';
        c.fillRect(r() * w, r() * h, 2, 2);
      }
      // Subtle Mediterranean limestone stringcourses between floors
      const ch = h / rows;
      for (let row = 0; row < rows; row++) {
        const yCornice = row * ch;
        c.fillStyle = 'rgba(255,250,240,0.28)';
        c.fillRect(0, yCornice, w, 4);
        c.fillStyle = 'rgba(40,28,18,0.10)';
        c.fillRect(0, yCornice + 4, w, 3);
      }
    }

    const cw = w / cols;
    const ch = h / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bx = col * cw;
        const by = row * ch;
        const ww = cw * 0.38;
        const wh = ch * 0.62;
        const wx = bx + (cw - ww) * 0.5;
        const wy = by + ch * 0.20;
        const lit = litMask[row * cols + col];
        const warmTone = r() < 0.4 ? '#ffca72' : r() < 0.78 ? '#ffdf9e' : '#ffeed0';

        if (emissiveOnly) {
          if (lit) {
            const g = c.createLinearGradient(0, wy, 0, wy + wh);
            g.addColorStop(0, warmTone);
            g.addColorStop(0.75, '#ffb85c');
            g.addColorStop(1, '#d98a38');
            c.fillStyle = g;
            c.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
            // Mullion + Juliet wrought-iron rail occluding lower window glow
            c.fillStyle = '#1f160c';
            c.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
            c.fillRect(wx, wy + wh * 0.42, ww, 3);
            c.fillRect(wx, wy + wh * 0.68, ww, 3);
          }
          continue;
        }

        // Provençal louvered shutters flanking each French window
        const sw = ww * 0.34;
        c.fillStyle = shutter;
        c.fillRect(wx - sw - 3, wy - 2, sw, wh + 3);
        c.fillRect(wx + ww + 3, wy - 2, sw, wh + 3);
        c.fillStyle = 'rgba(0,0,0,0.22)';
        for (let sy = wy + 4; sy < wy + wh; sy += 6) {
          c.fillRect(wx - sw - 1, sy, sw - 4, 2);
          c.fillRect(wx + ww + 5, sy, sw - 4, 2);
        }

        // Cream stone surround + lintel
        c.fillStyle = trim;
        c.fillRect(wx - 4, wy - 5, ww + 8, wh + 8);

        // Recessed Mediterranean window glass
        const gg = c.createLinearGradient(0, wy, 0, wy + wh);
        gg.addColorStop(0, '#223444');
        gg.addColorStop(1, glass);
        c.fillStyle = gg;
        c.fillRect(wx, wy, ww, wh);

        // Casement mullions
        c.fillStyle = trim;
        c.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        c.fillRect(wx, wy + wh * 0.42, ww, 2.5);

        // Wrought-iron Juliet balcony balustrade at bottom of window (lower canvas = bottom in 3D!)
        const railTop = wy + wh * 0.66;
        c.fillStyle = '#262b30';
        c.fillRect(wx - 5, railTop, ww + 10, 3);
        c.fillRect(wx - 5, wy + wh - 2, ww + 10, 3);
        for (let rx = wx - 2; rx <= wx + ww + 2; rx += 6) {
          c.fillRect(rx, railTop, 2, wy + wh - railTop);
        }

        // Stone balcony sill
        c.fillStyle = '#d3cab8';
        c.fillRect(wx - 7, wy + wh + 2, ww + 14, 5);
      }
    }
  };

  const mapTex = canvasTex(512, 512, (c, w, h) => drawSet(c, w, h, false), [1, 1]);
  const litTex = canvasTex(512, 512, (c, w, h) => drawSet(c, w, h, true), [1, 1]);
  const mat = floodlit(new THREE.MeshStandardMaterial({
    map: mapTex,
    emissive: '#ffffff',
    emissiveMap: litTex,
    emissiveIntensity: 0,
    roughness: 0.84,
  }), 0.18);
  nightEmissives.push({ m: mat, max: 1.38 });
  return mat;
}

/**
 * Modern Monte-Carlo coastal high-rise apartment facade with continuous horizontal balcony slabs,
 * glazed/grille French balcony balustrades, and warm luxury apartment night lighting.
 */
function makeTowerFacadeMat({
  slab, glass, rail, mullion, seed = 1, cols = 4, rows = 4, litProb = 0.58,
}) {
  const r = rng(seed);
  const litMask = Array.from({ length: rows * cols }, () => r() < litProb);
  if (!litMask.some(Boolean)) litMask[0] = true;

  const drawSet = (c, w, h, emissiveOnly) => {
    if (emissiveOnly) {
      c.fillStyle = '#000000';
      c.fillRect(0, 0, w, h);
    } else {
      c.fillStyle = slab;
      c.fillRect(0, 0, w, h);
    }

    const cw = w / cols;
    const ch = h / rows;
    for (let row = 0; row < rows; row++) {
      const by = row * ch;
      if (!emissiveOnly) {
        // Horizontal floor slab edge + underside shadow
        c.fillStyle = slab;
        c.fillRect(0, by + ch * 0.78, w, ch * 0.22);
        c.fillStyle = 'rgba(20,26,34,0.22)';
        c.fillRect(0, by, w, 5);
      }

      for (let col = 0; col < cols; col++) {
        const bx = col * cw;
        const lit = litMask[row * cols + col];
        const gx = bx + cw * 0.08;
        const gw = cw * 0.84;
        const gy = by + ch * 0.08;
        const gh = ch * 0.70;
        const warm = r() < 0.72 ? (r() < 0.5 ? '#ffd68c' : '#ffebbf') : '#dcedff';

        if (emissiveOnly) {
          if (lit) {
            const g = c.createLinearGradient(0, gy, 0, gy + gh);
            g.addColorStop(0, warm);
            g.addColorStop(0.7, '#ffca78');
            g.addColorStop(1, '#c98842');
            c.fillStyle = g;
            c.fillRect(gx + 3, gy + 2, gw - 6, gh * 0.88);
            // Balcony rail + sliding-door frame shadow across lit apartment bay
            c.fillStyle = '#181410';
            c.fillRect(gx + gw * 0.5 - 1.5, gy, 3, gh);
            c.fillRect(gx, gy + gh * 0.54, gw, 3);
            for (let rx = gx + 6; rx < gx + gw - 4; rx += 10) {
              c.fillRect(rx, gy + gh * 0.54, 1.5, gh * 0.46);
            }
          }
          continue;
        }

        // Glazed balcony door bay
        const gg = c.createLinearGradient(0, gy, 0, gy + gh);
        gg.addColorStop(0, '#22384c');
        gg.addColorStop(1, glass);
        c.fillStyle = gg;
        c.fillRect(gx, gy, gw, gh);

        // Sliding window vertical dividers
        c.fillStyle = mullion;
        c.fillRect(bx, by, 4, ch * 0.78);
        c.fillRect(gx + gw * 0.5 - 1.5, gy, 3, gh);

        // French balcony glass tint + metal handrail + vertical grille bars (bottom half of bay)
        const bTop = gy + gh * 0.52;
        c.fillStyle = 'rgba(175,212,232,0.22)';
        c.fillRect(gx, bTop, gw, gy + gh - bTop);
        c.fillStyle = rail;
        c.fillRect(gx - 2, bTop, gw + 4, 3.5);
        for (let rx = gx + 5; rx < gx + gw - 3; rx += 10) {
          c.fillRect(rx, bTop, 1.5, gy + gh - bTop);
        }
      }
    }
  };

  const mapTex = canvasTex(512, 512, (c, w, h) => drawSet(c, w, h, false), [1, 1]);
  const litTex = canvasTex(512, 512, (c, w, h) => drawSet(c, w, h, true), [1, 1]);
  const mat = floodlit(new THREE.MeshStandardMaterial({
    map: mapTex,
    emissive: '#ffffff',
    emissiveMap: litTex,
    emissiveIntensity: 0,
    roughness: 0.62,
    metalness: 0.14,
  }), 0.22);
  nightEmissives.push({ m: mat, max: 1.48 });
  return mat;
}

function makeTerracottaRoofMat() {
  const tex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#b45d43';
    c.fillRect(0, 0, w, h);
    const r = rng(202605);
    const rows = 14;
    const cols = 12;
    const rh = h / rows;
    const cw = w / cols;
    for (let row = 0; row < rows; row++) {
      const off = (row % 2) * (cw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const x = col * cw + off;
        const y = row * rh;
        c.fillStyle = r() < 0.34 ? '#8f412c' : r() < 0.72 ? '#ba6348' : '#cf7a59';
        c.globalAlpha = 0.42;
        c.fillRect(x + 1, y + 1, cw - 2, rh - 2);
        c.globalAlpha = 1;
        c.fillStyle = 'rgba(0,0,0,0.22)';
        c.fillRect(x, y + rh - 2, cw, 2);
        c.fillStyle = 'rgba(0,0,0,0.12)';
        c.fillRect(x, y, 1.5, rh);
      }
    }
  }, [1, 1]);
  return floodlit(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.84, metalness: 0.02 }), 0.18);
}

function makeFlatRoofMat() {
  const tex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#c1bab0';
    c.fillRect(0, 0, w, h);
    const r = rng(202607);
    for (let i = 0; i < 1800; i++) {
      c.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,255,0.05)';
      c.fillRect(r() * w, r() * h, 3, 3);
    }
    c.strokeStyle = 'rgba(80,76,70,0.16)';
    c.lineWidth = 1;
    for (let k = 0; k <= w; k += 32) {
      c.beginPath();
      c.moveTo(k, 0);
      c.lineTo(k, h);
      c.moveTo(0, k);
      c.lineTo(w, k);
      c.stroke();
    }
  }, [1, 1]);
  return floodlit(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 }), 0.16);
}

function createSpatialContext(track, map, groundAt, standLayout) {
  const trackIndex = indexPath(track.pts, true, 36);
  const pitPts = (map.pit || []).map(([x, n]) => V(x, n));
  const pitIndex = indexPath(pitPts, false, 32);

  const tun = map.landmarks?.tunnel;
  const pn = tun?.portalNorth || [388.15, 429.61];
  const ps = tun?.portalSouth || [204.76, 142.65];
  const pnY = tun?.portalNorthY ?? 9.62;
  const psY = tun?.portalSouthY ?? 3.62;

  const tunStart = track.nearest(pn[0], -pn[1]);
  const tunEnd = track.nearest(ps[0], -ps[1]);
  const tunSpan = (tunEnd - tunStart + track.N) % track.N;
  const isTrackIdxInTunnel = (i) => ((i - tunStart + track.N) % track.N) <= tunSpan;

  const waterPolys = [
    ...(map.harbors || []).map((hb) => ({ p: toPairs(hb.p) })).filter((w) => w.p.length >= 3),
    ...(map.seaPoly?.length >= 3 ? [{ p: toPairs(map.seaPoly) }] : []),
  ];
  const waterIndex = polygonIndex(waterPolys);
  const isWaterPt = (x, n) => Boolean(waterIndex(x, n));

  const exclusionZones = [];
  if (map.pitBuilding?.p?.length >= 3) {
    const p = cleanPoly(map.pitBuilding.p, 1);
    if (p) exclusionZones.push({ poly: p, bb: bounds(p), pad: 3.5 });
  }
  for (const key of LANDMARK_POLY_KEYS) {
    const raw = map.landmarks?.[key];
    if (!raw?.length) continue;
    const p = cleanPoly(raw, 1);
    if (p) exclusionZones.push({ poly: p, bb: bounds(p), pad: key === 'casinoSquare' ? 0.4 : 2.2 });
  }

  const standZones = (standLayout || [])
    .filter((s) => s.polygon?.length >= 3)
    .map((s) => {
      const p = cleanPoly(s.polygon, 1);
      return p ? { poly: p, bb: bounds(p), pad: 3.0, target: s.target } : null;
    })
    .filter(Boolean);

  const rascasse = map.landmarks?.rascasse || null;

  return {
    trackIndex,
    pitIndex,
    pn,
    ps,
    pnY,
    psY,
    isTrackIdxInTunnel,
    isWaterPt,
    exclusionZones,
    standZones,
    rascasse,
    groundAt,
  };
}

function buildMonacoBuildings(sceneryGroup, track, map, ctx) {
  const camBuildings = [];
  const batch = meshBatch(sceneryGroup, { castShadow: true, receiveShadow: true });

  // 12 shared building materials (12 Draw Calls total after meshBatch.flush())
  const terracottaRoofMat = makeTerracottaRoofMat();
  const flatRoofMat = makeFlatRoofMat();
  const trimMat = floodlit(std('#e0d8c9', { roughness: 0.85 }), 0.18);

  const medMats = [
    makeMedFacadeMat({ wall: '#efe4cf', shutter: '#4a6752', seed: 101 }),
    makeMedFacadeMat({ wall: '#e5bb6f', shutter: '#435c70', seed: 202 }),
    makeMedFacadeMat({ wall: '#e8b08d', shutter: '#5a6747', seed: 303 }),
    makeMedFacadeMat({ wall: '#dc9d85', shutter: '#3d5444', seed: 404 }),
    makeMedFacadeMat({ wall: '#c7dbe5', shutter: '#ede7db', seed: 505 }),
    makeMedFacadeMat({ wall: '#e5cfa9', shutter: '#704938', seed: 606 }),
  ];

  const towerMats = [
    makeTowerFacadeMat({ slab: '#ece9e2', glass: '#335068', rail: '#6f7882', mullion: '#cfd4da', seed: 707 }),
    makeTowerFacadeMat({ slab: '#ded2be', glass: '#474b52', rail: '#594a3c', mullion: '#9b8d79', seed: 808 }),
    makeTowerFacadeMat({ slab: '#cbd4dc', glass: '#2c4966', rail: '#5a6672', mullion: '#a6b1bc', seed: 909 }),
  ];

  let buildingCount = 0;
  const skipped = {
    degenerate: 0,
    water: 0,
    landmark: 0,
    stand: 0,
    pit: 0,
    track: 0,
    tunnelPortal: 0,
    tunnelBore: 0,
  };

  for (const b of map.buildings || []) {
    const poly = cleanPoly(b.p, 4.0);
    if (!poly) {
      skipped.degenerate++;
      continue;
    }

    const bb = bounds(poly);
    const [cx, cn] = polyCentroid(poly);
    const cz = -cn;
    const { gMin: rawGMin, gMax, gCen } = sampleGroundRange(poly, cx, cn, ctx.groundAt);

    // 1. Water exclusion (Port Hercule / Fontvieille / Petit Portier / Mediterranean Sea)
    let waterVerts = 0;
    for (const [vx, vn] of poly) {
      if (ctx.isWaterPt(vx, vn)) waterVerts++;
    }
    if (ctx.isWaterPt(cx, cn) || waterVerts >= poly.length * 0.4 || gCen <= 0.15) {
      skipped.water++;
      continue;
    }

    // 2. Core landmarks + pitBuilding + Rascasse exclusion
    if (ctx.rascasse && Math.hypot(cx - ctx.rascasse[0], cn - ctx.rascasse[1]) < 16) {
      skipped.landmark++;
      continue;
    }
    if (ctx.exclusionZones.some((z) => polysOverlapOrNear(poly, bb, [cx, cn], z.poly, z.bb, z.pad))) {
      skipped.landmark++;
      continue;
    }

    // 3. Stand layout polygon exclusion (+3 m buffer)
    if (ctx.standZones.some((z) => polysOverlapOrNear(poly, bb, [cx, cn], z.poly, z.bb, z.pad))) {
      skipped.stand++;
      continue;
    }

    // 4. Pit lane exclusion (< 12.5 m)
    const samplePts = samplePolyPoints(poly, cx, cn);
    let minPitD = Infinity;
    for (const [sx, sn] of samplePts) {
      const ph = ctx.pitIndex(sx, -sn);
      if (ph && ph.d < minPitD) minPitD = ph.d;
    }
    if (minPitD < 12.5) {
      skipped.pit++;
      continue;
    }

    // 5. Track & Tunnel Louis II corridor exclusion
    const thCen = ctx.trackIndex(cx, cz);
    const dCen = thCen ? thCen.d : track.distTo(cx, cz, 4);
    let minEdgeD = dCen;
    let nearestHit = thCen;
    for (let k = 1; k < samplePts.length; k++) {
      const [sx, sn] = samplePts[k];
      const hit = ctx.trackIndex(sx, -sn);
      if (hit && hit.d < minEdgeD) {
        minEdgeD = hit.d;
        nearestHit = hit;
      }
    }

    const dPortalN = Math.hypot(cx - ctx.pn[0], cn - ctx.pn[1]);
    const dPortalS = Math.hypot(cx - ctx.ps[0], cn - ctx.ps[1]);
    let minPortalND = dPortalN;
    let minPortalSD = dPortalS;
    for (const [vx, vn] of poly) {
      minPortalND = Math.min(minPortalND, Math.hypot(vx - ctx.pn[0], vn - ctx.pn[1]));
      minPortalSD = Math.min(minPortalSD, Math.hypot(vx - ctx.ps[0], vn - ctx.ps[1]));
    }

    const minH = b.m || 0;
    const inTunnelZone = nearestHit ? ctx.isTrackIdxInTunnel(nearestHit.i) : false;
    const tunTrackY = nearestHit ? nearestHit.height : 6.0;
    let overTunnelPlatform = false;

    if (minPortalND <= 25 || minPortalSD <= 25) {
      const portalY = minPortalND <= minPortalSD ? ctx.pnY : ctx.psY;
      const highBridge = minH >= portalY + 7.5 || (rawGMin >= portalY + 9.0 && minEdgeD >= 11.5);
      if (minEdgeD < 16.0 && !highBridge) {
        skipped.tunnelPortal++;
        continue;
      }
      if (highBridge) overTunnelPlatform = true;
    } else if (inTunnelZone && (dCen < 14.5 || minEdgeD < 12.5)) {
      if (b.kind === 'bridge') {
        skipped.tunnelBore++;
        continue;
      }
      // Allow buildings whose entire footprint rests cleanly on the overburden plateau above Tunnel Louis II
      const clearOverTunnel = minH >= tunTrackY + 8.0 || rawGMin >= tunTrackY + 8.5;
      if (!clearOverTunnel) {
        skipped.tunnelBore++;
        continue;
      }
      overTunnelPlatform = true;
    } else if (dCen < 11.5 || minEdgeD < 7.5) {
      skipped.track++;
      continue;
    }

    const obb = computeOBB(poly);
    const area = polyAreaAbs(poly);
    const minSpan = Math.min(obb.len, obb.span);

    // Prevent orphaned/pinched cliff-edge slivers (e.g. T1 wedge 161883155, orphaned 6.6m annex 835116296, tiny near-fence sheds)
    if (
      b.id === 161883155 ||
      b.id === 835116296 ||
      (area < 55 && minEdgeD < 10.5) ||
      (area < 170 && minSpan < 8.5 && gMax - rawGMin > 10.0 && minEdgeD < 22.0)
    ) {
      skipped.track++;
      continue;
    }

    // Slope-grounded facade baseline: anchor down to gMin - 1.2m while balancing steep slope height datum
    const clampedGMin = gCen > 0.4 && rawGMin < -0.2 ? -0.2 : rawGMin;
    let baseBottom = clampedGMin - 1.2;
    const slopeExcess = Math.max(0, gMax - gCen);
    const refGround = gCen + Math.min(slopeExcess, 5.0);
    let plinthTop = Math.max(refGround + 0.4, baseBottom + 0.45);
    if (overTunnelPlatform) {
      const minRoofClear = Math.max(tunTrackY + 8.0, minH > 0 ? minH : -Infinity);
      baseBottom = Math.max(baseBottom, minRoofClear);
      plinthTop = Math.max(plinthTop, baseBottom + 0.45);
    }

    const br = rng(((b.id || buildingCount + 1) * 2654435761) >>> 0);
    const kind = b.kind || 'yes';
    const rawH = Math.max(3.2, b.h || 12.0);
    const isDefaultH = rawH === 12 || rawH === 16 || rawH === 18;
    let hEff = rawH;
    if (isDefaultH && !UTILITY_KINDS.has(kind)) {
      if (kind === 'apartments' || kind === 'hotel') {
        hEff = gCen < 55 ? rawH * (0.95 + br() * 0.55) : rawH * (0.82 + br() * 0.36);
      } else if (gCen < 55) {
        hEff = rawH * (0.92 + br() * 0.58);
      } else {
        hEff = rawH * (0.74 + br() * 0.44);
      }
    }
    const eaveY = Math.max(baseBottom + 1.8, gMax + 2.8, plinthTop + hEff);

    const obbArea = Math.max(1, obb.len * obb.span);
    const compactness = area / obbArea;
    const isUtility = UTILITY_KINDS.has(kind) || hEff < 5.5;
    const isSacred = kind === 'chapel' || kind === 'church' || kind === 'cathedral';
    const isTower = !isUtility && !isSacred && (hEff >= 25.0 || (kind !== 'apartments' && TOWER_KINDS.has(kind) && hEff >= 18.0));

    const bayShift = Math.floor(br() * 4) / 4;
    let wallMat;
    let tileU = 10.4;
    let tileV = 9.6;

    if (isUtility) {
      wallMat = trimMat;
      tileU = 8.0;
      tileV = 4.5;
    } else if (isTower) {
      wallMat = towerMats[Math.floor(br() * towerMats.length)];
      tileU = 12.0;
      tileV = 12.8;
    } else if (isSacred) {
      wallMat = medMats[0];
      tileU = 10.4;
      tileV = 9.6;
    } else {
      wallMat = medMats[Math.floor(br() * medMats.length)];
    }

    const bodyGeo = buildBuildingVolume(poly, baseBottom, eaveY, tileU, tileV, false, bayShift);
    if (!bodyGeo) continue;
    batch.add(wallMat, bodyGeo);

    let ridge = 0;
    const wantPitched = !isUtility && !isTower && (isSacred || (hEff < 20.5 && br() < 0.72));

    if (wantPitched && minSpan >= 3.2) {
      ridge = Math.min(3.4, Math.max(1.1, minSpan * (isSacred ? 0.36 : 0.22)));
      const addChimney = !isSacred && br() < 0.45;
      if (compactness >= 0.76) {
        addOBBGableRoof(batch, terracottaRoofMat, trimMat, obb, eaveY, ridge, addChimney);
      } else if (compactness >= 0.64 && minSpan >= 4.2 && isConvexPoly(poly)) {
        addFootprintHippedRoof(batch, terracottaRoofMat, trimMat, poly, eaveY, ridge, addChimney);
      } else {
        ridge = 0;
        addFlatRoofCap(batch, flatRoofMat, trimMat, poly, eaveY);
      }
      if (isSacred) {
        batch.add(trimMat, new THREE.BoxGeometry(1.1, 2.5, 1.1).translate(cx, eaveY + ridge + 1.0, cz));
        batch.add(terracottaRoofMat, new THREE.ConeGeometry(0.9, 2.3, 4).rotateY(Math.PI * 0.25).translate(cx, eaveY + ridge + 3.4, cz));
      }
    } else {
      addFlatRoofCap(batch, flatRoofMat, trimMat, poly, eaveY, isTower && hEff >= 26, obb, area);
    }

    camBuildings.push({
      p: poly.flat(),
      m: overTunnelPlatform ? Math.max(1.0, +(baseBottom - 0.5).toFixed(2)) : 0,
      h: +(eaveY + ridge).toFixed(2),
    });
    buildingCount++;
  }

  batch.flush();
  return { camBuildings, buildingCount, skipped };
}

function createSightlineZones(standLayout) {
  const zones = [];
  for (const s of standLayout || []) {
    if (!s.polygon?.length || !s.target) continue;
    const poly = cleanPoly(s.polygon, 1);
    if (!poly) continue;
    const [cx, cn] = polyCentroid(poly);
    const dx = s.target[0] - cx;
    const dn = s.target[1] - cn;
    const len = Math.hypot(dx, dn) || 1;
    const fwd = [dx / len, dn / len];
    const side = [-fwd[1], fwd[0]];
    const sVals = poly.map(([px, pn]) => (px - cx) * side[0] + (pn - cn) * side[1]);
    const fVals = poly.map(([px, pn]) => (px - cx) * fwd[0] + (pn - cn) * fwd[1]);
    const fMax = Math.max(...fVals);
    const targetFwd = (s.target[0] - cx) * fwd[0] + (s.target[1] - cn) * fwd[1];
    const frontClear = Math.max(22, Math.min(44, targetFwd - fMax + 10));
    zones.push({
      poly,
      cx,
      cn,
      fwd,
      side,
      sMin: Math.min(...sVals) - 6.0,
      sMax: Math.max(...sVals) + 6.0,
      fMin: Math.min(...fVals) - 5.0,
      fMax: fMax + frontClear,
    });
  }
  return zones;
}

function buildCurvedPalmTrunkGeo() {
  const parts = [];
  const segs = 6;
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs;
    const t1 = (s + 1) / segs;
    const r0 = mix(0.28, 0.14, t0);
    const r1 = mix(0.28, 0.14, t1);
    const x0 = Math.pow(t0, 1.8) * 0.85;
    const x1 = Math.pow(t1, 1.8) * 0.85;
    const y0 = t0;
    const y1 = t1;
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const cyl = new THREE.CylinderGeometry(r1, r0, segLen * 1.08, 6);
    cyl.rotateZ(-Math.atan2(x1 - x0, y1 - y0));
    cyl.translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0);
    parts.push(cyl);
  }
  return safeMerge(parts);
}

function buildPalmCrownGeo() {
  const fronds = [];
  const count = 10;
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + (k % 2) * 0.12;
    const tilt = k % 2 === 0 ? 0.92 : 0.68;
    const len = k % 2 === 0 ? 2.9 : 2.4;
    const f = new THREE.ConeGeometry(0.58, len, 4);
    f.scale(0.42, 1.0, 1.15);
    f.translate(0, len * 0.42, 0);
    f.rotateZ(-tilt);
    f.rotateY(a);
    fronds.push(f);
  }
  fronds.push(new THREE.DodecahedronGeometry(0.45, 0).translate(0, 0.25, 0));
  return safeMerge(fronds);
}

/**
 * Mediterranean cypress, umbrella pine, olive/laurel, and coastal date palms
 * placed across map.areas ('forest', 'grass') and harbor/Casino/promenade corridors.
 * Strictly castShadow = false on all tree layers.
 */
function buildMediterraneanTrees(sceneryGroup, track, map, ctx, standLayout, renderedBuildings) {
  const forestPolys = (map.areas || []).filter((a) => a.kind === 'forest' && a.p?.length >= 3);
  const grassPolys = (map.areas || []).filter((a) => a.kind === 'grass' && a.p?.length >= 3);

  const roadSegs = [];
  for (const r of map.roads || []) {
    if (!r.p || r.p.length < 2) continue;
    const hw = (r.w || 4.5) * 0.5 + 2.6;
    for (let i = 0; i < r.p.length - 1; i++) {
      roadSegs.push([r.p[i][0], -r.p[i][1], r.p[i + 1][0], -r.p[i + 1][1], hw]);
    }
  }

  const segGrid = new Map();
  const cellS = 32;
  const sKey = (ix, iz) => `${ix}|${iz}`;
  for (const seg of roadSegs) {
    const pad = seg[4];
    const x0 = Math.floor((Math.min(seg[0], seg[2]) - pad) / cellS);
    const x1 = Math.floor((Math.max(seg[0], seg[2]) + pad) / cellS);
    const z0 = Math.floor((Math.min(seg[1], seg[3]) - pad) / cellS);
    const z1 = Math.floor((Math.max(seg[1], seg[3]) + pad) / cellS);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = sKey(ix, iz);
        if (!segGrid.has(k)) segGrid.set(k, []);
        segGrid.get(k).push(seg);
      }
    }
  }

  const nearRoad = (x, z, extraPad = 0) => {
    const arr = segGrid.get(sKey(Math.floor(x / cellS), Math.floor(z / cellS)));
    if (!arr) return false;
    for (const seg of arr) {
      const thresh = Math.max(0.5, seg[4] + extraPad);
      if (distToSegSq2D(x, z, seg[0], seg[1], seg[2], seg[3]) < thresh * thresh) return true;
    }
    return false;
  };

  const blockedPolys = [];
  for (const b of renderedBuildings || map.buildings || []) {
    const p = toPairs(b.p);
    if (p.length >= 3) blockedPolys.push({ p });
  }
  for (const a of map.areas || []) {
    if (a.kind === 'parking' && a.p?.length >= 3) blockedPolys.push({ p: a.p });
  }
  if (map.pitBuilding?.p?.length >= 3) blockedPolys.push({ p: map.pitBuilding.p });
  for (const key of LANDMARK_POLY_KEYS) {
    const lp = map.landmarks?.[key];
    if (lp?.length >= 3 && key !== 'casinoSquare') blockedPolys.push({ p: lp });
  }
  for (const s of standLayout || []) {
    if (s.polygon?.length >= 3) blockedPolys.push({ p: s.polygon });
  }
  const blockedIndex = polygonIndex(blockedPolys);
  const sightZones = createSightlineZones(standLayout);

  const isBlockedPoint = (x, n, roadExtraPad = 0) => {
    const z = -n;
    const gy = ctx.groundAt(x, z);
    if (gy < 1.0) return true;
    if (ctx.isWaterPt(x, n)) return true;
    for (const [dx, dn] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) {
      if (ctx.isWaterPt(x + dx, n + dn)) return true;
    }

    const th = ctx.trackIndex(x, z);
    const dTrack = th ? th.d : track.distTo(x, z, 4);
    const runoff = th ? Math.max(track.gwL?.[th.i] ?? 0, track.gwR?.[th.i] ?? 0) : 0;
    const hw = th ? track.widthAt(th.i) : track.hw;
    const inTun = th ? ctx.isTrackIdxInTunnel(th.i) : false;
    const dPortalN = Math.hypot(x - ctx.pn[0], n - ctx.pn[1]);
    const dPortalS = Math.hypot(x - ctx.ps[0], n - ctx.ps[1]);
    if (dPortalN < 24 || dPortalS < 24) {
      if (dTrack < hw + 15) return true;
    } else if (inTun) {
      if (dTrack < hw + 11.5 && (!th || gy < th.height + 9.0)) return true;
    } else if (dTrack < hw + runoff + 11.5) {
      return true;
    }

    const ph = ctx.pitIndex(x, z);
    if (ph && ph.d < 14) return true;
    if (ctx.rascasse && Math.hypot(x - ctx.rascasse[0], n - ctx.rascasse[1]) < 15) return true;
    if (blockedIndex(x, n)) return true;
    if (
      blockedIndex(x + 2.4, n) ||
      blockedIndex(x - 2.4, n) ||
      blockedIndex(x, n + 2.4) ||
      blockedIndex(x, n - 2.4)
    ) {
      return true;
    }
    if (nearRoad(x, z, roadExtraPad)) return true;

    for (const sz of sightZones) {
      if (contains(sz.poly, x, n) || distPointToPolyEdge(x, n, sz.poly) < 4.5) return true;
      const rx = x - sz.cx;
      const rn = n - sz.cn;
      const sProj = rx * sz.side[0] + rn * sz.side[1];
      const fProj = rx * sz.fwd[0] + rn * sz.fwd[1];
      if (sProj >= sz.sMin && sProj <= sz.sMax && fProj >= sz.fMin && fProj <= sz.fMax) return true;
    }
    return false;
  };

  // Spatial grid to prevent tree-on-tree overlap
  const CELL = 5.2;
  const grid = new Map();
  const hasNeighbor = (x, n, minDist = 4.6) => {
    const gx = Math.floor(x / CELL);
    const gn = Math.floor(n / CELL);
    const min2 = minDist * minDist;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dn = -1; dn <= 1; dn++) {
        const list = grid.get(`${gx + dx}|${gn + dn}`);
        if (list && list.some(([ox, on]) => (ox - x) ** 2 + (on - n) ** 2 < min2)) return true;
      }
    }
    return false;
  };
  const markGrid = (x, n) => {
    const k = `${Math.floor(x / CELL)}|${Math.floor(n / CELL)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, n]);
  };

  const r = rng(20260524);
  const forestIdx = polygonIndex(forestPolys);
  const grassIdx = polygonIndex(grassPolys);

  const cypresses = [];
  const pines = [];
  const olives = [];
  const palms = [];

  // 1. Hillside woods & cliff forests (map.areas 'forest') + coastal parks & Casino gardens ('grass')
  const X_MIN = -1260;
  const X_MAX = 1260;
  const N_MIN = -1120;
  const N_MAX = 1260;
  const step = 11.5;

  for (let gx = X_MIN; gx <= X_MAX; gx += step) {
    for (let gn = N_MIN; gn <= N_MAX; gn += step) {
      const px = gx + (r() - 0.5) * (step * 0.8);
      const pn = gn + (r() - 0.5) * (step * 0.8);
      const inForest = Boolean(forestIdx(px, pn));
      const inGrass = !inForest && Boolean(grassIdx(px, pn));
      if (!inForest && !inGrass) continue;

      const pz = -pn;
      const th = ctx.trackIndex(px, pz);
      const dTrack = th ? th.d : track.distTo(px, pz, 4);
      const keepProb = inGrass
        ? (dTrack < 450 ? 0.84 : 0.48)
        : (dTrack < 420 ? 0.86 : dTrack < 780 ? 0.54 : 0.25);
      if (r() > keepProb) continue;

      if (hasNeighbor(px, pn, inGrass ? 5.6 : 5.0)) continue;
      if (isBlockedPoint(px, pn, 0)) continue;

      const py = ctx.groundAt(px, pz) - 0.25;
      const yaw = r() * Math.PI * 2;
      const tint = r();
      markGrid(px, pn);

      const nearCoastOrCasino = py < 72 && px > -550 && px < 700 && pn > -680 && pn < 850;
      if (inGrass && nearCoastOrCasino) {
        const pick = r();
        if (pick < 0.48) {
          palms.push({ px, py, pz, h: 6.8 + r() * 3.8, yaw, lean: 0.7 + r() * 0.55, tint });
        } else if (pick < 0.72) {
          cypresses.push({ px, py, pz, scale: 0.85 + r() * 0.55, yaw, tint });
        } else if (pick < 0.88) {
          pines.push({ px, py, pz, scale: 0.85 + r() * 0.45, yaw, tint });
        } else {
          olives.push({ px, py, pz, scale: 0.8 + r() * 0.45, yaw, tint });
        }
      } else {
        const pick = r();
        if (pick < 0.40) {
          cypresses.push({ px, py, pz, scale: 0.8 + r() * 0.65, yaw, tint });
        } else if (pick < 0.78) {
          pines.push({ px, py, pz, scale: 0.85 + r() * 0.65, yaw, tint });
        } else {
          olives.push({ px, py, pz, scale: 0.82 + r() * 0.55, yaw, tint });
        }
      }
      if (cypresses.length + pines.length + olives.length + palms.length >= 4800) break;
    }
    if (cypresses.length + pines.length + olives.length + palms.length >= 4800) break;
  }

  // 2. Coastal waterfront & promenade Date Palms along Harbor Quay, Casino approach, and Larvotto
  for (const road of map.roads || []) {
    if (!['primary', 'secondary', 'tertiary', 'pedestrian'].includes(road.kind)) continue;
    if (!road.p || road.p.length < 2) continue;
    const [ax, an] = road.p[0];
    if (ax < -460 || ax > 660 || an < -540 || an > 760) continue;
    const samples = sampleLine(road.p, 17.5);
    const hw = (road.w || 6) * 0.5;
    for (let i = 1; i < samples.length - 1; i++) {
      const p = samples[i];
      const gy = ctx.groundAt(p.x, p.z);
      if (gy < 1.2 || gy > 68) continue;
      const prev = samples[i - 1];
      const next = samples[i + 1];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      const nx = -tz / tl;
      const nz = tx / tl;
      for (const side of [-1, 1]) {
        const off = hw + 2.5;
        const px = p.x + nx * side * off;
        const pz = p.z + nz * side * off;
        const pn = -pz;
        if (hasNeighbor(px, pn, 8.5)) continue;
        if (isBlockedPoint(px, pn, -1.3)) continue;
        markGrid(px, pn);
        palms.push({
          px,
          py: ctx.groundAt(px, pz) - 0.18,
          pz,
          h: 6.5 + r() * 3.2,
          yaw: r() * Math.PI * 2,
          lean: 0.65 + r() * 0.5,
          tint: r(),
        });
        if (palms.length >= 750) break;
      }
      if (palms.length >= 750) break;
    }
    if (palms.length >= 750) break;
  }

  // 3. Open hillside terrace pockets along the Beau Rivage / Sainte-Dévote slope
  for (let gx = -320; gx <= 40; gx += 10.5) {
    for (let gn = 70; gn <= 175; gn += 10.5) {
      const px = gx + (r() - 0.5) * 6.4;
      const pn = gn + (r() - 0.5) * 6.4;
      const pz = -pn;
      const gy = ctx.groundAt(px, pz);
      if (gy < 12 || gy > 62) continue;
      if (hasNeighbor(px, pn, 6.2)) continue;
      if (isBlockedPoint(px, pn, 0.5)) continue;
      markGrid(px, pn);
      const py = gy - 0.25;
      const yaw = r() * Math.PI * 2;
      const tint = r();
      const pick = r();
      if (pick < 0.45) {
        cypresses.push({ px, py, pz, scale: 0.85 + r() * 0.55, yaw, tint });
      } else if (pick < 0.80) {
        pines.push({ px, py, pz, scale: 0.85 + r() * 0.55, yaw, tint });
      } else {
        olives.push({ px, py, pz, scale: 0.82 + r() * 0.45, yaw, tint });
      }
    }
  }

  const trunkCount = cypresses.length + pines.length + olives.length;
  const totalTrees = trunkCount + palms.length;
  if (!totalTrees) return { treeCount: 0, cypressCount: 0, pineCount: 0, oliveCount: 0, palmCount: 0 };

  const trunkMat = floodlit(std('#5d432e', { roughness: 0.94 }), 0.14);
  const foliageMat = floodlit(std('#ffffff', { roughness: 0.88 }), 0.22);
  const palmTrunkMat = floodlit(std('#765a40', { roughness: 0.92 }), 0.16);
  const palmFoliageMat = floodlit(std('#ffffff', { roughness: 0.82 }), 0.24);

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  // Shared conifer/olive trunks (InstancedMesh #1)
  if (trunkCount > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.28, 1.0, 6).translate(0, 0.5, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trunkCount);
    trunks.name = 'monaco-tree-trunks';
    trunks.castShadow = false;
    trunks.receiveShadow = false;
    let idx = 0;
    for (const t of cypresses) {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scale * 0.85, t.scale * 2.4, t.scale * 0.85);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx++, dummy.matrix);
    }
    for (const t of pines) {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scale * 1.1, t.scale * 5.6, t.scale * 1.1);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx++, dummy.matrix);
    }
    for (const t of olives) {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scale * 1.0, t.scale * 3.0, t.scale * 1.0);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx++, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    sceneryGroup.add(trunks);
  }

  // Mediterranean Cypress spires (InstancedMesh #2)
  if (cypresses.length > 0) {
    const cypGeo = safeMerge([
      new THREE.ConeGeometry(1.05, 4.2, 7).translate(0, 3.6, 0),
      new THREE.ConeGeometry(0.88, 4.6, 7).translate(0, 6.2, 0),
      new THREE.ConeGeometry(0.55, 3.8, 7).translate(0, 8.8, 0),
    ]);
    const cypMesh = new THREE.InstancedMesh(cypGeo, foliageMat, cypresses.length);
    cypMesh.name = 'monaco-cypress-canopy';
    cypMesh.castShadow = false;
    cypMesh.receiveShadow = true;
    const cypPalette = ['#1d3e23', '#244829', '#19351e', '#2b532f'];
    cypresses.forEach((t, i) => {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scale, t.scale * (0.95 + t.tint * 0.25), t.scale);
      dummy.updateMatrix();
      cypMesh.setMatrixAt(i, dummy.matrix);
      cTmp.set(cypPalette[(t.tint * cypPalette.length) | 0]).convertSRGBToLinear();
      cypMesh.setColorAt(i, cTmp);
    });
    cypMesh.instanceMatrix.needsUpdate = true;
    if (cypMesh.instanceColor) cypMesh.instanceColor.needsUpdate = true;
    sceneryGroup.add(cypMesh);
  }

  // Mediterranean Umbrella Pines (InstancedMesh #3)
  if (pines.length > 0) {
    const pineGeo = safeMerge([
      new THREE.CylinderGeometry(1.9, 2.7, 1.4, 8).translate(0, 5.8, 0),
      new THREE.DodecahedronGeometry(2.35, 1).scale(1.15, 0.45, 1.15).translate(0, 6.7, 0),
    ]);
    const pineMesh = new THREE.InstancedMesh(pineGeo, foliageMat, pines.length);
    pineMesh.name = 'monaco-umbrella-pine-canopy';
    pineMesh.castShadow = false;
    pineMesh.receiveShadow = true;
    const pinePalette = ['#395d35', '#446b3b', '#2e4e2a', '#4f7443'];
    pines.forEach((t, i) => {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      pineMesh.setMatrixAt(i, dummy.matrix);
      cTmp.set(pinePalette[(t.tint * pinePalette.length) | 0]).convertSRGBToLinear();
      pineMesh.setColorAt(i, cTmp);
    });
    pineMesh.instanceMatrix.needsUpdate = true;
    if (pineMesh.instanceColor) pineMesh.instanceColor.needsUpdate = true;
    sceneryGroup.add(pineMesh);
  }

  // Olive / Laurel broadleaf (InstancedMesh #4)
  if (olives.length > 0) {
    const oliveGeo = safeMerge([
      new THREE.DodecahedronGeometry(1.9, 1).scale(1.1, 0.8, 1.1).translate(0, 4.2, 0),
      new THREE.DodecahedronGeometry(1.35, 1).translate(0.45, 5.2, -0.3),
    ]);
    const oliveMesh = new THREE.InstancedMesh(oliveGeo, foliageMat, olives.length);
    oliveMesh.name = 'monaco-olive-canopy';
    oliveMesh.castShadow = false;
    oliveMesh.receiveShadow = true;
    const olivePalette = ['#577445', '#648252', '#4c673d', '#6f8b5b'];
    olives.forEach((t, i) => {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      oliveMesh.setMatrixAt(i, dummy.matrix);
      cTmp.set(olivePalette[(t.tint * olivePalette.length) | 0]).convertSRGBToLinear();
      oliveMesh.setColorAt(i, cTmp);
    });
    oliveMesh.instanceMatrix.needsUpdate = true;
    if (oliveMesh.instanceColor) oliveMesh.instanceColor.needsUpdate = true;
    sceneryGroup.add(oliveMesh);
  }

  // Coastal Date Palms: curved trunk + pinnate feather crown (InstancedMesh #5 & #6)
  if (palms.length > 0) {
    const palmTrunkGeo = buildCurvedPalmTrunkGeo();
    const palmCrownGeo = buildPalmCrownGeo();
    const palmTrunks = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palms.length);
    palmTrunks.name = 'monaco-palm-trunks';
    palmTrunks.castShadow = false;
    palmTrunks.receiveShadow = false;

    const palmCrowns = new THREE.InstancedMesh(palmCrownGeo, palmFoliageMat, palms.length);
    palmCrowns.name = 'monaco-palm-crowns';
    palmCrowns.castShadow = false;
    palmCrowns.receiveShadow = true;

    const palmPalette = ['#3f6e33', '#4d7d3a', '#355f2c', '#5a8742'];
    palms.forEach((t, i) => {
      dummy.position.set(t.px, t.py, t.pz);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.lean, t.h, t.lean);
      dummy.updateMatrix();
      palmTrunks.setMatrixAt(i, dummy.matrix);

      // Trunk apex shifts by local (+0.85 * lean, h, 0) rotated by yaw around Y
      const tipOffX = Math.cos(t.yaw) * 0.85 * t.lean;
      const tipOffZ = -Math.sin(t.yaw) * 0.85 * t.lean;
      const cScale = 0.85 + (t.h - 6.5) * 0.06;
      dummy.position.set(t.px + tipOffX, t.py + t.h - 0.15, t.pz + tipOffZ);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.setScalar(cScale);
      dummy.updateMatrix();
      palmCrowns.setMatrixAt(i, dummy.matrix);

      cTmp.set(palmPalette[(t.tint * palmPalette.length) | 0]).convertSRGBToLinear();
      palmCrowns.setColorAt(i, cTmp);
    });
    palmTrunks.instanceMatrix.needsUpdate = true;
    palmCrowns.instanceMatrix.needsUpdate = true;
    if (palmCrowns.instanceColor) palmCrowns.instanceColor.needsUpdate = true;
    sceneryGroup.add(palmTrunks, palmCrowns);
  }

  return {
    treeCount: totalTrees,
    cypressCount: cypresses.length,
    pineCount: pines.length,
    oliveCount: olives.length,
    palmCount: palms.length,
  };
}

/**
 * Riviera warm-white streetlamps along primary/secondary/tertiary roads & coastal boulevards,
 * plus uNight-driven additive bokeh glow points across Monaco & Beausoleil amphitheater hills.
 */
function buildMonacoNightLights(sceneryGroup, track, map, ctx, standLayout) {
  const bldgPolys = [];
  for (const b of map.buildings || []) {
    const p = toPairs(b.p);
    if (p.length >= 3) bldgPolys.push({ p });
  }
  if (map.pitBuilding?.p?.length >= 3) bldgPolys.push({ p: map.pitBuilding.p });
  for (const s of standLayout || []) {
    if (s.polygon?.length >= 3) bldgPolys.push({ p: s.polygon });
  }
  const bldgIndex = polygonIndex(bldgPolys);

  const lampSpots = [];
  const CELL = 24;
  const placed = new Set();
  const tryCell = (x, n) => {
    const key = `${Math.floor(x / CELL)}|${Math.floor(n / CELL)}`;
    if (placed.has(key)) return false;
    placed.add(key);
    return true;
  };

  for (const road of map.roads || []) {
    if (!['primary', 'secondary', 'tertiary', 'pedestrian'].includes(road.kind)) continue;
    if (!road.p || road.p.length < 2) continue;
    const samples = sampleLine(road.p, 32);
    const hw = (road.w || 6.5) * 0.5;
    for (let i = 1; i < samples.length - 1; i++) {
      const p = samples[i];
      const prev = samples[i - 1];
      const next = samples[i + 1];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      const nx = -tz / tl;
      const nz = tx / tl;
      const side = i % 2 === 0 ? 1 : -1;
      const off = hw + 1.0;
      const wx = p.x + nx * side * off;
      const wz = p.z + nz * side * off;
      const wn = -wz;
      if (wx < -1180 || wx > 1180 || wn < -1050 || wn > 1180) continue;

      const gy = ctx.groundAt(wx, wz);
      if (gy < 1.0) continue;
      if (ctx.isWaterPt(wx, wn)) continue;

      const th = ctx.trackIndex(wx, wz);
      const dTrack = th ? th.d : track.distTo(wx, wz, 4);
      const inTun = th ? ctx.isTrackIdxInTunnel(th.i) : false;
      if (Math.hypot(wx - ctx.pn[0], wn - ctx.pn[1]) < 20 || Math.hypot(wx - ctx.ps[0], wn - ctx.ps[1]) < 20) continue;
      if (inTun) {
        if (dTrack < 11 && (!th || gy < th.height + 9.0)) continue;
      } else if (dTrack < 10.5) {
        continue;
      }

      const ph = ctx.pitIndex(wx, wz);
      if (ph && ph.d < 10.0) continue;
      if (bldgIndex(wx, wn) || bldgIndex(wx + 1.5, wn) || bldgIndex(wx - 1.5, wn) || bldgIndex(wx, wn + 1.5) || bldgIndex(wx, wn - 1.5)) {
        continue;
      }
      if (ctx.standZones.some((sz) => contains(sz.poly, wx, wn) || distPointToPolyEdge(wx, wn, sz.poly) < 3.5)) {
        continue;
      }
      if (!tryCell(wx, wn)) continue;

      lampSpots.push({ x: wx, y: gy, z: wz, yaw: Math.atan2(-nx * side, -nz * side) });
      if (lampSpots.length >= 420) break;
    }
    if (lampSpots.length >= 420) break;
  }

  const glowPos = [];
  const glowCols = [];
  const glowSizes = [];
  const cTmp = new THREE.Color();

  if (lampSpots.length > 0) {
    const poleH = 6.2;
    const poleGeo = safeMerge([
      new THREE.CylinderGeometry(0.08, 0.13, poleH, 6).translate(0, poleH * 0.5, 0),
      new THREE.BoxGeometry(0.1, 0.1, 0.75).translate(0, poleH - 0.12, 0.35),
    ]);
    const poleMat = floodlit(std('#343a42', { metalness: 0.55, roughness: 0.45 }), 0.22);
    const globeMat = lampMat('#fff3d6', '#ffd27d', 3.4);

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampSpots.length);
    poles.name = 'monaco-streetlamp-poles';
    poles.castShadow = false;
    poles.receiveShadow = false;

    const globes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 7, 5), globeMat, lampSpots.length);
    globes.name = 'monaco-streetlamp-globes';
    globes.castShadow = false;

    const dummy = new THREE.Object3D();
    lampSpots.forEach((lp, i) => {
      dummy.position.set(lp.x, lp.y - 0.15, lp.z);
      dummy.rotation.set(0, lp.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      const gx = lp.x + Math.sin(lp.yaw) * 0.7;
      const gz = lp.z + Math.cos(lp.yaw) * 0.7;
      const gy = lp.y + poleH - 0.2;
      dummy.position.set(gx, gy, gz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      globes.setMatrixAt(i, dummy.matrix);

      glowPos.push(gx, gy, gz);
      cTmp.set('#ffd98f');
      glowCols.push(cTmp.r, cTmp.g, cTmp.b);
      glowSizes.push(13.5);
    });
    poles.instanceMatrix.needsUpdate = true;
    globes.instanceMatrix.needsUpdate = true;
    sceneryGroup.add(poles, globes);
  }

  // Hillside street & coastal terrace warm twinkle accents tracing Monaco's mountain amphitheater
  const r = rng(202609);
  for (const road of map.roads || []) {
    if (glowSizes.length >= 960) break;
    if (!['residential', 'tertiary', 'secondary', 'steps', 'pedestrian'].includes(road.kind)) continue;
    if (!road.p?.length) continue;
    if (r() > 0.38) continue;
    const pt = road.p[Math.floor(road.p.length * 0.5)];
    const [cx, cn] = pt;
    if (cx < -1180 || cx > 1180 || cn < -1050 || cn > 1180) continue;
    if (ctx.isWaterPt(cx, cn)) continue;
    const th = ctx.trackIndex(cx, -cn);
    if (th && th.d < 14 && !ctx.isTrackIdxInTunnel(th.i)) continue;
    const gy = ctx.groundAt(cx, -cn);
    if (gy < 1.5) continue;
    if (bldgIndex(cx, cn)) continue;
    glowPos.push(cx, gy + 4.2 + r() * 2.4, -cn);
    cTmp.set(r() < 0.72 ? '#ffc875' : '#ffe6b5');
    glowCols.push(cTmp.r, cTmp.g, cTmp.b);
    glowSizes.push(gy > 45 ? 14.5 : 11.5);
  }

  if (glowPos.length > 0) {
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
    gg.setAttribute('aColor', new THREE.Float32BufferAttribute(glowCols, 3));
    gg.setAttribute('aSize', new THREE.Float32BufferAttribute(glowSizes, 1));
    const glowMat = new THREE.ShaderMaterial({
      uniforms: { uNight: night },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        uniform float uNight;
        varying vec3 vCol;
        void main() {
          vCol = aColor;
          if (uNight <= 0.005) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            return;
          }
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * (520.0 / max(24.0, -mv.z)), 2.0, 38.0);
        }
      `,
      fragmentShader: `
        uniform float uNight;
        varying vec3 vCol;
        void main() {
          if (uNight <= 0.005) discard;
          vec2 c = gl_PointCoord - vec2(0.5);
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float falloff = exp(-r2 * 18.0) * (1.0 - smoothstep(0.14, 0.25, r2));
          gl_FragColor = vec4(vCol * uNight * falloff * 0.82, falloff * uNight);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const points = new THREE.Points(gg, glowMat);
    points.name = 'monaco-night-glow-points';
    points.frustumCulled = false;
    sceneryGroup.add(points);
  }

  return { lampCount: lampSpots.length, glowPointCount: glowSizes.length };
}

export function buildScenery(scene, track, map, groundAt, opts = {}) {
  const getGround = typeof groundAt === 'function' ? groundAt : defaultGroundAt;
  const standLayout = Array.isArray(opts.standLayout) ? opts.standLayout : defaultStandLayout;

  const sceneryGroup = new THREE.Group();
  sceneryGroup.name = 'monaco-scenery';
  scene.add(sceneryGroup);

  const ctx = createSpatialContext(track, map, getGround, standLayout);
  const { camBuildings, buildingCount, skipped } = buildMonacoBuildings(sceneryGroup, track, map, ctx);
  const treeStats = buildMediterraneanTrees(sceneryGroup, track, map, ctx, standLayout, camBuildings);
  const lightStats = buildMonacoNightLights(sceneryGroup, track, map, ctx, standLayout);

  let drawCalls = 0;
  sceneryGroup.traverse((obj) => {
    if (obj.isMesh || obj.isPoints) drawCalls++;
  });

  return {
    camBuildings,
    buildingCount,
    treeCount: treeStats.treeCount,
    stats: {
      drawCalls,
      skipped,
      ...treeStats,
      ...lightStats,
    },
  };
}
