import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { bounds, contains } from './circuit-kit.js';
import { closeRing, safeMerge } from './geo-kit.js';
import { ribbon } from '../engine/util.js';

export function getOsmGroup(scene) {
  let osm = scene.getObjectByName('osm');
  if (!osm) {
    osm = new THREE.Group();
    osm.name = 'osm';
    scene.add(osm);
  }
  return osm;
}

/**
 * Triangulate an [x, n] polygon onto terrain.js's exact grid diagonal (u + v <= 1)
 * using polygon-clipping along boundary cells so flat surfaces hug hills cleanly.
 */
export function terrainPolyGeo(ring, yAtXZ, {
  cellBlocked = null,
  baseStep = 4,
  targetCells = 1400,
  uvScale = 0.08,
} = {}) {
  if (!ring || ring.length < 3) return null;
  const [x0, n0, x1, n1] = bounds(ring);
  const spanArea = Math.max(1, (x1 - x0) * (n1 - n0));
  const step = Math.max(baseStep, Math.ceil(Math.sqrt(spanArea / targetCells)));
  const gxN = Math.max(1, Math.ceil((x1 - x0) / step));
  const gnN = Math.max(1, Math.ceil((n1 - n0) / step));

  const closedRing = closeRing(ring);
  const polyClip = [[closedRing]];

  const pos = [];
  const uvs = [];
  const idx = [];
  const pushV = (x, n) => {
    const z = -n;
    const i = pos.length / 3;
    pos.push(x, yAtXZ(x, z), z);
    uvs.push(x * uvScale, n * uvScale);
    return i;
  };

  for (let ix = 0; ix < gxN; ix++) {
    const ax = x0 + ix * step;
    const bx = Math.min(x1, ax + step);
    if (bx - ax < 0.05) continue;
    for (let in_ = 0; in_ < gnN; in_++) {
      const an = n0 + in_ * step;
      const bn = Math.min(n1, an + step);
      if (bn - an < 0.05) continue;
      if (cellBlocked && cellBlocked((ax + bx) * 0.5, -(an + bn) * 0.5)) continue;

      const c00 = contains(ring, ax, an);
      const c10 = contains(ring, bx, an);
      const c11 = contains(ring, bx, bn);
      const c01 = contains(ring, ax, bn);

      if (c00 && c10 && c11 && c01) {
        const i00 = pushV(ax, an);
        const i10 = pushV(bx, an);
        const i11 = pushV(bx, bn);
        const i01 = pushV(ax, bn);
        idx.push(i00, i10, i01, i10, i11, i01);
        continue;
      }

      let clipped;
      try {
        const cellClip = [[[[ax, an], [bx, an], [bx, bn], [ax, bn], [ax, an]]]];
        clipped = clipping.intersection(polyClip, cellClip);
      } catch {
        continue;
      }
      if (!clipped?.length) continue;

      for (const multi of clipped) {
        const outer = multi[0];
        if (!outer || outer.length < 4) continue;
        const contour = outer.slice(0, -1).map(([px, pn]) => new THREE.Vector2(px, pn));
        const holes = multi.slice(1).map((h) => h.slice(0, -1).map(([px, pn]) => new THREE.Vector2(px, pn)));
        const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
        const ptsAll = [...contour];
        for (const h of holes) ptsAll.push(...h);
        const base = pos.length / 3;
        for (const pt of ptsAll) pushV(pt.x, pt.y);
        for (const [a, b, c] of tris) idx.push(base + a, base + b, base + c);
      }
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

export function terrainDiskGeo(cx, cz, radius, yAt, sides = 8) {
  const pos = [cx, yAt(cx, cz), cz];
  const uv = [0.5, 0.5];
  const idx = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const x = cx + Math.cos(a) * radius;
    const z = cz + Math.sin(a) * radius;
    pos.push(x, yAt(x, z), z);
    uv.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
    idx.push(0, i + 1, ((i + 1) % sides) + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildSegmentedRibbon(pts, width, yAt, skipAt, opts = {}) {
  const N = pts.length;
  if (N < 2) return null;
  const {
    offset = 0,
    dashed = false,
    endpointDiskRadius = 0,
    endpointClear = null,
    uvMetres = 8,
    diskSides = 8,
    minLength = 0,
  } = opts;
  const geos = [];
  let start = 0;

  const flushRun = (a, b) => {
    if (b - a < 1) return;
    const sub = pts.slice(a, b + 1);
    const path = {
      pts: sub,
      tan: [],
      nor: [],
      dist: [],
      total: 0,
      closed: false,
      N: sub.length,
    };
    let d = 0;
    for (let i = 0; i < sub.length; i++) {
      const p0 = sub[Math.max(0, i - 1)];
      const p1 = sub[Math.min(sub.length - 1, i + 1)];
      const t = new THREE.Vector3().subVectors(p1, p0).setY(0);
      if (t.lengthSq() < 1e-6) t.set(1, 0, 0);
      else t.normalize();
      path.tan.push(t);
      path.nor.push(new THREE.Vector3(t.z, 0, -t.x));
      if (i > 0) d += sub[i].distanceTo(sub[i - 1]);
      path.dist.push(d);
    }
    path.total = d;
    if (minLength > 0 && path.total < minLength) return;
    if (dashed && path.total < 14) return;
    const half = width * 0.5;
    const skip = dashed
      ? (i) => Math.min(path.dist[i], path.total - path.dist[i]) < 4.0 || (path.dist[i] % 10) > 5.0
      : undefined;
    const g = ribbon(path, {
      offA: offset + half,
      offB: offset - half,
      uv: uvMetres,
      y: 0,
      heightAt: (x, z) => yAt(x, z),
      skip,
    });
    if (g.index?.count) geos.push(g);
    else g.dispose();

    if (endpointDiskRadius > 0) {
      for (const endPt of [sub[0], sub[sub.length - 1]]) {
        if (endpointClear && endpointClear(endPt.x, endPt.z)) continue;
        geos.push(terrainDiskGeo(endPt.x, endPt.z, endpointDiskRadius, yAt, diskSides));
      }
    }
  };

  for (let i = 0; i <= N; i++) {
    const skipped = i === N || skipAt(pts[i].x, pts[i].z);
    if (skipped) {
      if (i - 1 > start) flushRun(start, i - 1);
      start = i + 1;
    }
  }
  return safeMerge(geos, { dispose: true });
}
