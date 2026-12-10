import { MathUtils } from 'three';
import { t as tr, L } from '../engine/i18n.js';

export function mountMinimap(el, { track, stands, turns: turnsOnTrack, north, config: MM, startLine, mainColor, onSelectStand, signal }) {
  const toMM = MM.orient === 'north-up' ? (x, z) => [x, z] : (x, z) => [z, -x];
  const arrowDeg = (u, v) => (Math.atan2(u, -v) * 180) / Math.PI; // 把“朝上”的图形转到小地图上的方向 (u, v)
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const grow = (p, r = 0) => { const [u, v] = toMM(p.x, p.z); x0 = Math.min(x0, u - r); x1 = Math.max(x1, u + r); z0 = Math.min(z0, v - r); z1 = Math.max(z1, v + r); };
  track.pts.forEach((p) => grow(p));
  stands.forEach((s) => grow(s.center, 60));
  const pad = 50;
  x0 -= pad; z0 -= pad; x1 += pad; z1 += pad;
  let d = '';
  for (let i = 0; i < track.N; i += 3) { const [u, v] = toMM(track.pts[i].x, track.pts[i].z); d += (i ? 'L' : 'M') + u.toFixed(0) + ' ' + v.toFixed(0); }
  const turns = turnsOnTrack.map(([n, x, y]) => {
    // 弯号放在赛道外侧
    const i = track.nearest(x, -y), k = track.curv[i] < 0 ? 1 : -1;
    const [u, v] = toMM(track.pts[i].x + track.nor[i].x * MM.turnOffset * k, track.pts[i].z + track.nor[i].z * MM.turnOffset * k);
    return `<text class="mm-turn" x="${u.toFixed(0)}" y="${(v + 14).toFixed(0)}">${n}</text>`;
  }).join('');
  const mmText = (code) => {
    const i = code.indexOf(' ');
    if (i > 0) return `<text class="mm-stack"><tspan x="0" y="-4">${code.slice(0, i)}</tspan><tspan x="0" y="26">${code.slice(i + 1)}</tspan></text>`;
    if (code.length >= 3) return `<text class="mm-sm" y="12">${code}</text>`;
    return `<text y="17">${code}</text>`;
  };
  const standMarkup = stands.map((s) => { const [u, v] = toMM(s.center.x, s.center.z); return `<g class="mm-stand" data-id="${s.spec.id}" transform="translate(${u.toFixed(0)} ${v.toFixed(0)})">
      <title>${L(s.spec, 'name')}</title><circle class="mm-ring" r="62"/><circle r="46" fill="${mainColor(s.spec)}"/>${mmText(s.spec.code)}</g>`; }).join('');
  const [nu, nv] = toMM(north[0], -north[1]);
  const mmW = x1 - x0, mmH = z1 - z0;
  el.style.setProperty('--mm-ratio', (mmW / mmH).toFixed(4));
  el.innerHTML = `<svg viewBox="${x0} ${z0} ${mmW} ${mmH}" style="aspect-ratio:${mmW.toFixed(1)}/${mmH.toFixed(1)}" role="img" aria-label="${tr('赛道小地图', 'Track map')}">
    <path class="mm-track-o" d="${d}Z"/><path class="mm-track" d="${d}Z"/>
    ${startLine ?? MM.startLine ?? ''}
    ${turns}${standMarkup}
    <g id="mmCam"><g transform="scale(${MM.coneScale || 1})"><path d="M0 0 L-70 -150 A165 165 0 0 1 70 -150 Z"/><circle r="20"/></g></g>
  </svg><span class="mm-n" style="--north:${arrowDeg(nu, nv).toFixed(0)}deg">N</span>`;
  const syncMinimapClear = () => {
    const h = el.offsetHeight;
    document.documentElement.style.setProperty('--mm-clear', `${h ? h + 36 : 276}px`);
  };
  syncMinimapClear();
  requestAnimationFrame(syncMinimapClear);
  addEventListener('resize', syncMinimapClear, { signal });
  el.addEventListener('click', (e) => {
    const g = e.target.closest('.mm-stand');
    if (g) onSelectStand(g.dataset.id);
  }, { signal });
  const cam = el.querySelector('#mmCam');
  const marks = [...el.querySelectorAll('.mm-stand')];
  function update(t, c) {
    const [u, v] = toMM(t.x, t.z);
    const x = MathUtils.clamp(u, x0 + 30, x1 - 30), z = MathUtils.clamp(v, z0 + 30, z1 - 30);
    const [du, dv] = toMM(t.x - c.x, t.z - c.z);
    const a = arrowDeg(du, dv);
    cam.setAttribute('transform', `translate(${x.toFixed(0)} ${z.toFixed(0)}) rotate(${a.toFixed(1)})`);
  }

  return {
    update,
    highlight(standId) {
      marks.forEach((g) => g.classList.toggle('on', standId === g.dataset.id));
    },
  };
}
