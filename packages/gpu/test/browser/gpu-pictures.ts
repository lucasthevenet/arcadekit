/** What the tests of `@arcadekit/gpu` share: a canvas to paint on, its pixels, and what the device is asked for. */
import { expect, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Browser, type Renderer } from "arcadekit/browser"
import { Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, stage } from "../../../arcadekit/test/surfaces.ts"

export const screen = [96, 64] as const

/** A node of a page that says this. */
export function room<R>(make: Effect.Effect<void, never, R>, name = "Room") {
  class Room extends Node.Service<Room>()(name, { make: () => make }) {}
  return Room
}
/** What a picture is shown with, read again before each frame. */
export const bound = <D extends object>(read: () => D, names: readonly string[] = Object.keys(read())) =>
  Object.fromEntries(names.map(name => [name, Effect.sync(() => read()[name as keyof D])])) as never

/** How often each canvas was painted. */
const paints = new WeakMap<HTMLCanvasElement | OffscreenCanvas, number>()
const { getCurrentTexture } = GPUCanvasContext.prototype
GPUCanvasContext.prototype.getCurrentTexture = function() {
  paints.set(this.canvas, (paints.get(this.canvas) ?? 0) + 1)
  return getCurrentTexture.call(this)
}
export const painted = (canvas: HTMLCanvasElement | null) => canvas ? paints.get(canvas) ?? 0 : 0

// ---- Pictures

/** What a canvas shows right after it was painted. Later it is gone. */
export class Shot {
  constructor(readonly width: number, readonly height: number, readonly data: Uint8ClampedArray) {}
  static of(canvas: HTMLCanvasElement) {
    const copy = new OffscreenCanvas(canvas.width, canvas.height), ink = copy.getContext("2d")!
    ink.drawImage(canvas, 0, 0)
    return new Shot(canvas.width, canvas.height, ink.getImageData(0, 0, canvas.width, canvas.height).data)
  }
  /** Red, green and blue at a place, where 0, 0 is the upper left and 1, 1 the lower right. */
  at(x: number, y: number) {
    const i = (Math.floor(y * this.height) * this.width + Math.floor(x * this.width)) * 4
    return Array.from(this.data.subarray(i, i + 3))
  }
  hex(x: number, y: number) { return this.at(x, y).map(n => n.toString(16).padStart(2, "0")).join("") }
}
/** How many pixels are further apart than `more`. */
export function apart(a: Shot, b: Shot, more = 2) {
  expect([a.width, a.height]).toEqual([b.width, b.height])
  let count = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if ([0, 1, 2].some(k => Math.abs(a.data[i + k]! - b.data[i + k]!) > more)) count++
  }
  return count
}

