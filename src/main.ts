import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Water } from 'three/addons/objects/Water.js';
import { Atmosphere, type WeatherName } from './atmosphere';
import { buildCity, FERRY_ROUTE, loadGround, mulberry32 } from './city';
import { createVisitors } from './visitors';

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

const TEX = './textures/';
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// ---------- renderer ----------

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(25, window.innerWidth / window.innerHeight, 1, 12000);
const TARGET = new THREE.Vector3(0, 17, 0);

// Everything except water and sky lives here, so the whole harbour can be turned to suit the sun in the sky picture.
const world = new THREE.Group();
scene.add(world);

// ---------- helpers ----------

const manager = new THREE.LoadingManager();
const texLoader = new THREE.TextureLoader(manager);
const maxAniso = renderer.capabilities.getMaxAnisotropy();

function tex(file: string, srgb: boolean): THREE.Texture {
  const t = texLoader.load(TEX + file);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function pbr(name: string, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: tex(`${name}_Diffuse.jpg`, true),
    normalMap: tex(`${name}_nor_gl.jpg`, false),
    roughnessMap: tex(`${name}_Rough.jpg`, false),
    ...extra,
  });
}

function scaleUV(geo: THREE.BufferGeometry, s: number): void {
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
}

/** A box whose texture keeps the same size on every face: one tile every `tile` units. */
function worldBox(w: number, h: number, d: number, tile: number): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute('uv');
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let i = 0; i < uv.count; i++) {
    const dim = dims[Math.floor(i / 4)] ?? [1, 1];
    uv.setXY(i, (uv.getX(i) * dim[0]) / tile, (uv.getY(i) * dim[1]) / tile);
  }
  return geo;
}

function flatExtrude(shape: THREE.Shape, height: number, tile: number, bevel = 0): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 24,
  });
  scaleUV(geo, 1 / tile);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('No 2d canvas');
  draw(ctx);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

// ---------- materials from the texture packs ----------

const bronze = pbr('rusty_metal_02', {
  color: new THREE.Color(1.5, 0.92, 0.47),
  metalness: 1,
  roughness: 0.55,
  normalScale: new THREE.Vector2(0.9, 0.9),
  envMapIntensity: 1.25,
});
for (const t of [bronze.map, bronze.normalMap, bronze.roughnessMap]) t?.repeat.set(2, 2);

const pedestalStone = pbr('medieval_blocks_05', { color: 0xd9d0c2 });
const fortStone = pbr('defense_wall', { color: 0xcfc8bb });
const ground = pbr('aerial_grass_rock', { color: 0xc8d2b0 });

// ---------- the dachshund ----------

type P3 = [number, number, number];

