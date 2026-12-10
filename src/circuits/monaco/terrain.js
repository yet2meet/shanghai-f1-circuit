import * as THREE from 'three';
import { createDemTerrain } from '../../kits/terrain-kit.js';
import { loadCircuitJson, loadTerrainBin } from '../../engine/circuit-data.js';

const [terrainData, farData, mapData] = await Promise.all([
  loadTerrainBin('mc', 'terrain.bin'),
  loadTerrainBin('mc', 'far-terrain.bin'),
  loadCircuitJson('mc'),
]);

const TERRACE_PADS = [
  { poly: [[-238, -470], [-204, -470], [-204, -478.2], [-238, -478.2]], y: 2.95, margin: 2.5, blend: 5.5 },
  { poly: [[-316.5, 64.5], [-291.5, 68.5], [-292.8, 75.8], [-317.5, 72.0]], y: 4.95, margin: 2.5, blend: 5.0 },
  { poly: [[-182.0, 54.5], [-143.0, 60.0], [-144.5, 67.5], [-183.0, 62.0]], y: 2.85, margin: 2.5, blend: 4.5 },
  { poly: [[-346.4, -195.8], [-353.2, -132.6], [-360.8, -133.2], [-354.0, -196.8]], y: 3.20, margin: 2.0, blend: 4.0 },
  { poly: [[124.3, 323.5], [139.8, 371.0], [132.8, 376.2], [115.8, 322.0]], y: 45.20, margin: 2.0, blend: 4.0 },
  // Place du Casino & Casino de Monte-Carlo forecourt plateau (shaves DSM mound without touching T4)
  { poly: [[152, 314], [184, 287], [214, 317], [160, 351]], y: 45.00, margin: 1.5, blend: 5.5 },
];

const SEABED_TINT = new THREE.Color('#19465c');
const SHORE_TINT = new THREE.Color('#7f837a');
const QUAY_TINT = new THREE.Color('#b6b2a6');
const URBAN_TINT = new THREE.Color('#9fa292');
const HILLSIDE_TINT = new THREE.Color('#6f8750');
const MAQUIS_TINT = new THREE.Color('#51683d');
const RIDGE_TINT = new THREE.Color('#797c69');
const LIMESTONE_TINT = new THREE.Color('#cbc2ad');

function shadeTerrainVertex(y, ny, out) {
  if (y < -0.1) {
    out.copy(SEABED_TINT);
    return;
  }
  if (y < 1.8) {
    out.copy(SHORE_TINT).lerp(QUAY_TINT, THREE.MathUtils.clamp(y / 1.8, 0, 1));
  } else if (y < 10) {
    out.copy(QUAY_TINT).lerp(URBAN_TINT, THREE.MathUtils.clamp((y - 1.8) / 8.2, 0, 1));
  } else if (y < 42) {
    out.copy(URBAN_TINT).lerp(HILLSIDE_TINT, THREE.MathUtils.smoothstep(y, 10, 42));
  } else if (y < 180) {
    out.copy(HILLSIDE_TINT).lerp(MAQUIS_TINT, THREE.MathUtils.clamp((y - 42) / 138, 0, 1));
  } else {
    out.copy(MAQUIS_TINT).lerp(RIDGE_TINT, THREE.MathUtils.clamp((y - 180) / 420, 0, 1));
  }
  if (y >= 2.6) {
    const steep = THREE.MathUtils.clamp((0.90 - ny) / 0.28, 0, 0.76);
    out.lerp(LIMESTONE_TINT, steep);
  }
}

/**
 * Triangle blocker test for Tunnel Louis II portals and interior slope transitions:
 * skips ONLY grid triangles slicing into the tunnel bore while keeping overburden intact.
 */
