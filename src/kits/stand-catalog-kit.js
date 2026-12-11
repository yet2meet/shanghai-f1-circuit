import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TIER, tint } from '../engine/palette.js';
import { ROW_D } from '../engine/seatkit.js';
import { buildGrandstands } from './grandstand-kit.js';
import { curvedStandPlan } from './grandstand-curve.js';
import { V, floodlit, std } from '../engine/util.js';

/** Standard tier color mapping shared by catalog-based stand modules. */
export const STAND_TIER_COLORS = {
  red: TIER.premier,
  orange: tint(TIER.gold, -0.05),
  green: TIER.teal,
  yellow: TIER.gold,
  blue: TIER.blue,
};

/** Build `{ [gate.id]: { name, nameZh, stands } }` lookup from catalog gates array. */
export function buildGateIndex(gates) {
  return Object.fromEntries(gates.map((g) => [g.id, { name: g.name, nameZh: g.nameZh, stands: g.stands }]));
}

/** Populate curved sweep outline (and optional curvePlan) onto a stand spec when item.arc is present. */
export function applyArcCurve(spec, item, { buildCurvePlan = false } = {}) {
  const poly = spec.polygon || item.polygon;
  if (!item.arc || !poly || poly.length < item.arc.length * 2) return spec;
  const m = item.arc.length;
  const n = poly.length;
  spec.depth = item.depth;
  spec.regularSweep = true;
  spec.curveOutline = [
    Array.from({ length: m }, (_, i) => i),
    Array.from({ length: n - m }, (_, i) => n - 1 - i),
  ];
  if (buildCurvePlan) spec.curvePlan = curvedStandPlan(spec);
  return spec;
}

/** Compute oriented bounding frame and track-facing normal for a 2D stand/hospitality footprint. */
export function polygonFrame(polygon, viewAt, baseY = 0, height = 4) {
  const world = polygon.map(([x, n]) => V(x, n));
  const center = world.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / world.length);
  let axis = new THREE.Vector3(1, 0, 0);
  let longest = 0;
  world.forEach((p, i) => {
    const d = world[(i + 1) % world.length].clone().sub(p);
    if (d.lengthSq() > longest) {
      longest = d.lengthSq();
      axis = d.normalize();
    }
  });
  let outward = new THREE.Vector3(-axis.z, 0, axis.x);
  const target = V(viewAt[0], viewAt[1]);
  if (outward.dot(center.clone().sub(target)) < 0) {
    axis.negate();
    outward.negate();
  }
  const uVals = world.map((p) => p.clone().sub(center).dot(axis));
  const vVals = world.map((p) => p.clone().sub(center).dot(outward));
  const L = Math.max(...uVals) - Math.min(...uVals);
  const D = Math.max(...vVals) - Math.min(...vVals);
  const vMin = Math.min(...vVals);
  const front = center.clone().addScaledVector(outward, vMin).setY(baseY);
  const f = outward.clone().negate();
  return { world, center: center.setY(baseY + height * 0.5), front, f, axis, L, D, H: height };
}

/** Build a hospitality stand entry with optional visual pavilion hook and invisible raycast hitbox. */
export function buildHospitalityStand(scene, {
  spec,
  polygon,
  target,
  baseY = 0,
  height = 5,
  beforeHitbox = null,
}) {
  const frame = polygonFrame(polygon, target, baseY, height);
  beforeHitbox?.(frame, spec);
  const { center, front, f, axis, L, D, H } = frame;
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(L, H + 1.5, D),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitbox.position.copy(center);
  hitbox.rotation.y = Math.atan2(-axis.z, axis.x);
  hitbox.userData.standId = spec.id;
  scene.add(hitbox);

  return {
    stand: {
      spec,
      center,
      labelPos: center.clone().setY(baseY + H + 7),
      radius: Math.max(L, D) / 2 + 12,
      L,
      D,
      H,
      f,
      parts: [{ front, f, L, D, H, noLimits: true }],
    },
    hitbox,
  };
}

