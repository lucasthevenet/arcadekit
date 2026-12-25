import type { Course } from "../road/courses.ts"
import { crown, halfWidth, mix, place, smooth } from "../road/road.ts"
import { constants } from "./gpu.ts"
import { colorFormat, depthFormat, type Base, type Layer, type Picture } from "./layer.ts"
import { add, scale, type Vec } from "./mesh.ts"
import { random } from "./noise.ts"
import { behind } from "./post.ts"
import { axle, track } from "./rider/bones.ts"
import type { RiderState } from "./scene.ts"
import airCode from "./shaders/air.wgsl?raw"
import commonCode from "./shaders/common.wgsl?raw"
import code from "./shaders/dust.wgsl?raw"
import sunCode from "./shaders/sun.wgsl?raw"

const most = { puffs: 320, grit: 96, marks: 1024, motes: 110 }
const floats = 12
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
  /** Where the falling body was, or null while riding. */
  body: Vec | null
}
const fresh = (): Memory => ({
  traces: [null, null, null, null],
  owed: { smoke: 0, earth: 0, grit: 0, fall: 0 },
  slots: [-1, -1, -1, -1],
  body: null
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

/** What a ride leaves behind: skid marks, smoke from the wheels, dust and grit. Nothing here touches the rules. */
export async function dust(base: Base, course: Course, color: Vec): Promise<Layer> {
  const { kit } = base
  const { device } = kit
  const { road, profile } = course
  const module = kit.shader("dust", commonCode, sunCode, airCode, constants({ DUST: color }), code)
  const layout = kit.pipelineLayout(base.frame, base.none, base.maps, kit.layout("behind", behind))
  const instance: GPUVertexBufferLayout = {
    arrayStride: floats * 4,
    stepMode: "instance",
    attributes: [0, 1, 2].map(i => ({ shaderLocation: i, offset: i * 16, format: "float32x4" as const }))
  }
  const over = (srcFactor: GPUBlendFactor, dstFactor: GPUBlendFactor): GPUBlendComponent => ({ srcFactor, dstFactor })
  const wane = over("zero", "one-minus-src-alpha")
  /**
   * `adds` leaves the picture behind as bright as it was. `flies` is what moves on its own, and not with the road.
   * Alpha keeps how far the past can be trusted at a pixel.
   */
  const sprite = (vertex: string, fragment: string, adds: boolean, flies: boolean, buffers = [instance]) =>
    device.createRenderPipelineAsync({
      label: vertex,
      layout,
      vertex: { module, entryPoint: vertex, buffers },
      fragment: {
        module,
        entryPoint: fragment,
        targets: [
          { format: colorFormat, blend: { color: over("one", adds ? "one" : "one-minus-src-alpha"), alpha: wane } },
          {
            format: colorFormat,
            blend: { color: over("one", "one-minus-src-alpha"), alpha: wane },
            writeMask: flies ? GPUColorWrite.ALL : 0
          }
        ]
      },
      primitive: { topology: "triangle-strip" },
      depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "greater-equal" }
    })
  const [puffs, grit, motes, marks] = await Promise.all([
    sprite("puff", "smoke", false, true),
    sprite("grit", "glint", true, true),
    sprite("mote", "glint", true, true, []),
    sprite("mark", "rubber", false, false)
  ])

  /** Slots that are filled in turn, so the oldest thing makes room for the newest. */
  function ring(label: string, size: number) {
    const data = new Float32Array(size * floats)
    const buffer = kit.vertices(label, data)
    let next = 0
    let used = 0
    return {
      buffer,
      used: () => used,
      claim: () => {
        const slot = next
        next = (next + 1) % size
        used = Math.max(used, slot + 1)
        return slot
      },
      put(slot: number, ...values: readonly number[]) {
        data.set(values, slot * floats)
        kit.write(buffer, data.subarray(slot * floats, (slot + 1) * floats), slot * floats * 4)
      },
      empty() {
        next = used = 0
        kit.write(buffer, data.fill(0))
      }
    }
  }
  const rings = { puffs: ring("puffs", most.puffs), grit: ring("grit", most.grit), marks: ring("marks", most.marks) }
  let ends = { puffs: 0, grit: 0 }
  let clock = 0
  let next = random(11)
  const either = (size: number) => (next() * 2 - 1) * size
  const between = (low: number, high: number) => mix(low, high, next())
  const memories = { player: fresh(), rival: fresh() }

  const onRoad = (s: number, u: number, lift = 0): Vec =>
    place(road, s, u, (Math.abs(u) < halfWidth ? crown(u) : profile(s, u)) + lift)

  function puff({ at, speed, life, sizes, opacity, earth = false, age = 0 }: Puff) {
    const kind = (earth ? 1 : 0) + next() * 0.999
    rings.puffs.put(rings.puffs.claim(), ...at, clock - age, ...speed, life, ...sizes, kind, opacity)
    ends.puffs = Math.max(ends.puffs, clock + life)
  }

  /** `body` is where a rider lies who has fallen, if the picture knows better than the rules. */
  function leave(memory: Memory, rider: RiderState, body: Vec | null, dt: number) {
    const { s, u, v, slide, side } = rider
    const { heading, grade } = road.at(s)
    const ahead: Vec = [Math.sin(heading), -grade, -Math.cos(heading)]
    const right: Vec = [Math.cos(heading), 0, Math.sin(heading)]
    /** The speed of what a rider throws up: a share of the ride's own, some of it to either side, some upwards. */
    const thrown = (share: number, aside: number, rise: number) =>
      add(add(scale(ahead, v * share), scale(right, either(aside))), [0, rise, 0])
    const riding = rider.fallen === null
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
      rings.marks.put(memory.slots[i]!, ...trace.at, trace.strength, ...at, strength, trace.travel, markWidth, 0, 0)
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
      rings.grit.put(rings.grit.claim(), ...at, clock - age, ...speed, life, radius, 0, 0, bright)
      ends.grit = Math.max(ends.grit, clock + life)
      if (next() > 0.3) continue
      const sizes = [0.02, between(0.12, 0.24)] as const
      puff({ at, speed: scale(ahead, v * 0.35), life: between(0.3, 0.6), sizes, opacity: 0.22, age })
    }
    // A fall throws up a cloud where the body hits, and a trail as long as it slides.
    if (riding) memory.body = null
    else {
      const at = body ?? onRoad(s, u, 0.3)
      const last = memory.body
      const way = last ? scale(add(at, scale(last, -1)), 1 / dt) : scale(ahead, v)
      const speed = Math.min(25, Math.hypot(...way))
      const beside = (at[0] - road.at(s).x) * right[0] + (at[2] - road.at(s).z) * right[2]
      const earth = Math.abs(beside) > halfWidth
      const cloud = earth
        ? { size: 1.1, life: 1.9, thinnest: 0.4, thickest: 0.8 }
        : { size: 0.75, life: 1.2, thinnest: 0.2, thickest: 0.42 }
      const burst = last ? 0 : 14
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
      memory.body = at
    }
  }

  return {
    prepare({ state, fallen, time, dt, cut }: Picture) {
      clock = time
      if (cut) {
        for (const one of Object.values(rings)) one.empty()
        ends = { puffs: 0, grit: 0 }
        Object.assign(memories, { player: fresh(), rival: fresh() })
        next = random(11)
      }
      if (dt <= 0) return
      leave(memories.player, state.player, fallen, dt)
      if (state.rival) leave(memories.rival, state.rival, null, dt)
    },
    clear(pass) {
      const draw = (pipeline: GPURenderPipeline, count: number, buffer?: GPUBuffer) => {
        if (!count) return
        pass.setPipeline(pipeline)
        if (buffer) pass.setVertexBuffer(0, buffer)
        pass.draw(4, count)
      }
      draw(marks, rings.marks.used(), rings.marks.buffer)
      draw(puffs, ends.puffs > clock ? rings.puffs.used() : 0, rings.puffs.buffer)
      draw(grit, ends.grit > clock ? rings.grit.used() : 0, rings.grit.buffer)
      draw(motes, most.motes)
    }
  }
}
