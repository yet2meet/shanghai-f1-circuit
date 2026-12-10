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
    { buildGrandstands }, { silverstoneStandSpecs }, { TRACK_POINTS: silverstonePoints },
    sh, shMap, sg, sgMap, au, it, at, jp, lv, mc,
  ] = await Promise.all([
    'kits/grandstand-kit.js', 'circuits/silverstone/stands-data.js', 'circuits/silverstone/track-data.js',
    'circuits/shanghai/stands.js', 'circuits/shanghai/osm-data.js', 'circuits/sg/stands.js', 'circuits/sg/data.js',
    'circuits/melbourne/stands.js', 'circuits/monza/stands.js', 'circuits/spielberg/stands.js',
    'circuits/suzuka/stands.js', 'circuits/vegas/stands.js', 'circuits/monaco/stands.js',
  ].map(load));
  const { loadCircuitJson } = await load('engine/circuit-data.js');
  const [melbourne, monza, spielberg, suzuka, vegas, monaco] = await Promise.all(
    ['au', 'it', 'at', 'jp', 'lv', 'mc'].map((id) => loadCircuitJson(id)),
  );
  const pitNorth = sgMap.PITB.p.map((point) => point[1]);
  return {
    sh: [shMap.OSM_TRACK, sh.buildStands],
    sg: [sgMap.TRACK_POINTS, (scene, track) => sg.buildSGStands(scene, track, {
      turns: sgMap.TURNS,
      buildings: [...sgMap.OSM_BUILDINGS, sgMap.PITB],
      water: sgMap.OSM_AREAS.filter((area) => area.k === 'water'),
      deckUndersideAt: () => Infinity,
      pitFace: { n0: Math.min(...pitNorth), n1: Math.max(...pitNorth) },
    })],
    gb: [silverstonePoints, (scene, track) => buildGrandstands(scene, track, silverstoneStandSpecs(track))],
    jp: [suzuka.track, (scene, track) => jp.buildStands(scene, track, jp.standPlans(track, suzuka.stands))],
    it: [monza.track, (scene, track) => buildGrandstands(scene, track, it.standPlans(monza))],
    au: [melbourne.track, (scene, track) => au.buildMelbourneStands(scene, track, melbourne)],
    lv: [vegas.track, lv.buildVegasStands],
    at: [spielberg.track, (scene, track) => at.buildSpielbergStands(scene, track, spielberg)],
    mc: [monaco.track, (scene, track) => mc.buildMonacoStands(scene, track, monaco)],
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

try {
  const [{ CIRCUITS }, { buildTrack }, seatKit, fixtures] = await Promise.all([
    load('circuits/index.js'), load('engine/track.js'), load('engine/seatkit.js'), seatFixtures(),
  ]);
  for (const circuit of CIRCUITS.filter(({ hasSeats }) => hasSeats)) {
    const [points, buildStands] = fixtures[circuit.id];
    const scene = new THREE.Scene();
    const track = buildTrack(scene, {
      points, wallColor: '#888888',
      hw: ['sh', 'gb'].includes(circuit.id) ? 7.5 : circuit.id === 'mc' ? 5.5 : 6.5,
      pitSide: circuit.id === 'sg' ? 'left' : 'right',
      runoff: !['sg', 'lv', 'mc'].includes(circuit.id),
    });
    const { stands, hitboxes } = buildStands(scene, track);
    scene.updateMatrixWorld(true);
    const standIds = new Set(stands.map(({ spec }) => spec.id));
    assert.equal(standIds.size, stands.length, circuit.id);
    assert.ok(standIds.has(undefined) === false, circuit.id);
    assert.ok(hitboxes.every((hit) => standIds.has(hit.userData.standId)), circuit.id);
    const seatStands = stands.filter((stand) => stand.spec.type === 'seats' && stand.seats?.length);
    assert.ok(seatStands.length > 0, circuit.id);
    let hits = 0;
    for (const stand of seatStands) hits += checkStand(stand, seatKit);
    assert.ok(hits > 0, circuit.id);
    console.log(circuit.id + ' - ' + seatStands.length + ' stands, ' + hits + ' seat mesh hits verified');
  }
} finally {
  delete globalThis.document;
  await vite.close();
}
