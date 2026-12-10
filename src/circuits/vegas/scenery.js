import * as THREE from 'three';
import { createProceduralFacade, drawFacadeGrid } from '../../engine/facade-shader.js';
import { asGround } from '../../engine/osm.js';
import { groundDetail } from '../../engine/textures.js';
import { lampMat, night, rng, std, V } from '../../engine/util.js';
import { contains, indexPath } from '../../kits/circuit-kit.js';
import {
  bounds,
  offsetUV,
  polyAreaAbs as polyArea,
  safeMerge,
  shapeFromPoly,
  splitCapsSides,
  wallUV,
} from '../../kits/geo-kit.js';
import {
  addInstancedLayer,
  addPerimeterBand,
  buildGlowSprites,
  buildPalmCrownGeo,
  makeRadialGlowTexture,
} from '../../kits/scenery-kit.js';

export const LANDMARKS = [
  {
    name: '球体馆',
    nameEn: 'Sphere',
    at: [532.8, 727.6, 118],
    targetY: 46,
    view: [-115, 95, 290],
  },
  {
    name: '百乐宫喷泉',
    nameEn: 'Bellagio Fountains',
    at: [-535.0, -165.0, 22],
    targetY: 16,
    view: [205, 58, -110],
  },
  {
    name: '巴黎酒店埃菲尔铁塔',
    nameEn: 'Paris Eiffel Tower',
    at: [-374.4, -268.0, 172],
    targetY: 62,
    view: [-225, 95, 195],
  },
  {
    name: '豪客摩天轮',
    nameEn: 'High Roller',
    at: [-14.5, 317.9, 174],
    targetY: 84,
    view: [-320, 125, 220],
  },
];

/**
 * Create 6 architectural facade materials using the shared procedural facade shader.
 */
function buildFacadeMaterials() {
  return {
    hotel_warm: createProceduralFacade({
      bayW: 3.6, floorH: 3.4,
      drawDay: (c, w, h) => drawFacadeGrid(c, w, h, '#d7cbb5', '#c5b69b', '#4d5d6b', '#b3a389'),
      density: 0.56, glow: 0.13, gain: 1.48, floorSync: 0.0, colA: '#ffd89e', colB: '#fff4de', colC: '#ffbe68',
    }),
    glass_tower: createProceduralFacade({
      bayW: 3.6, floorH: 3.4, roughness: 0.32, metalness: 0.45,
      drawDay: (c, w, h) => drawFacadeGrid(c, w, h, '#3d4f63', '#2e3e50', '#5a7894', '#72899e'),
      density: 0.52, glow: 0.12, gain: 1.58, floorSync: 0.0, colA: '#dcf0ff', colB: '#fff3d6', colC: '#8ad8ff',
    }),
    wynn_bronze: createProceduralFacade({
      bayW: 4.0, floorH: 3.4, roughness: 0.28, metalness: 0.50, ribbon: 1.0,
      drawDay: (c, w, h) => {
        c.fillStyle = '#8b6346';
        c.fillRect(0, 0, w, h);
        const ch = h / 8;
        for (let r = 0; r < 8; r++) {
          c.fillStyle = '#a47958';
          c.fillRect(0, r * ch, w, ch * 0.14);
          c.fillRect(0, r * ch + ch * 0.86, w, ch * 0.14);
          c.fillStyle = '#47362a';
          c.fillRect(0, r * ch + ch * 0.14, w, ch * 0.72);
          c.fillStyle = '#6f513b';
          for (let col = 0; col < 4; col++) c.fillRect(col * (w / 4), r * ch + ch * 0.14, 2, ch * 0.72);
        }
      },
      density: 0.58, glow: 0.13, gain: 1.48, floorSync: 0.0, colA: '#ffd59c', colB: '#ffefd0', colC: '#ffb85c',
    }),
    flamingo_resort: createProceduralFacade({
      bayW: 3.6, floorH: 3.4,
      drawDay: (c, w, h) => drawFacadeGrid(c, w, h, '#c9b7bc', '#b08e99', '#4a5566', '#9a808a'),
      density: 0.55, glow: 0.13, gain: 1.52, floorSync: 0.0, colA: '#ffe0ba', colB: '#fff2dc', colC: '#ff94c8',
    }),
    resort_podium: createProceduralFacade({
      bayW: 4.0, floorH: 4.0,
      drawDay: (c, w, h) => {
        c.fillStyle = '#beb39f';
        c.fillRect(0, 0, w, h);
        const ch = h / 8, cw = w / 4;
        for (let r = 0; r < 8; r++) {
          c.fillStyle = '#a49884';
          c.fillRect(0, r * ch, w, ch * 0.16);
          c.fillRect(0, r * ch + ch * 0.84, w, ch * 0.16);
          for (let col = 0; col < 4; col++) {
            c.fillStyle = '#43515e';
            c.fillRect(col * cw + cw * 0.11, r * ch + ch * 0.16, cw * 0.78, ch * 0.68);
          }
        }
      },
      density: 0.62, glow: 0.15, gain: 1.32, floorSync: 0.0, colA: '#ffe2b0', colB: '#fff4da', colC: '#ffca78',
    }),
    parking: createProceduralFacade({
      bayW: 4.0, floorH: 3.0, ribbon: 2.0,
      drawDay: (c, w, h) => {
        c.fillStyle = '#8b9098';
        c.fillRect(0, 0, w, h);
        const ch = h / 8;
        for (let r = 0; r < 8; r++) {
          c.fillStyle = '#2d323a';
          c.fillRect(0, r * ch + ch * 0.28, w, ch * 0.44);
          c.fillStyle = '#70757d';
          for (let col = 0; col < 4; col++) c.fillRect(col * (w / 4), r * ch, 4, ch);
        }
      },
      density: 0.44, glow: 0.11, gain: 0.72, floorSync: 0.0, colA: '#dce6f2', colB: '#ffe8c2', colC: '#c2daf4',
    }),
  };
}

