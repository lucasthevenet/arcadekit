import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { loop } from "./loops.ts"
import { type Loop, loops } from "./score.ts"
import { type Sound, takes } from "./sound.ts"

const url = (name: string) => `./audio/${name}.mp3`
const names = Object.keys(takes) as Sound[]
const record = <K extends string, V>(keys: readonly K[], make: (key: K) => V) =>
  Object.fromEntries(keys.map(name => [name, make(name)])) as Record<K, V>

export const clips = record(names, name =>
  Array.from({ length: takes[name] }, (_, i) => Asset.sound(url(`${name}-${i + 1}`)))
)
const files = record(Object.keys(loops) as Loop[], name => loop(url(name)))

/** Sound that is locked, late or crowded out is not worth a word. Anything else is, once. */
const expected: readonly Audio.AudioError["reason"][] = ["suspended", "closed", "limit", "unavailable"]
const complaints = new Set<string>()
export const complain = (error: Audio.AudioError | Asset.LoadError) => {
  if (error._tag === "AudioError" && expected.includes(error.reason)) return Effect.void
  if (complaints.has(error.message)) return Effect.void
  complaints.add(error.message)
  return Effect.logWarning(error)
}

/** The loops of a page. One that cannot be loaded is lost, and whoever wanted to play it goes on without it. */
export function makeTracks() {
  const lost = new Set<Loop>()
  return {
    files,
    lost,
    load: (name: Loop) =>
      Effect.catch(lost.has(name) ? Effect.void : Audio.prepare(files[name]), error => {
        if (error._tag === "AssetLoadError" || error.reason === "decode") lost.add(name)
        return complain(error)
      })
  }
}
export type Tracks = ReturnType<typeof makeTracks>
