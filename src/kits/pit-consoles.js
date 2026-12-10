import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { crewGeo } from './garagekit.js';
import { screenAtlas, screenGeo } from './pitscreens.js';
import { TEAMS } from '../engine/teams.js';
import { floodlit, rng, std } from '../engine/util.js';

const SKINS = ['#f3d2b4', '#e8bc96', '#d29f78', '#a8714d', '#7a4e33'];
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Instanced Shanghai-style F1 pit wall consoles with open rear rails, stairs,
 * high stools, dual-monitor workstations, overhead timing screens, glass shield,
 * and seated team engineers along a circuit's pit wall island.
 */
export function buildPitConsoles({
  root,
  spots,
  path,
  position,
  trackPoints,
  trackLabel,
  dark,
  steel,
  offset,
  surfaceY,
  prefix,
  seed = 2026,
}) {
  if (!spots.length) return;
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
    B(1.74, 0.738, 5.8, -0.01, 0.371, 0),
    B(0.56, 0.06, 5.5, 0.54, 1.53, 0),
    B(0.05, 0.78, 5.5, 0.80, 1.13, 0),
    B(0.06, 0.22, 5.8, -0.84, 0.85, 0),
  );
  kit.team.push(
    B(2.14, 0.11, 6.2, 0.14, 2.94, 0),
    B(0.07, 0.36, 6.2, 1.18, 2.79, 0),
    B(0.05, 0.13, 6.2, -0.92, 2.92, 0),
    B(1.76, 0.11, 5.82, -0.01, 0.68, 0),
    B(0.05, 0.18, 5.76, -0.88, 0.84, 0),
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
  const teleTex = screenAtlas(TEAMS, trackPoints, trackLabel);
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
  pws.name = `${prefix}-base`;
  pwr.name = `${prefix}-team`;
  metal.name = `${prefix}-frame`;
  seat.name = `${prefix}-seats`;
  screen.name = `${prefix}-screens`;
  shield.name = `${prefix}-shield`;
  pws.castShadow = pwr.castShadow = metal.castShadow = seat.castShadow = true;

  const q = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const seatPos = new THREE.Vector3();
  const seatRot = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2);
  const standMatrices = [];

  spots.forEach(({ team, i }, k) => {
    const p = position
      ? position(i, offset, surfaceY)
      : path.pts[i].clone().addScaledVector(path.nor[i], offset).setY(surfaceY);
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

  const rand = rng(seed);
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
    shirt.name = `${prefix}-crew-shirt`;
    rest.name = `${prefix}-crew-rest`;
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
