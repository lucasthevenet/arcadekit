---
title: "Play sounds"
topics: [audio]
---

A simulation emits what happened. The local scene above it hears the message in `on` and starts the sound with `$.run`.

```ts
import { Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Sprint, SprintLogic } from "./test/fixtures/audio/cues.ts"

const boost = Asset.sound("/boost.ogg")
const finish = Asset.sound("/finish.ogg")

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

`Audio.cue` starts one sound and returns. It logs a load or playback failure, or calls `onError`, and never fails the scene. It releases its voice when the sound ends. A cue outlives the scene that started it, so the last shot of a level that has just ended is still heard.

What a session emits is heard once, when it is confirmed. A tick the session rolls back never confirms, so a prediction that is taken back makes no sound. Cue from the local scene's own input, or from `step` with `$.predicted.get(Sprint)`, when the sound should follow what this machine believes right now, such as the click of a button.

## Provide a device

```ts
import { Effect, Layer } from "effect"
import { Browser, WebAudio } from "arcadekit/browser"

const PracticeView = Browser.scene(PracticeLogic).make({ view: h => h.main("Listen") })

export const play = (element: HTMLElement) =>
  Effect.scoped(Effect.gen(function*() {
    yield* WebAudio.unlockOn(element.ownerDocument)
    yield* WebAudio.pauseWhileHidden(element.ownerDocument)
    yield* Audio.prepare(finish)
    return yield* Browser.run(PracticeView, element)
  })).pipe(Effect.provide(Layer.merge(Asset.layer(), WebAudio.layer({ maxVoices: 32 }))))
```

`WebAudio.unlockOn` resumes audio inside the player's first pointer, click or key press. If an attempt fails or the browser ignores it, the next gesture tries again. Alternatively run `Audio.unlock` in your own gesture handler. A suspended device rejects playback with `AudioError` and reason `"suspended"`. `WebAudio.pauseWhileHidden` suspends the device while the page is hidden. It only resumes a device it suspended itself, so a page the player never unlocked stays silent.

`WebAudio.unlockOn` yields a second effect that waits until one of these gestures has unlocked the device. Use it to start music that should play as soon as the browser allows it:

```ts
export const titleMusic = (element: HTMLElement) =>
  Effect.gen(function*() {
    const music = yield* Audio.music
    const ready = yield* WebAudio.unlockOn(element.ownerDocument)
    yield* Effect.forkScoped(Effect.andThen(ready, music.transition("/title.ogg")))
  })
```

If the device already runs, `ready` completes at once. If the scope closes before a gesture unlocks the device, `ready` never completes. Fork what waits for it in the same scope, as above.

`Audio.prepare` fetches and decodes a clip ahead of its first use, also while the device is suspended. Here the game opens once the finish sound is ready. Use `WebAudio.layer({ context })` to share an existing `AudioContext`. The owner of a supplied context closes it.

## Control what plays

| API | Behavior |
| --- | --- |
| `yield* Audio.play(clip, { loop: true, gain: 0.5 })` | Return a voice holding an asset lease. It plays until its scope closes. |
| `yield* Audio.stream(url, { bus: "music" })` | Stream a long track through a media element. Cross-origin servers must allow the request. |
| `voice.fade(gain, ms)`, `voice.pan(value)`, `voice.spatial({ x, y, z })` | Schedule gain changes, pan from −1 to 1 or move a source. `Audio.listener` sets the listener position. |
| `voice.stop`, `voice.awaitEnd` | Stop early or wait for cleanup. End reasons include natural completion, voice stealing and scope release. |
| `Audio.bus("effects").mute(true)`, `Audio.snapshot({ music: 0.4, effects: 1 }, 250)` | Route named buses through `master` and change levels. Gains are linear. Fade durations are milliseconds. |
| `yield* Audio.duck("music", 0.25, 100)` | Hold music at one quarter of its level until scope exit. The strongest active attenuation wins. |
| `const music = yield* Audio.music` | Use `yield* music.transition(clipOrUrl, { fadeMs: 500 })` to crossfade looping tracks. `music.stop` stops both sides. |
| `yield* Audio.stats` | Inspect device state, active and pending counts, and bus levels. |

The mixer defaults to 32 voices. `maxPending` separately bounds downloads and decodes awaiting playback and defaults to the voice limit. Configure individual buses with `buses: { effects: { maxVoices: 12, gain: 0.8 } }`. When full, the mixer retires the oldest voice at the lowest eligible priority. A lower-priority request fails with reason `"limit"`. Encoded clips use the asset budget. Each Web Audio device caches decoded buffers by the corresponding asset value, with decoded memory outside that budget.

To hear it, run `Effect.runFork(play(element))` from [feedback-canvas.ts](../../../../../../test/fixtures/audio/feedback-canvas.ts) with one empty element. Click Boost or focus the track and press Space. Press R to run again. Interrupt the fiber to remove the view and release the device. For a headless run, provide `Audio.silent({ trace })` in place of the Web Audio layer, as [play-audio.ts](../../../../../../test/fixtures/audio/play-audio.ts) does. It simulates short clips with the Effect clock and leaves loops running until stopped.
