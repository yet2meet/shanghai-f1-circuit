// 滨海湾的地标与赛道配套。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, std, floodlit, lampMat, night, rng } from '../../util.js';
import { merlionStatue, merlionWater } from './merlion.js';
import { asGround } from '../../osm.js';

// 新加坡摩天轮（Singapore Flyer）：轮径 150 m、总高 165 m、28 个空调轿厢——
// 出处：新加坡摩天轮官网 singaporeflyer.com.sg/fact.html、Wikipedia、新加坡国家图书馆 Infopedia（三者一致；OSM 节点同为 165 m）。
// 位置与轮面方向取自 OSM 中 attraction=big_wheel 的轮廓（tools/gen-sg.mjs）。
// 主轴、双柱与四组拉索依据《The Arup Journal 2/2008》；地面锚点为示意。
export function buildFlyer(scene, { c, ax }) {
  const R = 75, TOP = 165, HUB = TOP - R, N = 28;
  const g = new THREE.Group();
  g.name = 'flyer';
  g.position.set(c[0], 0, -c[1]);
  g.rotation.y = Math.atan2(ax[1], ax[0]); // 局部 +X 沿轮面（OSM 轮廓长轴）
  const steel = std('#e9ecf0', { roughness: 0.4, metalness: 0.5 }, 0.3);
  const rims = [];
  for (const z of [-2.2, 2.2]) rims.push(new THREE.TorusGeometry(R - 1.5, 0.9, 6, 120).translate(0, HUB, z));
  const ringSteel = lampMat('#e9ecf0', '#bedbfa', 0.85, { roughness: 0.4, metalness: 0.5 });
  const ring = new THREE.Mesh(mergeGeometries(rims), ringSteel);
  ring.castShadow = true;
  g.add(ring);
  // 辐条：从轮毂到轮缘的拉索
  const cables = [];
  for (let k = 0; k < N * 2; k++) {
    const a = (k / (N * 2)) * Math.PI * 2;
    for (const z of [-2.2, 2.2]) cables.push(0, HUB, z * 0.3, Math.cos(a) * (R - 1.5), HUB + Math.sin(a) * (R - 1.5), z);
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(cables, 3));
  g.add(new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: '#c3c8cf', transparent: true, opacity: 0.55 })));
  // 轿厢
  const glass = lampMat('#9fc2d6', '#cfe8ff', 1.35, { roughness: 0.15, metalness: 0.5 });
  g.userData.farEmissives = [{ m: glass, near: 1.35, far: 0.90 }];
  const cap = new THREE.InstancedMesh(new THREE.CapsuleGeometry(1.9, 3.2, 4, 10).rotateX(Math.PI / 2), glass, N); // 长轴沿轮厚方向
  const m = new THREE.Matrix4();
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    cap.setMatrixAt(k, m.makeTranslation(Math.cos(a) * (R + 1.2), HUB + Math.sin(a) * (R + 1.2), 0));
  }
  cap.castShadow = true;
  g.add(cap);
  // 主轴跨过轮面，两端分别落在一根主柱上。
  const spindleLength = 25.25, spindleRadius = 1.3, columnRadius = 1.425;
  const columnOffset = spindleLength / 2 - columnRadius;
  const columnHeight = HUB - spindleRadius / 2;
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 9, 16).rotateX(Math.PI / 2).translate(0, HUB, 0), steel));
  const supports = [new THREE.CylinderGeometry(spindleRadius, spindleRadius, spindleLength, 16).rotateX(Math.PI / 2).translate(0, HUB, 0)];
  const stays = [];
  for (const side of [-1, 1]) {
    supports.push(new THREE.CylinderGeometry(columnRadius, columnRadius, columnHeight, 16).translate(0, columnHeight / 2, side * columnOffset));
    // 每侧两组斜拉索，每组六根，从轴端连到地面锚点。
    for (const anchor of [-34, 34]) for (let cable = 0; cable < 6; cable++) {
      const offset = (cable - 2.5) * 0.18;
      stays.push(offset, HUB, side * columnOffset, anchor + offset, 0, side * 38);
    }
  }
  const support = new THREE.Mesh(mergeGeometries(supports), steel);
  support.castShadow = true;
  g.add(support);
  const stayGeometry = new THREE.BufferGeometry();
  stayGeometry.setAttribute('position', new THREE.Float32BufferAttribute(stays, 3));
  g.add(new THREE.LineSegments(stayGeometry, new THREE.LineBasicMaterial({ color: '#aab2be', transparent: true, opacity: 0.45 })));
  scene.add(g);
  return g;
}

