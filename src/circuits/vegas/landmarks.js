import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { asGround } from '../../osm.js';
import { canvasTex, lampMat, night, std, V } from '../../util.js';
import { indexPath } from '../suzuka/terrain.js';

const UP = new THREE.Vector3(0, 1, 0);

/** Merge indexed or non-indexed geometries safely with normalized attributes. */
function safeMerge(list) {
  const clean = list.map(g => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    }
    return ng;
  });
  return mergeGeometries(clean);
}

function strutBetween(a, b, r, radialSegs = 6) {
  const delta = b.clone().sub(a);
  const len = delta.length();
  if (len < 0.05) return null;
  const cyl = new THREE.CylinderGeometry(r, r, len, radialSegs);
  cyl.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, delta.normalize()));
  const mid = a.clone().lerp(b, 0.5);
  return cyl.translate(mid.x, mid.y, mid.z);
}

/**
 * Sphere Las Vegas (112 m H x 157 m D) rendered as the iconic yellow smiley emoji ("Orbi").
 */
function buildSphere(scene, { center, height = 112 }) {
  const g = new THREE.Group();
  g.name = 'vegas-sphere';
  g.position.set(center[0], 0, -center[1]);

  const R = 78.5;
  const centerY = height - R;
  const thetaMax = Math.acos(-centerY / R);

  // Architectural steel-concrete circular podium with subtle perimeter uplight ring
  const podium = new THREE.Mesh(
    new THREE.CylinderGeometry(76, 82, 4.2, 48),
    std('#2c3340', { roughness: 0.78 }, 0.38),
  );
  podium.position.y = 2.1;
  podium.castShadow = true;
  podium.receiveShadow = true;
  g.add(podium);

  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(76.2, 0.45, 8, 64).rotateX(Math.PI / 2),
    lampMat('#3c4452', '#ffcf6e', 1.1),
  );
  collar.position.y = 4.25;
  g.add(collar);

  const uTime = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.45,
    metalness: 0.12,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uTime = uTime;
    shader.vertexShader = `varying vec3 vSpherePos;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvSpherePos = position;',
    )}`;
    shader.fragmentShader = `varying vec3 vSpherePos;\nuniform float uNight;\nuniform float uTime;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 spN = normalize(vSpherePos);
      vec3 spFwd = normalize(vec3(-0.35, 0.28, 0.89));
      vec3 spRight = normalize(cross(vec3(0.0, 1.0, 0.0), spFwd));
      vec3 spUp = cross(spFwd, spRight);
      float spFz = dot(spN, spFwd);
      float spFx = dot(spN, spRight);
      float spFy = dot(spN, spUp);
      float spFront = smoothstep(0.05, 0.22, spFz);

      float lookX = 0.035 * sin(uTime * 0.7);
      float lookY = 0.015 * cos(uTime * 0.5);
      float blinkT = fract(uTime * 0.22);
      float blink = 1.0 - 0.88 * exp(-pow((blinkT - 0.92) / 0.018, 2.0));

      vec2 eL = vec2((spFx - (-0.21 + lookX)) / 0.075, (spFy - (0.14 + lookY)) / (0.115 * blink));
      vec2 eR = vec2((spFx - ( 0.21 + lookX)) / 0.075, (spFy - (0.14 + lookY)) / (0.115 * blink));
      float eyeMask = spFront * max(1.0 - smoothstep(0.84, 1.0, length(eL)), 1.0 - smoothstep(0.84, 1.0, length(eR)));

      float specL = 1.0 - smoothstep(0.020, 0.032, length(vec2(spFx - (-0.21 + lookX - 0.024), spFy - (0.185 + lookY))));
      float specR = 1.0 - smoothstep(0.020, 0.032, length(vec2(spFx - ( 0.21 + lookX - 0.024), spFy - (0.185 + lookY))));
      float glintMask = spFront * smoothstep(0.35, 0.7, blink) * max(specL, specR);

      float cL = exp(-dot(vec2(spFx + 0.37, (spFy + 0.02) * 1.4), vec2(spFx + 0.37, (spFy + 0.02) * 1.4)) * 90.0);
      float cR = exp(-dot(vec2(spFx - 0.37, (spFy + 0.02) * 1.4), vec2(spFx - 0.37, (spFy + 0.02) * 1.4)) * 90.0);
      float cheek = spFront * clamp(cL + cR, 0.0, 1.0);

      vec2 mp = vec2(abs(spFx), spFy - 0.04);
      vec2 sc = vec2(0.819, -0.574);
      float smileDist = (mp.x * (-sc.y) + mp.y * sc.x > 0.0)
        ? length(mp - sc * 0.27)
        : abs(length(mp) - 0.27);
      float smileMask = spFront * (1.0 - smoothstep(0.024, 0.036, smileDist));

      vec3 yellowBase = mix(vec3(0.96, 0.75, 0.06), vec3(1.0, 0.85, 0.14), smoothstep(-0.35, 0.75, spN.y));
      vec3 faceCol = mix(yellowBase, vec3(1.0, 0.44, 0.30), cheek * 0.65);
      float featureMask = max(eyeMask, smileMask);
      faceCol = mix(faceCol, vec3(0.08, 0.06, 0.04), featureMask);
      faceCol = mix(faceCol, vec3(1.0, 0.99, 0.94), glintMask);

      float az = atan(spN.z, spN.x);
      float el = asin(clamp(spN.y, -1.0, 1.0));
      float louver = 0.94 + 0.06 * sin(az * 72.0) * sin(el * 72.0);
      diffuseColor.rgb = faceCol * louver;`,
    ).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      if (uNight > 0.0) {
        float horizonFade = smoothstep(-0.42, -0.08, spN.y);
        totalEmissiveRadiance += diffuseColor.rgb * horizonFade * uNight * 0.76;
      }`,
    )}`;
  };
  mat.customProgramCacheKey = () => 'vegas-sphere-smiley';

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(R, 64, 40, 0, Math.PI * 2, 0, thetaMax),
    mat,
  );
  dome.position.y = centerY;
  dome.castShadow = true;
  g.add(dome);
  scene.add(g);

  return {
    update(dt) {
      uTime.value += dt;
    },
  };
}

