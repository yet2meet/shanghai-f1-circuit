import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex, floodlit, std } from './util.js';

function digiFlagTexture(bgColor, dotColor) {
  return canvasTex(64, 64, (c, w, h) => {
    c.fillStyle = bgColor;
    c.fillRect(0, 0, w, h);
    c.fillStyle = dotColor;
    for (let gx = 8; gx <= 56; gx += 12) {
      for (let gy = 8; gy <= 56; gy += 12) {
        c.beginPath();
        c.arc(gx, gy, 3.4, 0, Math.PI * 2);
        c.fill();
      }
    }
  });
}

function brakingBoardTexture(dist) {
  return canvasTex(128, 96, (c, w, h) => {
    c.fillStyle = '#f4f5f7';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#e10600';
    c.fillRect(0, 0, w, 12);
    c.strokeStyle = '#111827';
    c.lineWidth = 4;
    c.strokeRect(2, 2, w - 4, h - 4);
    c.fillStyle = '#111827';
    c.font = '800 54px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(dist), w / 2, h / 2 + 6);
  });
}

/**
 * 全赛道通用赛道侧设施：
 *   1. FIA 电子旗语灯板（绿灯常态 / 局部区段定期黄灯闪烁）
 *   2. 重刹弯 150 / 100 / 50 m 刹车距离牌（上海站已自建刹车牌，可通过 skipBrakingBoards 跳过）
 */
