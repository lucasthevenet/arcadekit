import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { smooth } from "../road/road.ts"
import type { Fallen } from "./camera.ts"
import type { Base, Layer } from "./layer.ts"
import { scale, sub, unit, type Vec } from "./mesh.ts"
import { sew, type Body } from "./rider/body.ts"
import type { Stuff } from "./rider/clothes.ts"
import { boneIndex, bones, rest } from "./rider/bones.ts"
import { looseness, seatBars, shirtOf, tie, weaveNet } from "./rider/cloth.ts"
import { creases, depths } from "./rider/folds.ts"
import { mover, stand, type Moment, type Mover, type Style } from "./rider/motion.ts"
import type { Skeleton } from "./rider/pose.ts"
import { bars as limbs } from "./rider/bars.ts"
import { tumble, type Tumble } from "./rider/tumble.ts"
import { turned, undo } from "./rider/turn.ts"
import type { RiderState, SceneState } from "./scene.ts"
import code from "./shaders/rider.wgsl?raw"
import skinCode from "./shaders/rider-skin.wgsl?raw"

export interface Riders {
  readonly layer: Layer
  /** Move both bodies on, before the camera looks at them. */
  readonly update: (state: SceneState, dt: number, cut: boolean) => {
    /** 32 capsules of 8 floats: from, radius, to, unused. The player's 16 come first. */
    readonly bars: Float32Array
    /** The middle of the box the body map covers. */
    readonly center: Vec
    readonly fallen: Fallen | null
  }
}

interface Look extends Style {
  readonly blur: number
  readonly shirt: Vec
  /** Shares: the print on the back, and the light that comes through the cloth. */
  readonly print: number
  readonly thin: number
  readonly jeans: Vec
  readonly helmet: Vec
  readonly stripe: Vec
  readonly line: Vec
}
const player: Look = {
  seed: 3, lean: 1, sink: 1, loose: 1, blur: 0, print: 1, thin: 0.6,
  shirt: [0.72, 0.71, 0.68],
  jeans: [0.05, 0.073, 0.122],
  helmet: [0.012, 0.012, 0.014],
  stripe: [0.68, 0.65, 0.58],
  line: [0.62, 0.11, 0.025]
}
const rival: Look = {
  seed: 11, lean: 0.93, sink: 1.2, loose: 1.15, blur: 1, print: 0, thin: 0.35,
  shirt: [0.2, 0.018, 0.02],
  jeans: [0.022, 0.028, 0.045],
  helmet: [0.68, 0.67, 0.64],
  stripe: [0.05, 0.06, 0.08],
  line: [0.45, 0.03, 0.02]
}
const wheel: Vec = [0.52, 0.028, 0.018]

const words = 8 // u32 for one vertex at rest
const pointStride = 16

/** Two numbers of 16 bits that give a direction. */
function packNormal(x: number, y: number, z: number) {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z)
  let [u, v] = [x / sum, y / sum]
  if (z < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)]
  return ((Math.round(u * 32767) & 0xffff) | (Math.round(v * 32767) << 16)) >>> 0
}

function pack(body: Body) {
  const data = new ArrayBuffer(body.count * words * 4)
  const [floats, whole] = [new Float32Array(data), new Uint32Array(data)]
  const [bytes, signed] = [new Uint8Array(data), new Int8Array(data)]
  for (let v = 0; v < body.count; v++) {
    const at = v * words
    floats.set(body.positions.subarray(v * 3, v * 3 + 3), at)
    bytes.set(body.owners.subarray(v * 4, v * 4 + 4), at * 4 + 12)
    bytes.set(body.shares.subarray(v * 4, v * 4 + 4), at * 4 + 16)
    whole[at + 5] = packNormal(body.normals[v * 3]!, body.normals[v * 3 + 1]!, body.normals[v * 3 + 2]!)
    const [x, y, z] = body.positions.subarray(v * 3, v * 3 + 3) as unknown as Vec
    // The shirt, the left leg and the right leg crease for themselves.
    const zone = v < body.shirt ? 0 : x < 0 ? 1 : 2
    bytes.set([body.stuff[v]!, zone, v < body.shirt ? looseness(x, y, z) * 255 : 0], at * 4 + 24)
    if (v < body.cloth) {
      signed.set(creases(body.stuff[v] as Stuff, x, y, z).map(depth => Math.round(depth * 127)), at * 4 + 28)
    }
  }
  return whole
}

/** For each cloth vertex, the two other corners of every face around it. */
function fans({ cloth, triangles }: Body) {
  const around: number[][] = Array.from({ length: cloth }, () => [])
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.subarray(i, i + 3) as unknown as Vec
    if (a >= cloth) continue
    around[a]!.push(b, c)
    around[b]!.push(c, a)
    around[c]!.push(a, b)
  }
  const starts: number[] = []
  let at = cloth + 1
  for (const pairs of around) {
    starts.push(at)
    at += pairs.length
  }
  return Uint32Array.from([...starts, at, ...around.flat()])
}