/**
 * Fountains of Bellagio: organic deep-water basin with stone seawall balustrade,
 * submerged warm uplight glows, and choreographed translucent parabolic water arcs + plumes.
 */
function buildBellagioFountains(scene, lakePoly) {
  const g = new THREE.Group();
  g.name = 'vegas-bellagio-fountains';

  const shape = new THREE.Shape();
  lakePoly.forEach(([x, n], i) => (i ? shape.lineTo(x, n) : shape.moveTo(x, n)));
  shape.closePath();

  const uTime = { value: 0 };
  const waterMat = new THREE.MeshStandardMaterial({
    color: '#0e2b42',
    roughness: 0.14,
    metalness: 0.32,
    depthWrite: false,
  });
  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uTime = uTime;
    shader.vertexShader = `varying vec2 vLakeXZ;\n${shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvLakeXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
    )}`;
    shader.fragmentShader = `varying vec2 vLakeXZ;\nuniform float uNight;\nuniform float uTime;\n${shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      if (uNight > 0.0) {
        float r1 = sin(vLakeXZ.x * 0.17 + vLakeXZ.y * 0.11 + uTime * 0.7);
        float r2 = cos(vLakeXZ.x * 0.13 - vLakeXZ.y * 0.23 - uTime * 0.55);
        float ripple = 0.5 + 0.5 * (0.55 * r1 + 0.45 * r2);
        // Soft Gaussian warm glow directly beneath the central fountain line & Bellagio facade
        float dx = (vLakeXZ.x + 530.0) / 36.0;
        float dz = (vLakeXZ.y - 208.0) / 108.0;
        float jetHalo = exp(-(dx * dx + dz * dz));
        float facadeDx = (vLakeXZ.x + 610.0) / 48.0;
        float facadeGlow = exp(-facadeDx * facadeDx) * 0.45;
        vec3 baseWater = vec3(0.03, 0.08, 0.15);
        vec3 warmHalo = vec3(0.62, 0.46, 0.22) * (jetHalo + facadeGlow) * (0.65 + 0.35 * ripple);
        totalEmissiveRadiance += (baseWater + warmHalo) * uNight;
      }`,
    )}`;
  };
  waterMat.customProgramCacheKey = () => 'vegas-bellagio-water-v2';

  const lakeGeo = new THREE.ShapeGeometry(shape);
  lakeGeo.rotateX(-Math.PI / 2);
  lakeGeo.translate(0, 0.032, 0);
  const lake = new THREE.Mesh(lakeGeo, waterMat);
  lake.name = 'vegas-bellagio-lake';
  g.add(asGround(lake, -7.8));

  // Extruded stone balustrade seawall around the lake perimeter
  const rimGeos = [];
  const wallMat = std('#cfc3ad', { roughness: 0.75 }, 0.38);
  for (let i = 0; i < lakePoly.length; i++) {
    const a = lakePoly[i], b = lakePoly[(i + 1) % lakePoly.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.8) continue;
    const wall = new THREE.BoxGeometry(1.15, 0.85, len);
    wall.rotateY(Math.atan2(b[0] - a[0], -(b[1] - a[1])));
    wall.translate((a[0] + b[0]) / 2, 0.42, -(a[1] + b[1]) / 2);
    rimGeos.push(wall);
  }
  if (rimGeos.length) {
    const rimMesh = new THREE.Mesh(safeMerge(rimGeos), wallMat);
    rimMesh.castShadow = true;
    rimMesh.receiveShadow = true;
    g.add(rimMesh);
  }

  // Flowing translucent water shader for parabolic fountain arcs & vertical plumes
  const waterJetShader = (maxHeight = 1.0) => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime,
      uNight: night,
      uMaxH: { value: maxHeight },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vFacing;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      varying float vFacing;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = smoothstep(0.0, 1.0, fract(p));
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        float t = vUv.x;
        float mist = noise(vec2(t * 28.0 - uTime * 9.5, vUv.y * 8.0));
        float core = smoothstep(0.05, 0.85, vFacing + 0.25 * (mist - 0.5));
        float tipFade = (1.0 - smoothstep(0.72, 1.0, t)) * smoothstep(0.0, 0.08, t);
        vec3 dayCol = mix(vec3(0.76, 0.88, 0.96), vec3(0.96, 0.99, 1.0), core);
        vec3 warmBase = mix(vec3(1.0, 0.82, 0.48), vec3(0.96, 0.98, 1.0), smoothstep(0.05, 0.65, t));
        vec3 col = mix(dayCol, warmBase, uNight * 0.85);
        float alpha = (0.28 + 0.64 * core) * tipFade * (0.65 + 0.35 * uNight);
        gl_FragColor = vec4(col * (1.0 + 0.65 * uNight), alpha);
      }`,
  });

  // Sweeping curved fans of 16 parabolic water arcs on north & south manifolds
  const arcGeos = [];
  for (const [nCenter, dirSign] of [[-155, 1], [-255, -1]]) {
    for (let k = 0; k < 8; k++) {
      const f = k / 7;
      const spread = (f - 0.5) * 28;
      const reach = 14 + Math.sin(f * Math.PI) * 14;
      const peak = 16 + Math.sin(f * Math.PI) * 11;
      const x0 = -528 + (k % 2 === 0 ? -3 : 3);
      const z0 = -(nCenter + spread);
      const pts = Array.from({ length: 15 }, (_, s) => {
        const t = s / 14;
        const x = x0 + (k % 2 === 0 ? -1 : 1) * reach * t;
        const y = 0.1 + 4 * peak * t * (1 - t);
        const z = z0 + dirSign * spread * 0.25 * t;
        return new THREE.Vector3(x, y, z);
      });
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = new THREE.TubeGeometry(curve, 20, 1, 7, false);
      const pos = tube.attributes.position;
      const v = new THREE.Vector3();
      for (let row = 0; row <= 20; row++) {
        const t = row / 20;
        const ctr = curve.getPointAt(t);
        const rad = 0.22 + 0.55 * Math.sin(t * Math.PI);
        for (let i = 0; i <= 7; i++) {
          const idx = row * 8 + i;
          v.fromBufferAttribute(pos, idx).sub(ctr).multiplyScalar(rad).add(ctr);
          pos.setXYZ(idx, v.x, v.y, v.z);
        }
      }
      arcGeos.push(tube);
    }
  }
  const arcMesh = new THREE.Mesh(safeMerge(arcGeos), waterJetShader(27));
  arcMesh.name = 'vegas-bellagio-arcs';
  g.add(arcMesh);

  // 15 slender central shooter plumes (unit-height tapered cones scaled smoothly in update)
  const count = 15;
  const plumeGeo = new THREE.CylinderGeometry(0.18, 0.95, 1.0, 10, 8, true);
  // Swap CylinderGeometry UV so u = height (vUv.x in shader) for consistent vertical streak direction
  const uv = plumeGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  plumeGeo.translate(0, 0.5, 0);

  const plumes = [];
  const plumeMat = waterJetShader(44);
  const nozzleMat = lampMat('#d4e4f2', '#ffd485', 1.50, { transparent: true, opacity: 0.72, depthWrite: false });
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1);
    const n = THREE.MathUtils.lerp(-292, -118, f);
    const x = -527 + Math.sin(f * Math.PI) * 11;
    const mesh = new THREE.Mesh(plumeGeo, plumeMat);
    mesh.position.set(x, 0.08, -n);
    g.add(mesh);
    plumes.push({ mesh, phase: f * Math.PI * 2.5, center: 1.0 - 0.3 * Math.abs(f * 2 - 1) });

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 2.2, 16).rotateX(-Math.PI / 2), nozzleMat);
    ring.position.set(x, 0.07, -n);
    g.add(ring);
  }

  const updatePlumes = (time) => {
    const dayScale = night.value > 0.1 ? 1.0 : 0.45;
    for (const p of plumes) {
      const wave = 0.5 + 0.5 * Math.sin(time * 2.0 + p.phase);
      const h = (12 + 30 * wave * p.center) * dayScale;
      p.mesh.scale.set(0.85 + 0.35 * wave, h, 0.85 + 0.35 * wave);
    }
  };
  updatePlumes(0);
  scene.add(g);

  return {
    update(dt) {
      uTime.value += dt;
      updatePlumes(uTime.value);
    },
  };
}

