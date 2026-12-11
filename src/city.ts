// New York Harbor, laid out from real coordinates around Liberty Island.
// 1 unit is 5 metres. +x is east, -z is north, the statue stands at the origin.
import * as THREE from 'three';

export type XZ = [number, number];
type LL = [number, number];

const LAT0 = 40.6892;
const LON0 = -74.0445;
const M_PER_LAT = 111000;
const M_PER_LON = 84300;
const UNIT = 5;

export function ll(lat: number, lon: number): XZ {
  return [((lon - LON0) * M_PER_LON) / UNIT, (-(lat - LAT0) * M_PER_LAT) / UNIT];
}

function toLL(x: number, z: number): LL {
  return [LAT0 - (z * UNIT) / M_PER_LAT, LON0 + (x * UNIT) / M_PER_LON];
}

/** 1 at the centre, falling off over `r` kilometres. */
function bump(lat: number, lon: number, clat: number, clon: number, r: number): number {
  const dn = ((lat - clat) * M_PER_LAT) / 1000;
  const de = ((lon - clon) * M_PER_LON) / 1000;
  return Math.exp(-(dn * dn + de * de) / (r * r));
}

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- the ground, from USGS aerial photographs ----------

interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}
const WIDE: Box = { west: -74.2, south: 40.58, east: -73.9, north: 40.778 };
const CORE: Box = { west: -74.065, south: 40.675, east: -73.985, north: 40.725 };

const inBox = (b: Box, lat: number, lon: number, margin = 0): boolean =>
  lat > b.south + margin && lat < b.north - margin && lon > b.west + margin && lon < b.east - margin;

/** Where a point falls on a photograph, 0 to 1, v up towards north. */
const photoUV = (b: Box, x: number, z: number): [number, number] => {
  const [lat, lon] = toLL(x, z);
  return [(lon - b.west) / (b.east - b.west), (lat - b.south) / (b.north - b.south)];
};

export interface Ground {
  land(x: number, z: number): boolean;
  green(x: number, z: number): boolean;
}

/** Reads the mask made from the wide photograph: green channel is land, red is vegetation. */
export async function loadGround(url: string): Promise<Ground> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx === null) throw new Error('No 2d canvas');
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height);
  const channel = (x: number, z: number, c: number): number => {
    const [u, v] = photoUV(WIDE, x, z);
    if (u < 0 || u >= 1 || v <= 0 || v > 1) return 0;
    return data[(Math.floor((1 - v) * height) * width + Math.floor(u * width)) * 4 + c] ?? 0;
  };
  return { land: (x, z) => channel(x, z, 1) > 127, green: (x, z) => channel(x, z, 0) > 127 };
}

type Region = 'manhattan' | 'jersey' | 'brooklyn' | 'staten' | 'governors' | 'none';

const EAST_RIVER: LL[] = [[40.699, -74.006], [40.706, -73.996], [40.71, -73.978], [40.73, -73.966], [40.75, -73.962], [40.778, -73.936]];

