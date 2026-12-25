---
title: "Play sounds"
topics: [audio]
---

A simulation emits what happened. The local scene above it hears the message in `on` and starts the sound with `$.run`. Use `Race`, `RaceLogic` and `Pad` from [Test a scene](/guides/testing/). The race emits `Boosted` when the player spends a charge and `Finished` when they cross the line.

```ts
import { Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

const boost = Asset.sound("/boost.ogg")
const finish = Asset.sound("/finish.ogg")

const Practice = Scene.local({ name: "Practice" })
const PracticeLogic = Practice.logic({
  uses: [Scene.optional(Race)],
  on: {
    Race: {
      Boosted: $ => $.run(Audio.cue(boost, { bus: "effects" })),
      Finished: $ => $.run(Audio.cue(finish, { bus: "effects", priority: 5 }))
    }
  },
  children: () => ({ race: Session.local(RaceLogic, { props: { runId: "practice" } }) })
})
```

`Audio.cue` starts one sound and returns. It logs a load or playback failure, or calls `onError`, and never fails the scene. It releases its voice when the sound ends. A cue outlives the scene that started it, so the last shot of a level that has just ended is still heard.

What a session emits is heard once, when it is confirmed. A tick the session rolls back never confirms, so a prediction that is taken back makes no sound. Cue from the local scene's own input, or from `step` with `$.predicted.get(Race)`, when the sound should follow what this machine believes right now, such as the click of a button.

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
    return yield* Browser.run(PracticeView, element, { actions: [Pad] })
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

## Start sounds together

Adaptive music is often a set of loops of one length, faded up and down while they play. A few milliseconds between them are audible, so start them with `Audio.playTogether`. It loads and decodes every clip first, then starts all of them on the same sample.

```ts
const layer = { bus: "music", loop: true, priority: 10 }

export const raceMusic = Effect.gen(function*() {
  const [calm, chase] = yield* Audio.playTogether([
    { clip: Asset.sound("/calm.ogg"), ...layer },
    { clip: Asset.sound("/chase.ogg"), ...layer, gain: 0 }
  ])
  const heat = (on: boolean) => Effect.andThen(calm.fade(on ? 0.3 : 1, 700), chase.fade(on ? 1 : 0, 700))
  return { heat }
})
```

Each part takes a clip and the options of `Audio.play`. The voices come back in the same order and are independent from then on. Loops stay in step while they have the same length and `rate`, also after the device was suspended. Streams have no exact start, so `playTogether` takes clips only.

All sounds of a group start, or none does:

| When | Result |
| --- | --- |
| The device is locked or suspended | It fails with reason `"suspended"` and loads nothing. Wait for the effect `WebAudio.unlockOn` yields, then start the group. |
| A clip fails to load | It fails with the error of that clip and releases the others. To play without a missing layer, run `Audio.prepare` on each clip first and leave out the ones that fail. |
| The voice limits have no room for all | It fails with reason `"limit"` and stops no other voice. As for a single sound, voices of the same or a lower priority make room. |

## Control what plays

| API | Behavior |
| --- | --- |
| `yield* Audio.play(clip, { loop: true, gain: 0.5 })` | Return a voice holding an asset lease. It plays until its scope closes. |
| `yield* Audio.stream(url, { bus: "music" })` | Stream a long track through a media element. Cross-origin servers must allow the request. |
| `voice.fade(gain, ms)`, `voice.pan(value)`, `voice.spatial({ x, y, z })` | Schedule gain changes, pan from −1 to 1 or move a source. `Audio.listener` sets the listener position. |
| `voice.stop`, `voice.awaitEnd` | Stop early or wait for cleanup. End reasons include natural completion, voice stealing and scope release. |
| `Audio.bus("effects").mute(true)`, `Audio.snapshot({ music: 0.4, effects: 1 }, 250)` | Route named buses through `master` and change levels. Gains are linear. Fade durations are milliseconds. |
| `Audio.bus("music").lowpass(500, 250)`, `Audio.bus("effects").send("hall", 0.5, 800)` | Fade a filter or a send like a gain. See [Put effects on a bus](#put-effects-on-a-bus). |
| `yield* Audio.duck("music", 0.25, 100)` | Hold music at one quarter of its level until scope exit. The strongest active attenuation wins. |
| `const music = yield* Audio.music` | Use `yield* music.transition(clipOrUrl, { fadeMs: 500 })` to crossfade looping tracks. `music.stop` stops both sides. |
| `yield* Audio.stats` | Inspect device state, active and pending counts, and bus levels. |

The mixer defaults to 32 voices. `maxPending` separately bounds downloads and decodes awaiting playback and defaults to the voice limit. Configure individual buses with `buses: { effects: { maxVoices: 12, gain: 0.8 } }`. When full, the mixer retires the oldest voice at the lowest eligible priority. A lower-priority request fails with reason `"limit"`. Encoded clips use the asset budget. Each Web Audio device caches decoded buffers by the corresponding asset value, with decoded memory outside that budget.

Serve the two audio files at the paths in `Asset.sound`. Start the page with `Effect.runFork(play(element))` and press Space to boost. Interrupt the fiber to remove the view and release the device.

For a headless run, provide `Audio.silent({ trace })` in place of the Web Audio layer. It simulates short clips with the Effect clock and leaves loops running until stopped.

## Put effects on a bus

Describe effects in the settings of a bus. Buses share a reverb by sending to one that has it.

```ts
export const device = WebAudio.layer({
  buses: {
    music: { compressor: { threshold: -18, ratio: 4 } },
    effects: { sends: { hall: 0.3 } },
    voices: { sends: { hall: 0.1 } },
    hall: { reverb: { impulse: Asset.sound("/hall.wav") } }
  }
})

export const loadHall = Audio.bus("hall").prepare

/** Muffle the music while a menu is open. */
export const menu = (open: boolean) => Audio.bus("music").lowpass(open ? 500 : 20_000, 250)
```

| Setting | Effect |
| --- | --- |
| `lowpass: 4000` | Low-pass filter with its cutoff in hertz. `Audio.bus(name).lowpass(hertz, ms)` fades it, also on a bus without this setting. 20000 lets everything through. |
| `compressor: { threshold, knee, ratio, attackMs, releaseMs }` | Evens out loud and quiet sounds. `{}` takes the defaults of the Web Audio compressor. |
| `reverb: { impulse, wet, dry }` | Echo of a place, from a recording of one short bang in it with one, two or four channels. `wet` is the gain of the echo and defaults to 1. `dry` is the gain of the sound itself and defaults to 0, for a bus that others send to. |
| `sends: { hall: 0.3 }` | Feed another bus as well, at this gain. `Audio.bus(name).send(to, gain, ms)` fades it, for example when the player walks into the hall. |

A reverb is silent until `Audio.bus(name).prepare` has loaded its impulse response. If that fails, `prepare` fails with the load or decode error, sounds play without the echo, and you can try again. Like `Audio.prepare`, it works on a locked device.

A sound passes the compressor, the reverb, the gain and then the filter of its bus. Sends come last, so a bus that is muted, ducked or muffled sends less as well. Buses cannot send in a circle, and `master` cannot send at all. Such a send throws a `RangeError`.

A compressor delays its bus by 6 ms. Keep sounds that must stay in step on one bus.

`Audio.silent({ trace })` reports effects as `Effects`, `Lowpass`, `Send` and `Impulse` events, so a test can check them without a device.
