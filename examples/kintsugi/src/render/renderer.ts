import * as V from "vgpu"
import { kinds, palmSlot, parts, slotsPerFighter, type Box, type Kind } from "../rig/parts.ts"
import { boxesOf, propBoxOf, propSlot, SceneBuffer } from "./scene-buffer.ts"
import { sceneFloats } from "./layout.ts"
import { createOverlay } from "./overlay.ts"
import { createPhoto, type Exposure } from "./photo.ts"
import { createPost } from "./post.ts"
import { createShelf } from "./shelf.ts"
import type { Shot } from "./shot.ts"
import backdropShader from "./shaders/backdrop.wgsl"
import bakeShader from "./shaders/bake.wgsl"
import blurSkyShader from "./shaders/blur-sky.wgsl"
import mainShader from "./shaders/main.wgsl"
import resolveShader from "./shaders/resolve.wgsl"
import ripplesShader from "./shaders/ripples.wgsl"
import composeShader from "./shaders/compose.wgsl"

export interface Quality {
  /** Traced pixels per output pixel, along one axis. */
  readonly scale: number
  readonly sky: readonly [number, number]
}
const hdr = "rgba16float"
const brick = 48
const pond = [-8, -5, 16, 8] as const

const same = (target: V.Target, [width, height]: readonly [number, number]) =>
  target.size[0] === width && target.size[1] === height

/** Low-discrepancy offsets for one sample per frame. */
function halton(index: number, base: number) {
  let f = 1
  let r = 0
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base
    r += f * (i % base)
  }
  return r
}

/** What the overlay and the post effects may read. */
export interface Studio {
  readonly gpu: V.Gpu
  /** Hold on to what was made here, until the renderer goes. */
  readonly keep: ReturnType<typeof createShelf>["keep"]
  /** The uniform buffer that `scene.wgsl` describes. */
  readonly scene: GPUBuffer
  readonly linear: GPUSampler
  /** Colour with the distance in alpha, then motion. Smaller than the picture by the quality scale. */
  readonly traced: V.Target
  readonly sky: V.Target
}

interface Hole {
  readonly at: readonly [number, number, number]
  readonly radius: number
}

/** Owns everything the tracer has on one device, from when it is made until `dispose`. */
export class Renderer {
  readonly gpu: V.Gpu
  readonly ready: Promise<void>
  #live = false
  #disposed = false
  #shelf = createShelf()
  #scene = new SceneBuffer()
  #uniform: GPUBuffer
  #form: V.Texture
  #trim: V.Texture
  #linear: GPUSampler
  #sky: V.Target
  #gloss: V.Target
  #diffuse: V.Target
  #ripples: [V.Texture, V.Texture]
  #traced: V.Target
  #history: [V.Target, V.Target]
  #picture: V.Target
  #compose: V.Effect[]
  #overlay: ReturnType<typeof createOverlay>
  #post: ReturnType<typeof createPost>
  #photo: ReturnType<typeof createPhoto>
  #bake: V.Compute
  #ripple: V.Compute[]
  #backdrop: V.Effect
  #blurGloss: V.Effect
  #blurDiffuse: V.Effect
  #main: V.Effect
  #resolve: V.Effect[]
  #stage = -1
  #baked = new Map<number, string>()
  #turn = 0
  #tide = 0
  #quality: Quality
  /** Read by the present effect after `render`. The object keeps its identity; its values change. */
  readonly output: Record<string, unknown> = {}