export function buildTrackside(scene, track, { skipBrakingBoards = false, groundAt = null } = {}) {
  const group = new THREE.Group();
  group.name = 'trackside-furniture';

  const steel = std('#6d747d', { roughness: 0.45, metalness: 0.6 }, 0.25);
  const dark = std('#1a1d24', { roughness: 0.8 }, 0.12);

  // ── 1. FIA 电子旗语灯板（沿赛道约每 210 m 设一座） ──
  const N = track.N;
  const ds = track.total / N;
  const flagInterval = Math.max(8, Math.round(210 / ds));
  const flagPanels = [];

  const postGeos = [];
  const greenFaces = [];
  const postBaseGeo = new THREE.BoxGeometry(0.11, 2.6, 0.11).translate(0, 1.3, 0);
  const headBaseGeo = new THREE.BoxGeometry(1.26, 0.86, 0.16).translate(0, 2.75, 0);
  const faceBaseGeo = new THREE.PlaneGeometry(1.12, 0.72).translate(0, 2.75, 0.085);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  for (let k = 10, idx = 0; k < N - 10; k += flagInterval, idx++) {
    if (track.pts[k].y > 1.2) continue;
    const preferred = idx % 2 === 0 ? 1 : -1;
    let side = preferred;
    if ((side > 0) === track.pitLeft && track.pitZone(k)) side = -preferred;
    if ((side > 0) === track.pitLeft && track.pitZone(k)) continue;

    const gw = side > 0 ? track.gwL[k] : track.gwR[k];
    const lat = track.widthAt(k) + gw + 3.1;
    const px = track.pts[k].x + track.nor[k].x * side * lat;
    const pz = track.pts[k].z + track.nor[k].z * side * lat;
    const py = groundAt ? groundAt(px, pz) : track.pts[k].y;
    const yaw = Math.atan2(track.tan[k].x, track.tan[k].z) + Math.PI;

    q.setFromAxisAngle(up, yaw);
    m.compose(p.set(px, py, pz), q, one);
    postGeos.push(postBaseGeo.clone().applyMatrix4(m));
    postGeos.push(headBaseGeo.clone().applyMatrix4(m));
    greenFaces.push(faceBaseGeo.clone().applyMatrix4(m));
    flagPanels.push({ x: px, y: py, z: pz, yaw });
  }

  let yellowMesh = null;
  if (flagPanels.length) {
    const greenTex = digiFlagTexture('#052e16', '#22c55e');
    const greenMat = new THREE.MeshStandardMaterial({
      map: greenTex,
      emissiveMap: greenTex,
      emissive: '#ffffff',
      emissiveIntensity: 1.1,
      roughness: 0.35,
    });
    const yellowTex = digiFlagTexture('#3b2504', '#facc15');
    const yellowMat = new THREE.MeshStandardMaterial({
      map: yellowTex,
      emissiveMap: yellowTex,
      emissive: '#ffffff',
      emissiveIntensity: 1.45,
      roughness: 0.35,
    });

    const flagStruct = new THREE.Mesh(mergeGeometries(postGeos), dark);
    flagStruct.castShadow = true;
    const greenMesh = new THREE.Mesh(mergeGeometries(greenFaces), greenMat);
    yellowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 0.72), yellowMat);
    yellowMesh.visible = false;
    group.add(flagStruct, greenMesh, yellowMesh);
  }

  // ── 2. 刹车距离牌：150 / 100 / 50 m（自动识别重刹急弯入弯前外侧） ──
  if (!skipBrakingBoards) {
    const win = Math.max(2, Math.round(14 / ds));
    const minGap = Math.round(260 / ds);
    const peaks = [];
    for (let k = 0; k < N; k++) {
      const val = Math.abs(track.curv[k]);
      if (val < 0.0082) continue;
      let isMax = true;
      for (let d = -win; d <= win; d++) {
        if (Math.abs(track.curv[(k + d + N) % N]) > val) { isMax = false; break; }
      }
      if (!isMax) continue;
      if (peaks.length && Math.abs(k - peaks[peaks.length - 1]) < minGap) {
        if (val > Math.abs(track.curv[peaks[peaks.length - 1]])) peaks[peaks.length - 1] = k;
      } else {
        peaks.push(k);
      }
    }
    const chosen = peaks
      .sort((a, b) => Math.abs(track.curv[b]) - Math.abs(track.curv[a]))
      .slice(0, 6);

    const boardPostGeos = [];
    const boardBackGeos = [];
    const distBuckets = { 150: [], 100: [], 50: [] };
    const bPostBase = new THREE.BoxGeometry(0.11, 1.35, 0.11).translate(0, 0.675, 0);
    const bBackBase = new THREE.BoxGeometry(1.28, 0.92, 0.09).translate(0, 1.50, 0);
    const bFaceBase = new THREE.PlaneGeometry(1.24, 0.88).translate(0, 1.50, 0.055);

    for (const apex of chosen) {
      let entry = apex;
      for (let k = 0; k < 100; k++) {
        const j = (apex - k + N) % N;
        if (Math.abs(track.curv[j]) < 0.0032) { entry = j; break; }
      }
      const dir = Math.sign(track.curv[apex]) || 1; // >0 左弯 → 外侧在 -dir
      const side = -dir;
      for (const dMeters of [150, 100, 50]) {
        const j = (entry - Math.round(dMeters / ds) + N) % N;
        if (track.pts[j].y > 1.2) continue;
        if ((side > 0) === track.pitLeft && track.pitZone(j)) continue;
        const off = side * (track.widthAt(j) + 3.0);
        const px = track.pts[j].x + track.nor[j].x * off;
        const pz = track.pts[j].z + track.nor[j].z * off;
        const py = groundAt ? groundAt(px, pz) : track.pts[j].y;
        const yaw = Math.atan2(track.tan[j].x, track.tan[j].z) + Math.PI;
        q.setFromAxisAngle(up, yaw);
        m.compose(p.set(px, py, pz), q, one);
        boardPostGeos.push(bPostBase.clone().applyMatrix4(m));
        boardBackGeos.push(bBackBase.clone().applyMatrix4(m));
        distBuckets[dMeters].push(bFaceBase.clone().applyMatrix4(m));
      }
    }

    if (boardPostGeos.length) {
      const postsMesh = new THREE.Mesh(mergeGeometries(boardPostGeos), steel);
      postsMesh.castShadow = true;
      const backsMesh = new THREE.Mesh(mergeGeometries(boardBackGeos), dark);
      backsMesh.castShadow = true;
      group.add(postsMesh, backsMesh);
      for (const dMeters of [150, 100, 50]) {
        const list = distBuckets[dMeters];
        if (!list.length) continue;
        const mat = floodlit(new THREE.MeshStandardMaterial({
          map: brakingBoardTexture(dMeters),
          roughness: 0.48,
        }), 0.72);
        group.add(new THREE.Mesh(mergeGeometries(list), mat));
      }
    }
  }

  scene.add(group);

  let timer = 0;
  let activeSector = 0;
  return {
    update(dt) {
      if (!yellowMesh || !flagPanels.length) return;
      timer += dt;
      const cycle = timer % 24;
      const cautionOn = cycle < 5;
      if (!cautionOn) {
        if (yellowMesh.visible) {
          yellowMesh.visible = false;
          activeSector = (activeSector + 1) % flagPanels.length;
        }
        return;
      }
      const flash = Math.sin(timer * 14) > 0;
      yellowMesh.visible = flash;
      if (flash) {
        const fp = flagPanels[activeSector];
        yellowMesh.rotation.set(0, fp.yaw, 0);
        const fz = Math.cos(fp.yaw) * 0.092;
        const fx = Math.sin(fp.yaw) * 0.092;
        yellowMesh.position.set(fp.x + fx, fp.y + 2.75, fp.z + fz);
      }
    },
  };
}
