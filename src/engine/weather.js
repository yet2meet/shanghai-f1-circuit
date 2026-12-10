import * as THREE from 'three';

/** 全局共享天气 uniforms（路面湿滑积水、涟漪、3D 雨幕与音效共用） */
export const WEATHER = {
  wet: { value: 0 },       // 0 = 干地, 0.55 = 小雨, 1.0 = 暴雨
  rain: { value: 0 },      // 0 = 无雨, 0.45 = 小雨, 1.0 = 暴雨
  time: { value: 0 },      // 雨滴涟漪与下落循环时钟
  lightning: { value: 0 }, // 0..1 暴雨天际偶发微弱闪电
};

export const WEATHER_MODES = ['day', 'rain', 'storm', 'dusk', 'night'];

export const WEATHER_PRESETS = {
  day:   { phase: 0,   overcast: 0,    wet: 0,    rain: 0,    lights: 0,    exposure: 1.00, darkUI: false, envKey: 'day',      fogNear: 5200, fogFar: 14000, sunMult: 1.00, hemiMult: 1.00, cloudAmt: 0.34 },
  rain:  { phase: 0,   overcast: 0.72, wet: 0.55, rain: 0.45, lights: 0.16, exposure: 0.98, darkUI: false, envKey: 'overcast', fogNear: 1500, fogFar: 6400,  sunMult: 0.28, hemiMult: 1.65, cloudAmt: 0.88 },
  storm: { phase: 0,   overcast: 1.00, wet: 1.00, rain: 1.00, lights: 0.44, exposure: 0.94, darkUI: true,  envKey: 'storm',    fogNear: 580,  fogFar: 3200,  sunMult: 0.14, hemiMult: 1.25, cloudAmt: 0.96 },
  dusk:  { phase: 0.5, overcast: 0,    wet: 0,    rain: 0,    lights: 0.28, exposure: 1.06, darkUI: false, envKey: 'dusk',     fogNear: 4200, fogFar: 12000, sunMult: 1.00, hemiMult: 1.00, cloudAmt: 0.46 },
  night: { phase: 1.0, overcast: 0,    wet: 0,    rain: 0,    lights: 1.00, exposure: 1.12, darkUI: true,  envKey: 'night',    fogNear: 4200, fogFar: 12000, sunMult: 1.00, hemiMult: 1.00, cloudAmt: 0.16 },
};

export const WEATHER_ICONS = {
  day: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M7 15a4 4 0 0 1-.4-7.9A5.5 5.5 0 0 1 17.3 8a3.6 3.6 0 0 1 .2 7H7Z"/><path d="M9.5 18l-1 2.5M14.5 18l-1 2.5"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M6.8 14.5a3.8 3.8 0 0 1-.4-7.5A5.3 5.3 0 0 1 17 7.8a3.4 3.4 0 0 1 .2 6.7"/><path d="M12.6 12.2 9.8 17h3l-1.4 4.2 3.8-5.4h-2.8l1.2-3.6"/></svg>',
  dusk: '<svg viewBox="0 0 24 24"><path d="M12 3v3M5.6 7.6l2.1 2.1M18.4 7.6l-2.1 2.1M7 15a5 5 0 0 1 10 0M3 18h18M7 21h10"/></svg>',
  night: '<svg viewBox="0 0 24 24"><path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z"/></svg>',
};

const NUM_KEYS = ['phase', 'overcast', 'wet', 'rain', 'lights', 'exposure', 'fogNear', 'fogFar', 'sunMult', 'hemiMult', 'cloudAmt'];

export function applyWeatherInstant(mode = 'day') {
  const p = WEATHER_PRESETS[mode] || WEATHER_PRESETS.day;
  WEATHER.wet.value = p.wet;
  WEATHER.rain.value = p.rain;
  WEATHER.lightning.value = 0;
  return p;
}

export function createWeatherState(initialMode = 'day') {
  let mode = WEATHER_PRESETS[initialMode] ? initialMode : 'day';
  let target = WEATHER_PRESETS[mode];
  const current = { ...target };
  let transitioning = false;
  let flashCooldown = 5 + Math.random() * 6;
  let flashTimer = 0;

  const syncUniforms = () => {
    WEATHER.wet.value = current.wet;
    WEATHER.rain.value = current.rain;
  };
  syncUniforms();

  return {
    get mode() { return mode; },
    get current() { return current; },
    get target() { return target; },
    get transitioning() { return transitioning; },
    setMode(nextMode, instant = false) {
      if (!WEATHER_PRESETS[nextMode]) return mode;
      mode = nextMode;
      target = WEATHER_PRESETS[mode];
      if (instant) {
        Object.assign(current, target);
        transitioning = false;
        if (current.rain < 0.78) WEATHER.lightning.value = 0;
        syncUniforms();
      } else {
        transitioning = true;
      }
      return mode;
    },
    step(dt) {
      WEATHER.time.value += dt;
      let changed = false;
      if (transitioning) {
        const alpha = 1 - Math.exp(-Math.min(dt, 0.1) * 3.1);
        let done = true;
        for (const k of NUM_KEYS) {
          const diff = target[k] - current[k];
          if (Math.abs(diff) > 1e-3) {
            current[k] += diff * alpha;
            done = false;
          } else {
            current[k] = target[k];
          }
        }
        current.darkUI = target.darkUI;
        current.envKey = target.envKey;
        if (done) transitioning = false;
        syncUniforms();
        changed = true;
      }

      // 暴雨下偶发远天微弱闪电（双闪后迅速衰减，不刺眼）
      let flash = 0;
      if (current.rain > 0.78) {
        if (flashTimer > 0) {
          flashTimer = Math.max(0, flashTimer - dt);
          const p = 1 - flashTimer / 0.28;
          flash = (Math.exp(-Math.pow((p - 0.18) * 14, 2)) + 0.72 * Math.exp(-Math.pow((p - 0.52) * 14, 2))) * 0.55;
        } else {
          flashCooldown -= dt;
          if (flashCooldown <= 0) {
            flashTimer = 0.28;
            flashCooldown = 7 + Math.random() * 9;
          }
        }
      } else {
        flashTimer = 0;
      }
      if (Math.abs(WEATHER.lightning.value - flash) > 1e-4) {
        WEATHER.lightning.value = flash;
        changed = true;
      }
      return { state: current, changed };
    },
  };
}