  constructor(gpu: V.Gpu, quality: Quality) {
    this.gpu = gpu
    this.#quality = quality
    const { keep } = this.#shelf
    this.#uniform = keep(gpu.gpu.createBuffer({
      label: "scene", size: sceneFloats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    }))
    const atlas = (label: string) => keep(V.texture(gpu, {
      kind: "3d", size: [8 * brick, 8 * brick, brick], format: hdr, usage: ["storage_binding", "texture_binding"], label
    }))
    const pool = (label: string) => keep(V.texture(gpu, {
      kind: "2d", size: [512, 256], format: hdr, usage: ["storage_binding", "texture_binding"], label
    }))
    const plate = (size: readonly [number, number], label: string) => keep(V.target(gpu, { size, format: hdr, label }))
    this.#form = atlas("form")
    this.#trim = atlas("trim")
    this.#linear = V.sampler(gpu, { magFilter: "linear", minFilter: "linear" })
    this.#sky = plate(quality.sky, "sky")
    this.#gloss = plate([512, 256], "sky-gloss")
    this.#diffuse = plate([64, 32], "sky-diffuse")
    this.#ripples = [pool("ripples-a"), pool("ripples-b")]
    this.#traced = keep(
      V.target(gpu, { size: [8, 8], colors: [{ format: hdr }, { format: "rg16float" }], label: "traced" })
    )
    this.#history = [plate([8, 8], "history-a"), plate([8, 8], "history-b")]
    this.#picture = plate([8, 8], "picture")

    const linear = this.#linear
    // Something valid to present until the pipelines are compiled.
    const blank = plate([1, 1], "blank")
    V.frame(gpu, f => f.pass({ target: blank, clear: [0, 0, 0, 1] }, () => {}))
    Object.assign(this.output, {
      finish: { bloom: 0, exposure: 0, vignette: 0, grain: 0, seconds: 0, shift: 0, fade: 0, spare: 0 },
      picture: blank, bloom: blank, linear
    })
    this.#bake = keep(V.compute(gpu, bakeShader, { label: "bake", set: { form: this.#form, trim: this.#trim } }))
    this.#ripple = [0, 1].map(i => keep(V.compute(gpu, ripplesShader, {
      label: "ripples", set: { before: this.#ripples[i]!, after: this.#ripples[1 - i]! }
    })))
    this.#backdrop = keep(V.effect(gpu, backdropShader, { label: "backdrop", set: { scene: this.#uniform } }))
    this.#blurGloss = keep(V.effect(gpu, blurSkyShader, {
      label: "sky-gloss", set: { skyMap: this.#sky, linear, blur: { spread: [60, 96, 0, 0] } }
    }))
    this.#blurDiffuse = keep(V.effect(gpu, blurSkyShader, {
      label: "sky-diffuse", set: { skyMap: this.#gloss, linear, blur: { spread: [1, 512, 0, 0] } }
    }))
    const inputs = {
      scene: this.#uniform, form: this.#form, trim: this.#trim, linear, skyMap: this.#sky, skyGloss: this.#gloss,
      skyDiffuse: this.#diffuse, ripples: this.#ripples[0]
    }
    this.#main = keep(V.effect(gpu, mainShader, { label: "trace", set: inputs }))
    this.#resolve = [0, 1].map(i => keep(V.effect(gpu, resolveShader, {
      label: "resolve", set: { history: this.#history[1 - i]!, linear }
    })))
    this.#compose = [0, 1].map(i => keep(V.effect(gpu, composeShader, {
      label: "compose", set: { settled: this.#history[i]!, linear }
    })))
    const studio: Studio = { gpu, keep, scene: this.#uniform, linear, traced: this.#traced, sky: this.#sky }
    this.#overlay = createOverlay(studio, this.#picture)
    this.#post = createPost(studio, this.#picture)
    this.#photo = createPhoto(studio, inputs, this.#history, this.#picture)
    this.ready = Promise.all([
      this.#bake.compile(), this.#ripple[0]!.compile(), this.#backdrop.compile(this.#sky),
      this.#blurGloss.compile(this.#gloss), this.#main.compile(this.#traced),
      this.#resolve[0]!.compile(this.#history[0]), this.#compose[0]!.compile(this.#picture),
      this.#overlay.compile(), this.#post.compile()
    ]).then(() => {
      this.#live = true
    })
  }

  get live() {
    return this.#live
  }

  get disposed() {
    return this.#disposed
  }

  dispose() {
    this.#disposed = true
    this.#live = false
    this.#shelf.clear()
  }

  set quality(quality: Quality) {
    this.#quality = quality
    if (same(this.#sky, quality.sky)) return
    this.#sky.resize(quality.sky)
    // The next frame paints it again.
    this.#stage = -1
  }

  /** How many paths each pixel of the photograph has, or 0 while the game is played. */
  get exposed() {
    return this.#photo.count
  }

  /** Add the passes of one picture to an open frame. `output` shows it afterwards. */
  render(frame: V.Frame, shot: Shot, surface: V.Surface, exposure?: Exposure) {
    if (!this.#live) return
    const [width, height] = surface.size
    // A finished photograph stays on the screen as it is, and the graphics card rests.
    if (exposure && this.#photo.resting(exposure, shot.camera, [width, height])) return
    const inner = [Math.max(16, Math.round(width * this.#quality.scale)), Math.max(16, Math.round(height * this.#quality.scale))] as const
    const resized = this.#resize([width, height], inner)
    const count = this.#scene.frame
    const jitter = [halton(count % 32 + 1, 2) - 0.5, halton(count % 32 + 1, 3) - 0.5] as const
    this.#scene.write(shot, inner, [width, height], jitter)
    this.gpu.gpu.queue.writeBuffer(this.#uniform, 0, this.#scene.data)
    if (this.#stage !== shot.mood.stage) this.#paintSky(frame, shot.mood.stage)
    this.#sculpt(shot)

    const turn = this.#turn
    this.#turn = 1 - turn
    const drops = Array.from({ length: 32 }, (_, i) => {
      const d = shot.drops[i]
      return d ? [d.x, d.z, d.radius, d.push] : [0, 0, 1, 0]
    })
    // The water stands still in a photograph, or no two paths would see the same lake.
    const flows = !exposure
    // One long step keeps the waves in time down to 30 frames a second. A longer one would not be stable.
    const long = Math.min(2, shot.step * 60)
    const ripple = this.#ripple[this.#tide]!
    if (flows) this.#tide = 1 - this.#tide
    ripple.set({ pool: { step: [0.992, 0.42, Math.min(32, shot.drops.length), long], drops, pond } })
    // The pass on `tide` 0 reads the first texture and writes the second, so this is the newest one either way.
    const pool = this.#ripples[this.#tide]
    this.#main.set({ ripples: pool })
    if (exposure) this.#photo.warm()
    else this.#photo.reset()
    const resolve = this.#resolve[turn]!
    // A target's own textures are replaced when it is resized, so bind the current ones.
    resolve.set({ traced: this.#traced.colors[0], motion: this.#traced.colors[1]!, how: { size: [inner[0], inner[1], width, height], jitter: [jitter[0], jitter[1], Number(shot.cut || resized || count === 0), 0] } })
    const now = this.#history[turn]!
    this.#overlay.prepare(shot)
    this.#post.prepare(shot)

    frame.computePass({ label: "simulate" }, pass => {
      if (flows) pass.dispatch(ripple, 64, 32)
      this.#overlay.simulate(pass)
    })
    frame.pass({ target: this.#traced, clear: false }, this.#main)
    frame.pass({ target: now, clear: false }, resolve)
    if (exposure) this.#photo.expose(frame, exposure, shot.camera, [width, height], { ripples: pool })
    // The overlay is drawn after the frames were blended, so sparks never smear into the history.
    frame.pass({ target: this.#picture, clear: false }, pass => {
      pass.draw(this.#compose[turn]!)
      if (exposure && this.#photo.ready) this.#photo.develop(pass, turn)
      this.#overlay.draw(pass)
    })
    this.#post.run(frame)
    Object.assign(this.output, this.#post.output)
  }

  /** True when the frames before this one no longer fit. They are as large as the output, whatever the traced size is. */
  #resize(output: readonly [number, number], inner: readonly [number, number]) {
    this.#traced.resize(inner)
    if (same(this.#history[0], output)) return false
    for (const target of this.#history) target.resize(output)
    this.#picture.resize(output)
    this.#post.resize(output)
    return true
  }

  #paintSky(frame: V.Frame, stage: number) {
    this.#stage = stage
    frame.pass({ target: this.#sky, clear: false }, this.#backdrop)
    frame.pass({ target: this.#gloss, clear: false }, this.#blurGloss)
    frame.pass({ target: this.#diffuse, clear: false }, this.#blurDiffuse)
  }

  /** Bake the pieces that are new or were just broken. */
  #sculpt(shot: Shot) {
    shot.bodies.forEach((body, who) => {
      const bake = (slot: number, kind: Kind, part: number) => {
        const holes = body.wounds.filter(w => w.part === part && w.hole > 0).map(w => ({ at: w.at, radius: w.hole }))
        this.#brick(who * slotsPerFighter + slot, kinds.indexOf(kind), body.look, boxesOf(body.look)[kind], holes)
      }
      parts.forEach((part, i) => bake(i, part.kind, i))
      const hand = parts.findIndex(part => part.kind === "fist")
      bake(palmSlot.L, "palm", hand)
      bake(palmSlot.R, "palm", hand + 1)
    })
    for (const prop of shot.props) this.#brick(propSlot + prop.kind, prop.kind, 2, propBoxOf(prop.kind), [])
  }

  #brick(slot: number, kind: number, who: number, box: Box, holes: readonly Hole[]) {
    const key = `${who}:${kind}:${holes.map(h => h.at.join() + "/" + h.radius).join(";")}`
    if (this.#baked.get(slot) === key) return
    this.#baked.set(slot, key)
    const wounds = Array.from({ length: 8 }, (_, i) => {
      const hole = holes[i]
      return hole ? [...hole.at, hole.radius] : [0, 0, 0, 0]
    })
    this.#bake.set({ job: { id: [slot, kind, who, Math.min(8, holes.length)], size: [...box.half, 0], centre: [...box.centre, 0], wounds } })
    this.#bake.dispatch(brick / 4, brick / 4, brick / 4)
  }
}
