import { Action, Simulation, Scene } from "arcadekit"
import { Schema } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Boosted, Finished, Race } from "./race.ts"

// Two short original tones, encoded as mono PCM so the example can run offline.
function tone(hz: number) {
  const rate = 16_000
  const samples = 3200
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const label = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset)
  label(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  label(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, "data")
  view.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++) {
    const envelope = Math.min(i / 64, 1) * (1 - i / samples) ** 2
    const wave = Math.sin(2 * Math.PI * hz * i / rate)
    view.setInt16(44 + i * 2, wave * envelope * 12_000, true)
  }
  return Asset.sound("data:audio/wav;base64," + btoa(String.fromCharCode(...bytes)))
}

export const Cues = Asset.bundle("sprint", { boost: tone(523.25), finish: tone(783.99) })
export class Restart extends Action.make("Restart") {}
const Training = Scene.define({
  name: "Training", model: Schema.Int, clock: Race.spec.clock,
  props: Race.spec.props, actions: [Restart],
  children: ({ props, model }) => ({ race: Scene.child(Race, { props, key: String(model) }) })
}).logic({ init: () => 0, update: { Restart: $ => $.set($.model + 1) } })
export const Practice = Simulation.fromScene(Training).pipe(
  Simulation.withPreparation(Scene.resources(Race, () => Audio.prepare(Cues.boost))),
  Simulation.withPolicy(Audio.on(Race, Boosted, { clip: Cues.boost, bus: "effects" })),
  Simulation.withPolicy(Audio.on(Race, Finished, { clip: Cues.finish, bus: "effects", priority: 5 }))
)
