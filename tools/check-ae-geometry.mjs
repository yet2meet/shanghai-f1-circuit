import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true }, appType: 'custom' });
const noop = () => {};
const gradient = () => ({ addColorStop: noop });
const context = new Proxy({ createLinearGradient: gradient, createRadialGradient: gradient }, {
  get: (target, key) => target[key] ?? noop,
});
globalThis.document = { createElement: () => ({ getContext: () => context }) };
globalThis.__CIRCUIT_DATA_FETCH__ = async path =>
  JSON.parse(await readFile(new URL(`../public/${path}`, import.meta.url)));
const load = path => vite.ssrLoadModule(`/src/${path}`);

const [matrix, position, scale, quat] = [new THREE.Matrix4(), new THREE.Vector3(),
  new THREE.Vector3(), new THREE.Quaternion()];

function auditHospitality(scene, venues) {
  const down = new THREE.Vector3(0, -1, 0);
  const cast = new THREE.Raycaster();
  const land = scene.getObjectByName('ae-land');
  return venues.filter(item => item.type === 'hospitality').map(({ code, polygon, baseY, host, supportY }) => {
    const group = scene.getObjectByName(`ae-venue-${code}`);
    assert.ok(group, `Missing venue ${code}`);
    const structure = host === 'garage' ? scene.getObjectByName('ae-pit-building')
      : typeof host === 'number' ? scene.getObjectByName(`ae-building-${host}`)
      : scene.getObjectByName(`ae-support-${code}`) ?? land;
    assert.ok(structure, `Missing support for ${code}`);
    const elevation = structure === land ? 0 : supportY ?? baseY;
    const center = group.position;
    const points = [center, ...polygon.map(([x, n]) => new THREE.Vector3(x, 0, -n).lerp(center, 0.27))];
    for (const p of points) {
      cast.set(new THREE.Vector3(p.x, elevation + 0.24, p.z), down);
      const floor = cast.intersectObject(structure, true)[0]?.point.y;
      assert.ok(Number.isFinite(floor) && Math.abs(floor - elevation) <= 0.06, `${code} floor gap at ${p.x}, ${p.z}: ${floor}`);
    }
    if (structure === land) {
      assert.ok(new THREE.Box3().setFromObject(group).min.y <= -0.022, `${code} base does not meet ground`);
    }
    return { code, host: host ?? 'ground', contacts: points.length };
  });
}

function auditGrass(scene, track, map, sampleLine, pit) {
  const grass = scene.getObjectByName('ae-landscape-grass');
  const hill = scene.getObjectByName('ae-venue-HILL');
  assert.ok(grass && hill);
  const cast = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  let checks = 0;
  const verify = (p, label) => {
    checks++;
    cast.set(p.clone().setY(25), down);
    assert.equal(cast.intersectObject(grass, false).length, 0, `Grass covers ${label}`);
    assert.equal(cast.intersectObject(hill, true).filter(({ object }) =>
      object.material.name === 'ae-hill-grass').length, 0, `Hill covers ${label}`);
  };
  for (let i = 0; i < track.N; i += 4) for (const offset of [0, -track.hw, track.hw]) {
    verify(track.pts[i].clone().addScaledVector(track.nor[i], offset), `main circuit sample ${i}`);
  }
  for (let i = 0; i < pit.path.N; i += 5) verify(pit.path.pts[i], `pit lane sample ${i}`);
  for (const road of map.roads) for (const p of sampleLine(road.p, 10)) verify(p, `OSM way ${road.id}`);
  return checks;
}