/** The two skaters: their bodies, clothes and boards. */
export async function riders(base: Base, course: Course, ground: Ground): Promise<Riders> {
  const { kit } = base
  const { device } = kit
  const moving = kit.layout("rider skin", ["uniform", "read", "read", "read", "read", "read", "write"], true)
  const own = kit.layout("rider", ["uniform"])
  const buffers: readonly GPUVertexBufferLayout[] = [
    {
      arrayStride: pointStride,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "uint32" }
      ]
    },
    { arrayStride: pointStride, attributes: [{ shaderLocation: 2, offset: 0, format: "float32x3" }] },
    {
      arrayStride: words * 4,
      attributes: [
        { shaderLocation: 3, offset: 0, format: "float32x3" },
        { shaderLocation: 4, offset: 20, format: "snorm16x2" },
        { shaderLocation: 5, offset: 24, format: "unorm8x4" }
      ]
    }
  ]
  const skinModule = kit.shader("rider skin", skinCode)
  const compute = (entryPoint: string) =>
    device.createComputePipelineAsync({
      label: `rider ${entryPoint}`,
      layout: kit.pipelineLayout(moving),
      compute: { module: skinModule, entryPoint }
    })
  const [solid, shade, movePoints, turnNormals] = await Promise.all([
    base.scene({ label: "rider", code, own, buffers, cull: "none" }),
    base.shade({ label: "rider", code, own, buffers: [buffers[0]!] }),
    compute("move_points"),
    compute("turn_normals")
  ])

  /** The same clothes for both riders, once with small faces and once with large ones for a distant rider. */
  const net = weaveNet()
  const cuts = [1, 2].map(fine => {
    const body = sew(fine)
    return {
      body,
      fine,
      resting: kit.buffer("rider at rest", 128 | 32, pack(body)),
      ties: kit.storage("rider ties", tie(net, body.positions, body.shirt)),
      fans: kit.storage("rider fans", fans(body)),
      indices: kit.indices("rider", body.triangles)
    }
  })

  /** Everything one rider keeps on the device. */
  function person(look: Look) {
    const uniform = kit.uniform(`rider ${look.seed}`, 8 * 16)
    const drawn = kit.group("rider", own, [uniform])
    const boneData = new Float32Array(bones.length * 8)
    const boneBuffer = kit.storage("rider bones", boneData)
    const cloth = shirtOf(net, look.seed)
    const netBuffer = kit.storage("rider net", net.count * 16)
    const sets = cuts.map(({ body, fine, resting, ties, fans }) => {
      const sizes = kit.uniform("rider sizes", (6 + seatBars * 2) * 16)
      kit.write(sizes, new Uint32Array([body.count, body.cloth]))
      // Four times the hollow lies between corners that are twice as far apart.
      kit.write(sizes, new Float32Array([fine === 1 ? 170 : 60]), 8)
      kit.write(sizes, new Uint32Array([body.shirt]), 12)
      const points = [0, 1].map(i => kit.buffer(`rider points ${i}`, 128 | 32, body.count * pointStride))
      return {
        body,
        sizes,
        points,
        groups: points.map(target => {
          return kit.group("rider skin", moving, [sizes, resting, boneBuffer, netBuffer, ties, fans, target])
        })
      }
    })
    const mind: Mover = mover(course.road, look)
    let now: { readonly bones: Skeleton; readonly moment: Moment } | undefined
    let fall: Tumble | undefined
    let before: Vec | undefined
    let flip = 0
    let level = 0
    let fresh = true
    let shown = false
    let away = 0
    let air: Vec = [0, 0, 1]
    let run = 0

    function standing(rider: RiderState, dt: number, cut: boolean) {
      const moment = mind.step(rider, dt, cut)
      return { moment, bones: stand(moment) }
    }
    const falling = (body: Tumble, dt: number) => {
      const moment = body.step(dt)
      return { moment, bones: stand(moment) }
    }

    return {
      update(rider: RiderState, dt: number, cut: boolean) {
        const first = cut || now === undefined
        before = first ? undefined : now?.moment.frame.at
        if (first || rider.fallen === null) fall = undefined
        const last = first ? undefined : now
        if (rider.fallen !== null && !fall) {
          const start = last ?? standing(rider, 0, true)
          fall = tumble(ground, start.bones, start.moment.frame, rider)
        }
        now = fall ? falling(fall, dt) : standing(rider, dt, first)
        const { skeleton, frame } = now.moment
        air = fall ? turned(undo(frame.turn), scale(fall.speed(), -1)) : [0, 0, rider.v]
        run += Math.hypot(...air) * 0.09 * dt
        const drag = fall ? ([0, 0, 0] as const) : ([rider.carve, 0, 0] as const)
        // Far away nobody sees the folds move.
        cloth.step(skeleton, air, drag, fall ? 1 : 0, away < 20 ? dt : 0, first)
        return { skeleton: now.bones, fallen: fall ? { at: fall.middle(), way: fall.way } : null }
      },
      hide() {
        now = undefined
        shown = false
      },
      prepare(distance: number, visible: boolean) {
        away = distance
        const was = shown
        shown = visible && now !== undefined
        if (!shown || !now) return
        const next = distance < 7 ? 0 : distance > 8 ? 1 : level
        fresh = next !== level || before === undefined || !was
        level = next
        flip = 1 - flip
        const { at: root, turn } = now.moment.frame
        now.bones.turns.forEach((q, i) => {
          const [x, y, z, w] = q
          const t = sub(sub(now!.bones.places[i]!, root), turned(q, rest[bones[i]!]))
          boneData.set([
            x, y, z, w,
            0.5 * (t[0] * w + t[1] * z - t[2] * y),
            0.5 * (t[1] * w + t[2] * x - t[0] * z),
            0.5 * (t[2] * w + t[0] * y - t[1] * x),
            -0.5 * (t[0] * x + t[1] * y + t[2] * z)
          ], i * 8)
        })
        kit.write(boneBuffer, boneData)
        const threads = new Float32Array(net.count * 4)
        for (let i = 0; i < threads.length; i += 4) {
          threads.set(turned(turn, cloth.offsets.subarray(i, i + 3) as unknown as Vec), i)
        }
        kit.write(netBuffer, threads)
        // The shirt lies on the chest, so the wind is given as the chest feels it.
        const chest = now.moment.skeleton.turns[boneIndex.chest]!
        const way = unit(turned(undo(chest), air))
        const high = 0.0065 * smooth(5, 26, Math.hypot(...air))
        const seat = Array.from({ length: seatBars }, (_, i) => {
          const [ax, ay, az, bx, by, bz, radius, scale] = cloth.seat.subarray(i * 8, i * 8 + 8)
          return [...turned(turn, [ax!, ay!, az!]), radius!, ...turned(turn, [bx!, by!, bz!]), scale!]
        })
        const folds = [...way, high, run, 0, 0, 0, ...depths(now.bones).flat(), ...seat.flat()]
        kit.write(sets[level]!.sizes, new Float32Array(folds), 16)
        kit.write(uniform, new Float32Array([
          ...root, look.blur, ...(before ?? root), look.thin, ...look.shirt, look.print, ...look.jeans, 0,
          ...look.helmet, 0, ...look.stripe, 0, ...look.line, 0, ...wheel, 0
        ]))
      },
      compute(pass: GPUComputePassEncoder) {
        if (!shown) return
        const { body, groups } = sets[level]!
        pass.setBindGroup(0, groups[flip]!)
        pass.setPipeline(movePoints)
        pass.dispatchWorkgroups(Math.ceil(body.count / 64))
        pass.setPipeline(turnNormals)
        pass.dispatchWorkgroups(Math.ceil(body.cloth / 64))
      },
      draw(pass: GPURenderPassEncoder, light: boolean) {
        if (!shown) return
        const { points, body } = sets[level]!
        pass.setBindGroup(1, drawn)
        pass.setVertexBuffer(0, points[flip]!)
        if (!light) {
          pass.setVertexBuffer(1, points[fresh ? flip : 1 - flip]!)
          pass.setVertexBuffer(2, cuts[level]!.resting)
        }
        pass.setIndexBuffer(cuts[level]!.indices, "uint32")
        pass.drawIndexed(body.triangles.length)
      }
    }
  }

  const people = [person(player), person(rival)] as const
  const bars = new Float32Array(32 * 8)
  return {
    layer: {
      prepare({ lens, state, sees, casts, player: at }) {
        const near = (p: Vec) => Math.hypot(...sub(p, lens.eye))
        people[0].prepare(near(at), true)
        if (!state.rival) return
        const p = course.road.at(state.rival.s)
        const seen = sees(p.x, p.y + 0.8, p.z, 5) || casts("near", p.x, p.y + 0.8, p.z, 2)
        people[1].prepare(near([p.x, p.y, p.z]), seen)
      },
      compute: pass => {
        for (const one of people) one.compute(pass)
      },
      cast: (pass, map) => {
        if (map === "still") return
        pass.setPipeline(shade)
        for (const one of people) one.draw(pass, true)
      },
      solid: pass => {
        pass.setPipeline(solid)
        for (const one of people) one.draw(pass, false)
      }
    },
    update(state, time, cut) {
      // A tab that comes back into view brings all the time it was away.
      const dt = Math.min(time, 0.35)
      bars.fill(0)
      const { skeleton, fallen } = people[0].update(state.player, dt, cut)
      limbs(skeleton, bars, 0)
      if (state.rival) limbs(people[1].update(state.rival, dt, cut).skeleton, bars, 16)
      else people[1].hide()
      const pelvis = skeleton.places[0]!
      return { bars, center: [pelvis[0], pelvis[1] + 0.05, pelvis[2]], fallen }
    }
  }
}
