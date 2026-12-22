---
title: "Play sounds"
topics: [audio]
---

```ts
import { Effect, Layer } from "effect"
import { Scene } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Finished, Race } from "./examples/race/race.ts"

const finish = Asset.sound("/finish.ogg")
const Chime = Audio.on(Race, Finished, {
  clip: finish, bus: "effects", priority: 5, delivery: "confirmed"
})
const practice = Race.pipe(
  Scene.withPreparation(Scene.resources(Race, () => Audio.prepare(finish))),
  Scene.withPolicy(Chime)
)
const devices = Layer.merge(Asset.layer(), WebAudio.layer({ maxVoices: 32 }))
```

Provide `devices` around the whole host. Call `yield* WebAudio.unlockOn(canvas.ownerDocument)` during setup to resume audio inside a pointer, click or keyboard gesture. Alternatively run `Audio.unlock` directly in the gesture handler. A suspended device rejects playback with `AudioError` and reason `"suspended"`. `Audio.prepare` can fetch and decode a clip while suspended. Use `WebAudio.layer({ context })` to share an existing `AudioContext`. The owner of a supplied context closes it.

`Audio.on` runs as a confirmed, match-owned policy. Each cue uses the match tick and event index to ignore duplicate delivery within that match. Policies also receive the originating scene instance in `confirmation.instance`. Fetch and playback run independently of other policies. A cue can finish across scene replacement. It logs a load or playback failure by default, or calls its `onError` callback. Preparing a required sound during scene entry keeps the current children in place if loading fails.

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

To try both features, run `Effect.runFork(play(element))` from [feedback-canvas.ts](../../../../../../examples/audio/feedback-canvas.ts) with one empty element. Click Boost or focus the track and press Space. Press R with the track focused to restart. Interrupt the fiber to remove the view and release the device. For a headless run, substitute `Audio.silent({ trace })` for the Web Audio layer, as [play-audio.ts](../../../../../../examples/audio/play-audio.ts) does. It simulates short clips with the Effect clock and leaves loops running until stopped.

## Cue a scene on the tree

A scene on the kernel needs no policy. A simulation emits what happened; the local scene above it hears the event
once the session confirms it and starts the sound with `$.run`.

```ts
import { Scene, Session } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Boost, Sprint, SprintLogic } from "./examples/audio/cues.ts"

const Practice = Scene.local({ name: "Practice" })
const PracticeLogic = Practice.logic({
  uses: [Scene.optional(Sprint)],
  on: {
    Sprint: {
      Boosted: $ => $.run(Audio.cue(boost, { bus: "effects" })),
      Finished: $ => $.run(Audio.cue(finish, { bus: "effects", priority: 5 }))
    }
  },
  children: () => ({ sprint: Session.local(SprintLogic) })
})
```

`Audio.cue` starts one sound and returns. It never fails the scene, releases its voice when the sound ends, and
outlives the scene that started it, so the last shot of a level that has just ended is still heard. A cue from `on`
sounds a confirmed event exactly once: a tick the session rolls back never confirms, so a prediction that is taken
back is never heard at all. Cue from `press` or `step` instead when the sound should follow what this machine
believes right now, such as the click of a button.

`yield* WebAudio.pauseWhileHidden(document)` suspends the device while the page is hidden and resumes it when the
player comes back. It only resumes a device it suspended itself, so a page the player never unlocked stays silent.
