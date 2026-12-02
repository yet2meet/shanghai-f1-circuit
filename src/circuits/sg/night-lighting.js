import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex, lampMat, night, std } from '../../util.js';

/** 夜赛的补光沿现有路面展开，沿用沥青的颜色、磨损与胎痕。 */
export function addRoadFill(material, length, uvMetres, strength) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const bands = Math.max(1, Math.round(length / 84));
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uRouteNight = night;
    shader.uniforms.uRouteGain = { value: strength };
    shader.uniforms.uRoutePhase = { value: 2 * Math.PI * bands * uvMetres / length };
    shader.vertexShader = `varying vec2 vRoute;
      ${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRoute = uv;')}`;
    shader.fragmentShader = `varying vec2 vRoute;
      uniform float uRouteNight;
      uniform float uRouteGain;
      uniform float uRoutePhase;
      ${shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float phase = vRoute.x * uRoutePhase;
        float across = smoothstep(0.0, 0.19, vRoute.y) * (1.0 - smoothstep(0.81, 1.0, vRoute.y));
        float spread = 0.78 + 0.21 * across + 0.09 * cos(phase) + 0.10 * (vRoute.y - 0.5) * sin(phase * 2.0);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.025, 1.0, 0.94) * uRouteNight * uRouteGain * spread;`)}`;
  };
  material.customProgramCacheKey = () => `${key}|sg-route-fill`;
}

/** 水面的局部碎光，范围按地标到滨水区的关系近似。 */
export function addBayGlints(material, { esplanade, merlion }) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const reflection = ([x, n], dx, dz) => new THREE.Vector2(x + dx, -n + dz);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uBayNight = night;
    shader.uniforms.uEsplanadeGlint = { value: reflection(esplanade, -10, 116) };
    shader.uniforms.uMerlionGlint = { value: reflection(merlion, 62, 49) };
    shader.vertexShader = `varying vec2 vBayXZ;
      ${shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vBayXZ = (modelMatrix * vec4(transformed, 1.0)).xz;')}`;
    shader.fragmentShader = `varying vec2 vBayXZ;
      uniform float uBayNight;
      uniform vec2 uEsplanadeGlint;
      uniform vec2 uMerlionGlint;
      ${shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uBayNight > 0.0) {
          vec2 a = (vBayXZ - uEsplanadeGlint) / vec2(84.0, 93.0);
          vec2 b = (vBayXZ - uMerlionGlint) / vec2(54.0, 76.0);
          float arts = 1.0 - smoothstep(0.0, 1.0, length(a));
          float lion = 1.0 - smoothstep(0.0, 1.0, length(b));
          float wave = vBayXZ.y * 0.92 + sin(vBayXZ.x * 0.19 + vBayXZ.y * 0.13)
                       + 0.6 * sin(vBayXZ.x * 0.41 - vBayXZ.y * 0.31);
          float streak = smoothstep(0.58, 0.99, sin(wave));
          float breakup = 0.6 + 0.4 * sin(vBayXZ.x * 0.27 + vBayXZ.y * 0.61 + 1.7 * sin(vBayXZ.x * 0.081));
          float glints = 0.26 + 0.62 * streak * breakup * (1.0 - smoothstep(0.6, 2.4, fwidth(wave)));
          totalEmissiveRadiance += uBayNight * glints * (arts * vec3(0.068, 0.041, 0.018) + lion * vec3(0.039, 0.051, 0.065));
        }`)}`;
  };
  material.customProgramCacheKey = () => `${key}|sg-water-light`;
}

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

function signedAreaFlat(p) {
  let a = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    a += p[i] * p[j + 1] - p[j] * p[i + 1];
  }
  return a / 2;
}

function bboxFlat(p) {
  let x0 = Infinity, n0 = Infinity, x1 = -Infinity, n1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
    n0 = Math.min(n0, p[i + 1]); n1 = Math.max(n1, p[i + 1]);
  }
  return [x0, n0, x1, n1];
}

function inPolyFlat(x, n, p) {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if ((p[i + 1] > n) !== (p[j + 1] > n)
      && x < ((p[j] - p[i]) * (n - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) {
      c = !c;
    }
  }
  return c;
}

function addPerimeterBandFlat(list, p, yCenter, bandH, thick) {
  const ccw = signedAreaFlat(p) >= 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    const dx = p[j] - p[i], dn = p[j + 1] - p[i + 1];
    const len = Math.hypot(dx, dn);
    if (len < 3.5) continue;
    const outX = ccw ? dn / len : -dn / len;
    const outN = ccw ? -dx / len : dx / len;
    const mx = (p[i] + p[j]) * 0.5 + outX * 0.25;
    const mz = -((p[i + 1] + p[j + 1]) * 0.5 + outN * 0.25);
    const box = new THREE.BoxGeometry(len, bandH, thick);
    box.rotateY(Math.atan2(dn, dx));
    box.translate(mx, yCenter, mz);
    list.push(box);
  }
}

function makeGlowTex() {
  return canvasTex(64, 64, (c) => {
    const grd = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.28, 'rgba(255,244,214,0.58)');
    grd.addColorStop(1, 'rgba(255,240,200,0)');
    c.fillStyle = grd;
    c.fillRect(0, 0, 64, 64);
  });
}

/**
 * 新加坡夜赛装饰：滨海湾高层天际线顶部灯冠、F1 赛道高杆泛光灯与远景防闪烁限幅。
 */
export function buildSingaporeNightDecor(
  scene,
  track,
  { buildings = [], areas = [], stands = [], deckUndersideAt, mbs, extraFarEmissives = [] } = {},
) {
  const root = new THREE.Group();
  root.name = 'sg-night-decor';
  const farEmissives = [...extraFarEmissives];
  const glows = [];

  // 1. 滨海湾高层塔楼冠灯（香槟金、冷白、湖青三组，合并网格）
  const crownSpecs = {
    gold: ['#ecd59c', '#ffd588', 1.85],
    coolWhite: ['#dce8f5', '#eef6ff', 1.75],
    cyan: ['#9ce2f7', '#6cd8ff', 1.85],
  };
  const crownBuckets = new Map();
  const crownMats = {};
  for (const [k, [col, emi, near]] of Object.entries(crownSpecs)) {
    const m = lampMat(col, emi, near, { roughness: 0.25 });
    crownMats[k] = m;
    crownBuckets.set(m, []);
    farEmissives.push({ m, near, far: 0.86 });
  }

  const bldgBoxes = [];
  let tallIdx = 0;
  for (const b of buildings) {
    if (!b.p || b.p.length < 6) continue;
    const box = bboxFlat(b.p);
    bldgBoxes.push({ p: b.p, x0: box[0], n0: box[1], x1: box[2], n1: box[3] });
    if (b.h >= 85 && (b.m || 0) < 40) {
      const cx = (box[0] + box[2]) * 0.5, cn = (box[1] + box[3]) * 0.5;
      const nearMbs = mbs && Math.hypot(cx - mbs[0], cn - mbs[1]) < 180;
      const key = nearMbs ? 'gold' : ['coolWhite', 'gold', 'cyan'][tallIdx % 3];
      addPerimeterBandFlat(crownBuckets.get(crownMats[key]), b.p, b.h - 0.6, 1.0, 0.50);
      tallIdx++;
    }
  }
  for (const [mat, geos] of crownBuckets) {
    if (geos.length) root.add(new THREE.Mesh(safeMerge(geos), mat));
  }

  // 2. F1 赛道外侧临时高杆泛光灯组（避开维修区、高架桥面、水体、建筑与看台）
  const waterBoxes = areas
    .filter(a => a.k === 'water' && a.p?.length >= 6)
    .map(a => {
      const box = bboxFlat(a.p);
      return { p: a.p, x0: box[0], n0: box[1], x1: box[2], n1: box[3] };
    });
  const inAny = (x, n, list, pad = 0) => list.some(o => (
    x >= o.x0 - pad && x <= o.x1 + pad && n >= o.n0 - pad && n <= o.n1 + pad && inPolyFlat(x, n, o.p)
  ));
  const nearStand = (x, z) => stands.some(s => (
    Math.hypot(x - s.center.x, z - s.center.z) < s.radius - 4
  ));

  const floodSpots = [];
  for (let i = 0; i < track.N; i += 26) {
    const p = track.pts[i], nor = track.nor[i];
    const hw = track.widthAt(i);
    for (const side of [-1, 1]) {
      if ((side > 0) === track.pitLeft && track.pitZone(i)) continue;
      const off = hw + 2.6;
      const wx = p.x + nor.x * side * off;
      const wn = -(p.z + nor.z * side * off);
      if (track.distTo(wx, -wn, 2) < hw + 1.8) continue;
      if (deckUndersideAt?.(wx, wn) != null) continue;
      if (inAny(wx, wn, waterBoxes, 1.0) || inAny(wx, wn, bldgBoxes, 1.5) || nearStand(wx, -wn)) continue;
      floodSpots.push([wx, wn, Math.atan2(-nor.x * side, -nor.z * side)]);
    }
  }

  if (floodSpots.length) {
    const mastH = 16.5;
    const poleMat = std('#343a46', { metalness: 0.55, roughness: 0.45 }, 0.25);
    const floodHeadMat = lampMat('#ffffff', '#fff6e0', 4.2);
    farEmissives.push({ m: floodHeadMat, near: 4.2, far: 0.90 });

    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.26, mastH, 6), poleMat, floodSpots.length);
    const heads = new THREE.InstancedMesh(
      new THREE.BoxGeometry(3.4, 0.72, 0.65).translate(0, 0, 0.75),
      floodHeadMat,
      floodSpots.length,
    );
    const up = new THREE.Vector3(0, 1, 0);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    const gp = [];
    floodSpots.forEach(([x, n, yaw], idx) => {
      q.identity();
      m.compose(pos.set(x, mastH * 0.5, -n), q, s);
      poles.setMatrixAt(idx, m);
      q.setFromAxisAngle(up, yaw);
      m.compose(pos.set(x, mastH, -n), q, s);
      heads.setMatrixAt(idx, m);
      gp.push(x, mastH, -n);
    });
    poles.castShadow = true;
    root.add(poles, heads);

    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    const floodGlow = new THREE.Points(gg, new THREE.PointsMaterial({
      map: makeGlowTex(), size: 28, sizeAttenuation: true, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, color: '#fff4dc', fog: false,
    }));
    root.add(floodGlow);
    glows.push(floodGlow);
  }

  scene.add(root);
  return {
    glows,
    update(camera) {
      const far = THREE.MathUtils.smoothstep(camera.position.y, 420, 1350);
      const k = night.value;
      for (const item of farEmissives) {
        item.m.emissiveIntensity = THREE.MathUtils.lerp(item.near, item.far, far) * k;
      }
    },
  };
}
