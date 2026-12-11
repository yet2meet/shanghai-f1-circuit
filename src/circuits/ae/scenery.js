import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { lampMat, makePath, night, ribbon, rng, std, V, wall } from '../../engine/util.js';
import { BASE_GROUND_SPAN, createBaseGroundMaterial, createLawnMaterial } from '../../engine/textures.js';
import { bounds, contains, indexPath, polygonIndex, sampleLine } from '../../kits/circuit-kit.js';
import { closeRing, safeMerge, shapeFromRings } from '../../kits/geo-kit.js';
import { footprint, meshBatch } from '../../kits/mesh-kit.js';
import { getOsmGroup } from '../../kits/roads-kit.js';
import { buildFootprints } from '../../kits/building-kit.js';

const horizontal = (polygons, y) => new THREE.ShapeGeometry(polygons.map(shapeFromRings)).rotateX(-Math.PI / 2).translate(0, y, 0);

function corridor(path, left, right) {
  const rings = [];
  const edge = (from, to, offset) => Array.from({ length: to - from + 1 }, (_, j) => {
    const i = (from + j) % path.N;
    const p = path.pts[i].clone().addScaledVector(path.nor[i], offset(i));
    return [p.x, -p.z];
  });
  const end = path.N - Number(!path.closed);
  for (let i = 0; i < end; i += 24) {
    const to = Math.min(i + 24, end);
    rings.push(closeRing([...edge(i, to, left), ...edge(i, to, right).reverse()]));
  }
  return rings;
}

export function yasLandscaping(track, map, layout, pit) {
  const raceClearance = i => track.widthAt(i) + 3.8;
  const lanes = [
    ...corridor(track.path, i => raceClearance(i) + track.gwL[i], i => -raceClearance(i) - track.gwR[i]),
    ...corridor(pit.profile.path, () => 4.0, i => -pit.apron(i) - 0.5),
  ];
  for (const road of map.roads) {
    const points = sampleLine(road.p, 4);
    if (points.length < 2) continue;
    const half = road.w / 2 + 0.18;
    points[0].addScaledVector(points[0].clone().sub(points[1]).normalize(), 0.45);
    points.at(-1).addScaledVector(points.at(-1).clone().sub(points.at(-2)).normalize(), 0.45);
    lanes.push(...corridor(makePath(points), () => half, () => -half));
  }
  const exclusions = [...lanes, ...map.buildings.map(b => closeRing(b.p)), ...map.hotel.map(closeRing),
    ...layout.filter(s => s.code !== 'HILL').map(s => closeRing(s.polygon)),
    closeRing(map.ferrariWorld.outline), closeRing(pit.serviceApron), ...pit.profile.cuts.map(closeRing)]
    .map(p => ({ p, bounds: bounds(p) }));
  const land = clipping.intersection([closeRing(map.land)], [closeRing(map.sceneBoundary)]);
  const cut = (ring, other = []) => {
    const [x0, n0, x1, n1] = bounds(ring);
    const near = exclusions.filter(({ bounds: [a, b, c, d] }) => a <= x1 && b <= n1 && c >= x0 && d >= n0);
    const inside = clipping.intersection([closeRing(ring)], land);
    return inside.length ? clipping.difference(inside, ...near.map(({ p }) => [p]), ...other) : [];
  };
  const hill = layout.find(s => s.code === 'HILL');
  return { land, hill: cut(hill.polygon), greens: map.greens.flatMap(ring => cut(ring, [[closeRing(hill.polygon)]])) };
}

