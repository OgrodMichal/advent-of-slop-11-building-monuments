import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Water } from 'three/addons/objects/Water.js';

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
const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.5, 8000);
const TARGET = new THREE.Vector3(0, 17, 0);

// Everything except water and sky lives here, so the whole harbour can be turned to suit the sun in the sky picture.
const world = new THREE.Group();
scene.add(world);

// ---------- helpers ----------

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

function buildIsland(): THREE.Group {
  const island = new THREE.Group();
  const rand = mulberry32(11);

  // Shoreline.
  const shore = new THREE.Shape();
  const N = 72;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const r = 39 + 3 * Math.sin(a * 3 + 1) + 2 * Math.sin(a * 7 + 2) + 1.2 * Math.sin(a * 13);
    const x = Math.cos(a) * r * 1.15;
    const y = Math.sin(a) * r * 0.9;
    if (i === 0) shore.moveTo(x, y);
    else shore.lineTo(x, y);
  }
  const land = new THREE.Mesh(flatExtrude(shore, 2.4, 22, 0.6), ground);
  land.position.y = -1.5;
  land.receiveShadow = true;
  island.add(land);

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
  island.add(fort);

  const block = (w: number, h: number, d: number, y: number, mat: THREE.Material, tile: number): void => {
    const m = new THREE.Mesh(worldBox(w, h, d, tile), mat);
    m.position.y = y + h / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    island.add(m);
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
  island.add(plaque);

  // Trees around the fort.
  const treeGeo = new THREE.IcosahedronGeometry(1, 1);
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x2c4420, roughness: 0.95, flatShading: true });
  const count = 70;
  const trees = new THREE.InstancedMesh(treeGeo, treeMat, count);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = 27 + rand() * 7;
    const s = 0.9 + rand() * 1.1;
    q.setFromAxisAngle(Y_AXIS, rand() * 6);
    m4.compose(
      new THREE.Vector3(Math.cos(a) * r * 1.15, 1.3 + s * 0.8, -Math.sin(a) * r * 0.9),
      q,
      new THREE.Vector3(s, s * (1.1 + rand() * 0.5), s),
    );
    trees.setMatrixAt(i, m4);
  }
  trees.castShadow = true;
  trees.receiveShadow = true;
  island.add(trees);

  const dog = buildDachshund();
  dog.scale.setScalar(1.9);
  dog.position.set(0.7, 18.25, 0);
  dog.rotation.y = 0;
  island.add(dog);

  return island;
}

// ---------- New York ----------

class Blocks {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  constructor(private tile: number) {}