/** Apply layout overrides (eyes, dist limits, roofBottom, canonical zone ordering) to a built stand. */
export function applyStandLayoutMeta(stand, {
  covered,
  bench,
  overviewEye,
  seatingEye,
  blockMaxDist,
  roofBottom,
  copyRoofBottom = true,
  zoneOrder = null,
} = {}) {
  if (covered !== undefined) stand.spec.covered = covered;
  if (bench !== undefined) stand.spec.bench = bench;
  if (overviewEye) stand.spec.overviewEye = overviewEye;
  if (seatingEye) stand.spec.seatingEye = seatingEye;
  if (blockMaxDist && stand.blocks) {
    stand.spec.blockMaxDist = blockMaxDist;
    for (const b of stand.blocks) {
      if (blockMaxDist[b.zone] != null) b.maxDist = blockMaxDist[b.zone];
    }
  }
  if (roofBottom != null && stand.spec.roofBottom == null) {
    stand.spec.roofBottom = roofBottom;
  } else if (copyRoofBottom && stand.spec.roofBottom == null) {
    const rb = (stand.blocks || []).map((b) => b.roofBottom).find((v) => v != null);
    if (rb != null) stand.spec.roofBottom = rb;
  }
  if (zoneOrder?.length) {
    const ordered = {};
    for (const k of zoneOrder) {
      if (stand.spec.zones?.[k]) ordered[k] = stand.spec.zones[k];
    }
    if (Object.keys(ordered).length) {
      stand.spec.zones = ordered;
      if (stand.sectionBlocks) {
        stand.sectionBlocks = Object.keys(ordered)
          .map((k) => stand.blocks.find((b) => b.zone === k))
          .filter(Boolean);
      }
    }
  }
}

/**
 * Shared builder/metadata helper for catalog + layout-driven circuits
 * (e.g. Spielberg, Monaco), handling zone maps, sloped tier baselines,
 * concrete/pier/elevated stand foundations, grouped-stand carpets, and metadata attach.
 */
