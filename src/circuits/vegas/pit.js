import * as THREE from 'three';
import { TEAMS } from '../../engine/teams.js';
import { canvasTex, lampMat, night, std, V } from '../../engine/util.js';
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
const FAST_LEFT = 0.45;   // dividing line between fast lane and garage-side working lane
const FAST_RIGHT = -3.10; // track-side edge of fast lane (-nor points toward track)
const ENTRY_LEFT = 2.80;  // single-lane entry/exit width on +nor side
const WALL_OFF = -5.20;   // pit wall concrete barrier
const BOOTH_OFF = -4.05;  // team pit wall consoles

// Las Vegas GP Pit Building (Grand Prix Plaza, 2027 season order per 2026 constructors' standings):
// 4 FIA bays (Pit Exit / NE) + 11 teams x 4 bays (Mercedes -> Cadillac) + 4 FOM bays (Pit Entry / SW) = 52 bays.
const BAY_SPEC = { mode: 'blocks', totalBays: 52, teamOffset: 4, baysPerTeam: 4, reverse: false };

function f1RooftopTex() {
  return canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = '#0e1117';
    g.fillRect(0, 0, w, h);
    // Subtle LED pixel grid sheen
    g.strokeStyle = 'rgba(255,255,255,0.04)';
    g.lineWidth = 2;
    for (let x = 0; x < w; x += 32) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    // Red perimeter accent
    g.strokeStyle = '#e10600';
    g.lineWidth = 6;
    g.strokeRect(10, 10, w - 20, h - 20);

    // Classic slanted F1 logo silhouette centered on roof
    g.save();
    g.translate(w * 0.5, h * 0.52);
    g.transform(1, 0, -0.38, 1, 0, 0);
    g.fillStyle = '#e10600';
    // Top bar of F
    g.fillRect(-260, -68, 300, 32);
    // Middle bar of F
    g.fillRect(-260, -18, 210, 28);
    // Vertical stem of F
    g.fillRect(-260, -68, 42, 136);
    // Speed stripes / 1
    g.fillStyle = '#ffffff';
    g.fillRect(70, -68, 46, 136);
    g.fillStyle = '#e10600';
    g.fillRect(140, -68, 22, 136);
    g.fillRect(182, -46, 22, 114);
    g.fillRect(224, -22, 22, 90);
    g.restore();

    g.fillStyle = '#d8dce6';
    g.font = '700 22px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('LAS VEGAS GRAND PRIX · GRAND PRIX PLAZA', w * 0.5, h - 22);
  });
}

