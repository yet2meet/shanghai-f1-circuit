import * as THREE from 'three';
import { V, makePath, ribbon, wall, smooth, std, canvasTex, floodlit } from './util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { asGround } from './osm.js';
import { groundDetail } from './textures.js';

export const HW = 7.5; // 上海赛道半宽（真实路面宽约 13–15 m）；其他赛道由档案的 hw 指定

/**
 * 生成赛道。cfg（由各赛道档案提供）：
 *   points   赛道中心线 [[x, n], …]（闭合）
 *   pit      维修通道折线 [[x, n], …]；赛道右侧靠近它的一段不设护墙
 *   hw       赛道半宽（米）
 *   runoff   true = 弯道外侧有草坪与砂石缓冲区（专用赛道）；false = 街道赛，护墙紧贴路面
 *   ads      护墙标识带：[[背景色, 文字色, 文字], …]
 *   kerbCurv 弯道路肩的曲率阈值
 *   setTrackHeights(points) 在横向宽度采样后设置渲染用标高
 *   finishAsphalt(material, path, uvMetres) 材质生成后的赛道专用设置
 *   skipEdgeLine(i, side, track) 按采样点和侧别省略赛道白边线
 *   skipPitSideKerb(i, track) 额外清除维修通道一侧的路肩
 */