function addGround(scene, land, pitProfile) {
  const cuts = pitProfile.cuts.map(ring => [closeRing(ring)]);
  const solid = clipping.difference(land, ...cuts);
  const geometry = horizontal(solid, -0.022);
  // ShapeGeometry uses metres for UVs. Match the scale of Shanghai's ground plane.
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / BASE_GROUND_SPAN + 0.5, uv.getY(i) / BASE_GROUND_SPAN + 0.5);
  }
  const ground = new THREE.Mesh(geometry, createBaseGroundMaterial({ depthWrite: true, lift: 0.11 }));
  ground.name = 'ae-land';
  ground.renderOrder = -12;
  ground.receiveShadow = true;
  scene.add(ground);
  // Build past the view frustum, then blend distant water into the sky before the far clip.
  const seaReach = 32000;
  const limit = [[[-seaReach, -seaReach], [seaReach, -seaReach], [seaReach, seaReach],
    [-seaReach, seaReach], [-seaReach, -seaReach]]];
  const water = std('#23758a', { roughness: 0.42, metalness: 0.20, transparent: true });
  const time = { value: 0 };
  const far = { value: 14000 };
  water.onBeforeCompile = shader => {
    shader.uniforms.uMarinaTime = time;
    shader.uniforms.uMarinaNight = night;
    shader.uniforms.uMarinaFar = far;
    shader.vertexShader = 'varying vec2 vMarina;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', '#include <project_vertex>\nvMarina = position.xz;');
    shader.fragmentShader = 'varying vec2 vMarina; uniform float uMarinaTime; uniform float uMarinaNight; uniform float uMarinaFar;\n' +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec2 p = vMarina;
        float ripple = sin(p.x * 1.7 + sin(p.y * .22 - uMarinaTime) + uMarinaTime * 1.2)
          * cos(p.y * .93 - p.x * .16 - uMarinaTime * .56);
        vec2 hotel = (p - vec2(426.0, -35.0)) / vec2(64.0, 91.0);
        vec2 pier = (p - vec2(343.0, -161.0)) / vec2(128.0, 74.0);
        float glow = exp(-dot(hotel, hotel) * 2.8) * (.25 + .75 * pow(max(.0, ripple), 2.));
        float quay = exp(-dot(pier, pier) * 2.4) * (.08 + .4 * max(.0, ripple));
        vec3 hotelColor = mix(vec3(.08,.18,.46), vec3(.30,.10,.46), .5 + .5 * sin(uMarinaTime * .52));
        totalEmissiveRadiance += (.009 + .008 * ripple) * vec3(.1, .65, .75)
          + uMarinaNight * (hotelColor * glow + vec3(.36,.21,.09) * quay
          + vec3(.007, .025, .04));
      `).replace('#include <fog_fragment>', `#include <fog_fragment>
        #ifdef USE_FOG
          gl_FragColor.a *= 1.0 - smoothstep(uMarinaFar * .74, uMarinaFar * .96, vFogDepth);
        #endif
      `);
  };
  water.customProgramCacheKey = () => 'yas-marina-water';
  const surface = new THREE.Mesh(horizontal(clipping.difference(limit, land), -2.25), water);
  surface.name = 'ae-yas-marina-water';
  surface.renderOrder = -11;
  surface.onBeforeRender = (_renderer, _scene, camera) => { far.value = camera.far; };
  scene.add(surface);
  return dt => { time.value += dt; };
}

function addMarina(scene, map) {
  const group = new THREE.Group();
  group.name = 'ae-marina-boardwalk';
  const batch = meshBatch(group);
  const dock = std('#b7aa90', {}, 0.47);
  const concrete = std('#979f95', {}, 0.32);
  const railing = std('#e0ded3', { metalness: 0.42 }, 0.42);
  const light = lampMat('#fdf3d6', '#ffddb0', 1.25);
  for (const [i, ring] of map.piers.entries()) batch.add(dock, footprint(ring, -2.6, i ? 1.0 : 1.28));
  const shore = makePath(sampleLine(map.shore, 4));
  const revetment = new THREE.Mesh(wall(shore, { off: 0, y: -2.95, h: 3.18 }), std('#bbb29e', { side: THREE.DoubleSide }, 0.3));
  group.add(revetment);
  for (let i = 0; i + 1 < shore.N; i++) {
    const point = (j, y) => shore.pts[j].clone().addScaledVector(shore.nor[j], 0.55).setY(y);
    const a = point(i, 0.03), b = point(i + 1, 0.03);
    batch.beam(dock, a, b, 0.62);
    batch.beam(railing, point(i, 1.05), point(i + 1, 1.05), 0.075);
    batch.beam(railing, a, point(i, 1.05), 0.052);
    if (i % 7 === 0) {
      batch.beam(concrete, a, point(i, 3.5), 0.14);
      batch.box(light, a.x, 3.5, a.z, 0.36, 0.17, 0.36);
    }
  }
  const hullMat = std('#f4f3e8', { roughness: 0.32 }, 0.55);
  const glass = lampMat('#355168', '#ffd2a0', 0.40, { roughness: 0.3 });
  const teak = std('#ad8061', {}, 0.35);
  const landAt = polygonIndex([map.land, ...map.piers, ...map.hotel].map(p => ({ p })));
  const boats = [[225, 149, 21, -0.22], [271, 167, 29, -0.34], [300, 144, 23, 0.22],
    [347, 158, 29, 0.13], [411, 156, 31, 0.18], [452, 128, 21, 0.06],
    [447, 78, 20, 0.36], [464, 42, 28, 1.55], [500, -35, 30, 0.21],
    [342, -139, 28, 1.54], [387, -163, 42, 0.32], [424, -184, 26, 0.17],
    [471, -132, 28, 1.49], [514, -141, 33, 1.62], [545, -109, 32, 1.55],
    [553, -81, 26, 1.45], [543, -37, 22, 0.05], [635, -108, 42, 0.17]];
  for (const [x, n, length, yaw] of boats) {
    const width = length * 0.215;
    const boat = new THREE.Group();
    boat.position.copy(V(x, n, -2.1));
    boat.rotation.y = yaw;
    const hull = [[-0.42, -0.48], [0.42, -0.48], [0.5, -0.15], [0.42, 0.27],
      [0.24, 0.43], [0, 0.51], [-0.24, 0.43], [-0.42, 0.27], [-0.5, -0.15]]
      .map(([ax, an]) => [ax * width, an * length]);
    boat.updateMatrixWorld();
    if (hull.some(p => {
      const w = V(...p).applyMatrix4(boat.matrixWorld);
      return landAt(w.x, -w.z);
    })) continue;
    const craft = meshBatch(boat);
    craft.add(hullMat, footprint(hull, -0.6, length * 0.080));
    craft.box(teak, 0, length * 0.080 - 0.55, length * 0.32, width * 0.64, 0.10, length * 0.26);
    craft.box(glass, 0, length * 0.105 - 0.48, -length * 0.06, width * 0.7, length * 0.052, length * 0.48);
    craft.box(hullMat, 0, length * 0.137 - 0.48, -length * 0.075, width * 0.76, 0.26, length * 0.4);
    craft.box(glass, 0, length * 0.153 - 0.48, -length * 0.10, width * 0.55, length * 0.027, length * 0.21);
    craft.box(railing, 0, length * 0.20 - 0.48, -length * 0.08, 0.16, length * 0.085, 0.16);
    craft.box(light, 0, length * 0.24 - 0.48, -length * 0.08, 0.33, 0.12, 0.28);
    craft.flush();
    group.add(boat);
  }
  batch.flush();
  scene.add(group);
}

function addRoads(group, map, track, layout, pit, onLand) {
  const raceAt = indexPath(track.pts, true, 28);
  const zoneAt = polygonIndex([
    ...layout.filter(s => !s.baseY && s.code !== 'HILL').map(s => ({ p: s.polygon })),
    { p: map.ferrariWorld.outline }, ...map.hotel.map(p => ({ p })), ...pit.cuts.map(p => ({ p })),
  ]);
  const styles = [[], []];
  const bridges = meshBatch(group);
  const concrete = std('#d6ccc0', {}, 0.37);
  const rail = std('#8d9a9a', { metalness: 0.32 }, 0.42);
  // Keep the network on shared OSM endpoints. Only documented bridge ways get a deck.
  for (const road of map.roads) {
    const samples = sampleLine(road.p, 3.0);
    const path = makePath(samples);
    if (road.bridge && path.total < 14) continue;
    const deck = (i) => {
      if (!road.bridge) return 0;
      if (road.levelRange) {
        const [start, end] = road.levelRange;
        return 5.5 * Math.min(1, path.dist[i] / start, (path.total - path.dist[i]) / (path.total - end));
      }
      const ramp = road.walk ? 13 : 20;
      return (road.walk ? 5.5 : 6.3) *
        Math.min(1, path.dist[i] / ramp, (path.total - path.dist[i]) / ramp);
    };
    const connectedBridge = road.bridge && [road.p[0], road.p.at(-1)].every(([x, n]) => onLand(x, n));
    const skips = samples.map(p => {
      if (!onLand(p.x, -p.z) && !(connectedBridge && contains(map.sceneBoundary, p.x, -p.z))) return true;
      if (zoneAt(p.x, -p.z)) return true;
      const race = raceAt(p.x, p.z);
      if (race && race.d < track.hw + road.w / 2 + 0.9 && !road.bridge && race.height < 4.3) return true;
      const lane = pit.at(p.x, p.z);
      return Boolean(race && lane && lane.height >= -0.12 && lane.d < road.w / 2 + 3.6);
    });
    if (path.total < 2.5) continue;
    const geo = ribbon(path, { offA: road.w / 2, offB: -road.w / 2,
      heightAt: (_x, _z, i) => 0.032 + deck(i), skip: i => skips[i] });
    styles[Number(road.walk)].push(geo);
    if (!road.bridge || !geo.index.count) continue;
    for (let i = 1; i < path.N; i++) {
      if (skips[i] || skips[i - 1]) continue;
      const at = (j, off, y) => samples[j].clone().addScaledVector(path.nor[j], off).setY(deck(j) + y);
      for (const off of [-road.w / 2, road.w / 2]) {
        bridges.beam(concrete, at(i - 1, off, -0.12), at(i, off, -0.12), 0.27);
        bridges.beam(rail, at(i - 1, off, 1.03), at(i, off, 1.03), 0.09);
        bridges.beam(rail, at(i, off, 0.04), at(i, off, 1.05), 0.076);
      }
    }
    for (const i of [Math.floor(path.N * 0.26), Math.floor(path.N * 0.74)]) {
      const p = samples[i];
      if (!skips[i] && deck(i) > 2 && (raceAt(p.x, p.z)?.d ?? Infinity) > 14) {
        bridges.box(concrete, p.x, deck(i) * 0.5, p.z, road.walk ? 0.85 : 1.55, deck(i), 1.05);
      }
    }
  }
  bridges.flush();
  for (const [i, parts] of styles.entries()) {
    const geo = safeMerge(parts, { dispose: true });
    if (geo) {
      const roads = new THREE.Mesh(geo, std(i ? '#c1afa0' : '#63696e', { roughness: 0.98 }, i ? 0.24 : 0.20));
      roads.name = i ? 'ae-footpaths' : 'ae-roads';
      roads.renderOrder = -3;
      group.add(roads);
    }
  }
}

function addVenueStructures(group, track, map, layout, greens, onLand) {
  const batch = meshBatch(group);
  const pavement = std('#b0a89b', {}, 0.26);
  const roadB = ([x, n]) => Number.isFinite(x + n) && track.distTo(x, -n, 2) > 14;
  if (greens.length) {
    const groundGrass = new THREE.Mesh(horizontal(greens, -0.006), createLawnMaterial());
    groundGrass.name = 'ae-landscape-grass';
    groundGrass.renderOrder = -7;
    groundGrass.receiveShadow = true;
    group.add(groundGrass);
  }
  const blocked = polygonIndex([...layout.map(s => ({ p: s.polygon })), ...map.hotel.map(p => ({ p }))]);
  const hosts = new Set(layout.map(s => s.host).filter(id => typeof id === 'number'));
  const visible = map.buildings.filter(building => {
    const mid = building.p.reduce(([x, y], [a, b]) => [x + a / building.p.length, y + b / building.p.length], [0, 0]);
    return hosts.has(building.id) || (onLand(...mid) && !blocked(...mid) && building.p.every(roadB));
  });
  const features = Object.fromEntries(visible.filter(({ p }) => p.every(([x, n]) =>
    x >= 84 && x <= 495 && n >= 180 && n <= 285)).map(({ id }) => [id, { type: 'office', glazed: true }]));
  Object.assign(features, {
    188732696: { type: 'office', glazed: true, name: 'YAS CONFERENCE CENTRE' },
    204618671: { type: 'shop', glazed: true, name: 'YAS CENTRAL', roofEquipment: true },
    188860555: { type: 'office', glazed: true, name: 'TRACKSIDE TERRACE' },
    1273325681: { type: 'office', glazed: true },
    168477017: { type: 'office', glazed: true },
    1574192945: { type: 'office', glazed: true },
  });
  buildFootprints(group, visible, () => 0, { name: 'ae-building', detailed: true, separateIds: hosts, features });
  const backBridge = map.backBridge.map(p => track.nearest(p[0], -p[1]));
  for (let i = backBridge[0]; i <= backBridge[1]; i++) {
    const p = track.pts[i];
    const next = track.pts[i + 1];
    if (!next) break;
    for (const side of [-1, 1]) {
      const edge = p.clone().addScaledVector(track.nor[i], side * (track.hw + 1.05)).add(new THREE.Vector3(0, -0.43, 0));
      const end = next.clone().addScaledVector(track.nor[i + 1], side * (track.hw + 1.05)).add(new THREE.Vector3(0, -0.43, 0));
      batch.beam(pavement, edge, end, 1.0);
    }
  }
  const poles = std('#b4bbb4', { metalness: 0.38 }, 0.32);
  const projector = lampMat('#fffbe1', '#fff1cd', 2.45);
  for (let i = 18; i < track.N; i += 29) {
    const side = (i % 2) * 2 - 1;
    const p = track.pts[i].clone().addScaledVector(track.nor[i], side * 28);
    if (p.y > 1.0 || blocked(p.x, -p.z) || track.distTo(p.x, p.z, 2) < 14) continue;
    if (p.x > 184 && p.x < 440 && p.z > -120 && p.z < 80) continue;
    const h = 18;
    batch.box(poles, p.x, h * 0.5, p.z, 0.28, h, 0.28);
    batch.box(poles, p.x, h, p.z, 3.5, 0.26, 0.63);
    for (let j = -2; j <= 2; j++) batch.box(projector, p.x + j * 0.65, h - 0.14, p.z, 0.42, 0.24, 0.5);
  }
  // Sparse ornamental palms between the waterfront path and the land-side outer roads.
  const rand = rng(2026);
  const trunk = std('#9a7d5f', {}, 0.35);
  const palm = std('#6b884b', {}, 0.42);
  for (const [x0, n0, dx, dn, count] of [[-290, 76, 16, 13, 13], [663, 395, -4, 25, 14], [245, -367, 22, -10, 7]]) {
    for (let j = 0; j < count; j++) {
      const x = x0 + j * dx, n = n0 + j * dn, h = 5 + 2.5 * rand();
      if (blocked(x, n) || track.distTo(x, -n, 2) < 17) continue;
      batch.add(trunk, new THREE.CylinderGeometry(0.15, 0.25, h, 7).translate(x, h / 2, -n));
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4;
        const top = V(x, n, h);
        const stem = V(x + 1.05 * Math.cos(a), n + 1.05 * Math.sin(a), h + 0.6);
        const end = V(x + 2.15 * Math.cos(a), n + 2.15 * Math.sin(a), h - 0.18);
        batch.beam(palm, top, stem, 0.29);
        batch.beam(palm, stem, end, 0.22);
      }
    }
  }
  batch.flush();
}

export function buildYasScenery(scene, track, map, layout, pit, landscaping) {
  const { land, greens } = landscaping;
  const landAt = polygonIndex(land.map(([p, ...holes]) => ({ p, holes })));
  const onLand = (x, n) => {
    const hit = landAt(x, n);
    return hit && !hit.holes.some(hole => contains(hole, x, n));
  };
  const update = addGround(scene, land, pit.profile);
  addMarina(scene, map);
  const group = getOsmGroup(scene);
  addRoads(group, map, track, layout, pit.profile, onLand);
  addVenueStructures(group, track, map, layout, greens, onLand);
  return { update };
}