/** Which shore a point belongs to, from the lines of the Hudson and the East River. */
function regionOf(lat: number, lon: number): Region {
  if (inBox({ west: -74.027, south: 40.684, east: -74.01, north: 40.694 }, lat, lon)) return 'governors';
  if (inBox({ west: -74.046, south: 40.696, east: -74.035, north: 40.702 }, lat, lon)) return 'none'; // Ellis Island
  if (lat < 40.6445 && lon < -74.045) return 'staten';
  if (lat < 40.699) return lon < -74.03 ? 'jersey' : 'brooklyn';
  if (lon < -74.025 + (lat - 40.7) * 0.385) return 'jersey';
  let river = -73.936;
  for (let i = 0; i < EAST_RIVER.length - 1; i++) {
    const a = EAST_RIVER[i];
    const b = EAST_RIVER[i + 1];
    if (a && b && lat >= a[0] && lat <= b[0]) river = a[1] + ((lat - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
  }
  return lon < river ? 'manhattan' : 'brooklyn';
}

const BASE = 0.45; // height of the land above the water

/** Whitehall Terminal to St. George, bowing west of Governors Island as the real boats do. */
export const FERRY_ROUTE: XZ[] = ([
  [40.7006, -74.0131], [40.6965, -74.019], [40.689, -74.0285], [40.674, -74.042], [40.657, -74.059],
  [40.6452, -74.0712],
] as LL[]).map(([lat, lon]) => ll(lat, lon));

// ---------- geometry builder ----------

class Blocks {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  /** `project`, when given, maps the photograph onto every face by where it stands. */
  constructor(private tile = 1, private project?: (x: number, z: number) => [number, number]) {}

  private quad(a: number[], b: number[], c: number[], d: number[], n: number[], uw: number, uh: number, color: THREE.Color): void {
    const base = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) {
      this.nor.push(...n);
      this.col.push(color.r, color.g, color.b);
    }
    if (this.project) {
      for (const p of [a, b, c, d]) this.uv.push(...this.project(p[0] ?? 0, p[2] ?? 0));
    } else {
      const t = this.tile;
      this.uv.push(0, 0, uw / t, 0, uw / t, uh / t, 0, uh / t);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Four walls turned by `rot` about the vertical. The roof goes to `roof` in `roofColor`, or is left open. */
  box(
    cx: number, y0: number, cz: number, w: number, h: number, d: number, color: THREE.Color,
    rot = 0, roof?: Blocks, roofColor?: THREE.Color,
  ): void {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const y1 = y0 + h;
    const at = (lx: number, lz: number, y: number): number[] => [cx + lx * c + lz * s, y, cz - lx * s + lz * c];
    const hw = w / 2;
    const hd = d / 2;
    const wall = (ax: number, az: number, bx: number, bz: number, n: number[], len: number): void => {
      this.quad(at(ax, az, y0), at(bx, bz, y0), at(bx, bz, y1), at(ax, az, y1), n, len, h, color);
    };
    wall(-hw, hd, hw, hd, [s, 0, c], w);
    wall(hw, -hd, -hw, -hd, [-s, 0, -c], w);
    wall(hw, hd, hw, -hd, [c, 0, -s], d);
    wall(-hw, -hd, -hw, hd, [-c, 0, s], d);
    (roof ?? this).quad(at(-hw, hd, y1), at(hw, hd, y1), at(hw, -hd, y1), at(-hw, -hd, y1), [0, 1, 0], 0, 0, roofColor ?? color);
  }

  /** A triangle facing away from the vertical axis through (cx, cz). */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color, cx: number, cz: number): void {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    const mx = (a.x + b.x + c.x) / 3 - cx;
    const mz = (a.z + b.z + c.z) / 3 - cz;
    const flip = n.x * mx + n.z * mz < 0;
    if (flip) n.negate();
    const base = this.pos.length / 3;
    const order = flip ? [a, c, b] : [a, b, c];
    for (const p of order) {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(color.r, color.g, color.b);
      this.uv.push((p.x - cx + (p.z - cz)) / this.tile, p.y / this.tile);
    }
    this.idx.push(base, base + 1, base + 2);
  }

  pyramid(cx: number, y0: number, cz: number, w: number, d: number, h: number, color: THREE.Color, rot = 0): void {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const at = (lx: number, lz: number): THREE.Vector3 => new THREE.Vector3(cx + lx * c + lz * s, y0, cz - lx * s + lz * c);
    const corners = [at(-w / 2, d / 2), at(w / 2, d / 2), at(w / 2, -d / 2), at(-w / 2, -d / 2)];
    const apex = new THREE.Vector3(cx, y0 + h, cz);
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      if (a && b) this.tri(a, b, apex, color, cx, cz);
    }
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

// ---------- facades (ambientCG texture packs) ----------

interface Style {
  file: string;
  tile: number; // world size of one repeat
  cols: number; // window bays per repeat
  rows: number; // floors per repeat
  metalness: number;
  roughness: number;
  tints: number[];
}

const STYLES = {
  glassDark: { file: 'facade001', tile: 7.5, cols: 16, rows: 10, metalness: 0.45, roughness: 0.2, tints: [0xdfe8f0, 0xaec4d8, 0x8fb0cc, 0xc9d6d9, 0x7f97ad] },
  glassGreen: { file: 'facade005', tile: 9, cols: 24, rows: 24, metalness: 0.45, roughness: 0.22, tints: [0xe6f2ec, 0xb6dccd, 0xa9cbe6, 0xd9dcc6, 0x8fb5a8] },
  glassHome: { file: 'facade023a', tile: 8, cols: 16, rows: 11, metalness: 0.4, roughness: 0.28, tints: [0xffffff, 0xcfd6dc, 0xe8dccb, 0x9aa3ab, 0xb9a48f] },
  ribbon: { file: 'facade006', tile: 6, cols: 14, rows: 8, metalness: 0.35, roughness: 0.4, tints: [0xe6e6e6, 0xe0cfb5, 0xc3cbd1, 0xd9bfa0, 0xa9b3b9] },
  deco: { file: 'facade021a', tile: 14, cols: 13, rows: 20, metalness: 0.05, roughness: 0.85, tints: [0xffffff, 0xf2dcb8, 0xe0c9a8, 0xd9b08f, 0xc9cdd0, 0xc79a7a] },
  brick: { file: 'facade018a', tile: 5, cols: 6, rows: 6, metalness: 0, roughness: 0.9, tints: [0xffffff, 0xf0d8c8, 0xd9b9a5, 0xe6e0d6, 0xc9a48f] },
  brickPier: { file: 'facade020a', tile: 5, cols: 6, rows: 6, metalness: 0, roughness: 0.9, tints: [0xffffff, 0xe9dccb, 0xd6c2ae, 0xf2ead9] },
} satisfies Record<string, Style>;
type StyleKey = keyof typeof STYLES;

// ---------- landmarks ----------

interface Landmark {
  at: LL;
  style: StyleKey;
  /** Stacked tiers, bottom up: width, depth, height. */
  tiers: [number, number, number][];
  tint?: number;
  pyramid?: [number, number]; // height, colour
  spire?: number;
  custom?: 'onewtc';
}

const COPPER = 0x6fa893;
const LANDMARKS: Landmark[] = [
  // Lower Manhattan
  { at: [40.7127, -74.0134], style: 'glassDark', tiers: [], custom: 'onewtc' },
  { at: [40.711, -74.0115], style: 'glassDark', tiers: [[11, 11, 66]], spire: 5, tint: 0xcfe2f2 },
  { at: [40.7103, -74.0122], style: 'glassGreen', tiers: [[11, 9, 60]], tint: 0xcfe3f5 },
  { at: [40.7133, -74.012], style: 'glassGreen', tiers: [[10, 9, 45]] },
  { at: [40.714, -74.0153], style: 'deco', tiers: [[13, 13, 38]], pyramid: [7, COPPER] },
  { at: [40.7122, -74.016], style: 'deco', tiers: [[13, 13, 33]], pyramid: [5, COPPER] },
  { at: [40.7107, -74.0163], style: 'deco', tiers: [[12, 12, 30], [8, 8, 3]] },
  { at: [40.715, -74.0146], style: 'glassDark', tiers: [[16, 9, 46]] },
  { at: [40.7069, -74.0105], style: 'deco', tiers: [[13, 11, 34], [9, 8, 14]], pyramid: [9, COPPER], spire: 4 }, // 40 Wall St
  { at: [40.7065, -74.0077], style: 'deco', tiers: [[11, 10, 30], [7, 7, 16], [4, 4, 6]], spire: 6 }, // 70 Pine
  { at: [40.7078, -74.009], style: 'glassHome', tiers: [[18, 9, 50]], tint: 0x9aa3ab }, // 28 Liberty
  { at: [40.7123, -74.0083], style: 'deco', tiers: [[14, 12, 24], [7, 7, 16]], pyramid: [8, COPPER] }, // Woolworth
  { at: [40.7108, -74.0055], style: 'ribbon', tiers: [[11, 9, 53]], tint: 0xd9dde0 }, // 8 Spruce
  { at: [40.7022, -74.0118], style: 'glassHome', tiers: [[14, 10, 39]], tint: 0x9aa3ab }, // One New York Plaza
  { at: [40.7032, -74.0092], style: 'ribbon', tiers: [[24, 9, 42]] }, // 55 Water
  { at: [40.7027, -74.014], style: 'glassDark', tiers: [[9, 9, 33]] }, // 17 State
  // Midtown
  { at: [40.7484, -73.9857], style: 'deco', tiers: [[26, 16, 5], [18, 13, 52], [13, 10, 12], [8, 7, 7]], spire: 13 }, // Empire State
  { at: [40.7516, -73.9755], style: 'deco', tiers: [[13, 13, 42], [9, 9, 8]], pyramid: [10, 0xc9ced2], spire: 5, tint: 0xc9cdd0 }, // Chrysler
  { at: [40.753, -73.9785], style: 'glassDark', tiers: [[14, 13, 45], [11, 10, 22], [7, 7, 10]], spire: 8 }, // One Vanderbilt
  { at: [40.7616, -73.9719], style: 'ribbon', tiers: [[5.6, 5.6, 85]] }, // 432 Park
  { at: [40.7663, -73.981], style: 'glassDark', tiers: [[9, 8, 94]] }, // Central Park Tower
  { at: [40.7648, -73.9777], style: 'deco', tiers: [[4, 5, 60], [4, 3.5, 17], [4, 2, 10]] }, // 111 West 57th
  { at: [40.7555, -73.9845], style: 'glassGreen', tiers: [[14, 12, 58]], spire: 15 }, // Bank of America
  { at: [40.754, -74.0007], style: 'glassDark', tiers: [[13, 12, 77]] }, // 30 Hudson Yards
  { at: [40.7545, -74.0022], style: 'glassHome', tiers: [[11, 11, 61]] },
  { at: [40.7527, -74.001], style: 'glassGreen', tiers: [[12, 11, 54]] },
  { at: [40.7562, -73.99], style: 'ribbon', tiers: [[11, 10, 46]], spire: 17 }, // New York Times
  { at: [40.7533, -73.9767], style: 'ribbon', tiers: [[26, 9, 49]], tint: 0xd9dde0 }, // MetLife
  { at: [40.7585, -73.9703], style: 'ribbon', tiers: [[10, 10, 50]], pyramid: [6, 0xd0d4d8] }, // Citigroup
  { at: [40.759, -73.9795], style: 'deco', tiers: [[20, 8, 52]] }, // 30 Rock
  // Jersey City
  { at: [40.7158, -74.0345], style: 'deco', tiers: [[12, 10, 55]], tint: 0xe9e4da }, // 99 Hudson
  { at: [40.7133, -74.0337], style: 'glassGreen', tiers: [[14, 10, 48]] }, // 30 Hudson
  { at: [40.7175, -74.0335], style: 'glassHome', tiers: [[10, 10, 43]] },
  // Brooklyn and Queens
  { at: [40.6905, -73.9825], style: 'glassHome', tiers: [[8, 8, 65]], tint: 0x6f757c }, // The Brooklyn Tower
  { at: [40.6913, -73.9838], style: 'glassDark', tiers: [[9, 9, 44]] },
  { at: [40.6855, -73.9775], style: 'deco', tiers: [[8, 8, 26]], pyramid: [4, 0xc8a85a] }, // Williamsburgh Savings Bank
  { at: [40.748, -73.9415], style: 'glassDark', tiers: [[10, 9, 46]] },
];

// ---------- how tall the city is, where ----------

type HeightFn = (lat: number, lon: number, rand: () => number) => number;

const manhattanHeight: HeightFn = (lat, lon, rand) => {
  if (rand() < 0.04) return 0;
  const fidi = bump(lat, lon, 40.7075, -74.0105, 0.75);
  const batteryParkCity = bump(lat, lon, 40.712, -74.016, 0.45);
  const midtown = bump(lat, lon, 40.756, -73.98, 1.45);
  const hudsonYards = bump(lat, lon, 40.754, -74.001, 0.45);
  const midSouth = bump(lat, lon, 40.743, -73.989, 1.1);
  const uptown = lat > 40.763 ? 5 + rand() * 9 : 0;
  const base = 3 + rand() * 3 + midSouth * (3 + rand() * 9) + uptown;
  const tall = fidi * 44 + batteryParkCity * 24 + midtown * 46 + hudsonYards * 40;
  return base + tall * (0.3 + 0.7 * rand() ** 2);
};

const jerseyHeight: HeightFn = (lat, lon, rand) => {
  const port = lat < 40.69;
  if (rand() < (port ? 0.45 : 0.08)) return 0;
  const exchangePlace = bump(lat, lon, 40.717, -74.0345, 0.5);
  const newport = bump(lat, lon, 40.727, -74.0345, 0.4);
  const journalSquare = bump(lat, lon, 40.733, -74.063, 0.3);
  const base = port ? 1.5 + rand() * 1.5 : 2.2 + rand() * 2;
  return base + (exchangePlace * 40 + newport * 32 + journalSquare * 24) * (0.3 + 0.7 * rand() ** 2);
};

const brooklynHeight: HeightFn = (lat, lon, rand) => {
  if (rand() < 0.07) return 0;
  const downtown = bump(lat, lon, 40.692, -73.985, 0.55);
  const dumbo = bump(lat, lon, 40.703, -73.988, 0.35);
  const williamsburg = bump(lat, lon, 40.719, -73.964, 0.3);
  const greenpoint = bump(lat, lon, 40.73, -73.96, 0.25);
  const longIslandCity = bump(lat, lon, 40.747, -73.945, 0.5);
  const tall = downtown * 38 + dumbo * 9 + williamsburg * 24 + greenpoint * 22 + longIslandCity * 40;
  return 2.2 + rand() * 2 + tall * (0.3 + 0.7 * rand() ** 2);
};

const statenHeight: HeightFn = (lat, lon, rand) => {
  const stGeorge = bump(lat, lon, 40.644, -74.076, 0.45);
  if (rand() > 0.35 + stGeorge) return 0;
  return 1.5 + rand() * 1.5 + stGeorge * 9 * rand();
};

// ---------- build ----------

export function buildCity(loadTexture: (file: string, srgb: boolean) => THREE.Texture, ground: Ground): THREE.Group {
  const city = new THREE.Group();
  const rand = mulberry32(2026);

  const walls = {} as Record<StyleKey, Blocks>;
  for (const key of Object.keys(STYLES) as StyleKey[]) walls[key] = new Blocks(STYLES[key].tile);
  const roofs = new Blocks(1, (x, z) => photoUV(WIDE, x, z));
  const roofsCore = new Blocks(1, (x, z) => photoUV(CORE, x, z));
  const WHITE = new THREE.Color(0xffffff);
  const plain = new Blocks();
  const mirror = new Blocks(5);

  const roofTints = [0x4a4a48, 0x5c5b57, 0x3f4144, 0x6b6861, 0x57504a].map((h) => new THREE.Color(h));
  const dark = new THREE.Color(0x3c4044);
  const pickFrom = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)] as T;

  /** One building: stacked tiers in one facade, with a roof and what stands on it. */
  const building = (
    x: number, z: number, rot: number, key: StyleKey, tiers: [number, number, number][], tint?: number, clutter = true,
  ): number => {
    const style: Style = STYLES[key];
    const bay = style.tile / style.cols;
    const floor = style.tile / style.rows;
    const colour = new THREE.Color(tint ?? pickFrom(style.tints)).multiplyScalar(0.74 + rand() * 0.2);
    const roofColour = pickFrom(roofTints);
    const [lat0, lon0] = toLL(x, z);
    const roof = inBox(CORE, lat0, lon0, 0.002) ? roofsCore : roofs;
    let y = BASE;
    let topW = 1;
    let topD = 1;
    for (const [w0, d0, h0] of tiers) {
      const w = Math.max(bay * 2, Math.round(w0 / bay) * bay);
      const d = Math.max(bay * 2, Math.round(d0 / bay) * bay);
      const h = Math.max(floor * 2, Math.round(h0 / floor) * floor);
      walls[key].box(x, y, z, w, h, d, colour, rot, roof, WHITE);
      y += h;
      topW = w;
      topD = d;
    }
    if (clutter && topW > 3 && topD > 3) {
      // Lift machinery, and now and then a water tank.
      plain.box(x, y, z, topW * (0.3 + rand() * 0.3), 0.6 + rand() * 1.2, topD * (0.3 + rand() * 0.3), roofColour, rot);
      if (rand() < 0.3) plain.box(x + topW * 0.3, y, z + topD * 0.25, 0.8, 1.5, 0.8, new THREE.Color(0x5a4636), rot);
    }
    return y;
  };

  const TURN: Record<Region, number> = {
    manhattan: THREE.MathUtils.degToRad(-29),
    jersey: THREE.MathUtils.degToRad(-10),
    brooklyn: THREE.MathUtils.degToRad(20),
    staten: THREE.MathUtils.degToRad(15),
    governors: THREE.MathUtils.degToRad(-35),
    none: 0,
  };
  const turnOf = (x: number, z: number): number => TURN[regionOf(...toLL(x, z))];

  const styleFor = (h: number): StyleKey => {
    const r = rand();
    if (h < 7) return r < 0.55 ? 'brick' : r < 0.85 ? 'brickPier' : 'ribbon';
    if (h < 20) return r < 0.25 ? 'brick' : r < 0.45 ? 'brickPier' : r < 0.7 ? 'deco' : r < 0.85 ? 'ribbon' : 'glassHome';
    return r < 0.25 ? 'glassDark' : r < 0.45 ? 'glassGreen' : r < 0.6 ? 'glassHome' : r < 0.85 ? 'deco' : 'ribbon';
  };

  const marks = LANDMARKS.map((m) => ll(m.at[0], m.at[1]));
  const nearLandmark = (x: number, z: number, r: number): boolean =>
    marks.some(([mx, mz]) => (mx - x) ** 2 + (mz - z) ** 2 < r * r);

  /** Covers one shore with city blocks on a street grid turned by `rot`, wherever the photograph shows built land. */
  const fill = (name: Region, heightAt: HeightFn, reach = 1600): void => {
    const rot = TURN[name];
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const world = (u: number, v: number): XZ => [u * c + v * s, -u * s + v * c];
    let u0 = -Infinity;
    let u1 = Infinity;
    let v0 = -Infinity;
    let v1 = Infinity;
    const bw = 48; // block, across town
    const bd = 13; // block, along the avenue
    const stepU = bw + 7;
    const stepV = bd + 3.5;
    const lim = reach + 60;
    u0 = Math.max(u0, -lim);
    v0 = Math.max(v0, -lim);
    u1 = Math.min(u1, lim);
    v1 = Math.min(v1, lim);
    for (let u = u0 + stepU / 2; u < u1; u += stepU) {
      for (let v = v0 + stepV / 2; v < v1; v += stepV) {
        const [x, z] = world(u, v);
        const far = Math.hypot(x, z);
        if (far > reach) continue;
        const corners: XZ[] = [world(u - bw / 2, v - bd / 2), world(u + bw / 2, v - bd / 2), world(u + bw / 2, v + bd / 2), world(u - bw / 2, v + bd / 2)];
        const [lat, lon] = toLL(x, z);
        if (regionOf(lat, lon) !== name || !ground.land(x, z) || ground.green(x, z)) continue;
        if (corners.some(([px, pz]) => !ground.land(px, pz)) || nearLandmark(x, z, 8)) continue;
        const h = heightAt(lat, lon, rand);
        if (h <= 0) continue;

        if (h < 8) {
          // Row houses and walk-ups filling the block.
          const nu = far > 800 ? 1 : 2 + Math.floor(rand() * 3);
          const nv = far > 800 ? 1 : 2;
          const key = styleFor(h);
          for (let i = 0; i < nu; i++) {
            for (let j = 0; j < nv; j++) {
              const [lx, lz] = world(u - bw / 2 + ((i + 0.5) * bw) / nu, v - bd / 2 + ((j + 0.5) * bd) / nv);
              building(lx, lz, rot, rand() < 0.7 ? key : styleFor(h), [[bw / nu, bd / nv, h * (0.7 + rand() * 0.6)]], undefined, far < 500);
            }
          }
        } else {
          // Towers, each on its own lot.
          const n = 3 + Math.floor(rand() * 2);
          for (let i = 0; i < n; i++) {
            const lot = bw / n;
            const [lx, lz] = world(u - bw / 2 + (i + 0.5) * lot, v + (rand() - 0.5) * 1.5);
            const th = h * (0.55 + rand() * 0.7);
            const key = styleFor(th);
            const w = lot * (0.6 + rand() * 0.32);
            const d = bd * (0.72 + rand() * 0.25);
            const tiers: [number, number, number][] = [];
            if (th > 26 && rand() < 0.6) {
              // Setbacks, as the 1916 zoning law made them.
              const steps = 2 + Math.floor(rand() * 2);
              let left = th;
              let ww = w;
              let dd = d;
              for (let k = 0; k < steps; k++) {
                const part = k === steps - 1 ? left : left * (0.45 + rand() * 0.25);
                tiers.push([ww, dd, part]);
                left -= part;
                ww *= 0.74;
                dd *= 0.78;
              }
            } else {
              tiers.push([w, d, th]);
            }
            const top = building(lx, lz, rot, key, tiers);
            if (th > 40 && rand() < 0.35) plain.box(lx, top, lz, 0.5, 5 + rand() * 9, 0.5, dark, rot);
          }
        }
      }
    }
  };

  fill('manhattan', manhattanHeight, 2000);
  fill('jersey', jerseyHeight);
  fill('brooklyn', brooklynHeight);
  fill('staten', statenHeight);
  fill('governors', (_lat, _lon, r) => (r() < 0.25 ? 0 : 1.8 + r() * 1.6));

  // The landmarks.
  for (const m of LANDMARKS) {
    const [x, z] = ll(m.at[0], m.at[1]);
    const rot = turnOf(x, z);
    if (m.custom === 'onewtc') {
      oneWorldTrade(x, z, rot, mirror, plain);
      continue;
    }
    let y = building(x, z, rot, m.style, m.tiers, m.tint, false);
    const top = m.tiers[m.tiers.length - 1] ?? [6, 6, 0];
    if (m.pyramid) {
      plain.pyramid(x, y, z, top[0], top[1], m.pyramid[0], new THREE.Color(m.pyramid[1]), rot);
      y += m.pyramid[0] * 0.85;
    }
    if (m.spire) {
      plain.box(x, y, z, 1.6, m.spire * 0.25, 1.6, dark, rot);
      plain.box(x, y, z, 0.5, m.spire, 0.5, dark, rot);
    }
  }

  // Ferry terminals, Ellis Island's hall, a fort and a railway terminal.
  const brickRed = new THREE.Color(0x9a4a35);
  {
    const [x, z] = ll(40.7012, -74.0131);
    building(x, z + 4, THREE.MathUtils.degToRad(-29), 'ribbon', [[26, 16, 4.5]], 0xd6e6ea, false);
    const [sx, sz] = ll(40.6441, -74.0728);
    building(sx, sz, THREE.MathUtils.degToRad(15), 'ribbon', [[30, 14, 4]], 0xd6e6ea, false);
    const [ex, ez] = ll(40.6992, -74.0397);
    building(ex, ez, 0, 'brick', [[24, 9, 4.2]], 0xd9a48f, false);
    for (const [dx, dz] of [[-8, -3], [8, -3], [-8, 3], [8, 3]] as XZ[]) {
      plain.box(ex + dx, BASE, ez + dz, 2.4, 7, 2.4, brickRed);
      plain.pyramid(ex + dx, BASE + 7, ez + dz, 2.8, 2.8, 2.2, new THREE.Color(COPPER));
    }
    const [tx, tz] = ll(40.7072, -74.0352);
    building(tx, tz, THREE.MathUtils.degToRad(-10), 'brick', [[22, 10, 4.5]], 0xd9a48f, false);
    plain.pyramid(tx, 5.5, tz, 6, 6, 5, new THREE.Color(0x4f5a55), THREE.MathUtils.degToRad(-10));
  }

  // Lit windows for the night: a scatter of warm and cool panes, laid over every facade.
  const litCanvas = document.createElement('canvas');
  litCanvas.width = litCanvas.height = 256;
  const lit = litCanvas.getContext('2d');
  if (lit) {
    lit.fillStyle = '#000';
    lit.fillRect(0, 0, 256, 256);
    const paneColours = ['#ffd9a0', '#ffe8c4', '#fff4e0', '#d6e6ff', '#ffc978'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (rand() > 0.38) continue;
        lit.fillStyle = pickFrom(paneColours);
        lit.globalAlpha = 0.45 + rand() * 0.55;
        lit.fillRect(x * 16 + 4, y * 16 + 4, 9, 9);
      }
    }
  }
  const litWindows = new THREE.CanvasTexture(litCanvas);
  litWindows.wrapS = litWindows.wrapT = THREE.RepeatWrapping;
  litWindows.colorSpace = THREE.SRGBColorSpace;
  const lamps: THREE.MeshStandardMaterial[] = [];
  for (const key of Object.keys(STYLES) as StyleKey[]) {
    const style: Style = STYLES[key];
    const material = new THREE.MeshStandardMaterial({
      map: loadTexture(`facades/${style.file}.jpg`, true),
      vertexColors: true,
      metalness: style.metalness,
      roughness: style.roughness,
      emissive: 0xffffff,
      emissiveMap: litWindows,
      emissiveIntensity: 0,
    });
    material.userData.glow = 1.6;
    lamps.push(material);
    city.add(walls[key].mesh(material));
  }
  // One World Trade's plain mirror glass gets the same lit floors, and a beacon on its spire.
  const mirrorGlass = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.95,
    roughness: 0.1,
    emissive: 0xffffff,
    emissiveMap: litWindows,
    emissiveIntensity: 0,
  });
  mirrorGlass.userData.glow = 1.3;
  const beacon = new THREE.MeshStandardMaterial({ color: 0x555555, emissive: 0xfff4e0, emissiveIntensity: 0 });
  beacon.userData.glow = 6;
  lamps.push(mirrorGlass, beacon);
  {
    const [bx, bz] = ll(40.7127, -74.0134);
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.9, 21, 0.9), beacon);
    light.position.set(bx, BASE + 83.5 + 3.6 + 10.5, bz);
    city.add(light);
  }
  city.userData.lamps = lamps;
  city.add(
    roofs.mesh(new THREE.MeshStandardMaterial({ map: loadTexture('aerial/wide.jpg', true), roughness: 0.95 })),
    roofsCore.mesh(new THREE.MeshStandardMaterial({ map: loadTexture('aerial/core.jpg', true), roughness: 0.95 })),
    plain.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })),
    mirror.mesh(mirrorGlass),
  );

  // Castle Williams on Governors Island.
  {
    const [x, z] = ll(40.6927, -74.0192);
    const fort = new THREE.Mesh(
      new THREE.CylinderGeometry(7, 7, 3.2, 32),
      new THREE.MeshStandardMaterial({ color: 0x8a5a45, roughness: 0.95 }),
    );
    fort.position.set(x, BASE + 1.6, z);
    city.add(fort);
  }

  // The ground: the photographs themselves, cut out along the shore.
  const photo = (b: Box, name: string, y: number): void => {
    const [x0, z0] = ll(b.south, b.west);
    const [x1, z1] = ll(b.north, b.east);
    const geo = new THREE.PlaneGeometry(x1 - x0, z0 - z1);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        map: loadTexture(`aerial/${name}.jpg`, true),
        alphaMap: loadTexture(`aerial/${name}_mask.png`, false),
        alphaTest: 0.5,
        roughness: 1,
      }),
    );
    mesh.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    city.add(mesh);
  };
  photo(WIDE, 'wide', BASE);
  photo(CORE, 'core', BASE + 0.04);

  // Bridges.
  city.add(
    suspensionBridge(ll(40.70721, -73.99797), ll(40.70461, -73.99457), { towerH: 17, deckY: 8.2, width: 5.2, colour: 0x8b7b68, stone: true }), // Brooklyn
    suspensionBridge(ll(40.70883, -73.99148), ll(40.70518, -73.98922), { towerH: 20.5, deckY: 8.6, width: 7.5, colour: 0x5f7896, stone: false }), // Manhattan
    suspensionBridge(ll(40.71442, -73.97522), ll(40.71273, -73.9698), { towerH: 19, deckY: 8.4, width: 7, colour: 0x7c7f82, stone: false }), // Williamsburg
    suspensionBridge(ll(40.6041, -74.05278), ll(40.60857, -74.03828), { towerH: 42, deckY: 14, width: 7, colour: 0x8e9ea8, stone: false }), // Verrazzano
  );

  return city;
}

