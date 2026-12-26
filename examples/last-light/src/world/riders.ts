import { halfWidth, place, smooth } from "../road/road.ts"
import type { Fallen } from "./camera.ts"
import type { Base, Layer } from "./layer.ts"
import { pull, spring } from "./math.ts"
import { add, cross, scale, sub, unit, type Vec } from "./mesh.ts"
import { bars as measure, limbs } from "./rider/bars.ts"
import { laid, type Beside } from "./rider/beside.ts"
import { boneIndex, bones, deckHeight, rest } from "./rider/bones.ts"
import { draper } from "./rider/drape.ts"
import { mover, stand, styles, type Moment, type Mover, type Style } from "./rider/motion.ts"
import { open, type Outfit } from "./rider/outfit.ts"
import { sides, type Skeleton } from "./rider/pose.ts"
import file from "./rider/rider.bin?url"
import { solidsOf, type Solid } from "./rider/solids.ts"
import { tumble, type Tumble } from "./rider/tumble.ts"
import { turned } from "./rider/turn.ts"
import type { CarState, RiderState, SceneState } from "./scene.ts"
import code from "./shaders/rider.wgsl?raw"
import skinCode from "./shaders/rider-skin.wgsl?raw"
import type { Site } from "./themes.ts"

/** A body that has fallen, and how fast it moves in metres a second. */
export interface Falling extends Fallen {
  readonly speed: Vec
  /** The seconds since his trunk first came down on the land, or null as long as it has not. */
  readonly down: number | null
}
/** Where both bodies are in the present picture. */
export interface Placed {
  /** 32 capsules of 8 floats: from, radius, to, unused. The player's 16 come first. */
  readonly bars: Float32Array
  /** The middle of the box the body map covers. */
  readonly center: Vec
  readonly fallen: { readonly player: Falling | null; readonly rival: Falling | null }
}
export interface Riders {
  readonly layer: Layer
  /** Move both bodies on, before the camera and the other layers look at them. */
  readonly update: (state: SceneState, dt: number, cut: boolean) => void
  readonly now: () => Placed
}

/** What a rider has around him. */
interface Around {
  readonly cars: readonly CarState[]
  readonly other: RiderState | null
  /** What lies, stands or drives near some places in this picture, and the same in the last one. */
  readonly near: Beside
  readonly past: Beside
}

interface Look extends Style {
  readonly blur: number
  /** The share by which the body is taller than the one in the data, and the metres its trunk and limbs are thinner. */
  readonly tall: number
  readonly slim: number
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
  ...styles.player, blur: 0, tall: 0, slim: 0, print: 1, thin: 0.6,
  shirt: [0.72, 0.71, 0.68],
  jeans: [0.05, 0.073, 0.122],
  helmet: [0.012, 0.012, 0.014],
  stripe: [0.68, 0.65, 0.58],
  line: [0.62, 0.11, 0.025]
}
const rival: Look = {
  ...styles.rival, blur: 1, tall: 0.03, slim: 0.0045, print: 0, thin: 0.35,
  shirt: [0.2, 0.018, 0.02],
  jeans: [0.022, 0.028, 0.045],
  helmet: [0.68, 0.67, 0.64],
  stripe: [0.05, 0.06, 0.08],
  line: [0.45, 0.03, 0.02]
}
const wheel: Vec = [0.52, 0.028, 0.018]

const words = 8 // u32 for one vertex at rest
const pointStride = 16
/** The parts of the board keep their size, whoever stands on it. */
const boardBones = boneIndex.deck
/** A thinner body has no thinner hands, feet or face: they would look like claws and a skull. */
const firm = new Set<number>([
  boneIndex.head,
  ...sides.flatMap(side => (["fore", "wrist", "hand", "fingers", "foot", "toes"] as const)
    .map(name => boneIndex[`${name}${side}`]))
])

/** A file of the game did not arrive in one piece. That is no fault of the graphics card, and asking again may help. */
export class Missing extends Error {}

async function fetched() {
  // A server may take the question and never answer it.
  const answer = await fetch(file, { signal: AbortSignal.timeout(30_000) })
  if (!answer.ok) throw new Error(`The server answered ${answer.status}`)
  return open(await answer.arrayBuffer())
}
let kept: Promise<Outfit> | undefined
/** Every course and every new device wears the same data, so one download is enough. It gets a second chance. */
function load() {
  kept ??= fetched().catch(fetched).catch(cause => {
    kept = undefined
    throw new Missing("The riders did not load", { cause })
  })
  return kept
}