export function buildPit(scene, track, map, path = buildPitPath(map.pit, 1.8)) {
  const root = new THREE.Group();
  root.name = 'vegas-pit';
  const garages = new THREE.Group();
  garages.name = 'vegas-pit-garages';

  // map.garage corners: [0]=SW_pit, [1]=SW_paddock, [2]=NE_paddock, [3]=NE_pit
  // Place local origin at NE_pit (Pit Exit), +X along NE -> SW (Pit Exit -> Pit Entry), +Z inward NW into building.
  const [swPit, , nePaddock, nePit] = map.garage.map(p => V(...p));
  const along = swPit.clone().sub(nePit).normalize();
  const inward = new THREE.Vector3(-along.z, 0, along.x); // right-handed: along x Y = -inward, so +Z = inward into building
  const length = nePit.distanceTo(swPit);
  const depth = nePit.distanceTo(nePaddock);
  garages.position.copy(nePit).setY(SURFACE);
  garages.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), inward),
  );
  root.add(garages);
  root.updateMatrixWorld(true);

  const concrete = std('#b7b9bf', {}, 0.52);
  const line = std('#f3f1e8', {}, 0.95);
  const glass = lampMat('#3c556e', '#ffe0a8', 0.95, { roughness: 0.22, metalness: 0.38 });
  const dark = std('#1d2128', {}, 0.36);
  const fascia = std('#292e38', {}, 0.42);
  const rails = std('#7c8894', { metalness: 0.36 }, 0.38);
  const maroon = std('#7c2c3d', {}, 0.62);
  const f1Trim = lampMat('#e10600', '#ff2420', 2.4);
  const batch = meshBatch(root);
  const position = (i, off, y) => path.pts[i].clone().addScaledVector(path.nor[i], off).setY(y);
  const { laneAt, joins, addPavement, paint } = createPitLaneContext(scene, root, track, path, {
    position,
    fallbackAsphalt: '#2d3138',
  });

  // Taper pit apron smoothly from entry/exit lane (ENTRY_LEFT) to full Grand Prix Plaza garage frontage (+nor).
  const apron = computePitApron(path, nePit, along, inward, length, {
    minWidth: ENTRY_LEFT,
    pad: 0.15,
    dirSign: 1,
    taperEdge: -22,
  });

  addPavement('vegas-pit-pavement', { offA: i => apron[i], offB: FAST_RIGHT, y: SURFACE, uv: 16 });

  // Track-side fast-lane edge line (dashed through entry/exit merge, omitted once inside main track).
  paint(FAST_RIGHT + 0.06, FAST_RIGHT + 0.22, line,
    i => joins(i, 0, -0.8) || (joins(i, FAST_RIGHT) && path.dist[i] % 9 > 5), { y: SURFACE });
  // Garage-side edge line along single-lane entry/exit ramps before apron widens.
  paint(ENTRY_LEFT - 0.22, ENTRY_LEFT - 0.06, line,
    i => joins(i, ENTRY_LEFT) || apron[i] > 3.15, { y: SURFACE });
  // Fast-lane / working-lane dividing white line along the Pit Building.
  paint(FAST_LEFT, FAST_LEFT + 0.16, line,
    i => joins(i, FAST_LEFT) || apron[i] < 3.6, { y: SURFACE });
  // Crimson-maroon garage apron directly in front of the Pit Building bays.
  paint(3.45, 5.05, maroon, i => apron[i] < 5.05, { y: SURFACE });

  // Pit wall concrete barrier + catchfence rail + posts (skipped at entry/exit merges).
  emitPitWallBeams(batch, concrete, rails, path, position, {
    wallOff: WALL_OFF,
    wallRelY: 0.61,
    railRelY: 1.57,
    postBotRelY: 1.01,
    postTopRelY: 1.62,
    skip: i => joins(i, WALL_OFF, 0.35),
  });

  // Grand Prix Plaza: 4 stories (~19.5 m tall, 304 m long, 34 m deep).
  const body = meshBatch(garages);
  const interiorDepth = Math.min(depth - 0.6, 16.4);
  // Ground floor slab & garage rear core
  body.box(concrete, length / 2, -0.115, depth / 2, length, 0.23, depth + 0.02);
  body.box(fascia, length / 2, 2.35, depth - 0.22, length, 4.70, 0.45);
  body.box(dark, length / 2, 2.35, (interiorDepth + depth) / 2, length - 0.4, 4.58, depth - interiorDepth - 0.55);
  body.box(glass, length / 2, 2.45, depth + 0.02, length - 1.2, 2.95, 0.14);
  for (const x of [0, length]) body.box(fascia, x, 2.33, depth / 2, 0.40, 4.66, depth);

  // Upper 3 floors (Levels 2–4: Paddock Club, Suites & Rooftop Lounge, up to 19.5 m)
  const floorHeights = [
    { y0: 4.72, h: 4.85 },
    { y0: 9.75, h: 4.65 },
    { y0: 14.58, h: 4.45 },
  ];
  for (const { y0, h } of floorHeights) {
    // Cantilevered terrace slab
    body.box(dark, length / 2, y0 + 0.22, depth / 2, length + 0.6, 0.44, depth + 4.0);
    // Core + recessed illuminated glass curtain walls
    body.box(dark, length / 2, y0 + 0.44 + h / 2, depth / 2, length - 0.6, h, depth - 1.2);
    body.box(glass, length / 2, y0 + 0.44 + h / 2, -0.02, length - 0.8, h - 0.6, 0.28);
    body.box(glass, length / 2, y0 + 0.44 + h / 2, depth + 0.02, length - 0.8, h - 0.6, 0.28);
    // Balcony balustrades on pit side & paddock side
    for (const zBal of [-1.95, depth + 1.95]) {
      body.box(rails, length / 2, y0 + 1.38, zBal, length + 0.4, 0.10, 0.14);
      body.box(glass, length / 2, y0 + 0.90, zBal, length + 0.4, 0.92, 0.08);
    }
  }
  // Roof slab (y = 19.35 m) & parapet
  body.box(fascia, length / 2, 19.30, depth / 2, length + 1.4, 0.56, depth + 4.4);
  for (const zPar of [-2.12, depth + 2.12]) {
    body.box(rails, length / 2, 19.86, zPar, length + 1.1, 0.55, 0.16);
  }
  for (const zTrim of [-2.24, depth + 2.24]) {
    body.box(f1Trim, length / 2, 19.35, zTrim, length + 1.5, 0.26, 0.14);
  }
  // Vertical architectural columns along upper facade
  for (let xCol = 0; xCol <= length + 0.1; xCol += length / 26) {
    body.box(fascia, xCol, 12.0, -0.18, 0.34, 14.4, 0.26);
    body.box(fascia, xCol, 12.0, depth + 0.18, 0.34, 14.4, 0.26);
  }

  // Rooftop signature giant F1 Logo LED display (~147 m x 28 m)
  const roofTex = f1RooftopTex();
  const roofMat = lampMat('#ffffff', '#ffffff', 1.38, { map: roofTex, emissiveMap: roofTex, roughness: 0.4 });
  const roofDisplay = new THREE.Mesh(
    new THREE.PlaneGeometry(147, 28).rotateX(-Math.PI / 2),
    roofMat,
  );
  roofDisplay.name = 'vegas-pit-f1-roof-led';
  roofDisplay.position.set(length / 2, 19.62, depth / 2);
  garages.add(roofDisplay);

  // Illuminated fascia signs on pit-lane & paddock sides
  for (const [zSide, yaw] of [[-2.14, Math.PI], [depth + 2.14, 0]]) {
    const clubSign = sign('GRAND PRIX PLAZA · PADDOCK CLUB', 26, 0.9, '#14171f');
    clubSign.position.set(length / 2, 19.32, zSide);
    clubSign.rotation.y = yaw;
    garages.add(clubSign);
  }

  // Divide ground floor into 52 bays: 4 FIA + 11 teams x 4 bays (Mercedes -> Cadillac) + 4 FOM.
  const bays = buildPitBays(BAY_SPEC);
  const bayWidth = length / bays.length;
  const teamColors = new Map(TEAMS.map(team => [team, std(team.color, {}, 0.65)]));

  emitPitBayGrid(body, garages, {
    bays,
    length,
    bayWidth,
    depth,
    dark,
    rails,
    concrete,
    teamColors,
    upperMullion: null,
  });

  // Negated tangents align pit-console glass shields toward -path.nor (main track side)
  buildTeamStopsAndConsoles({
    root,
    garages,
    bays,
    bayWidth,
    laneAt,
    joins,
    path,
    consolePath: { ...path, tan: path.tan.map(t => t.clone().negate()) },
    position,
    trackPoints: map.track,
    dark,
    rails,
    offset: BOOTH_OFF,
    surfaceY: SURFACE,
    prefix: 'vegas-pit-consoles',
    trackLabel: 'LAS VEGAS',
    logoBg: '#222730',
    seed: 2026,
    beforeConsoles: () => body.flush(),
    onTeam: ({ x }) => ({
      onLane: (lane) => {
        // Pit-stop box markings in working lane (between garage apron and fast-lane divider)
        const stopZ = -Math.min(4.65, lane.d - 2.6);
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
    { name: 'LAS VEGAS', km: '6.201 km' },
  );
  batch.flush();
  scene.add(root);

  const pitAxis = new THREE.Line3(nePit, swPit);
  const _pitClosest = new THREE.Vector3();
  return {
    camBuildings: [
      { p: map.garage.flat(), h: 19.6, m: 0 },
    ],
    update(camera) {
      pitAxis.closestPointToPoint(camera.position, true, _pitClosest);
      room.visible = camera.position.distanceToSquared(_pitClosest) < 420 ** 2;
      f1Trim.emissiveIntensity = THREE.MathUtils.lerp(2.4, 0.90, THREE.MathUtils.smoothstep(camera.position.y, 450, 1450)) * night.value;
    },
  };
}
