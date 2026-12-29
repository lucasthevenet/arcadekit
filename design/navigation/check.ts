// Tries to break the paths of a unit: node --experimental-strip-types design/navigation/check.ts <paths|walks|any|again> [seed] [seconds]
// Build arcadekit first. The geometry here is plain floats with a tolerance, and shares no code with src/navigation.
import * as Schema from "effect/Schema"
import { Nav, Steering } from "arcadekit/navigation"
const [, , mode = "paths", s = "1", seconds = "15"] = process.argv
type P = { x: number; y: number }
const EPS = 1e-9
function pointSeg(p: P, a: P, b: P) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy
  const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}
/** Length of the part of a-b inside the open box, by slab clipping. */
function inside(a: P, b: P, x0: number, y0: number, x1: number, y1: number) {
  let t0 = 0, t1 = 1
  for (const [s, d, lo, hi] of [[a.x, b.x - a.x, x0, x1], [a.y, b.y - a.y, y0, y1]] as const) {
    if (Math.abs(d) < 1e-15) { if (s <= lo + EPS || s >= hi - EPS) return 0; continue }
    const u = (lo - s) / d, v = (hi - s) / d
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v))
  }
  return Math.max(0, t1 - t0) * Math.hypot(b.x - a.x, b.y - a.y)
}
/** Distance from segment to the square of a cell. Negative means that it goes through. */
function gap(a: P, b: P, x: number, y: number) {
  if (inside(a, b, x - .5, y - .5, x + .5, y + .5) > EPS) return -1
  let best = Infinity
  for (const c of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]) best = Math.min(best, pointSeg({ x: x + c[0]!, y: y + c[1]! }, a, b))
  for (const p of [a, b]) best = Math.min(best, Math.hypot(Math.max(0, Math.abs(p.x - x) - .5), Math.max(0, Math.abs(p.y - y) - .5)))
  return best
}
/** Smallest distance to any blocked cell. `edge` counts the outside of the map as blocked. */
function clearance(rows: readonly (readonly number[])[], a: P, b: P, edge: boolean) {
  let best = Infinity
  const h = rows.length, w = rows[0]!.length, pad = edge ? 1 : 0
  for (let y = -pad; y < h + pad; y++) for (let x = -pad; x < w + pad; x++)
    if (!(rows[y]?.[x])) best = Math.min(best, gap(a, b, x, y))
  return best
}
/** Two walls that touch at a corner, with the leg through that corner. */
function squeezes(rows: readonly (readonly number[])[], a: P, b: P) {
  for (let y = 0; y < rows.length - 1; y++) for (let x = 0; x < rows[0]!.length - 1; x++) {
    const solid = (i: number, j: number) => !rows[y + j]![x + i]
    if ((solid(0, 0) && solid(1, 1)) || (solid(1, 0) && solid(0, 1)))
      if (pointSeg({ x: x + .5, y: y + .5 }, a, b) < EPS) return true
  }
  return false
}
/** Length times cost of the ground under the leg, cell by cell. */
function ground(rows: readonly (readonly number[])[], a: P, b: P) {
  let sum = 0
  for (const [y, row] of rows.entries()) for (const [x, cost] of row.entries()) {
    const part = inside(a, b, x - .5, y - .5, x + .5, y + .5)
    if (part > EPS) sum += part * (cost || Infinity)
  }
  return sum
}
let seed = Number(s) * 7919
const draw = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32 }
const int = (n: number) => Math.floor(draw() * n)
const kinds = ["walls", "terrain", "rooms", "swamp"]
function make(kind: string, w: number, h: number) {
  const rows = Array.from({ length: h }, () => Array.from({ length: w }, () => 1))
  if (kind === "walls") for (const r of rows) for (let x = 0; x < w; x++) if (draw() < .2) r[x] = 0
  if (kind === "terrain") for (const r of rows) for (let x = 0; x < w; x++) r[x] = Math.max(0, int(9) - 1)
  if (kind === "rooms") for (let i = 0; i < w * h / 40; i++) { const x = int(w), y = int(h), a = 1 + int(4), b = 1 + int(4); for (let j = y; j < Math.min(h, y + b); j++) for (let k = x; k < Math.min(w, x + a); k++) rows[j]![k] = 0 }
  if (kind === "swamp") for (let i = 0; i < w * h / 40; i++) { const x = int(w), y = int(h), c = [0, 3, 9][int(3)]!; for (let j = y; j < Math.min(h, y + 4); j++) for (let k = x; k < Math.min(w, x + 4); k++) rows[j]![k] = c }
  return rows
}
const open = (rows: number[][]) => { for (;;) { const y = int(rows.length), x = int(rows[0]!.length); if (rows[y]![x]) return { x, y } } }
const radii = [0, .25, .4, .5, .7, 1, 1.5]
const bad: Record<string, number> = {}, first: Record<string, unknown> = {}, n: Record<string, number> = {}
const count = (k: string) => { n[k] = (n[k] ?? 0) + 1 }
const fail = (k: string, d: unknown) => { bad[k] = (bad[k] ?? 0) + 1; first[k] ??= d }
const len = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y)
// Flood fill over centers with steps that the disc has room for.
function reach(rows: number[][], a: P, r: number) {
  const seen = new Set<string>(), todo = [a]
  if (clearance(rows, a, a, true) < r - 1e-6) return seen
  seen.add(a.x + "," + a.y)
  while (todo.length) { const p = todo.pop()!
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = { x: p.x + i, y: p.y + j }, k = q.x + "," + q.y
      if (seen.has(k) || !rows[q.y]?.[q.x]) continue
      if (i && j && (!rows[p.y]![q.x] || !rows[q.y]![p.x])) continue
      if (clearance(rows, p, q, true) < r - 1e-6) continue
      seen.add(k); todo.push(q) } }
  return seen
}
const save = (v: unknown) => Schema.decodeUnknownSync(Nav.searchSchema)(JSON.parse(JSON.stringify(Schema.encodeSync(Nav.searchSchema)(v))))
const begun = Date.now()
if (mode === "paths") while (Date.now() - begun < Number(seconds) * 1000) {
  const kind = kinds[int(4)]!, rows = make(kind, 6 + int(10), 6 + int(8)), map = Nav.grid(rows), unit = { radius: radii[int(7)]! }, r = unit.radius
  const a = open(rows), b = open(rows), found = Nav.findPath(map, a, b, unit), fits = clearance(rows, a, a, true) >= r - 1e-6, fitsB = clearance(rows, b, b, true) >= r - 1e-6
  count("requests"); const where = { kind, rows, a, b, r, found }
  if (fits && fitsB && (found._tag === "Found") !== reach(rows, a, r).has(b.x + "," + b.y)) fail("reachability", where)
  let slow = Nav.start(map, a, b, unit)
  while (slow._tag === "Searching") slow = Nav.advance(draw() < .3 ? save(slow) : slow, 1 + int(7))
  if (JSON.stringify(slow) !== JSON.stringify(found)) fail("budget or restore", where)
  if (found._tag === "Found" && !fitsB) count("goal does not fit, found")
  if (found._tag !== "Found" || !fits || !fitsB) continue
  count("found")
  const path = found.path as P[]
  if (len(path[0]!, a) || len(path.at(-1)!, b)) fail("ends", where)
  let mine = 0, l = 0
  for (let i = 1; i < path.length; i++) { count("legs"); const p = path[i - 1]!, q = path[i]!
    if (clearance(rows, p, q, true) < r - 1e-6) fail("clips a wall", where)
    if (squeezes(rows, p, q)) fail("slips between corners", where)
    mine += ground(rows, p, q); l += len(p, q) }
  const old = Nav.findPath(Nav.grid(rows, { diagonal: true }), a, b)
  if (r <= .5) { let theirs = 0; for (let i = 1; i < old.path.length; i++) theirs += ground(rows, old.path[i - 1], old.path[i])
    n["ground mine"] = (n["ground mine"] ?? 0) + mine; n["ground cells"] = (n["ground cells"] ?? 0) + theirs
    if (mine > theirs + 1e-6) { fail("dearer than cells", { mine, theirs, ...where }); n.worst = Math.max(n.worst ?? 0, mine / theirs) } }
  if (Math.abs(found.cost - mine) > 1e-6) fail("cost is not length times ground", { mine, ...where })
}
if (mode === "walks") while (Date.now() - begun < Number(seconds) * 1000) {
  // Ask again from wherever it stands, after pushes too.
  const kind = kinds[int(4)]!, rows = make(kind, 14, 12), map = Nav.grid(rows), unit = { radius: radii[int(7)]! }, r = unit.radius
  const a = open(rows), b = open(rows); let route = Nav.findPath(map, a, b, unit)
  if (route._tag !== "Found" || clearance(rows, a, a, true) < r - 1e-6) continue
  count("walks"); if (clearance(rows, b, b, true) < r - 1e-6) count("walks to a tight goal"); let total = 0; for (let i = 1; i < route.path.length; i++) total += len(route.path[i - 1], route.path[i])
  const every = 1 + int(12), step = .05 + draw() * .1; let at: P = a, next = 0, done = false
  for (let t = 1; t < total / step * 3 + 20; t++) { const m = Steering.follow(at, route.path, next, step); 
    const deep = Math.min(r, clearance(rows, at, at, true), clearance(rows, b, b, true)) - clearance(rows, m.position, m.position, true)
    if (deep > 1e-6) { n.deepest = Math.max(n.deepest ?? 0, deep); fail("walk clips", { rows, a, b, r, at }); break }
    at = m.position; next = m.next; if (m.arrived) { done = true; break }
    if (t % every === 0) { const again = Nav.findPath(map, at, b, unit); count("plans"); if (again._tag !== "Found") { fail("refused on the way", { rows, a, b, r, at, again }); break } route = again; next = 0 } }
  if (!done) fail("not there after 3x" + (clearance(rows, b, b, true) >= r - 1e-6 ? ", goal fits" : ", goal too tight"), { rows, a, b, r, every, step, at })
}
if (mode === "any") while (Date.now() - begun < Number(seconds) * 1000) {
  // Starts anywhere in an open cell, also in a wall, and some within the last bits of a line of centers.
  const rows = make(kinds[int(4)]!, 12, 10), map = Nav.grid(rows), r = radii[int(7)]!, c = open(rows), off = () => draw() < .3 ? [0, 1e-16, -1e-16, 3e-15, 1e-308, 5e-324][int(6)]! : draw() - .5, at = { x: c.x + off(), y: c.y + off() }, b = open(rows)
  const room = clearance(rows, at, at, true), found = Nav.findPath(map, at, b, { radius: r }); count(room >= r ? "fits" : "overlaps")
  if (found._tag === "Unreachable" && found.reason === "Start") count(room >= r ? "refused though it fits" + (r > .5 ? " (big)" : " (small)") : "refused while overlapping" + (r > .5 ? " (big)" : " (small)"))
  if (found._tag !== "Found") continue
  let mine = 0; for (let i = 1; i < found.path.length; i++) mine += ground(rows, found.path[i - 1], found.path[i])
  if (Math.abs(found.cost - mine) > 1e-6) fail("cost is not length times ground", { mine, rows, at, b, r, found })
  for (let i = 1; i < found.path.length; i++) if (clearance(rows, found.path[i - 1], found.path[i], true) < Math.min(r, i === 1 ? Math.max(0, room) : r, i === found.path.length - 1 ? clearance(rows, b, b, true) : r) - 1e-6) { n.deepest = Math.max(n.deepest ?? 0, Math.min(r, room) - clearance(rows, found.path[i - 1], found.path[i], true)); fail("clips", { leg: i, rows, at, b, r, room, path: found.path }); break }
}
if (mode === "again") while (Date.now() - begun < Number(seconds) * 1000) {
  // Ask again on the way until it arrives. The same place twice means that it goes back and forth for ever.
  const rows = make(kinds[int(4)]!, 14, 12), map = Nav.grid(rows), unit = { radius: radii[int(7)]! }, a = open(rows), b = open(rows)
  let route = Nav.findPath(map, a, b, unit), at: P = a, next = 0, done = false
  if (route._tag !== "Found") continue
  count("walks"); const every = 1 + int(12), step = .05 + draw() * .1, seen = new Set<string>()
  for (let t = 1; t < 20000 && route._tag === "Found"; t++) { const m = Steering.follow(at, route.path, next, step); at = m.position; next = m.next
    if (m.arrived) { done = true; break }
    if (t % every === 0) { const place = at.x + "," + at.y; if (seen.has(place)) break; seen.add(place); route = Nav.findPath(map, at, b, unit); next = 0 } }
  // A large one can be refused in a passage where no center has room. The design says so.
  if (!done && route._tag === "Unreachable" && route.reason === "Start" && unit.radius > .5) count("refused on the way (big)")
  else if (!done) fail("never arrives", { rows, a, b, unit, every, step, at })
}
console.log(mode, n, "violations", bad)
for (const [k, v] of Object.entries(first)) console.log(k, JSON.stringify(v).slice(0, 1500))
process.exitCode = Object.keys(bad).length ? 1 : 0