const RAIN_VERT = `
attribute vec3 aOrigin;
attribute float aSeed;
attribute float aEnd;
uniform vec3 uAnchor;
uniform float uTime;
uniform float uRain;
uniform float uStreakScale;
varying float vEnd;
varying float vAlpha;

void main() {
  float rainCut = smoothstep(0.0, 0.95, uRain) * 0.96 + 0.04;
  if (aSeed > rainCut) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    vEnd = aEnd;
    return;
  }
  vec3 box = vec3(120.0, 72.0, 120.0);
  float speed = mix(24.0, 42.0, uRain);
  vec3 fall = vec3(mix(1.8, 7.2, uRain), -speed, mix(1.0, 4.2, uRain));
  vec3 pos = aOrigin + fall * uTime;
  vec3 rel = mod(pos - (uAnchor - box * 0.5), box) - box * 0.5;
  vec3 world = uAnchor + rel;
  if (world.y < 0.05) world.y += box.y;

  float len = mix(1.25, 2.65, uRain) * uStreakScale;
  vec3 dir = normalize(vec3(fall.x / speed, -1.0, fall.z / speed));
  world += dir * (aEnd * len);

  // 边界渐隐，防止雨盒边缘突然裁切
  float edge = 1.0 - smoothstep(0.68, 1.0, max(abs(rel.x) / (box.x * 0.5), abs(rel.z) / (box.z * 0.5)));
  vAlpha = edge * mix(0.32, 0.58, uRain);
  vEnd = aEnd;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
}`;

const RAIN_FRAG = `
varying float vEnd;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.005) discard;
  float grad = mix(0.25, 0.95, vEnd);
  gl_FragColor = vec4(0.84, 0.90, 0.98, vAlpha * grad);
}`;

/** 懒创建 1 Draw Call 的 3D 雨幕；干地与夜赛不分配显存、每帧零开销 */
export function createRainCurtain(scene) {
  let mesh = null;
  const uAnchor = { value: new THREE.Vector3() };
  const uStreakScale = { value: 1 };
  const dir = new THREE.Vector3();

  function ensure() {
    if (mesh) return mesh;
    const COUNT = 2400;
    const origins = new Float32Array(COUNT * 2 * 3);
    const seeds = new Float32Array(COUNT * 2);
    const ends = new Float32Array(COUNT * 2);
    const posAttr = new Float32Array(COUNT * 2 * 3);
    for (let i = 0; i < COUNT; i++) {
      const ox = Math.random() * 120;
      const oy = Math.random() * 72;
      const oz = Math.random() * 120;
      const s = Math.random();
      for (let e = 0; e < 2; e++) {
        const k = i * 2 + e;
        origins[k * 3] = ox; origins[k * 3 + 1] = oy; origins[k * 3 + 2] = oz;
        seeds[k] = s;
        ends[k] = e;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posAttr, 3));
    geo.setAttribute('aOrigin', new THREE.BufferAttribute(origins, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uAnchor, uTime: WEATHER.time, uRain: WEATHER.rain, uStreakScale },
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      transparent: true,
      depthWrite: false,
    });
    mesh = new THREE.LineSegments(geo, mat);
    mesh.name = 'weather-rain-curtain';
    mesh.frustumCulled = false;
    mesh.renderOrder = 50;
    scene.add(mesh);
    return mesh;
  }

  return {
    update(camera, target) {
      const rain = WEATHER.rain.value;
      if (rain <= 0.015) {
        if (mesh) mesh.visible = false;
        return;
      }
      const m = ensure();
      m.visible = true;
      dir.subVectors(target, camera.position);
      const dist = dir.length() || 1;
      dir.divideScalar(dist);
      const ahead = Math.min(28, dist * 0.4);
      uAnchor.value.copy(camera.position).addScaledVector(dir, ahead);
      uAnchor.value.y = Math.max(4, Math.min(camera.position.y, 64));
      uStreakScale.value = THREE.MathUtils.clamp(1 + Math.max(0, dist - 220) * 0.0018, 1, 2.2);
    },
    dispose() {
      if (!mesh) return;
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.removeFromParent();
      mesh = null;
    },
  };
}
