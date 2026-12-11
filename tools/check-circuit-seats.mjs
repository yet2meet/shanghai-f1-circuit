import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicDir = join(root, 'public');
globalThis.__CIRCUIT_DATA_FETCH__ = async (relPath, binary) => {
  const buf = await readFile(join(publicDir, relPath));
  return binary ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : JSON.parse(buf.toString('utf8'));
};
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom' });
const load = (file) => vite.ssrLoadModule('/src/' + file);
const noOp = () => {};
const gradient = () => ({ addColorStop: noOp });
const canvasContext = new Proxy({ createRadialGradient: gradient, createLinearGradient: gradient }, {
  get: (target, key) => target[key] ?? noOp,
});
// Materials need a 2D canvas during model construction. The checks only use geometry.
globalThis.document = { createElement(tag) {
  assert.equal(tag, 'canvas');
  return { getContext: () => canvasContext };
} };

async function seatFixtures() {
  const [
    { silverstoneStandSpecs, buildSilverstoneStands }, { TRACK_POINTS: silverstonePoints },
    sh, shMap, sg, sgMap, au, it, at, jp, lv, mc, ae,
  ] = await Promise.all([
    'circuits/silverstone/stands-data.js', 'circuits/silverstone/track-data.js',
    'circuits/shanghai/stands.js', 'circuits/shanghai/osm-data.js', 'circuits/sg/stands.js', 'circuits/sg/data.js',
    'circuits/melbourne/stands.js', 'circuits/monza/stands.js', 'circuits/spielberg/stands.js',
    'circuits/suzuka/stands.js', 'circuits/vegas/stands.js', 'circuits/monaco/stands.js', 'circuits/ae/stands.js',
  ].map(load));
  const { loadCircuitJson } = await load('engine/circuit-data.js');
  const [melbourne, monza, spielberg, suzuka, vegas, monaco, yas] = await Promise.all(
    ['au', 'it', 'at', 'jp', 'lv', 'mc', 'ae'].map((id) => loadCircuitJson(id)),
  );
  const pitNorth = sgMap.PITB.p.filter((_, idx) => idx % 2 === 1);
  const pitPoly = [];
  for (let k = 0; k < sgMap.PITB.p.length; k += 2) pitPoly.push([sgMap.PITB.p[k], sgMap.PITB.p[k + 1]]);
  return {
    sh: [shMap.OSM_TRACK, sh.buildStands],
    sg: [sgMap.TRACK_POINTS, (scene, track) => sg.buildSGStands(scene, track, {
      turns: sgMap.TURNS,
      buildings: [...sgMap.OSM_BUILDINGS, sgMap.PITB],
      water: sgMap.OSM_AREAS.filter((area) => area.k === 'water'),
      deckUndersideAt: () => Infinity,
      pitFace: { n0: Math.min(...pitNorth), n1: Math.max(...pitNorth) },
      pitPoly,
    })],
    gb: [silverstonePoints, (scene, track) => buildSilverstoneStands(scene, track, silverstoneStandSpecs(track))],
    jp: [suzuka.track, (scene, track) => jp.buildStands(scene, track, jp.standPlans(track, suzuka.stands), suzuka)],
    it: [monza.track, (scene, track) => it.buildMonzaStands(scene, track, monza)],
    au: [melbourne.track, (scene, track) => au.buildMelbourneStands(scene, track, melbourne)],
    lv: [vegas.track, lv.buildVegasStands],
    at: [spielberg.track, (scene, track) => at.buildSpielbergStands(scene, track, spielberg)],
    mc: [monaco.track, (scene, track) => mc.buildMonacoStands(scene, track, monaco)],
    ae: [yas.track, (scene, track) => ae.buildYasStands(scene, track, yas.stands)],
  };
}

const raycaster = new THREE.Raycaster();
const instance = new THREE.Matrix4();