/** A square at the bottom turning into a square set at 45 degrees at the top: eight tall triangles of glass. */
function oneWorldTrade(x: number, z: number, rot: number, mirror: Blocks, plain: Blocks): void {
  const glass = new THREE.Color(0xbcd4e6);
  const w = 12.6;
  const base = BASE;
  const podium = 11;
  const top = 83.5;
  mirror.box(x, base, z, w, podium, w, new THREE.Color(0xa9c0d2), rot);
  const ring = (y: number, r: number, offset: number): THREE.Vector3[] =>
    [0, 1, 2, 3].map((i) => {
      const a = offset + (i * Math.PI) / 2 - rot;
      return new THREE.Vector3(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    });
  const low = ring(base + podium, w * Math.SQRT1_2, Math.PI / 4);
  const high = ring(top, w / 2, Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const a = low[i];
    const b = low[(i + 1) % 4];
    const up = high[i];
    const next = high[(i + 1) % 4];
    if (!a || !b || !up || !next) continue;
    mirror.tri(a, b, up, glass, x, z);
    mirror.tri(up, next, b, glass, x, z);
  }
  const grey = new THREE.Color(0xc8ccd0);
  plain.box(x, top, z, w * 0.72, 1.2, w * 0.72, grey, rot + Math.PI / 4);
  plain.box(x, top + 1.2, z, 2.6, 2.4, 2.6, grey, rot);
  plain.box(x, top + 3.6, z, 0.7, 21, 0.7, grey, rot);
}

interface BridgeSpec {
  towerH: number;
  deckY: number;
  width: number;
  colour: number;
  stone: boolean;
}

function suspensionBridge(a: XZ, b: XZ, spec: BridgeSpec): THREE.Group {
  const bridge = new THREE.Group();
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const span = Math.hypot(dx, dz);
  const side = span * 0.45;
  bridge.position.set(a[0], 0, a[1]);
  bridge.rotation.y = Math.atan2(-dz, dx);

  const mat = new THREE.MeshStandardMaterial({ color: spec.colour, roughness: 0.85, metalness: spec.stone ? 0 : 0.3 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x4a4d50, roughness: 0.9 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(span + side * 2, 0.9, spec.width), deckMat);
  deck.position.set(span / 2, spec.deckY, 0);
  bridge.add(deck);

  for (const tx of [0, span]) {
    if (spec.stone) {
      // Masonry tower with two pointed openings, kept simple: three piers and a head.
      for (const pz of [-spec.width / 2 - 0.4, 0, spec.width / 2 + 0.4]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(3.2, spec.towerH, 1.3), mat);
        pier.position.set(tx, spec.towerH / 2, pz);
        bridge.add(pier);
      }
      const head = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.4, spec.width + 2.4), mat);
      head.position.set(tx, spec.towerH - 1.7, 0);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(4, spec.deckY, spec.width + 3), mat);
      foot.position.set(tx, spec.deckY / 2, 0);
      bridge.add(head, foot);
    } else {
      for (const pz of [-spec.width / 2, spec.width / 2]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(1.6, spec.towerH, 1.3), mat);
        leg.position.set(tx, spec.towerH / 2, pz);
        bridge.add(leg);
      }
      for (const y of [spec.towerH - 0.8, spec.deckY + (spec.towerH - spec.deckY) * 0.45, spec.deckY - 1.2]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, spec.width), mat);
        beam.position.set(tx, y, 0);
        bridge.add(beam);
      }
    }
  }

  // Cables and hangers.
  const lineMat = new THREE.LineBasicMaterial({ color: 0x3a3d40 });
  const cableY = (x: number): number => {
    const low = spec.deckY + 1.2;
    if (x < 0) return spec.towerH + (low - spec.towerH) * (-x / side) ** 1.4;
    if (x > span) return spec.towerH + (low - spec.towerH) * ((x - span) / side) ** 1.4;
    const k = (x - span / 2) / (span / 2);
    return low + (spec.towerH - low) * k * k;
  };
  for (const pz of [-spec.width / 2, spec.width / 2]) {
    const cable: THREE.Vector3[] = [];
    const hangers: THREE.Vector3[] = [];
    const steps = 72;
    for (let i = 0; i <= steps; i++) {
      const x = -side + ((span + side * 2) * i) / steps;
      const y = cableY(x);
      cable.push(new THREE.Vector3(x, y, pz));
      if (i % 2 === 0) hangers.push(new THREE.Vector3(x, y, pz), new THREE.Vector3(x, spec.deckY, pz));
    }
    bridge.add(
      new THREE.Line(new THREE.BufferGeometry().setFromPoints(cable), lineMat),
      new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(hangers), lineMat),
    );
  }
  return bridge;
}
