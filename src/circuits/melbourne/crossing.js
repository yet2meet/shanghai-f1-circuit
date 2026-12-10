import * as THREE from 'three';
import { std, V } from '../../engine/util.js';
import { meshBatch, sign } from '../../kits/mesh-kit.js';

// Mapped MSAC footbridges in OSM; skipped by flat ground road rendering.
export const crossingWays = new Set([58946759, 1027562875]);

const TRACK_ASPHALT_Y = 0.16;
const MIN_CLEARANCE_M = 5.35; // Strictly >= 5.0 m above track asphalt (and clears 4.7 m catchfence)
const GIRDER_DEPTH = 0.45;
const ROOF_HEIGHT = 2.85;

function inBounds(pt, bounds) {
  if (!bounds) return true;
  const [x0, n0, x1, n1] = bounds;
  return pt[0] >= x0 && pt[0] <= x1 && pt[1] >= n0 && pt[1] <= n1;
}

function makeSection(batch, from, to) {
  const along = to.clone().sub(from).setY(0);
  const length = along.length();
  along.normalize();
  const normal = new THREE.Vector3(along.z, 0, -along.x);
  const yaw = Math.atan2(along.x, along.z);
  const at = (u, side, y) => from.clone().addScaledVector(along, u).addScaledVector(normal, side).setY(y);
  const box = (mat, u, y, side, w, h, d) => {
    const p = at(u, side, y);
    batch.add(mat, new THREE.BoxGeometry(w, h, d).rotateY(yaw).translate(p.x, p.y, p.z));
  };
  return { at, box, along, normal, length, yaw };
}

function addRailings(batch, steel, sec, width, yAt, first = true, last = true) {
  for (const side of [-1, 1]) {
    const offset = side * (width / 2 - 0.10);
    for (const h of [0.55, 1.08]) {
      batch.beam(steel, sec.at(0, offset, yAt(0) + h), sec.at(sec.length, offset, yAt(sec.length) + h), 0.055);
    }
    const count = Math.max(2, Math.ceil(sec.length / 2.2));
    for (let i = first ? 0 : 1; i <= count - Number(!last); i++) {
      const u = (i * sec.length) / count;
      batch.beam(steel, sec.at(u, offset, yAt(u) - 0.06), sec.at(u, offset, yAt(u) + 1.10), 0.055);
    }
  }
}

function buildTrussSpan(batch, mats, from, to, width, deckY, { roofed = true, trussDiagonals = true, midPiers = false } = {}) {
  const { steel, structure, roof, tread, concrete } = mats;
  const span = makeSection(batch, from, to);
  const { length } = span;

  // Deck slab & side structural girders (bottom at deckY - GIRDER_DEPTH)
  span.box(tread, length / 2, deckY - 0.05, 0, width, 0.10, length);
  for (const side of [-1, 1]) {
    span.box(structure, length / 2, deckY - GIRDER_DEPTH / 2, side * (width / 2 - 0.16), 0.28, GIRDER_DEPTH, length);
  }
  addRailings(batch, steel, span, width, () => deckY, true, true);

  // Portal frames + optional roof + Warren truss diagonals
  const bays = Math.max(3, Math.ceil(length / 3.4));
  const topY = deckY + ROOF_HEIGHT;
  if (roofed) {
    span.box(roof, length / 2, topY + 0.08, 0, width + 0.56, 0.14, length + 0.50);
  }
  for (let i = 0; i <= bays; i++) {
    const u = (i * length) / bays;
    for (const side of [-1, 1]) {
      const off = side * (width / 2 - 0.10);
      batch.beam(steel, span.at(u, off, deckY - 0.22), span.at(u, off, topY), 0.095);
      if (trussDiagonals && i < bays) {
        const uNext = ((i + 1) * length) / bays;
        const even = i % 2 === 0;
        batch.beam(
          steel,
          span.at(even ? u : uNext, off, deckY + 0.05),
          span.at(even ? uNext : u, off, topY - 0.05),
          0.07,
        );
      }
    }
    if (roofed) {
      batch.beam(steel, span.at(u, -width / 2 - 0.1, topY - 0.03), span.at(u, width / 2 + 0.1, topY - 0.03), 0.11);
    }
  }
  if (trussDiagonals) {
    for (const side of [-1, 1]) {
      const off = side * (width / 2 - 0.10);
      batch.beam(steel, span.at(0, off, topY - 0.04), span.at(length, off, topY - 0.04), 0.10);
    }
  }

  // End abutment support towers grounded to y = 0
  for (const u of [0.35, length - 0.35]) {
    for (const side of [-1, 1]) {
      const off = side * (width / 2 - 0.24);
      span.box(structure, u, (deckY - GIRDER_DEPTH) / 2, off, 0.36, deckY - GIRDER_DEPTH, 0.42);
      span.box(concrete, u, 0.12, off, 0.72, 0.24, 0.72);
    }
    if (midPiers) {
      span.box(concrete, u, 0.10, 0, width + 0.4, 0.20, 0.80);
    }
  }

  return span;
}

