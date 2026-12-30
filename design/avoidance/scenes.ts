/** Scenes that are hard on units. A cell of a map is one unit of length, and cell (x, y) is around (x, y). */
import { Nav } from "arcadekit/navigation"
import type { Scene, Unit } from "./adapter.ts"

type Point = Scene["units"][number]["goal"]
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
let s = 1
export const seed = (n: number) => { s = n }
export const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32 }
const u = (x: number, y: number, gx: number, gy: number, more: Partial<Unit> = {}): Unit => ({ x, y, radius: 0.4, speed: 2, goal: { x: gx, y: gy }, ...more })
const circle = (n: number, r: number, jitter = 0): Unit[] => Array.from({ length: n }, (_, i) => {
  const a = 2 * Math.PI * i / n, x = Math.cos(a) * r + rnd() * jitter, y = Math.sin(a) * r + rnd() * jitter
  return u(x, y, -Math.cos(a) * r, -Math.sin(a) * r)
})
const room = (w: number, h: number, wall: (x: number, y: number) => boolean = () => false) =>
  Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => wall(x, y) ? 0 : 1))
const block = (n: number, x0: number, y0: number, gx: number, gy: number, columns: number): Unit[] => Array.from({ length: n }, (_, i) =>
  u(x0 + i % columns, y0 + Math.floor(i / columns), gx + i % columns, gy + Math.floor(i / columns)))
export const ring = (n: number, r: number, radius = 0.4, speed = 2): Unit[] => Array.from({ length: n }, (_, i) => {
  const a = i / n * 2 * Math.PI, x = r * Math.cos(a), y = r * Math.sin(a)
  return { x, y, radius, speed, goal: { x: -x, y: -y } }
})
const wall = (gaps: number[], w = 21, h = 12, at = 9) => { const g = room(w, h); for (let y = 0; y < h; y++) if (!gaps.includes(y)) g[y]![at] = 0; return g }
/** Rooms of nine cells with doors of two in most walls. */
const maze = (w: number, h: number) => { const g = room(w, h); for (let k = 10; k < w; k += 10) for (let i = 0; i < h; i++) { g[i]![k] = 0; g[k]![i] = 0 }
  for (let k = 10; k < w; k += 10) for (let i = 0; i < h; i += 10) { const a = i + 2 + Math.floor(rnd() * 6), b = i + 2 + Math.floor(rnd() * 6); for (const o of [0, 1]) { if (a + o < h) g[a + o]![k] = 1; if (b + o < h) g[k]![b + o] = 1 } } return g }
/** Whether a unit that stands there blocks no door. */
const clear = (g: number[][], [x, y]: [number, number]) => [-2, -1, 0, 1, 2].every(j => [-2, -1, 0, 1, 2].every(i => g[y + j]?.[x + i] !== 0))