/** A canvas with one picture. `show` paints it from this data and says what the canvas shows. */
export const play = <G>(picture: Gpu.Picture<G>, { size = screen, settings = {} }: {
  readonly size?: Renderer.PanelSize; readonly settings?: Gpu.Settings
} = {}) => Effect.gen(function*() {
  const errors: string[] = []
  const renderer = Gpu.configure({ pixelRatio: 1, onError: error => { errors.push(error.message) }, ...settings })
  const loaded = yield* renderer.load(picture), element = yield* stage
  let current: Gpu.Data<G> | undefined, time = 0
  const open = Effect.suspend(() => Effect.provide(
    Browser.attach(Browser.surface(room(Gpu.show(loaded, bound(() => current as object))), { size }), element), renderer.layer))
  let handle: Effect.Success<typeof open> | undefined
  const canvas = () => element.querySelector("canvas")!
  return {
    errors, canvas, element,
    /** Show the first picture, as soon as the canvas is open or has another device after a loss. */
    ready: (data: Gpu.Data<G>) => Effect.gen(function*() {
      current = data
      const before = painted(canvas()), on = handle ??= yield* open
      let shot: Shot | undefined
      yield* presentUntil(on, () => {
        if (painted(canvas()) > before) shot = Shot.of(canvas())
        return shot !== undefined
      })
      return shot!
    }),
    show(data: Gpu.Data<G>) {
      this.draw(data)
      return Shot.of(canvas())
    },
    /** Paint it without a look at the canvas. That look holds the page up until the card is done. */
    draw(data: Gpu.Data<G>) {
      current = data
      present(handle!, time += 16)
    }
  }
})
/** What all devices of the page hold and are asked to do, from now on. */
export function census() {
  const held = new Map<object, number>()
  const count = { submits: 0, uploaded: 0, groups: 0, bundles: 0, passes: 0, maps: 0, dispatches: 0, late: 0, made: 0 }
  const hold = <T extends GPUBuffer | GPUTexture | GPUQuerySet>(one: T, bytes: number) => {
    const destroy = one.destroy.bind(one)
    held.set(one, bytes)
    count.made++
    one.destroy = () => {
      held.delete(one)
      destroy()
    }
    return one
  }
  const pixel = { rgba8unorm: 4, "rgba8unorm-srgb": 4, rgba16float: 8, rg16float: 4, depth32float: 4 }
  const { createBuffer, createTexture, createQuerySet } = GPUDevice.prototype, { submit, writeBuffer } = GPUQueue.prototype
  const { beginRenderPass } = GPUCommandEncoder.prototype, { createRenderBundleEncoder, createBindGroup } = GPUDevice.prototype
  vi.spyOn(GPUDevice.prototype, "createBuffer").mockImplementation(function(this: GPUDevice, options) {
    return hold(createBuffer.call(this, options), options.size)
  })
  vi.spyOn(GPUDevice.prototype, "createTexture").mockImplementation(function(this: GPUDevice, options) {
    const one = createTexture.call(this, options)
    return hold(one, one.width * one.height * one.depthOrArrayLayers * one.sampleCount * pixel[options.format as keyof typeof pixel])
  })
  vi.spyOn(GPUDevice.prototype, "createQuerySet").mockImplementation(function(this: GPUDevice, options) {
    return hold(createQuerySet.call(this, options), 0)
  })
  vi.spyOn(GPUQueue.prototype, "submit").mockImplementation(function(this: GPUQueue, buffers) {
    count.submits++
    return submit.call(this, buffers)
  })
  vi.spyOn(GPUQueue.prototype, "writeBuffer").mockImplementation(function(this: GPUQueue, ...args) {
    count.uploaded += args[4] ?? 0
    return writeBuffer.apply(this, args)
  })
  vi.spyOn(GPUDevice.prototype, "createBindGroup").mockImplementation(function(this: GPUDevice, options) {
    count.groups++
    return createBindGroup.call(this, options)
  })
  vi.spyOn(GPUDevice.prototype, "createRenderBundleEncoder").mockImplementation(function(this: GPUDevice, options) {
    count.bundles++
    return createRenderBundleEncoder.call(this, options)
  })
  vi.spyOn(GPUCommandEncoder.prototype, "beginRenderPass").mockImplementation(function(this: GPUCommandEncoder, options) {
    count.passes++
    if (!Array.from(options.colorAttachments).length) count.maps++
    return beginRenderPass.call(this, options)
  })
  const { dispatchWorkgroups } = GPUComputePassEncoder.prototype
  vi.spyOn(GPUComputePassEncoder.prototype, "dispatchWorkgroups").mockImplementation(function(this: GPUComputePassEncoder, ...args) {
    count.dispatches++
    return dispatchWorkgroups.apply(this, args)
  })
  for (const name of ["createRenderPipeline", "createComputePipeline"] as const) {
    vi.spyOn(GPUDevice.prototype, name).mockImplementation(() => {
      count.late++
      throw new Error("A pipeline that the game has to wait for")
    })
  }
  return {
    count,
    get things() { return held.size },
    get bytes() { return Array.from(held.values()).reduce((sum, bytes) => sum + bytes, 0) },
    /** What was asked for since the last time. */
    since() {
      const seen = { ...count }
      for (const name of Object.keys(count) as (keyof typeof count)[]) count[name] = 0
      return seen
    }
  }
}