function buildDachshund(): THREE.Group {
  const dog = new THREE.Group();

  const add = (geo: THREE.BufferGeometry): THREE.Mesh => {
    const m = new THREE.Mesh(geo, bronze);
    m.castShadow = true;
    m.receiveShadow = true;
    dog.add(m);
    return m;
  };

  const ball = (p: P3, r: number, s: P3 = [1, 1, 1]): THREE.Mesh => {
    const m = add(new THREE.SphereGeometry(r, 32, 20));
    m.position.set(...p);
    m.scale.set(...s);
    return m;
  };

  /** A tube along the points whose radius follows `radii`, closed with a ball at each end. */
  const limb = (pts: P3[], radii: number[]): void => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const segs = 28;
    const radial = 20;
    const geo = new THREE.TubeGeometry(curve, segs, 1, radial, false);
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    const radiusAt = (t: number): number => {
      const f = t * (radii.length - 1);
      const i = Math.min(Math.floor(f), radii.length - 2);
      const a = radii[i] ?? 1;
      const b = radii[i + 1] ?? a;
      const k = f - i;
      const smooth = k * k * (3 - 2 * k);
      return a + (b - a) * smooth;
    };
    const v = new THREE.Vector3();
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const centre = curve.getPointAt(t);
      const r = radiusAt(t);
      for (let j = 0; j <= radial; j++) {
        const idx = i * (radial + 1) + j;
        v.fromBufferAttribute(pos, idx).sub(centre).normalize();
        nor.setXYZ(idx, v.x, v.y, v.z);
        v.multiplyScalar(r).add(centre);
        pos.setXYZ(idx, v.x, v.y, v.z);
      }
    }
    geo.computeBoundingSphere();
    add(geo);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first) ball(first, radii[0] ?? 1);
    if (last) ball(last, radii[radii.length - 1] ?? 1);
  };

  // Long body, deep chest.
  limb(
    [[-4.7, 2.75, 0], [-2.4, 2.7, 0], [0.6, 2.6, 0], [3.5, 2.75, 0]],
    [1.2, 1.42, 1.4, 1.5, 1.62, 1.45],
  );
  ball([3.55, 2.45, 0], 1.6, [1, 1.08, 0.95]);
  ball([-4.5, 2.6, 0], 1.3, [1, 1.05, 1]);

  // Neck and head, held high.
  limb([[3.9, 3.3, 0], [4.7, 4.5, 0], [5.4, 5.5, 0]], [1.2, 0.98, 0.88]);
  ball([5.65, 5.7, 0], 1.05, [1.15, 1, 0.95]);
  limb([[6.2, 5.6, 0], [7.5, 5.3, 0], [8.6, 5.05, 0]], [0.74, 0.55, 0.38]);
  ball([8.75, 5.1, 0], 0.3);
  for (const side of [-1, 1]) {
    ball([6.35, 6.1, side * 0.62], 0.16);
    ball([6.2, 6.28, side * 0.55], 0.3, [1.2, 0.5, 0.8]); // brow
    const ear = ball([5.25, 4.75, side * 1.02], 1, [0.78, 1.4, 0.2]);
    ear.rotation.set(side * 0.22, 0, 0.18);
  }

  // Four very short legs.
  for (const side of [-1, 1]) {
    const z = side * 0.9;
    ball([3.3, 2.1, z], 0.85, [0.9, 1.1, 0.75]);
    limb([[3.3, 2.0, z], [3.2, 1.1, z * 1.05], [3.35, 0.4, z * 1.08]], [0.62, 0.5, 0.42]);
    ball([3.75, 0.3, z * 1.08], 1, [0.78, 0.36, 0.56]);

    ball([-4.2, 2.2, z], 1.0, [0.95, 1.15, 0.75]);
    limb([[-4.2, 1.9, z], [-4.75, 1.15, z * 1.05], [-4.45, 0.4, z * 1.08]], [0.66, 0.5, 0.4]);
    ball([-4.05, 0.3, z * 1.08], 1, [0.78, 0.36, 0.56]);
  }

  // Tail up.
  limb([[-5.5, 3.1, 0], [-6.9, 3.5, 0], [-8.0, 4.5, 0], [-8.5, 5.9, 0]], [0.44, 0.34, 0.22, 0.1]);

  return dog;
}

// ---------- the island and its monument ----------

// The statue looks south-south-east, out to the harbour mouth, as the real one does.
const FACING = -Math.PI / 3;

