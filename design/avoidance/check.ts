/**
 * Plays every scene through the adapter and measures where the units went, with geometry of its own.
 *
 *     node --experimental-strip-types design/avoidance/check.ts [part of a name]
 *
 * RATE is ticks per second, FAST makes all units faster, SCALE makes everything larger where no map is, SEED is for the
 * random scenes. NONE=1 is the control: everybody goes straight to its goal, and the check has to find overlaps and walls.
 */
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { play, resume, type Scene } from "./adapter.ts"
import { scenes, seed } from "./scenes.ts"

interface Point { readonly x: number; readonly y: number }
const { SCALE = "1", FAST = "1", RATE = "0", SEED = "1", NONE, ONE } = process.env, K = +SCALE
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const gap = (p: Point, x: number, y: number) => Math.hypot(Math.max(Math.abs(p.x - x) - 0.5, 0), Math.max(Math.abs(p.y - y) - 0.5, 0))
const round = (n: number) => +n.toFixed(3)

function shaped(s: Scene): Scene {
  const rate = +RATE || s.rate, k = s.rows ? 1 : K, by = ({ x, y }: Point) => ({ x: x * k, y: y * k })
  return { ...s, rate, ticks: Math.round(s.ticks * rate / s.rate), units: s.units.map(it => ({
    ...it, ...by(it), radius: it.radius * k, speed: it.speed * k * +FAST, goal: by(it.goal)
  })) }
}

/** Straight at the goal, without a look at anybody. */
function blind({ units, ticks, rate }: Scene): Point[][] {
  let at: Point[] = units
  return Array.from({ length: ticks }, () => at = at.map((p, i) => {
    const { goal, speed } = units[i]!, d = far(p, goal), part = d === 0 ? 0 : Math.min(1, speed / rate / d)
    return { x: p.x + (goal.x - p.x) * part, y: p.y + (goal.y - p.y) * part }
  }))
}

function measure(scene: Scene) {
  const { units, ticks, rate, rows } = scene, began = performance.now(), frames = NONE ? blind(scene) : play(scene)
  const ms = performance.now() - began, end = frames.at(-1)!
  let overlap = 0, wall = 0, fast = 0, turns = 0
  frames.forEach((now, t) => {
    const was = frames[t - 1] ?? units
    now.forEach((p, i) => {
      const { radius, speed, stubborn } = units[i]!
      if (!Number.isFinite(p.x + p.y)) throw new Error(`Unit ${i} is nowhere in tick ${t}`)
      fast = Math.max(fast, far(p, was[i]!) * rate / speed)
      if (rows && !stubborn) {
        rows.forEach((row, y) => row.forEach((cost, x) => { if (cost === 0) wall = Math.max(wall, radius - gap(p, x, y)) }))
        wall = Math.max(wall, radius - Math.min(p.x + 0.5, p.y + 0.5, rows[0]!.length - 0.5 - p.x, rows.length - 0.5 - p.y))
      }
      if (t > 1) {
        // A turn of more than 90 degrees from one tick to the next, at a speed that one can see.
        const q = frames[t - 2]![i]!, a = { x: p.x - was[i]!.x, y: p.y - was[i]!.y }, b = { x: was[i]!.x - q.x, y: was[i]!.y - q.y }
        const seen = 0.1 * speed / rate
        if (Math.hypot(a.x, a.y) > seen && Math.hypot(b.x, b.y) > seen && a.x * b.x + a.y * b.y < 0) turns++
      }
      for (let j = i + 1; j < now.length; j++) {
        const both = radius + units[j]!.radius
        // Those that start in each other have two seconds to get apart.
        if (far(units[i]!, units[j]!) >= both || t >= 2 * rate) overlap = Math.max(overlap, 1 - far(p, now[j]!) / both)
      }
    })
  })
  // How long the slowest one took, in parts of its straight way at full speed. `last` counts those who made way and came back again.
  let first = 0, last = 0, arrived = 0
  const shared = units.length > 1 && units.every(({ goal }) => far(goal, units[0]!.goal) === 0)
  units.forEach((unit, i) => {
    const there = (p: Point) => far(p, unit.goal) < (shared ? 0.8 * Math.sqrt(units.length) : 0.25) * (rows ? 1 : K)
    if (!there(end[i]!)) return
    arrived++
    const alone = far(unit, unit.goal) / unit.speed
    if (alone <= 1) return
    first = Math.max(first, (frames.findIndex(frame => there(frame[i]!)) + 1) / rate / alone)
    last = Math.max(last, (frames.findLastIndex(frame => !there(frame[i]!)) + 2) / rate / alone)
  })
  const before = frames.at(-1 - rate)!, moves = Math.max(...end.map((p, i) => far(p, before[i]!)))
  const at = Math.floor(ticks / 3), same = NONE ? "-" : JSON.stringify(resume(scene, at).slice(-10)) === JSON.stringify(frames.slice(-10))
  return {
    arrived: `${arrived}/${units.length}`, overlap: round(overlap), wall: round(wall), speed: round(fast), turns,
    first: round(first), last: round(last), moves: round(moves), restores: same, "ms/tick": round(ms / ticks)
  }
}

if (ONE) {
  seed(+SEED)
  console.log(JSON.stringify(measure(shaped(scenes[ONE]!()))))
} else {
  const names = Object.keys(scenes).filter(name => name.includes(process.argv[2] ?? "")), table: Record<string, unknown> = {}, queue = [...names]
  const work = async () => {
    for (let name; (name = queue.shift()) !== undefined;) {
      const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], { env: { ...process.env, ONE: name }, stdio: ["ignore", "pipe", "inherit"] })
      let text = ""
      for await (const part of child.stdout) text += part
      table[name] = text ? JSON.parse(text) : { arrived: "failed" }
    }
  }
  await Promise.all([work(), work(), work(), work()])
  console.table(Object.fromEntries(names.map(name => [name, table[name]])))
}