function checkStand(stand, seatKit) {
  const { mesh, base, rot, seats, spec } = stand;
  assert.equal(base.length, seats.length * 3, spec.id);
  assert.equal(rot.length, seats.length, spec.id);
  assert.equal(mesh.count, seats.length, spec.id);
  assert.ok(seats.every((seat) => spec.zones[seat.zone] && seat.row > 0 && seat.num > 0), spec.id);
  const marked = Math.floor(seats.length / 2);
  const { MARKED_SEAT_SCALE, MARKED_SEAT_LIFT, seatMatrix, pickSeat } = seatKit;
  mesh.setMatrixAt(marked, seatMatrix(stand, marked, MARKED_SEAT_SCALE, MARKED_SEAT_LIFT, instance));
  mesh.computeBoundingSphere();
  mesh.geometry.computeBoundingBox();
  const { min, max } = mesh.geometry.boundingBox;
  const frontFace = new THREE.Vector3(0, max.y > 0.5 ? 0.75 : (min.y + max.y) / 2, max.y > 0.5 ? 0.18 : min.z + 0.03);
  let meshHits = 0;
  for (const index of new Set([0, marked, seats.length - 1])) {
    mesh.getMatrixAt(index, instance);
    const target = frontFace.clone().applyMatrix4(instance).applyMatrix4(mesh.matrixWorld);
    const front = new THREE.Vector3(-Math.sin(rot[index]), 0, -Math.cos(rot[index]));
    const eye = target.clone().addScaledVector(front, 4).add(new THREE.Vector3(0.15, 1.25, 0));
    raycaster.set(eye, target.sub(eye).normalize());
    const hit = raycaster.intersectObject(mesh, false)[0]?.instanceId ?? -1;
    assert.equal(pickSeat(stand, raycaster.ray, 'mouse'), hit, spec.id);
    assert.equal(pickSeat(stand, raycaster.ray, 'touch'), stand.pickTouchSeat(raycaster.ray), spec.id);
    if (hit >= 0) meshHits++;
  }
  raycaster.set(new THREE.Vector3(0, 1000, 0), new THREE.Vector3(0, 1, 0));
  assert.equal(pickSeat(stand, raycaster.ray, 'mouse'), -1, spec.id);
  return meshHits;
}

function checkSeatGeometry(stand, track, hw, circuitId) {
  const { base, rot, seats, parts, spec } = stand;
  const partRows = new Map();
  let minTrackDist = Infinity;
  for (let i = 0; i < seats.length; i++) {
    const sx = base[i * 3], sz = base[i * 3 + 2];
    const ni = track.nearest(sx, sz);
    const d = Math.hypot(track.pts[ni].x - sx, track.pts[ni].z - sz);
    if (d < minTrackDist) minTrackDist = d;
    const p = parts[seats[i].part];
    const fx = -Math.sin(rot[i]), fz = -Math.cos(rot[i]);
    assert.ok(fx * p.f.x + fz * p.f.z >= -0.2, `${circuitId} ${spec.id} flipped seat ${i}`);
    const pk = seats[i].part;
    if (!partRows.has(pk)) partRows.set(pk, { r1: [], rMax: [], maxR: 0 });
    const pr = partRows.get(pk);
    if (seats[i].row > pr.maxR) pr.maxR = seats[i].row;
  }
  assert.ok(minTrackDist >= hw + 1.0, `${circuitId} ${spec.id} minTrackDist ${minTrackDist.toFixed(2)} < ${hw + 1.0}`);
  for (let i = 0; i < seats.length; i++) {
    const pr = partRows.get(seats[i].part);
    if (seats[i].row === 1) pr.r1.push([base[i * 3], base[i * 3 + 1], base[i * 3 + 2]]);
    if (seats[i].row === pr.maxR) pr.rMax.push([base[i * 3], base[i * 3 + 1], base[i * 3 + 2]]);
  }
  for (const [pk, pr] of partRows) {
    if (!pr.r1.length || !pr.rMax.length || pr.maxR <= 1) continue;
    const avg = (arr) => arr.reduce((a, b) => [a[0] + b[0] / arr.length, a[1] + b[1] / arr.length, a[2] + b[2] / arr.length], [0, 0, 0]);
    const a1 = avg(pr.r1), aM = avg(pr.rMax);
    const p = parts[pk];
    const dotDir = (a1[0] - aM[0]) * p.f.x + (a1[2] - aM[2]) * p.f.z;
    assert.ok(dotDir >= 0 && aM[1] >= a1[1], `${circuitId} ${spec.id} part ${pk} front/back inversion`);
  }
}