/**
 * Paris Las Vegas Eiffel Tower (164.6 m half-scale replica):
 * Curved 3D lattice legs, 4 semicircular base arches, hollow open-frame observation decks,
 * X-braced upper shaft, cupola & spire, plus sculpted striped Paris Balloon marquee.
 */
function buildParisEiffel(scene, { center, height = 164.6 }) {
  const g = new THREE.Group();
  g.name = 'vegas-paris-eiffel';
  g.position.set(center[0], 0, -center[1]);

  const steel = lampMat('#7c6d5a', '#ffcf7a', 0.78, { roughness: 0.46, metalness: 0.52 });
  const gold = lampMat('#e0c07c', '#ffe3a6', 1.65, { roughness: 0.28, metalness: 0.4 });
  const parts = [];

  const spanAt = y => 24.0 * Math.exp(-y / 44.0) + 1.85;
  const addStrut = (a, b, r) => {
    const m = strutBetween(a, b, r, 6);
    if (m) parts.push(m);
  };

  // 4 curved 3D lattice legs (y = 0 .. 58 m) with 4 sub-chords per leg & X-bracing
  const legLevels = [0, 9, 18, 28, 38, 48, 58];
  const legSubSpan = y => Math.max(1.15, 3.6 - y * 0.042);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const c0 = spanAt(0);
      parts.push(new THREE.BoxGeometry(5.8, 2.4, 5.8).translate(sx * c0, 1.2, sz * c0));
      for (let li = 0; li < legLevels.length - 1; li++) {
        const y0 = legLevels[li], y1 = legLevels[li + 1];
        const s0 = spanAt(y0), s1 = spanAt(y1);
        const r0 = legSubSpan(y0), r1 = legSubSpan(y1);
        const corners0 = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(
          ([ox, oz]) => new THREE.Vector3(sx * s0 + ox * r0, y0, sz * s0 + oz * r0),
        );
        const corners1 = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(
          ([ox, oz]) => new THREE.Vector3(sx * s1 + ox * r1, y1, sz * s1 + oz * r1),
        );
        for (let k = 0; k < 4; k++) {
          const kn = (k + 1) % 4;
          addStrut(corners0[k], corners1[k], 0.44);
          addStrut(corners1[k], corners1[kn], 0.26);
          addStrut(corners0[k], corners1[kn], 0.20);
          addStrut(corners0[kn], corners1[k], 0.20);
        }
      }
    }
  }

  // 4 iconic semicircular arches spanning between adjacent legs (y = 0 .. 20 m)
  const archSpan = spanAt(10);
  for (let side = 0; side < 4; side++) {
    const pts = [];
    const segs = 12;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI;
      const u = -Math.cos(a) * (archSpan - 1.2);
      const y = 3.5 + Math.sin(a) * 16.5;
      if (side === 0) pts.push(new THREE.Vector3(u, y, spanAt(y)));
      else if (side === 1) pts.push(new THREE.Vector3(u, y, -spanAt(y)));
      else if (side === 2) pts.push(new THREE.Vector3(spanAt(y), y, u));
      else pts.push(new THREE.Vector3(-spanAt(y), y, u));
    }
    for (let i = 0; i < segs; i++) {
      addStrut(pts[i], pts[i + 1], 0.55);
      // Spandrel tie up to Deck 1
      const top = pts[i].clone().setY(28.0);
      if (i % 2 === 1 && Math.abs(pts[i].x) < spanAt(28) && Math.abs(pts[i].z) < spanAt(28)) {
        addStrut(pts[i], top, 0.22);
      }
    }
  }

  // Hollow open-frame 1st Deck (y = 28 m) & 2nd Deck (y = 58 m)
  const addHollowDeck = (y, outerHalf, rimWidth, thick) => {
    const innerHalf = outerHalf - rimWidth;
    const mid = (outerHalf + innerHalf) / 2;
    const len = outerHalf * 2;
    parts.push(
      new THREE.BoxGeometry(len, thick, rimWidth).translate(0, y, mid),
      new THREE.BoxGeometry(len, thick, rimWidth).translate(0, y, -mid),
      new THREE.BoxGeometry(rimWidth, thick, innerHalf * 2).translate(mid, y, 0),
      new THREE.BoxGeometry(rimWidth, thick, innerHalf * 2).translate(-mid, y, 0),
    );
  };
  addHollowDeck(28.0, 17.5, 4.8, 2.8);
  addHollowDeck(58.0, 10.8, 3.6, 2.5);

  // Upper tapered 4-sided lattice shaft (y = 58 .. 138 m, 8 bays)
  const shaftLevels = [58, 68, 78, 88, 98, 108, 118, 128, 138];
  for (let li = 0; li < shaftLevels.length - 1; li++) {
    const y0 = shaftLevels[li], y1 = shaftLevels[li + 1];
    const s0 = spanAt(y0), s1 = spanAt(y1);
    const c0 = [[-s0, -s0], [s0, -s0], [s0, s0], [-s0, s0]].map(([x, z]) => new THREE.Vector3(x, y0, z));
    const c1 = [[-s1, -s1], [s1, -s1], [s1, s1], [-s1, s1]].map(([x, z]) => new THREE.Vector3(x, y1, z));
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      addStrut(c0[k], c1[k], 0.42);
      addStrut(c1[k], c1[kn], 0.25);
      addStrut(c0[k], c1[kn], 0.20);
      addStrut(c0[kn], c1[k], 0.20);
    }
  }

  // 3rd Observation Deck (138 m), cupola (138 .. 145 m) & slender spire (145 .. 164.6 m)
  parts.push(
    new THREE.BoxGeometry(7.2, 2.6, 7.2).translate(0, 138.0, 0),
    new THREE.CylinderGeometry(1.6, 2.8, 6.2, 8).translate(0, 142.2, 0),
    new THREE.CylinderGeometry(0.16, 0.95, height - 145.0, 8).translate(0, (height + 145.0) / 2, 0),
  );

  const tower = new THREE.Mesh(safeMerge(parts), steel);
  tower.castShadow = true;
  g.add(tower);

  // Warm champagne-gold illuminated deck trims & summit beacon
  const trims = [];
  for (const [y, outer, w] of [[29.5, 17.8, 0.8], [59.3, 11.1, 0.7]]) {
    trims.push(
      new THREE.BoxGeometry(outer * 2, 0.75, w).translate(0, y, outer - w / 2),
      new THREE.BoxGeometry(outer * 2, 0.75, w).translate(0, y, -(outer - w / 2)),
      new THREE.BoxGeometry(w, 0.75, outer * 2).translate(outer - w / 2, y, 0),
      new THREE.BoxGeometry(w, 0.75, outer * 2).translate(-(outer - w / 2), y, 0),
    );
  }
  trims.push(
    new THREE.BoxGeometry(7.6, 0.95, 7.6).translate(0, 139.5, 0),
    new THREE.SphereGeometry(1.1, 10, 10).translate(0, height, 0),
  );
  g.add(new THREE.Mesh(safeMerge(trims), gold));
  scene.add(g);

  // Sculpted Paris Las Vegas hot-air balloon marquee ([-406.9, -365.6], 46 m)
  const balloon = new THREE.Group();
  balloon.name = 'vegas-paris-balloon';
  balloon.position.set(-406.9, 0, 365.6);

  const pylonParts = [
    new THREE.CylinderGeometry(1.1, 1.9, 24.5, 12).translate(0, 12.25, 0),
    new THREE.CylinderGeometry(3.2, 2.2, 1.8, 12).translate(0, 24.5, 0),
  ];
  balloon.add(new THREE.Mesh(safeMerge(pylonParts), std('#3b414c', { metalness: 0.45 }, 0.25)));

  // Teardrop hot-air balloon envelope profile via LatheGeometry
  const lathePts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const y = 25.0 + t * 21.0;
    const r = 11.2 * Math.sin(Math.pow(t, 0.68) * Math.PI);
    lathePts.push(new THREE.Vector2(Math.max(0.2, r), y));
  }
  const goreTex = canvasTex(256, 128, (c, w, h) => {
    const colors = ['#c8232c', '#f5efe4', '#1d3c72', '#f5efe4'];
    for (let i = 0; i < 16; i++) {
      c.fillStyle = colors[i % 4];
      c.fillRect((i * w) / 16, 0, w / 16 + 1, h);
    }
    c.fillStyle = '#e8c468';
    c.fillRect(0, h * 0.42, w, h * 0.14);
  });
  const envMat = lampMat('#ffffff', '#ffe6ba', 1.25, { map: goreTex, emissiveMap: goreTex, roughness: 0.4 });
  balloon.add(new THREE.Mesh(new THREE.LatheGeometry(lathePts, 28), envMat));
  scene.add(balloon);
}

