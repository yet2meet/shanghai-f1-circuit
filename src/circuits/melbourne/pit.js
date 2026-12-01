import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { crewGeo } from '../../garagekit.js';
import { asGround } from '../../osm.js';
import { screenAtlas, screenGeo } from '../../pitscreens.js';
import { TEAMS } from '../../teams.js';
import { floodlit, makePath, ribbon, rng, std, V } from '../../util.js';
import { garageInterior } from '../suzuka/garage-interior.js';
import { meshBatch, sign } from '../suzuka/meshes.js';
import { indexPath, sampleLine } from '../suzuka/terrain.js';

const SURFACE = 0.163;
const FAST_LEFT = 3.30;
const FAST_RIGHT = -0.45;
const ENTRY_RIGHT = 2.80;
const WALL_OFF = 5.42;
const BOOTH_OFF = 4.25;
const SKINS = ['#f3d2b4', '#e8bc96', '#d29f78', '#a8714d', '#7a4e33'];
const UP = new THREE.Vector3(0, 1, 0);
const blend = THREE.MathUtils.smoothstep;

// FIA 2026 Australian GP Pit Building:
// 4 FIA bays (Pit Entry / south) + 11 teams x 4 bays + 4 FOM bays (Pit Exit / north) = 52 bays.
// Local X runs south (Entry, x=0) -> north (Exit, x=length), so Pit Exit -> Pit Entry is McLaren -> Cadillac.
const BAY_COUNT = 52;
const TEAM_OFFSET = 4;
const BAYS_PER_TEAM = 4;

export function pitPath(map) {
  return makePath(sampleLine(map.pit, 1.7));
}

