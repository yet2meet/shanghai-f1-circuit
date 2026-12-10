import * as THREE from 'three';
import { TEAMS } from '../../engine/teams.js';
import { std, V } from '../../engine/util.js';
import { garageInterior } from '../../kits/garage-interior.js';
import { meshBatch, sign } from '../../kits/mesh-kit.js';
import { buildPitPath } from '../../kits/circuit-kit.js';
import {
  buildPitBays,
  buildTeamStopsAndConsoles,
  computePitApron,
  createPitLaneContext,
  emitPitBayGrid,
  emitPitWallBeams,
} from '../../kits/pit-kit.js';

const SURFACE = 0.163;
const FAST_LEFT = 3.30;
const FAST_RIGHT = -0.45;
const ENTRY_RIGHT = 2.80;
const WALL_OFF = 5.42;
const BOOTH_OFF = 4.25;

// FIA Australian GP Pit Building (2027 season order per 2026 constructors' standings):
// 4 FIA bays (Pit Entry / south) + 11 teams x 4 bays + 4 FOM bays (Pit Exit / north) = 52 bays.
// Local X runs south (Entry, x=0) -> north (Exit, x=length), so Pit Exit -> Pit Entry is Mercedes -> Cadillac.
const BAY_SPEC = { mode: 'blocks', totalBays: 52, teamOffset: 4, baysPerTeam: 4, reverse: true };

export function buildPit(scene, track, map, path = buildPitPath(map.pit)) {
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

  const concrete = std('#c8c4bb', {}, 0.38);
  const line = std('#f3f1e8', {}, 0.66);
  const glass = std('#5c8995', { roughness: 0.27, metalness: 0.32 }, 0.24);
  const dark = std('#2b3136', {}, 0.29);
  const fascia = std('#dddcd4', {}, 0.30);
  const rails = std('#809194', { metalness: 0.31 }, 0.28);
  const maroon = std('#883645', {}, 0.44);
  const batch = meshBatch(root);
  const position = (i, off, y) => path.pts[i].clone().addScaledVector(path.nor[i], off).setY(y);
  const { laneAt, joins, addPavement, paint } = createPitLaneContext(scene, root, track, path, { position });

  // Taper pit apron smoothly from entry/exit lane (ENTRY_RIGHT) to full garage frontage.
  const apron = computePitApron(path, a, along, inward, length, {
    minWidth: ENTRY_RIGHT,
    pad: 0.13,
    dirSign: -1,
    taperEdge: -24,
  });

  addPavement('melbourne-pit-pavement', { offA: FAST_LEFT, offB: i => -apron[i], y: SURFACE, uv: 16 });

  // Track-side fast-lane edge line (dashed through entry/exit merge, omitted once inside main track).
  paint(FAST_LEFT - 0.22, FAST_LEFT - 0.06, line,
    i => joins(i, 0, -1.0) || (joins(i, FAST_LEFT) && path.dist[i] % 9 > 5), { y: SURFACE });
  // Inner edge line along single-lane entry/exit ramps before apron widens for garages.
  paint(-ENTRY_RIGHT + 0.06, -ENTRY_RIGHT + 0.22, line,
    i => joins(i, -ENTRY_RIGHT) || apron[i] > 3.15, { y: SURFACE });
  // Fast-lane / working-lane dividing white line along the Pit Building.
  paint(FAST_RIGHT - 0.16, FAST_RIGHT, line,
    i => joins(i, FAST_RIGHT) || apron[i] < 3.55, { y: SURFACE });
  // Maroon garage apron immediately in front of the Pit Building bays.
  paint(-4.95, -3.45, maroon, i => apron[i] < 4.95, { y: SURFACE });

  // Pit wall concrete barrier + catchfence rail + posts (skipped at entry/exit merges).
  emitPitWallBeams(batch, concrete, rails, path, position, {
    wallOff: WALL_OFF,
    wallRelY: 0.61,
    railRelY: 1.57,
    postBotRelY: 1.01,
    postTopRelY: 1.62,
    skip: i => joins(i, WALL_OFF, 0.35),
  });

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

  // Divide Pit Building into 52 bays: 4 FIA + 11 teams x 4 bays (Cadillac -> Mercedes south-to-north) + 4 FOM.
  const bays = buildPitBays(BAY_SPEC);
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
    prefix: 'melbourne-pit-consoles',
    trackLabel: 'ALBERT PARK',
    seed: 2026,
    beforeConsoles: () => body.flush(),
    onTeam: ({ x }) => ({
      onLane: (lane) => {
        // Pit-stop box markings in working lane (between maroon apron and fast-lane dividing line).
        const stopZ = -Math.min(2.65, lane.d - 1.5);
        body.box(line, x, 0.045, stopZ - 0.85, 4.4, 0.016, 0.12);
        for (const side of [-1, 1]) body.box(line, x + side * 2.18, 0.045, stopZ, 0.12, 0.016, 1.8);
      },
    }),
  });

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