  /** A building: four walls with windows and a plain roof. */
  box(cx: number, y0: number, cz: number, w: number, h: number, d: number, color: THREE.Color): void {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const y1 = y0 + h;
    const t = this.tile;
    const face = (a: P3, b: P3, c: P3, e: P3, n: P3, uw: number, uh: number): void => {
      const base = this.pos.length / 3;
      this.pos.push(...a, ...b, ...c, ...e);
      for (let i = 0; i < 4; i++) {
        this.nor.push(...n);
        this.col.push(color.r, color.g, color.b);
      }
      this.uv.push(0, 0, uw / t, 0, uw / t, uh / t, 0, uh / t);
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    face([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], w, h);
    face([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], w, h);
    face([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], d, h);
    face([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], d, h);
    face([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 0, 0);
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    return new THREE.Mesh(geo, material);
  }
}

function windowTexture(wall: string, glassA: string, glassB: string, seed: number): THREE.CanvasTexture {
  const rand = mulberry32(seed);
  const t = canvasTexture(256, 256, (c) => {
    c.fillStyle = wall;
    c.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const r = rand();
        c.fillStyle = r < 0.07 ? '#f3dfa6' : r < 0.55 ? glassA : glassB;
        c.fillRect(x * 32 + 7, y * 32 + 6, 20, 22);
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function buildCity(): THREE.Group {
  const city = new THREE.Group();
  const rand = mulberry32(2026);
  const glass = new Blocks(14);
  const stone = new Blocks(11);
  const plain = new Blocks(1000);

  const glassTints = [0x9fb6c9, 0x8aa3ba, 0xb7c7d2, 0x7b93a6, 0xa9c0c4].map((h) => new THREE.Color(h));
  const stoneTints = [0xc2a98c, 0xa88c74, 0xd0c2ad, 0x94785f, 0xb9b0a3, 0x8c6a55].map((h) => new THREE.Color(h));
  const pick = (list: THREE.Color[]): THREE.Color => list[Math.floor(rand() * list.length)] ?? new THREE.Color(0x999999);
  const dark = new THREE.Color(0x555a5e);

  const tower = (x: number, z: number, w: number, h: number, d: number): void => {
    const isGlass = rand() < 0.5;
    const set = isGlass ? glass : stone;
    const colour = pick(isGlass ? glassTints : stoneTints);
    const steps = h > 45 && rand() < 0.6 ? 2 + Math.floor(rand() * 2) : 1;
    let y = 1.5;
    let ww = w;
    let dd = d;
    for (let s = 0; s < steps; s++) {
      const hh = s === steps - 1 ? h - (y - 1.5) : (h * (0.45 + rand() * 0.2)) / (s + 1);
      set.box(x, y, z, ww, hh, dd, colour);
      y += hh;
      ww *= 0.72;
      dd *= 0.72;
    }
    if (h > 55 && rand() < 0.45) plain.box(x, y, z, 0.7, 6 + rand() * 10, 0.7, dark);
  };

  const district = (
    n: number, x0: number, x1: number, z0: number, z1: number, hMin: number, hMax: number, peak: number, spread: number,
  ): void => {
    for (let i = 0; i < n; i++) {
      const x = x0 + rand() * (x1 - x0);
      const z = z0 + rand() * (z1 - z0);
      const k = Math.exp(-(((x - peak) / spread) ** 2));
      const h = hMin + (hMax - hMin) * k * rand() ** 1.6 + rand() * 6;
      tower(x, z, 9 + rand() * 12, h, 9 + rand() * 12);
    }
  };

  // Lower Manhattan, straight ahead across the harbour.
  plain.box(-40, -2, -1010, 640, 3.5, 1200, new THREE.Color(0x4b4f48));
  district(190, -340, 250, -700, -440, 12, 78, -90, 190);
  district(45, -340, 250, -440, -420, 5, 16, 0, 400); // waterfront
  // One tall tapered tower with a spire.
  {
    const c = new THREE.Color(0xa9c4d6);
    let y = 1.5;
    let w = 15;
    for (let i = 0; i < 7; i++) {
      glass.box(-150, y, -520, w, 13, w, c);
      y += 13;
      w -= 0.9;
    }
    plain.box(-150, y, -520, 3.2, 3, 3.2, dark);
    plain.box(-150, y + 3, -520, 0.8, 24, 0.8, dark);
  }
  // Midtown, further up the island and hazier.
  district(90, -150, 330, -1350, -1000, 30, 105, 120, 200);
  {
    const c = new THREE.Color(0xb9ad9c);
    const steps: [number, number][] = [[26, 16], [20, 46], [15, 14], [9, 8], [4, 6]];
    let y = 1.5;
    for (const [w, h] of steps) {
      stone.box(90, y, -960, w, h, w, c);
      y += h;
    }
    plain.box(90, y, -960, 0.9, 14, 0.9, dark);
  }

  // Jersey City on the left, Brooklyn on the right.
  plain.box(-850, -2, -760, 560, 3.2, 1000, new THREE.Color(0x4b4f48));
  district(70, -1100, -590, -700, -290, 8, 55, -760, 160);
  plain.box(820, -2, -760, 640, 3.2, 1300, new THREE.Color(0x4b4f48));
  district(100, 520, 1100, -1100, -140, 6, 38, 600, 220);
  // Staten Island, low and far away behind the viewer.
  plain.box(0, -2, 2200, 2600, 6, 500, new THREE.Color(0x44503f));
  plain.box(-300, -2, 2300, 900, 14, 400, new THREE.Color(0x44503f));

  city.add(
    glass.mesh(
      new THREE.MeshStandardMaterial({
        map: windowTexture('#8e9aa3', '#31475c', '#4b6680', 5),
        vertexColors: true,
        metalness: 0.55,
        roughness: 0.3,
      }),
    ),
    stone.mesh(
      new THREE.MeshStandardMaterial({
        map: windowTexture('#cdbfae', '#3a4046', '#565d63', 9),
        vertexColors: true,
        roughness: 0.85,
      }),
    ),
    plain.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })),
  );
  return city;
}

// ---------- Staten Island ferries ----------

const FERRY_ORANGE = '#e9741c';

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
  const deck = (len: number, h: number, wid: number, y: number, n: number): void => {
    const side = new THREE.MeshStandardMaterial({ map: windows(n), roughness: 0.5 });
    const end = new THREE.MeshStandardMaterial({ map: windows(Math.max(2, Math.round(n / 4))), roughness: 0.5 });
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
      new THREE.MeshStandardMaterial({ map: windows(3), roughness: 0.5 }),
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
    new THREE.MeshBasicMaterial({ map: wakeTex, transparent: true, depthWrite: false, opacity: 0.7 }),
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(-L / 2 - 20, 0.12, 0);
  ferry.add(wake);

  ferry.scale.setScalar(1.5);
  ferry.userData.hull = hullGroup;
  return ferry;
}

interface Route {
  ferry: THREE.Group;
  z: number;
  dir: 1 | -1;
  speed: number;
  offset: number;
}

const SPAN = 1300;
const routes: Route[] = [
  { ferry: buildFerry(), z: -80, dir: 1, speed: 5.2, offset: 575 },
  { ferry: buildFerry(), z: -190, dir: -1, speed: 6.0, offset: 760 },
  { ferry: buildFerry(), z: -330, dir: 1, speed: 4.6, offset: 250 },
  { ferry: buildFerry(), z: 150, dir: -1, speed: 5.5, offset: 150 },
];
for (const r of routes) {
  if (r.dir < 0) r.ferry.rotation.y = Math.PI;
  world.add(r.ferry);
}

world.add(buildIsland(), buildCity());

// ---------- water, sky, sun ----------

const sunDir = new THREE.Vector3(0.5, 0.4, 0.6).normalize();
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

const water = new Water(new THREE.PlaneGeometry(12000, 12000), {
  textureWidth: 512,
  textureHeight: 512,
  waterNormals: tex('waternormals.jpg', false),
  sunDirection: sunDir.clone(),
  sunColor: 0xfff2dd,
  waterColor: 0x0f3038,
  distortionScale: 2.6,
  fog: true,
});
water.rotation.x = -Math.PI / 2;
const waterUniforms = water.material.uniforms as Record<string, THREE.IUniform>;
if (waterUniforms.size) waterUniforms.size.value = 0.12;
scene.add(water);

const sky = texLoader.load(TEX + 'sky.jpg');
sky.mapping = THREE.EquirectangularReflectionMapping;
sky.colorSpace = THREE.SRGBColorSpace;
scene.background = sky;
scene.backgroundIntensity = 1.15;
scene.fog = new THREE.FogExp2(0xbfc7cc, 0.00065);

let worldAngle = 0;
const pmrem = new THREE.PMREMGenerator(renderer);
new HDRLoader(manager).setDataType(THREE.FloatType).load(TEX + 'sky.hdr', (hdr) => {
  // Find the sun in the sky picture, so the light, the shadows and the glitter on the water agree with it.
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  const stride = data.length / (width * height);
  let best = -1;
  let bestX = 0;
  let bestY = 0;
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * stride;
      const lum = (data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0);
      if (lum > best) {
        best = lum;
        bestX = x;
        bestY = y;
      }
    }
  }
  const phi = ((bestX + 0.5) / width - 0.5) * Math.PI * 2;
  const lat = (0.5 - (bestY + 0.5) / height) * Math.PI;
  sunDir.set(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi)).normalize();