function buildStairFlight(batch, mats, foot, top, width, deckY, surface, steps = 24) {
  const { steel, structure, tread, edge, concrete } = mats;
  const flight = makeSection(batch, foot, top);
  const landing = 0.85;
  const runLen = Math.max(2.0, flight.length - landing);
  const step = runLen / steps;
  const rise = (deckY - surface) / steps;
  const yAt = u => surface + Math.max(0, Math.min(1, (u - landing) / runLen)) * (deckY - surface);

  // Ground concrete pad & stair flights
  flight.box(concrete, landing / 2, surface / 2, 0, width + 0.3, surface + 0.04, landing + 0.2);
  for (let i = 0; i < steps; i++) {
    const u = landing + i * step;
    const y = surface + (i + 1) * rise;
    flight.box(tread, u + step / 2, y - (rise + 0.09) / 2, 0, width, rise + 0.09, step + 0.02);
    flight.box(edge, u + 0.025, y + 0.005, 0, width - 0.16, 0.015, 0.045);
  }
  for (const side of [-1, 1]) {
    const off = side * (width / 2 - 0.16);
    batch.beam(structure, flight.at(landing, off, surface - 0.05), flight.at(flight.length, off, deckY - 0.22), 0.22);
  }
  // Mid-flight support post grounded to y = 0
  const uMid = landing + runLen * 0.5;
  const yMid = yAt(uMid);
  for (const side of [-1, 1]) {
    const off = side * (width / 2 - 0.20);
    flight.box(structure, uMid, (yMid - 0.15) / 2, off, 0.24, yMid - 0.15, 0.24);
    flight.box(concrete, uMid, 0.09, off, 0.50, 0.18, 0.50);
  }
  addRailings(batch, steel, flight, width, yAt, true, false);
  return flight;
}

function buildSwitchbackAccess(batch, mats, deckEnd, outwardDir, sideDir, width, deckY, surface) {
  // Elevated landing outside abutment + two parallel opposing stair/ramp runs down to ground pad.
  const { structure, tread, concrete, steel } = mats;
  const halfLen = 11.0;
  const rampGap = width + 0.55;

  // Upper landing platform extending outward 2.8 m
  const landEnd = deckEnd.clone().addScaledVector(outwardDir, 2.8);
  const land = makeSection(batch, deckEnd, landEnd);
  land.box(tread, land.length / 2, deckY - 0.05, 0, width, 0.10, land.length);
  for (const s of [-1, 1]) {
    land.box(structure, land.length / 2, deckY - GIRDER_DEPTH / 2, s * (width / 2 - 0.15), 0.24, GIRDER_DEPTH, land.length);
    land.box(structure, land.length - 0.22, (deckY - GIRDER_DEPTH) / 2, s * (width / 2 - 0.22), 0.30, deckY - GIRDER_DEPTH, 0.30);
    land.box(concrete, land.length - 0.22, 0.10, s * (width / 2 - 0.22), 0.60, 0.20, 0.60);
  }
  addRailings(batch, steel, land, width, () => deckY, false, true);

  // Mid-landing offset laterally along sideDir
  const midY = (deckY + surface) * 0.5;
  const upperStart = landEnd.clone().addScaledVector(outwardDir, -1.0);
  const midA = upperStart.clone().addScaledVector(sideDir, halfLen);
  const midB = midA.clone().addScaledVector(outwardDir, rampGap);
  const groundFoot = upperStart.clone().addScaledVector(outwardDir, rampGap);

  // Upper flight: midA (midY) -> upperStart (deckY)
  buildStairFlight(batch, mats, midA, upperStart, width * 0.85, deckY, midY, 14);
  // Mid-landing platform connecting midA and midB
  const midSec = makeSection(batch, midA, midB);
  midSec.box(tread, midSec.length / 2, midY - 0.06, 0, width * 0.9, 0.12, midSec.length + width * 0.9);
  for (const s of [-1, 1]) {
    midSec.box(structure, midSec.length / 2, (midY - 0.12) / 2, s * (width * 0.45 - 0.15), 0.24, midY - 0.12, 0.24);
    midSec.box(concrete, midSec.length / 2, 0.09, s * (width * 0.45 - 0.15), 0.50, 0.18, 0.50);
  }
  addRailings(batch, steel, midSec, width * 0.9, () => midY, true, true);

  // Lower flight: groundFoot (surface) -> midB (midY)
  buildStairFlight(batch, mats, groundFoot, midB, width * 0.85, midY, surface, 14);

  return groundFoot;
}

