// The sky, the time of day and the weather: one procedural sky dome, and everything that has to follow it
// (sunlight, haze, reflections, the water, city lights, rain and snow).
import * as THREE from 'three';

export type WeatherName = 'clear' | 'cloudy' | 'overcast' | 'rain' | 'fog' | 'snow';

interface Weather {
  coverage: number; // how much of the sky is cloud
  dark: number; // how heavy the clouds are
  fog: number; // haze density
  sun: number; // how much sunlight gets through
  rain: number;
  snow: number;
  wind: number;
}

const WEATHER: Record<WeatherName, Weather> = {
  clear: { coverage: 0.3, dark: 0.1, fog: 0.0006, sun: 1, rain: 0, snow: 0, wind: 0.6 },
  cloudy: { coverage: 0.5, dark: 0.3, fog: 0.0008, sun: 0.85, rain: 0, snow: 0, wind: 1 },
  overcast: { coverage: 0.95, dark: 0.55, fog: 0.0012, sun: 0.28, rain: 0, snow: 0, wind: 1.2 },
  rain: { coverage: 1, dark: 0.85, fog: 0.002, sun: 0.14, rain: 1, snow: 0, wind: 2.2 },
  fog: { coverage: 0.75, dark: 0.25, fog: 0.0045, sun: 0.3, rain: 0, snow: 0, wind: 0.3 },
  snow: { coverage: 1, dark: 0.4, fog: 0.0024, sun: 0.32, rain: 0, snow: 1, wind: 0.8 },
};

/** The order the weather takes when left to itself. */
const CYCLE: WeatherName[] = ['clear', 'cloudy', 'overcast', 'rain', 'cloudy', 'clear', 'fog', 'cloudy', 'snow', 'overcast'];
const SPELL = 38; // seconds each one lasts

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec2 uDrift;
uniform float uCoverage;
uniform float uStars;
uniform float uFlash;
uniform float uMist;
uniform float uHazeBand;
varying vec3 vDir;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
float cloudField(vec2 p) {
  return fbm(p * 0.55 + uDrift) * 0.65 + fbm(p * 1.7 - uDrift * 1.6 + 5.0) * 0.4;
}

void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.42));

  float sd = max(dot(d, uSun), 0.0);
  col += uGlow * pow(sd, 5.0) * pow(1.0 - h, 4.0);
  col += uSunColor * (pow(sd, 400.0) * 1.2 + pow(sd, 30.0) * 0.1);

  // stars and the moon
  vec2 sp = d.xz / (abs(d.y) + 0.35) * 420.0;
  float star = step(0.9975, hash(floor(sp))) * smoothstep(0.45, 0.05, length(fract(sp) - 0.5)) * smoothstep(0.03, 0.3, d.y);
  col += vec3(star) * uStars * (0.4 + 0.6 * hash(floor(sp) + 3.0));
  float md = max(dot(d, -uSun), 0.0);
  vec3 discs = vec3(0.85, 0.9, 1.0) * smoothstep(0.99975, 0.9999, md) * uStars * 1.6;
  discs += uSunColor * smoothstep(0.99965, 0.9998, sd) * 22.0;

  // clouds, on a flat ceiling overhead
  float alpha = 0.0;
  vec3 cloud = vec3(0.0);
  if (d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.1);
    float n = cloudField(p);
    float threshold = mix(0.8, 0.2, uCoverage);
    float thick = clamp((n - threshold) / 0.42, 0.0, 1.0);
    float towardsSun = clamp((cloudField(p + uSun.xz * 0.3) - threshold) / 0.42, 0.0, 1.0);
    cloud = mix(uCloudLit, uCloudShade, clamp(thick * 0.55 + towardsSun * 0.6, 0.0, 1.0));
    cloud += uSunColor * pow(sd, 10.0) * (1.0 - thick) * 0.5;
    alpha = smoothstep(0.0, 0.22, thick) * smoothstep(0.0, 0.14, d.y);
  }
  col += discs * (1.0 - alpha);
  col = mix(col, cloud, alpha);
  col += uFlash * vec3(0.75, 0.8, 1.0) * (0.25 + alpha);

  // everything melts into haze at the horizon
  col = mix(col, uHorizon, max(pow(1.0 - h, uHazeBand), uMist * 0.92));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FALL_VERTEX = /* glsl */ `
uniform vec3 uCam;
uniform vec3 uVel;
uniform float uTime;
uniform float uSize;
uniform float uHeight;
uniform float uLen;
uniform float uPoint;
uniform float uSway;
attribute float tail;
void main() {
  vec3 p = position * vec3(uSize, uHeight, uSize) + uVel * uTime;
  p.x += sin(uTime * 0.9 + position.y * 40.0) * uSway;
  p.z += cos(uTime * 0.7 + position.x * 40.0) * uSway;
  p.xz = uCam.xz + mod(p.xz - uCam.xz + uSize * 0.5, uSize) - uSize * 0.5;
  p.y = uCam.y + mod(p.y - uCam.y + uHeight * 0.4, uHeight) - uHeight * 0.4;
  p -= normalize(uVel) * tail * uLen;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPoint / max(-mv.z, 1.0);
}`;