  // Haze takes the colour of the sky just above the horizon.
  const haze = new THREE.Color(0, 0, 0);
  const row = Math.floor(height * 0.47);
  for (let x = 0; x < width; x++) {
    const i = (row * width + x) * stride;
    haze.r += Math.min(data[i] ?? 0, 4) / width;
    haze.g += Math.min(data[i + 1] ?? 0, 4) / width;
    haze.b += Math.min(data[i + 2] ?? 0, 4) / width;
  }
  if (scene.fog instanceof THREE.FogExp2) scene.fog.color.copy(haze);

  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  hdr.dispose();

  // Turn the harbour so the sun comes over the viewer's right shoulder, onto the dog's face.
  const wanted = Math.atan2(0.75, 0.6);
  worldAngle = Math.atan2(sunDir.x, sunDir.z) - wanted;
  world.rotation.y = worldAngle;
  sun.position.copy(TARGET).addScaledVector(sunDir, 200);
  if (waterUniforms.sunDirection) (waterUniforms.sunDirection.value as THREE.Vector3).copy(sunDir);
});

// ---------- camera ----------

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(TARGET);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 28;
controls.maxDistance = 190;
controls.maxPolarAngle = 1.655;

let userHasMoved = false;
controls.addEventListener('start', () => {
  userHasMoved = true;
});

function placeCamera(t: number): void {
  const portrait = camera.aspect < 1;
  const dist = portrait ? 150 : 80;
  const a = -0.2 + Math.sin(t * 0.07) * 0.32;
  camera.position.set(Math.sin(a) * dist, 6, Math.cos(a) * dist).applyAxisAngle(Y_AXIS, worldAngle);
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
renderer.setAnimationLoop(() => {
  const t = (performance.now() - started) / 1000;

  for (const r of routes) {
    const along = ((r.offset + t * r.speed) % SPAN) - SPAN / 2;
    r.ferry.position.set(along * r.dir, 0, r.z);
    const hull = r.ferry.userData.hull as THREE.Group;
    hull.position.y = Math.sin(t * 0.9 + r.z) * 0.12;
    hull.rotation.x = Math.sin(t * 0.7 + r.z) * 0.012;
  }

  if (waterUniforms.time) waterUniforms.time.value = t * 0.6;
  if (!userHasMoved) placeCamera(t);
  controls.update();
  renderer.render(scene, camera);
});
