---
title: "Play sounds"
topics: [audio]
---

```ts
import { Effect, Layer } from "effect"
import { Simulation, Scene } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Finished, Race } from "./examples/race.ts"

const finish = Asset.sound("/finish.ogg")
const Chime = Audio.on(Race, Finished, {
  clip: finish, bus: "effects", priority: 5, delivery: "confirmed"
})
const practice = Simulation.make({ name: "Practice", initial: Race, scenes: [Race] }).pipe(
  Simulation.withPreparation(Scene.resources(Race, () => Audio.prepare(finish))),
  Simulation.withPolicy(Chime)
)
const devices = Layer.merge(Asset.layer(), WebAudio.layer({ maxVoices: 32 }))
```

Provide `devices` around the whole host. Call `yield* WebAudio.unlockOn(canvas.ownerDocument)` during setup to resume audio inside a pointer, click or keyboard gesture. Alternatively run `Audio.unlock` directly in the gesture handler. A suspended device rejects playback with `AudioError` and reason `"suspended"`. `Audio.prepare` can fetch and decode a clip while suspended. Use `WebAudio.layer({ context })` to share an existing `AudioContext`. The owner of a supplied context closes it.

`Audio.on` runs as a confirmed, match-owned policy. Each cue uses the match tick and event index to ignore duplicate delivery within that match. Policies also receive the originating scene instance in `confirmation.instance`. Fetch and playback run independently of other policies. A cue can finish across scene replacement. It logs a load or playback failure by default, or calls its `onError` callback. Preparing a required sound during scene entry makes a failure block that transition.

| API | Behavior |
| --- | --- |
| `yield* Audio.play(clip, { loop: true, gain: 0.5 })` | Return a voice holding an asset lease. For a scene loop, play it inside `Scene.resources`. |
| `yield* Audio.stream(url, { bus: "music" })` | Stream a long track through a media element. Cross-origin servers must allow the request. |
| `voice.fade(gain, ms)`, `voice.pan(value)`, `voice.spatial({ x, y, z })` | Schedule gain changes, pan from −1 to 1 or move a source. `Audio.listener` sets the listener position. |
| `voice.stop`, `voice.awaitEnd` | Stop early or wait for cleanup. End reasons include natural completion, voice stealing and scope release. |
| `Audio.bus("effects").mute(true)`, `Audio.snapshot({ music: 0.4, effects: 1 }, 250)` | Route named buses through `master` and change levels. Gains are linear. Fade durations are milliseconds. |
| `yield* Audio.duck("music", 0.25, 100)` | Hold music at one quarter of its level until scope exit. The strongest active attenuation wins. |
| `const music = yield* Audio.music` | Use `yield* music.transition(clipOrUrl, { fadeMs: 500 })` to crossfade looping tracks. `music.stop` stops both sides. |
| `yield* Audio.stats` | Inspect device state, active and pending counts, and bus levels. |

The mixer defaults to 32 voices. `maxPending` separately bounds downloads and decodes awaiting playback and defaults to the voice limit. Configure individual buses with `buses: { effects: { maxVoices: 12, gain: 0.8 } }`. When full, the mixer retires the oldest voice at the lowest eligible priority. A lower-priority request fails with reason `"limit"`. Encoded clips use the asset budget. Each Web Audio device caches decoded buffers by the corresponding asset value, with decoded memory outside that budget.

To try both features, run `Effect.runFork(play(canvas, panel))` from [feedback-canvas.ts](../../../../../../examples/feedback-canvas.ts) with a canvas and a separate empty div. Click Boost or focus the canvas and press Space. Press R with the canvas focused to restart. Interrupt the fiber to remove the controls and release the device. For a headless run, substitute `Audio.silent({ trace })` for the Web Audio layer. It simulates short clips with the Effect clock and leaves loops running until stopped.