function buildIsland(): THREE.Group {
  const island = new THREE.Group();
  const rand = mulberry32(11);

  // Liberty Island: longer towards the north-west, the monument near its south-east end.
  const centre = { x: -15.5, z: -15.5 };
  const radii = (a: number): [number, number] => [
    61 + 3 * Math.sin(a * 3 + 1) + 2 * Math.sin(a * 7 + 2),
    39 + 2 * Math.sin(a * 5) + 1.2 * Math.sin(a * 11 + 1),
  ];
  const onIsland = (a: number, k: number): [number, number] => {
    const [ra, rb] = radii(a);
    const along = Math.cos(a) * ra * k;
    const across = Math.sin(a) * rb * k;
    return [centre.x + (-along + across) * Math.SQRT1_2, centre.z + (-along - across) * Math.SQRT1_2];
  };
  const shore = new THREE.Shape();
  const N = 96;
  for (let i = 0; i <= N; i++) {
    const [x, z] = onIsland((i / N) * Math.PI * 2, 1);
    if (i === 0) shore.moveTo(x, -z);
    else shore.lineTo(x, -z);
  }
  const land = new THREE.Mesh(flatExtrude(shore, 2.4, 22, 0.6), ground);
  land.position.y = -1.5;
  land.receiveShadow = true;
  island.add(land);

  const monument = new THREE.Group();
  monument.rotation.y = FACING;
  island.add(monument);

  // Star fort, as under the real one.
  const star = new THREE.Shape();
  const points = 11;
  for (let i = 0; i <= points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? 23 : 16.5;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) star.moveTo(x, y);
    else star.lineTo(x, y);
  }
  const fort = new THREE.Mesh(flatExtrude(star, 3.6, 9), fortStone);
  fort.position.y = 1.4;
  fort.castShadow = true;
  fort.receiveShadow = true;
  monument.add(fort);

  const block = (w: number, h: number, d: number, y: number, mat: THREE.Material, tile: number): void => {
    const m = new THREE.Mesh(worldBox(w, h, d, tile), mat);
    m.position.y = y + h / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    monument.add(m);
  };
  block(28, 1.8, 16, 5.0, fortStone, 9);
  block(24, 1.0, 12.6, 6.8, pedestalStone, 7);
  block(21, 9.0, 9.6, 7.8, pedestalStone, 7);
  block(22, 0.7, 10.6, 12.6, pedestalStone, 7); // band
  block(23, 1.0, 11.6, 16.8, pedestalStone, 7); // cornice
  block(19.5, 0.45, 7, 17.8, bronze, 6); // bronze footing

  // Plaque.
  const plaqueTex = canvasTexture(1024, 512, (c) => {
    c.fillStyle = '#7a5a34';
    c.fillRect(0, 0, 1024, 512);
    c.strokeStyle = '#d9b26b';
    c.lineWidth = 14;
    c.strokeRect(26, 26, 972, 460);
    c.fillStyle = '#f0cf8e';
    c.textAlign = 'center';
    c.font = '600 74px Georgia, serif';
    c.fillText('IN GRATITUDE', 512, 150);
    c.font = '600 80px Georgia, serif';
    c.fillText('TO THE DACHSHUND', 512, 270);
    c.font = 'italic 54px Georgia, serif';
    c.fillText('long may the long dog stand', 512, 390);
  });
  const plaque = new THREE.Mesh(
    new THREE.BoxGeometry(8, 4, 0.2),
    new THREE.MeshStandardMaterial({ map: plaqueTex, metalness: 0.9, roughness: 0.45 }),
  );
  plaque.position.set(0, 10.2, 4.85);
  monument.add(plaque);

  const dog = buildDachshund();
  dog.scale.setScalar(1.9);
  dog.position.set(0.7, 18.25, 0);
  monument.add(dog);

  // Trees over the rest of the island.
  const treeGeo = new THREE.IcosahedronGeometry(1, 1);
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x2c4420, roughness: 0.95, flatShading: true });
  const count = 110;
  const trees = new THREE.InstancedMesh(treeGeo, treeMat, count);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  let placed = 0;
  while (placed < count) {
    const [x, z] = onIsland(rand() * Math.PI * 2, 0.35 + Math.sqrt(rand()) * 0.55);
    if (Math.hypot(x, z) < 26) continue;
    const s = 0.9 + rand() * 1.1;
    q.setFromAxisAngle(Y_AXIS, rand() * 6);
    m4.compose(new THREE.Vector3(x, 1.3 + s * 0.8, z), q, new THREE.Vector3(s, s * (1.1 + rand() * 0.5), s));
    trees.setMatrixAt(placed++, m4);
  }
  trees.castShadow = true;
  trees.receiveShadow = true;
  island.add(trees);

  // The pier where visitors land, on the Jersey side.
  const pier = new THREE.Mesh(new THREE.BoxGeometry(22, 0.6, 3), new THREE.MeshStandardMaterial({ color: 0x6b6259, roughness: 0.9 }));
  const [px, pz] = onIsland(Math.PI * 0.5 + Math.PI, 1.12);
  pier.position.set(px, 0.9, pz);
  pier.rotation.y = Math.PI / 4;
  island.add(pier);

  return island;
}

// ---------- Staten Island ferries ----------

const FERRY_ORANGE = '#e9741c';
/** Materials that light up after dark. */
const lamps: THREE.MeshStandardMaterial[] = [];