/** Ribbon with capped miter factor so sharp OSM road bends never spike outward. */
function roadRibbon(pts, w, y = 0, opts = {}) {
  const { offset = 0, dashed = false, skipSeg = null } = typeof opts === 'boolean' ? { dashed: opts } : opts;
  const N = pts.length;
  if (N < 2) return null;
  const dist = [0];
  for (let i = 1; i < N; i++) {
    dist.push(dist[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const pos = [], uv = [], idx = [], nrm = [];
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
    let tx = pts[b][0] - pts[a][0], tn = pts[b][1] - pts[a][1];
    const tl = Math.hypot(tx, tn) || 1;
    tx /= tl; tn /= tl;
    let nx = -tn, nn = tx, k = 1;
    if (i > 0 && i < N - 1) {
      const ax = pts[i][0] - pts[i - 1][0], an = pts[i][1] - pts[i - 1][1], al = Math.hypot(ax, an) || 1;
      const bx = pts[b][0] - pts[i][0], bn = pts[b][1] - pts[i][1], bl = Math.hypot(bx, bn) || 1;
      const dx = ax / al + bx / bl, dn = an / al + bn / bl;
      const dl = Math.hypot(dx, dn);
      if (dl > 0.25) {
        nx = -dn / dl; nn = dx / dl;
        k = 1 / Math.max(0.67, (dx * ax + dn * an) / (dl * al));
      }
    }
    const [x, n] = pts[i];
    for (const s of [1, -1]) {
      const o = (offset + (s * w) / 2) * k;
      pos.push(x + nx * o, y, -(n + nn * o));
      nrm.push(0, 1, 0);
      uv.push(dist[i] / 6, s > 0 ? 0 : 1);
    }
    if (i > 0) {
      if (dashed && (dist[i] < 4 || dist[N - 1] - dist[i] < 4 || dist[i] % 12 >= 6.5)) continue;
      if (skipSeg) {
        const mx = (pts[i - 1][0] + x) * 0.5;
        const mn = (pts[i - 1][1] + n) * 0.5;
        if (skipSeg(mx, mn)) continue;
      }
      const q = i * 2;
      idx.push(q - 2, q - 1, q, q - 1, q + 1, q);
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function buildUrbanAreas(scene, map) {
  const g = new THREE.Group();
  g.name = 'vegas-areas';

  const mats = {
    golf: std('#4d7d47', { roughness: 0.96, depthWrite: false }, 0.18),
    golf_fairway: std('#5c9252', { roughness: 0.96, depthWrite: false }, 0.18),
    golf_green: std('#6ba65d', { roughness: 0.95, depthWrite: false }, 0.18),
    golf_rough: std('#436b3e', { roughness: 0.98, depthWrite: false }, 0.16),
    park: std('#6e8258', { roughness: 0.95, depthWrite: false }, 0.20),
    plaza: std('#8d867a', { roughness: 0.9, depthWrite: false }, 0.34),
    pool: lampMat('#287aa8', '#38b6ff', 0.85, { roughness: 0.18, metalness: 0.25, depthWrite: false }),
  };

  const buckets = new Map();
  const pushArea = (key, poly, y) => {
    if (poly.length < 3) return;
    const geo = new THREE.ShapeGeometry(shapeFromPoly(poly));
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, y, 0);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(geo);
  };

  for (const a of map.areas ?? []) {
    const y = a.k === 'golf_green' ? 0.025 : a.k.startsWith('golf_') ? 0.02 : 0.015;
    pushArea(a.k in mats ? a.k : 'park', a.p, y);
  }
  for (const w of map.water ?? []) {
    if (w.hero) continue;
    pushArea('pool', w.p, 0.024);
  }

  for (const [key, geos] of buckets) {
    if (!geos.length) continue;
    const m = new THREE.Mesh(safeMerge(geos), mats[key]);
    m.name = `vegas-area-${key}`;
    const order = key.startsWith('golf_') ? -8.4 : key === 'pool' ? -7.9 : -8.8;
    g.add(asGround(m, order));
  }
  scene.add(g);
}

function buildRoads(scene, map, track) {
  const g = new THREE.Group();
  g.name = 'vegas-roads';
  const buckets = { arterial: [], local: [], service: [], edge: [], yellowDash: [], whiteDash: [] };
  const skipTrack = (mx, mn) => track.distTo(mx, -mn, 2) < 10.2;

  for (const r of map.roads ?? []) {
    if (r.p.length < 2) continue;
    const isArterial = ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link'].includes(r.kind);
    const isService = r.kind === 'service' || r.kind === 'pedestrian';
    const tier = isArterial ? 'arterial' : isService ? 'service' : 'local';
    const y = isArterial ? 0.044 : isService ? 0.034 : 0.039;
    const rib = roadRibbon(r.p, r.w, y, { skipSeg: skipTrack });
    if (rib) buckets[tier].push(rib);

    for (const pt of [r.p[0], r.p.at(-1)]) {
      if (skipTrack(pt[0], pt[1])) continue;
      const disk = new THREE.CircleGeometry(r.w * 0.48, 8).rotateX(-Math.PI / 2).translate(pt[0], y, -pt[1]);
      buckets[tier].push(disk);
    }

    if ((isArterial || tier === 'local') && r.w >= 7.0) {
      for (const side of [-1, 1]) {
        const edge = roadRibbon(r.p, 0.16, y + 0.012, { offset: side * (r.w * 0.5 - 0.28), skipSeg: skipTrack });
        if (edge) buckets.edge.push(edge);
      }
    }
    if (isArterial && r.w >= 10) {
      const dash = roadRibbon(r.p, 0.18, y + 0.014, { dashed: true, skipSeg: skipTrack });
      if (dash) buckets.yellowDash.push(dash);
    } else if (tier === 'local' && r.w >= 7.5) {
      const dash = roadRibbon(r.p, 0.16, y + 0.013, { dashed: true, skipSeg: skipTrack });
      if (dash) buckets.whiteDash.push(dash);
    }
  }

  if (buckets.service.length) {
    const mat = groundDetail(std('#9aa1ab', { roughness: 0.92, depthWrite: false }, 0.24), 'asphalt', { size: 3.0, k: 0.20 });
    g.add(asGround(new THREE.Mesh(safeMerge(buckets.service), mat), -6.5));
  }
  if (buckets.local.length) {
    const mat = groundDetail(std('#828a96', { roughness: 0.92, depthWrite: false }, 0.30), 'asphalt', { size: 3.5, k: 0.24 });
    g.add(asGround(new THREE.Mesh(safeMerge(buckets.local), mat), -6.3));
  }
  if (buckets.arterial.length) {
    const mat = groundDetail(std('#6c7480', { roughness: 0.90, depthWrite: false }, 0.36), 'asphalt', { size: 3.5, k: 0.28 });
    g.add(asGround(new THREE.Mesh(safeMerge(buckets.arterial), mat), -6.1));
  }
  if (buckets.edge.length) {
    g.add(asGround(new THREE.Mesh(safeMerge(buckets.edge), std('#e4e8ee', { roughness: 0.72, depthWrite: false }, 0.48)), -5.9));
  }
  if (buckets.whiteDash.length) {
    g.add(asGround(new THREE.Mesh(safeMerge(buckets.whiteDash), std('#e8ecf0', { roughness: 0.70, depthWrite: false }, 0.55)), -5.85));
  }
  if (buckets.yellowDash.length) {
    g.add(asGround(new THREE.Mesh(safeMerge(buckets.yellowDash), std('#f2e09b', { roughness: 0.65, depthWrite: false }, 0.78)), -5.8));
  }
  scene.add(g);
}

function pickFacadeKey(b) {
  const r = b.r || 'city';
  if (r === 'parking') return 'parking';
  if (r === 'wynn' || r === 'trump') return 'wynn_bronze';
  if (r === 'cosmo' || r === 'aria' || r === 'ph' || (b.h >= 60 && r === 'city')) return 'glass_tower';
  if (r === 'flamingo' || r === 'linq' || r === 'harrahs' || r === 'horseshoe' || r === 'ti') return 'flamingo_resort';
  if (b.h < 28 && !['bellagio', 'venetian', 'caesars', 'paris'].includes(r)) return 'resort_podium';
  return 'hotel_warm';
}

function pickNeonKey(b, cx, rand) {
  const r = b.r || 'city';
  if (['bellagio', 'venetian', 'caesars', 'paris', 'wynn', 'trump', 'waldorf'].includes(r)) return 'gold';
  if (['flamingo', 'linq', 'cromwell'].includes(r)) return 'flamingo';
  if (['cosmo', 'aria', 'ph', 'horseshoe'].includes(r)) return 'cyan';
  if (['harrahs', 'ti'].includes(r)) return 'amber';
  if (r === 'mgm') return 'emerald';
  if (cx < -110 && b.h < 34) return rand() > 0.45 ? 'amber' : 'gold';
  return 'warm_white';
}

function buildBuildings(scene, map, farEmissives) {
  const g = new THREE.Group();
  g.name = 'vegas-buildings';
  const rand = rng(202607);
  const facades = buildFacadeMaterials();
  const roofMat = std('#7c828b', { roughness: 0.85 }, 0.10);
  const mechMat = std('#5c636e', { roughness: 0.75 }, 0.12);
  const lowPlain = std('#a8a092', { roughness: 0.85 }, 0.14);
  const neonSpecs = {
    gold: ['#e8cf94', '#ffca64', 2.0],
    flamingo: ['#f2b6d2', '#ff5ea8', 2.1],
    cyan: ['#a6e4f5', '#4ce0ff', 2.0],
    amber: ['#f0c894', '#ff9838', 1.9],
    emerald: ['#9ce8be', '#2ce68a', 1.9],
    warm_white: ['#ece6d8', '#fff2d6', 1.8],
  };
  const neonMats = {};
  for (const [key, [col, emi, near]] of Object.entries(neonSpecs)) {
    const m = lampMat(col, emi, near, { roughness: 0.25 });
    neonMats[key] = m;
    farEmissives.push({ m, near, far: 0.86 });
  }

  const buckets = new Map();
  const neonBuckets = new Map();
  const put = (mat, geo) => {
    if (!geo) return;
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat).push(geo);
  };
  const putNeon = (key) => {
    const mat = neonMats[key];
    if (!neonBuckets.has(mat)) neonBuckets.set(mat, []);
    return neonBuckets.get(mat);
  };

  for (const b of map.buildings ?? []) {
    if (b.p.length < 3) continue;
    const h = b.h - (b.m || 0);
    if (h <= 0.5) continue;

    const geo = new THREE.ExtrudeGeometry(shapeFromPoly(b.p), { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    if (b.m) geo.translate(0, b.m, 0);

    const [caps, sides] = splitCapsSides(geo);
    put(roofMat, caps);

    if (b.h >= 6.0 && sides) {
      const fMat = facades[pickFacadeKey(b)];
      const uvSides = wallUV(sides, b.m || 0);
      offsetUV(
        uvSides,
        Math.floor(rand() * 250) * fMat.userData.bayW,
        Math.floor(rand() * 120) * fMat.userData.floorH,
      );
      put(fMat, uvSides);
    } else if (sides) {
      put(lowPlain, sides);
    }

    // Illuminated Vegas parapet crowns and Strip casino podium marquee bands
    const [x0, n0, x1, n1] = bounds(b.p);
    const cx = (x0 + x1) * 0.5;
    if (b.r !== 'parking') {
      const neonKey = pickNeonKey(b, cx, rand);
      const isNamed = Boolean(b.r && b.r !== 'city');
      if (b.h >= 34 || (isNamed && b.h >= 20)) {
        addPerimeterBand(putNeon(neonKey), b.p, b.h - 0.65, 1.1, 0.55);
      }
      if ((b.m || 0) === 0 && b.h >= 12 && (isNamed || cx < -110)) {
        addPerimeterBand(putNeon(neonKey), b.p, Math.min(b.h - 1.6, 9.2), 1.25, 0.50);
      }
    }

    // Subtle rooftop HVAC / mechanical penthouse units on large low-rise resort podiums
    const area = polyArea(b.p);
    if (area > 3500 && b.h < 30 && b.m === 0) {
      let placed = 0;
      for (let tries = 0; tries < 18 && placed < 4; tries++) {
        const x = x0 + (0.2 + rand() * 0.6) * (x1 - x0);
        const n = n0 + (0.2 + rand() * 0.6) * (n1 - n0);
        if (!contains(b.p, x, n) || !contains(b.p, x + 4, n) || !contains(b.p, x - 4, n)) continue;
        const unit = new THREE.BoxGeometry(4.8, 1.8, 3.4);
        unit.translate(x, b.h + 0.9, -n);
        put(mechMat, unit);
        placed++;
      }
    }
  }

  for (const [mat, geos] of buckets) {
    if (!geos.length) continue;
    const m = new THREE.Mesh(safeMerge(geos), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  for (const [mat, geos] of neonBuckets) {
    if (!geos.length) continue;
    g.add(new THREE.Mesh(safeMerge(geos), mat));
  }
  scene.add(g);
}

function makeSpatialBlocker(track, map, standKeepOuts) {
  const trackAt = indexPath(track.pts, true, 32);
  const bldgs = (map.buildings ?? []).map(b => {
    const [x0, n0, x1, n1] = bounds(b.p);
    return { p: b.p, x0, x1, n0, n1 };
  });
  const segDist = (x, n, a, b) => {
    const dx = b[0] - a[0], dn = b[1] - a[1], l2 = dx * dx + dn * dn || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (n - a[1]) * dn) / l2));
    return Math.hypot(x - a[0] - dx * t, n - a[1] - dn * t);
  };
  const overhead = [...(map.bridges ?? []), ...(map.monorail ?? [])];

  return {
    trackAt,
    inBldg: (x, n, pad = 3) => bldgs.some(b => (
      x >= b.x0 - pad && x <= b.x1 + pad && n >= b.n0 - pad && n <= b.n1 + pad && contains(b.p, x, n)
    )),
    inWater: (x, n) => (map.water ?? []).some(w => contains(w.p, x, n)),
    nearOverhead: (x, n, minDist = 6.5) => overhead.some(ov => {
      for (let i = 0; i < ov.p.length - 1; i++) {
        if (segDist(x, n, ov.p[i], ov.p[i + 1]) < minDist) return true;
      }
      return false;
    }),
    nearStand: (x, n, padDelta = 0) => standKeepOuts.some(s => (
      Math.hypot(x - s[0], n - s[1]) < s[2] + padDelta
    )),
  };
}

function buildStripPalms(scene, track, spatial, rand) {
  const spots = [];
  const blocked = (x, n) => {
    const hit = spatial.trackAt(x, -n);
    if (hit && hit.d < 13.0) return true;
    return spatial.nearStand(x, n, 0) || spatial.nearOverhead(x, n, 6.5) || spatial.inBldg(x, n, 3) || spatial.inWater(x, n);
  };

  for (let i = 0; i < track.N; i += 10) {
    const p = track.pts[i];
    const nor = track.nor[i];
    if (p.x > -120 && -p.z < 750) continue;
    for (const side of [-1, 1]) {
      const dist = 16.5 + rand() * 5.0;
      const wx = p.x + nor.x * side * dist;
      const wn = -(p.z + nor.z * side * dist);
      if (!blocked(wx, wn)) spots.push([wx, wn, 7.5 + rand() * 3.5]);
    }
  }
  if (!spots.length) return;

  const palms = spots.map(([x, n, h]) => ({ x, n, h, yaw: rand() * Math.PI * 2 }));
  addInstancedLayer(scene, {
    geometry: new THREE.CylinderGeometry(0.18, 0.28, 1.0, 6).translate(0, 0.5, 0),
    material: std('#6f5c49', { roughness: 0.9 }, 0.28),
    items: palms,
    setMatrix: ({ x, n, h, yaw }, d) => {
      d.position.set(x, 0, -n);
      d.rotation.set(0, yaw, 0);
      d.scale.set(1, h, 1);
      d.updateMatrix();
    },
  });
  addInstancedLayer(scene, {
    geometry: buildPalmCrownGeo('fan'),
    material: std('#4d7d47', { roughness: 0.85 }, 0.36),
    items: palms,
    setMatrix: ({ x, n, h, yaw }, d) => {
      d.position.set(x, h, -n);
      d.rotation.set(0, yaw, 0);
      d.updateMatrix();
    },
  });
}

function buildVegasLights(scene, track, spatial, farEmissives) {
  const floodSpots = [];
  for (let i = 0; i < track.N; i += 26) {
    const p = track.pts[i], nor = track.nor[i];
    const hw = track.widthAt(i);
    for (const side of [-1, 1]) {
      if (side === 1 && track.pitZone(i)) continue;
      const off = hw + 2.7;
      const wx = p.x + nor.x * side * off;
      const wn = -(p.z + nor.z * side * off);
      const hit = spatial.trackAt(wx, -wn);
      if (hit && hit.d < hw + 1.9) continue;
      if (spatial.inBldg(wx, wn, 1.5) || spatial.inWater(wx, wn) || spatial.nearOverhead(wx, wn, 4.5) || spatial.nearStand(wx, wn, -5)) {
        continue;
      }
      floodSpots.push([wx, wn, Math.atan2(-nor.x * side, -nor.z * side)]);
    }
  }

  const stripSpots = [];
  for (let i = 0; i < track.N; i += 12) {
    const p = track.pts[i], nor = track.nor[i];
    if (p.x >= -120) continue;
    const hw = track.widthAt(i);
    for (const side of [-1, 1]) {
      const off = hw + 11.5;
      const wx = p.x + nor.x * side * off;
      const wn = -(p.z + nor.z * side * off);
      if (wx >= -120) continue;
      const hit = spatial.trackAt(wx, -wn);
      if (hit && hit.d < 10.5) continue;
      if (spatial.inBldg(wx, wn, 2.0) || spatial.inWater(wx, wn) || spatial.nearOverhead(wx, wn, 5.5) || spatial.nearStand(wx, wn, 0)) {
        continue;
      }
      stripSpots.push([wx, wn]);
    }
  }

  const poleMat = std('#343a46', { metalness: 0.55, roughness: 0.45 }, 0.25);
  const glows = [];
  const glowTex = makeRadialGlowTexture();

  if (floodSpots.length) {
    const mastH = 16.5;
    addInstancedLayer(scene, {
      geometry: new THREE.CylinderGeometry(0.16, 0.26, mastH, 6),
      material: poleMat,
      items: floodSpots,
      castShadow: true,
      setMatrix: ([x, n], d) => {
        d.position.set(x, mastH * 0.5, -n);
        d.updateMatrix();
      },
    });
    const floodHeadMat = lampMat('#ffffff', '#fff6e0', 4.2);
    farEmissives.push({ m: floodHeadMat, near: 4.2, far: 0.90 });
    addInstancedLayer(scene, {
      geometry: new THREE.BoxGeometry(3.4, 0.72, 0.65).translate(0, 0, 0.75),
      material: floodHeadMat,
      items: floodSpots,
      setMatrix: ([x, n, yaw], d) => {
        d.position.set(x, mastH, -n);
        d.rotation.set(0, yaw, 0);
        d.updateMatrix();
      },
    });
    glows.push(buildGlowSprites(scene, {
      positions: floodSpots.flatMap(([x, n]) => [x, mastH, -n]),
      map: glowTex,
      size: 30,
      color: '#fff4dc',
    }));
  }

  if (stripSpots.length) {
    const lampH = 8.5;
    addInstancedLayer(scene, {
      geometry: new THREE.CylinderGeometry(0.11, 0.16, lampH, 6),
      material: poleMat,
      items: stripSpots,
      setMatrix: ([x, n], d) => {
        d.position.set(x, lampH * 0.5, -n);
        d.updateMatrix();
      },
    });
    const stripGlobeMat = lampMat('#fff2d6', '#ffcb72', 3.2);
    farEmissives.push({ m: stripGlobeMat, near: 3.2, far: 0.88 });
    addInstancedLayer(scene, {
      geometry: new THREE.SphereGeometry(0.55, 8, 6),
      material: stripGlobeMat,
      items: stripSpots,
      setMatrix: ([x, n], d) => {
        d.position.set(x, lampH + 0.1, -n);
        d.updateMatrix();
      },
    });
    glows.push(buildGlowSprites(scene, {
      positions: stripSpots.flatMap(([x, n]) => [x, lampH + 0.1, -n]),
      map: glowTex,
      size: 18,
      color: '#d8a658',
    }));
  }

  return glows;
}

export function buildScenery(scene, track, map, standKeepOuts = []) {
  const spatial = makeSpatialBlocker(track, map, standKeepOuts);
  const farEmissives = [];
  buildUrbanAreas(scene, map);
  buildRoads(scene, map, track);
  buildBuildings(scene, map, farEmissives);
  buildStripPalms(scene, track, spatial, rng(20261121));
  const glows = buildVegasLights(scene, track, spatial, farEmissives);
  return {
    landmarks: LANDMARKS,
    camBuildings: (map.buildings ?? []).map(b => ({ p: b.p.flat(), h: b.h, m: b.m || 0 })),
    glows,
    update(camera) {
      const far = THREE.MathUtils.smoothstep(camera.position.y, 450, 1450);
      const k = night.value;
      for (const item of farEmissives) {
        item.m.emissiveIntensity = THREE.MathUtils.lerp(item.near, item.far, far) * k;
      }
    },
  };
}
