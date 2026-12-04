import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TEAMS } from './teams.js';
import { std } from './util.js';

const CODES = {
  mclaren: 'MCL', mercedes: 'MER', redbull: 'RBR', ferrari: 'FER',
  williams: 'WIL', racingbulls: 'RB', astonmartin: 'AST', haas: 'HAA',
  audi: 'AUD', alpine: 'ALP', cadillac: 'CAD', sauber: 'SAU',
};

function drawBoard(ctx, cw, ch, title, carsList, trackTotal, elapsedSec) {
  const w = 512, h = 288;
  ctx.save();
  ctx.scale(cw / w, ch / h);
  ctx.fillStyle = '#0c1017';
  ctx.fillRect(0, 0, w, h);

  // 顶部 F1 赛事实时直播条
  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, 0, w, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(`F1 LIVE · ${title.toUpperCase()}`, 14, 21);

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(Math.floor(elapsedSec % 60)).padStart(2, '0');
  ctx.font = '600 16px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`LAP ${Math.floor(elapsedSec / 85) + 1} · ${mm}:${ss}`, w - 14, 21);

  if (!carsList?.length) { ctx.restore(); return; }
  const ordered = [...carsList].sort((a, b) => (b.s % trackTotal) - (a.s % trackTotal));
  const leadS = ordered[0].s % trackTotal;
  const rows = Math.min(8, ordered.length);
  const rowH = (h - 52) / 8;

  for (let i = 0; i < rows; i++) {
    const car = ordered[i];
    const y = 46 + i * rowH;
    ctx.fillStyle = i % 2 ? '#121824' : '#171f2d';
    ctx.fillRect(10, y, w - 20, rowH - 3);

    // 排名
    ctx.fillStyle = i < 3 ? '#f3f4f6' : '#9ca3af';
    ctx.font = '700 16px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(String(i + 1), 36, y + rowH * 0.5);

    // 车队识别色条
    ctx.fillStyle = car.team?.color || TEAMS[i % TEAMS.length].color;
    ctx.fillRect(46, y + 4, 6, rowH - 11);

    // 三字母缩写
    const code = CODES[car.team?.id] || (car.team?.name || 'F1').slice(0, 3).toUpperCase();
    ctx.fillStyle = '#f9fafb';
    ctx.font = '700 17px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(code, 62, y + rowH * 0.5);

    // 车速与间隔
    const kmh = Math.round((car.v || 60) * 3.6);
    ctx.fillStyle = '#93c5fd';
    ctx.font = '600 14px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${kmh} KM/H`, w - 135, y + rowH * 0.5);

    const ds = (leadS - (car.s % trackTotal) + trackTotal) % trackTotal;
    const gap = i === 0 ? 'INT' : `+${(ds / 72).toFixed(1)}s`;
    ctx.fillStyle = i === 0 ? '#fbbf24' : '#d1d5db';
    ctx.fillText(gap, w - 22, y + rowH * 0.5);
  }
  ctx.restore();
}

/**
 * 在各赛道主要看台对侧自动立起赛场实时排名 LED 大屏幕（共用 1 张动态 Canvas 纹理，每 1.5s 刷新一次）。
 */
export function buildTrackScreens(scene, track, stands, { name = 'F1', groundAt = null } = {}) {
  const placed = [];
  const sorted = [...(stands || [])]
    .filter((s) => s.center)
    .sort((a, b) => ((b.L || (b.radius || 30) * 2) - (a.L || (a.radius || 30) * 2)));

  for (const s of sorted) {
    if (placed.length >= 7) break;
    const i = track.nearest(s.center.x, s.center.z);
    if (track.pitZone(i) || track.pts[i].y > 1.5) continue;
    const dot = (s.center.x - track.pts[i].x) * track.nor[i].x + (s.center.z - track.pts[i].z) * track.nor[i].z;
    const standSide = dot >= 0 ? 1 : -1;
    const side = -standSide;
    const gw = side > 0 ? track.gwL[i] : track.gwR[i];
    const lat = track.widthAt(i) + gw + 8.5;
    const px = track.pts[i].x + track.nor[i].x * side * lat;
    const pz = track.pts[i].z + track.nor[i].z * side * lat;

    // 避开其他看台占地区域以及过于靠近的屏幕
    const insideStand = sorted.some((st) => {
      const r = (st.radius ?? (st.L ?? 60) * 0.5) + 9;
      return (st.center.x - px) ** 2 + (st.center.z - pz) ** 2 < r * r;
    });
    if (insideStand) continue;
    if (placed.some((p) => (p.x - px) ** 2 + (p.z - pz) ** 2 < 240 * 240)) continue;

    const py = groundAt ? groundAt(px, pz) : track.pts[i].y;
    const yaw = Math.atan2(s.center.x - px, s.center.z - pz);
    placed.push({ x: px, y: py, z: pz, yaw });
  }

  if (!placed.length) return { update() {} };

  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 216;
  const ctx = canvas.getContext('2d');
  drawBoard(ctx, 384, 216, name, null, track.total, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const darkMetal = std('#1c2026', { roughness: 0.55, metalness: 0.65 }, 0.25);
  const screenMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: '#ffffff',
    emissiveIntensity: 0.95,
    roughness: 0.35,
  });

  const frameGeos = [];
  const screenGeos = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  const legGeo = new THREE.BoxGeometry(0.45, 7.4, 0.45);
  const boxGeo = new THREE.BoxGeometry(11.6, 6.4, 0.52);
  const faceGeo = new THREE.PlaneGeometry(11.0, 5.8);

  for (const sc of placed) {
    q.setFromAxisAngle(up, sc.yaw);
    m.compose(p.set(sc.x, sc.y, sc.z), q, one);
    for (const lx of [-3.4, 3.4]) {
      frameGeos.push(legGeo.clone().translate(lx, 3.7, -0.05).applyMatrix4(m));
    }
    frameGeos.push(boxGeo.clone().translate(0, 7.6, 0).applyMatrix4(m));
    screenGeos.push(faceGeo.clone().translate(0, 7.6, 0.275).applyMatrix4(m));
  }

  const group = new THREE.Group();
  group.name = 'track-screens';
  const frameMesh = new THREE.Mesh(mergeGeometries(frameGeos), darkMetal);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  const faceMesh = new THREE.Mesh(mergeGeometries(screenGeos), screenMat);
  group.add(frameMesh, faceMesh);
  scene.add(group);

  let timer = 0;
  let elapsed = 0;
  let initialized = false;
  return {
    update(dt, carsList) {
      elapsed += dt;
      timer += dt;
      if (initialized && timer < 1.5) return;
      if (!carsList?.length) return;
      timer = 0;
      initialized = true;
      drawBoard(ctx, 384, 216, name, carsList, track.total, elapsed);
      tex.needsUpdate = true;
    },
  };
}
