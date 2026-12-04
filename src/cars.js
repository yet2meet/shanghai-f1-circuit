import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { f1CarGeometry, carMaterials } from './f1car.js';
import { TEAMS } from './teams.js';
import { canvasTex, floodlit, night } from './util.js';
import { WEATHER } from './weather.js';

export function buildCars(scene, track, teams = TEAMS) {
  // 22 辆车（2026 赛季 11 支车队 × 每队 2 辆满编）：每种材质一个实例化网格，涂装颜色逐车设置
  const geo = f1CarGeometry();
  const roster = [...teams, ...teams];
  const n = roster.length;
  const base = carMaterials({ livery: ['#ffffff', '#ffffff', '#ffffff'], compound: '#ffffff' }, floodlit);
  const inst = {};
  const col = new THREE.Color();
  const brakeHot = new THREE.Color('#ffae38');
  const dryStripes = [];
  for (const k of Object.keys(geo)) {
    const im = new THREE.InstancedMesh(geo[k], base[k], n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.castShadow = k === 'paint';
    im.frustumCulled = false;
    for (let i = 0; i < n; i++) {
      const t = roster[i], L = t.livery || [t.color, '#1b1b1f', t.color];
      const dryStripe = ['#e10600', '#ffd400', '#f2f2f2'][(i + Math.floor(i / teams.length)) % 3];
      if (k === 'stripe') dryStripes.push(dryStripe);
      const cc = { paint: L[0], secondary: L[1], accent: L[2], stripe: dryStripe }[k];
      if (cc) im.setColorAt(i, col.set(cc));
    }
    scene.add(im);
    inst[k] = im;
  }
  let tyreCompound = 'dry';
  const rear = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.16, 0.1, 0.04).translate(0, 0.42, -2.62),
    new THREE.MeshStandardMaterial({ color: '#400', emissive: '#ff1a10', emissiveIntensity: 4.2 }),
    n,
  );
  rear.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rear.frustumCulled = false;
  scene.add(rear);

  // 前轮刹车盘高温辉光（重刹入弯时泛出橘红热光）
  const brakeMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.19, 0.19, 0.06, 10).rotateZ(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    n * 2,
  );
  brakeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  brakeMesh.frustumCulled = false;
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < n * 2; i++) {
    brakeMesh.setMatrixAt(i, zeroMat);
    brakeMesh.setColorAt(i, col.set('#ff4500'));
  }
  scene.add(brakeMesh);

  // 高速车底钛合金防滑块火花粒子池
  const MAX_SPARKS = 180;
  const sparkMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.045, 0.045, 0.85),
    new THREE.MeshBasicMaterial({ color: '#ffcf66', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    MAX_SPARKS,
  );
  sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparkMesh.frustumCulled = false;
  for (let i = 0; i < MAX_SPARKS; i++) sparkMesh.setMatrixAt(i, zeroMat);
  scene.add(sparkMesh);
  const sparks = Array.from({ length: MAX_SPARKS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.25, dead: true }));
  let sparkHead = 0;

  // 雨天尾流水雾粒子池（惰性创建：晴天/黄昏/夜赛零显存与零 Draw Call 开销）
  const MAX_SPRAYS = 320;
  let sprayMesh = null, sprays = null, sprayHead = 0, sprayActive = false;
  const sprayObj = new THREE.Object3D();
  function ensureSpray() {
    if (sprayMesh) return sprayMesh;
    const p1 = new THREE.PlaneGeometry(1, 1);
    const p2 = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2);
    const p3 = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2);
    const tex = canvasTex(64, 64, (g) => {
      const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(232,240,250,0.85)');
      grad.addColorStop(0.55, 'rgba(218,228,240,0.36)');
      grad.addColorStop(1, 'rgba(210,222,235,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    });
    sprayMesh = new THREE.InstancedMesh(
      mergeGeometries([p1, p2, p3]),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
      MAX_SPRAYS,
    );
    sprayMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sprayMesh.frustumCulled = false;
    for (let i = 0; i < MAX_SPRAYS; i++) sprayMesh.setMatrixAt(i, zeroMat);
    scene.add(sprayMesh);
    sprays = Array.from({ length: MAX_SPRAYS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6, size: 1, dead: true }));
    return sprayMesh;
  }

  const bodyInst = Object.values(inst);
  const cars = [];
  for (let i = 0; i < n; i++) {
    cars.push({
      g: new THREE.Object3D(),
      s: track.total * (i / n) + ((i * 53) % 41) - 20,
      lane: (((i * 13) % 7) - 3) * 0.65,
      v: 72,
      braking: 0,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(0, 0, 1),
      team: roster[i],
    });
  }
  // ── 行车线：按真实弧长等距重采样（2 m），再把“弯中靠内”的偏移和走线本身都平滑，
  // 车头方向取行车线的切线并插值，过弯是连续的圆弧而不是折线 ──
  const N = track.N, M = Math.round(track.total / 2), step = track.total / M;
  const cx = new Float32Array(M), cy = new Float32Array(M), cz = new Float32Array(M), nx = new Float32Array(M), nz = new Float32Array(M), kk = new Float32Array(M);
  for (let m = 0, i = 0; m < M; m++) {
    const s = m * step;
    while (i < N - 1 && track.dist[i + 1] <= s) i++;
    const j = (i + 1) % N, d0 = track.dist[i], d1 = j ? track.dist[j] : track.total, t = (s - d0) / Math.max(1e-6, d1 - d0);
    const a = track.pts[i], b = track.pts[j];
    cx[m] = a.x + (b.x - a.x) * t; cy[m] = a.y + (b.y - a.y) * t; cz[m] = a.z + (b.z - a.z) * t;
    const na = track.nor[i], nb = track.nor[j], L = Math.hypot(na.x + (nb.x - na.x) * t, na.z + (nb.z - na.z) * t) || 1;
    nx[m] = (na.x + (nb.x - na.x) * t) / L; nz[m] = (na.z + (nb.z - na.z) * t) / L;
    kk[m] = track.curv[i] + (track.curv[j] - track.curv[i]) * t;
  }
  const blur = (arr, r, passes = 3) => {
    let a = arr;
    for (let p = 0; p < passes; p++) {
      const o = new Float32Array(M);
      let acc = 0;
      for (let q = -r; q <= r; q++) acc += a[(q + M) % M];
      for (let m = 0; m < M; m++) { o[m] = acc / (2 * r + 1); acc += a[(m + r + 1) % M] - a[(m - r + M) % M]; }
      a = o;
    }
    return a;
  };
  const kS = blur(kk, 6);                                   // ≈ 25 m 窗口
  const off = blur(kS.map((k) => THREE.MathUtils.clamp(k * 600, -4.5, 4.5)), 10); // 内线偏移，平缓进出弯
  const laneK = blur(kS.map((k) => 1 - Math.min(1, Math.abs(k) * 150)), 10);       // 弯中车道收拢
  const rx = new Float32Array(M), rz = new Float32Array(M), lx = new Float32Array(M), lz = new Float32Array(M);
  for (let m = 0; m < M; m++) { rx[m] = cx[m] + nx[m] * off[m]; rz[m] = cz[m] + nz[m] * off[m]; }
  const sx = blur(rx, 2, 2), sz = blur(rz, 2, 2);           // 走线本身再轻微平滑，去掉残余折角
  const tx = new Float32Array(M), ty = new Float32Array(M), tz = new Float32Array(M);
  for (let m = 0; m < M; m++) {
    const a = (m - 1 + M) % M, b = (m + 1) % M, dx = sx[b] - sx[a], dz = sz[b] - sz[a], L = Math.hypot(dx, dz) || 1;
    tx[m] = dx / L; ty[m] = (cy[b] - cy[a]) / L; tz[m] = dz / L; lx[m] = -tz[m]; lz[m] = tx[m];
  }
  // 车道法向与赛道法向同侧
  if (lx[0] * nx[0] + lz[0] * nz[0] < 0) for (let m = 0; m < M; m++) { lx[m] = -lx[m]; lz[m] = -lz[m]; }
  const p = new THREE.Vector3(), fwd = new THREE.Vector3();
  const rearObj = new THREE.Object3D(), brakeObj = new THREE.Object3D(), sparkObj = new THREE.Object3D();
  const brakeLocal = new THREE.Vector3(), sparkVel = new THREE.Vector3();
  let clockT = 0;
  const sample = (s, lane, out, dir) => {
    const f = (((s % track.total) + track.total) % track.total) / step;
    const m = Math.floor(f) % M, n2 = (m + 1) % M, t = f - Math.floor(f);
    const L = lane * (laneK[m] + (laneK[n2] - laneK[m]) * t);
    out.set(sx[m] + (sx[n2] - sx[m]) * t + (lx[m] + (lx[n2] - lx[m]) * t) * L, cy[m] + (cy[n2] - cy[m]) * t + 0.2, sz[m] + (sz[n2] - sz[m]) * t + (lz[m] + (lz[n2] - lz[m]) * t) * L);
    dir.set(tx[m] + (tx[n2] - tx[m]) * t, ty[m] + (ty[n2] - ty[m]) * t, tz[m] + (tz[n2] - tz[m]) * t).normalize();
    return Math.abs(kS[m]);
  };
  sample(0, 0, p, fwd);
  return {
    list: cars,
    update(dt) {
      const stepDt = Math.min(dt, 0.1);
      clockT += stepDt;
      const glowNight = night.value;
      const wet = WEATHER.wet.value;
      const nextCompound = wet > 0.72 ? 'wet' : wet > 0.18 ? 'inter' : 'dry';
      if (nextCompound !== tyreCompound && inst.stripe) {
        tyreCompound = nextCompound;
        const cWet = nextCompound === 'wet' ? '#1a8cff' : '#18b84e';
        for (let i = 0; i < n; i++) inst.stripe.setColorAt(i, col.set(nextCompound === 'dry' ? dryStripes[i] : cWet));
        inst.stripe.instanceColor.needsUpdate = true;
      }
      if (wet > 0.15) ensureSpray();
      if (sprayMesh && (wet > 0.15 || sprayActive)) sprayMesh.visible = true;

      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        // 目标速度看前方 32 m 内最急的弯（雨天过弯适度降速）
        let kMax = 0;
        for (let d = 0; d <= 32; d += 8) kMax = Math.max(kMax, sample(c.s + d, c.lane, p, fwd));
        const v = THREE.MathUtils.lerp(104 - wet * 12, 38 - wet * 7, Math.pow(Math.min(1, kMax / 0.011), 0.72));
        c.v += (v - c.v) * Math.min(1, stepDt * (v < c.v ? 3.8 : 2.2));
        c.braking = THREE.MathUtils.clamp((c.v - v) / 28, 0, 1);
        c.s += c.v * stepDt;
        sample(c.s, c.lane, p, fwd);
        c.pos.copy(p);
        c.dir.copy(fwd);
        c.g.position.copy(p);
        // 车头方向：切线；再做一点时间上的平滑，防止掉帧时跳角
        const yaw = Math.atan2(fwd.x, fwd.z);
        c.yaw = c.yaw === undefined ? yaw : c.yaw + Math.atan2(Math.sin(yaw - c.yaw), Math.cos(yaw - c.yaw)) * Math.min(1, stepDt * 16);
        c.g.rotation.set(-Math.asin(fwd.y), c.yaw, 0, 'YXZ');
        c.g.updateMatrix();
        for (const im of bodyInst) im.setMatrixAt(i, c.g.matrix);

        // ERS 能量回收 / 雨灯高频脉冲
        const ersFlash = c.braking > 0.15 || glowNight > 0.25 || wet > 0.15;
        const pulse = ersFlash ? (Math.sin(clockT * 25 + i * 1.7) > 0 ? 1.45 : 0.45) : 1;
        rearObj.position.copy(c.g.position);
        rearObj.rotation.copy(c.g.rotation);
        rearObj.scale.setScalar(pulse);
        rearObj.updateMatrix();
        rear.setMatrixAt(i, rearObj.matrix);

        // 前轮刹车盘红热
        const bScale = c.braking > 0.12 ? 0.55 + c.braking * 0.65 : 0;
        if (bScale > 0) col.set('#ff3a00').lerp(brakeHot, c.braking);
        for (let side = 0; side < 2; side++) {
          const bi = i * 2 + side;
          if (bScale > 0) {
            brakeLocal.set(side ? -0.80 : 0.80, 0.34, 1.62).applyMatrix4(c.g.matrix);
            brakeObj.position.copy(brakeLocal);
            brakeObj.rotation.copy(c.g.rotation);
            brakeObj.scale.setScalar(bScale);
            brakeObj.updateMatrix();
            brakeMesh.setMatrixAt(bi, brakeObj.matrix);
            brakeMesh.setColorAt(bi, col);
          } else {
            brakeMesh.setMatrixAt(bi, zeroMat);
          }
        }

        // 高速直道随机迸射钛合金车底火花（暴雨天关闭）
        const sparkMult = Math.max(0, 1 - wet * 1.4);
        if (sparkMult > 0 && c.v > 80 && stepDt > 0 && Math.random() < stepDt * (14 + glowNight * 24) * sparkMult) {
          const sp = sparks[sparkHead];
          sparkHead = (sparkHead + 1) % MAX_SPARKS;
          sp.x = p.x - fwd.x * 2.1 + (Math.random() - 0.5) * 0.3;
          sp.y = p.y + 0.08;
          sp.z = p.z - fwd.z * 2.1 + (Math.random() - 0.5) * 0.3;
          sp.vx = -fwd.x * c.v * 0.32 + (Math.random() - 0.5) * 3.5;
          sp.vy = 1.2 + Math.random() * 2.4;
          sp.vz = -fwd.z * c.v * 0.32 + (Math.random() - 0.5) * 3.5;
          sp.maxLife = 0.16 + Math.random() * 0.14;
          sp.life = sp.maxLife;
          sp.dead = false;
        }

        // 雨战车尾“鸡尾”水雾喷溅
        if (sprays && wet > 0.15 && stepDt > 0 && Math.random() < stepDt * wet * (c.v / 95) * 26) {
          const sy = sprays[sprayHead];
          sprayHead = (sprayHead + 1) % MAX_SPRAYS;
          const sideOff = (Math.random() - 0.5) * 1.1;
          sy.x = p.x - fwd.x * 2.55 - fwd.z * sideOff;
          sy.y = p.y + 0.32 + Math.random() * 0.45;
          sy.z = p.z - fwd.z * 2.55 + fwd.x * sideOff;
          sy.vx = -fwd.x * c.v * 0.16 + (Math.random() - 0.5) * 2.4;
          sy.vy = 1.6 + wet * 2.6 + Math.random() * 1.6;
          sy.vz = -fwd.z * c.v * 0.16 + (Math.random() - 0.5) * 2.4;
          sy.maxLife = 0.38 + wet * 0.38;
          sy.life = sy.maxLife;
          sy.size = 0.7 + wet * 0.75;
          sy.dead = false;
        }
      }

      if (stepDt > 0) {
        let sparkDirty = false;
        for (let i = 0; i < MAX_SPARKS; i++) {
          const sp = sparks[i];
          if (sp.dead) continue;
          sparkDirty = true;
          sp.life -= stepDt;
          if (sp.life <= 0) {
            sp.dead = true;
            sparkMesh.setMatrixAt(i, zeroMat);
            continue;
          }
          sp.vy -= 14 * stepDt;
          sp.x += sp.vx * stepDt;
          sp.y += sp.vy * stepDt;
          sp.z += sp.vz * stepDt;
          sparkObj.position.set(sp.x, sp.y, sp.z);
          sparkVel.set(sp.x + sp.vx, sp.y + sp.vy, sp.z + sp.vz);
          sparkObj.lookAt(sparkVel);
          const k = sp.life / sp.maxLife;
          sparkObj.scale.set(k, k, 0.5 + k * 0.9);
          sparkObj.updateMatrix();
          sparkMesh.setMatrixAt(i, sparkObj.matrix);
        }
        if (sparkDirty) sparkMesh.instanceMatrix.needsUpdate = true;

        if (sprayMesh && (wet > 0.15 || sprayActive)) {
          let anyAlive = false;
          let sprayDirty = false;
          for (let i = 0; i < MAX_SPRAYS; i++) {
            const sy = sprays[i];
            if (sy.dead) continue;
            sprayDirty = true;
            sy.life -= stepDt;
            if (sy.life <= 0) {
              sy.dead = true;
              sprayMesh.setMatrixAt(i, zeroMat);
              continue;
            }
            anyAlive = true;
            const age = 1 - sy.life / sy.maxLife;
            sy.vy = Math.max(0.2, sy.vy - 2.2 * stepDt);
            sy.x += sy.vx * stepDt;
            sy.y += sy.vy * stepDt;
            sy.z += sy.vz * stepDt;
            sprayObj.position.set(sy.x, sy.y, sy.z);
            const sc = sy.size * (0.6 + age * 2.1) * Math.min(1, sy.life * 4.5);
            sprayObj.scale.set(sc, sc * 0.85, sc);
            sprayObj.updateMatrix();
            sprayMesh.setMatrixAt(i, sprayObj.matrix);
          }
          sprayActive = anyAlive;
          if (!anyAlive && wet <= 0.15) sprayMesh.visible = false;
          if (sprayDirty) sprayMesh.instanceMatrix.needsUpdate = true;
        }
      }

      for (const im of bodyInst) im.instanceMatrix.needsUpdate = true;
      rear.instanceMatrix.needsUpdate = true;
      brakeMesh.instanceMatrix.needsUpdate = true;
      if (brakeMesh.instanceColor) brakeMesh.instanceColor.needsUpdate = true;
    },
  };
}
