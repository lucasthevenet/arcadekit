import * as Pipeable from "effect/Pipeable"
import type * as T from "three"
import { image, type Source, type Pass } from "./passes.js"

/** What one camera draws, or the finished drawing surface. */
export type Scope = "panel" | "surface"

/** Optional storage settings for a source image or an intermediate shader. */
export interface TargetOptions {
  /** Fraction of the drawing buffer dimensions. Defaults to full resolution. */
  readonly scale?: number
  /** Use half-float color on devices that support it. */
  readonly hdr?: boolean
}

/** Storage settings for a source image, which is the only one that shapes are drawn into. */
export interface SourceOptions extends TargetOptions {
  /**
   * How often each pixel looks for the edge of a shape. 4 makes edges smooth. Defaults to 1, which leaves stairs. A card
   * that has fewer samples uses those. `antialias` of `Three.configure` does not reach an image of a graph.
   */
  readonly samples?: number
}

/** A color sampler. Reusing an image shares its draw within one graph evaluation. */
export interface Color<S extends Scope = Scope> extends Pipeable.Pipeable {
  readonly channel: "color"
  readonly [image]: { readonly source: Source<S>; readonly pass?: Pass }
}

interface DepthInput<S extends Scope> {
  readonly channel: "depth"
  readonly [image]: { readonly source: Source<S> }
}

/** Referencing this sampler requests a depth texture for the panel. */
export type Depth = DepthInput<"panel">

/** Bind this description to a camera with the `panel` of `Draw3D.Camera`. */
export interface Panel extends Pipeable.Pipeable {
  readonly color: Color<"panel">
  readonly depth: Depth
}

/** Numeric uniforms map to GLSL float, vec2, vec3, vec4 and mat4, respectively. */
export type Value = number | readonly [number, number] | readonly [number, number, number] |
  readonly [number, number, number, number] | T.Matrix4

/** Borrow native objects during the draw. The target holds the original source image. */
export type Frame<S extends Scope> = {
  readonly time: number
  readonly renderer: T.WebGLRenderer
  readonly target: T.WebGLRenderTarget
} & (S extends "panel" ? {
  readonly scene: T.Scene
  readonly camera: T.PerspectiveCamera | T.OrthographicCamera
} : {})

/** Declare sampler dependencies directly. Only numeric values can change at draw time. */
export type Uniform<S extends Scope> = Color<S> | DepthInput<S> |
  Value | ((frame: Frame<NoInfer<S>>) => Value)

function color<S extends Scope>(source: Source<S>, pass?: Pass): Color<S> {
  return Object.freeze({
    ...Pipeable.Prototype, channel: "color" as const, [image]: Object.freeze({ source, ...(pass && { pass }) })
  })
}

function size(options: TargetOptions) {
  const scale = options.scale ?? 1
  if (!(scale > 0 && Number.isFinite(scale))) throw new RangeError("Invalid render target scale")
  return { scale, hdr: options.hdr ?? false }
}

function sourceOf<S extends Scope>(scope: S, options: SourceOptions): Source<S> {
  const samples = options.samples ?? 1
  if (!(Number.isSafeInteger(samples) && samples > 0)) throw new RangeError("Invalid samples per pixel")
  return Object.freeze({ scope, ...size(options), samples })
}

/**
 * Describe the color and depth of what one camera draws.
 *
 * @example
 * ```ts
 * import { Draw3D, RenderGraph } from "@arcadekit/three"
 *
 * const world = RenderGraph.panel()
 * export const eye = Draw3D.Camera.add("Eye", { panel: world })
 * export const graph = world.pipe(({ color, depth }) => RenderGraph.shader({
 *   uniforms: { picture: color, depthMap: depth },
 *   fragment: `vec4 shade(vec2 uv) {
 *     vec4 c = texture2D(picture, uv);
 *     return vec4(c.rgb * texture2D(depthMap, uv).r, c.a);
 *   }`
 * }))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function panel(options: SourceOptions = {}): Panel {
  const source = sourceOf("panel", options)
  const depth: Depth = Object.freeze({ channel: "depth", [image]: Object.freeze({ source }) })
  return Object.freeze({ ...Pipeable.Prototype, color: color(source), depth })
}

/**
 * Read the entire surface after everything on it has drawn. A surface has no single camera or depth image.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function surface(options: SourceOptions = {}): Color<"surface"> {
  return color(sourceOf("surface", options))
}

/**
 * Produce a color image from one or more uniforms sharing the same source. Supply the final
 * image to `Three.configure`. The renderer declares the uniforms, time and resolution in GLSL.
 *
 * @example
 * ```ts
 * import { RenderGraph, Three } from "@arcadekit/three"
 *
 * const picture = RenderGraph.surface()
 * export const renderer = Three.configure({
 *   graph: RenderGraph.shader({
 *     uniforms: { picture, tint: [1, 0.9, 0.8] },
 *     fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
 *   })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function shader<S extends Scope>(options: TargetOptions & {
  readonly uniforms: Readonly<Record<string, Uniform<S>>>
  /** GLSL defining `vec4 shade(vec2 uv)`. */
  readonly fragment: string
  /** A shader fills its whole image, so it has no edge of a shape. Give `samples` to the panel or the surface. */
  readonly samples?: never
}): Color<S> {
  const uniforms = { ...options.uniforms }
  let source: Source<S> | undefined
  for (const [name, value] of Object.entries(uniforms)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || /^(time|resolution|vUv|__proto__|gl_.*)$/.test(name)) {
      throw new TypeError("Invalid uniform " + name)
    }
    if (typeof value === "object" && image in value) {
      const origin = value[image].source
      if (source && origin !== source) throw new TypeError("Render graph inputs must share one source")
      source = origin
    }
  }
  if (!source) throw new TypeError("Expected a panel or surface image")
  return color(source, Object.freeze({
    ...size(options), uniforms: Object.freeze(uniforms), fragment: options.fragment
  }))
}