function auditSceneBoundary(scene, map, contains) {
  const land = scene.getObjectByName('ae-land');
  const water = scene.getObjectByName('ae-yas-marina-water');
  const roads = scene.getObjectByName('ae-roads');
  const paths = scene.getObjectByName('ae-footpaths');
  assert.ok(land && water && roads && paths);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const removed = [[1000, 440], [1175, 820], [1125, 1330], [1250, 1900], [460, 2430]];
  for (const [x, n] of removed) {
    assert.ok(!contains(map.sceneBoundary, x, n));
    ray.set(new THREE.Vector3(x, 90, -n), down);
    assert.equal(ray.intersectObjects([land, roads, paths], false).length, 0, `Offsite surface at ${x}, ${n}`);
    assert.ok(ray.intersectObject(water, false).length, `Missing channel at ${x}, ${n}`);
  }
  const distantWater = [[-12000, 0], [12000, 0], [0, -12000], [0, 12000]];
  for (const [x, n] of distantWater) {
    ray.set(new THREE.Vector3(x, 90, -n), down);
    assert.ok(ray.intersectObject(water, false).length, `Missing water before the far clip at ${x}, ${n}`);
  }
  const roof = scene.getObjectByName('ae-ferrari-roof');
  const funnel = scene.getObjectByName('ae-ferrari-funnel');
  assert.ok(roof && funnel?.children.length >= 3);
  const [x, n] = map.ferrariWorld.funnel;
  ray.set(new THREE.Vector3(x, 80, -n), down);
  assert.ok(ray.intersectObject(land, false).length);
  assert.equal(ray.intersectObject(roof, false).length, 0, 'Roof must leave the glass funnel open');
  ray.set(new THREE.Vector3(x + 64, 80, -n), down);
  const crest = ray.intersectObject(roof, false)[0]?.point.y;
  assert.ok(crest && crest >= 44 && crest <= 48.1, `Roof crest adjacent to funnel: ${crest}`);
  return { removed, distantWater, ferrariRoofTriangles: roof.geometry.index.count / 3, ferrariRoofAtFunnel: crest };
}

function venueRaycast(scene) {
  const geometry = [];
  scene.traverseVisible(object => {
    const material = object.material;
    // The safety mesh and clear railing have visible gaps. Treat them as
    // see-through while keeping solid wall sections and rail posts in the check.
    if (!object.isMesh || object.isInstancedMesh || !material?.visible || material.opacity < 0.8 || material.alphaMap) return;
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    geometry.push({ object, bounds: object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld) });
  });
  const cast = new THREE.Raycaster();
  const interval = new THREE.Box3();
  const direction = new THREE.Vector3();
  return (eye, target) => {
    interval.setFromPoints([eye, target]);
    cast.set(eye, direction.subVectors(target, eye).normalize());
    cast.far = target.distanceTo(eye) - 0.08;
    const objects = geometry.filter(({ bounds }) => bounds.intersectsBox(interval) && cast.ray.intersectsBox(bounds));
    return cast.intersectObjects(objects.map(({ object }) => object), false)[0]?.object;
  };
}

function auditVenueViews(scene, venues, cast) {
  const world = new THREE.Vector3();
  return venues.filter(item => item.type === 'hospitality').map(({ code, height, overviewEye, host }) => {
    assert.ok(overviewEye, `${code} is missing its viewing position`);
    const eye = new THREE.Vector3(...overviewEye);
    const group = scene.getObjectByName(`ae-venue-${code}`);
    const subject = host === 'garage' ? scene.getObjectByName('ae-pit-building') : group;
    const ownMeshes = new Set();
    subject.traverse(object => ownMeshes.add(object));
    if (subject !== group) group.traverse(object => ownMeshes.add(object));
    const blockerCounts = new Map();
    const span = code === 'PC' ? 31 : 9;
    let clear = 0;
    for (const u of [-span, 0, span]) for (const v of [0.3, 0.54, 0.76]) {
      group.localToWorld(world.set(u, height * v, 0));
      const object = cast(eye, world);
      if (!object || ownMeshes.has(object)) clear++;
      else {
        const name = object.name || object.parent?.name || object.material.name || object.material.color?.getHexString();
        blockerCounts.set(name, (blockerCounts.get(name) ?? 0) + 1);
      }
    }
    assert.ok(clear >= 6, `${code}: ${clear}/9 unobstructed samples, blockers ${JSON.stringify([...blockerCounts])}`);
    return { code, clear, samples: 9 };
  });
}