/** Two numbers of 16 bits that give a direction. */
function packNormal([x, y, z]: Vec) {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z)
  let [u, v] = [x / sum, y / sum]
  if (z < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)]
  return ((Math.round(u * 32767) & 0xffff) | (Math.round(v * 32767) << 16)) >>> 0
}

const at = (list: Float32Array, v: number): Vec => [list[v * 3]!, list[v * 3 + 1]!, list[v * 3 + 2]!]

/** The way each point looks at rest. Sharp edges have points of their own on both sides. */
function normals({ points, places, near }: Outfit) {
  const sums = new Float32Array(points * 3)
  for (let i = 0; i < near.length; i += 3) {
    const corners = [near[i]!, near[i + 1]!, near[i + 2]!]
    const [a, b, c] = corners.map(v => at(places, v)) as [Vec, Vec, Vec]
    const n = cross(sub(b, a), sub(c, a))
    for (const v of corners) sums.set(add(at(sums, v), n), v * 3)
  }
  return sums
}

/** How much thinner a thin rider is at a point, of 255. Nothing at the board, the hems over the shoes, hands and head. */
function slimness({ places, owners, shares }: Outfit, v: number) {
  let soft = 0
  for (let i = v * 4; i < v * 4 + 4; i++) if (owners[i]! < boardBones && !firm.has(owners[i]!)) soft += shares[i]!
  return soft * smooth(0.12, 0.4, places[v * 3 + 1]!)
}

export function pack(outfit: Outfit) {
  const { points, cloth, places, owners, shares, stuff, zones } = outfit
  const data = new ArrayBuffer(points * words * 4)
  const [floats, whole, bytes] = [new Float32Array(data), new Uint32Array(data), new Uint8Array(data)]
  const facing = normals(outfit)
  for (let v = 0; v < points; v++) {
    const first = v * words
    floats.set(places.subarray(v * 3, v * 3 + 3), first)
    bytes.set(owners.subarray(v * 4, v * 4 + 4), first * 4 + 12)
    bytes.set(shares.subarray(v * 4, v * 4 + 4), first * 4 + 16)
    whole[first + 5] = packNormal(at(facing, v))
    const [parts = 0, second = 0, loose = 0] = v < cloth ? zones.subarray(v * 3, v * 3 + 3) : []
    bytes.set([stuff[v]!, loose, owners[v * 4]! < boardBones ? 255 : 0, slimness(outfit, v)], first * 4 + 24)
    bytes.set([parts, second], first * 4 + 28)
  }
  return whole
}

/** For each cloth vertex, the two other corners of every face around it. */
function fans({ cloth, near }: Outfit) {
  const around: number[][] = Array.from({ length: cloth }, () => [])
  for (let i = 0; i < near.length; i += 3) {
    const [a, b, c] = near.subarray(i, i + 3) as unknown as Vec
    if (a >= cloth) continue
    around[a]!.push(b, c)
    around[b]!.push(c, a)
    around[c]!.push(a, b)
  }
  const starts: number[] = []
  let next = cloth + 1
  for (const pairs of around) {
    starts.push(next)
    next += pairs.length
  }
  return Uint32Array.from([...starts, next, ...around.flat()])
}

/** Loose cloth hangs on the chest by a soft spring, so it is late when the body moves. */
function trail() {
  const axes = [spring(), spring(), spring()] as const
  return (chest: Vec, dt: number, cut: boolean): Vec => {
    const late = axes.map((own, i) => {
      if (cut) Object.assign(own, spring(chest[i]))
      return (dt > 0 ? pull(own, chest[i]!, 2.6, 0.42, dt) : own.value) - chest[i]!
    }) as unknown as Vec
    const far = Math.hypot(...late)
    return scale(late, 0.022 / (0.022 + far))
  }
}

