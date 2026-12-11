import * as THREE from 'three';
import { canvasTex, lampMat, std, V } from '../../engine/util.js';
import { contains } from '../../kits/circuit-kit.js';
import { ensureCCW } from '../../kits/geo-kit.js';
import { meshBatch, sign } from '../../kits/mesh-kit.js';

const FUNNEL_RIM = 50;
const ROOF_CREST = 48;
const ARC_SEGMENTS = 96;
const TAU = Math.PI * 2;

function roofProfile(outline, [cx, cn]) {
  const edges = outline.map(([x, n], i) => {
    const [x1, n1] = outline[(i + 1) % outline.length];
    const dx = x1 - x, dn = n1 - n;
    return { x, n, dx, dn, inv: 1 / (dx * dx + dn * dn || 1) };
  });
  function edgeDistance(x, n) {
    let closest = Infinity;
    for (const edge of edges) {
      const ax = x - edge.x, an = n - edge.n;
      const t = THREE.MathUtils.clamp((ax * edge.dx + an * edge.dn) * edge.inv, 0, 1);
      closest = Math.min(closest, (ax - t * edge.dx) ** 2 + (an - t * edge.dn) ** 2);
    }
    return Math.sqrt(closest);
  }
  function height(x, n, edge = edgeDistance(x, n)) {
    const r = Math.hypot(x - cx, n - cn);
    const dome = ROOF_CREST - 3.0 * THREE.MathUtils.smoothstep(r, FUNNEL_RIM, 112);
    if (r <= 112) return dome;
    const lip = THREE.MathUtils.lerp(15, 4.4, THREE.MathUtils.smoothstep(r, 155, 380));
    const shoulder = edge / (edge + (r - 112) * 0.51);
    return THREE.MathUtils.lerp(lip, dome, Math.sin(shoulder * Math.PI / 2) ** 0.82);
  }
  return { edgeDistance, height };
}

