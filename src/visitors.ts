// The visitors' boats: white sightseeing ferries on the real round trip, The Battery -> Liberty Island ->
// Ellis Island -> The Battery. Each one ties up at the island's pier, lets a party of visitors off to see the
// monument, and takes the earlier party home.
import * as THREE from 'three';
import { mulberry32, type XZ } from './city';

// The pier on the west of the island, as built in main.ts.
const PIER_END: XZ = [-53.1, 22.1];
const PIER_FOOT: XZ = [-37.5, 6.5];
const PIER_DECK = 1.2;
const GROUND = 1.5;

const BATTERY: XZ = [436, -278];
const ISLAND_BERTH: XZ = [-55.6, 24.6];
const ELLIS: XZ = [140, -215];

/** The round trip, as a closed loop. The three berths are on it. */
export const VISITOR_ROUTE: XZ[] = [
  BATTERY, [400, -240], [150, -60], [40, 70], [-28, 60], ISLAND_BERTH, [-92, -12], [-70, -92], [40, -118], [132, -160], ELLIS, [300, -275],
];

const SPEED = 11;
const DWELL = { battery: 14, island: 30, ellis: 8 };
const PARTY = 22; // visitors in one party
const WALK = 3; // units a second
const FIRST_LANDING = 22; // seconds after the page opens

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('No 2d canvas');
  draw(ctx);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const COATS = [0xc0392b, 0x2e6fb5, 0xe2b23a, 0x3f8f5a, 0x7a4fa3, 0xe07b39, 0x2b2d42, 0xd9d9d9, 0x1f9aa8, 0xb84a7a].map(
  (h) => new THREE.Color(h),
);

function buildBoat(lamps: THREE.MeshStandardMaterial[], rand: () => number): THREE.Group {
  const boat = new THREE.Group();
  const hull = new THREE.Group(); // the part that bobs
  boat.add(hull);

  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.5 });
  const navy = new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.6 });
  const deckGrey = new THREE.MeshStandardMaterial({ color: 0xa9adb0, roughness: 0.85 });

  const L = 13;
  const W = 4;
  const shape = new THREE.Shape();
  shape.moveTo(-L / 2, -W / 2);
  shape.lineTo(L / 2 - 3.5, -W / 2);
  shape.quadraticCurveTo(L / 2 - 0.5, -W / 2, L / 2, 0);
  shape.quadraticCurveTo(L / 2 - 0.5, W / 2, L / 2 - 3.5, W / 2);
  shape.lineTo(-L / 2, W / 2);
  shape.closePath();
  const lower = new THREE.ExtrudeGeometry(shape, { depth: 0.7, bevelEnabled: false }).rotateX(-Math.PI / 2);
  const upper = new THREE.ExtrudeGeometry(shape, { depth: 0.8, bevelEnabled: false }).rotateX(-Math.PI / 2);
  const keel = new THREE.Mesh(lower, navy);
  keel.position.y = -0.4;
  const topsides = new THREE.Mesh(upper, white);
  topsides.position.y = 0.3;
  hull.add(keel, topsides);

  const cabin = (n: number): THREE.MeshStandardMaterial => {
    const paint = (bg: string, pane: string) => (c: CanvasRenderingContext2D) => {
      c.fillStyle = bg;
      c.fillRect(0, 0, 64 * n, 64);
      c.fillStyle = pane;
      for (let i = 0; i < n; i++) c.fillRect(i * 64 + 10, 14, 44, 32);
    };
    const m = new THREE.MeshStandardMaterial({
      map: canvasTexture(64 * n, 64, paint('#f2f2ee', '#22313f')),
      roughness: 0.5,
      emissive: 0xffffff,
      emissiveMap: canvasTexture(64 * n, 64, paint('#000', '#ffe2b0')),
      emissiveIntensity: 0,
    });
    m.userData.glow = 2.2;
    lamps.push(m);
    return m;
  };
  const deck = (len: number, h: number, wid: number, x: number, y: number, n: number): void => {
    const side = cabin(n);
    const end = cabin(2);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, wid), [end, end, deckGrey, deckGrey, side, side]);
    m.position.set(x, y + h / 2, 0);
    hull.add(m);
  };
  deck(9.4, 1.0, 3.6, -0.8, 1.1, 10);
  deck(6.6, 0.95, 3.4, -1.6, 2.1, 7);
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 2.2), cabin(2));
  bridge.position.set(2.2, 3.45, 0);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.16, 3.66), navy);
  stripe.position.set(-0.8, 2.08, 0);
  hull.add(bridge, stripe);

  // Sightseers on the open top deck.
  const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.55, 0.22), new THREE.MeshStandardMaterial({ roughness: 0.8 }), 26);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < crowd.count; i++) {
    m4.makeTranslation(-4.6 + rand() * 5.6, 3.33, (rand() - 0.5) * 2.9);
    crowd.setMatrixAt(i, m4);
    crowd.setColorAt(i, COATS[Math.floor(rand() * COATS.length)] ?? new THREE.Color(0xffffff));
  }
  hull.add(crowd);

  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 6),
    new THREE.MeshBasicMaterial({
      map: canvasTexture(256, 64, (c) => {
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
      }),
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
    }),
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(-L / 2 - 14, 0.12, 0);
  boat.add(wake);

  boat.userData.hull = hull;
  boat.userData.wake = wake;
  return boat;
}

