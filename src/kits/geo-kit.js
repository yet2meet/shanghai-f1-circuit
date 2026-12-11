import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bounds, contains } from './circuit-kit.js';

export { bounds, contains };

/** Safely normalize and merge BufferGeometries (position, normal, uv) into one mesh geometry. */
export function safeMerge(list, { dispose = false, stripExtraAttrs = true } = {}) {
  const clean = [];
  const toDispose = [];
  for (const g of list || []) {
    if (!g) continue;
    const pos = g.attributes?.position;
    if (!pos || pos.count === 0 || (g.index && g.index.count === 0)) {
      if (dispose) g.dispose();
      continue;
    }
    const ng = g.index ? g.toNonIndexed() : (dispose ? g : g.clone());
    if (ng !== g) toDispose.push(ng);
    else if (dispose) toDispose.push(ng);
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    }
    if (stripExtraAttrs) {
      for (const k of Object.keys(ng.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
      }
    }
    clean.push(ng);
    if (dispose && ng !== g) g.dispose();
  }
  if (!clean.length) return null;
  if (clean.length === 1) return clean[0];
  const merged = mergeGeometries(clean, false);
  for (const g of toDispose) g.dispose();
  return merged;
}

export function toPairs(p) {
  if (!p?.length) return [];
  if (typeof p[0] === 'number') {
    const out = [];
    for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i], p[i + 1]]);
    return out;
  }
  return p;
}

export function closeRing(ring) {
  if (!ring?.length) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
}

export function signedArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    a += ax * bn - bx * an;
  }
  return a * 0.5;
}

export function polyAreaAbs(poly) {
  return Math.abs(signedArea(poly));
}

export function ensureCCW(poly) {
  return signedArea(poly) < 0 ? [...poly].reverse() : poly;
}

export function ensureCW(poly) {
  return signedArea(poly) > 0 ? [...poly].reverse() : poly;
}

export function shapeFromPoly(poly) {
  const s = new THREE.Shape();
  poly.forEach(([x, n], i) => (i ? s.lineTo(x, n) : s.moveTo(x, n)));
  s.closePath();
  return s;
}

export function shapeFromRings([outer, ...holes]) {
  const shape = shapeFromPoly(outer.slice(0, -1));
  shape.holes = holes.map(ring => new THREE.Path(ring.slice(0, -1).map(([x, n]) => new THREE.Vector2(x, n))));
  return shape;
}

export function cleanPoly(raw, minArea = 4.0) {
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

export function polyCentroid(poly) {
  let sx = 0;
  let sn = 0;
  for (const [x, n] of poly) {
    sx += x;
    sn += n;
  }
  return [sx / poly.length, sn / poly.length];
}

export function distToSegSq2D(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  const rx = px - (ax + dx * t);
  const ry = py - (ay + dy * t);
  return rx * rx + ry * ry;
}

export function distPointToPolyEdge(px, pn, poly) {
  let bd2 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const d2 = distToSegSq2D(px, pn, ax, an, bx, bn);
    if (d2 < bd2) bd2 = d2;
  }
  return Math.sqrt(bd2);
}

export function segsIntersect2D(a, b, c, d) {
  const ccw = (p1, p2, p3) => (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

export function polysOverlapOrNear(polyA, bbA, cenA, polyB, bbB, pad = 0) {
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

export function isConvexPoly(poly) {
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

/** Tight Oriented Bounding Box aligned to the polygon's longest edge. */
export function computeOBB(poly) {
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

export function scaleBoxUVs(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  return geo;
}

export function sampleGroundRange(poly, cx, cn, groundAt) {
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

export function samplePolyPoints(poly, cx, cn) {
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

/** Split ExtrudeGeometry into [caps, sides] so roofs and facades use separate materials. */
export function splitCapsSides(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const out = [];
  for (const grp of g.groups.length ? g.groups : [{ start: 0, count: g.attributes.position.count }]) {
    const part = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      const a = g.attributes[name];
      if (!a) continue;
      part.setAttribute(
        name,
        new THREE.Float32BufferAttribute(
          a.array.slice(grp.start * a.itemSize, (grp.start + grp.count) * a.itemSize),
          a.itemSize,
        ),
      );
    }
    out.push(part);
  }
  return out;
}

/** Assign true meter-scale facade UVs: u = horizontal along wall, v = height above base. */
export function wallUV(g, base = 0) {
  const pos = g.attributes.position.array;
  const nor = g.attributes.normal.array;
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < pos.length / 3; i++) {
    const nx = nor[i * 3];
    const nz = nor[i * 3 + 2];
    const L = Math.hypot(nx, nz) || 1;
    uv[i * 2] = pos[i * 3] * (-nz / L) + pos[i * 3 + 2] * (nx / L);
    uv[i * 2 + 1] = pos[i * 3 + 1] - base;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

export function offsetUV(g, du, dv) {
  const uv = g.attributes.uv;
  if (!uv) return g;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv);
  return g;
}
