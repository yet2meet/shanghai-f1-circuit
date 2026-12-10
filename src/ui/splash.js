// 轻量地球动画：加载页和同页切换共用，显示进度来自 3D 场景的实际准备工作。
import topo from 'world-atlas/land-110m.json';
import { GP_VENUES } from './venues.js';
import { L, t } from '../engine/i18n.js';
import { CIRCUITS, CURRENT } from '../circuits/index.js';

const D2R = Math.PI / 180;

// ── 解码 TopoJSON，把陆地画到一张经纬度贴图上，再采样成点阵 ──
function landRings() {
  const { scale, translate } = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * scale[0] + translate[0], y * scale[1] + translate[1]]; });
  });
  const rings = [];
  for (const geo of topo.objects.land.geometries) {
    const polys = geo.type === 'Polygon' ? [geo.arcs] : geo.arcs;
    for (const poly of polys) for (const ring of poly) {
      const pts = [];
      for (const i of ring) {
        const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
        for (let k = pts.length ? 1 : 0; k < a.length; k++) pts.push(a[k]);
      }
      rings.push(pts);
    }
  }
  return rings;
}
function buildDots() {
  const mw = 720, mh = 360;
  const mc = document.createElement('canvas');
  mc.width = mw; mc.height = mh;
  const m = mc.getContext('2d', { willReadFrequently: true });
  m.fillStyle = '#fff';
  m.beginPath();
  for (const ring of landRings()) {
    ring.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * mw, y = ((90 - lat) / 180) * mh;
      if (i) m.lineTo(x, y); else m.moveTo(x, y);
    });
    m.closePath();
  }
  m.fill('evenodd');
  const img = m.getImageData(0, 0, mw, mh).data;
  const out = [];
  const STEP = 1.55;
  let row = 0;
  for (let lat = -58; lat <= 84; lat += STEP, row++) {
    const n = Math.max(1, Math.round((360 * Math.cos(lat * D2R)) / STEP));
    for (let k = 0; k < n; k++) {
      const lon = -180 + ((k + (row % 2) * 0.5) * 360) / n;
      const px = Math.min(mw - 1, Math.floor(((lon + 180) / 360) * mw)), py = Math.min(mh - 1, Math.floor(((90 - lat) / 180) * mh));
      if (img[(py * mw + px) * 4 + 3] > 120) out.push(lon * D2R, Math.sin(lat * D2R), Math.cos(lat * D2R));
    }
  }
  return new Float32Array(out);
}
let dotsCache = null;
const getDots = () => (dotsCache ||= buildDots()); // 点阵只算一次，切换赛道的过渡动画复用