function nearestTrackStation(track, x, n) {
  const z = -n;
  const idx = track.nearest(x, z);
  const p = track.pts[idx];
  const nor = track.nor[idx];
  const tan = track.tan[idx];
  const hw = track.widthAt(idx);
  const runoffL = track.gwL?.[idx] ?? 0;
  const runoffR = track.gwR?.[idx] ?? 0;
  return { idx, p, nor, tan, hw, runoffL, runoffR };
}

export function buildCrossings(scene, track, map, surface = 0.056) {
  const root = new THREE.Group();
  root.name = 'melbourne-crossings';
  scene.add(root);

  const batch = meshBatch(root);
  const mats = {
    steel: std('#5e6b73', { metalness: 0.42, roughness: 0.52 }, 0.24),
    structure: std('#455159', { metalness: 0.36, roughness: 0.60 }, 0.20),
    roof: std('#ced6dc', { metalness: 0.28, roughness: 0.52, side: THREE.DoubleSide }, 0.24),
    tread: std('#a7acb0', { metalness: 0.20, roughness: 0.72 }, 0.22),
    edge: std('#f0c84b', { roughness: 0.65 }, 0.30),
    concrete: std('#9da097', {}, 0.18),
  };

  const feet = new Set();
  const connectors = [];
  const bridgeClearances = [];
  const camBuildings = [];
  const bridgeFootprints = [];

  // 1. Track pedestrian overpasses (Main Straight / Pit Exit->T1, T3-T4 Ricciardo, T11-T12 Webber)
  const trackOverpasses = [
    {
      id: 'au-overpass-main',
      name: 'PIT STRAIGHT / GATE 1 OVERPASS',
      seed: [-94.8, 145.2],
      width: 4.2,
    },
    {
      id: 'au-overpass-t3-t4',
      name: 'TURN 3-4 / RICCIARDO OVERPASS',
      seed: [-431.0, 860.2],
      width: 4.2,
    },
    {
      id: 'au-overpass-t11-t12',
      name: 'TURN 11-12 / WEBBER OVERPASS',
      seed: [791.0, -439.0],
      width: 4.0,
    },
  ];

  for (const spec of trackOverpasses) {
    const st = nearestTrackStation(track, spec.seed[0], spec.seed[1]);
    const trackAsphaltY = st.p.y + TRACK_ASPHALT_Y;
    const soffitY = Math.max(5.55, trackAsphaltY + MIN_CLEARANCE_M);
    const deckY = soffitY + GIRDER_DEPTH;
    const clearanceM = +(soffitY - trackAsphaltY).toFixed(3);

    // Clear both track half-width + runoff + barrier/catchfence + abutment margin
    const offOut = st.hw + st.runoffL + 7.5;
    const offIn = st.hw + st.runoffR + 7.5;
    const endOut = st.p.clone().addScaledVector(st.nor, offOut).setY(0);
    const endIn = st.p.clone().addScaledVector(st.nor, -offIn).setY(0);

    const span = buildTrussSpan(batch, mats, endOut, endIn, spec.width, deckY, {
      roofed: true,
      trussDiagonals: true,
      midPiers: true,
    });

    // Overhead race banner sign facing oncoming cars
    const banner = sign(spec.name, Math.min(18, spec.width * 3.6), 0.95, '#132a3e');
    const mid = endOut.clone().lerp(endIn, 0.5);
    banner.position.set(mid.x, deckY + ROOF_HEIGHT * 0.5, mid.z);
    banner.rotation.y = Math.atan2(-st.tan.x, -st.tan.z);
    root.add(banner);

    // Grounded switchback stairs/ramps at BOTH ends (folded outward away from track barrier)
    const footOut = buildSwitchbackAccess(
      batch, mats, endOut, st.nor.clone(), st.tan.clone(), spec.width, deckY, surface,
    );
    const footIn = buildSwitchbackAccess(
      batch, mats, endIn, st.nor.clone().negate(), st.tan.clone().negate(), spec.width, deckY, surface,
    );

    for (const foot of [footOut, footIn]) {
      const xn = [+(foot.x).toFixed(2), +(-foot.z).toFixed(2)];
      feet.add(`${xn[0]},${xn[1]}`);
      connectors.push(xn);
    }

    const outline = [[0, -spec.width / 2], [span.length, -spec.width / 2], [span.length, spec.width / 2], [0, spec.width / 2]]
      .flatMap(([u, side]) => {
        const p = span.at(u, side, 0);
        return [p.x, -p.z];
      });
    camBuildings.push({ p: outline, m: soffitY, h: deckY + ROOF_HEIGHT + 0.15 });
    bridgeFootprints.push([
      [endOut.x, -endOut.z],
      [endIn.x, -endIn.z],
      [footOut.x, -footOut.z],
      [footIn.x, -footIn.z],
    ]);
    bridgeClearances.push({
      id: spec.id,
      name: spec.name,
      overTrack: true,
      trackIdx: st.idx,
      trackAsphaltY: +trackAsphaltY.toFixed(3),
      soffitY: +soffitY.toFixed(3),
      deckY: +deckY.toFixed(3),
      minClearanceM: clearanceM,
      spanM: +span.length.toFixed(2),
    });
  }

  // 2. Mapped MSAC footbridges from map.bridges (if inside venue bounds)
  for (const br of map.bridges ?? []) {
    if (!br.p?.length || br.p.length < 2) continue;
    if (!br.p.some(pt => inBounds(pt, map.bounds))) continue;

    const a = V(...br.p[0]);
    const b = V(...br.p.at(-1));
    const deckY = 5.75;
    const soffitY = deckY - GIRDER_DEPTH;
    const width = Math.max(2.4, br.w || 2.4);
    const span = buildTrussSpan(batch, mats, a, b, width, deckY, {
      roofed: true,
      trussDiagonals: true,
      midPiers: false,
    });

    // Grounded stair connection beside each mapped footbridge end so ground paths tie in
    const stairDir = span.normal.clone();
    const stairBase = a.clone().addScaledVector(span.along, 1.5);
    const stairFoot = stairBase.clone().addScaledVector(stairDir, 10.5);
    buildStairFlight(batch, mats, stairFoot, stairBase, width, deckY, surface, 22);
    const footXN = [+stairFoot.x.toFixed(2), +(-stairFoot.z).toFixed(2)];
    feet.add(`${footXN[0]},${footXN[1]}`);
    connectors.push(footXN);

    const outline = [[0, -width / 2], [span.length, -width / 2], [span.length, width / 2], [0, width / 2]]
      .flatMap(([u, side]) => {
        const p = span.at(u, side, 0);
        return [p.x, -p.z];
      });
    camBuildings.push({ p: outline, m: soffitY, h: deckY + ROOF_HEIGHT + 0.15 });
    bridgeFootprints.push([[a.x, -a.z], [b.x, -b.z], footXN]);
    bridgeClearances.push({
      id: br.id,
      name: br.name || `MSAC Footbridge ${br.id}`,
      overTrack: false,
      trackAsphaltY: surface,
      soffitY: +soffitY.toFixed(3),
      deckY: +deckY.toFixed(3),
      minClearanceM: +(soffitY - surface).toFixed(3),
      spanM: +span.length.toFixed(2),
    });
  }

  batch.flush();

  const trackClearances = bridgeClearances.filter(c => c.overTrack);
  const minClearanceM = trackClearances.length
    ? Math.min(...trackClearances.map(c => c.minClearanceM))
    : Math.min(...bridgeClearances.map(c => c.minClearanceM));

  console.info(
    `[melbourne/crossing] Built ${trackOverpasses.length} track overpasses + ${bridgeClearances.length - trackOverpasses.length} mapped footbridges; minClearanceM=${minClearanceM.toFixed(2)} m`,
  );

  return {
    root,
    feet,
    connectors,
    bridgeClearances,
    minClearanceM,
    camBuildings,
    bridgeFootprints,
  };
}

export const buildFootbridge = buildCrossings;