function checkNoStandOverlaps(seatStands, circuitId) {
  const boxes = seatStands.map((s) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < s.seats.length; i++) {
      const x = s.base[i * 3], z = s.base[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    return { s, minX, maxX, minZ, maxZ };
  });
  for (let a = 0; a < boxes.length; a++) {
    for (let b = a + 1; b < boxes.length; b++) {
      const A = boxes[a], B = boxes[b];
      if (A.maxX < B.minX - 1 || B.maxX < A.minX - 1 || A.maxZ < B.minZ - 1 || B.maxZ < A.minZ - 1) continue;
      const stepA = Math.max(1, Math.floor(A.s.seats.length / 400));
      const stepB = Math.max(1, Math.floor(B.s.seats.length / 400));
      for (let i = 0; i < A.s.seats.length; i += stepA) {
        const ax = A.s.base[i * 3], az = A.s.base[i * 3 + 2];
        for (let j = 0; j < B.s.seats.length; j += stepB) {
          const dx = ax - B.s.base[j * 3], dz = az - B.s.base[j * 3 + 2];
          assert.ok(dx * dx + dz * dz >= 0.8 * 0.8, `${circuitId} overlap between ${A.s.spec.id} and ${B.s.spec.id}`);
        }
      }
    }
  }
}

try {
  const [{ CIRCUITS }, { buildTrack }, seatKit, fixtures] = await Promise.all([
    load('circuits/index.js'), load('engine/track.js'), load('engine/seatkit.js'), seatFixtures(),
  ]);
  for (const circuit of CIRCUITS.filter(({ hasSeats }) => hasSeats)) {
    const [points, buildStands] = fixtures[circuit.id];
    const hw = ['sh', 'gb'].includes(circuit.id) ? 7.5 : circuit.id === 'mc' ? 5.5 : 6.5;
    const scene = new THREE.Scene();
    const track = buildTrack(scene, {
      points, wallColor: '#888888', hw,
      pitSide: circuit.id === 'sg' ? 'left' : 'right',
      runoff: !['sg', 'lv', 'mc'].includes(circuit.id),
    });
    const { stands, hitboxes } = buildStands(scene, track);
    scene.updateMatrixWorld(true);
    const standIds = new Set(stands.map(({ spec }) => spec.id));
    assert.equal(standIds.size, stands.length, circuit.id);
    assert.ok(standIds.has(undefined) === false, circuit.id);
    assert.ok(hitboxes.every((hit) => standIds.has(hit.userData.standId)), circuit.id);
    for (const stand of stands) {
      const { spec, center, labelPos, parts } = stand;
      assert.ok(Object.keys(spec.zones || {}).length > 0, `${circuit.id} ${spec.id} missing zones`);
      assert.ok(center?.isVector3 && labelPos?.isVector3 && Array.isArray(parts) && parts.length > 0, `${circuit.id} ${spec.id} invalid geometry metadata`);
    }
    const seatStands = stands.filter((stand) => stand.spec.type === 'seats' && stand.seats?.length);
    assert.ok(seatStands.length > 0, circuit.id);
    let hits = 0;
    for (const stand of seatStands) {
      hits += checkStand(stand, seatKit);
      checkSeatGeometry(stand, track, hw, circuit.id);
    }
    checkNoStandOverlaps(seatStands, circuit.id);
    assert.ok(hits > 0, circuit.id);
    console.log(`${circuit.id} - ${stands.length} entries (${seatStands.length} seated), ${hits} seat mesh hits verified`);
  }
} finally {
  delete globalThis.document;
  await vite.close();
}