/** Units, seconds and a map. */
const large: Record<string, () => [Unit[], number, number[][]?]> = {
  "ring of 60": () => [ring(60, 14), 60],
  "two streams of 30": () => [Array.from({ length: 60 }, (_, i) => { const l = i % 2 ? 1 : -1, y = (Math.floor(i / 2) % 6) - 2.5, x = 6 + Math.floor(i / 12); return u(l * x, y, -l * (6 + 2 * Math.floor(i / 12)), 2 * y) }), 40],
  "same goal, 100": () => [Array.from({ length: 100 }, () => u(rnd() * 40 - 20, rnd() * 40 - 20, 0, 0)), 40],
  "same goal behind a wall": () => { const g = room(30, 30); for (let i = 12; i < 19; i++) g[12]![i] = 0; return [Array.from({ length: 40 }, () => u(rnd() * 28, 16 + rnd() * 13, 15, 13)), 40, g] },
  "formation of 25": () => [Array.from({ length: 25 }, (_, i) => u(i % 5, Math.floor(i / 5), 14 + i % 5, Math.floor(i / 5))), 40],
  "formation of 25, mixed places": () => [Array.from({ length: 25 }, (_, i) => u(i % 5, Math.floor(i / 5), 14 + i * 7 % 25 % 5, Math.floor(i * 7 % 25 / 5))), 60],
  "one large through 60 small": () => [[u(-12, 0, 12, 0, { radius: 2 }), ...Array.from({ length: 60 }, (_, i) => u(-2 + (i % 10) * 1.2, Math.floor(i / 10) * 1.2 - 3, -12 + (i % 10) * 1.8, Math.floor(i / 10) * 1.8 - (i < 30 ? 8 : 1.4)))], 40],
  "30 on a random map": () => {
    const g = room(24, 24)
    for (let i = 0; i < 70; i++) g[Math.floor(rnd() * 24)]![Math.floor(rnd() * 24)] = 0
    const map = Nav.grid(g), units: Unit[] = []
    const spot = () => ({ x: Math.floor(rnd() * 24), y: Math.floor(rnd() * 24) })
    for (let i = 0; i < 600 && units.length < 30; i++) {
      const a = spot(), b = spot(), radius = 0.2 + rnd() * 0.25, far = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y))
      if (units.some(u => far(u, a) < 1 || far(u.goal, b) < 2) || Nav.findPath(map, a, b, { radius })._tag !== "Found") continue
      units.push(u(a.x, a.y, b.x, b.y, { radius, speed: 1 + rnd() * 3 }))
    }
    return [units, 60, g]
  },
  "player through 30 walkers": () => [[u(-16.5, 0.3, 12, 0, { stubborn: true, speed: 3 }), ...Array.from({ length: 30 }, (_, i) => u(i % 5 * 1.2 - 2.4, -8 - Math.floor(i / 5) * 1.2, (i % 5) * 1.6 - 3.2, 18 - Math.floor(i / 5) * 1.6))], 25],
  "player through 25 that stand": () => [[u(-6, 0, 6, 0, { stubborn: true, speed: 3 }), ...Array.from({ length: 25 }, (_, i) => u(i % 5 - 2, Math.floor(i / 5) - 2, i % 5 - 2.001, Math.floor(i / 5) - 2))], 15],
  "door of 1, 20 one way": () => [Array.from({ length: 20 }, (_, i) => u(1 + i % 4, 1 + Math.floor(i / 4) * 1.5, 12 + 2 * (i % 4), 1 + 2 * Math.floor(i / 4))), 40, wall([5])],
  "door of 1, 12 both ways": () => [Array.from({ length: 12 }, (_, i) => i % 2 ? u(2 + i % 4, 2 + Math.floor(i / 4) * 2, 18 - 2 * (i % 4), 2 + Math.floor(i / 4) * 3) : u(18 - i % 4, 2 + Math.floor(i / 4) * 2, 2 + 2 * (i % 4), 2 + Math.floor(i / 4) * 3)), 60, wall([5], 20)],
  "door of 2, 24 both ways": () => [Array.from({ length: 24 }, (_, i) => i % 2 ? u(1 + i % 4, 1 + Math.floor(i / 4) * 1.5, 18 - 2 * (i % 4), 1 + Math.floor(i / 4) * 2) : u(19 - i % 4, 1 + Math.floor(i / 4) * 1.5, 1 + 2 * (i % 4), 1 + Math.floor(i / 4) * 2)), 60, wall([5, 6], 20)],
  "corridor of 3, 30 both ways": () => { const g = room(30, 11); for (let x = 9; x < 21; x++) for (let y = 0; y < 11; y++) if (y < 4 || y > 6) g[y]![x] = 0; return [Array.from({ length: 30 }, (_, i) => i % 2 ? u(1 + (i % 6), 1 + Math.floor(i / 6) * 2, 28 - (i % 6), 1 + Math.floor(i / 6) * 2) : u(28 - (i % 6), 1 + Math.floor(i / 6) * 2, 1 + (i % 6), 1 + Math.floor(i / 6) * 2)), 60, g] },
  "corridor of 1, 4 both ways": () => { const g = room(24, 5); for (let x = 8; x < 16; x++) for (let y = 0; y < 5; y++) if (y !== 2) g[y]![x] = 0; return [[u(2, 2, 21, 2), u(21, 2, 2, 2), u(3, 1, 20, 1), u(20, 1, 3, 1)], 60, g] },
  "80 in rooms with doors": () => { const g = maze(41, 41), free: [number, number][] = []; g.forEach((r, y) => r.forEach((c, x) => { if (c) free.push([x, y]) })); const mix = () => free.map(p => [rnd(), p] as const).sort((a, b) => a[0] - b[0]).map(([, p]) => p); const a = mix(), b: [number, number][] = []; for (const p of mix()) if (b.length < 80 && b.every(q => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) > 1) && clear(g, p)) b.push(p); return [b.map((q, i) => u(...a[i]!, ...q, { radius: 0.35 })), 90, g] },
  "random 200": () => {
    const spots = (n: number, far: number) => { const all: [number, number][] = []; while (all.length < n) { const p: [number, number] = [rnd() * 40, rnd() * 40]; if (all.every(q => Math.hypot(p[0] - q[0], p[1] - q[1]) > far)) all.push(p) } return all }
    const a = spots(200, 1), b = spots(200, 1.7)
    return [a.map((p, i) => u(...p, ...b[i]!)), 60]
  }
}