const FALL_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uRound;
void main() {
  float a = uAlpha;
  if (uRound > 0.5) {
    float r = length(gl_PointCoord - 0.5);
    a *= smoothstep(0.5, 0.15, r);
  }
  gl_FragColor = vec4(uColor, a);
}`;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface AtmosphereParts {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.Camera;
  sun: THREE.DirectionalLight;
  target: THREE.Vector3;
  water: Record<string, THREE.IUniform>;
  /** Materials whose `emissiveIntensity` follows the dark: windows, floodlit things. */
  lamps: THREE.MeshStandardMaterial[];
  floodlights: THREE.SpotLight[];
  /** The visible shafts of the floodlights: brighter the darker and the hazier it is. */
  beams: THREE.MeshBasicMaterial[];
}

export class Atmosphere {
  /** Hours, 0 to 24. */
  hour = 15.5;
  clockRunning = true;
  /** 'auto' lets the weather take its own course. */
  weather: WeatherName | 'auto' = 'auto';
  /** No haze at all, for the view from above. */
  hazeOff = false;

  readonly sunDirection = new THREE.Vector3();
  private now: Weather = { ...WEATHER.clear };
  private cycleTime = 0;
  private drift = new THREE.Vector2();
  private flash = 0;
  private nextFlash = 6;
  private envTimer = 0;
  private envTarget: THREE.WebGLRenderTarget | null = null;

  private readonly dome: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly envScene = new THREE.Scene();
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly rain: THREE.LineSegments;
  private readonly snow: THREE.Points;
  private readonly fog = new THREE.FogExp2(0xbfc7cc, 0.0009);
  private readonly flashLight = new THREE.AmbientLight(0xcfd8ff, 0);

  constructor(private parts: AtmosphereParts) {
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uSun: { value: this.sunDirection },
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uCloudLit: { value: new THREE.Color() },
        uCloudShade: { value: new THREE.Color() },
        uDrift: { value: this.drift },
        uCoverage: { value: 0.2 },
        uStars: { value: 0 },
        uFlash: { value: 0 },
        uMist: { value: 0 },
        uHazeBand: { value: 12 },
      },
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), this.skyMat);
    this.dome.renderOrder = -1000;
    this.dome.frustumCulled = false;
    parts.scene.add(this.dome, this.flashLight);
    parts.scene.fog = this.fog;

    // A second, small dome only for baking the reflections that the bronze and the glass pick up.
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), this.skyMat));
    this.pmrem = new THREE.PMREMGenerator(parts.renderer);

    this.rain = this.makeRain();
    this.snow = this.makeSnow();
    parts.scene.add(this.rain, this.snow);
    this.update(0, 0);
  }

  private fallMaterial(extra: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: FALL_VERTEX,
      fragmentShader: FALL_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uVel: { value: new THREE.Vector3(0, -1, 0) },
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        ...extra,
      },
    });
  }

  private makeRain(): THREE.LineSegments {
    const count = 7000;
    const pos = new Float32Array(count * 6);
    const tail = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = Math.random();
      const y = Math.random();
      const z = Math.random();
      pos.set([x, y, z, x, y, z], i * 6);
      tail[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    const rain = new THREE.LineSegments(
      geo,
      this.fallMaterial({
        uSize: { value: 170 },
        uHeight: { value: 90 },
        uLen: { value: 2.6 },
        uPoint: { value: 0 },
        uSway: { value: 0 },
        uRound: { value: 0 },
        uColor: { value: new THREE.Color(0.72, 0.78, 0.88) },
      }),
    );
    rain.frustumCulled = false;
    return rain;
  }

  private makeSnow(): THREE.Points {
    const count = 6000;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = Math.random();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('tail', new THREE.BufferAttribute(new Float32Array(count), 1));
    const snow = new THREE.Points(
      geo,
      this.fallMaterial({
        uSize: { value: 190 },
        uHeight: { value: 90 },
        uLen: { value: 0 },
        uPoint: { value: 260 },
        uSway: { value: 1.2 },
        uRound: { value: 1 },
        uColor: { value: new THREE.Color(1, 1, 1) },
      }),
    );
    snow.frustumCulled = false;
    return snow;
  }

  /** Jumps straight to the chosen weather, without the slow change. */
  settle(): void {
    this.now = { ...WEATHER[this.weatherNow] };
  }

  /** What the weather is, or is turning into. */
  get weatherNow(): WeatherName {
    if (this.weather !== 'auto') return this.weather;
    return CYCLE[Math.floor(this.cycleTime / SPELL) % CYCLE.length] ?? 'clear';
  }

  update(dt: number, t: number): void {
    const { parts } = this;

    // --- the clock: the night goes by faster than the day
    const sinE = (hour: number): number => Math.cos(((hour - 12) / 24) * Math.PI * 2) * 0.62 - 0.08;
    if (this.clockRunning) this.hour = (this.hour + (dt / 300) * 24 * (sinE(this.hour) < -0.12 ? 3 : 1)) % 24;
    const s = sinE(this.hour);
    const azimuth = THREE.MathUtils.degToRad(180 + (this.hour - 12) * 13.5);
    const cosE = Math.sqrt(Math.max(0, 1 - s * s));
    this.sunDirection.set(Math.sin(azimuth) * cosE, s, -Math.cos(azimuth) * cosE);

    // --- the weather drifts towards its target
    this.cycleTime += dt;
    const goal = WEATHER[this.weatherNow];
    const k = 1 - Math.exp(-dt / 5);
    for (const key of Object.keys(goal) as (keyof Weather)[]) this.now[key] += (goal[key] - this.now[key]) * k;
    const w = this.now;
    this.drift.x += dt * 0.012 * w.wind;
    this.drift.y += dt * 0.005 * w.wind;

    // --- colours of the sky
    const aboveNight = smooth(-0.25, 0, s);
    const day = smooth(0, 0.3, s);
    const dusk = aboveNight * (1 - day);
    const night = 1 - aboveNight;
    const mix3 = (n: number[], d: number[], y: number[]): THREE.Color =>
      new THREE.Color(
        (n[0] ?? 0) * night + (d[0] ?? 0) * dusk + (y[0] ?? 0) * day,
        (n[1] ?? 0) * night + (d[1] ?? 0) * dusk + (y[1] ?? 0) * day,
        (n[2] ?? 0) * night + (d[2] ?? 0) * dusk + (y[2] ?? 0) * day,
      );
    const zenith = mix3([0.008, 0.012, 0.03], [0.1, 0.15, 0.36], [0.1, 0.27, 0.7]);
    const horizon = mix3([0.03, 0.04, 0.07], [0.85, 0.5, 0.32], [0.5, 0.68, 0.92]);
    const overcast = smooth(0.55, 1, w.coverage);
    const grey = (c: THREE.Color): void => {
      const lum = (c.r + c.g + c.b) / 3;
      c.lerp(new THREE.Color(lum, lum * 1.01, lum * 1.04), overcast * 0.9).multiplyScalar(1 - overcast * (0.25 + 0.35 * w.dark));
    };
    grey(zenith);
    grey(horizon);
    const mist = smooth(0.002, 0.0045, w.fog);
    zenith.lerp(horizon, mist * 0.8);

    const low = smooth(0.02, 0.35, s);
    const sunTint = new THREE.Color(1, 0.5, 0.22).lerp(new THREE.Color(1, 0.96, 0.9), low);
    const daylight = smooth(-0.04, 0.1, s);
    const sunShown = sunTint.clone().multiplyScalar(daylight * (1 - overcast * 0.9));
    const glow = new THREE.Color(1, 0.45, 0.2).multiplyScalar(dusk * 1.3 * (1 - overcast)).add(sunTint.clone().multiplyScalar(day * 0.12));
    const cloudLit = new THREE.Color(0.035, 0.04, 0.06)
      .lerp(new THREE.Color(1, 1, 1).lerp(sunTint, 0.55 * (1 - low)), smooth(-0.1, 0.15, s))
      .multiplyScalar(1 - w.dark * 0.45);
    const cloudShade = cloudLit.clone().multiplyScalar(0.8 - w.dark * 0.5).lerp(zenith, 0.12);

    // --- lightning, in the rain
    this.flash *= Math.exp(-dt * 9);
    if (w.rain > 0.7) {
      this.nextFlash -= dt;
      if (this.nextFlash < 0) {
        this.flash = 1;
        this.nextFlash = Math.random() < 0.35 ? 0.18 : 5 + Math.random() * 9;
      }
    }
    this.flashLight.intensity = this.flash * 2.5;

    const u = this.skyMat.uniforms as Record<string, THREE.IUniform>;
    (u.uZenith?.value as THREE.Color).copy(zenith);
    (u.uHorizon?.value as THREE.Color).copy(horizon);
    (u.uSunColor?.value as THREE.Color).copy(sunShown);
    (u.uGlow?.value as THREE.Color).copy(glow);
    (u.uCloudLit?.value as THREE.Color).copy(cloudLit);
    (u.uCloudShade?.value as THREE.Color).copy(cloudShade);
    if (u.uCoverage) u.uCoverage.value = w.coverage;
    if (u.uStars) u.uStars.value = night * (1 - mist);
    if (u.uFlash) u.uFlash.value = this.flash;
    if (u.uMist) u.uMist.value = mist;
    if (u.uHazeBand) u.uHazeBand.value = Math.min(14, Math.max(3, 0.012 / w.fog));
    this.dome.position.copy(parts.camera.position);

    // --- light: the sun by day, the moon by night
    const moonUp = s < -0.02;
    const from = this.sunDirection.clone();
    if (moonUp) from.negate();
    if (from.y < 0.06) from.setY(0.06).normalize();
    parts.sun.position.copy(parts.target).addScaledVector(from, 200);
    if (moonUp) {
      parts.sun.color.setRGB(0.55, 0.65, 1);
      parts.sun.intensity = 0.3 * night * (1 - overcast * 0.8);
    } else {
      parts.sun.color.copy(sunTint);
      parts.sun.intensity = 3.4 * daylight * w.sun;
    }

    // --- haze
    this.fog.color.copy(horizon);
    this.fog.density = this.hazeOff ? 0 : w.fog;

    // --- water
    const water = parts.water;
    (water.sunDirection?.value as THREE.Vector3 | undefined)?.copy(from);
    (water.sunColor?.value as THREE.Color | undefined)?.copy(moonUp ? new THREE.Color(0.2, 0.24, 0.35) : sunShown);
    (water.waterColor?.value as THREE.Color | undefined)?.setRGB(0.06, 0.19, 0.22).multiplyScalar(0.25 + 0.75 * day * (1 - overcast * 0.5));
    if (water.distortionScale) water.distortionScale.value = 2.2 + w.wind * 1.4;
    if (water.time) water.time.value += dt * (0.4 + w.wind * 0.25);

    // --- lights come on as it gets dark
    const dark = Math.max(1 - smooth(-0.05, 0.18, s), overcast * w.dark * 0.45);
    for (const m of parts.lamps) m.emissiveIntensity = dark * (m.userData.glow as number);
    for (const f of parts.floodlights) f.intensity = dark * (f.userData.glow as number);
    for (const b of parts.beams) b.opacity = dark * (0.05 + Math.min(0.2, w.fog * 45));

    // --- rain and snow
    const fall = (obj: THREE.LineSegments | THREE.Points, amount: number, vel: [number, number, number], alpha: number): void => {
      obj.visible = amount > 0.02;
      const fu = (obj.material as THREE.ShaderMaterial).uniforms as Record<string, THREE.IUniform>;
      (fu.uCam?.value as THREE.Vector3).copy(parts.camera.position);
      (fu.uVel?.value as THREE.Vector3).set(...vel);
      if (fu.uTime) fu.uTime.value = t;
      if (fu.uAlpha) fu.uAlpha.value = amount * alpha * (0.45 + 0.55 * Math.max(day, 0.35) + this.flash);
    };
    fall(this.rain, w.rain, [9, -62, 4], 0.42);
    fall(this.snow, w.snow, [2.5, -7, 1.2], 0.9);

    // --- reflections: rebake from the sky now and then
    this.envTimer -= dt;
    if (this.envTimer <= 0) {
      this.envTimer = 0.6;
      const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
      parts.scene.environment = next.texture;
      this.envTarget?.dispose();
      this.envTarget = next;
    }
  }
}