/**
 * High Roller Observation Wheel (167.6 m H, 158.5 m D, 28 glass spherical cabins).
 */
function buildHighRoller(scene, { center, height = 167.6, diameter = 158.5, axisAngle = 0 }) {
  const R = diameter / 2;
  const HUB = height - R; // 88.35 m
  const N = 28;
  const g = new THREE.Group();
  g.name = 'vegas-high-roller';
  g.position.set(center[0], 0, -center[1]);
  g.rotation.y = Math.PI / 2 - axisAngle;

  const whiteSteel = std('#e6ebf0', { roughness: 0.35, metalness: 0.45 }, 0.44);
  const rimLed = lampMat('#d8eeff', '#6cd0ff', 2.20, { roughness: 0.2 });
  const glassPodMat = new THREE.MeshStandardMaterial({
    color: '#9fd0ee',
    roughness: 0.08,
    metalness: 0.65,
    transparent: true,
    opacity: 0.52,
  });
  const cabinGlowMat = lampMat('#fff1d4', '#ffd082', 1.65, { roughness: 0.3 });

  // Grounded LINQ boarding terminal pavilion under the wheel + 4-leg A-frame support structure
  const baseParts = [
    new THREE.BoxGeometry(58, 7.5, 22).translate(0, 3.75, 0),
    new THREE.BoxGeometry(62, 1.2, 25).translate(0, 7.9, 0),
    new THREE.CylinderGeometry(2.0, 2.0, 28, 16).rotateX(Math.PI / 2).translate(0, HUB, 0),
    new THREE.CylinderGeometry(4.2, 4.2, 9.6, 16).rotateX(Math.PI / 2).translate(0, HUB, 0),
  ];
  for (const zSide of [-1, 1]) {
    const hubPt = new THREE.Vector3(0, HUB, zSide * 11.5);
    const feet = [new THREE.Vector3(-34, 0, zSide * 19.0), new THREE.Vector3(34, 0, zSide * 19.0)];
    for (const f of feet) {
      const m = strutBetween(f, hubPt, 1.45, 10);
      if (m) baseParts.push(m);
      baseParts.push(new THREE.BoxGeometry(5.5, 2.6, 5.5).translate(f.x, 1.3, f.z));
    }
    // Horizontal cross-ties across each A-frame leg pair
    for (const t of [0.35, 0.68]) {
      const a = feet[0].clone().lerp(hubPt, t);
      const b = feet[1].clone().lerp(hubPt, t);
      const tie = strutBetween(a, b, 0.65, 8);
      if (tie) baseParts.push(tie);
    }
  }
  const supportMesh = new THREE.Mesh(safeMerge(baseParts), whiteSteel);
  supportMesh.castShadow = true;
  g.add(supportMesh);

  // Boarding terminal glass facade
  const termGlass = lampMat('#4c6b84', '#ffe0a8', 1.15, { roughness: 0.2, metalness: 0.4 });
  g.add(new THREE.Mesh(new THREE.BoxGeometry(55, 5.6, 22.4).translate(0, 3.8, 0), termGlass));

  // Rotating wheel assembly centered at hub (0, HUB, 0)
  const wheel = new THREE.Group();
  wheel.position.set(0, HUB, 0);

  // Double-chord white tubular truss rim (R_outer = 78.6 m, R_inner = 74.2 m)
  const R_OUT = R - 0.65;
  const R_IN = R - 5.05;
  const trussParts = [];
  for (const z of [-1.9, 1.9]) {
    trussParts.push(
      new THREE.TorusGeometry(R_OUT, 0.58, 8, 112).translate(0, 0, z),
      new THREE.TorusGeometry(R_IN, 0.48, 8, 112).translate(0, 0, z),
    );
  }
  const trussCount = 56;
  for (let k = 0; k < trussCount; k++) {
    const a0 = (k / trussCount) * Math.PI * 2;
    const a1 = ((k + 1) / trussCount) * Math.PI * 2;
    for (const z of [-1.9, 1.9]) {
      const pIn0 = new THREE.Vector3(Math.cos(a0) * R_IN, Math.sin(a0) * R_IN, z);
      const pOut0 = new THREE.Vector3(Math.cos(a0) * R_OUT, Math.sin(a0) * R_OUT, z);
      const pOut1 = new THREE.Vector3(Math.cos(a1) * R_OUT, Math.sin(a1) * R_OUT, z);
      const s1 = strutBetween(pIn0, pOut0, 0.22, 5);
      const s2 = strutBetween(pIn0, pOut1, 0.18, 5);
      if (s1) trussParts.push(s1);
      if (s2) trussParts.push(s2);
    }
    const crossOut = strutBetween(
      new THREE.Vector3(Math.cos(a0) * R_OUT, Math.sin(a0) * R_OUT, -1.9),
      new THREE.Vector3(Math.cos(a0) * R_OUT, Math.sin(a0) * R_OUT, 1.9),
      0.22,
      5,
    );
    if (crossOut) trussParts.push(crossOut);
  }

  // Yoke mounts & white equatorial structural bands for the 28 cabins
  const podCenters = [];
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const podCenter = new THREE.Vector3(ca * (R + 2.6), sa * (R + 2.6), 0);
    podCenters.push({ pos: podCenter, angle: a });
    for (const z of [-1.9, 1.9]) {
      const yoke = strutBetween(new THREE.Vector3(ca * R_OUT, sa * R_OUT, z), podCenter, 0.24, 6);
      if (yoke) trussParts.push(yoke);
    }
    const band = new THREE.TorusGeometry(2.68, 0.18, 6, 20).rotateX(Math.PI / 2).translate(podCenter.x, podCenter.y, 0);
    trussParts.push(band);
  }
  const trussMesh = new THREE.Mesh(safeMerge(trussParts), whiteSteel);
  trussMesh.castShadow = true;
  wheel.add(trussMesh);

  // Slender glowing LED accent ring centered in the rim truss
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry((R_OUT + R_IN) / 2, 0.30, 8, 112), rimLed));

  // 112 radial tension cable spokes from twin hub flanges to inner rim
  const cables = [];
  for (let k = 0; k < N * 2; k++) {
    const a = (k / (N * 2)) * Math.PI * 2;
    for (const zSign of [-1, 1]) {
      cables.push(0, 0, zSign * 4.8, Math.cos(a) * R_IN, Math.sin(a) * R_IN, zSign * 1.9);
    }
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(cables, 3));
  wheel.add(new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: '#dce4ee', transparent: true, opacity: 0.55 })));

  // 28 translucent glass pods with warm glowing interior cabin cores
  const glassShells = new THREE.InstancedMesh(
    new THREE.SphereGeometry(2.65, 16, 12).scale(1.0, 0.92, 1.15),
    glassPodMat,
    N,
  );
  const innerCores = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1.5, 1.5, 1.1, 12),
    cabinGlowMat,
    N,
  );
  const m = new THREE.Matrix4();
  podCenters.forEach(({ pos }, idx) => {
    m.makeTranslation(pos.x, pos.y, pos.z);
    glassShells.setMatrixAt(idx, m);
    m.makeTranslation(pos.x, pos.y - 0.55, pos.z);
    innerCores.setMatrixAt(idx, m);
  });
  wheel.add(innerCores, glassShells);
  g.add(wheel);
  scene.add(g);

  return {
    update(dt) {
      wheel.rotation.z += dt * 0.018;
    },
  };
}