function run(root, { fromId, toId }) {
  const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const dark = Boolean(CIRCUITS.find((c) => c.id === toId)?.night);
  root.dataset.tone = dark ? 'dark' : 'light';
  const ctx = root.querySelector('canvas').getContext('2d');
  const cv = ctx.canvas;
  const elCity = root.querySelector('.sp-city');
  const elGp = root.querySelector('.sp-gp');
  const elCount = root.querySelector('.sp-count');
  const elBar = root.querySelector('.sp-bar');
  const elStep = root.querySelector('.sp-step');
  const elTop = root.querySelector('.sp-top');
  const elBottom = root.querySelector('.sp-bottom');
  const dots = getDots();
  const buckets = [[], [], []];
  const venues = GP_VENUES.map((v) => ({ ...v, lam: v.lon * D2R, s: Math.sin(v.lat * D2R), c: Math.cos(v.lat * D2R), t0: 0 }));
  const home = venues.find((v) => v.id === toId);
  const origin = venues.find((v) => v.id === fromId);
  const total = venues.length;
  const STEP_MAX = total - 1;
  const S = { lon: origin?.lon ?? 146, lat: origin?.lat ?? 16, zoom: origin ? 27 : 1,
    phase: origin ? 'depart' : 'spin', t: 0, w: 0, h: 0, dpr: 1, cx: 0, cy: 0, baseR: 120, split: false,
    last: null, alpha: origin ? 0 : 1 };
  let turn, raf = 0, done = false, ready = false, shown = 0;
  let previous = performance.now();
  let resolveCover, resolveReveal, resolveClosed;
  const covered = origin ? new Promise((resolve) => { resolveCover = resolve; }) : Promise.resolve();
  const revealed = new Promise((resolve) => { resolveReveal = resolve; });
  const closed = new Promise((resolve) => { resolveClosed = resolve; });

  function resize() {
    S.w = Math.max(1, root.clientWidth || innerWidth);
    S.h = Math.max(1, root.clientHeight || innerHeight);
    S.dpr = Math.min(devicePixelRatio || 1, S.w * S.h > 1_500_000 ? 1.5 : 2);
    cv.width = Math.max(1, Math.round(S.w * S.dpr));
    cv.height = Math.max(1, Math.round(S.h * S.dpr));
    S.split = S.w > S.h && S.h <= 540;
    if (S.split) {
      S.cx = S.w * 0.27;
      S.cy = S.h * 0.48;
      S.baseR = Math.max(48, Math.min(S.w * 0.2, S.h * 0.34));
    } else {
      const topB = elTop ? elTop.getBoundingClientRect().bottom : S.h * 0.2;
      const botT = elBottom ? elBottom.getBoundingClientRect().top : S.h * 0.78;
      const safeTop = topB + 14;
      const safeBot = botT - 18;
      const availH = Math.max(100, safeBot - safeTop);
      S.cx = S.w * 0.5;
      S.cy = safeTop + availH * 0.47;
      S.baseR = Math.max(56, Math.min(S.w * 0.38, availH * 0.4, 212));
    }
  }

  function setCaption(v) {
    elCity.textContent = L(v, 'city');
    elGp.textContent = L(v, 'gp');
    elCity.parentElement.classList.remove('pop');
    void elCity.offsetWidth;
    elCity.parentElement.classList.add('pop');
    S.last = v;
  }

  function setProgress(value) {
    shown = value;
    elCount.textContent = `${value} / ${total}`;
    elBar.setAttribute('aria-valuenow', String(value));
    elBar.firstElementChild.style.transform = `scaleX(${value / total})`;
  }

  function cover() {
    resolveCover?.();
    resolveCover = null;
  }

  function reveal() {
    if (!resolveReveal) return;
    root.classList.add('ready');
    setProgress(total);
    elStep.textContent = t('准备就绪', 'Ready');
    resolveReveal();
    resolveReveal = null;
  }

  function turnHome() {
    const dLon = ((((home.lon - S.lon) % 360) + 540) % 360) - 180;
    const dLat = home.lat - S.lat;
    turn = { elapsed: 0, dur: Math.min(1.05, Math.max(0.5, Math.hypot(dLon, dLat) / 135)),
      lon0: S.lon, lat0: S.lat, dLon, dLat };
    S.phase = 'turn';
  }

  function onVisibility() {
    if (!document.hidden) return;
    if (origin) {
      root.style.opacity = '1';
      cover();
      if (S.phase === 'depart') { S.zoom = 1; turnHome(); }
    }
    if (ready) end();
  }

  function draw(now) {
    const dt = Math.min(0.15, (now - previous) / 1000);
    previous = now;

    if (S.phase === 'depart') {
      if (reducedMotion) {
        S.zoom = 1; S.alpha = 1; root.style.opacity = '1'; cover();
        S.lon = home.lon; S.lat = home.lat; home.t0 = 1; setCaption(home); S.phase = 'wait';
      } else {
        S.t = Math.min(1, S.t + dt / 0.7);
        S.zoom = 1 + Math.pow(1 - S.t, 2.6) * 26;
        S.alpha = Math.min(1, S.t / 0.55);
        root.style.opacity = S.alpha.toFixed(3);
        if (S.alpha === 1) cover();
        if (S.t === 1) turnHome();
      }
    } else if (S.phase === 'spin') {
      if (reducedMotion) {
        if (ready) { S.phase = 'zoom'; S.t = 0; }
      } else if (ready) turnHome();
      else S.lon += 52 * dt;
    } else if (S.phase === 'turn') {
      if (reducedMotion) {
        S.lon = home.lon; S.lat = home.lat; setCaption(home); S.phase = 'wait'; S.t = 0;
      } else {
        turn.elapsed += dt;
        const k = Math.min(1, turn.elapsed / turn.dur);
        const ease = k * k * (3 - 2 * k);
        S.lon = turn.lon0 + turn.dLon * ease;
        S.lat = turn.lat0 + turn.dLat * ease;
        if (k > 0.55 && S.last !== home) setCaption(home);
        if (k === 1) { S.phase = 'wait'; S.t = 0; }
      }
    } else if (S.phase === 'wait') {
      if (ready) { S.phase = 'zoom'; S.t = 0; }
    } else if (S.phase === 'zoom') {
      if (reducedMotion) {
        S.zoom = 1;
        S.t = Math.min(1, S.t + dt / 0.35);
        reveal();
        S.alpha = 1 - S.t;
        root.style.opacity = S.alpha.toFixed(3);
        if (S.t >= 1) return end();
      } else {
        S.t = Math.min(1, S.t + dt / 1.4);
        S.zoom = 1 + Math.pow(S.t, 2.6) * 26;
        if (S.t >= 0.4) reveal();
        S.alpha = 1 - Math.max(0, (S.t - 0.4) / 0.6);
        root.style.opacity = S.alpha.toFixed(3);
        if (S.t >= 1) return end();
      }
    }

    const cw = root.clientWidth || innerWidth, ch = root.clientHeight || innerHeight;
    if (cw !== S.w || ch !== S.h) resize();
    const { w, h, cx, cy } = S;
    ctx.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const R = S.baseR * S.zoom;
    const st = Math.sin(S.lat * D2R), ct = Math.cos(S.lat * D2R), lon0 = S.lon * D2R;

    // 建筑沙盘底影 + 哑光球体
    const shadowA = Math.max(0, 1 - (S.zoom - 1) / 1.8);
    if (shadowA > 0.01) {
      ctx.fillStyle = dark ? `rgba(0,0,0,${(0.46 * shadowA).toFixed(3)})` : `rgba(15,23,42,${(0.09 * shadowA).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy + R + Math.min(20, R * 0.11), R * 0.66, Math.max(6, R * 0.055), 0, 0, 7);
      ctx.fill();
    }
    const g = ctx.createRadialGradient(cx - R * 0.34, cy - R * 0.38, R * 0.06, cx, cy, R);
    if (dark) {
      g.addColorStop(0, '#2d3139'); g.addColorStop(0.62, '#1c1f25'); g.addColorStop(1, '#111318');
    } else {
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.62, '#edf1f6'); g.addColorStop(1, '#cfd9e5');
    }
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.11)'; ctx.lineWidth = 1; ctx.stroke();

    // 陆地点阵（按朝向分三档透明度批量绘制）
    const size = Math.max(1.2, R * 0.0075);
    for (const bucket of buckets) bucket.length = 0;
    for (let i = 0; i < dots.length; i += 3) {
      const l = dots[i] - lon0, s = dots[i + 1], c = dots[i + 2];
      const z1 = c * Math.cos(l), z2 = s * st + z1 * ct;
      if (z2 <= 0.02) continue;
      const x = cx + R * c * Math.sin(l), y = cy - R * (s * ct - z1 * st);
      if (x < -4 || x > w + 4 || y < -4 || y > h + 4) continue;
      (z2 > 0.6 ? buckets[2] : z2 > 0.3 ? buckets[1] : buckets[0]).push(x, y);
    }
    const dotCols = dark
      ? ['rgba(156,163,175,0.24)', 'rgba(180,188,200,0.52)', 'rgba(226,232,240,0.86)']
      : ['rgba(82,96,114,0.22)', 'rgba(82,96,114,0.48)', 'rgba(51,65,85,0.82)'];
    dotCols.forEach((col, k) => {
      ctx.fillStyle = col;
      const b = buckets[k];
      for (let i = 0; i < b.length; i += 2) ctx.fillRect(b[i] - size / 2, b[i + 1] - size / 2, size, size);
    });

    // 分站
    let newest = null;
    const focus = S.phase === 'depart' ? origin : home;
    for (const v of venues) {
      const l = v.lam - lon0;
      const z1 = v.c * Math.cos(l), z2 = v.s * st + z1 * ct;
      // 分站经过画面中线（经度差 12° 以内）时点亮
      const dl = ((((v.lon - S.lon) % 360) + 540) % 360) - 180;
      if (!v.t0 && Math.abs(dl) < 12 && z2 > 0) { v.t0 = now; if (S.phase !== 'zoom' && (!newest || Math.abs(dl) < newest.d)) newest = { v, d: Math.abs(dl) }; }
      if (z2 <= 0.03) continue;
      const x = cx + R * v.c * Math.sin(l), y = cy - R * (v.s * ct - z1 * st);
      const edge = Math.min(1, z2 * 2.2);
      if (!v.t0) {
        ctx.fillStyle = dark ? `rgba(255,255,255,${0.26 * edge})` : `rgba(51,65,85,${0.26 * edge})`;
        ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill();
        continue;
      }
      const age = Math.max(0, (now - v.t0) / 1000);
      const isHome = v === focus && S.phase !== 'spin';
      const col = dark ? '255,69,58' : '217,11,0';
      if (age < 1.3 || isHome) {
        const p = isHome ? (now / 1100) % 1 : age / 1.3;
        ctx.strokeStyle = `rgba(${col},${(1 - p) * (dark ? 0.8 : 0.65) * edge})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 4 + p * 24, 0, 7); ctx.stroke();
      }
      const r = (v === focus ? 5.2 : 3.4) + Math.max(0, 1 - age * 2.5) * 3.5;
      ctx.fillStyle = `rgba(${col},${edge})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      if (v === focus) {
        ctx.strokeStyle = dark ? `rgba(28,31,37,${edge})` : `rgba(255,255,255,${edge})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(255,255,255,${0.95 * edge})`;
      ctx.beginPath(); ctx.arc(x, y, r * 0.36, 0, 7); ctx.fill();
      if (v === S.last && (age < 2.2 || isHome)) {
        const label = L(v, 'city');
        ctx.font = '600 13px -apple-system, "PingFang SC", "Microsoft YaHei UI", sans-serif';
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = dark ? `rgba(12,13,16,${0.75 * edge})` : `rgba(238,242,246,${0.9 * edge})`;
        ctx.strokeText(label, x + 12, y - 9);
        ctx.fillStyle = dark ? `rgba(245,245,247,${edge})` : `rgba(29,29,31,${edge})`;
        ctx.fillText(label, x + 12, y - 9);
      }
    }
    if (newest && S.phase === 'spin') setCaption(newest.v);

    raf = requestAnimationFrame(draw);
  }

  function end() {
    if (done) return;
    done = true;
    if (ready) reveal();
    cancelAnimationFrame(raf);
    removeEventListener('resize', resize);
    removeEventListener('orientationchange', resize);
    visualViewport?.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', onVisibility);
    root.remove();
    resolveClosed();
  }

  addEventListener('resize', resize);
  addEventListener('orientationchange', resize);
  visualViewport?.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVisibility);
  resize();
  elBar.setAttribute('aria-valuemax', String(total));
  setProgress(0);
  if (origin) {
    root.style.opacity = '0';
    for (const v of venues) v.t0 = 1;
    setCaption(origin);
  } else if (reducedMotion && home) {
    S.lon = home.lon; S.lat = home.lat; home.t0 = 1;
    setCaption(home);
  }
  if (document.hidden) onVisibility();
  draw(performance.now());

  return {
    covered,
    closed,
    progress(value, label) {
      if (ready || done) return;
      const next = Math.min(STEP_MAX, Math.floor(value * total + 1e-6));
      if (next > shown) setProgress(next);
      if (label) elStep.textContent = label;
    },
    finish() {
      ready = true;
      if (document.hidden) end();
      return revealed;
    },
    fail(message) {
      elStep.textContent = message;
      root.classList.add('failed');
      cancelAnimationFrame(raf);
    },
    dismiss: end,
  };
}

export function startSplash() {
  return run(document.getElementById('splash'), { toId: CURRENT });
}

export function startTransition(fromId, target) {
  const root = document.createElement('div');
  root.id = 'splash';
  root.innerHTML = `<canvas></canvas>
    <div class="sp-top"><div class="brand-mark" role="img" aria-label="Formula 1"><span></span></div>
      <h1>${t(...target.dict.brandName)}</h1><p>${t(...target.dict.splashSub)}</p></div>
    <div class="sp-bottom"><div class="sp-venue"><b class="sp-city">&nbsp;</b><span class="sp-gp">&nbsp;</span></div>
      <div class="sp-meta"><span class="sp-step">${t('正在前往', 'Heading to')} ${L(target, 'city')}</span><span class="sp-count"></span></div>
      <div class="sp-bar" role="progressbar" aria-label="${t('加载进度', 'Loading progress')}"><i></i></div>
      <div class="sp-credit">© 2026 yet2meet</div></div>`;
  document.body.appendChild(root);
  return run(root, { fromId, toId: target.id });
}