/** The two skaters: their bodies, clothes and boards. `beside` gives what they can fall against. */
export async function riders(base: Base, { course, ground }: Site, beside: Beside): Promise<Riders> {
  const { kit } = base
  const { device } = kit
  const moving = kit.layout("rider skin", ["uniform", "read", "read", "read", "read", "write"], true)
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
  const [outfit, solid, shade, movePoints, turnNormals] = await Promise.all([
    load(),
    base.scene({ label: "rider", code, own, buffers, cull: "none" }),
    base.shade({ label: "rider", code, own, buffers: [buffers[0]!] }),
    compute("move_points"),
    compute("turn_normals")
  ])

  // Both riders wear the same data. A distant one is drawn with fewer faces over the same points.
  const resting = kit.buffer("rider at rest", 128 | 32, pack(outfit))
  const folds = kit.storage("rider folds", outfit.folds)
  const around = kit.storage("rider fans", fans(outfit))
  const faces = [outfit.near, outfit.far].map(list => ({ count: list.length, indices: kit.indices("rider", list) }))

  /** Everything one rider keeps on the device. */
  function person(look: Look) {
    const uniform = kit.uniform(`rider ${look.seed}`, 8 * 16)
    const drawn = kit.group("rider", own, [uniform])
    const boneData = new Float32Array(bones.length * 8)
    const boneBuffer = kit.storage("rider bones", boneData)
    const sizes = kit.uniform("rider sizes", 20 * 16)
    kit.write(sizes, new Uint32Array([outfit.points, outfit.cloth, outfit.poses.length]))
    kit.write(sizes, new Float32Array([outfit.step]), 12)
    const points = [0, 1].map(i => kit.buffer(`rider points ${i}`, 128 | 32, outfit.points * pointStride))
    const groups = points.map(goal =>
      kit.group("rider skin", moving, [sizes, resting, boneBuffer, folds, around, goal])
    )
    const drape = draper(outfit)
    const late = trail()
    const mind: Mover = mover(course.road, look)
    let now: { readonly bones: Skeleton; readonly moment: Moment } | undefined
    let fall: Tumble | undefined
    let before: Vec | undefined
    let flip = 0
    let level = 0
    let fresh = true
    let shown = false
    let air: Vec = [0, 0, 1]
    let lag: Vec = [0, 0, 0]
    let shares = new Float32Array()
    let run = 0

    function standing(rider: RiderState, dt: number, cut: boolean, around: Around) {
      const moment = mind.step(rider, dt, cut, around.cars, around.other)
      return { moment, bones: stand(moment) }
    }
    const falling = (body: Tumble, { s, u }: RiderState, dt: number, solids: readonly Solid[]) => {
      // Beside the road nobody runs into him, and the land alone decides where he goes.
      const moment = body.step(dt, solids, Math.abs(u) < halfWidth ? place(course.road, s, u) : undefined)
      return { moment, bones: stand(moment) }
    }

    return {
      update(rider: RiderState, dt: number, cut: boolean, around: Around) {
        const { near, past } = around
        const first = cut || now === undefined
        before = first ? undefined : now?.moment.frame.at
        if (rider.fallen === null) fall = undefined
        const last = first ? undefined : now
        const falls = rider.fallen !== null && !fall
        if (falls) {
          const start = last ?? standing(rider, 0, true, around)
          // The fall begins in the picture before, and so does all that moves around it.
          fall = tumble(ground, start.bones, start.moment.frame, rider, (last ? past : near)(start.bones.places[0]!))
        }
        // A board often comes to rest far away from its rider.
        const solids = fall ? near(fall.middle(), fall.board()) : []
        // What drove on while no picture came has not hit him with all of its way.
        if (cut) fall?.step(0, solids)
        now = fall ? falling(fall, rider, dt, solids) : standing(rider, dt, first, around)
        const { skeleton, frame } = now.moment
        air = fall ? scale(fall.speed(), -1) : turned(frame.turn, [0, 0, rider.v])
        run += Math.min(56, Math.hypot(...air) * 4) * dt
        lag = turned(frame.turn, late(skeleton.places[boneIndex.chest]!, dt, first || falls))
        shares = drape.step(skeleton.turns, dt, first)
        return {
          skeleton: now.bones,
          fallen: fall ? { at: fall.middle(), way: fall.way, speed: fall.speed(), down: fall.down() } : null
        }
      },
      /** How far it moves in `dt` seconds if nothing gets in its way. */
      ahead: (dt: number) => scale(air, -dt),
      hide() {
        now = fall = undefined
        shown = false
      },
      prepare(distance: number, visible: boolean) {
        const was = shown
        shown = visible && now !== undefined
        if (!shown || !now) return
        level = distance < 9 ? 0 : distance > 10 ? 1 : level
        fresh = before === undefined || !was
        flip = 1 - flip
        const { at: root, turn } = now.moment.frame
        const { turns, places } = now.bones
        turns.forEach((q, i) => {
          const [x, y, z, w] = q
          const t = sub(sub(places[i]!, root), turned(q, rest[bones[i]!]))
          boneData.set([
            x, y, z, w,
            0.5 * (t[0] * w + t[1] * z - t[2] * y),
            0.5 * (t[1] * w + t[2] * x - t[0] * z),
            0.5 * (t[2] * w + t[0] * y - t[1] * x),
            -0.5 * (t[0] * x + t[1] * y + t[2] * z)
          ], i * 8)
        })
        kit.write(boneBuffer, boneData)
        const speed = Math.hypot(...air)
        const high = (fall ? 0.008 : 0.0055) * smooth(4, 26, speed)
        // A taller body grows from its feet, or from the lowest thing that a fallen one lies on.
        const lowest = fall ? places.reduce((a, b) => (b[1] < a[1] ? b : a)) : places[boneIndex.deck]!
        const from = fall ? lowest : add(lowest, turned(turns[boneIndex.deck]!, [0, deckHeight, 0]))
        kit.write(sizes, new Float32Array([
          ...unit(speed > 0.1 ? air : turned(turn, [0, 0, 1])), high,
          ...lag, run,
          ...sub(from, root), look.tall,
          look.slim, 0, 0, 0,
          ...shares
        ]), 16)
        kit.write(uniform, new Float32Array([
          ...root, look.blur, ...(before ?? root), look.thin, ...look.shirt, look.print, ...look.jeans, 0,
          ...look.helmet, 0, ...look.stripe, 0, ...look.line, 0, ...wheel, 0
        ]))
      },
      compute(pass: GPUComputePassEncoder) {
        if (!shown) return
        pass.setBindGroup(0, groups[flip]!)
        pass.setPipeline(movePoints)
        pass.dispatchWorkgroups(Math.ceil(outfit.points / 64))
        pass.setPipeline(turnNormals)
        pass.dispatchWorkgroups(Math.ceil(outfit.cloth / 64))
      },
      draw(pass: GPURenderPassEncoder, light: boolean) {
        if (!shown) return
        const { indices, count } = faces[level]!
        pass.setBindGroup(1, drawn)
        pass.setVertexBuffer(0, points[flip]!)
        if (!light) {
          pass.setVertexBuffer(1, points[fresh ? flip : 1 - flip]!)
          pass.setVertexBuffer(2, resting)
        }
        pass.setIndexBuffer(indices, "uint32")
        pass.drawIndexed(count)
      }
    }
  }

  const people = [person(player), person(rival)] as const
  const bars = new Float32Array(32 * 8)
  let placed: Placed = { bars, center: [0, 0, 0], fallen: { player: null, rival: null } }
  /** What was around both of them in the last picture. */
  let past: Beside = () => []
  let ride: string | undefined
  return {
    now: () => placed,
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
      const { player, rival, cars } = state
      // A picture that comes late starts everything afresh but a fall. That ends with its ride.
      const same = state.ride === ride
      if (!same) for (const one of people) one.hide()
      ride = state.ride
      const among = (others: readonly Solid[]): Beside => (...places) =>
        solidsOf(course.road, cars, [...beside(...places), ...laid(course, state), ...others])
      const move = (i: 0 | 1, rider: RiderState, others: readonly Solid[]) => {
        const now = people[i].update(rider, dt, cut, { cars, other: i ? player : rival, near: among(others), past })
        measure(now.skeleton, bars, i * 16)
        return now
      }
      // The rival moves first as long as he rides. After that the player finds him where he should be by now.
      const rides = rival && rival.fallen === null ? move(1, rival, []) : null
      const theirs = rides ? limbs(bars, 16) : rival && same ? limbs(bars, 16, people[1].ahead(dt)) : []
      const own = move(0, player, theirs)
      const other = rides ?? (rival && move(1, rival, limbs(bars, 0)))
      if (!other) {
        people[1].hide()
        bars.fill(0, 16 * 8)
      }
      past = among([...limbs(bars, 0), ...limbs(bars, 16)])
      const pelvis = own.skeleton.places[0]!
      placed = {
        bars,
        center: [pelvis[0], pelvis[1] + 0.05, pelvis[2]],
        fallen: { player: own.fallen, rival: other?.fallen ?? null }
      }
    }
  }
}