/**
 * Build a clean watertight mitered box-beam prism along 3D/XZ points (zero corner gaps).
 */
function miteredPrismRun(pts, yBot, yTop, halfW, centerOff = 0) {
  const N = pts.length;
  if (N < 2) return null;
  const left = [], right = [];
  for (let i = 0; i < N; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    let nx = -tz, nz = tx, k = 1;
    if (i > 0 && i < N - 1) {
      const ax = pts[i].x - pts[i - 1].x, az = pts[i].z - pts[i - 1].z, al = Math.hypot(ax, az) || 1;
      const bx = b.x - pts[i].x, bz = b.z - pts[i].z, bl = Math.hypot(bx, bz) || 1;
      const dx = ax / al + bx / bl, dz = az / al + bz / bl;
      const dl = Math.hypot(dx, dz);
      if (dl > 0.2) {
        nx = -dz / dl; nz = dx / dl;
        k = 1 / Math.max(0.67, (dx * ax + dz * az) / (dl * al));
      }
    }
    const cx = pts[i].x + nx * centerOff * k;
    const cz = pts[i].z + nz * centerOff * k;
    left.push([cx + nx * halfW * k, cz + nz * halfW * k]);
    right.push([cx - nx * halfW * k, cz - nz * halfW * k]);
  }
  const pos = [];
  const pushTri = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const pushQuad = (a, b, c, d) => { pushTri(a, b, c); pushTri(a, c, d); };
  for (let i = 0; i < N - 1; i++) {
    const lt0 = [left[i][0], yTop, left[i][1]], lt1 = [left[i + 1][0], yTop, left[i + 1][1]];
    const rt0 = [right[i][0], yTop, right[i][1]], rt1 = [right[i + 1][0], yTop, right[i + 1][1]];
    const lb0 = [left[i][0], yBot, left[i][1]], lb1 = [left[i + 1][0], yBot, left[i + 1][1]];
    const rb0 = [right[i][0], yBot, right[i][1]], rb1 = [right[i + 1][0], yBot, right[i + 1][1]];
    pushQuad(lt0, rt0, rt1, lt1); // top
    pushQuad(rb0, lb0, lb1, rb1); // bottom
    pushQuad(lb0, lt0, lt1, lb1); // left outer
    pushQuad(rt0, rb0, rb1, rt1); // right outer
  }
  pushQuad([right[0][0], yBot, right[0][1]], [right[0][0], yTop, right[0][1]], [left[0][0], yTop, left[0][1]], [left[0][0], yBot, left[0][1]]);
  const e = N - 1;
  pushQuad([left[e][0], yBot, left[e][1]], [left[e][0], yTop, left[e][1]], [right[e][0], yTop, right[e][1]], [right[e][0], yBot, right[e][1]]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Strip pedestrian overpasses and the elevated Las Vegas Monorail viaduct.
 */
function buildBridgesAndMonorail(scene, track, map) {
  const g = new THREE.Group();
  g.name = 'vegas-bridges-monorail';
  const trackAt = indexPath(track.pts, true, 32);

  const girderParts = [];
  const deckParts = [];
  const railParts = [];
  const glassParts = [];
  const pillarParts = [];
  const kioskGlassParts = [];
  const monoParts = [];

  for (const b of map.bridges ?? []) {
    if (b.p.length < 2) continue;
    const pts = b.p.map(([x, n]) => V(x, n));
    const w = Math.min(4.8, Math.max(3.8, b.w));
    const yDeck = 6.2;
    const girder = miteredPrismRun(pts, yDeck - 0.55, yDeck, w / 2);
    const pave = miteredPrismRun(pts, yDeck, yDeck + 0.04, w / 2 - 0.25);
    if (girder) girderParts.push(girder);
    if (pave) deckParts.push(pave);

    for (const side of [-1, 1]) {
      const off = side * (w / 2 - 0.14);
      const hand = miteredPrismRun(pts, yDeck + 0.96, yDeck + 1.06, 0.07, off);
      const glass = miteredPrismRun(pts, yDeck + 0.04, yDeck + 0.96, 0.035, off);
      if (hand) railParts.push(hand);
      if (glass) glassParts.push(glass);
    }

    // Grounded sidewalk escalator/stair kiosks at bridge ends (strictly off track)
    for (const pt of [pts[0], pts.at(-1)]) {
      const hit = trackAt(pt.x, pt.z);
      if (hit && hit.d < 10.5) continue;
      pillarParts.push(new THREE.BoxGeometry(3.2, 0.55, 3.2).translate(pt.x, yDeck + 0.28, pt.z));
      pillarParts.push(new THREE.BoxGeometry(0.45, yDeck, 0.45).translate(pt.x - 1.2, yDeck / 2, pt.z - 1.2));
      pillarParts.push(new THREE.BoxGeometry(0.45, yDeck, 0.45).translate(pt.x + 1.2, yDeck / 2, pt.z + 1.2));
      kioskGlassParts.push(new THREE.BoxGeometry(2.4, yDeck - 0.4, 2.4).translate(pt.x, (yDeck - 0.4) / 2, pt.z));
    }
  }

  for (const mway of map.monorail ?? []) {
    if (mway.p.length < 2) continue;
    const pts = mway.p.map(([x, n]) => V(x, n));
    const beam = miteredPrismRun(pts, 7.6, 8.75, 1.15);
    if (beam) monoParts.push(beam);
    for (const side of [-1, 1]) {
      const guide = miteredPrismRun(pts, 8.75, 9.0, 0.08, side * 1.05);
      if (guide) railParts.push(guide);
    }
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const seg = a.distanceTo(b);
      if (acc === 0 || acc >= 36) {
        acc = 0;
        const hit = trackAt(a.x, a.z);
        if (!hit || hit.d > 10.5) {
          pillarParts.push(new THREE.CylinderGeometry(0.72, 0.88, 7.6, 10).translate(a.x, 3.8, a.z));
        }
      }
      acc += seg;
    }
  }

  if (girderParts.length) {
    const m = new THREE.Mesh(safeMerge(girderParts), std('#737982', { roughness: 0.8 }, 0.24));
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  if (deckParts.length) {
    const m = new THREE.Mesh(safeMerge(deckParts), std('#434852', { roughness: 0.9 }, 0.22));
    m.receiveShadow = true;
    g.add(m);
  }
  if (railParts.length) {
    g.add(new THREE.Mesh(safeMerge(railParts), std('#b4bcc6', { roughness: 0.45, metalness: 0.45 }, 0.42)));
  }
  if (glassParts.length) {
    g.add(new THREE.Mesh(
      safeMerge(glassParts),
      new THREE.MeshStandardMaterial({
        color: '#bfd4e4',
        transparent: true,
        opacity: 0.28,
        roughness: 0.1,
        metalness: 0.3,
        depthWrite: false,
      }),
    ));
  }
  if (kioskGlassParts.length) {
    g.add(new THREE.Mesh(safeMerge(kioskGlassParts), lampMat('#455b70', '#ffe0a8', 0.95, { roughness: 0.2 })));
  }
  if (monoParts.length) {
    const m = new THREE.Mesh(safeMerge(monoParts), std('#8d949e', { roughness: 0.82 }, 0.26));
    m.castShadow = true;
    g.add(m);
  }
  if (pillarParts.length) {
    const m = new THREE.Mesh(safeMerge(pillarParts), std('#5e646e', { roughness: 0.85 }, 0.22));
    m.castShadow = true;
    g.add(m);
  }
  scene.add(g);
}

export function buildLandmarks(scene, track, map) {
  const updaters = [];
  const camBuildings = [];

  const { sphere, eiffel, highRoller } = map.landmarks;
  if (sphere) {
    updaters.push(buildSphere(scene, sphere));
    camBuildings.push({ p: sphere.polygon.flat(), h: sphere.height, m: 0 });
  }
  const heroLake = (map.water ?? []).find(w => w.hero);
  if (heroLake) {
    updaters.push(buildBellagioFountains(scene, heroLake.p));
  }
  if (eiffel) {
    buildParisEiffel(scene, eiffel);
    camBuildings.push({ p: eiffel.polygon.flat(), h: eiffel.height * 0.4, m: 0 });
  }
  if (highRoller) {
    updaters.push(buildHighRoller(scene, highRoller));
  }
  buildBridgesAndMonorail(scene, track, map);

  return {
    camBuildings,
    update(dt) {
      for (const u of updaters) u.update(dt);
    },
  };
}