function auditSpectators(scene, stands, map, track, cast) {
  const road = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const floorRay = new THREE.Raycaster(undefined, down, 0, 2.3);
  return stands.filter(({ spec }) => spec.spectator).map(({ spec, H }) => {
    const { spectator, code } = spec;
    const item = map.stands.find(venue => venue.code === code);
    eye.fromArray(spectator.eye);
    if (!spectator.grandstand) {
      const group = scene.getObjectByName(`ae-venue-${code}`);
      if (item.host !== 'garage') {
        const [a, b, c] = item.polygon;
        const local = group.worldToLocal(eye.clone());
        const width = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const depth = Math.hypot(c[0] - b[0], c[1] - b[1]);
        assert.ok(local.y > 1.6 && local.y < H, `${code} eye height above terrace ${local.y}`);
        assert.ok(Math.abs(local.x) < width / 2 && Math.abs(local.z) < depth / 2, `${code} eye outside venue: ${local.toArray()}`);
      }
      floorRay.set(eye, down);
      const floor = item.host === 'garage' ? scene.getObjectByName('ae-pit-building') : group;
      const walkingHeight = floorRay.intersectObject(floor, true)[0]?.distance;
      assert.ok(walkingHeight > 1.2 && walkingHeight < 2.12, `${code} eye height above actual floor: ${walkingHeight}`);
    }
    const goal = new THREE.Vector3(...spectator.aim);
    const target = track.nearest(goal.x, goal.z);
    const blockers = [];
    const measured = new Set();
    for (let i = -item.viewing.radius; i <= item.viewing.radius; i += item.viewing.radius / 4) {
      const offset = Math.round(i * track.N / track.total);
      const index = (target + offset + track.N) % track.N;
      if (measured.has(index)) continue;
      measured.add(index);
      const point = track.pts[index];
      const hit = cast(eye, road.copy(point).add(new THREE.Vector3(0, 0.65, 0)));
      if (hit) blockers.push([offset, hit.name || hit.parent?.name || hit.material.color?.getHexString()]);
    }
    // Check the primary aim and both sides of the line a car passes along.
    const aimed = cast(eye, goal);
    const clear = measured.size - blockers.length;
    assert.ok(!aimed && clear >= Math.ceil(measured.size * 0.75),
      `${code} spectator sightline ${clear}/${measured.size}: ${JSON.stringify(blockers)}`);
    return { code, eye: spectator.eye, aim: spectator.aim, clear, samples: measured.size,
      ...(aimed || blockers.length ? { blocked: blockers, aimed: Boolean(aimed) } : {}) };
  });
}

// Spatial bins inspect every seat in the shell containing the adjacency threshold.
function auditSeats(stands, raceAt) {
  const bins = new Map(), results = new Map();
  let badScale = 0, badNaN = 0, closestCross = Infinity, count = 0;
  const span = 0.85;
  for (const { spec, mesh, seats, base } of stands) {
    if (!mesh || !seats) continue;
    const record = { code: spec.code, seats: seats.length, adjacent: Infinity, track: Infinity };
    results.set(spec.code, record);
    count += seats.length;
    for (let i = 0; i < seats.length; i++) {
      mesh.getMatrixAt(i, matrix);
      if (!matrix.elements.every(Number.isFinite)) {
        badNaN++;
        continue;
      }
      matrix.decompose(position, quat, scale);
      if (Math.max(Math.abs(scale.x - 1), Math.abs(scale.y - 1), Math.abs(scale.z - 1)) > 1e-6) badScale++;
      const x = base[i * 3], z = base[i * 3 + 2];
      const a = Math.floor(x / span), b = Math.floor(z / span);
      const hit = raceAt(x, z);
      if (hit) record.track = Math.min(record.track, hit.d);
      for (let u = a - 1; u <= a + 1; u++) for (let v = b - 1; v <= b + 1; v++) {
        for (const p of bins.get(`${u},${v}`) ?? []) {
          const d = Math.hypot(x - p.x, z - p.z);
          if (p.code === spec.code && p.part === seats[i].part) record.adjacent = Math.min(record.adjacent, d);
          else closestCross = Math.min(closestCross, d);
        }
      }
      const key = `${a},${b}`;
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push({ x, z, code: spec.code, part: seats[i].part });
    }
  }
  assert.equal(badScale, 0);
  assert.equal(badNaN, 0);
  assert.ok(closestCross >= 0.80, `cross-stand spacing ${closestCross}`);
  for (const result of results.values()) {
    assert.ok(result.adjacent >= 0.47, JSON.stringify(result));
    assert.ok(result.track >= 7.5, JSON.stringify(result));
  }
  return { badScale, badNaN, count, crossStandMin: Number.isFinite(closestCross) ? closestCross : '>=0.85',
    stands: [...results.values()] };
}

