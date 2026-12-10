import * as THREE from 'three';
import { TEAMS } from '../../engine/teams.js';
import { std, V } from '../../engine/util.js';
import { garageInterior } from '../../kits/garage-interior.js';
import { footprint, meshBatch } from '../../kits/mesh-kit.js';
import {
  buildPitBays,
  buildTeamStopsAndConsoles,
  computePitApron,
  createPitLaneContext,
  emitPitBayGrid,
  emitPitWallBeams,
} from '../../kits/pit-kit.js';

const SURFACE = 0.163;
const FAST = 3.30;
const WALL_OFF = 5.56;
const BOOTH_OFF = 4.35;
const pitBoxes = [
  [8, 12], [13, 17], [18, 22], [23, 27], [29, 33], [34, 38],
  [39, 42], [43, 46], [47, 51], [52, 55], [56, 59],
];

export function buildPit(scene, track, map, path) {
  const root = new THREE.Group();
  root.name = 'monza-pit';
  const garages = new THREE.Group();
  garages.name = 'monza-pit-garages';
  const [a, b, c, d] = map.garage.map(p => V(...p));
  const along = d.clone().sub(a).normalize(), inward = new THREE.Vector3(-along.z, 0, along.x);
  const length = a.distanceTo(d), depth = a.distanceTo(b);
  garages.position.copy(a).setY(SURFACE);
  garages.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), inward));
  root.add(garages);
  root.updateMatrixWorld(true);

  const concrete = std('#c8c4bb', {}, 0.38);
  const line = std('#f3f1e8', {}, 0.66);
  const glass = std('#5c8995', { roughness: 0.27, metalness: 0.32 }, 0.24);
  const dark = std('#30363a', {}, 0.29);
  const fascia = std('#dddcd4', {}, 0.30);
  const rails = std('#809194', { metalness: 0.31 }, 0.28);
  const maroon = std('#883645', {}, 0.44);
  const batch = meshBatch(root);
  const position = (i, off, y) => path.pts[i].clone().addScaledVector(path.nor[i], off).setY(y);
  const { laneAt, joins, addPavement, paint } = createPitLaneContext(scene, root, track, path, { position });
  const apron = computePitApron(path, a, along, inward, length, { minWidth: FAST, pad: 0.13, dirSign: -1 });
  addPavement('monza-pit-pavement', { offA: FAST, offB: i => -apron[i], y: SURFACE, uv: 16 }, { depthWriteAfter: true });
  paint(FAST - 0.22, FAST - 0.06, line, i => joins(i, FAST) && path.dist[i] % 9 > 5, { y: SURFACE });
  paint(-FAST + 0.15, -FAST + 0.30, line, i => joins(i, -FAST) || apron[i] < FAST + 0.7, { y: SURFACE });
  paint(-FAST - 1.8, -FAST - 0.14, maroon, i => apron[i] < FAST + 2.15, { y: SURFACE });
  emitPitWallBeams(batch, concrete, rails, path, position, {
    wallOff: WALL_OFF,
    wallRelY: 0.63,
    railRelY: 1.57,
    postBotRelY: 1.01,
    postTopRelY: 1.62,
    skip: i => joins(i, WALL_OFF, 0.85),
  });

  const body = meshBatch(garages);
  body.box(concrete, length / 2, -0.115, depth / 2, length, 0.23, depth + 0.01);
  body.box(fascia, length / 2, 2.35, depth - 0.2, length, 4.70, 0.45);
  for (const x of [0, length]) body.box(fascia, x, 2.33, depth / 2, 0.40, 4.66, depth);
  body.box(concrete, length / 2, 4.85, depth / 2 - 0.55, length + 0.40, 0.55, depth + 2.90);
  body.box(dark, length / 2, 7.56, depth / 2 + 0.29, length - 0.3, 4.92, depth - 0.59);
  body.box(glass, length / 2, 7.75, -0.02, length - 0.38, 3.48, 0.65);
  body.box(fascia, length / 2, 10.36, depth / 2 - 0.58, length + 1.2, 0.40, depth + 2.2);
  body.box(rails, length / 2, 6.18, -2.05, length, 0.11, 0.14);
  body.box(glass, length / 2, 5.66, -2.03, length, 0.99, 0.09);

  // FIA pit diagram numbered positions, south (entry) to north (exit).
  const bays = buildPitBays({ mode: 'ranges', totalBays: 60, ranges: pitBoxes });
  const bayWidth = length / bays.length;
  const teamColors = new Map(TEAMS.map(team => [team, std(team.color, {}, 0.58)]));
  emitPitBayGrid(body, garages, {
    bays,
    length,
    bayWidth,
    depth,
    dark,
    rails,
    concrete,
    teamColors,
    upperMullion: { y: 7.75, frontZ: -0.38, rearZ: null, w: 0.09, h: 3.49, d: 0.13 },
    shutter: { y: 2.01, z: 0.02, pad: 0.27, h: 4.02, d: 0.15, slats: false },
    endMullions: false,
  });

  buildTeamStopsAndConsoles({
    root,
    garages,
    bays,
    bayWidth,
    laneAt,
    joins,
    path,
    position,
    trackPoints: map.track,
    dark,
    rails,
    offset: BOOTH_OFF,
    surfaceY: SURFACE,
    prefix: 'monza-pit-consoles',
    trackLabel: 'MONZA',
    seed: 2028,
    logoWPad: 0.37,
    logoBg: '#2a3032',
    spanCenteredLogo: true,
    minLaneD: FAST + 2.6,
    joinTol: 1.0,
    beforeConsoles: () => body.flush(),
    onTeam: ({ spanCx }) => ({
      onLane: (lane) => {
        const reach = Math.min(5.2, lane.d - FAST - 1.6);
        body.box(line, spanCx, 0.039, -reach - 0.94, 4.4, 0.015, 0.12);
        for (const side of [-1, 1]) body.box(line, spanCx + side * 2.18, 0.039, -reach, 0.12, 0.015, 1.9);
      },
    }),
  });
  const interiorDepth = Math.min(depth - 0.4, 16.4);
  const { room } = garageInterior(garages, bays, bayWidth, interiorDepth, map.track, { name: 'MONZA', km: '5.793 km' });
  const podium = footprint(map.podium, 5.2, 0.62);
  batch.add(fascia, podium);
  const podiumCenter = map.podium.reduce((p, q) => p.addScaledVector(V(...q), 1 / map.podium.length), new THREE.Vector3());
  const anchor = podiumCenter.clone().addScaledVector(inward, 9.4);
  batch.box(concrete, anchor.x, 2.62, anchor.z, 3.6, 5.24, 7);
  batch.box(glass, podiumCenter.x, 6.22, podiumCenter.z, 5.0, 0.62, 5.2);
  batch.flush();
  scene.add(root);

  const garageCenter = a.clone().lerp(c, 0.5);
  return {
    camBuildings: [
      { p: map.garage.flat(), h: 10.7, m: 0 },
      { p: map.podium.flat(), h: 6.62, m: 5.2 },
    ],
    update(camera) { room.visible = camera.position.distanceToSquared(garageCenter) < 390 ** 2; },
  };
}
