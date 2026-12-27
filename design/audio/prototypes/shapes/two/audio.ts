/** Shape 2: a sheet and a node that plays it, and the tree is the mixer. Signatures only. */
import type { Duration, Effect, Layer, Scope } from "effect"
import type { Node } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Renderer } from "arcadekit/browser"

export interface Device { readonly "~arcadekit/Audio/Device": never }
type Makes = Node.Making | Node.OnPage | Device
export type Clip = Asset.Ref<Asset.Sound>
export interface Stream { readonly _tag: "Stream"; readonly url: string }
export declare const stream: (url: string) => Stream

export interface Shot { readonly clip: Clip | Stream; readonly loop?: false; readonly gain?: number; readonly rate?: number; readonly priority?: number }
export interface Looped { readonly clip: Clip | Stream; readonly loop: true; readonly gain?: number; readonly rate?: number; readonly priority?: number }
export interface Sheet<S extends string, L extends string> { readonly "~arcadekit/Audio/Sheet": readonly [S, L] }
type Entries = Readonly<Record<string, Shot | Looped>>
type Loops<T> = { readonly [K in keyof T & string]: T[K] extends { readonly loop: true } ? K : never }[keyof T & string]
type Several<L, All = L> = L extends unknown ? [All] extends [L] ? false : true : never
/** A stream has no exact start, so it may loop only where it is the one loop of its sheet. */
type InStep<T> = true extends Several<Loops<T>> ? { readonly [K in Loops<T> & keyof T]: { readonly clip: Clip } } : unknown
export declare const sheet: <const T extends Entries>(table: T & InStep<T>) => Sheet<Exclude<keyof T & string, Loops<T>>, Loops<T>>

export interface Now { readonly gain?: Renderer.Bound<number>; readonly rate?: Renderer.Bound<number>; readonly lowpass?: Renderer.Bound<number> }
export interface Options<L extends string> {
  /** How far it is heard. With it, everything comes from where the node is. */
  readonly reach?: number
  /** All loops of a sheet start on the same sample, and stand still together. */
  readonly playing?: Renderer.Bound<boolean>
  readonly loops?: { readonly [K in L]?: Now }
  readonly fade?: Duration.Input
}
export interface Play { readonly gain?: number; readonly rate?: number; readonly at?: { readonly x: number; readonly y: number; readonly z?: number } }
export interface Player<S extends string> {
  readonly play: (sound: S, options?: Play) => Effect.Effect<void>
  readonly stop: Effect.Effect<void>
  readonly drain: Effect.Effect<void>
  readonly ended: Node.Heard<S>
}
export declare const add: <S extends string, L extends string>(name: string, sheet: Sheet<S, L>, options?: Options<L>) =>
  Effect.Effect<Player<S>, never, Makes>

/** For every sound of this node and those below it. Gains multiply on the way up, and filters follow each other. */
export interface Mix {
  readonly gain?: Renderer.Bound<number>
  readonly lowpass?: Renderer.Bound<number>
  readonly compressor?: { readonly threshold?: number; readonly ratio?: number }
  readonly reverb?: { readonly impulse: Clip; readonly wet?: Renderer.Bound<number>; readonly dry?: Renderer.Bound<number> }
  readonly maxVoices?: number
  readonly fade?: Duration.Input
}
export declare const mix: (settings: Mix) => Effect.Effect<void, never, Makes>
export declare const listen: Effect.Effect<void, never, Makes>
export declare const locked: Node.Reading<boolean>
export declare const prepare: (...clips: readonly Clip[]) => Effect.Effect<void, Asset.LoadError, Device | Scope.Scope>
export type Trace = { readonly _tag: "Play" | "Stop" | "Dropped"; readonly node: string; readonly sound: string }
export declare const silent: (options?: { readonly trace?: (event: Trace) => void }) => Layer.Layer<Device>
export declare const webAudio: (options?: { readonly maxVoices?: number }) => Layer.Layer<Device, never, Asset.Store>