export function createStandCatalogHelper({
  prefix,
  catalog,
  layout,
  groundAt,
  zoneColor,
  zoneName,
  subzoneColors = {},
  defaultZoneColor = '#3b6ea5',
  zoneKeyForCatalogZone = (standCode, zoneCode) => {
    const pfx = `${standCode}-`;
    return zoneCode.startsWith(pfx) ? zoneCode.slice(pfx.length) : zoneCode;
  },
  zoneMeta,
  schematic = false,
  preserveZoneOrder = false,
  roofBottomOnlyWhenCatRoof = false,
  foundations = {},
  standTuning = null,
}) {
  const catByCode = Object.fromEntries(catalog.stands.map((s) => [s.code, s]));

  function tunedItem(item) {
    const tune = standTuning?.(item);
    if (!tune?.maxRows || !item.polygon || item.polygon.length < 3) return item;
    const rowStep = tune.rowDepth ?? ROW_D;
    const capD = tune.maxRows * rowStep;
    if (item.arc && item.depth && item.depth > capD) {
      const m = item.arc.length;
      const n = item.polygon.length;
      const curveOutline = [
        Array.from({ length: m }, (_, i) => i),
        Array.from({ length: n - m }, (_, i) => n - 1 - i),
      ];
      const plan = curvedStandPlan({ polygon: item.polygon, curveOutline, regularSweep: true, depth: capD });
      if (plan) {
        const rawStations = plan.stations(0, plan.L);
        const step = Math.max(1, Math.floor(rawStations.length / Math.max(m, 6)));
        const stations = rawStations.filter((_, i) => i % step === 0);
        if (stations.at(-1) !== plan.L) stations.push(plan.L);
        const front = stations.map((u) => { const p = plan.at(u, 0); return [p.x, -p.z]; });
        const rear = stations.map((u) => { const p = plan.at(u, capD); return [p.x, -p.z]; }).reverse();
        return { ...item, depth: capD, arc: Array.from({ length: front.length }, (_, i) => i), polygon: [...front, ...rear] };
      }
    }
    if (!item.arc && item.target) {
      const world = item.polygon.map(([x, n]) => V(x, n));
      const origin = world.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / world.length);
      let axis = new THREE.Vector3(1, 0, 0);
      let longest = 0;
      world.forEach((p, i) => {
        const d = world[(i + 1) % world.length].clone().sub(p);
        if (d.lengthSq() > longest) { longest = d.lengthSq(); axis = d.normalize(); }
      });
      const outward = new THREE.Vector3(-axis.z, 0, axis.x);
      if (outward.dot(origin.clone().sub(V(item.target[0], item.target[1]))) < 0) {
        axis.negate();
        outward.negate();
      }
      const uv = world.map((p) => { const d = p.clone().sub(origin); return [d.dot(axis), d.dot(outward)]; });
      const vMin = Math.min(...uv.map((p) => p[1]));
      const vMax = Math.max(...uv.map((p) => p[1]));
      const vCap = vMin + capD;
      if (vMax > vCap + 1e-4) {
        const clipped = [];
        for (let i = 0; i < uv.length; i++) {
          const a = uv[i], b = uv[(i + 1) % uv.length];
          const ia = a[1] <= vCap + 1e-6, ib = b[1] <= vCap + 1e-6;
          if (ia) clipped.push(a);
          if (ia !== ib) {
            const t = (vCap - a[1]) / (b[1] - a[1]);
            clipped.push([a[0] + (b[0] - a[0]) * t, vCap]);
          }
        }
        if (clipped.length >= 3) {
          const poly = clipped.map(([u, v]) => {
            const p = origin.clone().addScaledVector(axis, u).addScaledVector(outward, v);
            return [p.x, -p.z];
          });
          return { ...item, polygon: poly };
        }
      }
    }
    return item;
  }

  function buildZonesMap(cat) {
    const baseHex = zoneColor[cat.accessZone] || defaultZoneColor;
    const out = {};
    for (const z of cat.zones) {
      const key = zoneKeyForCatalogZone(cat.code, z.code);
      const hasPrice = z.price != null;
      const meta = zoneMeta(cat, z, hasPrice);
      out[key] = {
        key,
        code: z.code,
        name: z.name,
        nameEn: z.nameEn,
        color: subzoneColors[z.code] || baseHex,
        price: z.price,
        ...(meta.priceRange !== undefined ? { priceRange: meta.priceRange } : {}),
        tag: meta.tag,
        tagEn: meta.tagEn,
        note: meta.note,
        noteEn: meta.noteEn,
        priceBasis: z.priceBasis || cat.priceBasis,
        roof: Boolean(z.covered),
        covered: Boolean(z.covered),
        bench: false,
      };
    }
    return out;
  }

  function accessLabels(cat) {
    const [zhZone, enZone] = zoneName[cat.accessZone] || ['', ''];
    return {
      access: zhZone ? `${cat.gateZh} · ${zhZone}` : cat.gateZh,
      accessEn: enZone ? `${cat.gate} · ${enZone}` : cat.gate,
    };
  }

  function tierY(item, x, z) {
    const g = item.baseGrade;
    const off = g ? g.dx * (x - g.x) + g.dz * (z - g.z) : 0;
    return (item.baseY ?? groundAt(x, z)) + off;
  }

  function toSeatSpec(item) {
    const catCode = item.family || item.code;
    const cat = catByCode[catCode];
    if (!cat) throw new Error(`Missing catalog entry for stand "${catCode}"`);
    const zones = buildZonesMap(cat);
    const firstZone = Object.values(zones)[0];
    const acc = accessLabels(cat);
    const isGrouped = Boolean(item.family);

    const spec = {
      id: `${prefix}-${item.code}`,
      code: item.code,
      name: cat.name,
      nameEn: cat.nameEn,
      type: 'seats',
      kind: cat.kind,
      turns: cat.turns,
      turnsEn: cat.turnsEn,
      side: cat.side,
      color: zoneColor[cat.accessZone] || defaultZoneColor,
      covered: Boolean(item.covered),
      membraneRoof: item.membraneRoof,
      bench: schematic ? Boolean(item.bench) : false,
      ...(schematic ? { schematic: true } : {}),
      gate: cat.gateZh,
      gateEn: cat.gate,
      access: acc.access,
      accessEn: acc.accessEn,
      priceBasis: cat.priceBasis,
      desc: cat.desc,
      descEn: cat.descEn,
      polygon: item.polygon,
      target: item.target,
      viewAt: item.target,
      baseY: item.baseY,
      baseGrade: item.baseGrade,
      zones: isGrouped ? { g: firstZone, ...zones } : { g: firstZone },
    };

    applyArcCurve(spec, item);

    const tune = standTuning?.(item);
    if (tune?.maxRows != null) spec.maxRows = tune.maxRows;
    if (tune?.seatPitch != null) spec.seatPitch = tune.seatPitch;
    if (tune?.rowDepth != null) spec.rowDepth = tune.rowDepth;

    if (item.subsectionBounds?.length) {
      spec.subsectionBounds = item.subsectionBounds;
      spec.fractionalSubsectionDepth = true;
    }
    if (item.section) spec.section = item.section;
    if (isGrouped) {
      spec.family = item.family;
      spec.familyId = `${prefix}-${item.family}`;
      spec.familyCode = item.family;
      spec.familyLabel = [cat.name, cat.nameEn];
      spec.familyTurns = [cat.turns, cat.turnsEn];
      spec.familyZones = zones;
      spec.groupedDesc = cat.desc;
      spec.groupedDescEn = cat.descEn;
    }
    if (item.overviewEye) spec.overviewEye = item.overviewEye;
    if (item.seatingEye) spec.seatingEye = item.seatingEye;
    if (item.blockMaxDist) spec.blockMaxDist = item.blockMaxDist;

    return spec;
  }

  function standPlans() {
    return layout.filter((item) => item.type === 'seats').map((it) => toSeatSpec(tunedItem(it)));
  }

  function buildStandFoundations(scene, seatItems) {
    const plinthGeos = [];
    const steelGeos = [];
    const elevatedCodes = foundations.elevatedCodes || null;
    const pierCodes = foundations.pierCodes || null;
    const segStep = foundations.segStep ?? 10;
    const botMargin = foundations.botMargin ?? 1.15;

    for (const item of seatItems) {
      const poly = item.polygon;
      if (!poly || poly.length < 3) continue;

      if (elevatedCodes?.has(item.code)) {
        const nPts = poly.length;
        const deckFloor = foundations.elevatedDeckFloor ? foundations.elevatedDeckFloor(item) : 2.3;
        const colR = 0.28;
        for (let i = 0; i < nPts; i++) {
          const [ax, an] = poly[i];
          const [bx, bn] = poly[(i + 1) % nPts];
          const segLen = Math.hypot(bx - ax, bn - an);
          const steps = Math.max(1, Math.round(segLen / 7.0));
          for (let s = 0; s <= steps; s++) {
            if (s === steps && i === nPts - 1) continue;
            const u = s / steps;
            const px = ax + (bx - ax) * u;
            const pn = an + (bn - an) * u;
            const pz = -pn;
            const top = tierY(item, px, pz) + 0.16;
            const bot = Math.min(deckFloor, groundAt(px, pz)) - 0.8;
            const h = Math.max(1.0, top - bot);
            steelGeos.push(new THREE.BoxGeometry(colR * 2, h, colR * 2).translate(px, bot + h * 0.5, pz));
          }
        }
        const shape = new THREE.Shape();
        poly.forEach(([px, pn], idx) => (idx ? shape.lineTo(px, pn) : shape.moveTo(px, pn)));
        shape.closePath();
        const soffit = new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: false });
        soffit.rotateX(-Math.PI / 2);
        soffit.translate(0, item.baseY - 0.08, 0);
        soffit.deleteAttribute('uv');
        plinthGeos.push(soffit);
        continue;
      }

      const isPier = pierCodes?.has(item.code) ?? false;
      const nPts = poly.length;
      const pos = [];
      const idx = [];
      for (let i = 0; i < nPts; i++) {
        const [ax, an] = poly[i];
        const [bx, bn] = poly[(i + 1) % nPts];
        const az = -an;
        const bz = -bn;
        const segLen = Math.hypot(bx - ax, bn - an);
        const steps = Math.max(1, Math.ceil(segLen / segStep));
        for (let s = 0; s < steps; s++) {
          const t0 = s / steps;
          const t1 = (s + 1) / steps;
          const x0 = ax + (bx - ax) * t0;
          const z0 = az + (bz - az) * t0;
          const x1 = ax + (bx - ax) * t1;
          const z1 = az + (bz - az) * t1;

          const top0 = tierY(item, x0, z0) + 0.14;
          const top1 = tierY(item, x1, z1) + 0.14;
          const bot0 = isPier ? -2.0 : Math.min(groundAt(x0, z0), top0) - botMargin;
          const bot1 = isPier ? -2.0 : Math.min(groundAt(x1, z1), top1) - botMargin;

          const base = pos.length / 3;
          pos.push(
            x0, top0, z0,
            x1, top1, z1,
            x1, bot1, z1,
            x0, bot0, z0,
          );
          idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        }
      }
      if (pos.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        plinthGeos.push(g);
      }
    }

    let mesh = null;
    if (plinthGeos.length) {
      const nonIdx = plinthGeos.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = mergeGeometries(nonIdx, false);
      plinthGeos.forEach((g) => g.dispose());
      nonIdx.forEach((g) => { if (g !== merged) g.dispose(); });
      const mat = floodlit(
        std(foundations.color ?? 0x52565c, { roughness: 0.9, metalness: foundations.metalness ?? 0.05, side: THREE.DoubleSide }),
        foundations.flood ?? 0.16,
      );
      mesh = new THREE.Mesh(merged, mat);
      mesh.name = foundations.name ?? `${prefix.toLowerCase()}-stand-foundations`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }

    if (steelGeos.length) {
      const nonIdx = steelGeos.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = mergeGeometries(nonIdx, false);
      steelGeos.forEach((g) => g.dispose());
      nonIdx.forEach((g) => { if (g !== merged) g.dispose(); });
      const mat = floodlit(std(foundations.columnColor ?? '#59626a', { roughness: 0.56, metalness: 0.45 }), 0.22);
      const colMesh = new THREE.Mesh(merged, mat);
      colMesh.name = foundations.columnsName ?? `${prefix.toLowerCase()}-elevated-columns`;
      colMesh.castShadow = true;
      colMesh.receiveShadow = true;
      scene.add(colMesh);
    }

    return mesh;
  }

  function buildGroupedCarpet(scene, stand) {
    const seats = stand.seats || [];
    const baseArr = stand.base;
    const rotArr = stand.rot;
    if (!seats.length || !baseArr?.length || !rotArr?.length) return;

    const pos = [];
    const col = [];
    const idx = [];
    const tmpC = new THREE.Color();

    const emitSpan = (i0, i1, zone) => {
      const zInfo = stand.spec.zones[zone];
      tmpC.set(zInfo?.color || stand.spec.color || defaultZoneColor).convertSRGBToLinear();

      const r0 = rotArr[i0];
      const r1 = rotArr[i1];
      const o0x = Math.sin(r0);
      const o0z = Math.cos(r0);
      const t0x = Math.cos(r0);
      const t0z = -Math.sin(r0);

      const o1x = Math.sin(r1);
      const o1z = Math.cos(r1);
      const t1x = Math.cos(r1);
      const t1z = -Math.sin(r1);

      const ax = baseArr[i0 * 3] - t0x * 0.28;
      const ay = baseArr[i0 * 3 + 1] + 0.45;
      const az = baseArr[i0 * 3 + 2] - t0z * 0.28;
      const bx = baseArr[i1 * 3] + t1x * 0.28;
      const by = baseArr[i1 * 3 + 1] + 0.45;
      const bz = baseArr[i1 * 3 + 2] + t1z * 0.28;

      const halfD = 0.44;
      const b = pos.length / 3;
      pos.push(
        ax - o0x * halfD, ay, az - o0z * halfD,
        bx - o1x * halfD, by, bz - o1z * halfD,
        bx + o1x * halfD, by, bz + o1z * halfD,
        ax + o0x * halfD, ay, az + o0z * halfD,
      );
      for (let k = 0; k < 4; k++) col.push(tmpC.r, tmpC.g, tmpC.b);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };

    let spanStart = 0;
    let spanCount = 1;
    for (let i = 1; i <= seats.length; i++) {
      let cont = false;
      if (i < seats.length && spanCount < 14) {
        const prev = seats[i - 1];
        const cur = seats[i];
        if (cur.part === prev.part && cur.row === prev.row && cur.zone === prev.zone) {
          const dx = baseArr[i * 3] - baseArr[(i - 1) * 3];
          const dz = baseArr[i * 3 + 2] - baseArr[(i - 1) * 3 + 2];
          if (dx * dx + dz * dz < 9) cont = true;
        }
      }
      if (cont) {
        spanCount++;
      } else {
        emitSpan(spanStart, i - 1, seats[spanStart].zone);
        spanStart = i;
        spanCount = 1;
      }
    }

    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();

    const carpet = new THREE.Mesh(
      g,
      floodlit(std(0xffffff, { vertexColors: true, roughness: 0.88, side: THREE.DoubleSide }), 0.24),
    );
    carpet.name = `${stand.spec.id}-carpet`;
    carpet.visible = false;
    scene.add(carpet);
    stand.carpet = carpet;
  }

  function buildSeatedStands(scene, track) {
    const seatItems = layout.filter((item) => item.type === 'seats').map(tunedItem);
    const seatSpecs = seatItems.map(toSeatSpec);
    const { stands, hitboxes } = buildGrandstands(scene, track, seatSpecs);

    buildStandFoundations(scene, seatItems);

    for (const s of stands) {
      const code = s.spec.code;
      const cat = catByCode[code];
      const lay = layout.find((it) => (it.family || it.code) === code);
      if (cat) {
        const acc = accessLabels(cat);
        s.spec.type = 'seats';
        s.spec.kind = cat.kind;
        s.spec.side = cat.side;
        s.spec.covered = Boolean(cat.roof);
        s.spec.turns = cat.turns;
        s.spec.turnsEn = cat.turnsEn;
        s.spec.access = acc.access;
        s.spec.accessEn = acc.accessEn;
        s.spec.priceBasis = cat.priceBasis;
        s.spec.schematic = schematic;
      }
      const zoneOrder = (preserveZoneOrder && s.spec.grouped && cat?.zones.length > 1)
        ? cat.zones.map((z) => zoneKeyForCatalogZone(cat.code, z.code))
        : null;
      applyStandLayoutMeta(s, {
        overviewEye: lay?.overviewEye,
        seatingEye: lay?.seatingEye,
        blockMaxDist: lay?.blockMaxDist,
        copyRoofBottom: Boolean(lay && (!roofBottomOnlyWhenCatRoof || cat?.roof === true)),
        zoneOrder,
      });
      if (s.spec.grouped || !s.carpet || !s.carpet.isMesh) {
        buildGroupedCarpet(scene, s);
      }
    }

    return { stands, hitboxes, seatItems };
  }

  function orderByCatalog(stands) {
    const byCode = new Map(stands.map((s) => [s.spec.code, s]));
    return catalog.stands.map((c) => byCode.get(c.code)).filter(Boolean);
  }

  return {
    catByCode,
    buildZonesMap,
    accessLabels,
    tierY,
    toSeatSpec,
    standPlans,
    buildStandFoundations,
    buildGroupedCarpet,
    buildSeatedStands,
    orderByCatalog,
  };
}