function buildFerry(): THREE.Group {
  const ferry = new THREE.Group();
  const hullGroup = new THREE.Group(); // the part that bobs
  ferry.add(hullGroup);

  const orange = new THREE.MeshStandardMaterial({ color: FERRY_ORANGE, roughness: 0.55 });
  const grey = new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.8 });
  const black = new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.6 });

  const L = 20;
  const W = 4.6;
  const hull = new THREE.Shape();
  hull.moveTo(-L / 2, 0);
  hull.quadraticCurveTo(-L / 2 + 0.6, W / 2, -L / 2 + 3.2, W / 2);
  hull.lineTo(L / 2 - 3.2, W / 2);
  hull.quadraticCurveTo(L / 2 - 0.6, W / 2, L / 2, 0);
  hull.quadraticCurveTo(L / 2 - 0.6, -W / 2, L / 2 - 3.2, -W / 2);
  hull.lineTo(-L / 2 + 3.2, -W / 2);
  hull.quadraticCurveTo(-L / 2 + 0.6, -W / 2, -L / 2, 0);
  const hullMesh = new THREE.Mesh(flatExtrude(hull, 1.9, 4), orange);
  hullMesh.position.y = -0.5;
  hullGroup.add(hullMesh);

  const windows = (n: number): THREE.CanvasTexture =>
    canvasTexture(64 * n, 64, (c) => {
      c.fillStyle = FERRY_ORANGE;
      c.fillRect(0, 0, 64 * n, 64);
      c.fillStyle = '#1c2a36';
      for (let i = 0; i < n; i++) c.fillRect(i * 64 + 12, 16, 40, 30);
    });
  const lights = (n: number): THREE.CanvasTexture =>
    canvasTexture(64 * n, 64, (c) => {
      c.fillStyle = '#000';
      c.fillRect(0, 0, 64 * n, 64);
      c.fillStyle = '#ffe2b0';
      for (let i = 0; i < n; i++) c.fillRect(i * 64 + 12, 16, 40, 30);
    });
  const cabin = (n: number): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ map: windows(n), roughness: 0.5, emissive: 0xffffff, emissiveMap: lights(n), emissiveIntensity: 0 });
    m.userData.glow = 2.2;
    lamps.push(m);
    return m;
  };
  const deck = (len: number, h: number, wid: number, y: number, n: number): void => {
    const side = cabin(n);
    const end = cabin(Math.max(2, Math.round(n / 4)));
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, wid), [end, end, grey, grey, side, side]);
    m.position.y = y + h / 2;
    hullGroup.add(m);
  };
  deck(16.4, 1.15, 4.1, 1.4, 18);
  deck(15.2, 1.05, 3.9, 2.55, 16);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(15.6, 0.14, 4.2), grey);
  roof.position.y = 3.67;
  hullGroup.add(roof);
  for (const side of [-1, 1]) {
    const house = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 0.95, 2.4),
      cabin(3),
    );
    house.position.set(side * 5.6, 4.2, 0);
    hullGroup.add(house);
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 1.5, 12), black);
    stack.position.set(side * 1.2, 4.45, 0);
    hullGroup.add(stack);
  }

  // Name along the hull, both sides.
  const nameTex = canvasTexture(1024, 96, (c) => {
    c.fillStyle = FERRY_ORANGE;
    c.fillRect(0, 0, 1024, 96);
    c.fillStyle = '#1b3a6b';
    c.fillRect(0, 78, 1024, 18);
    c.font = '700 54px "Helvetica Neue", Arial, sans-serif';
    c.textAlign = 'center';
    c.fillText('STATEN ISLAND FERRY', 512, 62);
  });
  const nameMat = new THREE.MeshStandardMaterial({ map: nameTex, roughness: 0.55 });
  for (const side of [-1, 1]) {
    const name = new THREE.Mesh(new THREE.PlaneGeometry(11, 1.05), nameMat);
    name.position.set(0, 0.8, side * (W / 2 + 0.02));
    if (side < 0) name.rotation.y = Math.PI;
    hullGroup.add(name);
  }

  // Wake.
  const wakeTex = canvasTexture(256, 64, (c) => {
    const g = c.createLinearGradient(0, 0, 256, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.75)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(256, 20);
    c.lineTo(256, 44);
    c.lineTo(0, 64);
    c.fill();
  });
  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 9),
    new THREE.MeshBasicMaterial({ map: wakeTex, transparent: true, depthWrite: false, opacity: 0.7, side: THREE.DoubleSide }),
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(-L / 2 - 20, 0.12, 0);
  ferry.add(wake);

  ferry.scale.setScalar(1.5);
  ferry.userData.hull = hullGroup;
  ferry.userData.wake = wake;
  return ferry;
}

// Whitehall Terminal, Manhattan <-> St. George, Staten Island. The boats are double-ended: they never turn round.
const route = new THREE.CatmullRomCurve3(FERRY_ROUTE.map(([x, z]) => new THREE.Vector3(x, 0, z)));
const FERRY_SPEED = 9;
const DWELL = 10;
const LEG = route.getLength() / FERRY_SPEED;
const CYCLE = 2 * (LEG + DWELL);
const ferries = [0, 1, 2, 3, 4, 5, 6].map(() => buildFerry());
for (const f of ferries) world.add(f);