/**
 * 鱼尾狮（Merlion）主像：位置取自 OSM Merlion Fountain，高度 8.6 m 取自新加坡旅游局。
 * 水柱从狮口喷向滨海湾，雕塑细节按实拍照片近似建模。
 * @param at  { c: [x, n] 主像位置, toward: [x, n] 面向的点 }
 */
export function buildMerlion(scene, { c, toward }) {
  const root = new THREE.Group();
  root.name = 'merlion';
  const main = merlionStatue(1);
  main.position.set(c[0], 0, -c[1]);
  main.rotation.y = Math.atan2(toward[0] - c[0], -(toward[1] - c[1]));
  main.add(merlionWater(main.userData.mouth));
  root.add(main);
  scene.add(root);
  return root;
}

/**
 * 金沙空中花园（SkyPark）：OSM 里是一块 14 m 厚的整体平台（min_height 193 → 207 m）。
 * 沿真实 OSM 弧形屋面轮廓建造贴合边界的柚木步道、北端观景挑台、玻璃护栏与暖金灯槽，
 * 并在面海一侧建造 150 m 三段式无边泳池（深色溢水堰、石灰华压顶、双人行桥、动态水波纹着
 * 色器）、池畔躺椅遮阳伞与造型棕榈树。
 */
export function buildSkyParkDetail(scene, { deck, tower3 }) {
  const P = [];
  for (let i = 0; i < deck.p.length; i += 2) P.push([deck.p[i], -deck.p[i + 1]]);
  let cx = 0, cz = 0;
  for (const [x, z] of P) { cx += x / P.length; cz += z / P.length; }
  let sxx = 0, sxz = 0, szz = 0;
  for (const [x, z] of P) { const dx = x - cx, dz = z - cz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  let ux = Math.cos(ang), uz = Math.sin(ang);
  if ((tower3[0] - cx) * ux + (-tower3[1] - cz) * uz < 0) { ux = -ux; uz = -uz; }
  let vx = -uz, vz = ux;
  if (vx * (-1400 - cx) + vz * (400 - cz) < 0) { vx = -vx; vz = -vz; }

  const PV = P.map(([x, z]) => [(x - cx) * ux + (z - cz) * uz, (x - cx) * vx + (z - cz) * vz]);
  let u0 = Infinity, u1 = -Infinity;
  for (const [u] of PV) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); }

  const spanAt = (u) => {
    const hits = [];
    for (let i = 0; i < PV.length; i++) {
      const a = PV[i], b = PV[(i + 1) % PV.length];
      if ((a[0] <= u && b[0] > u) || (b[0] <= u && a[0] > u)) {
        hits.push(a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]));
      }
    }
    return hits.length >= 2 ? [Math.min(...hits), Math.max(...hits)] : null;
  };

  const stations = [];
  const M = 48;
  for (let i = 0; i <= M; i++) {
    const u = THREE.MathUtils.lerp(u0 + 4, u1 - 4, i / M);
    const sp = spanAt(u);
    if (!sp || sp[1] - sp[0] < 4) continue;
    stations.push({ u, vMin: sp[0], vMax: sp[1], f: 0 });
  }
  const uStart = stations[0].u, uSpan = (stations.at(-1).u - uStart) || 1;
  stations.forEach((st) => { st.f = (st.u - uStart) / uSpan; });

  const stationAt = (f) => {
    if (f <= 0) return { ...stations[0] };
    if (f >= 1) return { ...stations.at(-1) };
    const idx = stations.findIndex((s) => s.f >= f);
    const a = stations[Math.max(0, idx - 1)], b = stations[idx];
    const t = (f - a.f) / ((b.f - a.f) || 1);
    return {
      f,
      u: THREE.MathUtils.lerp(a.u, b.u, t),
      vMin: THREE.MathUtils.lerp(a.vMin, b.vMin, t),
      vMax: THREE.MathUtils.lerp(a.vMax, b.vMax, t),
    };
  };

  const sliceStations = (f0, f1) => {
    const out = [stationAt(f0)];
    for (const s of stations) if (s.f > f0 + 1e-4 && s.f < f1 - 1e-4) out.push(s);
    out.push(stationAt(f1));
    return out;
  };

  const toW = (u, v, y) => [cx + ux * u + vx * v, y, cz + uz * u + vz * v];
  const curvedRibbon = (stList, vLoFn, vHiFn, yTop, yBot = null) => {
    const pos = [], uvs = [];
    const tri = (a, b, c, ua, ub, uc) => {
      pos.push(...a, ...b, ...c);
      uvs.push(...ua, ...ub, ...uc);
    };
    const quad = (a, b, c, d, ua = [0, 0], ub = [1, 0], uc = [1, 1], ud = [0, 1]) => {
      tri(a, b, c, ua, ub, uc);
      tri(a, c, d, ua, uc, ud);
    };
    for (let i = 0; i < stList.length - 1; i++) {
      const s0 = stList[i], s1 = stList[i + 1];
      const lo0 = vLoFn(s0), hi0 = vHiFn(s0);
      const lo1 = vLoFn(s1), hi1 = vHiFn(s1);
      if (hi0 - lo0 < 0.05 || hi1 - lo1 < 0.05) continue;
      const d0 = s0.u - uStart, d1 = s1.u - uStart;
      const tL0 = toW(s0.u, lo0, yTop), tR0 = toW(s0.u, hi0, yTop);
      const tL1 = toW(s1.u, lo1, yTop), tR1 = toW(s1.u, hi1, yTop);
      quad(tL0, tL1, tR1, tR0, [d0, 0], [d1, 0], [d1, 1], [d0, 1]);
      if (yBot != null) {
        const bL0 = toW(s0.u, lo0, yBot), bR0 = toW(s0.u, hi0, yBot);
        const bL1 = toW(s1.u, lo1, yBot), bR1 = toW(s1.u, hi1, yBot);
        quad(bL0, tL0, tL1, bL1);
        quad(tR0, bR0, bR1, tR1);
        if (i === 0) quad(bL0, bR0, tR0, tL0);
        if (i === stList.length - 2) quad(bR1, bL1, tL1, tR1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  };

  const g = new THREE.Group();
  g.name = 'mbs-skypark';
  const y0 = deck.h;

  // 1. 空中花园主步道、北端观景挑台、围边挡墙、玻璃护栏与香槟金 LED 灯槽
  const promMat = std('#7e6f5d', { roughness: 0.86 }, 0.24);
  const deckMat = std('#8f7b62', { roughness: 0.84 }, 0.28);
  const curbMat = std('#2b343f', { roughness: 0.55, metalness: 0.3 }, 0.22);
  const coveMat = lampMat('#ebd29c', '#ffd68c', 1.55, { roughness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#b8dcf0', transparent: true, opacity: 0.30, roughness: 0.10, metalness: 0.35, depthWrite: false,
  });

  g.add(new THREE.Mesh(curvedRibbon(stations, (s) => s.vMin + 1.0, (s) => s.vMax - 1.0, y0 + 0.06), promMat));
  g.add(new THREE.Mesh(curvedRibbon(sliceStations(0.75, 0.96), (s) => s.vMin + 1.6, (s) => s.vMax - 1.6, y0 + 0.14), deckMat));

  const curbGeos = [
    curvedRibbon(stations, (s) => s.vMin, (s) => s.vMin + 0.5, y0 + 0.34, y0),
    curvedRibbon(stations, (s) => s.vMax - 0.5, (s) => s.vMax, y0 + 0.34, y0),
  ];
  const coveGeos = [
    curvedRibbon(stations, (s) => s.vMin + 0.35, (s) => s.vMin + 0.65, y0 + 0.26, y0 + 0.10),
    curvedRibbon(stations, (s) => s.vMax - 0.65, (s) => s.vMax - 0.35, y0 + 0.26, y0 + 0.10),
  ];
  const railGeos = [
    curvedRibbon(stations, (s) => s.vMin + 0.15, (s) => s.vMin + 0.28, y0 + 1.69, y0 + 0.34),
    curvedRibbon(stations, (s) => s.vMax - 0.28, (s) => s.vMax - 0.15, y0 + 1.69, y0 + 0.34),
  ];
  g.add(
    new THREE.Mesh(mergeGeometries(curbGeos), curbMat),
    new THREE.Mesh(mergeGeometries(coveGeos), coveMat),
    new THREE.Mesh(mergeGeometries(railGeos), glassMat),
  );

  // 2. 面海 150 m 三段式无边泳池（贴合外侧曲率 + 石灰华压顶 + 深色溢水堰 + 双人行木桥 + 动态水波着色器）
  const basins = [[0.16, 0.32], [0.34, 0.50], [0.52, 0.68]];
  const bridges = [[0.32, 0.34], [0.50, 0.52]];
  const poolGeos = [], weirGeos = [], copingGeos = [], bridgeGeos = [];
  for (const [f0, f1] of basins) {
    const st = sliceStations(f0, f1);
    poolGeos.push(curvedRibbon(st, (s) => s.vMax - 12.0, (s) => s.vMax - 1.5, y0 + 0.25));
    weirGeos.push(curvedRibbon(st, (s) => s.vMax - 1.5, (s) => s.vMax - 1.15, y0 + 0.28, y0));
    copingGeos.push(curvedRibbon(st, (s) => s.vMax - 12.5, (s) => s.vMax - 12.0, y0 + 0.34, y0));
  }
  for (const [f0, f1] of bridges) {
    const st = sliceStations(f0, f1);
    bridgeGeos.push(curvedRibbon(st, (s) => s.vMax - 12.5, (s) => s.vMax - 1.15, y0 + 0.34, y0 + 0.06));
  }

  const uTime = { value: 0 };
  const poolMat = new THREE.MeshStandardMaterial({ color: '#1b89b8', roughness: 0.08, metalness: 0.25 });
  poolMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uTime = uTime;
    shader.vertexShader = `varying vec2 vPoolUv;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvPoolUv = uv;',
    )}`;
    shader.fragmentShader = `varying vec2 vPoolUv;\nuniform float uNight;\nuniform float uTime;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float tile = 0.94 + 0.06 * step(0.08, fract(vPoolUv.x * 1.4)) * step(0.08, fract(vPoolUv.y * 8.0));
      vec3 waterCol = mix(vec3(0.14, 0.68, 0.85), vec3(0.07, 0.42, 0.66), vPoolUv.y);
      float caustic = 0.5 + 0.5 * sin(vPoolUv.x * 1.6 + uTime * 1.4) * cos(vPoolUv.y * 14.0 - uTime * 1.1);
      diffuseColor.rgb = waterCol * tile + vec3(0.08, 0.14, 0.16) * caustic * 0.35;`,
    ).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      if (uNight > 0.0) {
        float edgeGlow = smoothstep(0.30, 0.0, vPoolUv.y) + smoothstep(0.70, 1.0, vPoolUv.y) * 0.7;
        totalEmissiveRadiance += vec3(0.10, 0.62, 0.82) * (0.38 + 0.44 * edgeGlow + 0.14 * caustic) * uNight;
      }`,
    )}`;
  };
  poolMat.customProgramCacheKey = () => 'sg-skypark-pool';

  const weirMat = std('#26323d', { roughness: 0.35, metalness: 0.3 }, 0.22);
  const copingMat = std('#d6ccbc', { roughness: 0.72 }, 0.32);
  g.add(
    new THREE.Mesh(mergeGeometries(poolGeos), poolMat),
    new THREE.Mesh(mergeGeometries(weirGeos), weirMat),
    new THREE.Mesh(mergeGeometries(copingGeos), copingMat),
    new THREE.Mesh(mergeGeometries(bridgeGeos), deckMat),
  );

  // 3. 池畔沙滩躺椅、木质遮阳伞/凉亭、东侧造型棕榈树
  const loungerSpots = [];
  const umbrellaSpots = [];
  for (let k = 0; k < 20; k++) {
    const f = THREE.MathUtils.lerp(0.18, 0.66, k / 19);
    const st = stationAt(f);
    if (st.vMax - st.vMin < 20) continue;
    loungerSpots.push([st.u, st.vMax - 14.6], [st.u, st.vMax - 17.0]);
    if (k % 3 === 1) umbrellaSpots.push([st.u, st.vMax - 18.2]);
  }

  const yawBay = Math.atan2(vx, vz);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  if (loungerSpots.length) {
    const cushion = mergeGeometries([
      new THREE.BoxGeometry(0.82, 0.22, 1.95).translate(0, 0.26, 0),
      new THREE.BoxGeometry(0.80, 0.16, 0.62).rotateX(0.45).translate(0, 0.44, -0.78),
    ]);
    const loungers = new THREE.InstancedMesh(cushion, std('#ece7db', { roughness: 0.65 }, 0.30), loungerSpots.length);
    q.setFromAxisAngle(UP, yawBay);
    loungerSpots.forEach(([u, v], idx) => {
      const [wx, wy, wz] = toW(u, v, y0 + 0.06);
      loungers.setMatrixAt(idx, m4.compose(pos.set(wx, wy, wz), q, s3));
    });
    g.add(loungers);
  }
  if (umbrellaSpots.length) {
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.1, 2.7, 6).translate(0, 1.35, 0), curbMat, umbrellaSpots.length);
    const tops = new THREE.InstancedMesh(
      new THREE.ConeGeometry(2.15, 0.72, 6).translate(0, 2.65, 0),
      std('#ebe3d2', { roughness: 0.7 }, 0.34),
      umbrellaSpots.length,
    );
    q.identity();
    umbrellaSpots.forEach(([u, v], idx) => {
      const [wx, wy, wz] = toW(u, v, y0 + 0.06);
      m4.compose(pos.set(wx, wy, wz), q, s3);
      poles.setMatrixAt(idx, m4);
      tops.setMatrixAt(idx, m4);
    });
    g.add(poles, tops);
  }

  const rand = rng(193);
  const inPoly = (x, z) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      if ((P[i][1] > z) !== (P[j][1] > z) && x < ((P[j][0] - P[i][0]) * (z - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    }
    return c;
  };
  const palmSpots = [];
  for (let tries = 0; palmSpots.length < 34 && tries < 2000; tries++) {
    const f = 0.06 + rand() * 0.66;
    const st = stationAt(f);
    const vLo = st.vMin + 3.0, vHi = st.vMax - 21.5;
    if (vHi - vLo < 3.0) continue;
    const v = vLo + rand() * (vHi - vLo);
    const [wx, wy, wz] = toW(st.u, v, y0 + 0.06);
    if (!inPoly(wx, wz) || !inPoly(wx + 2, wz) || !inPoly(wx - 2, wz)) continue;
    if (palmSpots.some(([px, , pz]) => Math.hypot(px - wx, pz - wz) < 5.5)) continue;
    palmSpots.push([wx, wy, wz, 4.6 + rand() * 2.2]);
  }
  if (palmSpots.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.22, 1.0, 6).translate(0, 0.5, 0);
    const fronds = [];
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const fr = new THREE.ConeGeometry(0.65, 2.0, 4);
      fr.rotateZ(Math.PI * 0.42);
      fr.rotateY(a);
      fr.translate(Math.cos(a) * 0.85, 0, -Math.sin(a) * 0.85);
      fronds.push(fr);
    }
    const trunks = new THREE.InstancedMesh(trunkGeo, std('#6f5c49', { roughness: 0.9 }, 0.26), palmSpots.length);
    const crowns = new THREE.InstancedMesh(mergeGeometries(fronds), std('#4f8f54', { roughness: 0.85 }, 0.32), palmSpots.length);
    palmSpots.forEach(([wx, wy, wz, h], idx) => {
      q.setFromAxisAngle(UP, rand() * Math.PI * 2);
      trunks.setMatrixAt(idx, m4.compose(pos.set(wx, wy, wz), q, s3.set(1, h, 1)));
      crowns.setMatrixAt(idx, m4.compose(pos.set(wx, wy + h, wz), q, s3.set(1, 1, 1)));
    });
    trunks.castShadow = crowns.castShadow = true;
    g.add(trunks, crowns);
  }

  scene.add(g);
  return {
    update(dt) { uTime.value += dt; },
    farEmissives: [{ m: coveMat, near: 1.55, far: 0.86 }],
  };
}

