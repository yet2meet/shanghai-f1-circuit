import * as THREE from 'three';

const _toCar = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const GEARS = [0, 26, 36, 47, 58, 69, 80, 92, 112];

function gearFor(v) {
  for (let g = 1; g < GEARS.length - 1; g++) {
    if (v < GEARS[g]) return g;
  }
  return GEARS.length - 1;
}

/**
 * 真实赛车引擎采样循环 + 8 档序列式换挡、多普勒频移、左右立体声飞掠、空气低通与防爆音压限器：
 * 音频资源仅在用户首次点击开启声浪时按需加载（总计 ~116 KB），不点开时零下载、零运行开销。
 */
export function createEngineAudio() {
  let ctx = null;
  let master = null;
  let compressor = null;
  let rainGain = null;
  let rainFilter = null;
  let rainNoise = null;
  let voices = [];
  let loadPromise = null;
  let enabled = false;
  let disposed = false;
  const nearest = [];

  function initContext() {
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    ctx = new AudioCtx();

    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;
    compressor.connect(ctx.destination);

    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(compressor);

    // 雨声底噪（粉噪通过带通滤波，雨天自动平滑混入）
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
    rainNoise = ctx.createBufferSource();
    rainNoise.buffer = buf;
    rainNoise.loop = true;
    rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1400;
    rainFilter.Q.value = 0.7;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainNoise.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);
    rainNoise.start();
    return true;
  }

  function buildVoices(bufMid, bufHigh) {
    if (disposed || !ctx || voices.length) return;
    const hasStereo = typeof ctx.createStereoPanner === 'function';
    voices = Array.from({ length: 3 }, (_, i) => {
      const srcMid = ctx.createBufferSource();
      srcMid.buffer = bufMid;
      srcMid.loop = true;

      const srcHigh = ctx.createBufferSource();
      srcHigh.buffer = bufHigh;
      srcHigh.loop = true;

      const gainMid = ctx.createGain();
      const gainHigh = ctx.createGain();
      gainMid.gain.value = 0.5;
      gainHigh.gain.value = 0.4;

      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'lowpass';
      airFilter.frequency.value = 3600;
      airFilter.Q.value = 0.65;

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 0;

      srcMid.connect(gainMid);
      srcHigh.connect(gainHigh);
      gainMid.connect(airFilter);
      gainHigh.connect(airFilter);

      let panner = null;
      if (hasStereo) {
        panner = ctx.createStereoPanner();
        airFilter.connect(panner);
        panner.connect(voiceGain);
      } else {
        airFilter.connect(voiceGain);
      }
      voiceGain.connect(master);

      srcMid.start(0, (i * 0.21) % Math.max(0.05, bufMid.duration));
      srcHigh.start(0, (i * 0.19) % Math.max(0.05, bufHigh.duration));

      return {
        srcMid, srcHigh, gainMid, gainHigh, airFilter, panner, voiceGain,
        lastGear: 4, shiftCut: 0, blip: 0, rpmSmooth: 0.72, carRef: null,
      };
    });
  }

  function ensureSamples() {
    if (voices.length || !ctx) return loadPromise;
    if (!loadPromise) {
      const fetchDecode = async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        const raw = await res.arrayBuffer();
        return ctx.decodeAudioData(raw);
      };
      loadPromise = Promise.all([
        fetchDecode('./audio/engine-mid.wav'),
        fetchDecode('./audio/engine-high.wav'),
      ]).then(([mid, high]) => {
        buildVoices(mid, high);
      }).catch(() => {
        loadPromise = null;
      });
    }
    return loadPromise;
  }

  function silence() {
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(0, now, 0.05);
    rainGain?.gain.setTargetAtTime(0, now, 0.05);
    for (const v of voices) v.voiceGain.gain.setTargetAtTime(0, now, 0.05);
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
        if (!initContext()) { enabled = false; return false; }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        void ensureSamples();
        master.gain.setTargetAtTime(0.32, ctx.currentTime, 0.08);
      } else {
        silence();
      }
      return enabled;
    },
    toggle() {
      return this.setEnabled(!enabled);
    },
    update(dt, camera, carsList, rainLevel = 0) {
      if (!enabled || !ctx || document.hidden || !camera || !carsList?.length) {
        if (ctx && master && master.gain.value > 0.001) silence();
        return;
      }
      if (ctx.state === 'suspended') return;
      const now = ctx.currentTime;
      const stepDt = Math.min(Math.max(dt, 0), 0.1);
      master.gain.setTargetAtTime(0.32, now, 0.08);
      rainGain?.gain.setTargetAtTime(rainLevel * 0.42, now, 0.15);
      rainFilter?.frequency.setTargetAtTime(1050 + rainLevel * 1050, now, 0.15);

      if (!voices.length) return;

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

      _camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const rpmAlpha = 1 - Math.exp(-stepDt * 18);

      for (let i = 0; i < voices.length; i++) {
        const v = voices[i];
        const entry = nearest[i];
        if (!entry) {
          v.voiceGain.gain.setTargetAtTime(0, now, 0.06);
          v.carRef = null;
          continue;
        }
        const dist = Math.sqrt(entry.d2);
        const att = 1 / (1 + (dist / 42) ** 1.68);
        if (att < 0.003) {
          v.voiceGain.gain.setTargetAtTime(0, now, 0.06);
          continue;
        }

        const c = entry.c;
        const g = gearFor(c.v);
        const lo = GEARS[g - 1], hi = GEARS[g];
        const ratio = THREE.MathUtils.clamp((c.v - lo) / Math.max(1, hi - lo), 0, 1);

        if (v.carRef !== c) {
          v.carRef = c;
          v.lastGear = g;
          v.shiftCut = 0;
          v.blip = 0;
        } else if (g !== v.lastGear) {
          if (g > v.lastGear) v.shiftCut = 0.055;
          else if (c.braking > 0.12) v.blip = 0.11;
          v.lastGear = g;
        }
        v.shiftCut = Math.max(0, v.shiftCut - stepDt);
        v.blip = Math.max(0, v.blip - stepDt);

        const rpmTarget = THREE.MathUtils.clamp(
          0.56 + ratio * 0.44 + (v.blip > 0 ? 0.14 * (v.blip / 0.11) : 0),
          0.45,
          1.05,
        );
        v.rpmSmooth += (rpmTarget - v.rpmSmooth) * rpmAlpha;

        _toCar.subVectors(c.pos, camera.position);
        const len = _toCar.length() || 1;
        const vRad = (_toCar.dot(c.dir) / len) * c.v;
        const doppler = THREE.MathUtils.clamp(343 / (343 + vRad), 0.78, 1.28);

        const midRate = (1.85 + v.rpmSmooth * 2.10) * doppler;
        const highRate = (2.55 + v.rpmSmooth * 2.95) * doppler;
        v.srcMid.playbackRate.setTargetAtTime(midRate, now, 0.035);
        v.srcHigh.playbackRate.setTargetAtTime(highRate, now, 0.035);

        const highMix = THREE.MathUtils.clamp((v.rpmSmooth - 0.52) / 0.48, 0, 1) * (1 - c.braking * 0.35);
        v.gainMid.gain.setTargetAtTime(0.62 - highMix * 0.24, now, 0.04);
        v.gainHigh.gain.setTargetAtTime(0.28 + highMix * 0.62, now, 0.04);

        const nearFrac = THREE.MathUtils.clamp(1 - dist / 240, 0, 1);
        const cutoff = THREE.MathUtils.lerp(750, 9200, Math.pow(nearFrac, 1.35)) * (1 - c.braking * 0.22);
        v.airFilter.frequency.setTargetAtTime(cutoff, now, 0.05);

        if (v.panner) {
          const pan = THREE.MathUtils.clamp((_toCar.dot(_camRight) / len) * 0.82, -0.82, 0.82);
          v.panner.pan.setTargetAtTime(pan, now, 0.04);
        }

        const cut = v.shiftCut > 0 ? 0.42 : 1.0;
        const level = att * (i === 0 ? 0.85 : 0.55) * cut;
        v.voiceGain.gain.setTargetAtTime(level, now, 0.035);
      }
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      try { rainNoise?.stop(); } catch {}
      try { rainNoise?.disconnect(); } catch {}
      for (const v of voices) {
        try { v.srcMid.stop(); } catch {}
        try { v.srcHigh.stop(); } catch {}
        try { v.srcMid.disconnect(); } catch {}
        try { v.srcHigh.disconnect(); } catch {}
      }
      if (ctx) {
        try { ctx.close(); } catch {}
        ctx = null;
      }
      voices = [];
      loadPromise = null;
    },
  };
}