export function buildPit(scene, track, map, path = pitPath(map)) {
  const root = new THREE.Group();
  root.name = 'melbourne-pit';
  const garages = new THREE.Group();
  garages.name = 'melbourne-pit-garages';

  // map.garage corners: [0]=entry_pit, [1]=entry_paddock, [2]=exit_paddock, [3]=exit_pit
  const [a, b, c, d] = map.garage.map(p => V(...p));
  const along = d.clone().sub(a).normalize();
  const inward = new THREE.Vector3(-along.z, 0, along.x); // Pit lane -> Paddock / Albert Park Lake
  const length = a.distanceTo(d);
  const depth = a.distanceTo(b);
  garages.position.copy(a).setY(SURFACE);
  garages.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), inward));
  root.add(garages);
  root.updateMatrixWorld(true);

  const raceAt = indexPath(track.pts, true, 28);
  const laneAt = indexPath(path.pts, false, 48);
  const asphalt = scene.getObjectByName('circuit-asphalt')?.material
    ?? std('#383c3d', { roughness: 0.92 }, 0.55);
  const concrete = std('#c8c4bb', {}, 0.38);
  const line = std('#f3f1e8', {}, 0.66);
  const glass = std('#5c8995', { roughness: 0.27, metalness: 0.32 }, 0.24);
  const dark = std('#2b3136', {}, 0.29);
  const fascia = std('#dddcd4', {}, 0.30);
  const rails = std('#809194', { metalness: 0.31 }, 0.28);
  const maroon = std('#883645', {}, 0.44);
  const batch = meshBatch(root);
  const position = (i, off, y) => path.pts[i].clone().addScaledVector(path.nor[i], off).setY(y);

  // Taper pit apron smoothly from entry/exit lane (ENTRY_RIGHT) to full garage frontage.
  const apron = path.pts.map((p, i) => {
    const alignment = -path.nor[i].dot(inward);
    const reach = p.clone().sub(a).dot(inward) / Math.max(alignment, 0.5);
    const mouth = p.clone().addScaledVector(path.nor[i], reach);
    const u = mouth.sub(a).dot(along);
    const taper = blend(Math.min(u, length - u), -24, 1);
    return THREE.MathUtils.lerp(ENTRY_RIGHT, Math.max(ENTRY_RIGHT, -reach + 0.13), taper);
  });

  const prevDepthWrite = asphalt.depthWrite;
  const lanes = new THREE.Mesh(ribbon(path, { offA: FAST_LEFT, offB: i => -apron[i], y: SURFACE, uv: 16 }), asphalt);
  lanes.name = 'melbourne-pit-pavement';
  root.add(asGround(lanes, -1.18));
  asphalt.depthWrite = prevDepthWrite;

  const joins = (i, off, tolerance = 0.65) => {
    const p = position(i, off, 0);
    const hit = raceAt(p.x, p.z);
    return Boolean(hit && hit.d < track.widthAt(hit.i) + tolerance);
  };
  const paint = (lo, hi, mat, skip) => {
    const item = new THREE.Mesh(ribbon(path, {
      offA: hi, offB: lo, y: SURFACE + 0.043, skip,
    }), mat);
    root.add(asGround(item, -0.97));
  };

  // Track-side fast-lane edge line (dashed through entry/exit merge, omitted once inside main track).
  paint(FAST_LEFT - 0.22, FAST_LEFT - 0.06, line,
    i => joins(i, 0, -1.0) || (joins(i, FAST_LEFT) && path.dist[i] % 9 > 5));
  // Inner edge line along single-lane entry/exit ramps before apron widens for garages.
  paint(-ENTRY_RIGHT + 0.06, -ENTRY_RIGHT + 0.22, line,
    i => joins(i, -ENTRY_RIGHT) || apron[i] > 3.15);
  // Fast-lane / working-lane dividing white line along the Pit Building.
  paint(FAST_RIGHT - 0.16, FAST_RIGHT, line,
    i => joins(i, FAST_RIGHT) || apron[i] < 3.55);
  // Maroon garage apron immediately in front of the Pit Building bays.
  paint(-4.95, -3.45, maroon, i => apron[i] < 4.95);

  // Pit wall concrete barrier + catchfence rail + posts (skipped at entry/exit merges).
  for (let i = 1; i < path.N; i++) {
    if (joins(i, WALL_OFF, 0.35) || joins(i - 1, WALL_OFF, 0.35)) continue;
    const p = position(i, WALL_OFF, 0.61), q = position(i - 1, WALL_OFF, 0.61);
    batch.beam(concrete, p, q, 0.56);
    batch.beam(rails, p.clone().setY(1.57), q.clone().setY(1.57), 0.09);
    if (i % 3 === 0) batch.beam(rails, p.clone().setY(1.01), p.clone().setY(1.62), 0.07);
  }

  // Pit Building ground floor (garages + paddock rear core) & upper-level Paddock Club.
  const body = meshBatch(garages);
  const interiorDepth = Math.min(depth - 0.4, 16.4);
  body.box(concrete, length / 2, -0.115, depth / 2, length, 0.23, depth + 0.02);
  body.box(fascia, length / 2, 2.35, depth - 0.22, length, 4.70, 0.45);
  body.box(dark, length / 2, 2.35, (interiorDepth + depth) / 2, length - 0.4, 4.58, depth - interiorDepth - 0.55);
  body.box(glass, length / 2, 2.45, depth + 0.02, length - 1.2, 2.95, 0.14);
  for (const x of [0, length]) body.box(fascia, x, 2.33, depth / 2, 0.40, 4.66, depth);

  // First-floor terrace overhanging both Pit Straight and Albert Park Lake / Paddock.
  body.box(concrete, length / 2, 4.85, depth / 2, length + 0.50, 0.52, depth + 4.30);
  body.box(dark, length / 2, 7.52, depth / 2, length - 0.40, 4.86, depth - 0.80);
  // Paddock Club glass facades overlooking Pit Straight (-Z) and Albert Park Lake (+Z).
  body.box(glass, length / 2, 7.65, 0.05, length - 0.50, 3.65, 0.35);
  body.box(glass, length / 2, 7.65, depth - 0.05, length - 0.50, 3.65, 0.35);
  // Balcony glass balustrades & steel handrails on both sides.
  for (const zBal of [-2.05, depth + 2.05]) {
    body.box(rails, length / 2, 6.18, zBal, length + 0.30, 0.11, 0.14);
    body.box(glass, length / 2, 5.64, zBal, length + 0.30, 0.98, 0.09);
  }
  // Upper Paddock Club canopy roof & rooftop viewing deck parapet.
  body.box(fascia, length / 2, 10.18, depth / 2, length + 1.40, 0.44, depth + 4.50);
  for (const zPar of [-2.12, depth + 2.12]) {
    body.box(rails, length / 2, 11.24, zPar, length + 1.10, 0.10, 0.12);
    body.box(glass, length / 2, 10.80, zPar, length + 1.10, 0.82, 0.08);
  }

  for (const [zSide, yaw] of [[-2.27, Math.PI], [depth + 2.27, 0]]) {
    const clubSign = sign('FORMULA 1 PADDOCK CLUB', 18, 0.62, '#1b2026');
    clubSign.position.set(length / 2, 10.18, zSide);
    clubSign.rotation.y = yaw;
    garages.add(clubSign);
  }

  // Divide Pit Building into 52 bays: 4 FIA + 11 teams x 4 bays (Cadillac -> McLaren south-to-north) + 4 FOM.
  const bayWidth = length / BAY_COUNT;
  const bays = Array.from({ length: BAY_COUNT }, (_, i) => {
    const slot = Math.floor((i - TEAM_OFFSET) / BAYS_PER_TEAM);
    if (i < TEAM_OFFSET || slot >= TEAMS.length) return undefined;
    return TEAMS[TEAMS.length - 1 - slot];
  });
  const colors = new Map(TEAMS.map(team => [team, std(team.color, {}, 0.58)]));
  const teamLabels = {
    redbull: 'RED BULL',
    astonmartin: 'ASTON MARTIN',
    racingbulls: 'RACING BULLS',
  };

  for (const [i, team] of bays.entries()) {
    const x = (i + 0.5) * bayWidth;
    body.box(rails, i * bayWidth, 2.27, 0.02, 0.24, 4.54, 0.34);
    body.box(rails, i * bayWidth, 7.65, -0.15, 0.09, 3.66, 0.13);
    if (i % 2 === 0) body.box(rails, i * bayWidth, 7.65, depth + 0.15, 0.09, 3.66, 0.13);
    body.box(team ? colors.get(team) : dark, x, 4.29, -0.16, bayWidth - 0.28, 0.30, 0.13);
    if (!team) {
      body.box(rails, x, 2.01, 0.02, bayWidth - 0.27, 4.02, 0.15);
      for (let y = 0.24; y < 3.90; y += 0.22) body.box(dark, x, y, -0.06, bayWidth - 0.30, 0.024, 0.02);
    }
    body.box(concrete, x, -0.045, -0.23, bayWidth - 0.24, 0.09, 0.50);
  }
  body.box(rails, length, 2.27, 0.02, 0.24, 4.54, 0.34);
  body.box(rails, length, 7.65, -0.15, 0.09, 3.66, 0.13);
  body.box(rails, length, 7.65, depth + 0.15, 0.09, 3.66, 0.13);

  const consoleSpots = [];
  for (const team of TEAMS) {
    const first = bays.indexOf(team), last = bays.lastIndexOf(team);
    if (first < 0) continue;
    const centerBay = Math.floor((first + last) / 2);
    const x = (centerBay + 0.5) * bayWidth;
    const logo = sign(teamLabels[team.id] ?? team.name.toUpperCase(), bayWidth - 0.40, 0.52, '#2a3032');
    logo.position.set(x, 4.24, -0.245);
    logo.rotation.y = Math.PI;
    garages.add(logo);

    const front = garages.localToWorld(new THREE.Vector3(x, 0, 0));
    const lane = laneAt(front.x, front.z);
    if (!lane || lane.d < 3.5) continue;

    // Pit-stop box markings in working lane (between maroon apron and fast-lane dividing line).
    const stopZ = -Math.min(2.65, lane.d - 1.5);
    body.box(line, x, 0.045, stopZ - 0.85, 4.4, 0.016, 0.12);
    for (const side of [-1, 1]) body.box(line, x + side * 2.18, 0.045, stopZ, 0.12, 0.016, 1.8);

    if (!joins(lane.i, BOOTH_OFF, 0.45)) consoleSpots.push({ team, i: lane.i });
  }
  body.flush();
  if (consoleSpots.length) {
    buildPitConsoles({ root, spots: consoleSpots, path, position, map, dark, steel: rails });
  }

  const { room } = garageInterior(
    garages,
    bays,
    bayWidth,
    interiorDepth,
    map.track,
    { name: 'ALBERT PARK', km: '5.278 km' },
  );
  batch.flush();
  scene.add(root);

  const garageCenter = a.clone().lerp(c, 0.5);
  return {
    camBuildings: [
      { p: map.garage.flat(), h: 11.6, m: 0 },
    ],
    update(camera) {
      room.visible = camera.position.distanceToSquared(garageCenter) < 390 ** 2;
    },
  };
}

