import * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Burst, Shot, SparkKind, Sparks } from "./shot.ts"
import drawShader from "./shaders/spark-draw.wgsl"
import emitShader from "./shaders/spark-emit.wgsl"
import stepShader from "./shaders/spark-step.wgsl"

/** The numbers and the order are written again in `spark.wgsl`. */
const capacity = 65536
const floats = 16
const kinds: readonly SparkKind[] = [
  "spark", "molten", "shard", "droplet", "ember", "ink", "dust", "mist", "ring", "flare", "halo"
]
const longestStep = 1 / 60
/** Time that nobody saw is still simulated, up to this many seconds. */
const memory = 1.6
/** What falls into the lake lives on as a ring for at most this long. */
const afterlife = 1.1

interface Tick {
  readonly seconds: number
  readonly step: number
  readonly bursts: readonly Burst[]
}

/**
 * Particles in a ring buffer on the GPU. The CPU only says what went off, where and when; a compute pass turns that
 * into particles, and another moves them. Slots are given out in order and never searched for, so the oldest make room.
 */
export function createSparks({ gpu, keep, scene, linear, traced, sky }: Studio, picture: V.Target) {
  const pool = keep(V.storage(gpu, capacity * floats * 4))
  const emit = keep(V.compute(gpu, emitShader, { label: "spark-emit", set: { sparks: pool } }))
  const step = keep(V.compute(gpu, stepShader, { label: "spark-step", set: { sparks: pool } }))
  const draws = [1, 0].map(under => ({
    under,
    draw: keep(V.draw(gpu, {
      label: under ? "sparks-mirrored" : "sparks", shader: drawShader, blend: "premultiplied", vertices: 6,
      set: { scene, traced, skyMap: sky, linear, sparks: pool }
    }))
  }))
  let source: Sparks | undefined
  let read = 0
  let clock = 0
  let wind = 0
  let plan: Tick[] = []
  // Both only grow. A slot is the number modulo the capacity.
  let head = 0
  let tail = 0
  let batches: { readonly end: number; readonly dies: number }[] = []

  const window = () => [tail % capacity, head - tail, 0, 0]

  return {
    compile: (): Promise<unknown> => Promise.all([emit.compile(), step.compile(), draws[0]!.draw.compile(picture)]),

    prepare(shot: Shot) {
      plan = []
      wind = shot.mood.wind
      const next = shot.sparks
      if (!next) return
      const fresh = next.bursts.slice(next === source ? Math.max(0, read - next.gone) : 0)
      if (next !== source || shot.seconds < clock - 0.5) {
        source = next
        batches = []
        tail = head
        clock = Math.min(shot.seconds, ...fresh.map(burst => burst.seconds))
      }
      read = next.gone + next.bursts.length
      clock = Math.max(clock, shot.seconds - memory)
      const gap = shot.seconds - clock
      const count = Math.max(Number(fresh.length > 0), Math.ceil(gap / longestStep - 1e-6))
      for (let i = 1; i <= count; i++) {
        const [from, to] = [clock + gap * (i - 1) / count, clock + gap * i / count]
        plan.push({
          seconds: to, step: to - from,
          bursts: fresh.filter(burst => (i === 1 || burst.seconds > from) && (i === count || burst.seconds <= to))
        })
      }
      clock = Math.max(clock, shot.seconds)
    },

    simulate(pass: V.FrameComputePass) {
      for (const { seconds, step: dt, bursts } of plan) {
        while (batches[0] && batches[0].dies < seconds) tail = batches.shift()!.end
        tail = Math.max(tail, head - capacity)
        if (head > tail && dt > 0) {
          step.set({ how: { window: window(), air: [seconds, dt, wind, 0] } })
          pass.dispatch(step, Math.ceil((head - tail) / 64))
        }
        for (const burst of bursts) {
          const count = Math.min(4096, Math.round(burst.count))
          const late = Math.min(memory, Math.max(0, seconds - burst.seconds))
          if (count < 1 || late > burst.life) continue
          emit.set({
            burst: {
              slot: [head % capacity, count, kinds.indexOf(burst.kind), head % 0xffff], at: [...burst.at, late],
              spread: [...burst.spread, burst.size], go: [...burst.velocity, burst.life],
              scatter: [...burst.scatter, burst.tone], pull: [...(burst.pull ?? burst.at), 0]
            }
          })
          pass.dispatch(emit, Math.ceil(count / 64))
          head += count
          batches.push({ end: head, dies: burst.seconds + burst.life + afterlife })
        }
      }
      plan = []
    },

    /** The mirror image first, because everything in the air is in front of the lake. */
    draw(pass: V.FramePass) {
      if (head === tail) return
      for (const { under, draw } of draws) {
        draw.set({ how: { window: window(), view: [under, 0, 0, 0] } })
        pass.draw(draw, { instances: head - tail })
      }
    }
  }
}
