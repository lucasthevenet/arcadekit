/**
 * Shape B: a bank says which sounds there are, as `Animation.sprites` says which clips there are, and one node plays all
 * of them by name. Throwaway. It stands on the nodes of shape A, because what differs is how a game says it.
 */
import { Effect } from "effect"
import { Node } from "arcadekit"
import type { OnPage } from "../../../../packages/arcadekit/dist/Node.js"
import type { Mixer } from "../engine/mixer.ts"
import * as Nodes from "../nodes/audio.ts"

type Length = Parameters<typeof Node.after>[0]

export interface Entry {
  readonly sound: Nodes.Clip | Readonly<Record<string, Nodes.Clip>>
  /** It goes round until `stop`. */
  readonly loop?: boolean
  readonly gain?: number
  readonly bus?: Nodes.Bus
  readonly fade?: Length
  /** How near it is as loud as it was recorded, for a bank that is somewhere. */
  readonly distance?: number
}
export interface Bank<K extends string> {
  readonly entries: Readonly<Record<K, Entry>>
  /** The one that goes round from the start. */
  readonly initial: K | undefined
}
export interface Options {
  /** The gain of a layer, asked for before each frame. */
  readonly gain?: (layer: string) => Node.Reading<number>
}
export interface Playing<K extends string> {
  /** Play one of them. Nothing happens when it goes round already. */
  readonly play: (name: K, options?: { readonly rate?: number }) => Effect.Effect<void>
  readonly stop: (name: K) => Effect.Effect<void>
}

const sounds = <const E extends Readonly<Record<string, Entry | Nodes.Clip>>>(
  entries: E, initial?: keyof E & string
): Bank<keyof E & string> => ({
  initial,
  entries: Object.fromEntries(Object.entries(entries).map(([name, one]) => [name, "sound" in one ? one : { sound: one }])) as never
})

type Added<K extends string> = Effect.Effect<Playing<K>, never, Node.Making | Node.Current | OnPage | Mixer>

const adding = (add: (name: string, props: Nodes.SoundProps & { readonly distance?: number }) => Effect.Effect<Nodes.Sounding<never>, never, any>) =>
  <K extends string>(name: string, bank: Bank<K>, options: Options = {}): Added<K> => Effect.gen(function*() {
    const on = yield* Node.state<ReadonlySet<string>>(new Set(bank.initial === undefined ? [] : [bank.initial]))
    const made = new Map<string, Nodes.Sounding<never>>()
    for (const [key, { sound, ...entry }] of Object.entries<Entry>(bank.entries)) {
      const source = "source" in sound ? sound as Nodes.Clip : Nodes.Audio.layers(Object.fromEntries(
        Object.entries(sound).map(([layer, clip]) => [layer, { clip, gain: options.gain?.(layer) ?? 1 }])
      ))
      made.set(key, yield* add(`${name} ${key}`, { ...entry, sound: source, playing: Effect.map(on.get, on => on.has(key)) }))
    }
    return {
      play: (key, options) => bank.entries[key].loop ? on.update(on => new Set([...on, key])) : made.get(key)!.play(options),
      stop: key => on.update(on => new Set([...on].filter(it => it !== key)))
    } satisfies Playing<K>
  }) as never

export const Audio = { ...Nodes.Audio, sounds, add: adding(Nodes.Audio.Sound.add) }
export const Audio3D = { add: adding(Nodes.Audio3D.Sound.add as never) }