/**
 * Instanced Shanghai-style F1 pit wall consoles with open rear rails, stairs,
 * high stools, dual-monitor workstations, overhead timing screens, glass shield,
 * and seated team engineers along Melbourne's pit wall island.
 */
function buildPitConsoles({ root, spots, path, position, map, dark, steel }) {
  const B = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const scr = (cell, w, h, x, y, z) => {
    const g = screenGeo(cell, w, h);
    g.rotateY(-Math.PI / 2);
    g.translate(x, y, z);
    return g;
  };
  const merge = list => mergeGeometries(list.map(g => (g.index ? g.toNonIndexed() : g)));

  const kit = { dark: [], team: [], metal: [], seat: [], screen: [], shield: [] };
  kit.dark.push(
    B(1.74, 0.74, 5.8, -0.01, 0.37, 0),
    B(0.56, 0.06, 5.5, 0.54, 1.53, 0),
    B(0.05, 0.78, 5.5, 0.80, 1.13, 0),
    B(0.06, 0.22, 5.8, -0.84, 0.85, 0),
  );
  kit.team.push(
    B(2.14, 0.11, 6.2, 0.14, 2.94, 0),
    B(0.07, 0.36, 6.2, 1.18, 2.79, 0),
    B(0.05, 0.13, 6.2, -0.92, 2.92, 0),
    B(1.76, 0.11, 5.82, -0.01, 0.68, 0),
    B(0.05, 0.18, 5.8, -0.87, 0.83, 0),
  );
  for (const z of [-2.84, 2.84]) {
    for (const x of [-0.84, 0.80]) kit.metal.push(B(0.06, 2.18, 0.06, x, 1.83, z));
  }
  kit.metal.push(
    B(0.045, 0.045, 5.8, -0.87, 1.88, 0),
    B(0.035, 0.035, 5.8, -0.87, 1.34, 0),
  );
  for (let i = 0; i <= 5; i++) {
    kit.metal.push(B(0.04, 1.14, 0.04, -0.87, 1.31, -2.84 + i * (5.68 / 5)));
  }
  for (let s = 0; s < 3; s++) {
    kit.metal.push(B(0.72, 0.06, 0.28, -0.36, 0.19 + s * 0.19, 3.04 + (2 - s) * 0.27));
  }
  for (const mz of [-2.1, 2.1]) {
    kit.metal.push(B(0.035, 0.56, 0.035, 0.14, 3.26, mz));
  }

  for (let i = 0; i < 5; i++) {
    const zc = -2.2 + i * 1.1;
    kit.seat.push(B(0.38, 0.06, 0.38, 0.06, 1.30, zc), B(0.055, 0.44, 0.36, -0.14, 1.54, zc));
    kit.metal.push(B(0.045, 0.56, 0.045, 0.06, 1.00, zc), B(0.32, 0.035, 0.035, 0.06, 0.94, zc));
    for (const dz of [-0.24, 0.24]) {
      kit.screen.push(scr((i * 2 + (dz > 0 ? 1 : 0)) % 4, 0.44, 0.27, 0.67, 1.80, zc + dz));
      kit.dark.push(B(0.035, 0.31, 0.48, 0.69, 1.80, zc + dz), B(0.035, 0.20, 0.035, 0.71, 1.62, zc + dz));
    }
  }
  for (let i = 0; i < 3; i++) {
    const zc = -1.75 + i * 1.75;
    kit.screen.push(scr((i + 1) % 4, 0.78, 0.46, 0.76, 2.48, zc));
    kit.dark.push(B(0.05, 0.52, 0.84, 0.79, 2.48, zc), B(0.035, 0.38, 0.035, 0.81, 2.73, zc));
  }
  kit.shield.push(B(0.025, 0.52, 5.65, 0.83, 1.82, 0));

  const nStand = spots.length;
  const teleTex = screenAtlas(TEAMS, map.track, 'ALBERT PARK');
  const pws = new THREE.InstancedMesh(merge(kit.dark), dark, nStand);
  const pwr = new THREE.InstancedMesh(
    merge(kit.team),
    floodlit(new THREE.MeshStandardMaterial({ roughness: 0.5 }), 0.8),
    nStand,
  );
  const metal = new THREE.InstancedMesh(merge(kit.metal), steel, nStand);
  const seat = new THREE.InstancedMesh(merge(kit.seat), std('#1b1c20', { roughness: 0.7 }, 0.2), nStand);
  const screen = new THREE.InstancedMesh(
    merge(kit.screen),
    new THREE.MeshStandardMaterial({
      map: teleTex,
      emissive: '#ffffff',
      emissiveMap: teleTex,
      emissiveIntensity: 0.5,
      roughness: 0.35,
    }),
    nStand,
  );
  const shield = new THREE.InstancedMesh(
    merge(kit.shield),
    new THREE.MeshStandardMaterial({
      color: '#cfe3f2',
      transparent: true,
      opacity: 0.22,
      roughness: 0.05,
      depthWrite: false,
    }),
    nStand,
  );
  pws.name = 'melbourne-pit-consoles-base';
  pwr.name = 'melbourne-pit-consoles-team';
  metal.name = 'melbourne-pit-consoles-frame';
  seat.name = 'melbourne-pit-consoles-seats';
  screen.name = 'melbourne-pit-consoles-screens';
  shield.name = 'melbourne-pit-consoles-shield';
  pws.castShadow = pwr.castShadow = metal.castShadow = seat.castShadow = true;

  const q = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const seatPos = new THREE.Vector3();
  const seatRot = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2);
  const standMatrices = [];

  spots.forEach(({ team, i }, k) => {
    const p = position(i, BOOTH_OFF, SURFACE);
    q.setFromAxisAngle(UP, Math.atan2(path.tan[i].x, path.tan[i].z));
    matrix.compose(p, q, scale);
    pws.setMatrixAt(k, matrix);
    pwr.setMatrixAt(k, matrix);
    metal.setMatrixAt(k, matrix);
    seat.setMatrixAt(k, matrix);
    screen.setMatrixAt(k, matrix);
    shield.setMatrixAt(k, matrix);
    pwr.setColorAt(k, color.set(team.color));
    standMatrices.push({ m: matrix.clone(), color: team.color });
  });
  root.add(pws, pwr, metal, seat, screen, shield);

  const rand = rng(2026);
  const seated = [];
  for (const { m, color: teamColor } of standMatrices) {
    let taken = [0, 1, 2, 3, 4].filter(() => rand() < 0.72);
    if (taken.length < 2) taken = [1, 3];
    for (const s of taken) {
      const local = new THREE.Matrix4().compose(seatPos.set(0.07, 0.78, -2.2 + s * 1.1), seatRot, scale);
      seated.push({ m: m.clone().multiply(local), color: teamColor });
    }
  }
  if (seated.length) {
    const geo = crewGeo('sit');
    const shirt = new THREE.InstancedMesh(
      geo.shirt,
      floodlit(new THREE.MeshStandardMaterial({ roughness: 0.85 }), 0.4),
      seated.length,
    );
    const rest = new THREE.InstancedMesh(
      geo.rest,
      floodlit(new THREE.MeshStandardMaterial({ roughness: 0.75, vertexColors: true }), 0.3),
      seated.length,
    );
    shirt.name = 'melbourne-pit-consoles-crew-shirt';
    rest.name = 'melbourne-pit-consoles-crew-rest';
    seated.forEach(({ m, color: teamColor }, idx) => {
      shirt.setMatrixAt(idx, m);
      rest.setMatrixAt(idx, m);
      shirt.setColorAt(idx, color.set(teamColor));
      rest.setColorAt(idx, color.set(SKINS[Math.floor(rand() * SKINS.length)]));
    });
    shirt.castShadow = rest.castShadow = true;
    root.add(shirt, rest);
  }
}
