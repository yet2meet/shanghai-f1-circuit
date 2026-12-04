import * as THREE from 'three';

const _toCar = new THREE.Vector3();

/**
 * Web Audio 合成 V6 混动涡轮声浪（零外部音频文件，默认静音由用户手动开启）：
 * 取距当前镜头最近的 3 辆赛车，按距离衰减并计算径向速度实现真实多普勒频移。
 */
export function createEngineAudio() {
  let ctx = null;
  let master = null;
  let rainGain = null;
  let rainFilter = null;
  let voices = [];
  let enabled = false;
  let nearest = [];

  function init() {
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // 合成雨声底噪（循环白/粉噪通过带通滤波，雨天启用声浪时平滑混入）
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      ch[i] = (b0 + b1 + b2 + white * 0.18) * 0.25;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1400;
    rainFilter.Q.value = 0.7;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    noise.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);
    noise.start();

    voices = Array.from({ length: 3 }, () => {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      oscA.type = 'sawtooth';
      oscB.type = 'triangle';
      oscA.frequency.value = 160;
      oscB.frequency.value = 320;

      filter.type = 'bandpass';
      filter.frequency.value = 520;
      filter.Q.value = 2.6;

      gain.gain.value = 0;
      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(gain);
      gain.connect(master);

      oscA.start();
      oscB.start();
      return { oscA, oscB, filter, gain };
    });
    return true;
  }

  function silence() {
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(0, now, 0.05);
    rainGain?.gain.setTargetAtTime(0, now, 0.05);
    for (const v of voices) v.gain.gain.setTargetAtTime(0, now, 0.05);
  }

  const onVisibility = () => {
    if (!ctx) return;
    if (document.hidden || !enabled) silence();
  };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    isEnabled: () => enabled,
    setEnabled(on) {
      enabled = Boolean(on);
      if (enabled) {
        if (!init()) { enabled = false; return false; }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        master.gain.setTargetAtTime(0.22, ctx.currentTime, 0.08);
      } else {
        silence();
      }
      return enabled;
    },
    toggle() {
      return this.setEnabled(!enabled);
    },
    update(dt, camera, carsList, rainLevel = 0) {
      if (!enabled || !ctx || document.hidden || !carsList?.length) {
        if (ctx && master && master.gain.value > 0.001) silence();
        return;
      }
      if (ctx.state === 'suspended') return;
      const now = ctx.currentTime;
      rainGain?.gain.setTargetAtTime(rainLevel * 0.42, now, 0.15);
      rainFilter?.frequency.setTargetAtTime(1050 + rainLevel * 1050, now, 0.15);
      nearest.length = 0;
      for (let i = 0; i < carsList.length; i++) {
        const c = carsList[i];
        const d2 = camera.position.distanceToSquared(c.pos);
        if (nearest.length < 3) {
          nearest.push({ c, d2 });
          nearest.sort((a, b) => a.d2 - b.d2);
        } else if (d2 < nearest[2].d2) {
          nearest[2] = { c, d2 };
          nearest.sort((a, b) => a.d2 - b.d2);
        }
      }

      master.gain.setTargetAtTime(0.22, now, 0.08);
      for (let i = 0; i < voices.length; i++) {
        const voice = voices[i];
        const entry = nearest[i];
        if (!entry) {
          voice.gain.gain.setTargetAtTime(0, now, 0.06);
          continue;
        }
        const dist = Math.sqrt(entry.d2);
        const att = 1 / (1 + (dist / 44) ** 1.72);
        if (att < 0.004) {
          voice.gain.gain.setTargetAtTime(0, now, 0.06);
          continue;
        }
        const c = entry.c;
        _toCar.subVectors(c.pos, camera.position);
        const len = _toCar.length() || 1;
        const vRad = (_toCar.dot(c.dir) / len) * c.v;
        const doppler = THREE.MathUtils.clamp(343 / (343 + vRad), 0.72, 1.38);
        const rpmT = THREE.MathUtils.clamp((c.v - 35) / 72, 0, 1);
        const baseHz = THREE.MathUtils.lerp(135, 310, rpmT) * doppler;

        voice.oscA.frequency.setTargetAtTime(baseHz, now, 0.04);
        voice.oscB.frequency.setTargetAtTime(baseHz * 2.0, now, 0.04);
        voice.filter.frequency.setTargetAtTime(baseHz * 2.8 + (1 - c.braking) * 440, now, 0.04);
        voice.gain.gain.setTargetAtTime(att * (i === 0 ? 1 : 0.65), now, 0.04);
      }
    },
    dispose() {
      document.removeEventListener('visibilitychange', onVisibility);
      if (ctx) {
        try { ctx.close(); } catch {}
        ctx = null;
      }
      voices = [];
    },
  };
}