/**
 * 滨海湾花园的超级树（Supertree Grove）：OSM 有树丛的轮廓，没有逐棵的位置，所以在轮廓内按间距示意 12 棵
 * （树丛共 12 棵；高度 25–50 m 取自官方介绍）。夜里树冠发光。
 */
export function buildSupertrees(scene, groveFlat) {
  const P = []; for (let i = 0; i < groveFlat.length; i += 2) P.push([groveFlat[i], -groveFlat[i + 1]]);
  const rand = rng(12);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const inside = (x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < ((P[j][0] - P[i][0]) * (z - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  const spots = [];
  for (let tries = 0; spots.length < 12 && tries < 6000; tries++) {
    const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
    if (inside(x, z) && spots.every(([a, b]) => Math.hypot(a - x, b - z) > 24)) spots.push([x, z]);
  }
  const trunkMat = floodlit(new THREE.MeshStandardMaterial({ color: '#6d5a6e', roughness: 0.9 }), 0.25);
  const garden = floodlit(new THREE.MeshStandardMaterial({ color: '#4d8f5a', roughness: 1 }), 0.15);
  const canopyMat = lampMat('#7a4f8f', '#d27cf0', 1.75, { roughness: 0.5, side: THREE.DoubleSide });
  for (const [x, z] of spots) {
    const h = 25 + rand() * 25, r = 9 + (h - 25) * 0.16;
    const g = new THREE.Group(); g.position.set(x, 0, z);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 3.4, h, 12, 1, true), trunkMat); trunk.position.y = h / 2; trunk.castShadow = true;
    const vines = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 3.7, h * 0.82, 12, 1, true), garden); vines.position.y = h * 0.41 + 1.5;
    const canopy = new THREE.Mesh(new THREE.CylinderGeometry(r, 2.2, h * 0.28, 24, 1, true), canopyMat); canopy.position.y = h + h * 0.04; canopy.castShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.5, 6, 32).rotateX(Math.PI / 2), canopyMat); rim.position.y = h + h * 0.18;
    g.add(trunk, vines, canopy, rim);
    scene.add(g);
  }
  return { count: spots.length, farEmissives: [{ m: canopyMat, near: 1.75, far: 0.90 }] };
}