function createRoof(outline, center, { edgeDistance, height }) {
  const outer = outline.map(p => new THREE.Vector2(...p));
  const hole = Array.from({ length: ARC_SEGMENTS }, (_, i) => {
    const a = TAU * i / ARC_SEGMENTS;
    return new THREE.Vector2(center[0] + FUNNEL_RIM * Math.cos(a), center[1] + FUNNEL_RIM * Math.sin(a));
  });
  const triangles = THREE.ShapeUtils.triangulateShape(outer, [hole]);
  const points = outer.concat(hole);
  const positions = [], trims = [], indices = [];
  const lookup = new Map();
  const vertex = (x, n) => {
    const key = `${Math.round(x * 1000)},${Math.round(n * 1000)}`;
    if (lookup.has(key)) return lookup.get(key);
    const edge = edgeDistance(x, n);
    const r = Math.hypot(x - center[0], n - center[1]);
    const trimWidth = THREE.MathUtils.lerp(23, 4.5, THREE.MathUtils.smoothstep(r, 200, 400));
    const index = positions.length / 3;
    lookup.set(key, index);
    positions.push(x, height(x, n, edge), -n);
    trims.push(edge / trimWidth);
    return index;
  };
  const divisions = 10;
  for (const [i, j, k] of triangles) {
    const a = points[i], b = points[j], c = points[k];
    const rows = Array.from({ length: divisions + 1 }, (_, u) =>
      Array.from({ length: divisions + 1 - u }, (_, v) => vertex(
        a.x + ((b.x - a.x) * u + (c.x - a.x) * v) / divisions,
        a.y + ((b.y - a.y) * u + (c.y - a.y) * v) / divisions,
      )));
    for (let u = 0; u < divisions; u++) for (let v = 0; v < rows[u + 1].length; v++) {
      indices.push(rows[u][v], rows[u + 1][v], rows[u][v + 1]);
      if (v + 1 < rows[u + 1].length) indices.push(rows[u + 1][v], rows[u + 1][v + 1], rows[u][v + 1]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('edgeTrim', new THREE.Float32BufferAttribute(trims, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function roofMaterial(center, shield, brand) {
  const badge = canvasTex(192, 256, g => g.clearRect(0, 0, 192, 256));
  const asset = brand?.teams?.ferrari;
  if (asset && typeof Image !== 'undefined') {
    const image = new Image();
    image.onload = () => {
      badge.image.getContext('2d').drawImage(image, 0, 0, badge.image.width, badge.image.height);
      badge.needsUpdate = true;
    };
    image.src = `${import.meta.env.BASE_URL}brand/${asset}`;
  }
  const mat = std('#c9252d', { roughness: 0.34, metalness: 0.25, side: THREE.DoubleSide }, 0.36);
  const compile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    shader.uniforms.uFerrariCenter = { value: new THREE.Vector2(...center) };
    shader.uniforms.uShieldCenter = { value: new THREE.Vector2(...shield) };
    shader.uniforms.uShield = { value: badge };
    shader.uniforms.uTrim = { value: new THREE.Color('#b8c4c7') };
    shader.vertexShader = 'attribute float edgeTrim; varying float vEdgeTrim; varying vec2 vRoof;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdgeTrim = edgeTrim; vRoof = vec2(position.x, -position.z);');
    shader.fragmentShader = `uniform vec2 uFerrariCenter, uShieldCenter;
      uniform sampler2D uShield;
      uniform vec3 uTrim;
      varying vec2 vRoof;
      varying float vEdgeTrim;
      ` + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 rel = vRoof - uFerrariCenter;
      float r = length(rel), a = atan(rel.y, rel.x);
      diffuseColor.rgb = mix(uTrim, diffuseColor.rgb, smoothstep(0.91, 1.08, vEdgeTrim));
      float joints = max(1.0 - smoothstep(0.10, 0.38, abs(r - 96.0)), 1.0 - smoothstep(0.12, 0.42, abs(r - 175.0)));
      joints = max(joints, (1.0 - smoothstep(0.20, 0.72, abs(sin(a * 18.0)) * r / 18.0)) * smoothstep(51.0, 62.0, r));
      diffuseColor.rgb = mix(diffuseColor.rgb * (0.97 + 0.03 * cos(a * 36.0)), uTrim, joints * 0.20);
      vec2 d = vRoof - uShieldCenter;
      vec2 uv = mat2(0.982, 0.189, -0.189, 0.982) * d / vec2(53.0, 65.0) + 0.5;
      vec4 badgeColor = texture2D(uShield, clamp(uv, 0.0, 1.0));
      float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, badgeColor.rgb, badgeColor.a * inside);`);
  };
  mat.customProgramCacheKey = () => 'ferrari-world-roof';
  return mat;
}

function facadePanel(batch, mat, a, b, low, highA, highB) {
  const plane = new THREE.BufferGeometry();
  const points = [a.clone().setY(low), b.clone().setY(low), b.clone().setY(highB), a.clone().setY(highA)];
  plane.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(p => [...p]), 3));
  plane.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  plane.setIndex([0, 1, 2, 0, 2, 3]);
  plane.computeVertexNormals();
  batch.add(mat, plane);
}

function addFacade(group, outline, center, height, entrance) {
  const pale = std('#b8c3c5', { side: THREE.DoubleSide, metalness: 0.26 }, 0.26);
  const plinth = std('#9ba1a0', { side: THREE.DoubleSide }, 0.17);
  const rail = std('#424b52', { metalness: 0.32 }, 0.23);
  const glass = [lampMat('#3e5963', '#c8cfd0', 0.20, { side: THREE.DoubleSide }),
    lampMat('#536c75', '#f9d7a4', 0.29, { side: THREE.DoubleSide })];
  const light = lampMat('#eef1ec', '#ffe0b5', 1.15);
  const batch = meshBatch(group);
  const [cx, cn] = center;
  const body = outline.map(([x, n]) => {
    const dx = x - cx, dn = n - cn;
    const r = Math.hypot(dx, dn);
    const inset = Math.min(25, r * 0.10) / r;
    return V(x - dx * inset, n - dn * inset);
  });
  for (const [i, [x, n]] of outline.entries()) {
    const [x1, n1] = outline[(i + 1) % outline.length];
    const lip = V(x, n), nextLip = V(x1, n1);
    const y0 = height(x, n, 0), y1 = height(x1, n1, 0);
    facadePanel(batch, pale, lip, nextLip, Math.min(y0, y1) - 0.70, y0 + 0.03, y1 + 0.03);
    const a = body[i], b = body[(i + 1) % body.length];
    const segments = Math.ceil(a.distanceTo(b) / 3.8);
    for (let j = 0; j < segments; j++) {
      const p = a.clone().lerp(b, j / segments), q = a.clone().lerp(b, (j + 1) / segments);
      const h0 = Math.min(height(p.x, -p.z) - 0.14, 23), h1 = Math.min(height(q.x, -q.z) - 0.14, 23);
      const sill = Math.min(2.0, (h0 + h1) * 0.19);
      facadePanel(batch, plinth, p, q, -0.04, sill, sill);
      facadePanel(batch, glass[(i + j) % 5 === 1 ? 1 : 0], p, q, sill, h0, h1);
      batch.beam(rail, p.clone().setY(sill), p.clone().setY(h0), 0.14);
      batch.beam(rail, p.clone().setY(h0 * 0.55), q.clone().setY(h1 * 0.55), 0.13);
      if ((i + j) % 4 === 0 && h0 > 9) batch.beam(pale, p.clone().setY(0), q.clone().setY(h1), 0.40);
    }
  }
  const [ex, en] = entrance;
  const foyer = new THREE.Group();
  foyer.name = 'ae-ferrari-entrance';
  foyer.position.set(ex, 0, -en);
  foyer.rotation.y = -0.47;
  const entranceBatch = meshBatch(foyer);
  entranceBatch.box(plinth, 0, 0.13, -4, 45, 0.28, 18);
  entranceBatch.box(pale, 0, 7.65, -3, 42, 0.55, 14);
  entranceBatch.box(light, 0, 7.33, -7.8, 39, 0.13, 0.14);
  for (let i = -5; i <= 5; i++) {
    const u = i * 3.65;
    entranceBatch.box(glass[i % 3 === 0 ? 1 : 0], u, 3.31, 0.5, 3.40, 6.05, 0.17);
    entranceBatch.box(rail, u - 1.8, 3.55, 0.48, 0.12, 6.55, 0.18);
    if (i % 2 === 1 || i % 2 === -1) entranceBatch.box(pale, u, 3.67, -8.6, 0.30, 7.12, 0.32);
  }
  const board = sign('FERRARI WORLD  ·  ABU DHABI', 29, 2.6, '#a91825');
  board.position.set(0, 9.05, -10.04);
  board.rotation.y = Math.PI;
  foyer.add(board);
  entranceBatch.flush();
  group.add(foyer);
  batch.flush();
}

function addFunnel(group, [cx, cn]) {
  const frame = std('#b4c2c3', { metalness: 0.28 }, 0.38);
  const window = lampMat('#4b747e', '#b1d2d3', 0.18, { side: THREE.DoubleSide, roughness: 0.27 });
  const fill = std('#687780', {}, 0.24);
  const lamp = lampMat('#fff1c5', '#ffdb9f', 1.5);
  const batch = meshBatch(group);
  const sections = [[8.5, 2.0], [10.0, 7.0], [14.8, 15.0], [23.5, 25.5], [36.5, 38.6], [50, 48]];
  const at = ([r, h], i) => V(cx + r * Math.cos(i * TAU / ARC_SEGMENTS), cn + r * Math.sin(i * TAU / ARC_SEGMENTS), h);
  for (let ring = 0; ring < sections.length - 1; ring++) {
    const [r0, y0] = sections[ring], [r1, y1] = sections[ring + 1];
    const glazing = new THREE.CylinderGeometry(r1, r0, y1 - y0, ARC_SEGMENTS, 1, true);
    batch.add(window, glazing.translate(cx, (y0 + y1) / 2, -cn));
    for (let i = 0; i < ARC_SEGMENTS; i++) {
      const a = at(sections[ring], i), b = at(sections[ring], i + 1);
      const d = at(sections[ring + 1], i), c = at(sections[ring + 1], i + 1);
      batch.beam(frame, a, b, 0.13);
      batch.beam(frame, a, d, i % 8 === 0 ? 0.41 : 0.14);
      if (i % 2 === 0) batch.beam(frame, a, c, 0.085);
      if (ring === sections.length - 2) batch.beam(frame, d, c, 0.40);
    }
  }
  batch.add(fill, new THREE.CylinderGeometry(8.7, 8.7, 0.8, 48).translate(cx, 1.62, -cn));
  for (let i = 0; i < ARC_SEGMENTS; i += 8) {
    const upper = at(sections[4], i);
    const foot = at([42, 0], i);
    batch.beam(frame, foot, upper, 0.92);
    const light = at([8, 2.17], i);
    batch.box(lamp, light.x, light.y, light.z, 0.52, 0.19, 0.52);
  }
  batch.flush();
}

export function buildFerrariWorld(scene, { outline, funnel, shield, entrance }, brand) {
  const group = new THREE.Group();
  group.name = 'ae-ferrari-world';
  const ring = ensureCCW(outline);
  const profile = roofProfile(ring, funnel);
  const roof = new THREE.Mesh(createRoof(ring, funnel, profile), roofMaterial(funnel, shield, brand));
  roof.name = 'ae-ferrari-roof';
  roof.castShadow = roof.receiveShadow = true;
  group.add(roof);
  addFacade(group, ring, funnel, profile.height, entrance);
  const funnelGroup = new THREE.Group();
  funnelGroup.name = 'ae-ferrari-funnel';
  addFunnel(funnelGroup, funnel);
  group.add(funnelGroup);
  scene.add(group);
  return { name: '法拉利世界', nameEn: 'Ferrari World', at: [...funnel, ROOF_CREST + 5],
    targetY: 12, view: [-326, 445, 663] };
}