function sailFerries(t: number): void {
  const glide = (s: number): number => s - Math.sin(s * Math.PI * 2) / (Math.PI * 2);
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  ferries.forEach((ferry, i) => {
    const tt = (t + LEG * 0.3 + (i * CYCLE) / ferries.length) % CYCLE;
    let u = 0;
    let dir = 0;
    if (tt < LEG) {
      u = glide(tt / LEG);
      dir = 1;
    } else if (tt < LEG + DWELL) {
      u = 1;
    } else if (tt < 2 * LEG + DWELL) {
      u = 1 - glide((tt - LEG - DWELL) / LEG);
      dir = -1;
    }
    route.getPointAt(u, point);
    route.getTangentAt(u, tangent);
    ferry.position.copy(point);
    ferry.rotation.y = Math.atan2(-tangent.z, tangent.x);
    const hull = ferry.userData.hull as THREE.Group;
    hull.position.y = Math.sin(t * 0.9 + i * 2) * 0.12;
    hull.rotation.x = Math.sin(t * 0.7 + i * 2) * 0.012;
    const wake = ferry.userData.wake as THREE.Mesh;
    wake.visible = dir !== 0 && u > 0.01 && u < 0.99;
    wake.position.x = -dir * 33;
    wake.scale.x = dir || 1;
  });
}

world.add(buildIsland());
const moveVisitors = createVisitors(world, lamps);
manager.itemStart('city');
loadGround(TEX + 'aerial/wide_mask.png')
  .then((ground) => {
    const city = buildCity(tex, ground);
    lamps.push(...(city.userData.lamps as THREE.MeshStandardMaterial[]));
    world.add(city);
  })
  .finally(() => manager.itemEnd('city'));

// ---------- water, sun, sky ----------

const sun = new THREE.DirectionalLight(0xfff0dc, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -50;
sun.shadow.camera.right = 50;
sun.shadow.camera.top = 50;
sun.shadow.camera.bottom = -50;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 500;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.06;
sun.target.position.copy(TARGET);
scene.add(sun, sun.target);

const water = new Water(new THREE.PlaneGeometry(40000, 40000), {
  textureWidth: 512,
  textureHeight: 512,
  waterNormals: tex('waternormals.jpg', false),
  sunDirection: new THREE.Vector3(0, 1, 0),
  sunColor: 0xfff2dd,
  waterColor: 0x0f3038,
  distortionScale: 2.6,
  fog: true,
});
water.rotation.x = -Math.PI / 2;
const waterUniforms = water.material.uniforms as Record<string, THREE.IUniform>;
if (waterUniforms.size) waterUniforms.size.value = 0.12;
scene.add(water);

// Spotlights around the fort, pointing up at the monument. They come on as it gets dark.
const beamMaterial = new THREE.MeshBasicMaterial({
  map: canvasTexture(8, 128, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#ffe2b0');
    g.addColorStop(0.5, '#4d4130');
    g.addColorStop(1, '#000000');
    c.fillStyle = g;
    c.fillRect(0, 0, 8, 128);
  }),
  transparent: true,
  opacity: 0,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
  fog: false,
});
const lensMaterial = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffe2b0, emissiveIntensity: 0 });
lensMaterial.userData.glow = 9;
lamps.push(lensMaterial);
const housingMaterial = new THREE.MeshStandardMaterial({ color: 0x1e2022, metalness: 0.6, roughness: 0.5 });
const SPOT_ANGLE = 0.34;
const floodlights = [0, 1, 2, 3, 4, 5].map((i) => {
  // Six fixtures on the points of the star fort: three for each flank of the dog.
  const around = FACING + ((i + 0.5) / 6) * Math.PI * 2;
  const aim = new THREE.Vector3(i % 3 === 1 ? 0 : i % 3 === 0 ? 9 : -9, 23.5, 0).applyAxisAngle(Y_AXIS, FACING);
  const fixture = new THREE.Group();
  fixture.position.set(Math.cos(around) * 21, 5.1, -Math.sin(around) * 21);
  fixture.lookAt(aim);

  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.55, 1.5, 16).rotateX(Math.PI / 2), housingMaterial);
  housing.position.z = 0.75;
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.68, 20), lensMaterial);
  lens.position.z = 1.52;
  const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1, 0.3), housingMaterial);
  yoke.position.set(0, -0.6, 0.6);
  const reach = fixture.position.distanceTo(aim) + 7;
  const shaft = new THREE.ConeGeometry(Math.tan(SPOT_ANGLE) * reach, reach, 28, 1, true);
  shaft.translate(0, -reach / 2, 0).rotateX(-Math.PI / 2);
  const beam = new THREE.Mesh(shaft, beamMaterial);
  beam.position.z = 1.5;
  fixture.add(housing, lens, yoke, beam);

  const lamp = new THREE.SpotLight(0xffe2b0, 0, 90, SPOT_ANGLE, 0.55, 1.5);
  lamp.position.copy(fixture.position);
  lamp.target.position.copy(aim);
  lamp.userData.glow = 520;
  scene.add(fixture, lamp, lamp.target);
  return lamp;
});