export function createVisitors(world: THREE.Group, lamps: THREE.MeshStandardMaterial[]): (t: number) => void {
  const rand = mulberry32(77);
  const route = new THREE.CatmullRomCurve3(VISITOR_ROUTE.map(([x, z]) => new THREE.Vector3(x, 0, z)), true);
  const length = route.getLength();

  // Where the berths are along the loop.
  const along = ([x, z]: XZ): number => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i <= 3000; i++) {
      const p = route.getPointAt(i / 3000);
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i / 3000;
      }
    }
    return best;
  };
  const uIsland = along(ISLAND_BERTH);
  const uEllis = along(ELLIS);
  const legs = [
    { from: 0, to: uIsland, wait: DWELL.battery },
    { from: uIsland, to: uEllis, wait: DWELL.island },
    { from: uEllis, to: 1, wait: DWELL.ellis },
  ].map((leg) => ({ ...leg, time: ((leg.to - leg.from) * length) / SPEED }));
  const cycle = legs.reduce((sum, leg) => sum + leg.wait + leg.time, 0);
  const reachesIsland = (legs[0]?.wait ?? 0) + (legs[0]?.time ?? 0);

  const glide = (s: number): number => s - Math.sin(s * Math.PI * 2) / (Math.PI * 2);
  /** Where a boat is on the loop at its own time, and whether it is under way. */
  const sail = (time: number): { u: number; moving: boolean } => {
    let tt = ((time % cycle) + cycle) % cycle;
    for (const leg of legs) {
      if (tt < leg.wait) return { u: leg.from, moving: false };
      tt -= leg.wait;
      if (tt < leg.time) return { u: leg.from + (leg.to - leg.from) * glide(tt / leg.time), moving: true };
      tt -= leg.time;
    }
    return { u: 0, moving: false };
  };

  // Two boats, half a round apart, so one lands at the island every half round.
  const half = cycle / 2;
  const boats = [0, 1].map((i) => {
    const boat = buildBoat(lamps, rand);
    world.add(boat);
    return { boat, offset: reachesIsland - FIRST_LANDING + i * half };
  });

  // The visitors ashore: two parties, taking turns on the island.
  const people = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.3, 0.75, 0.3),
    new THREE.MeshStandardMaterial({ roughness: 0.8 }),
    PARTY * 2,
  );
  people.castShadow = true;
  people.frustumCulled = false;
  world.add(people);
  const spots: THREE.Vector3[] = [];
  while (spots.length < PARTY * 2) {
    // Somewhere on the lawn between the pier and the fort, facing the monument.
    const a = THREE.MathUtils.degToRad(105 + rand() * 130);
    const r = 27 + rand() * 7;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const alongIsland = ((x + 15.5) * -1 + (z + 15.5) * -1) * Math.SQRT1_2;
    const acrossIsland = ((x + 15.5) * -1 + (z + 15.5)) * Math.SQRT1_2;
    if ((alongIsland / 56) ** 2 + (acrossIsland / 35) ** 2 < 1) spots.push(new THREE.Vector3(x, GROUND, z));
    people.setColorAt(spots.length - 1, COATS[Math.floor(rand() * COATS.length)] ?? new THREE.Color(0xffffff));
  }
  const end = new THREE.Vector3(PIER_END[0], PIER_DECK, PIER_END[1]);
  const foot = new THREE.Vector3(PIER_FOOT[0], PIER_DECK, PIER_FOOT[1]);
  const pierLength = end.distanceTo(foot);

  const place = new THREE.Matrix4();
  const where = new THREE.Vector3();
  const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
  /** A point `d` units from the gangway along pier and lawn to the visitor's own spot; null once past either end. */
  const onPath = (d: number, spot: THREE.Vector3): THREE.Vector3 | null => {
    if (d < 0) return null;
    if (d < pierLength) return where.lerpVectors(end, foot, d / pierLength);
    const rest = foot.distanceTo(spot);
    return where.lerpVectors(foot, spot, Math.min(1, (d - pierLength) / rest));
  };

  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  return (t: number): void => {
    boats.forEach(({ boat, offset }, i) => {
      const { u, moving } = sail(t + offset);
      route.getPointAt(u % 1, point);
      route.getTangentAt(u % 1, tangent);
      boat.position.copy(point);
      boat.rotation.y = Math.atan2(-tangent.z, tangent.x);
      const hull = boat.userData.hull as THREE.Group;
      hull.position.y = Math.sin(t * 1.1 + i * 3) * 0.1;
      hull.rotation.x = Math.sin(t * 0.8 + i * 3) * 0.015;
      (boat.userData.wake as THREE.Mesh).visible = moving;
    });

    // Landing number `e` is the one going on now, or the last one. Even landings bring party 0 and take party 1.
    const e = Math.floor((t - FIRST_LANDING + 12) / half);
    const landed = FIRST_LANDING + e * half;
    for (let n = 0; n < PARTY * 2; n++) {
      const party = n < PARTY ? 0 : 1;
      const i = n % PARTY;
      const spot = spots[n];
      if (!spot) continue;
      let at: THREE.Vector3 | null;
      if (e < 0) {
        at = party === 1 ? spot : null; // before the first boat: one party is already there
      } else if (((e % 2) + 2) % 2 === party) {
        at = onPath((t - landed - 3 - i * 0.25) * WALK, spot); // coming ashore
      } else {
        const back = (t - landed + 10 - i * 0.2) * WALK; // going home: the path, walked the other way
        const whole = pierLength + foot.distanceTo(spot);
        at = back < 0 ? spot : back > whole ? null : onPath(whole - back, spot);
      }
      if (at) {
        const step = at === spot ? 0 : Math.abs(Math.sin(t * 9 + n)) * 0.06;
        place.makeTranslation(at.x, at.y + 0.375 + step, at.z);
        people.setMatrixAt(n, place);
      } else {
        people.setMatrixAt(n, HIDDEN);
      }
    }
    people.instanceMatrix.needsUpdate = true;
  };
}