/** `GPUBufferUsage` and `GPUTextureUsage`, which TypeScript does not know. */
export const usage = { read: 0x01, uniform: 0x40 | 0x80 | 0x08, attached: 0x10, seen: 0x10 | 0x04 }

/** From above, `wide` of the world along the shorter side. */
export const above = (wide: number, x = 0): Gpu.Camera => ({
  eye: Vec3.make(x, 50, 0), target: Vec3.make(x, 0, 0), up: Vec3.make(0, 0, -1),
  near: 1, far: 100, projection: { kind: "orthographic", height: wide }
})
/** From the front. Two units high it is three wide, so a square of 2 by 2 goes from 1/6 to 5/6. */
export const facing = (height = 2, z = 10): Gpu.Camera => ({
  eye: Vec3.make(0, 0, z), target: Vec3.make(0, 0, 0), up: Vec3.make(0, 1, 0),
  near: 1, far: 100, projection: { kind: "orthographic", height }
})
export const bitmap = (width: number, height: number, color: (x: number, y: number) => number): Gpu.Bitmap => ({
  width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => {
    const pixel = i >> 2, c = color(pixel % width, Math.floor(pixel / width))
    return i % 4 === 3 ? 255 : (c >> (16 - 8 * (i % 4))) & 255
  })
})
export const red = 0xff0000, green = 0x00ff00, blue = 0x0000ff, white = 0xffffff
export const hex = (n: number) => n.toString(16).padStart(6, "0")

/** Linear light as the screen shows it. */
export const shown = (n: number) => Math.round(255 * Math.min(1, n <= 0.0031308 ? n * 12.92 : 1.055 * n ** (1 / 2.4) - 0.055))

/** Load a picture that cannot be loaded, and say why not. */
export const refused = <G>(picture: Gpu.Picture<G>) => Effect.gen(function*() {
  const error = yield* Effect.flip(Gpu.load(picture))
  expect(error._tag).toBe("RendererUnavailable")
  expect(error.backend).toBe("gpu")
  expect(error.cause).toBeInstanceOf(Error)
  return (error.cause as Error).message
}).pipe(Effect.scoped)
/** How a line ends that names the test, some lines below the one that asks. */
export const below = (down: number) => `:${Number(/\.test\.ts[^:]*:(\d+)/.exec(new Error().stack!.split("\n")[2]!)![1]) + down}\n`

/** Why a canvas stopped. */
export function fault(show: () => unknown) {
  try { show() } catch (error) { return String(error instanceof Error ? error.cause : error) }
  throw new Error("Nothing went wrong")
}

/** Every device that is opened from now on. */
export function devices() {
  const opened: GPUDevice[] = [], { requestDevice } = GPUAdapter.prototype
  vi.spyOn(GPUAdapter.prototype, "requestDevice").mockImplementation(async function(this: GPUAdapter, options) {
    const device = await requestDevice.call(this, options)
    opened.push(device)
    return device
  })
  return opened
}

/** A picture of cubes in the sun. */
export const yard = Gpu.given({
  camera: Gpu.eye(), sun: Gpu.eye({ size: [256, 256] }),
  cubes: Gpu.list({ at: "vec3f", turn: "angle", size: "vec3f", color: "color" })
})
/** A picture of as many dots as a test likes. */
export const field = Gpu.given({
  camera: Gpu.eye({ edges: "hard" }), night: "f32", tint: "color", dots: Gpu.list({ at: "vec3f", color: "color" })
})
const dots = Gpu.thing({ each: field.dots, shape: Gpu.box(0.9), color: ({ each }) => Gpu.wgsl`${each.color} * (1. - ${field.night})` })
export const fieldPicture = Gpu.picture({ given: field, sees: { camera: [dots] }, show: field.camera })
export const crowd = (count: number, color = 0x00ff00) =>
  Array.from({ length: count }, (_, i) => ({ id: i, at: [i % 200 - 100, 0, Math.floor(i / 200) - 50] as const, color }))
export const calm = { camera: above(100), night: 0, tint: 0 }