function makeTunnelBoreBlocker() {
  const tun = mapData.landmarks?.tunnel;
  const track = mapData.track;
  if (!tun || !track?.length) return () => false;

  const sIdx = Math.max(0, tun.startIdx ?? 0);
  const eIdx = Math.min(track.length - 1, tun.endIdx ?? track.length - 1);
  if (eIdx <= sIdx) return () => false;

  const segs = [];
  let minX = Infinity, minN = Infinity, maxX = -Infinity, maxN = -Infinity;
  for (let k = sIdx; k < eIdx; k++) {
    const a = track[k];
    const b = track[k + 1];
    const dx = b[0] - a[0];
    const dn = b[1] - a[1];
    const l2 = dx * dx + dn * dn || 1;
    segs.push({ ax: a[0], an: a[1], ay: a[2], dx, dn, dy: b[2] - a[2], l2 });
    minX = Math.min(minX, a[0], b[0]);
    maxX = Math.max(maxX, a[0], b[0]);
    minN = Math.min(minN, a[1], b[1]);
    maxN = Math.max(maxN, a[1], b[1]);
  }
  const PAD = 24;
  minX -= PAD; maxX += PAD;
  minN -= PAD; maxN += PAD;

  const archCeil = (d) => (d > 8.35 ? -1 : 4.4 + 2.3 * Math.sqrt(Math.max(0, 1 - (d / 8.35) ** 2)));

  const portalFrames = [];
  for (const [pt, py, seg] of [
    [tun.portalNorth, tun.portalNorthY, segs[0]],
    [tun.portalSouth, tun.portalSouthY, segs[segs.length - 1]],
  ]) {
    if (!pt || !seg) continue;
    const len = Math.hypot(seg.dx, seg.dn) || 1;
    portalFrames.push({ x: pt[0], n: pt[1], y: py, tx: seg.dx / len, tn: seg.dn / len });
  }

  const nearestSeg = (x, n) => {
    let bd = Infinity;
    let py = 0;
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      const t = THREE.MathUtils.clamp(((x - seg.ax) * seg.dx + (n - seg.an) * seg.dn) / seg.l2, 0, 1);
      const d = Math.hypot(x - (seg.ax + seg.dx * t), n - (seg.an + seg.dn * t));
      if (d < bd) {
        bd = d;
        py = seg.ay + seg.dy * t;
      }
    }
    return { d: bd, py };
  };

  const pointBlocks = (x, n, y) => {
    const r = nearestSeg(x, n);
    const ceil = archCeil(r.d);
    if (ceil > 0 && y > r.py + 0.55 && y < r.py + ceil) return true;
    for (const pf of portalFrames) {
      const dx = x - pf.x;
      const dn = n - pf.n;
      const along = Math.abs(dx * pf.tx + dn * pf.tn);
      const perp = Math.abs(-dx * pf.tn + dn * pf.tx);
      if (along <= 7.0 && perp <= 8.5 && y > pf.y + 0.55 && y < pf.y + 6.7) return true;
    }
    return false;
  };

  return (x0, n0, y0, x1, n1, y1, x2, n2, y2) => {
    if (
      Math.max(x0, x1, x2) < minX || Math.min(x0, x1, x2) > maxX ||
      Math.max(n0, n1, n2) < minN || Math.min(n0, n1, n2) > maxN
    ) return false;
    if (Math.max(y0, y1, y2) <= 3.0 || Math.min(y0, y1, y2) >= 17.5) return false;

    for (let u = 0; u <= 8; u++) {
      for (let v = 0; v <= 8 - u; v++) {
        const w0 = 8 - u - v;
        const x = (x0 * u + x1 * v + x2 * w0) / 8;
        const n = (n0 * u + n1 * v + n2 * w0) / 8;
        const y = (y0 * u + y1 * v + y2 * w0) / 8;
        if (pointBlocks(x, n, y)) return true;
      }
    }
    return false;
  };
}

const terrain = createDemTerrain({
  terrainData,
  farData,
  seaPoly: mapData.seaPoly || [],
  seaFloor: -1.6,
  terraces: TERRACE_PADS,
  shadeVertex: shadeTerrainVertex,
  skipTriangle: makeTunnelBoreBlocker(),
  namePrefix: 'monaco',
  nearMat: { roughness: 0.92, detailSize: 18, detailK: 0.22 },
  farMat: { roughness: 0.95, detailSize: 42, detailK: 0.16 },
});

export const { groundAt, slopeAt, buildTerrain, buildFarTerrain } = terrain;