/**
 * 起终点线与发车格。位置依据官方 Circuit Park Map：起终点线（格子旗标记）在起终点直道上、19 号弯出弯之后，
 * 约占 19 号弯 → 1 号弯这段直道的 28%（该图不按比例绘制，是近似位置）；发车格按 F1 常规——22 个车位，
 * 左右交错、前后相隔 8 m、杆位在线后 8 m，杆位在哪一侧官方资料没有写，取 1 号左弯的内侧（左）示意。
 * 弯道里的车位（曲率大处）不画，所以实际画出的车位数可能少于 22。
 */
export function buildStartGrid(scene, track, turns, frac = 0.28, { startTurn = 19, slots: slotCount = 22, startIndex } = {}) {
  const N = track.N, mPer = track.total / N, hw = track.hw;
  const idx = (n) => { const [, x, y] = turns.find((t) => t[0] === n); return track.nearest(x, -y); };
  const a = idx(startTurn), b = idx(1);
  const iL = startIndex ?? (a + Math.round(((b - a + N) % N) * frac)) % N;
  const up = new THREE.Vector3(0, 1, 0);
  const basis = (k, lateral, y) => {
    const P = track.pts[k], nor = track.nor[k], tan = track.tan[k];
    const previous = track.pts[(k + N - 1) % N], next = track.pts[(k + 1) % N];
    const slope = next.clone().sub(previous).normalize();
    const normal = slope.y ? slope.clone().cross(nor) : up;
    return new THREE.Matrix4().makeBasis(nor, normal, slope.y ? slope : tan).setPosition(P.x + nor.x * lateral, P.y + y, P.z + nor.z * lateral);
  };
  // 起终点线：黑白格
  const checker = canvasTexLocal(128, 32, (c, w, h) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { c.fillStyle = (i + j) % 2 ? '#111' : '#f5f5f5'; c.fillRect((i * w) / 16, (j * h) / 4, w / 16, h / 4); } });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(2 * (track.widthAt?.(iL) ?? hw) - 0.9, 1.2).rotateX(-Math.PI / 2), floodlit(new THREE.MeshStandardMaterial({ map: checker, roughness: 0.6, transparent: true, depthWrite: false }), 0.9));
  line.applyMatrix4(basis(iL, 0, 0.215)); line.renderOrder = -0.9;
  scene.add(line);
  // 发车格：白色外框
  const box = canvasTexLocal(64, 160, (c, w, h) => { c.clearRect(0, 0, w, h); c.strokeStyle = '#ffffff'; c.lineWidth = 6; c.strokeRect(5, 5, w - 10, h - 10); c.fillStyle = '#ffffff'; c.fillRect(5, h * 0.82, w - 10, 6); });
  const slots = [];
  for (let k = 0; k < slotCount; k++) {
    const at = (iL - Math.round((8 + 8 * k) / mPer) + N) % N;
    if (Math.abs(track.curv[at]) > 0.004) continue;
    slots.push(basis(at, (k % 2 === 0 ? 1 : -1) * 2.6, 0.212));
  }
  const gm = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.4, 6).rotateX(-Math.PI / 2), floodlit(new THREE.MeshStandardMaterial({ map: box, roughness: 0.6, transparent: true, depthWrite: false }), 0.9), slots.length);
  slots.forEach((m, i) => gm.setMatrixAt(i, m));
  gm.renderOrder = -0.9; gm.frustumCulled = false;
  scene.add(gm);
  return { index: iL, slots: slots.length };
}
function canvasTexLocal(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
