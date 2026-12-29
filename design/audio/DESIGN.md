# Audio: a sound belongs to a node, and its place in the clip belongs to it too

Status: **all seven stages are built.** `arcadekit/audio` is what this describes, and [the guide](../../apps/docs/src/content/docs/guides/audio.md) teaches it. "Today" below is the module before that, which went with stage 7. Everything below ran first in [`prototype/`](https://github.com/lucasthevenet/arcadekit/tree/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype). That is no longer in the tree, and its links lead to the last commit that has it. What is measured of today's module was measured at b9c975b.

The audio module is older than nodes. This version makes a sound a part of a page, as `Draw2D` and `Draw3D` make a picture a part of it. The reference is Godot 4.8, read in its source.

## In short

```ts
// What goes on is a node. It is heard while it is there, from where it is.
yield* Audio.Sound.add("Engine", {
  clip: engine, loop: true, bus: engines, from: Audio.point3D({ near: 6, far: 150 }),
  rate: Effect.map(kart.speed, speed => 0.8 + speed / 50)
})
// What happens is a cue. This node plays it each time the signal is told.
yield* Audio.cue(kart.crashed.confirmed, [crash1, crash2], force => ({ from: Audio.point3D(), gain: force }))
// What a node makes of a bus holds while the node is there, and is undone with it.
yield* Audio.mix(music, { lowpass: 500, gain: 0.6, fade: 250 })
```

- **There is no `play`, no `stop` and no controller.** A handler that would have played something says `cue`. A mode that would have started something adds a `Sound`.
- **A tick that is rolled back is never heard.** Whether there is a sound is asked of the confirmed tick. How it sounds is asked of what the page shows, so an engine does not lag behind its picture.
- **Nobody unlocks the device.** Before the first gesture time stands still for a `Sound`, and with the gesture it is heard from its first sample. A `cue` that the device missed is gone.
- **Nobody moves a voice or an ear.** A sound is heard from its node by the camera of the picture.
- In ion-rush, `services.ts` keeps the record in `localStorage` and nothing else. The source of the game loses 86 lines and gains 34.

**What is dropped** is in section 7, with the reason for each.

## 1. The problems

A **trap** is code that looks right and is wrong. **Untidy** code works and costs attention. "Measured" is Chromium 159 or the silent device, at b9c975b.

| # | Problem | Example | Verdict |
| --- | --- | --- | --- |
| 1 | A signal of a followed node plays for a guess | `Node.connect(arena.struck, () => Node.fork(Audio.cue(thud)))`: the thud is heard for a hit that never was (measured, [`rollback.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/rollback.test.ts)) | **Trap** |
| 2 | A loop starts over when a guess was wrong | The barrel breaks in the prediction and not in the room. Its view is made again, and so is its hum: `start, stop, start` (measured) | **Trap** |
| 3 | The last word of a node is lost | `crashed.emit()` and `Node.free` in one tick: the view goes in the same beat, and the forked sound with it (measured). Nor does a view that is gone hear `.confirmed` | **Trap** |
| 4 | A sound in the plane has one side | With pixels as positions, a source 1 px to the right is heard on the right alone, and 200 px away it is at 0.005 (measured) | **Trap** |
| 5 | Turning the camera does not turn the ears | `Audio.listener` takes a position and no direction. A source on the right stays there when the camera turns around (measured) | **Trap** |
| 6 | A second start is out of step | Two `play` calls were 1280 samples apart (measured). `playTogether` solves the start, but a layer that comes later cannot join | **Trap** |
| 7 | Music has to know about the lock | `play` fails with `"suspended"`, so each title screen forks `Effect.andThen(ready, …)` | **Untidy** |
| 8 | A loop is a controller that somebody holds | `raceAudio: "start" \| "pause" \| "resume" \| "stop"` in ion-rush | **Untidy** |
| 9 | Services are captured by hand | `mixer` and `store` in `services.ts`, because the game calls from outside of the layer | **Untidy** |
| 10 | A bus is a string | `{ bus: "musik" }` compiles, and plays on a bus that nobody made | **Trap** |
| 11 | Two ways to change a level fight | `snapshot`, `bus.gain`, `mute` and `duck` write to the same gain, and a menu has to know what it was before | **Untidy** |

### What I looked at and would leave alone

- `Asset.sound`, the asset store and its budget.
- What a bus can do: a filter, a compressor, a reverb and sends, in this order.
- 32 voices by default, and that the oldest of the lowest priority gives way.
- `Audio.silent`, a device without a sound for servers and tests.

## 2. The rule

> **Whether** something is heard is asked of the tick that every machine agrees on. **How** it sounds is asked of what the page shows.

| Asked of the confirmed tick | Asked of what is shown |
| --- | --- |
| Is the node of the game there at all? `playing`, `gain`, the function of a `cue`, `gain` of a `mix` | `rate`, `lowpass`, `pan`, the place of the node and of the ears, `lowpass` and `sends` of a `mix` |

`gain` is on the left because it can turn silence into sound. So a volume that follows a game node is as late as the network, and a pitch is not.

A second rule says what a locked device, a lost voice and a hidden page have in common:

> A sound that lasts is state, and the device catches up with it. A sound that happens is an event, and an event that the device missed is gone.

A `Sound` owns its place in the clip, which follows from when it started and how fast it went. A voice of the device only makes it heard. So a sound that is held, silent, out of reach or without a voice costs no voice, and comes back at the exact sample where it would be.

### Before and after the first gesture

| | Before | With the gesture | Later, while the page is hidden |
| --- | --- | --- | --- |
| `Sound` | Loads and decodes. Its time stands still, and `ended` does not come | From its first sample. Layers in step start on the same one | Its time stands still. Then it goes on where it was |
| `Sound` with a stream | The same. The element does not play yet | From its start, without an exact sample | Pauses and goes on |
| `cue` | Loads its clips. A shot waits 0.2 s, and only the last one of a cue waits | The shot of the click that unlocks is heard, and nothing piles up | Is dropped |
| `mix` | Counts at once, without a fade | Is already so | Counts at once |
| `Audio.stats` | `state: "locked"`, for a hint that a click turns the sound on | `"running"` | `"hidden"` |

A `Sound` that is freed before the gesture is never heard, and does not fade out after it.

### When a prediction was wrong

| What the page saw | What is heard |
| --- | --- |
| A node of the game that never came | Nothing. A `Sound` in its view waits until the node is in the confirmed tick |
| The end of a node that goes on | The sound plays on as it was. The new view takes it up, with its voice and its place |
| The right end | The sound stops when the end is confirmed, also when the view goes on with its `Node.ending` |
| A signal in the last tick of a node | It is heard once, when it is confirmed. The cue keeps listening after its view is gone, and remembers where the view was |

All four are tests in [`rollback.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/rollback.test.ts), with two machines and a room that disagrees. They are in [`audio-rollback.test.ts`](../../packages/arcadekit/test/audio-rollback.test.ts) too, for what is built.

### What a page keeps of a guess

A page had one more way around the rule. I measured it, and stage 1 closes it ([`guess.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/guess.test.ts)):

```ts
const alarm = yield* Node.state(false)
yield* Node.connect(arena.struck, () => alarm.set(true))        // told for a guess
yield* Audio.Sound.add("Siren", { clip: siren, loop: true, playing: alarm.get })
```

`alarm` is state of the page, so asking for its confirmed value gave what it is. The siren played for a hit that never was. The same happened with a mode that the handler goes to, and with a signal that a `Node.process` emits after it read the game.

The audio module cannot see this. The tree can. While a prediction is told or read in a handler or a process, `tree.guess` is on. A cell that is set then, or a node that is made then, is marked. `Node.confirmed` of a marked cell throws, and a `Sound` or a `cue` that comes from one will do the same:

> Page/Arena.View/# keeps something that was only predicted, so it cannot say what is confirmed. Set it from `.confirmed` or `Node.confirmed`, in a handler or a process that asks for nothing predicted

There are more ways into the state of a page than those three: where a node is, what `match.predicted` gives, a timer, a tween or a timeline that a guess started, a member that it added, a world of entities, and a row of a predicted list. Each has its test in [`page-guess.test.ts`](../../packages/arcadekit/test/page-guess.test.ts). Without the marks, all 20 pass a guess for confirmed.

A page with up to 3000 followed nodes and a tick of a game cost the same with the marks and without them, as far as I can measure.

What still gets through is a guess that leaves the tree: a `let` beside the node, work that `Node.fork` finishes later, a body that a guess pushed, or a member that is missing because a guess ended it. What `make` reads does not count either, because it says what a node is like.

## 3. A sound that goes on

```ts
declare class Sound {
  static add(name: string, props: {
    clip: Clip | Stream; loop?: boolean; bus?: Bus; priority?: number; fade?: Duration.Input
    playing?: Bound<boolean>; gain?: Bound<number>; rate?: Bound<number>; lowpass?: Bound<number>
  } & ({ from: Point } | { pan?: Bound<number> })): Effect<{ ended: Node.Heard<void> }, never, Making | OnPage | Mixer>
}
declare const stream: (url: string) => Stream
declare const point2D: (reach?: { near?: number; far?: number; at?: Node2D.At }) => Point
declare const point3D: (reach?: { near?: number; far?: number; at?: Node3D.At }) => Point
declare const ears2D: Effect<void>, ears3D: Effect<void>
declare const inStep: (options?: { rate?: Bound<number> }) => Effect<void>
```

- **It plays once, from its start.** A new node is how it starts over, so there is no `seek` and no `play`. `playing: false` holds it.
- **It fades out after its node is gone.** Two modes with a track each crossfade, without a word about it.
- **`from` or `pan`, not both.** A sound with a place is loud up to `near`, half as loud at twice that, and at `far` it is silent and takes no voice.
- **The camera hears.** `ears2D` and `ears3D` move the ears to a node, such as the hero that a camera looks down on. A plane without a camera is heard from the middle of its picture, and a space without one from its origin.
- **`inStep` is about the sounds below its node.** They share one clock. One that comes later, or comes back, joins on the sample.

## 4. A sound that happens

```ts
declare const cue: <A>(
  signal: Sure<A> | Effect<Sure<A>>, clip: Clip | readonly [Clip, ...Clip[]],
  shot?: Shot | ((value: A) => Shot | undefined | Effect<Shot | undefined>)
) => Effect<void, never, Current | Making | OnPage | Mixer>
```

`Sure` is a signal that no rollback takes back: what a match has `heard`, a press at this machine, a signal of a node of the page, or `.confirmed`. `kart.crashed` itself does not compile. Of several clips it is another one each time. A shot plays to its end, also when the node is gone.

## 5. Buses

```ts
export const music = Audio.bus("music", { gain: 0.8, compressor: { threshold: -18, ratio: 4 } })
export const hall = Audio.bus("hall", { reverb: { impulse: Asset.sound("/hall.wav") } })
export const effects = Audio.bus("effects", { maxVoices: 12, sends: [{ to: hall, gain: 0.3 }] })

yield* Audio.mix(music, { gain?, lowpass?, sends?, fade? })   // each value may be bound
```

A bus is a constant, like an `Input.actions` or an `Asset`, and the device has no list of them. It can only send to one that is declared above it, and a `mix` that would close a circle is refused. Two buses cannot have one name. What nodes ask of one bus is put together: gains multiply, the lowest filter counts, and the highest send counts. When a node goes, what it asked goes with it.

## 6. The cases

They pass the type checker, and the ones named here also ran. The files are complete, and this shows what matters in each.

**ion-rush** ([`run.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/ion-rush/src/game/run.ts), [`game.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/ion-rush/src/game/game.ts)). The test of the game runs against this, with the silent device in place of its stub for `raceAudio`.

```ts
const racing = Effect.map(phase.now, now => now === "race")
const loop = { loop: true, playing: racing } as const
yield* Audio.Sound.add("Turbine", { ...loop, clip: clips.turbine, gain: 0.63, fade: 350 })
yield* Audio.Sound.add("Music", { ...loop, clip: clips.music, gain: 0.26, fade: 600 })
yield* Audio.cue(race.heard(Boosted), clips.rush, { gain: 0.8 })
yield* Audio.cue(race.heard(Impact), clips.impact, { gain: 1.2 })
yield* Audio.cue(race.heard(Countdown), clips.signal, ({ seconds }) => ({ gain: 3, rate: seconds === 0 ? 1.5 : 1 }))
yield* Audio.cue(race.heard(Finished), clips.signal, { gain: 3, rate: 1.5 })
// game.ts
yield* Audio.mix(Audio.master, { gain: Effect.map(muted.get, muted => (muted ? 0 : 1)) })
```

One thing changes for the player: after a pause the song goes on where it was. Today it runs on in silence.

**A one-shot on a confirmed message** ([`confirmed.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/cases/confirmed.ts)), and on a signal of a node, and on a press:

```ts
yield* Audio.cue(race.heard(Lap), bell, ({ left }) => ({ rate: left === 1 ? 1.5 : 1, priority: 5 }))
yield* Audio.cue(kart.crashed.confirmed, crash, force => ({ bus: effects, from: Audio.point2D(), gain: force }))
yield* Audio.cue(Seat.anyone.pressed(Ui.Open), click, { bus: ui })
```

**A moving 3D source and a moving camera** ([`space.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/cases/space.ts)). Nothing in the page mentions a position twice:

```ts
class KartView … {                                            // follows a kart
  yield* Draw3D.Box.add("Body", { scale: [1, 0.5, 2], lit: true })
  yield* Audio.Sound.add("Engine", {
    clip: engine, loop: true, bus: engines, from: Audio.point3D({ near: 6, far: 150, at: { x: 0, y: 0.3, z: 1 } }),
    rate: Effect.map(kart.speed, speed => 0.8 + speed / 50)
  })
}
class Crane … { yield* Node3D.bind(orbit); yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] }) }
```

**Layered music in step** ([`layers.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/cases/layers.ts)). The drums are a node of a mode, and join on the sample:

```ts
yield* Audio.inStep({ rate: Effect.map(duel.danger, danger => danger ? 1.05 : 1) })
yield* Audio.Sound.add("Calm", { ...layer, clip: calm })
yield* Audio.Sound.add("Chase", { ...layer, clip: chase, gain: Effect.map(duel.danger, danger => danger ? 1 : 0) })
yield* Mode.make<{ Alone: void; Boss: void }>()("Guest", "Alone", guest => ({
  Alone: Node.connect(duel.boss.confirmed, () => guest.go("Boss")),
  Boss: Audio.Sound.add("Drums", { ...layer, clip: drums })
}))
```

**A pause menu that muffles the music** ([`pause.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/cases/pause.ts)):

```ts
Pause: Effect.gen(function*() {
  yield* Audio.mix(music, { lowpass: 500, gain: 0.6, sends: [{ to: hall, gain: 0.5 }], fade: 250 })
  yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Play"))
})
```

**These do not compile**, and [`refused.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/refused.ts) checks each one:

- a `Sound`, a `cue` or a `mix` in a game;
- a `cue` of `kart.crashed` without `.confirmed`, of a stream, or with `loop`;
- `pan` together with `from`, `far` without `from`, a bus as a string, and an address in place of a clip;
- a send to the master;
- a page with sound, or a `Story` of it, without a device;
- a `Sound` that a handler adds.

### The shape that was not chosen

I drew three shapes on the same cases. A reviewer that saw only the code compared them and picked the same one. The strongest other one is a faithful port of Godot, and it is in [`prototype/other`](https://github.com/lucasthevenet/arcadekit/tree/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/other): its cases type check, and it does not run.

```ts
const bang = yield* Audio.Player2D.add("Bang", { stream: Audio.random([crash1, crash2]), polyphony: 3 })
yield* Node.connect(kart.crashed, force => bang.play({ gain: force }))   // waits until it is confirmed
yield* Node.ending(bang.drain)
```

| | Players with `play` and `stop` | Sounds and cues |
| --- | --- | --- |
| Who knows that music plays | The player, and whoever called `play` | The tree |
| Ways to start a sound | `autoplay`, `play`, and `paused` | It is there |
| A rolled back tick | `play` in a handler is held until the signal is confirmed. The same `play` in a `Node.process` dies at run time | The signal has to be a sure one, or it does not compile |
| The last crash of a kart | `Node.ending(bang.drain)`, which one can forget | Heard |
| Layers | A list of values in one player. A mode cannot own one of them | Nodes |
| To learn | 3 players, 2 listeners, 4 kinds of stream, `Mix` | `Sound`, `cue`, `mix`, `inStep`, 2 points, 2 ears |
| Better at | Reads like Godot. A frozen match holds its sounds by itself | |

Three of its ideas are in the recommended shape: buses as constants, several clips for one shot, and a layer that unlocks itself. From the third shape came that the voice belongs to the node of the game, and not to the view.

## 7. What it costs

### Every row of the guide

"Control what plays":

| Today | Instead |
| --- | --- |
| `yield* Audio.play(clip, { loop: true, gain: 0.5 })` | `Audio.Sound.add(name, { clip, loop: true, gain: 0.5 })` |
| `yield* Audio.stream(url, { bus: "music" })` | `Audio.Sound.add(name, { clip: Audio.stream(url), bus: music })` |
| `voice.rate(value, ms)`, `voice.lowpass(hertz, ms)` | Bind `rate` and `lowpass`. For a glide, bind a `Tween` |
| `voice.fade(gain, ms)` | Bind `gain`, with `fade` for how long a change takes |
| `voice.pan(value)` | Bind `pan` |
| `voice.spatial({ x, y, z })` and `Audio.listener` | `from: Audio.point2D()` or `point3D()`, and the camera or `ears2D` and `ears3D` |
| `voice.stop` | The node goes, or `playing` is false |
| `voice.awaitEnd` | `ended` of a `Sound`. **Dropped:** the reason of an end. See below |
| `Audio.bus("effects").mute(true)`, `Audio.snapshot({ … }, 250)` | `Audio.mix(effects, { gain: … , fade: 250 })`, one for each bus |
| `Audio.bus("music").lowpass(500, 250)`, `Audio.bus("effects").send("hall", 0.5, 800)` | `Audio.mix(music, { lowpass: 500, fade: 250 })`, `Audio.mix(effects, { sends: [{ to: hall, gain: 0.5 }], fade: 800 })` |
| `yield* Audio.duck("music", 0.25, 100)` | `Audio.mix(music, { gain: 0.25, fade: 100 })`. **Changed:** two ducks multiply, where the strongest one won |
| `const music = yield* Audio.music`, `transition`, `stop` | A `Sound` with `fade` in each mode. `Audio.mix` or `playing` for silence |
| `yield* Audio.stats` | `Audio.stats`, with `state`, `voices` and the gain and voices of each bus. **Dropped:** the number of pending sounds |

"Start sounds together":

| Today | Instead |
| --- | --- |
| The device is locked: it fails with `"suspended"` | Nothing fails. The layers wait, and start together with the gesture |
| A clip fails to load: it fails and releases the others | The failure is logged, that layer is silent, and the others start. `Audio.prepare` fails, for a page that wants to do something else |
| No room for all voices: it fails with `"limit"` and stops no other voice | Each layer takes a voice by its `priority`. One without a voice is silent and joins as soon as there is room. **Dropped:** all or none |

"Put effects on a bus":

| Today | Instead |
| --- | --- |
| `lowpass: 4000` | The same in `Audio.bus(name, { … })`. No filter is `undefined`, and not 20000 |
| `compressor: { threshold, knee, ratio, attackMs, releaseMs }` | `attack` and `release` are durations, as everywhere |
| `reverb: { impulse, wet, dry }` | The same. The device loads the impulse with the first node that uses the bus |
| `buses: { master: { compressor } }` | `WebAudio.layer({ compressor })`, because the master is no bus that a game declares. Its gain and its filter are a `mix` |
| `sends: { hall: 0.3 }` | `sends: [{ to: hall, gain: 0.3 }]` |

### Every other old name

| Gone | Instead |
| --- | --- |
| `Audio.cue(clip, options)` in `Node.fork` | `Audio.cue(signal, clip, options)` in `make`. `Node.connect` around it goes |
| `onError` of `Audio.cue` | `Audio.prepare`, which fails. A sound that fails later is logged once |
| `Audio.playTogether(parts)`, `Part`, `Voices` | `Audio.inStep()` and a `Sound` for each part |
| `Audio.music`, `Music`, `Track`, `fadeMs` | `Audio.Sound` with `fade` |
| `Audio.unlock`, `WebAudio.unlockOn(target)` and its `ready` | `WebAudio.layer()` does it, on the document or `unlockOn: element`. Nobody waits for it |
| `Audio.suspend`, `WebAudio.pauseWhileHidden(document)` | `WebAudio.layer()` does it, unless `playHidden: true`. To be silent, `Audio.mix(Audio.master, { gain: 0 })` |
| `Audio.bus(name)` with `gain`, `fade`, `mute`, `lowpass`, `send` | `Audio.bus(name, settings)` declares it, and `Audio.mix` changes it |
| `Audio.bus(name).prepare` | Nothing. To wait for it, `Audio.prepare(impulse)` |
| `Audio.prepare(clip)` | `Audio.prepare(...clips)` |
| `buses` of `WebAudio.layer` and `Audio.silent`, `BusSettings.sends` as a record | The constants |
| A sound without `bus` is on `"effects"` | It is on the master |
| `maxVoices` of the device and of a bus | The same |
| `maxPending` | Nothing. Loading is bounded by the asset store |
| `Audio.silent({ suspended, durationMs, trace })` | `Audio.silent({ state, length, trace })`. `state` is asked on each tick, so a test can lock and unlock |
| `Audio.make(driver)`, `Audio.makeSilent`, `WebAudio.make`, `Driver`, `Channel`, `Controls`, `Playback`, `Media`, `Service` | **Dropped.** The layers are the only way to a device |
| `Voice`, `End`, `Position`, `Options`, `Settings`, `ResolvedEffects` | Nothing outside of the module needs them |
| `AudioError` with `suspended`, `closed`, `limit`, `play`, `device` | `AudioError` with `unavailable` and `decode`. The others are no failures any more |
| The events `Play`, `Release`, `Fade`, `Filter`, `Pan`, `Position`, `Listener`, `Effects`, `Lowpass`, `Send`, `Impulse` of a trace | `Start`, `Stop`, `End`, `Gain`, `Rate`, `Look` (place, side and filter as the ears have them) and `Bus` |

### What is dropped, and why

- **Sound without a page.** An Effect that has no node cannot play. It could not say whose sound it is, and every example has a page. A page can be one node. That holds for clips. Audio nodes that a game makes itself can play without a page, because [their scope says whose they are](../audio-own-nodes/DESIGN.md).
- **Why a sound ended.** `stolen`, `released` and `closed` were for whoever held a voice. A stolen `Sound` has not ended.
- **All or none for a group.** It protected the start of layers. A layer without a voice joins later, on the sample, so there is nothing left to protect.
- **`maxPending`.** A cue loads its clips with its node, and not with each shot.
- **A device of your own.** The contract inside changes with this design, and I know of no driver outside of the package. If you do, tell me, and the contract stays public.

### Costs

- **It replaces the whole module.** That is 761 lines in `src/audio` and 415 in `WebAudio.ts`. The prototype has 1065 lines, without compressor, reverb and the workaround for fades that `WebAudio.ts` has today. I expect about 1300.
- **1406 lines of tests** are about names that go. Most say something that stays true and have to be written again.
- **Each `Sound` asks what is bound on each tick**, like a drawing does. With the silent device that is 0.07 ms a tick for 30 sounds with two bound props, and 2.7 ms for 1000 (medians). In views that follow a game and ask it for their `gain`, 30 sounds add 0.09 ms and 1000 add 4.1 ms.
- **The module reaches into the page**: poses, cameras, and the ears of a followed node. A camera has to say where it is at a tick, also between two frames, so what draws and what is heard cannot drift apart.
- **Five changesets that were not released yet** described names that go. One takes their place.

### The weakest points

1. **A guess that leaves the tree is heard.** Section 2 says what still gets through.
2. **The marks can be too strict.** A process that reads something predicted and then sets a state from something confirmed gets that state marked. The way out is two processes, and the message says so.
3. **`ended` does not come while the device is locked.** An intro that waits for its narrator waits for the gesture. That is right for a voice and surprising for a splash screen, which should count ticks.
4. **A confirmed sound is late.** On a remote match it comes about one round trip after the picture. That is so today. A shot that must follow the finger is a cue of `Seat.anyone.pressed`, and the page takes the risk that the game refuses the shot.
5. **A frozen match does not hold its sounds.** The page says `playing`. The other shape did it by itself, but then the music over a pause menu needs an exception.
6. **In step and followed, a wrong guess starts over.** That was so in the prototype. Stage 6 solved it: the clock of the layers is kept like a sound is, and the new view takes up both.
7. **A sound behind you is like one in front.** We compute the distance and the side ourselves, so a headless test hears the same as a browser. A device for headphones could do more, and could come later as an option of the layer.
8. **Only Chromium.** The proof ran in Chromium 159 on Linux, without a real speaker. Safari and Firefox did not run. iOS has its own rules for the lock. The prototype uses `cancelAndHoldAtTime`, which Firefox does not have, and stage 2 does not.
9. **What lives shorter than the round trip is silent.** Its view is gone before the tick that has the node is confirmed, so its `Sound` never begins. On one machine it is heard. A `cue` is for that, because a signal is confirmed also when its view is gone.

### What does not change

A game still announces and never plays. Checkpoints, recordings and the wire have no trace of sound. A server and a replay need no device, because a game with a sound does not compile. `Asset.sound`, bundles and preloading work as before.

## 8. Stages

Each is a pull request with its changeset and its tests. Stages 2 to 6 add files that only their tests import, so nothing is half moved. Stage 7 exchanges the module.

1. **The page knows what it only guesses. Done.** The marks, their tests and rules, a paragraph in the guide, and a measurement of the tick. It repairs `Node.confirmed` for pictures too, and is worth having if the rest is refused.
2. **`Audio.Sound` and the devices. Done.** The clock of a sound, voices and priorities, buses as constants with their gain, `WebAudio.layer` with the lock and the hidden page, `Audio.silent`, `Audio.stream`, `prepare` and `stats`. `playing` and `gain` are asked of the confirmed tick, and a sound that a guess added is refused. Its tests are [`audio-sound.test.ts`](../../packages/arcadekit/test/audio-sound.test.ts), the one [in the browser](../../packages/arcadekit/test/browser/audio-sound.test.ts) and [what does not compile](../../packages/arcadekit/test/audio-sound.contract.ts). No changeset, because nobody can import it yet. What the prototype had wrong:
   - Two sounds of the same priority took the last voice from each other on each tick. Now the one that lost it waits for room.
   - A stream never told its end, and one that was held went on from where the clock was and not from where the stream was. A stream that cannot load now ends too, and is reported.
   - A clip was decoded once for each sound that plays it. Now once.
   - A browser that lets a stream play only from a gesture refused it for good. Now each gesture tries again.
3. **Sounds and rollback. Done.** A sound waits for its node, outlives a wrong end, and is taken up again. Its tests are [`audio-rollback.test.ts`](../../packages/arcadekit/test/audio-rollback.test.ts). No changeset, for the same reason. What the prototype had wrong:
   - A sound whose view was gone played on for as long as the game node was there, whoever wanted it. It did so when the new view opened in another mode, when the view had gone because of who sits there, when the page had left what follows the match, and when the link was lost. Now it is kept only while the end is a guess and somebody would follow the node again.
   - A sound that was silent, or whose voice was lost, began again from its start in the new view. So did one that had come to its end. Now they are where they were, and `ended` is told to the new view.
   - A view that asked for another clip than the one before got the old one.
   - A clip that could not be loaded told `ended` for a node that was only a guess.
4. **Places. Done.** `point2D`, `point3D`, `ears2D` and `ears3D`. Its tests are [`audio-places.test.ts`](../../test/audio-places.test.ts), and two more in the browser. `Three` has nothing to say: since [arcadekit#978](https://github.com/lucasthevenet/arcadekit/pull/978) the core knows what `lookAt` means, so each camera tells its own pose to whoever asks at a tick. No changeset, for the same reason. What the prototype had wrong:
   - The first camera in the tree was heard. Now it is the current one, after `makeCurrent` too.
   - The ears were at the node of the camera. Now they are where the camera is, with its `smoothing`, `drag`, `limits`, `offset` and `lookAt`.
   - The ears of the plane turned with the node that says `ears2D`, so a hero who faces left heard the right side of the screen at the left. Now left and right are those of the picture.

   Whether something is within `far` is asked of what is shown, unlike `playing` and `gain`. A wrong guess about a place can so take the voice of a sound for a moment, and it goes on where it would be. A place costs 0.03 ms a tick for 30 sounds, and 0.9 ms for 1000, on top of what a sound costs without one.
5. **`Audio.cue`. Done.** With the shot that waits, several clips, and the last word of a node. Its tests are [`audio-cue.test.ts`](../../packages/arcadekit/test/audio-cue.test.ts), the ones about last words in `audio-rollback.test.ts`, and two more in the browser, one of them the press that unlocks. No changeset, for the same reason. What the prototype had wrong, or did not say:
   - A last word was silent when the function of its cue asked the node for something, and its place was kept only for a shot that was said without a function. Now both work, and the function is asked about the last confirmed tick that had the node. What a node changes in the tick in which it goes is in no commit, so a signal has to carry it.
   - A view of a node that is only a guess is silent, also when the page itself or a press tells its cue.
   - A click that closes a menu is heard, although the cue goes with the menu. And a cue does not count as somebody who waits for a press, so adding one never changes where a press goes.
   - Two sounds that began in the same tick could be some milliseconds apart, because the device goes on while a tick runs. That was in stage 2 as well. Now all sounds of a tick go by one time. Stage 6 needs that.

   A cue that waits costs about 1 µs a tick, so 1000 of them cost 1.2 ms.
6. **`Audio.mix` and `Audio.inStep`. Done.** With compressor, reverb and sends, which moved over from today's `WebAudio.ts`, and point 6 above. Its tests are [`audio-mix.test.ts`](../../packages/arcadekit/test/audio-mix.test.ts), the ones about buses and layers in `audio-rollback.test.ts`, and eight [in the browser](../../packages/arcadekit/test/browser/audio-mix.test.ts). No changeset, for the same reason. What the prototype had wrong, or did not say:
   - A mix of a followed node was undone by a wrong guess about its end. Now it lasts until the end is confirmed, as a sound does.
   - Two modes with a layer each were some ticks apart in their crossfade, because the clock stood still when the first one went. Now it waits three ticks for the next layer, and then stands where the last one left it.
   - A mix without a fade began together with the sounds of its tick, so they were too loud for a moment. Now it is there when they start.
   - Only circles of what was declared were refused. A circle of two mixes would be silent in a browser, so it is refused too, also when the first mix is gone already.
   - Somebody who writes `Audio.bus("music")` twice, as with today's names, would change a bus that nobody hears. Now that is refused.
   - `Audio.inStep` counted for the sounds after it. Now it counts for all below its node.
   - A compressor on the master, which is possible today, was not in this design. It is a setting of the layer.

   Layers in step cost what other sounds cost, and 30 mixes cost 0.05 ms a tick.
7. **The exchange. Done.** The old module and its tests are gone. ion-rush, the fixtures, the guide, the skill and the README have moved. The tables of section 7 are in [the migration guide](../../apps/docs/src/content/docs/guides/migration.md#sound), and what is gone has its line in [`gone.contract.ts`](../../packages/arcadekit/test/gone.contract.ts). The prototype went too. One changeset takes the place of the five about names that were never published. What it found:
   - A cue with a function notes where its node is before that goes, in case the shot has a place. So a camera that failed took a cue with it that never has one, as in the test of ion-rush, which has no window. Now it fails only the shot that needs it.

## 9. What Godot does

Read at [4.8-stable](https://github.com/godotengine/godot/tree/4.8-stable), commit `6b1d9928`.

| Idea | What it does | Here |
| --- | --- | --- |
| **[`AudioStreamPlayer`](https://github.com/godotengine/godot/blob/4.8-stable/scene/audio/audio_stream_player_internal.cpp)** is a node | It is silent outside of the tree, and fades out when it is deleted | **Take.** It is `Sound` |
| **`play()`, `stop()`, `seek()`, `playing`** | The same player starts and stops many times, and `playing` can be set and read | **Change.** `playing` is asked and never told. Commands would have to know whether they come from a guess |
| **`autoplay`** | Starts when it enters the tree | **Take, as the only way** |
| **`stream_paused`, `can_process()`** | A player pauses with its branch ([L105](https://github.com/godotengine/godot/blob/4.8-stable/scene/audio/audio_stream_player_internal.cpp#L105)) | **Change.** No branch of a page stops by itself, so `playing` says it |
| **`max_polyphony`** | One player, several voices. The oldest stops ([L92](https://github.com/godotengine/godot/blob/4.8-stable/scene/audio/audio_stream_player_internal.cpp#L92)) | **Leave.** A `cue` has as many as it needs, up to `maxVoices` of its bus and the device |
| **`finished`** | A signal once the last voice has come to its end | **Take.** It is `ended`, and it is told also for a clip that cannot load, so nobody waits forever |
| **Three classes: plain, `2D`, `3D`** | They share one inside, and have the same properties three times | **Change.** One `Sound` with `from`, because where it is heard from is one property |
| **[2D place](https://github.com/godotengine/godot/blob/4.8-stable/scene/2d/audio_stream_player_2d.cpp#L129)** | The side comes from the place on the screen. Without a listener, the middle of the screen hears | **Take the middle, change the measure.** Units of the plane and not of the screen, so a zoom changes nothing |
| **[3D place](https://github.com/godotengine/godot/blob/4.8-stable/scene/3d/audio_stream_player_3d.cpp#L235)** | Four curves for the distance, `unit_size`, `max_db`, `max_distance` | **Change.** One curve, with `near` for `unit_size` and `far` for `max_distance`. `gain` can be bound for another one |
| Filter by distance, emission cone, doppler | Properties of the 3D player | **Leave.** `lowpass`, `gain` and `rate` are bound, so a game can say each of them. Doppler of a predicted pose would jump with every correction |
| Reverb and bus of an `Area3D` | A place changes the bus of what is in it | **Leave.** A node that knows where the player is says `Audio.mix` with `sends` |
| **[`AudioListener2D`, `3D`](https://github.com/godotengine/godot/blob/4.8-stable/scene/3d/audio_listener_3d.cpp)** | A node hears, else the camera does | **Take.** `ears2D`, `ears3D` |
| `make_current()`, `clear_current()` | The last one that was called wins | **Leave.** The ears are where the node says it. A mode moves them |
| Several viewports | The loudest one counts | **Change.** Each picture has its own ears, and a sound belongs to one picture |
| **[`AudioServer`](https://github.com/godotengine/godot/blob/4.8-stable/servers/audio/audio_server.cpp) and its buses** | A list of names, with effects | **Take the buses, change the names** into constants |
| A missing bus is the master | [L148](https://github.com/godotengine/godot/blob/4.8-stable/servers/audio/audio_server.cpp#L148), in silence | **Leave.** It does not compile |
| One `send`, only to an earlier bus | No circles ([L387](https://github.com/godotengine/godot/blob/4.8-stable/servers/audio/audio_server.cpp#L387)) | **Take the order, change the number.** A constant can only name one above it. There are several sends, as today |
| `set_bus_volume_db`, `set_bus_mute`, `solo`, `bypass` | Anyone sets a global value | **Change.** `mix` belongs to a node and is undone with it. Solo and bypass are for a mixing desk in an editor, which we do not have |
| Decibels | Everywhere | **Leave.** Gains are linear, as today |
| Ramps between two mixes, and a fade before a stop | No clicks | **Take.** 20 ms |
| **[`AudioStreamPolyphonic`](https://github.com/godotengine/godot/blob/4.8-stable/scene/resources/audio/audio_stream_polyphonic.cpp)** | Many shots in one player, with a number for each | **Leave.** A number is a controller. What has to be changed while it plays is a `Sound` in a `Node.group` |
| **[`AudioStreamRandomizer`](https://github.com/godotengine/godot/blob/4.8-stable/scene/resources/audio/audio_stream_randomizer.cpp)** | Weights, three orders, random pitch and volume | **Change.** Several clips, never the same one twice. Pitch and volume are what the function of a cue gives, with `Random`. No weights |
| **[`AudioStreamSynchronized`](https://github.com/godotengine/godot/blob/4.8-stable/modules/interactive_music/audio_stream_synchronized.h)** | Up to 32 streams in one, each with a volume | **Change.** `inStep`, where each layer is a node. Their volumes are in the resource, so two players share them |
| **[`AudioStreamInteractive`](https://github.com/godotengine/godot/blob/4.8-stable/modules/interactive_music/audio_stream_interactive.h)** | Up to 63 clips and a table of transitions: at once, on a beat, on a bar or at the end, with fades and filler clips | **Take the crossfade, leave the table.** A `Mode` is the machine, and `inStep` keeps the position. Transitions on a beat need the tempo of a clip, which an asset does not have. `inStep` is where they would go |
| `AudioStreamPlaylist` | Clips one after the other | **Leave.** `ended` and a `Mode` |
| `play` waits for the physics tick in 2D and 3D | So that the place is known | **Take.** Sounds are worked out in the tick, after the views moved |
| **[Web driver](https://github.com/godotengine/godot/blob/4.8-stable/platform/web/js/libs/library_godot_audio.js#L817)** | `resume()` with the first input. It pauses a sample with a `playbackRate` of 0 | **Take the first, leave the second.** At a rate of 0 Chromium holds the last sample as a constant (measured: 0.061), and the voice is not free |

Godot has no rollback, so section 2 has no model there.

## 10. Rejected

- **`play` that is held until its signal is confirmed.** It makes `kart.crashed` and `kart.crashed.confirmed` sound the same, which is friendly. But the same call is right in one handler and dies in another, and somebody has to `drain` it.
- **A player with both `playing` and `on(signal)`.** It is one node for two things. Half of its properties mean nothing for each.
- **`Audio.cue(kart.crashed, …)` that takes the confirmed one by itself.** One word less. But everything else that hears `kart.crashed` hears the guess, and the next line would not.
- **Layers as a list in one sound.** A mode cannot own a layer then.
- **Holding every sound of a frozen match.** See the weakest points.
- **Playing what was missed after the gesture.** Five shots on the locked device came as one bang, five times as loud (measured).
- **Skipping what was missed after the gesture.** The song would start in its middle, at a place that depends on when the player clicked.
- **`PannerNode` and `AudioListener` of the browser.** They need a second copy of every pose, a headless test cannot hear them, and they are the reason for problem 4.
- **A `Sound` in a game that a server ignores.** The game would have to know its clips, and a rollback would have to know the device.

## Appendix: the proof

The riskiest part is that a voice which starts at any time is on the same sample as one that has played for a while, also after the lock, a new rate and a hold. The page records every sample that it plays. It runs with the autoplay policy of a normal browser. The page runs its own script and asks for the first key press through the console, because `page.evaluate` of Playwright already counts as a gesture.

```bash
git checkout a76dcc5 && pnpm install && pnpm run build && cd design/audio/prototype && CHROMIUM_PATH=/opt/pw-browsers/chromium node run.mjs nodes
```

These are nodes of real pages, with the recommended API ([`nodes.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/nodes.ts)). It ran five times in a row at the end, and all 24 checks passed each time:

```
Chromium 159.0.8154.112

ok   before the first gesture: nodes that have played for 1.5 s
    state: suspended, samples that the device played: 0, errors: 0
ok   the gesture: two layers in step begin at their first sample
    state: running, 1000 samples later the clip is at: 1000, samples apart: 0, compared: 17792, different: 0, largest difference: 0
ok   the gesture: of fifteen shots of 0.1 before it, at most the last one is heard
    loudest: 0.1, all of them together: 1.5
ok   the gesture: the shot of the very press that unlocked the device
    loudest: 0.1, ms after the device ran: 64
ok   the gesture: a sound whose node was gone before it
    loudest: 0
ok   the gesture: a stream
    loudest: 0.354
ok   in step: one goes to gain 0
    left layer: 0.5, right layer: 0
ok   in step: it comes back, as a new voice
    compared: 20303, different: 0, largest difference: 0
ok   in step: both go to 1.25, compared from before the change
    compared: 24064, different: 0, largest difference: 0
ok   in step: one goes to gain 0 at 1.25
    left layer: 0.499, right layer: 0
ok   in step: it comes back at 1.25
    compared: 20814, different: 0, largest difference: 0
ok   in step: both are held
    left layer: 0, right layer: 0
ok   in step: both go on, at 1
    compared: 19919, different: 0, largest difference: 0
ok   in step: one goes to gain 0 once more
    left layer: 0.5, right layer: 0
ok   in step: a layer of a mode, made just now
    compared: 19407, different: 0, largest difference: 0
ok   in step: the mode is left
    left layer: 0.5, right layer: 0
ok   the page was hidden for half a second (the event is made up, the device is real)
    the clock moved by: 0, compared: 29248, different: 0, largest difference: 0
ok   the menu opens
    high part of the music: 0.8 %, the music goes on at: 0.191, the wind: 0
ok   the menu closes
    high part of the music: 100.2 %, what the wind plays twice, because it faded out: 20 ms
ok   in space: a source 5 m to the right of the camera
    left: 0, right: 1
ok   in space: it is at 10 m
    left: 0, right: 0.5
ok   in space: the camera has turned around
    left: 1, right: 0
ok   in space: no clicks while it turned
    largest step from one sample to the next: 0.00004
ok   errors of the pages
    count: 0
result
    all as designed
```

What the browser itself does, without any of our code (`node run.mjs device`, [`device.html`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/device.html)). The last five lines are the device as today's module uses it, and are problems 4 and 5:

```
Chromium 159.0.8154.112

before the gesture
    state: suspended, clock: 0, rendered: 0, media.play(): NotAllowedError, gestures: false
five shots of 0.1 that were started on the locked device, 60 ms apart
    loudest: 0.5
media.play() after the gesture, outside of its handler
    plays
two layers, each with its own start()
    samples apart: 1280
two layers, one start time, 20 ms between the calls
    samples apart: 0, different: 0
suspended for 300 ms
    the clock moved by: 0
after that
    different: 0
held for 400 ms with a rate of 0
    output while held: 0.061, constant: true, different: 0, samples lost or repeated: 0
a loop joins another that has played for a while
    compared: 15104, different: 0, largest difference: 0
the same after the rate went to 1.25 and back to 1
    compared: 15104, different: 0, largest difference: 0
the same while both play at 1.25
    compared: 15104, different: 0, largest difference: 0
the same after a hold: rate 0 and back to 1
    compared: 15104, different: 0, largest difference: 0
a picture in the plane: a source 1 px to the right of the ears
    left: 0, right: 1
a picture in the plane: 200 px to the right, on a picture of 1280 px
    left: 0, right: 0.005
in space: a source 5 m to the right, the camera looks along -z
    left: 0, right: 0.2
in space: the same, and the camera has turned around, but the ears have not
    left: 0, right: 0.2
in space: the same, and the ears turn with the camera
    left: 0.2, right: 0
```

The headless tests, which need no browser:

```bash
pnpm exec vitest run --config design/audio/prototype/vitest.config.ts
```

| Test | What it shows |
| --- | --- |
| [`rollback.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/rollback.test.ts) | Two machines and a room that disagrees. The last test is today's module, for problems 1 to 3 |
| [`rules.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/rules.test.ts) | A stolen voice comes back in its place, reach, mixes, ends, and a locked device |
| [`guess.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/guess.test.ts) | What a page keeps of a guess, and that a sound from it is refused |
| [`ion-rush/test/game.test.ts`](https://github.com/lucasthevenet/arcadekit/blob/a76dcc51ba1bb7395bdea9d8eaa45b6a9402ecfe/design/audio/prototype/ion-rush/test/game.test.ts) | The test of the game, on the new shape |

The prototype imports the inside of the built package, so run `pnpm run build` first.