try {
  const [{ default: profile }, { loadCircuitJson }, { contains, indexPath, sampleLine }, { yasPitProfile },
    { HOTEL_BRIDGE }, { yasStandCatalog }] = await Promise.all([
    load('circuits/yas-marina.js'), load('engine/circuit-data.js'), load('kits/circuit-kit.js'),
    load('circuits/ae/pit.js'), load('circuits/ae/landmarks.js'), load('circuits/ae/stands.js'),
  ]);
  const map = await loadCircuitJson('ae');
  const scene = new THREE.Scene();
  const { stands, track } = await profile.setup(scene, { step: noop, tr: (zh) => zh });
  scene.updateMatrixWorld(true);
  const raceAt = indexPath(track.pts, true, 650);
  const seatAudit = auditSeats(stands, raceAt);
  const seatPlans = yasStandCatalog(map.stands).standPlans();
  const site = [...seatPlans, ...map.stands.filter(s => s.type !== 'seats')].map(({ code, polygon }) => {
    let centerline = Infinity;
    for (const point of sampleLine([...polygon, polygon[0]], 0.75)) {
      centerline = Math.min(centerline, raceAt(point.x, point.z)?.d ?? Infinity);
    }
    assert.ok(centerline >= track.hw + 1, `${code} footprint at ${centerline.toFixed(2)} m from track`);
    return { code, centerline };
  });
  const pit = yasPitProfile(map);
  const hospitality = auditHospitality(scene, map.stands);
  const cast = venueRaycast(scene);
  const sightlines = auditVenueViews(scene, map.stands, cast);
  const spectatorSightlines = auditSpectators(scene, stands, map, track, cast);
  const northClub = map.stands.find(({ code }) => code === 'NSC').viewing;
  const northClubTerrace = !cast(new THREE.Vector3(...northClub.terraceEye), new THREE.Vector3(...northClub.terraceAim));
  assert.ok(northClubTerrace, 'North Straight Club terrace must face the straight');
  const grassChecks = auditGrass(scene, track, map, sampleLine, pit);
  const sceneryAudit = auditSceneBoundary(scene, map, contains);
  const [open, roofIn, roofOut, close] = pit.section;
  const ramp = { descent: 0, ascent: 0, tunnel: Infinity };
  const ray = new THREE.Raycaster();
  const up = new THREE.Vector3(0, 1, 0);
  const roof = scene.getObjectByName('ae-pit-tunnel-underside');
  for (let i = 1; i < pit.path.N; i++) {
    const a = pit.path.pts[i - 1], b = pit.path.pts[i];
    const slope = 100 * (b.y - a.y) / (pit.grade(i) - pit.grade(i - 1));
    if (pit.grade(i) <= roofIn) ramp.descent = Math.max(ramp.descent, -slope);
    if (pit.grade(i) >= roofOut) ramp.ascent = Math.max(ramp.ascent, slope);
    if (pit.grade(i) < roofIn + 2 || pit.grade(i) > roofOut - 2) continue;
    for (const offset of [-3, 0, 3]) {
      const road = b.clone().addScaledVector(pit.path.nor[i], offset).addScaledVector(up, 0.163);
      ray.set(road, up);
      const d = ray.intersectObject(roof, false)[0]?.distance ?? 0;
      ramp.tunnel = Math.min(ramp.tunnel, d);
    }
  }
  assert.ok(ramp.tunnel > 4.5 && ramp.descent > 0 && ramp.ascent > 0);
  const hotel = scene.getObjectByName('ae-hotel-link');
  const hotelShell = scene.getObjectByName('ae-hotel-grid-shell');
  const hotelPanels = hotelShell.children.filter(object => object.isMesh && object.material.transparent)
    .reduce((count, object) => count + object.geometry.attributes.position.count / 6, 0);
  assert.ok(hotelPanels > 5000);
  let bridgeClearance = Infinity;
  let shellClearance = Infinity;
  for (const [i, point] of track.pts.entries()) {
    if (point.x < 330 || point.x > 354 || -point.z < 18 || -point.z > 32) continue;
    for (const side of [-track.hw, 0, track.hw]) {
      ray.set(point.clone().addScaledVector(track.nor[i], side).addScaledVector(up, 0.16), up);
      const distance = ray.intersectObject(hotel, true)[0]?.distance;
      if (distance != null) bridgeClearance = Math.min(bridgeClearance, distance);
      const shell = ray.intersectObject(hotelShell, true)[0]?.distance;
      if (shell != null) shellClearance = Math.min(shellClearance, shell);
    }
  }
  assert.ok(Math.abs(bridgeClearance - (HOTEL_BRIDGE.bottom - 0.16)) < 0.06);
  assert.ok(Number.isFinite(shellClearance) && shellClearance > bridgeClearance);
  console.log(JSON.stringify({ ...seatAudit, site, hospitality, sightlines, spectatorSightlines, northClubTerrace,
    grassChecks, sceneryAudit, layoutLength: map.sourceLength, renderedLength: track.total,
    pit: { section: [open, roofIn, roofOut, close], ...ramp }, hotelBridgeMin: bridgeClearance,
    hotelShellMin: shellClearance, hotelPanels }, null, 2));
} finally {
  delete globalThis.document;
  delete globalThis.__CIRCUIT_DATA_FETCH__;
  await vite.close();
}