const atmosphere = new Atmosphere({
  renderer, scene, camera, sun, target: TARGET, water: waterUniforms, lamps, floodlights, beams: [beamMaterial],
});

// Weather and time controls.
const weatherPick = document.querySelector<HTMLSelectElement>('#weather');
const hourSlider = document.querySelector<HTMLInputElement>('#hour');
const clockButton = document.querySelector<HTMLButtonElement>('#clock');
const readout = document.querySelector<HTMLElement>('#readout');
weatherPick?.addEventListener('change', () => {
  atmosphere.weather = weatherPick.value as WeatherName | 'auto';
});
hourSlider?.addEventListener('input', () => {
  atmosphere.hour = Number(hourSlider.value);
  atmosphere.clockRunning = false;
  if (clockButton) clockButton.textContent = '▶';
});
clockButton?.addEventListener('click', () => {
  atmosphere.clockRunning = !atmosphere.clockRunning;
  clockButton.textContent = atmosphere.clockRunning ? '❚❚' : '▶';
});
{
  // ?weather=rain&hour=21 opens on a chosen sky.
  const query = new URLSearchParams(location.search);
  const wanted = query.get('weather');
  if (wanted && weatherPick && [...weatherPick.options].some((o) => o.value === wanted)) {
    weatherPick.value = wanted;
    atmosphere.weather = wanted as WeatherName;
    atmosphere.settle();
  }
  const hour = Number(query.get('hour') ?? NaN);
  if (hourSlider) hourSlider.value = String(atmosphere.hour);
  if (hour >= 0 && hour < 24) {
    atmosphere.hour = hour;
    if (hourSlider) hourSlider.value = String(hour);
    atmosphere.clockRunning = false;
    if (clockButton) clockButton.textContent = '▶';
  }
}

// ---------- camera ----------

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(TARGET);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 40;
controls.maxDistance = 420;
controls.maxPolarAngle = 1.655;

let userHasMoved = false;
// ?map shows the whole harbour from above, to check it against a real map.
if (new URLSearchParams(location.search).has('map')) {
  userHasMoved = true;
  atmosphere.hazeOff = true;
  controls.maxDistance = 7000;
  camera.position.set(0, 4200, 1);
  const link = document.querySelector<HTMLAnchorElement>('#mapLink');
  if (link) {
    link.textContent = 'Back to the statue';
    link.href = './';
  }
}
controls.addEventListener('start', () => {
  userHasMoved = true;
});

/** Stands south-west of the island and looks north-east, past the statue to the tip of Manhattan. */
function placeCamera(t: number): void {
  const portrait = camera.aspect < 1;
  const dist = portrait ? 260 : 138;
  const bearing = THREE.MathUtils.degToRad(68 + Math.sin(t * 0.06) * 8);
  camera.position.set(-Math.sin(bearing) * dist, 11, Math.cos(bearing) * dist);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- go ----------

const loading = document.querySelector<HTMLElement>('#loading');
manager.onLoad = () => loading?.remove();
manager.onError = (url) => {
  if (loading) loading.textContent = `Could not load ${url}`;
};

const started = performance.now();
let last = 0;
renderer.setAnimationLoop(() => {
  const t = (performance.now() - started) / 1000;
  const dt = Math.min(t - last, 0.1);
  last = t;

  sailFerries(t);
  moveVisitors(t);

  if (!userHasMoved) placeCamera(t);
  controls.update();
  if (camera.position.y < 2) camera.position.y = 2;
  atmosphere.update(dt, t);
  if (hourSlider && atmosphere.clockRunning) hourSlider.value = String(atmosphere.hour);
  if (readout) {
    const h = Math.floor(atmosphere.hour);
    const m = Math.floor((atmosphere.hour - h) * 60);
    readout.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} · ${atmosphere.weatherNow}`;
  }
  renderer.render(scene, camera);
});