export const scenes: Record<string, () => Scene> = {
  alone: () => ({ units: [u(0, 0, 10, 3)], ticks: 400, rate: 60 }),
  "head on": () => ({ units: [u(0, 0, 10, 0), u(10, 0, 0, 0)], ticks: 600, rate: 60 }),
  "head on 30Hz": () => ({ units: [u(0, 0, 10, 0), u(10, 0, 0, 0)], ticks: 300, rate: 30 }),
  "head on, diagonal": () => ({ units: [u(0, 0, 7, 7), u(7, 7, 0, 0)], ticks: 600, rate: 60 }),
  "head on, big and small": () => ({ units: [u(0, 0, 14, 0, { radius: 1.5, speed: 1.5 }), u(14, 0, 0, 0, { radius: 0.3, speed: 3 })], ticks: 900, rate: 60 }),
  crossing: () => ({ units: [u(0, 5, 10, 5), u(5, 0, 5, 10)], ticks: 600, rate: 60 }),
  overtake: () => ({ units: [u(0, 0, 20, 0, { speed: 1 }), u(-3, 0, 17, 0, { speed: 3 })], ticks: 1500, rate: 60 }),
  "parked in the way": () => ({ units: [u(5, 0, 5, 0), u(0, 0, 10, 0)], ticks: 700, rate: 60 }),
  "parked wall of 5": () => ({ units: [u(0, 0, 10, 0), ...[-2, -1, 0, 1, 2].map(y => u(5, y, 5, y))], ticks: 1200, rate: 60 }),
  "stubborn head on": () => ({ units: [u(0, 0, 10, 0, { stubborn: true }), u(10, 0, 0, 0)], ticks: 700, rate: 60 }),
  "stubborn through a crowd": () => ({ units: [u(-6, 1.5, 12, 1.5, { stubborn: true, speed: 3 }), ...block(16, 0, 0, 0, 0, 4)], ticks: 900, rate: 60 }),
  "circle of 8": () => ({ units: circle(8, 6), ticks: 1500, rate: 60 }),
  "circle of 8, 30Hz": () => ({ units: circle(8, 6), ticks: 750, rate: 30 }),
  "circle of 40": () => ({ units: circle(40, 12), ticks: 2400, rate: 60 }),
  "circle of 40, uneven": () => ({ units: circle(40, 12, 0.2), ticks: 2400, rate: 60 }),
  "two blocks swap": () => ({ units: [...block(20, 0, 0, 20, 0, 4), ...block(20, 20, 0, 0, 0, 4)], ticks: 2400, rate: 60 }),
  "on top of each other": () => ({ units: [u(0, 0, 8, 0), u(0, 0, 8, 2), u(0, 0, 8, -2)], ticks: 700, rate: 60 }),
  "same goal": () => ({ units: Array.from({ length: 12 }, (_, i) => u(i % 4 * 1.5, Math.floor(i / 4) * 1.5, 12, 1.5)), ticks: 1500, rate: 60 }),
  "doorway, one way": () => ({ rows: room(20, 11, (x, y) => x === 10 && y !== 5), units: block(12, 1, 3, 15, 3, 3), ticks: 2400, rate: 60 }),
  "doorway, both ways": () => ({ rows: room(20, 11, (x, y) => x === 10 && y !== 5), units: [...block(4, 1, 4, 16, 4, 2), ...block(4, 16, 4, 1, 4, 2)], ticks: 3000, rate: 60 }),
  "corridor of 3, both ways": () => ({ rows: room(24, 5, (_, y) => y === 0 || y === 4), units: [...block(6, 1, 1, 20, 1, 2), ...block(6, 20, 1, 1, 1, 2)], ticks: 3000, rate: 60 }),
  "pillars, both ways": () => ({ rows: room(24, 13, (x, y) => x % 4 === 2 && x > 4 && x < 20 && y % 3 === 1), units: [...block(12, 1, 3, 20, 3, 2), ...block(12, 20, 3, 1, 3, 2)], ticks: 3000, rate: 60 }),
  // The same traffic, with goals that leave room to get past whoever arrived.
  "roomy: corridor of 3, both ways": () => ({ rows: room(34, 11, (x, y) => x > 9 && x < 24 && (y < 4 || y > 6)), units: [...block(12, 1, 2, 27, 2, 2), ...block(12, 31, 2, 5, 2, 2)].map((it, i) => ({ ...it, goal: { x: (i < 12 ? 26 : 2) + i % 3 * 2.5, y: 1 + Math.floor(i % 12 / 3) * 2.5 } })), ticks: 3600, rate: 60 }),
  "roomy: doorway, one way": () => ({ rows: room(24, 11, (x, y) => x === 8 && y !== 5), units: block(12, 1, 3, 0, 0, 3).map((it, i) => ({ ...it, goal: { x: 12 + i % 4 * 3, y: 1 + Math.floor(i / 4) * 4 } })), ticks: 2400, rate: 60 }),
  "roomy: blocks swap": () => ({ units: [...block(20, 0, 0, 0, 0, 4).map((it, i) => ({ ...it, goal: { x: 20 + i % 4 * 2, y: Math.floor(i / 4) * 2 - 2 } })), ...block(20, 22, 0, 0, 0, 4).map((it, i) => ({ ...it, goal: { x: i % 4 * 2 - 6, y: Math.floor(i / 4) * 2 - 2 } }))], ticks: 2400, rate: 60 }),
  "corridor of 1, 3 each way": () => ({ rows: room(24, 7, (x, y) => x > 7 && x < 16 && y !== 3), units: [u(1, 1, 22, 1), u(1, 3, 22, 3), u(1, 5, 22, 5), u(22, 1, 1, 1), u(22, 3, 1, 3), u(22, 5, 1, 5)], ticks: 3000, rate: 60 }),
  "random 120": () => { const units: Unit[] = []; while (units.length < 120) { const p = { x: rnd() * 30, y: rnd() * 30 }; const q = { x: rnd() * 30, y: rnd() * 30 }; if (units.every(o => far(o, p) > 1 && far(o.goal, q) > 1.6)) units.push(u(p.x, p.y, q.x, q.y, { radius: 0.25 + rnd() * 0.2, speed: 1.5 + rnd() * 2 })) } return { units, ticks: 2400, rate: 60 } },
  "shoved at a wall": () => ({ rows: room(16, 5, (_, y) => y === 0 || y === 4), units: [u(0, 2, 15, 2, { stubborn: true, radius: 0.5 }), u(14, 2, 1, 2), u(12, 1, 2, 1), u(12, 3, 2, 3)], ticks: 1500, rate: 60 }),
  ...Object.fromEntries(Object.entries(large).map(([name, make]) => [name, (): Scene => {
    const [units, seconds, rows] = make()
    return { units, ticks: seconds * 60, rate: 60, ...(rows && { rows }) }
  }]))
}
