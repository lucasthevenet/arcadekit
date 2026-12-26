import { Gpu } from "@arcadekit/gpu"
import type { Course } from "../road/courses.ts"
import { crown, halfWidth, mix, place, smooth } from "../road/road.ts"
import { code, constants, library } from "./code.ts"
import { world, type World } from "./given.ts"
import { add, scale, type Vec } from "./mesh.ts"
import { random } from "./noise.ts"
import { axle, track } from "./rider/bones.ts"
import type { Falling, Placed } from "./riders.ts"
import type { RiderState, SceneState } from "./scene.ts"
import dustCode from "./shaders/dust.wgsl?raw"
import { air, scope, sun, surfaces } from "./shared.ts"

type Row<Name extends "puffs" | "grit" | "marks"> = NonNullable<World[Name]>[number]

const most = { puffs: 320, grit: 96, marks: 1024, motes: 110 }
const wheels = [[axle, track], [axle, -track], [-axle, track], [-axle, -track]] as const
/** How far across the road the board turns in a full slide, in radians. */
const acrossRoad = 1.33
/** Where the lowered glove meets the road, in metres ahead and to the right of the board. */
const glove = { left: [-0.1, -0.74], right: [-0.36, 0.6] } as const
const markWidth = 0.028
const markLength = 0.5
/** A rider who covers more than this between two pictures was put somewhere else, in metres. */
const longestJump = 8

/** A ribbon that one wheel is drawing right now. */
interface Trace {
  at: Vec
  strength: number
  travel: number
}
/** What the dust knows about one rider from the last picture. */
interface Memory {
  traces: (Trace | null)[]
  owed: { smoke: number; earth: number; grit: number; fall: number }
  slots: number[]
  fell: boolean
}
const fresh = (): Memory => ({
  traces: [null, null, null, null],
  owed: { smoke: 0, earth: 0, grit: 0, fall: 0 },
  slots: [-1, -1, -1, -1],
  fell: false
})
/** A puff that leaves `at`, `age` seconds before this picture. It grows from the first size to the second. */
interface Puff {
  at: Vec
  speed: Vec
  life: number
  sizes: readonly [number, number]
  opacity: number
  earth?: boolean
  age?: number
}

const square = Gpu.mesh({ position: "vec3f" }, {
  position: new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]),
  indices: new Uint16Array([0, 1, 2, 2, 1, 3])
})

/** Smoke, grit, specks in the air and rubber, in the order in which they are laid over the picture. */
function sprites(color: Vec) {
  const file = library(`${constants({ DUST: color, MARK_WIDTH: markWidth })}${dustCode}`, scope, sun, surfaces, air)
  return [
    Gpu.thing({
      each: world.marks,
      shape: square,
      sides: "both",
      blend: "over",
      moves: 0.1,
      carry: { q: "vec2f", dark: "f32" },
      corner: ({ each, mesh, carry }) => code(
        `let m = mark(mesh.position.xy, each.from, each.until, each.travel, MARK_WIDTH);
        carry.q = vec2f(m.along, mesh.position.y); carry.dark = m.dark; return m.p;`,
        { each, mesh, carry }, [file]
      ),
      // It lies on the road, so it counts as a little nearer than it is.
      color: ({ at, uv, away, carry }) => code(
        `if (carry.dark < .004 || away * .996 > view.away(uv)) { return vec4f(0.); }
        return rubber(at, carry.q, carry.dark);`,
        { at, uv, away, carry, view: world.camera }, [file]
      )
    }),
    Gpu.thing({
      each: world.puffs,
      shape: square,
      sides: "both",
      blend: "over",
      moves: "anywhere",
      carry: { q: "vec2f", look: "vec4f", sun: "vec4f", light: "vec3f" },
      corner: ({ each, mesh, carry }) => code(
        `let one = puff(mesh.position.xy, each.at, each.born, each.speed, each.life, each.sizes, each.kind, each.opacity);
        carry.q = mesh.position.xy; carry.look = one.look; carry.sun = one.sun; carry.light = one.light; return one.p;`,
        { each, mesh, carry }, [file]
      ),
      color: ({ uv, away, carry }) => code(
        "at_pixel = uv * view.size; return smoke(carry.q, away, view.away(uv), carry.look, carry.sun, carry.light);",
        { uv, away, carry, view: world.camera }, [file]
      )
    }),
    Gpu.thing({
      each: world.grit,
      shape: square,
      sides: "both",
      blend: "over",
      moves: "anywhere",
      carry: { q: "vec2f", light: "vec4f" },
      corner: ({ each, mesh, carry }) => code(
        `let one = grit(mesh.position.xy, each.at, each.born, each.speed, each.life, each.radius, each.bright);
        carry.q = mesh.position.xy; carry.light = one.light; return one.p;`,
        { each, mesh, carry }, [file]
      ),
      color: ({ uv, away, carry }) =>
        code("return glint(carry.q, view.away(uv) - away, carry.light);", { uv, away, carry, view: world.camera }, [file])
    }),
    Gpu.thing({
      each: world.motes,
      shape: square,
      sides: "both",
      blend: "over",
      moves: "anywhere",
      carry: { q: "vec2f", light: "vec4f" },
      corner: ({ each, mesh, carry }) => code(
        "let one = mote(mesh.position.xy, each.number); carry.q = mesh.position.xy; carry.light = one.light; return one.p;",
        { each, mesh, carry }, [file]
      ),
      color: ({ uv, away, carry }) =>
        code("return glint(carry.q, view.away(uv) - away, carry.light);", { uv, away, carry, view: world.camera }, [file])
    })
  ]
}

