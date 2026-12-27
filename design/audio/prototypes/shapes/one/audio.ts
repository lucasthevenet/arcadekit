/** Shape 1: a sound is a node, and buses have names. Signatures only. */
import type { Duration, Effect, Layer, Scope } from "effect"
import { Node } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Renderer } from "arcadekit/browser"

export interface Device { readonly "~arcadekit/Audio/Device": never }
type Makes = Node.Making | Node.OnPage | Device
export type Clip = Asset.Ref<Asset.Sound>
export interface Stream { readonly _tag: "Stream"; readonly url: string }
export declare const stream: (url: string) => Stream

/** `To` names the buses it can send to. */
export interface Bus<out To extends string = string> { readonly "~arcadekit/Audio/Bus": To }
export interface BusSettings<To extends string> {
  readonly gain?: number
  readonly lowpass?: number
  readonly maxVoices?: number
  readonly compressor?: { readonly threshold?: number; readonly ratio?: number }
  readonly reverb?: { readonly impulse: Clip; readonly wet?: number; readonly dry?: number }
  readonly sends?: { readonly [K in To]?: number }
}
export declare const buses: <const K extends string>(table: { readonly [P in K]: BusSettings<NoInfer<K>> }) => { readonly [P in K]: Bus<K> }
export declare const master: Bus<never>

interface Voiced {
  readonly bus?: Bus
  readonly gain?: Renderer.Bound<number>
  readonly rate?: Renderer.Bound<number>
  readonly lowpass?: Renderer.Bound<number>
  readonly priority?: number
  /** How far it is heard, in units of the picture. With it, the sound comes from where the node is. */
  readonly reach?: number
}
export interface SoundProps extends Voiced { readonly clip: Clip | Stream }
export interface Play {
  readonly gain?: number
  readonly rate?: number
  /** Where, seen from the node. */
  readonly at?: { readonly x: number; readonly y: number; readonly z?: number }
}
export interface Sounding {
  readonly play: (options?: Play) => Effect.Effect<void>
  readonly stop: Effect.Effect<void>
  readonly drain: Effect.Effect<void>
  readonly ended: Node.Heard<void>
}
export interface LoopProps extends Voiced {
  readonly clip: Renderer.Bound<Clip | Stream | undefined>
  readonly playing?: Renderer.Bound<boolean>
  readonly fade?: Duration.Input
}
export interface LayersProps extends Omit<Voiced, "rate"> {
  readonly layers: Readonly<Record<string, { readonly clip: Clip; readonly gain?: Renderer.Bound<number>; readonly lowpass?: Renderer.Bound<number> }>>
  readonly playing?: Renderer.Bound<boolean>
  readonly fade?: Duration.Input
}
const none = null as never
export class Sound extends Node.Service<Sound>()("Sound", { make: (_: SoundProps) => none as Effect.Effect<Sounding, never, Makes> }) {}
export class Loop extends Node.Service<Loop>()("Loop", { make: (_: LoopProps) => none as Effect.Effect<void, never, Makes> }) {}
export class Layers extends Node.Service<Layers>()("Layers", { make: (_: LayersProps) => none as Effect.Effect<void, never, Makes> }) {}

export interface Held<To extends string> {
  readonly gain?: Renderer.Bound<number>
  readonly lowpass?: Renderer.Bound<number>
  readonly sends?: { readonly [K in To]?: Renderer.Bound<number> }
  readonly fade?: Duration.Input
}
export declare const hold: <To extends string>(bus: Bus<To>, change: Held<NoInfer<To>>) => Effect.Effect<void, never, Makes>
export declare const volume: (bus: Bus, gain: Renderer.Bound<number>) => Effect.Effect<void, never, Makes>
export declare const listen: Effect.Effect<void, never, Makes>
export declare const locked: Node.Reading<boolean>
export declare const prepare: (...all: readonly (Clip | Bus)[]) => Effect.Effect<void, Asset.LoadError, Device | Scope.Scope>

export type Trace = { readonly _tag: "Play" | "Stop" | "Dropped"; readonly node: string }
export declare const silent: (options?: { readonly trace?: (event: Trace) => void }) => Layer.Layer<Device>
export declare const webAudio: (options?: { readonly maxVoices?: number }) => Layer.Layer<Device, never, Asset.Store>