export function buildTrack(scene, cfg) {
  const { points: TRACK_POINTS, pit: OSM_PIT, hw = 7.5, runoff = true, ads, kerbCurv = 0.005, pitSide = 'right' } = cfg;
  const pitLeft = pitSide === 'left'; // 维修通道在行驶方向的左侧还是右侧（上海在右，滨海湾在左）
  const HW = hw;
  const WG = cfg.wallGap ?? (runoff ? 6 : 1.7); // 护墙离路面边缘的距离
  const source = TRACK_POINTS.map(([x, n, y]) => V(x, n, y));
  const curve = new THREE.CatmullRomCurve3(source, true, 'centripetal');
  const N = 1600;
  curve.arcLengthDivisions = 20000; // 默认 200 段对 5.4 km 太粗，会让采样点间距从 0.2 m 到 14 m 不等
  const pts = curve.getSpacedPoints(N);
  pts.pop();
  if (cfg.elevationSmoothing) {
    const raw = pts.map(p => p.y);
    const heights = smooth(smooth(raw, cfg.elevationSmoothing), cfg.elevationSmoothing);
    pts.forEach((p, i) => { p.y = heights[i]; });
  }
  const widths = cfg.halfWidth ? smooth(pts.map(p => cfg.halfWidth(p, source)), 6) : null;
  cfg.setTrackHeights?.(pts);
  const path = makePath(pts, true);
  const widthAt = i => widths?.[i] ?? HW;

  // 有符号曲率（负 = 右弯）
  const raw = new Float32Array(N);
  const ds = path.total / N;
  for (let i = 0; i < N; i++) {
    const a = path.tan[(i - 1 + N) % N], b = path.tan[(i + 1) % N];
    const cr = a.z * b.x - a.x * b.z;
    raw[i] = Math.asin(THREE.MathUtils.clamp(cr, -1, 1)) / (2 * ds);
  }
  const curv = smooth(raw, 6);

  // 缓冲区（砂石）宽度：只在弯道外侧
  const gl = new Float32Array(N), gr = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const k = curv[i];
    const w = runoff ? THREE.MathUtils.clamp((Math.abs(k) - 0.0045) * 3200, 0, 28) : 0;
    if (k < 0) gl[i] = w; else gr[i] = w;
  }
  const gwL = smooth(gl, 22), gwR = smooth(gr, 22);
  if (cfg.runoffScale !== undefined) for (const buffer of [gwL, gwR]) {
    for (let i = 0; i < N; i++) buffer[i] *= cfg.runoffScale;
  }

  // 维修区一侧（大直道东侧）不设护墙
  // 维修区一侧：离真实维修通道 24 m 以内的右侧不设护墙（维修墙由 venue.js 单独生成）
  const pitPts = (OSM_PIT || []).map(([x, n]) => [x, -n]);
  const nearPit = new Uint8Array(N);
  const kerbPit = new Uint8Array(N); // 维修区一侧的路肩会压到维修通道路面（维修区出口并线段）
  const _pitD = (x, z) => {
    let bd = Infinity;
    if (pitPts.length < 2) return bd;
    for (let m = 0; m < pitPts.length - 1; m++) {
      const [ax, az] = pitPts[m], [bx, bz] = pitPts[m + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const tt = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      bd = Math.min(bd, Math.hypot(x - ax - dx * tt, z - az - dz * tt));
    }
    return bd;
  };
  for (let k = 0; k < N; k++) {
    const P = pts[k], n = path.nor[k];
    if (_pitD(P.x, P.z) < 24) nearPit[k] = 1;
    const ps = pitLeft ? 1 : -1;
    if (_pitD(P.x + n.x * ps * (widthAt(k) + 1), P.z + n.z * ps * (widthAt(k) + 1)) < 7.5) kerbPit[k] = 1;
  }
  const pitZone = (k) => nearPit[k] === 1;

  const track = {
    path, pts, tan: path.tan, nor: path.nor, dist: path.dist, total: path.total, N, curv, gwL, gwR, pitZone, pitLeft, hw: HW, widthAt,
    nearest(x, z) {
      let best = 0, bd = Infinity;
      for (let i = 0; i < N; i++) {
        const dx = pts[i].x - x, dz = pts[i].z - z, d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    },
    distTo(x, z, step = 4) {
      let bd = Infinity;
      for (let i = 0; i < N; i += step) {
        const dx = pts[i].x - x, dz = pts[i].z - z, d = dx * dx + dz * dz;
        if (d < bd) bd = d;
      }
      return Math.sqrt(bd);
    },
  };

  const g = new THREE.Group();
  g.name = 'track';
  cfg.prepareGround?.(track);
  const skipScenery = i => Boolean(cfg.skipScenery?.(i % N, track));
  const off = (side, extra, widths) => i => side * (widthAt(i) + extra + (widths?.[i] ?? 0));

  // 修剪草坪带（夜间被灯光照亮）
  const vergeTex = canvasTex(256, 64, (c, w, h) => {
    c.fillStyle = cfg.vergeColor || '#86ba69'; c.fillRect(0, 0, w, h);
    c.fillStyle = cfg.vergeColor || '#92c375'; c.fillRect(0, 0, w / 2, h);
  }, [1, 1]);
  const verge = new THREE.Mesh(
    ribbon(path, { offA: off(1, 13, gwL), offB: off(-1, 13, gwR), y: 0.05, uv: 24, heightAt: cfg.groundHeight, skip: skipScenery }),
    groundDetail(floodlit(new THREE.MeshStandardMaterial({ map: vergeTex, roughness: 1 }), 0.25), 'grass', { size: 3, k: 0.8 })
  );
  if (runoff && !cfg.groundHeight) g.add(asGround(verge, -1.5));
  else { verge.geometry.dispose(); verge.material.map.dispose(); verge.material.dispose(); }

  // 砂石缓冲区
  const gravelMat = cfg.runoffMaterial ??
    groundDetail(std('#dcc189', { roughness: 1 }, 0.3), 'gravel', { size: 2.2, k: 1.0, mk: 0.14 });
  const gravelL = new THREE.Mesh(ribbon(path, { offA: off(1, 3.5, gwL), offB: off(1, 3.5), y: 0.1, heightAt: cfg.groundHeight, skip: skipScenery }), gravelMat);
  const gravelR = new THREE.Mesh(ribbon(path, { offA: off(-1, 3.5), offB: off(-1, 3.5, gwR), y: 0.1, heightAt: cfg.groundHeight, skip: skipScenery }), gravelMat);
  if (runoff) g.add(asGround(gravelL, -1.4), asGround(gravelR, -1.4));

  // 沥青路面
  const asphaltTex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#34363b'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i++) {
      const v = 40 + Math.random() * 35;
      c.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
      c.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
    }
    // 行车线橡胶痕
    const gr2 = c.createLinearGradient(0, 0, 0, h);
    gr2.addColorStop(0.2, 'rgba(0,0,0,0)'); gr2.addColorStop(0.5, 'rgba(0,0,0,0.28)'); gr2.addColorStop(0.8, 'rgba(0,0,0,0)');
    c.fillStyle = gr2; c.fillRect(0, 0, w, h);
  }, [1, 1]);
  const uvMetres = 16;
  const asphalt = new THREE.Mesh(
    ribbon(path, { offA: widthAt, offB: off(-1, 0), y: 0.16, uv: uvMetres }),
    groundDetail(floodlit(new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.92 }), 0.55), 'asphalt', { size: 3, k: 0.7, mk: 0.12 })
  );
  asphalt.name = 'circuit-asphalt';
  cfg.finishAsphalt?.(asphalt.material, path, uvMetres);
  g.add(asGround(asphalt, -1.2));
  if (cfg.groundHeight) asphalt.material.depthWrite = true;

  // 白色边线
  const lineMat = std('#f4f4f4', { roughness: 0.6 }, 0.9);
  for (const side of [1, -1]) {
    const offsets = side > 0 ? { offA: off(1, -0.35), offB: off(1, -0.8) } : { offA: off(-1, -0.8), offB: off(-1, -0.35) };
    if (!cfg.skipEdgeLine) {
      g.add(asGround(new THREE.Mesh(ribbon(path, { ...offsets, y: 0.2 }), lineMat), -1.05));
      continue;
    }
    let start = -1;
    for (let i = 0; i <= N + 1; i++) {
      const draw = i <= N && !cfg.skipEdgeLine(i % N, side, track);
      if (draw && start < 0) start = i;
      if (!draw && start >= 0) {
        if (i - start > 1) g.add(asGround(new THREE.Mesh(ribbon(path, { ...offsets, y: 0.2, from: start, to: i - 1 }), lineMat), -1.05));
        start = -1;
      }
    }
  }

  // 红白路肩。2026 年赛道专项升级“降低路肩高度”（适配 FIA ECAT），这里贴近路面，只比沥青高约 2 cm；
  // 维修区出口并线段的内侧不画路肩，只留白色分隔线。
  const kerbTex = canvasTex(128, 16, (c, w, h) => {
    c.fillStyle = '#f2f2f0'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d42a2a'; c.fillRect(0, 0, w / 2, h);
    // 胎痕与磨损
    for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(20,20,22,${Math.random() * 0.12})`; c.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 6, 1); }
    c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(0, 0, w, 1.5); c.fillRect(0, h - 1.5, w, 1.5);
  }, [1, 1]);
  const kerbMat = floodlit(new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.7 }), 0.9);
  const isKerb = (i) => Math.abs(curv[i]) > kerbCurv;
  let start = 0;
  while (start < N && isKerb(start)) start++;
  for (let k = start; k < start + N; k++) {
    if (!isKerb(k % N)) continue;
    let e = k;
    while (isKerb((e + 1) % N) && e - k < N) e++;
    const a = Math.max(k - 4, start), b = e + 4;
    for (const side of [1, -1]) {
      const offs = side > 0 ? { offA: off(1, 2.2), offB: off(1, -0.2) } : { offA: off(-1, -0.2), offB: off(-1, 2.2) };
      if ((side > 0) !== pitLeft) { // 不是维修区一侧：整段路肩
        g.add(asGround(new THREE.Mesh(ribbon(path, { ...offs, y: 0.18, uv: 5, from: a, to: b, skip: skipScenery }), kerbMat), -1.0));
        continue;
      }
      // 维修区一侧：跳过与维修通道重叠的部分
      const skip = (i) => skipScenery(i) || kerbPit[i % N] || cfg.skipPitSideKerb?.(i % N, track);
      for (let s0 = a; s0 <= b; s0++) {
        if (skip(s0)) continue;
        let s1 = s0;
        while (s1 < b && !skip(s1 + 1)) s1++;
        if (s1 > s0) g.add(asGround(new THREE.Mesh(ribbon(path, { ...offs, y: 0.18, uv: 5, from: s0, to: s1 }), kerbMat), -1.0));
        s0 = s1;
      }
    }
    k = e;
  }

  // 护墙
  // 护墙上的标识带：赛车场名称 + 2026 赛事官方全称（喜力为冠名赞助商）。
  // 各弯道的具体赞助商布置没有可靠公开资料，因此不按弯道摆放品牌，只用已确认的赛事名称。
  const adPanels = ads;
  const adTex = cfg.wallColor ? null : canvasTex(2048, 64, (c, w, h) => {
    const pw = w / adPanels.length;
    adPanels.forEach(([bg, fg, text], k) => {
      c.fillStyle = bg; c.fillRect(k * pw, 0, pw, h);
      c.fillStyle = fg; c.font = 'bold 34px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, k * pw + pw / 2, h / 2 + 2, pw - 30);
    });
  }, [1, 1]);
  const wallMat = std(cfg.wallColor ?? '#ffffff', { map: adTex, roughness: 0.6, side: THREE.DoubleSide }, 0.6);
  const barrierSkip = (i, side) => skipScenery(i) || cfg.skipBarrier?.(i % N, side, track)
    || ((side > 0) === pitLeft && pitZone(i));
  const wl = new THREE.Mesh(wall(path, { off: off(1, WG, gwL), h: 1.3, to: N, skip: i => barrierSkip(i, 1), uv: 64 }), wallMat);
  // 右侧护墙从赛道看过去方向相反，贴图反向，文字才不会镜像
  const wr = new THREE.Mesh(wall(path, { off: off(-1, WG, gwR), h: 1.3, to: N, skip: i => barrierSkip(i, -1), uv: -64 }), wallMat);
  wl.castShadow = wr.castShadow = true;
  g.add(wl, wr);
  // 防护网：菱形金属网纹理（每米 4 格）+ 鹅颈立柱 + 顶部斜向挑檐网
  const meshTex = fenceTexture();
  const fenceMat = new THREE.MeshStandardMaterial({ color: '#c3c9d1', alphaMap: meshTex, transparent: true, side: THREE.DoubleSide, depthWrite: false, metalness: 0.6, roughness: 0.4 });
  const FH = 3.4, armLen = 1.0, armTilt = 0.6;
  const armDx = armLen * Math.cos(armTilt), armDy = armLen * Math.sin(armTilt);
  g.add(new THREE.Mesh(wall(path, { off: off(1, WG + 0.2, gwL), h: FH, y: 1.3, to: N, skip: i => barrierSkip(i, 1), uv: 1 }), fenceMat));
  g.add(new THREE.Mesh(wall(path, { off: off(-1, WG + 0.2, gwR), h: FH, y: 1.3, to: N, skip: i => barrierSkip(i, -1), uv: 1 }), fenceMat));
  g.add(new THREE.Mesh(slantedWall(path, { offBottom: off(1, WG + 0.2, gwL), offTop: off(1, WG + 0.2 - armDx, gwL), yBottom: 1.3 + FH, yTop: 1.26 + FH + armDy, vTop: armLen / FH, to: N, skip: i => barrierSkip(i, 1), uv: 1 }), fenceMat));
  g.add(new THREE.Mesh(slantedWall(path, { offBottom: off(-1, WG + 0.2, gwR), offTop: off(-1, WG + 0.2 - armDx, gwR), yBottom: 1.3 + FH, yTop: 1.26 + FH + armDy, vTop: armLen / FH, to: N, skip: i => barrierSkip(i, -1), uv: 1 }), fenceMat));
  const postSpots = [];
  const step = Math.max(1, Math.round(4 / (path.total / N)));
  for (let k = 0; k < N; k += step) {
    for (const side of [1, -1]) {
      if (barrierSkip(k, side)) continue;
      const lateral = off(side, WG + 0.3, side > 0 ? gwL : gwR)(k);
      postSpots.push(pts[k].x + path.nor[k].x * lateral, pts[k].y, pts[k].z + path.nor[k].z * lateral, Math.atan2(path.tan[k].x, path.tan[k].z) + (side > 0 ? 0 : Math.PI));
    }
  }
  // 立柱带一段向赛道内侧倾斜的顶部（真实防护网的“鹅颈”造型）
  const postGeo = mergeGeometries([
    new THREE.BoxGeometry(0.12, FH + 1.3, 0.12).translate(0, (FH + 1.3) / 2, 0),
    new THREE.BoxGeometry(0.1, 0.1, armLen).rotateX(armTilt).translate(0, FH + 1.26 + armDy / 2, -armDx / 2),
  ]);
  const posts = new THREE.InstancedMesh(postGeo, std('#8d949c', { roughness: 0.4, metalness: 0.7 }, 0.3), postSpots.length / 4);
  const pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), pp = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), upv = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < postSpots.length / 4; i++) {
    pq.setFromAxisAngle(upv, postSpots[i * 4 + 3] + Math.PI / 2);
    posts.setMatrixAt(i, pm.compose(pp.fromArray(postSpots, i * 4), pq, one));
  }
  g.add(posts);
  // 轮胎防护带：缓冲区较宽（弯道外侧）的护墙前，一道包着输送带的轮胎墙（黑红相间）
  const beltTex = canvasTex(256, 32, (c, w, h) => {
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#d61f26' : '#16171a'; c.fillRect((i * w) / 8, 0, w / 8, h); }
    c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(0, 2, w, 2);
  }, [1, 1]);
  const beltMat = floodlit(new THREE.MeshStandardMaterial({ map: beltTex, roughness: 0.8, side: THREE.DoubleSide }), 0.5);
  const beltL = (k) => gwL[k] < 8 || barrierSkip(k, 1), beltR = (k) => gwR[k] < 8 || barrierSkip(k, -1);
  if (runoff) {
    g.add(new THREE.Mesh(wall(path, { off: off(1, WG - 0.8, gwL), h: 1.1, to: N, skip: beltL, uv: 12 }), beltMat));
    g.add(new THREE.Mesh(wall(path, { off: off(-1, WG - 0.8, gwR), h: 1.1, to: N, skip: beltR, uv: 12 }), beltMat));
    const topMat = std('#202226', { roughness: 0.9 }, 0.1);
    g.add(new THREE.Mesh(ribbon(path, { offA: off(1, WG, gwL), offB: off(1, WG - 0.8, gwL), y: 1.1, to: N, skip: skipScenery }), topMat));
  }

  scene.add(g);
  return track;
}

/** 倾斜防护网挑檐（底边与顶边各自独立偏移与高度，随道路起伏） */
function slantedWall(path, { offBottom, offTop, yBottom, yTop, vTop = 1, to = null, skip = null, uv = 1 }) {
  const N = path.N;
  const last = to ?? (path.closed ? N : N - 1);
  const pos = [], uvs = [], idx = [];
  let q = 0, prev = false;
  for (let k = 0; k <= last; k++) {
    const i = k % N;
    if (skip && skip(i)) { prev = false; continue; }
    const p = path.pts[i], n = path.nor[i], ob = offBottom(i), ot = offTop(i);
    pos.push(
      p.x + n.x * ob, p.y + yBottom, p.z + n.z * ob,
      p.x + n.x * ot, p.y + yTop, p.z + n.z * ot,
    );
    const u = path.dist[i] / uv;
    uvs.push(u, 0, u, vTop);
    if (prev) idx.push(q - 2, q - 1, q, q - 1, q + 1, q);
    q += 2; prev = true;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 菱形金属网的透明度贴图：wall({ uv: 1 }) 时 u 以米计，每米 4 格；v 方向覆盖整个网高 */
function fenceTexture() {
  const tex = canvasTex(64, 64, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#fff'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke();
  }, [4, 14]);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}