/** Places that are filled in turn, so the oldest thing makes room for the newest. */
function ring<Row>(size: number) {
  const held = new Map<number, Row>()
  let list: readonly Row[] | undefined
  let next = 0
  return {
    /** The same list as long as nothing in it changes. */
    list: () => (list ??= [...held.values()]),
    claim: () => {
      const slot = next
      next = (next + 1) % size
      return slot
    },
    put(slot: number, row: Row) {
      held.set(slot, row)
      list = undefined
    },
    empty() {
      held.clear()
      list = undefined
      next = 0
    }
  }
}
const motes = Array.from({ length: most.motes }, (_, number) => ({ number }))

/** What a ride leaves behind: skid marks, smoke from the wheels, dust and grit. Nothing here touches the rules. */
export function dust(course: Course, color: Vec) {
  const { road, profile } = course
  const rings = { puffs: ring<Row<"puffs">>(most.puffs), grit: ring<Row<"grit">>(most.grit), marks: ring<Row<"marks">>(most.marks) }
  let clock = 0
  let next = random(11)
  const either = (size: number) => (next() * 2 - 1) * size
  const between = (low: number, high: number) => mix(low, high, next())
  const memories = { player: fresh(), rival: fresh() }

  const onRoad = (s: number, u: number, lift = 0): Vec =>
    place(road, s, u, (Math.abs(u) < halfWidth ? crown(u) : profile(s, u)) + lift)

  function puff({ at, speed, life, sizes, opacity, earth = false, age = 0 }: Puff) {
    const kind = (earth ? 1 : 0) + next() * 0.999
    rings.puffs.put(rings.puffs.claim(), { at, born: clock - age, speed, life, sizes, kind, opacity })
  }

  function leave(memory: Memory, rider: RiderState, fallen: Falling | null, dt: number) {
    const { s, u, v, slide, side } = rider
    const { heading, grade } = road.at(s)
    const ahead: Vec = [Math.sin(heading), -grade, -Math.cos(heading)]
    const right: Vec = [Math.cos(heading), 0, Math.sin(heading)]
    /** The speed of what a rider throws up: a share of the ride's own, some of it to either side, some upwards. */
    const thrown = (share: number, aside: number, rise: number) =>
      add(add(scale(ahead, v * share), scale(right, either(aside))), [0, rise, 0])
    const riding = fallen === null
    const rubbing = riding ? smooth(0.2, 0.55, slide) * smooth(2, 7, v) : 0
    const across = slide * side * acrossRoad
    const [c, k] = [Math.cos(across), Math.sin(across)]
    const spots = wheels.map(([x, y]) => [s + x * c - y * k, u + x * k + y * c] as const)

    spots.forEach(([ws, wu], i) => {
      const at = onRoad(ws, wu)
      const strength = Math.abs(wu) < halfWidth ? rubbing : 0
      const trace = memory.traces[i]!
      if (!trace) {
        if (strength > 0) {
          memory.traces[i] = { at, strength: 0, travel: 0 }
          memory.slots[i] = rings.marks.claim()
        }
        return
      }
      const long = Math.hypot(at[0] - trace.at[0], at[1] - trace.at[1], at[2] - trace.at[2])
      if (long > longestJump) {
        memory.traces[i] = null
        return
      }
      rings.marks.put(memory.slots[i]!, {
        at: scale(add(trace.at, at), 0.5),
        size: long / 2 + markWidth,
        from: [...trace.at, trace.strength],
        until: [...at, strength],
        travel: trace.travel
      })
      if (strength === 0) memory.traces[i] = null
      else if (long > markLength) {
        memory.traces[i] = { at, strength, travel: trace.travel + long }
        memory.slots[i] = rings.marks.claim()
      }
    })

    /** How many to throw out in this picture, and how long ago each left, so that a fast ride leaves no gaps. */
    const due = (kind: keyof Memory["owed"], rate: number) => {
      memory.owed[kind] += rate * dt
      const count = Math.floor(memory.owed[kind])
      memory.owed[kind] -= count
      return Array.from({ length: count }, () => next() * dt)
    }
    const outside = riding && spots.some(([, wu]) => Math.abs(wu) > halfWidth - 0.05)
    for (const age of due("smoke", rubbing * smooth(4, 14, v) * 110)) {
      const [ws, wu] = spots[Math.floor(next() * 4)]!
      const at = onRoad(ws - v * age, wu, 0.03)
      const speed = thrown(between(0.15, 0.45), 0.7, between(0.15, 0.8))
      const sizes = [between(0.05, 0.1), between(0.4, 1)] as const
      puff({ at, speed, life: between(0.45, 1.1), sizes, opacity: between(0.4, 0.7), age })
    }
    for (const age of due("earth", outside ? 90 * smooth(1, 9, v) : 0)) {
      const [ws, wu] = spots[Math.floor(next() * 4)]!
      const at = onRoad(ws - v * age, wu, 0.03)
      const speed = thrown(between(0.1, 0.45), 1.1, between(0.3, 1.5))
      const sizes = [between(0.05, 0.1), between(0.45, 1)] as const
      puff({ at, speed, life: between(0.6, 1.5), sizes, opacity: between(0.3, 0.6), earth: true, age })
    }
    // The puck of the planted glove grinds along beside the board.
    const [gs, gu] = side < 0 ? glove.left : glove.right
    const planted = riding ? smooth(0.5, 0.85, slide) * smooth(4, 12, v) : 0
    for (const age of due("grit", planted * 70)) {
      const at = onRoad(s + gs - v * age, u + gu + either(0.04), 0.015)
      const speed = thrown(between(0.45, 0.95), 0.8, between(0.3, 1.7))
      const life = between(0.12, 0.35)
      const [radius, bright] = [between(0.0012, 0.0028), between(1.5, 4)]
      rings.grit.put(rings.grit.claim(), { at, born: clock - age, speed, life, radius, bright })
      if (next() > 0.3) continue
      const sizes = [0.02, between(0.12, 0.24)] as const
      puff({ at, speed: scale(ahead, v * 0.35), life: between(0.3, 0.6), sizes, opacity: 0.22, age })
    }
    // A fall throws up a cloud where the body hits, and a trail as long as it slides.
    if (fallen) {
      const { at, speed: way } = fallen
      const speed = Math.min(25, Math.hypot(...way))
      const beside = (at[0] - road.at(s).x) * right[0] + (at[2] - road.at(s).z) * right[2]
      const earth = Math.abs(beside) > halfWidth
      const cloud = earth
        ? { size: 1.1, life: 1.9, thinnest: 0.4, thickest: 0.8 }
        : { size: 0.75, life: 1.2, thinnest: 0.2, thickest: 0.42 }
      const burst = memory.fell ? 0 : 14
      for (const age of [...Array<number>(burst).fill(0), ...due("fall", 55 * smooth(1.5, 9, speed))]) {
        // It rises behind the body and spreads low and to the sides, or it would hide the body from the camera.
        const lag = age + 0.7 / Math.max(speed, 1)
        const from = add(at, [either(0.4) - way[0] * lag, -0.15, either(0.4) - way[2] * lag])
        const drift = add(scale(way, between(0.1, 0.5)), [either(2.2), between(0.1, 0.8), either(2.2)])
        const sizes = [between(0.06, 0.14), between(0.35, cloud.size)] as const
        const life = between(0.6, cloud.life)
        const opacity = between(cloud.thinnest, cloud.thickest)
        puff({ at: from, speed: drift, life, sizes, opacity, earth, age })
      }
    }
    memory.fell = !riding
  }

  /** What is still in the air. */
  const alive = <One extends { readonly born: number; readonly life: number }>(list: readonly One[]) =>
    list.filter(one => clock < one.born + one.life)

  return {
    clear: sprites(color),
    /** The present picture's, `time` seconds after the page opened. */
    rows(state: SceneState, fallen: Placed["fallen"], time: number, dt: number, cut: boolean): Pick<World, "puffs" | "grit" | "marks" | "motes"> {
      clock = time
      if (cut) {
        for (const one of Object.values(rings)) one.empty()
        Object.assign(memories, { player: fresh(), rival: fresh() })
        next = random(11)
      }
      leave(memories.player, state.player, fallen.player, dt)
      if (state.rival) leave(memories.rival, state.rival, fallen.rival, dt)
      return { puffs: alive(rings.puffs.list()), grit: alive(rings.grit.list()), marks: rings.marks.list(), motes }
    }
  }
}
