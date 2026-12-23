/**
 * Wind Sprint: the audio family on the scene tree.
 *
 * A simulation emits what happened. The local scene above it hears those messages once the session confirms them and
 * turns each one into sound, so a boost that was predicted and rolled back is never heard twice.
 */
import { Schema } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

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

/** The runner spent a charge. */
export class Boosted extends Message.make("Boosted", { distance: Schema.Finite }) {}

/** The runner reached the line. */
export class Finished extends Message.make("Finished", { distance: Schema.Finite }) {}

/** The keys the page offers, and a tap on the track. Its two buttons raise the same input. */
export const Pad = Input.actions("Sprint", {
  Boost: Input.button([Input.key("Space"), Input.press({ surface: true })]),
  Restart: Input.button([Input.key("KeyR")])
})

export const Sprint = Scene.simulation({
  name: "Sprint",
  model: Schema.Struct({ distance: Schema.Finite, charges: Schema.Int, finished: Schema.Boolean }),
  input: { Boost: Pad.Boost },
  emits: [Boosted, Finished]
})

export const SprintLogic = Sprint.logic({
  init: () => ({ distance: 0, charges: 3, finished: false }),
  on: {
    Boost: $ =>
      $.model.finished || $.model.charges === 0
        ? $.model
        : $.evolve({ charges: charges => charges - 1, distance: distance => distance + 12 })
          .emit(new Boosted({ distance: $.model.distance + 12 }))
  },
  step: $ => {
    if ($.model.finished) return $.model
    const distance = $.model.distance + 1
    return distance >= 100
      ? $.set({ distance: 100, charges: $.model.charges, finished: true }).emit(new Finished({ distance: 100 }))
      : $.evolve({ distance })
  }
})

/**
 * The local scene around the sprint. It owns the session, hears what the runner did once it is confirmed and cues the
 * sound. Starting again mounts a new session beside the old one's sound.
 *
 * `$.run` starts a cue outside the tick, so a slow or locked device never stalls the simulation, and `Audio.cue`
 * ends by itself without failing the scene.
 */
export const Practice = Scene.local({ name: "Practice", model: Schema.Int, input: { Restart: Pad.Restart } })

export const PracticeLogic = Practice.logic({
  uses: [Scene.optional(Sprint)],
  init: () => 0,
  on: {
    Restart: $ => $.set($.model + 1),
    Sprint: {
      Boosted: $ => $.run(Audio.cue(Cues.boost, { bus: "effects" })),
      Finished: $ => $.run(Audio.cue(Cues.finish, { bus: "effects", priority: 5 }))
    }
  },
  children: ({ model }) => ({ sprint: Session.local(SprintLogic, { key: String(model) }) })
})
