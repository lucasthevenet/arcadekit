# Audio: a sound is a node

Status: **for review.** Nothing in `packages/` has changed. The prototype beside this file is throwaway, and the last stage deletes it.

## In short

```ts
const Music = Audio.bus("music", { gain: 0.26 })

// On while the phase says so. The same node also starts it, stops it and waits for the browser.
yield* Audio.Sound.add("Music", { sound: Clips.music, bus: Music, playing: racing, fade: "600 millis" })

// Played once, for what a match confirms.
const rush = yield* Audio.Sound.add("Rush", { sound: Clips.rush, gain: 0.8 })
yield* Node.connect(race.heard(Boosted), () => rush.play())

// Heard from where the ship is, by whoever has the camera.
yield* Audio3D.Sound.add("Turbine", { sound: Clips.turbine, playing: true, distance: 12 })

// Muffled while this node or mode is there.
yield* Audio.mix(Music, { lowpass: 400, fade: "250 millis" })
```

- **A sound belongs to a node.** It is heard from the place of the node, stands still with the match of the node, and goes when the node goes. `voice.spatial` and `Audio.listener` are gone.
- **What is on is a value, and what happens is a call.** `playing` is a state you bind. `play()` is an event. No game holds a controller any more.
- **While the browser is locked, what is on waits and what happens is missed.** At the first click everything that is on starts on the same sample. This ran in Chromium.
- **Whether something sounds comes from the confirmed tick.** Where it is and how high it sounds follows the picture. So a guess that is taken back starts no sound and ends none. A page can still copy a guess and play from the copy. Section 7 says how.
- **ion-rush loses its audio services.** `services.ts` goes from 72 lines to 28, and the `"start" | "pause" | "resume" | "stop"` switch is gone.

The largest cost is that the shot of an online player is heard about one round trip late, unless the page plays it for the press itself. Section 7 has the others.

## 1. The problems

A **trap** is code that looks right and is wrong. **Untidy** code works and costs attention. "Measured" means [`today.ts`](prototype/today.ts), whose output is in the appendix. The others are read from the source at 9a27dc3.

| # | Problem | Example | Verdict |
| --- | --- | --- | --- |
| 1 | A voice does not know its node | The game copies a pose into `voice.spatial` and the camera into `Audio.listener`, on every tick or it is wrong | **Trap** |
| 2 | In the plane a sound jumps from ear to ear | A source 0.1 units left of the listener is heard 1.00 left and 0.00 right. At 0.1 units right it is the other way round (measured). A `PannerNode` with `z: 0` has only the two sides | **Trap** |
| 3 | A typing error makes a bus | `play(clip, { bus: "musik" })` and `bus("music").mute(true)`: `Audio.stats` then has both, and the music plays on (measured) | **Trap** |
| 4 | Music that starts before the first click never starts | `music.transition` on a locked device fails with `"suspended"` (measured). The page has to hold the second effect of `unlockOn` and fork both in the right scope | **Trap** |
| 5 | A loop has no owner but a controller | ion-rush keeps a voice, a music controller and a switch with four actions, and calls the switch from two nodes | **Untidy** |
| 6 | A pause is a fade to 0 | The engine and the song of ion-rush run on in silence while the race stands still | **Untidy** |
| 7 | Sounds need two services by hand | `services.ts` captures `Audio.Mixer` and `Asset.Store`, because the game may not know the device | **Untidy** |
| 8 | Three functions to set up a page | `WebAudio.layer`, `WebAudio.unlockOn` and `WebAudio.pauseWhileHidden`, and without one of the last two the page is silent or plays in a hidden tab | **Untidy** |
| 9 | Two units for time | `fadeMs: 500` beside `Node.after("5 seconds")` | **Untidy** |

### What I looked at and would leave alone

- The order of effects in a bus, the reverb, the compressor and the sends. They move over with their code.
- `Audio.stats`, `Audio.silent` and `Audio.unlock`.
- The fader. It repairs a fault of Chromium, and it has a test.
- The common start that `playTogether` works out. Everything that is on now uses it.

## 2. The rules

> **What is on is a state. What happens is an event.**

> **While the device is locked, what is on waits and what happens is missed.**

> **Whether and how loud a sound is comes from the confirmed tick. Where it is, how high and how dull follows the picture.**

The first rule decides which half of a sound you use:

| You want | You write | Why |
| --- | --- | --- |
| Music, an engine, rain | `playing` | Somebody can ask whether it is on |
| A shot, a hit, a click | `play()` | It is over before anybody could ask |
| A fanfare when a node appears | `playing: true, loop: false` | The node is the event. It waits for the unlock and for the confirmed tick |
| A second track | Another `sound` | The value changed, so it fades over |

### What a node that is on does before and after the unlock

| Moment | `playing: true` | `play()` |
| --- | --- | --- |
| Locked | Nothing sounds and no source exists. The node, its position and its gain go on | Missed. `ended` says `"missed"` |
| `playing` turns false while locked | It is never heard | |
| The first click, key or tap | Everything that is on and loaded starts from its beginning, on the same sample | From now on it plays |
| Its clip is still loading at that moment | It starts from its beginning as soon as it is there. Layers wait for all of theirs | Missed, unless `Audio.load` had it ready |
| The page is hidden | It stands still, and goes on from its place | Pages do not tick while hidden |
| The device is interrupted, as by a phone call on iOS (not tested) | As when it is hidden. The next gesture tries to wake it | Missed |

It starts from its beginning, and not from where it would be by now. A title song that opens in the middle sounds like a fault, and no game has asked for a clock that ran in silence.

The missed shots matter as much. A plain `source.start()` on a locked device is kept by the browser. In Chromium, three shots 150 ms apart came out as one burst three times as loud, at the moment of the click. Godot's web export calls the same function and holds nothing back, so I expect the same burst there. I read its source and did not run it.

### What a rollback does

| | Read from | A guess that is taken back |
| --- | --- | --- |
| `playing`, `sound`, `gain`, the gains of layers and of a mix | The confirmed tick | Changes nothing |
| `rate`, `lowpass`, `pan`, the place | What the display shows | Bends the sound for as long as the picture was wrong |
| A sound or a mix below a node that a guess has made | | Waits until the game node is confirmed. If it never is, it was never heard |
| A sound or a mix below a node that a guess has removed | | Goes on until the confirmed tick has no such node either. If the node comes back, it takes over its sound where that is |
| `play()` in a handler of `heard` or of `.confirmed` | | Never runs for a guess |
| `play()` in a handler of a predicted signal, or in what such a handler forks or emits | | Throws, and names `.confirmed`. In a fork the error is logged and the page goes on |
| `play()` in a process that has read what the display shows | | Throws, and names `Node.confirmed` |
| `play()` for `Input.pressed` on the page | | Plays at once. A press is not a guess |

The checks throw at home too, so the mistake shows before the first online match.

A real page in a room ran these in [`rules.test.ts`](prototype/rules.test.ts). Both players grab a coin. The page guesses that seat 0 has it and learns that seat 1 was first:

```text
guess taken back: music at 0.25, Hum starts, Pick starts, Hum stops, music at 1, Fanfare 1 starts
guess was right: music at 0.25, Hum starts, Pick starts, Hum stops, music at 1, Mine starts, Fanfare 0 starts, Bang starts
coin came back: music at 0.25, Hum starts
```

In the first line nothing of seat 0 is heard. In the third the coin was gone from the picture and came back. Its hum and the quieter music near it went on.

### A node that is over before it is confirmed

A muzzle flash lives for 50 ms, and a confirmation can take longer. `Bang` in the second line is such a sound.

| Over before it is confirmed | At home | Online |
| --- | --- | --- |
| `playing: true, loop: false` | Heard, and cut with the node | Not heard |
| The same with `Node.ending(sound.drain)` | Heard to its end | Heard to its end, once the node is confirmed |
| `play()` right after the node appeared | Heard | `"missed"`, because the node is still a guess |
| A node of another player that came and went between two updates | | No page node ever follows it. Send a message and use `heard` |

So a sound that is longer than its node needs `drain`, or a message.

### Without a device

- **A game cannot have a sound.** `Audio.Sound.add` needs a page, so `Session.run` with such a game does not compile. Servers and replays never load the module.
- **A headless page provides `Audio.silent({ trace })`**, as today. It fetches no files. The trace names the node, so a test reads `RaceSounds/Rush starts`.

## 3. The API

Everything comes from `arcadekit/audio`. That module needs no renderer, because a place is a matter of `Node2D` and `Node3D`.

### A sound

```ts
Audio.Sound.add(name, {
  sound: Bound<Clip | Random | Layers | Stream>,
  bus?: Bus,                 // Audio.master
  playing?: Bound<boolean>,  // false
  loop?: boolean,            // true, for what is on
  gain?: Bound<number>, rate?: Bound<number>, lowpass?: Bound<number>, pan?: Bound<number>,
  paused?: Bound<boolean>,   // without it, the sound stands still with the match that its node follows
  priority?: number,
  fade?: Duration,           // to come on, to go off, to become another sound. 0 by default
  glide?: Duration           // for a change of gain, rate, lowpass or the gain of a layer. Just no click by default
})
Audio2D.Sound.add(name, { …, range })            // no pan. 2000 units by default
Audio3D.Sound.add(name, { …, distance, range })  // no pan. 10, and no end by default
```

It is a class like `Draw2D.Particles`, so it also works in `Node.group`. `Bound` is the type of the drawing nodes: a value, or an effect that is read again. It offers:

| | |
| --- | --- |
| `play({ gain, rate, pan, at })` | Play it once, over what plays already. `at` is a place seen from the node, as in `burst`. The sound moves with the node |
| `stop` | End what `play` started |
| `drain` | For `Node.ending`. It waits until the match has confirmed the node, the node is gone and the last sound is over. If a guess never holds, it ends without a sound |
| `count` | How many of its one-shots play |
| `ended` | A signal: `"ended"`, `"stopped"`, `"stolen"` or `"missed"` |
| `failed` | A signal with the error of a clip. Without a listener it is logged |

- A clip starts to load when its node joins. `yield* Audio.load(...clips, Hall)` loads ahead, for as long as its node lives, and gives `"loading"`, `"ready"` or `"failed"` for a loading screen.
- When a node is freed, its one-shots are cut without a click and what is on fades out over `fade`. A shot that should outlive its target belongs to a node that stays, as today.
- A pause keeps the place in the music. The source gets a speed of 0, as in Godot's web export.

### What can sound

```ts
Asset.sound("/shot.ogg")                                             // one clip
Audio.random([step1, step2, step3], { rate: [0.95, 1.05] })           // another one each time
Audio.layers({ calm: Clips.calm, chase: { clip: Clips.chase, gain: heat } })  // together, on one sample
Audio.stream("/radio.mp3")                                           // a long one, not decoded as a whole
```

### Who hears it

The ear is the camera that draws the picture the sound is in, so most games write nothing. It looks where that camera looks, `lookAt` included. In the plane it stays upright, as the picture does.

| Case | Who hears it |
| --- | --- |
| `Audio2D.Listener.add("Ear")` or `Audio3D.Listener.add("Ear")` is in the picture | That node, for example the hero and not the camera behind it |
| Several cameras on the page, as in a split screen | The one that hears it loudest |
| A sound in a layer, such as a HUD | The camera or listener of that layer, and not the one of the world |
| A picture without a camera or a listener | Everywhere: full gain, in the middle |

| | Gain | Side |
| --- | --- | --- |
| `Audio3D` | `min(1, distance / d)`, and with a `range` also `1 - d / range` | `x / max(distance, d)`, seen the way the ear looks |
| `Audio2D` | `1 - d / range` | `2x / range`, so it moves over and does not jump |

Both are worked out in JavaScript for each frame and go to a gain and a `StereoPannerNode`. This drops `PannerNode` and `AudioListener`. The source and the ear come from the same moment of the picture, and the plane has a middle.

### Buses

```ts
export const Music = Audio.bus("music", { compressor: { threshold: -18, ratio: 4 } })
export const Hall = Audio.bus("hall", { reverb: { impulse: Clips.hall } })
export const Effects = Audio.bus("effects", { maxVoices: 12, gain: 0.8 })
export const Voices = Audio.bus("voices", { sends: [{ to: Hall, gain: 0.1 }] })
```

A bus is a value of a module, like a clip. `bus: "musik"` does not compile. A send names a bus that exists already, so a circle cannot be written. The name is for the trace and `Audio.stats`. Two buses with one name throw when both are heard. Stage 2 has to let a module that is reloaded in development make its bus again.

`Audio.mix(bus, …)` changes a bus for as long as its node or mode is there. It works on top of the settings of the bus and does not replace them:

| | With the setting, and with several at once |
| --- | --- |
| `gain` | All multiply |
| `duck` | The strongest counts |
| `lowpass` | The lowest counts |
| `mute` | One is enough |
| `paused` | One is enough. What plays in the bus stands still |
| `sends` | The highest counts |

So a mix cannot open a filter that the bus itself closes, or take back a send that the bus itself has. A value that changes both ways belongs in the mix and not in the settings. [`guide.ts`](prototype/nodes/guide.ts) does this with the send to the hall.

### The device

`WebAudio.layer({ context, latencyHint, maxVoices, gestures, hidden })` is all a page needs. It wakes the device inside every gesture until it runs, and it lets the device sleep while the page is hidden. `gestures` is the element to listen to, or `false` for a page that runs `Audio.unlock` itself. `hidden: "play"` keeps the sound on in a hidden tab. `yield* Audio.locked` gives a reading for a line such as "Click for sound".

### What the prototype leaves out

Voice limits and `priority`, `Audio.stats`, the reverb, `hidden`, `gestures: false`, `paused` of a mix, and the check for two buses with one name. `Audio.stream`, `Audio.random`, `failed`, a second track and the sends typecheck and were not run. Each stage has to prove its own part of this list.

## 4. The five cases

These are the files of the prototype, and all of them typecheck. The browser and the tests run them.

### A one-shot on a confirmed message

```ts
export class Cues extends Node.Service<Cues>()("Cues", {
  make: Effect.fn(function*({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const boost = yield* Audio.Sound.add("Boost", { sound: Clips.boost })
    yield* Node.connect(race.heard(Boosted), () => boost.play())
  })
}) {}
```

### A moving source, heard from a moving camera

The siren follows a racer of the game, and the camera flies the other way. No line moves a sound or an ear.

```ts
/** Follows a racer of the game. Its siren goes with it. */
export class RacerView extends Node.Service<RacerView>()("RacerView", {
  make: Effect.fn(function*(racer: Node.Observed<typeof Racer>) {
    yield* Node3D.bind(Effect.map(Node.between(racer.x), x => ({ x, y: 0, z: -8 })))
    yield* Audio3D.Sound.add("Siren", { sound: Clips.siren, playing: true, distance: 8 })
  })
}) {}

/** Flies past in the other direction. What it hears is what a camera there would hear, because it has one. */
export class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(10)
    yield* Node.process(x.update(x => x - 0.05))
    yield* Node3D.bind(Effect.map(x.get, x => ({ x, y: 0, z: 0 })))
    yield* Draw3D.Camera.add("Camera")
  })
}) {}
```

### Layers that stay in step

```ts
/** Two loops of one length that start on the same sample. `heat` moves between them. */
export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ heat }: { readonly heat: Node.Reading<number> }) {
    yield* Audio.Sound.add("Music", {
      bus: Music, playing: true, fade: "600 millis",
      sound: Audio.layers({
        calm: { clip: Clips.calm, gain: Effect.map(heat, heat => 1 - heat) },
        chase: { clip: Clips.chase, gain: heat }
      })
    })
  })
}) {}
```

### A pause menu that muffles the music

The mode says what it does to the music. Leaving the mode takes it back.

```ts
/** Stops the race and muffles the music while the menu is open. The music itself knows nothing of it. */
export class Game extends Node.Service<Game>()("Game", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ race: void; pause: void }>()("Phase", "race", phase => ({
      race: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("pause")),
      pause: Effect.gen(function*() {
        yield* Audio.mix(Music, { lowpass: 400, gain: 0.5, fade: "250 millis" })
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("race"))
      })
    }))
    const race = yield* Session.add("Race", RaceGame, { frozen: Effect.map(phase.now, now => now === "pause") })
    const heat = yield* Node.state(0)
    yield* Node.follow(Racer, RacerView, { in: race })
    yield* Drone.add("Drone")
    yield* Cues.add("Cues", { race })
    yield* Score.add("Score", { heat: heat.get })
    return { phase: phase.now, heat, locked: yield* Audio.locked }
  })
}) {}
```

### ion-rush

The sounds of a race are one node in one file:

```ts
export const Music = Audio.bus("music", { gain: 0.26 })

// What a race sounds like. It hears confirmed messages only, so no cue ever
// plays for a guess.
export class RaceSounds extends Node.Service<RaceSounds>()("RaceSounds", {
  make: Effect.fn(function* ({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const signal = yield* Audio.Sound.add("Signal", { sound: Clips.signal, gain: 3 })
    const rush = yield* Audio.Sound.add("Rush", { sound: Clips.rush, gain: 0.8 })
    const impact = yield* Audio.Sound.add("Impact", { sound: Clips.impact, gain: 1.2 })
    yield* Node.connect(race.heard(Countdown), ({ seconds }) => signal.play({ rate: seconds === 0 ? 1.5 : 1 }))
    yield* Node.connect(race.heard(Boosted), () => rush.play())
    yield* Node.connect(race.heard(Impact), () => impact.play())
    yield* Node.connect(race.heard(Finished), () => signal.play({ rate: 1.5 }))
  })
}) {}
```

The run adds that node and the song, and the pause mutes the song. The song plays on in silence, as today:

```ts
yield* RaceSounds.add("Sounds", { race })
yield* Audio.Sound.add("Music", {
  sound: Clips.music,
  bus: Music,
  playing: Effect.map(phase.now, now => now !== "results"),
  fade: "600 millis"
})

// In the mode `pause`:
yield* Audio.mix(Music, { mute: true, fade: "150 millis" })
```

The engine is a part of the ship. It stands still with the race, so it needs no word about the pause:

```ts
yield* Audio3D.Sound.add("Turbine", {
  sound: Clips.turbine,
  playing: Effect.map(pilot.flight, now => !now.finished),
  gain: 0.63,
  distance: 12,
  fade: "350 millis"
})
```

`game.ts` loads the clips and mutes everything:

```ts
yield* Audio.mix(Audio.master, { mute: muted.get })
yield* Audio.load(...Object.values(Clips))
```

| File | Lines removed | Lines added |
| --- | --- | --- |
| `web/services.ts` | 49 | 5 |
| `game/run.ts` | 13 | 10 |
| `game/game.ts` | 12 | 6 |
| `game/platform.ts` | 5 | 2 |
| `world/crafts.ts` | 0 | 9 |
| `game/sounds.ts` | | 29, new |

`Platform` keeps only the saved time. `web/main.ts` loses `unlockOn` and `pauseWhileHidden`.

### These do not compile

[`refused.ts`](prototype/nodes/refused.ts) has each of them behind `@ts-expect-error`, so the typecheck fails when one starts to compile.

- A game whose node adds a sound, given to `Session.run`
- `bus: "musik"` and `Audio.mix("music", …)`
- `siren.play({ loop: true })`
- `distance` on `Audio.Sound`, and `pan` on `Audio3D.Sound`
- `play({ at: { x: 1, y: 2 } })` in space
- `playing: "start"`
- Two buses that send to each other

## 5. The shape that was not chosen

The other shape follows `Animation.sprites` and `Animation.add`: a table says which sounds there are, and one node plays all of them by name. [`bank/`](prototype/bank) has the same five cases.

```ts
const Cues = Audio.sounds({
  signal: { sound: Clips.signal, gain: 3 },
  rush: { sound: Clips.rush, gain: 0.8 },
  impact: { sound: Clips.impact, gain: 1.2 }
})
export const Engine = Audio.sounds({
  turbine: { sound: Clips.turbine, loop: true, gain: 0.63, distance: 12, fade: "350 millis" }
})
export const Songs = Audio.sounds({ race: { sound: Clips.music, loop: true, bus: Music, fade: "600 millis" } }, "race")

const cues = yield* Audio.add("Cues", Cues)
yield* Node.connect(race.heard(Boosted), () => cues.play("rush"))
```

The small cases of both ran in Chromium with the same results, because they share the engine. The ion-rush of the bank is typechecked only. They differ in what a game writes:

| | A sound is a node | A bank of sounds |
| --- | --- | --- |
| The four small cases | 45 lines | 43 lines |
| Sounds of one place | One `add` for each | One table, which is shorter from about four on |
| Is the song on? | `playing: …`, which cannot be wrong | Somebody called `play` and nobody called `stop` yet |
| The end of the engine in ion-rush | A bound value | A process that calls `play` or `stop` on every tick, and has to ask for the confirmed tick itself |
| Gain, rate and filter that follow the game | Bound | The table is a constant, so they need a second way in |
| Two sounds of a node at two places | Two nodes | Not possible, or two banks |
| Reads like | `Draw2D.Particles` | `Animation.add` |

`Animation.add` can work by name because a sprite shows one clip at a time. A node often has several sounds at once, some on and some once. So the bank mixes states with events, and the switch with four actions comes back in small.

I also thought about **a tree that is the bus graph**, where a sound goes to the nearest bus above it. It fails on the first options menu: the slider for effects cuts across the page, the world and the HUD.

## 6. What the guide has today, and where it goes

The examples typecheck in [`guide.ts`](prototype/nodes/guide.ts) or in the cases, except where the table says "not in the prototype".

### Starting together

| Today | Then |
| --- | --- |
| Locked or suspended: the group fails with `"suspended"` and loads nothing | It loads, waits, and starts together at the unlock |
| One clip fails: the group fails and releases the others | The layers stay silent, and `failed` has the error. To go on without a layer, leave it out of `Audio.layers` |
| No room for all: fails with `"limit"` and stops no other voice | The layers start together or not at all, and start when there is room. Not in the prototype |

The race music of the guide fades its layers over 700 ms when a boolean changes. That is a `glide`:

```ts
/** The layers of a race, which change over 700 ms when it gets hot. */
export class Heat extends Node.Service<Heat>()("Heat", {
  make: ({ hot }: { readonly hot: Node.Reading<boolean> }) => Audio.Sound.add("Music", {
    bus: Music, playing: true, priority: 10, glide: "700 millis",
    sound: Audio.layers({
      calm: { clip: Clips.title, gain: Effect.map(hot, hot => hot ? 0.3 : 1) },
      chase: { clip: Clips.battle, gain: Effect.map(hot, hot => hot ? 1 : 0) }
    })
  })
}) {}
```

### Controlling what plays

| Today | Then |
| --- | --- |
| `Audio.play(clip, { loop: true, gain: 0.5 })` | `Audio.Sound.add(name, { sound: clip, playing: true, gain: 0.5 })` |
| `Audio.stream(url, { bus: "music" })` | `sound: Audio.stream(url), bus: Music, playing: true` |
| `voice.rate(value, ms)`, `voice.lowpass(hertz, ms)`, `voice.fade(gain, ms)` | `rate`, `lowpass` and `gain`, bound, and `glide` for the time |
| `voice.pan`, `voice.spatial`, `Audio.listener` | `pan`, bound. The place of the node. The camera, or `Listener` |
| `voice.stop`, `voice.awaitEnd` | `playing: false`, or `stop` for one-shots. `ended` |
| `Audio.bus("effects").mute(true)`, `Audio.snapshot({ … }, 250)` | `Audio.mix(Effects, { mute: true })`, and one `Audio.mix` with `gain` and `fade` for each bus |
| `Audio.bus("music").lowpass(500, 250)`, `.send("hall", 0.5, 800)` | `Audio.mix(Music, { lowpass: 500, fade: "250 millis" })`, `sends: [{ to: Hall, gain: 0.5 }]` |
| `Audio.duck("music", 0.25, 100)` | `Audio.mix(Music, { duck: 0.25, fade: "100 millis" })` |
| `Audio.music`, `transition(clipOrUrl, { fadeMs })`, `stop` | A bound `sound` with `fade`, and `playing: false` |
| `Audio.stats` | Stays. Not in the prototype |

### Effects of a bus

| Today | Then |
| --- | --- |
| `lowpass: 4000` | The same setting of `Audio.bus(name, { … })` |
| `compressor: { … }` | The same |
| `reverb: { impulse, wet, dry }` | The same, and it loads by itself with the first sound that reaches it. Not heard in the prototype |
| `sends: { hall: 0.3 }` | `sends: [{ to: Hall, gain: 0.3 }]` |

### What is dropped

| Dropped | Why |
| --- | --- |
| A handle on one one-shot, to fade or bend it alone | A shot is over before that matters. What is changed while it plays gets a node of its own |
| Sounds outside a page, in a plain scope | Every sound needs a node. A page of one node is enough |
| `maxPending` | A node loads its clips when it joins, so nothing queues for playback. The layer loads six at a time |
| `Audio.make` and `Audio.Driver` for a device of your own | It would freeze the inside of the engine. In the repository only `WebAudio`, `Audio.silent` and two test files use them, `audio.test.ts` and `audio-together.test.ts`. Those tests then import the internal module. Tell me if you know another use |
| A bus method that sets a level whatever its setting is | A mix works on top of the setting. Put a level that changes both ways in the mix |
| A different time for each change, as in `voice.fade(0, 200)` and then `voice.fade(1, 700)` | `glide` is one time for a sound. A state that a process moves can do anything else |
| Two layers with different `rate` | They would not stay in step |

## 7. What it costs

### What goes and what replaces it

These become rows of the [migration guide](../../apps/docs/src/content/docs/guides/migration.md).

| Old name | Instead |
| --- | --- |
| `Audio.cue(clip, options)` in a `Node.fork` | `Audio.Sound.add` and `play()` |
| `onError` of `cue` | `failed` |
| `Audio.play` | `Audio.Sound.add` with `playing` |
| `Audio.playTogether`, `Audio.Part`, `Audio.Voices` | `Audio.layers`. Separate nodes that turn on in the same tick also start on one sample |
| `Audio.stream(url, options)` | `sound: Audio.stream(url)` |
| `Audio.music`, `music.transition`, `music.stop`, `Audio.Music`, `Audio.Track`, `fadeMs` | A bound `sound`, `playing` and `fade` |
| `Audio.prepare(clip)`, `Audio.bus(name).prepare` | `Audio.load(...clips, ...buses)` |
| `Audio.Voice`, `voice.id`, `voice.bus` | The node |
| `voice.fade`, `voice.rate`, `voice.lowpass`, `voice.pan` | `gain`, `rate`, `lowpass` and `pan`, bound, with `glide` for the time |
| `voice.spatial`, `Audio.listener`, `Audio.Position`, the option `position` | `Audio2D.Sound`, `Audio3D.Sound` and the camera or `Listener`. `play({ at })` for one shot |
| `voice.stop` | `playing: false`, or `stop` |
| `voice.awaitEnd` | `ended` |
| End reasons `"released"` and `"closed"` | None. The node that would hear them is gone |
| The options `bus: "name"`, `gain`, `loop`, `rate`, `pan`, `lowpass`, `priority` | Props of the same name. `bus` takes a bus |
| No `bus`, which meant `"effects"`, or `"music"` for `Audio.music` | No `bus` means `Audio.master`. Name the bus where you mix it |
| `Audio.bus(name)` | `Audio.bus(name, settings)`, which is a value |
| `Audio.bus(name).gain`, `.fade`, `.mute`, `.lowpass`, `.send` | `Audio.mix(bus, { gain, mute, lowpass, sends, fade })`. They work on top of the settings of the bus |
| `Audio.duck`, `Audio.snapshot` | `Audio.mix(bus, { duck })`, `Audio.mix(bus, { gain })` |
| `"master"` | `Audio.master` |
| `Audio.suspend` | `Audio.mix(Audio.master, { paused: true })`. Not in the prototype |
| `Audio.unlock` | Stays, for `gestures: false` and for tests |
| `Audio.stats` | Stays |
| `Audio.Mixer`, `Audio.Service` | `Audio.Mixer` stays as what the layer provides. It has no methods to call |
| `Audio.make`, `Audio.Driver`, `Audio.Channel`, `Audio.Controls`, `Audio.Playback`, `Audio.Media`, `Audio.ResolvedEffects`, `Audio.makeSilent`, `WebAudio.make` | None. They are internal |
| `Audio.Settings`, `buses`, `maxPending` | `Audio.bus(name, settings)`. `maxVoices` stays on the layer and on a bus |
| `AudioError` | `failed` has it, with the reasons `"decode"`, `"play"` and `"device"`. `"suspended"` and `"limit"` are the end `"missed"`. `"unavailable"` and `"closed"` go, because without a device the page is silent, and a node outlives no mixer |
| `WebAudio.unlockOn(document)` and the effect it yields | The layer, with `gestures`. What waited for the effect is now on from the start |
| `WebAudio.pauseWhileHidden(document)` | The layer, with `hidden` |
| `onError` of `unlockOn` and `pauseWhileHidden` | None. A device that does not wake is logged, and the next gesture tries again |
| `WebAudio.Settings` | Stays, with `gestures` and `hidden` and without `buses` and `maxPending` |
| `Audio.silent({ suspended, durationMs, trace })` | `suspended` is `locked`. The others stay |
| Types `Audio.Clip`, `Audio.End`, `Audio.Compressor`, `Audio.Reverb`, `Audio.BusSettings`, `Audio.Stats`, `Audio.SilentSettings`, `Audio.Trace` | Stay, with the changes above |
| Types `Audio.Options`, `Audio.Effects` | The props of a sound, and `Audio.BusSettings` |
| Type `Audio.State` | `Audio.locked`. `Audio.stats` still has the state |
| Trace events `Play`, `Release` | `Start` and `Stop`, with the path of the node |
| Trace events `Fade`, `Rate`, `Filter`, `Pan`, `Position`, `Listener` | `Levels`, with what the listener hears |
| Trace events `Bus`, `Lowpass`, `Send`, `Effects`, `Impulse` | `Mix` |

`cue`, `playTogether`, the effects of buses, `voice.rate`, `voice.lowpass` and the effect of `unlockOn` were never released. The four changesets that announce them (`audio-bus-effects`, `audio-moving-voices`, `audio-play-together`, `audio-ready`) change with the stage that replaces them. `audio-fades-from-now` is a repair and stays.

### Costs

- **An online player hears their own shot late**, by the time a confirmation takes. That is the price of "a tick that is rolled back never makes a sound". A page that wants it at once connects `Input.pressed` and plays there. The guide has to show both.
- **What goes is heard a little longer.** A sound whose node is gone from the picture plays on until that is confirmed, about one round trip. At home it ends at once.
- **A sound takes two lines**: the node, and the handler that plays it. `Audio.cue` was one.
- **Some work for each frame.** The page works out gain, side, rate and filter for every sound that plays. I did not measure this cost.
- **No sound without a page**, and no handle on one shot. Section 6 has the list.
- **The page has to tell more about a match.** The engine needs to know that a match stands still, that what runs now follows from a guess, and what the camera of a picture looks at. They belong in `internal/page`. The prototype guesses the first from three ticks that did not come, patches the second in and reads `lookAt` from the props of the camera.
- **Everything about audio is rewritten**: the module, the guide, a page of the skill, ion-rush and eight test files.

### The weakest points

1. **A page can copy a guess and play from the copy.** The check follows handlers, what they emit and what they fork, and processes. It does not follow a value through a state of the page, and it does not see what a fork reads later by itself. A test in `rules.test.ts` shows both of them sound. The prototype also misses `match.predicted`, which the package can mark. A stricter check would have to taint every state, and I would not build that.
2. **A short-lived node needs `drain` online and seems to work without it at home**, as section 2 shows. A test at home does not find it. Making `drain` the default for `loop: false` would hide the difference, and then no sound could be cut with its node.
3. **A sound that is on and loads late is not in step with the others.** Only the parts of one `Audio.layers` wait for each other. Separate nodes start together when they are ready together.
4. **Front and back sound the same**, as they do today, because there are only two sides.
5. **Only Chromium is measured.** Safari has its own state for interruptions, and it wants a gesture for a media element too. `Audio.stream` was typechecked and not played in a browser. Stages 1 and 5 need a phone.
6. **Limits for voices are designed and not built here.** What is on and lost its voice gets one again when there is room. That can sound odd with many loops, and stage 3 has to try it.

### What does not change

No game, checkpoint, recording or packet changes, because no game ever had a sound. `Asset.sound` stays. The mixer keeps its order of effects and its rule about who goes first when it is full.

## 8. Stages

Each is a pull request with its changeset, its rows in the migration guide, its lines in `packages/arcadekit/test/gone.contract.ts` and its part of the audio guide. The old names of a stage go in that stage, and the others still work on the same mixer. `pnpm typecheck` covers the examples, so each stage also ports the part of ion-rush that used its old names.

1. **The layer owns the gesture and the hidden page.** `gestures`, `hidden` and `Audio.locked`. `pauseWhileHidden` goes. `unlockOn` stays until stage 5 for the effect it yields, because `Audio.music` and `playTogether` still wait for it. ion-rush drops both calls. Tests: the click, key and tap that wake it, a device that sleeps while hidden, and a page that was never unlocked and stays silent. It is worth having even if the rest is refused.
2. **Buses as values, and `Audio.mix`.** `duck`, `snapshot`, `Audio.suspend`, the methods of a bus and the default buses go. The old options take a bus value from here on. This stage also adds what the page tells about a confirmed node. In ion-rush the mute and the pause become mixes. Tests: each row of the table about settings and several at once, a mode that ends while its fade runs, a mix below a node that a guess removes, and part 4 of the proof.
3. **`Audio.Sound`.** What is on, what plays once, `ended`, `failed`, `drain`, `paused`, `glide`, `Audio.random`, `Audio.load`, voice limits, and the check for a guess. `cue` and `prepare` go. In ion-rush `RaceSounds`, the song and the engine become nodes, and `Platform` keeps the saved time. Tests: the rollback and locked parts of `rules.test.ts`, and part 1 of the proof.
4. **`Audio2D` and `Audio3D`.** `Sound` and `Listener`. `spatial`, `listener` and `position` go. The engine of ion-rush gets its place. Tests: the plane and ear parts of `rules.test.ts`, a layer, a split screen, and part 3 of the proof.
5. **`Audio.layers`, `Audio.stream` and a sound that changes.** `play`, `playTogether`, `music`, `unlockOn`, `Audio.make` and the drivers go. Tests: parts 2 and 6 of the proof.
6. **The end.** The guide is written once more as a whole, part 5 of the proof becomes a browser test of ion-rush, and `design/audio/prototype` goes.

## 9. What Godot does

Read in the source of [4.8-stable](https://github.com/godotengine/godot/tree/4.8-stable). *Take* means as it is.

| Idea | Verdict | Why |
| --- | --- | --- |
| **A player is a node**, in three kinds: `AudioStreamPlayer`, `2D`, `3D` ([internal](https://github.com/godotengine/godot/blob/4.8-stable/scene/audio/audio_stream_player_internal.cpp)) | **Change** | The three kinds, as `Audio`, `Audio2D` and `Audio3D`. It is called `Sound`, because a player is a person here |
| **`playing`, `autoplay`, `play()`, `stop()`** act on one state | **Change** | Split in two. `playing` is a bound value, and `play()` is an event. `autoplay` is then `playing: true` |
| **`max_polyphony`**, 1 by default, and the oldest goes | **Change** | Shots overlap by default. The limits are on the bus and the device, where the cost is |
| **A paused tree pauses its players**, and `stream_paused` | **Take** | The match is what pauses here, so a sound stands still with the match it follows |
| **A freed player cuts its sound** | **Change** | One-shots are cut. What is on fades out over `fade`. `drain` is ours, from `Draw2D.Particles` |
| **`finished`** | **Change** | `ended`, which also says why |
| **Another stream stops the old one** | **Change** | It fades over, so music needs no controller |
| **`unit_size`, `max_distance` in 3D** ([source](https://github.com/godotengine/godot/blob/4.8-stable/scene/3d/audio_stream_player_3d.cpp)) | **Change** | `distance` and `range`, with its default of 10. Nothing gets louder than it was recorded. Godot allows 3 dB more nearby |
| **Four attenuation models, emission angle, Doppler, a filter by distance** | **Leave** | No game here asks for them, and a bound `gain`, `rate` or `lowpass` can do each. One more prop is easy to add later |
| **`max_distance` 2000 and panning in 2D** ([source](https://github.com/godotengine/godot/blob/4.8-stable/scene/2d/audio_stream_player_2d.cpp)) | **Change** | The default stays. The side comes from the range and not from the width of the screen, so a window does not change the sound |
| **`Area3D` and `Area2D` send sounds to another bus** | **Leave** | It joins physics to audio. A bound send does the walk into the hall |
| **Listeners with `current` and `make_current()`, and the camera as the default** | **Change** | The camera is the default. A `Listener` counts while it is there, so no flag has to be moved |
| **Several viewports, each channel at its loudest** | **Change** | The loudest ear as a whole. Mixing the channels of two views says nothing about where a sound is |
| **Buses with volume, mute, effects and one send** ([source](https://github.com/godotengine/godot/blob/4.8-stable/servers/audio/audio_server.cpp)) | **Change** | They are values and not a list with an order. A bus always goes to the master, and sends are extra |
| **A bus is found by name, and an unknown one is the master** | **Leave** | It is our trap 3 with another ending |
| **Solo and bypass** | **Leave** | They are for a mixer window in an editor |
| **Volume in decibels** | **Leave** | Gains are linear everywhere here |
| **Volumes change over one mix step** | **Change** | `gain`, `rate`, `lowpass` and the side follow with a time constant of 20 ms, so nobody has to write a duration. `glide` is for a change that should be heard |
| **`AudioStreamPolyphonic`** ([source](https://github.com/godotengine/godot/blob/4.8-stable/scene/resources/audio/audio_stream_polyphonic.cpp)), ids for single voices | **Leave** | Every sound is polyphonic, and what needs a handle gets a node |
| **`AudioStreamRandomizer`** ([source](https://github.com/godotengine/godot/blob/4.8-stable/scene/resources/audio/audio_stream_randomizer.cpp)) | **Change** | `Audio.random`, without weights and orders. The last one is remembered by the node, and not by a resource that all nodes share |
| **`AudioStreamSynchronized`** ([source](https://github.com/godotengine/godot/blob/4.8-stable/modules/interactive_music/audio_stream_synchronized.cpp)) | **Change** | `Audio.layers`, by name and not by index. The gains belong to the node and are bound. In Godot they are on the resource, so two players share them |
| **`AudioStreamInteractive`** ([source](https://github.com/godotengine/godot/blob/4.8-stable/modules/interactive_music/audio_stream_interactive.cpp)), changes on a beat or a bar | **Leave** | It needs a tempo in the clips, and a table of transitions that is a design of its own. A bound `sound` that fades covers what `Audio.music` did. The common start leaves room for "on the next bar" |
| **`AudioStreamPlaylist`, generators, the microphone** | **Leave** | No game here asks for them |
| **A pause on the web is a speed of 0** ([source](https://github.com/godotengine/godot/blob/4.8-stable/platform/web/js/libs/library_godot_audio.js)) | **Take** | It keeps the place, and Web Audio has no other pause for one source |
| **The web export resumes on input and holds nothing back** | **Change** | What is on waits, and what happens is missed. Section 2 has the burst |

## 10. Rejected

- **Queue the shots of a locked page and play them at the click.** They belong to moments that are over. It is the burst with better manners.
- **Let what is on run silently while locked, and join it at the click.** The page would keep a clock for each sound, and a title song would open in the middle.
- **Play predictions at once and cut them when they are taken back.** The player has heard them by then. This is what "never makes a sound" rules out.
- **An option to play a guess**, such as `play({ predicted: true })`. `Input.pressed` covers the shot of your own, and for anything else it is a switch that turns the rule off.
- **Keep `voice.spatial` and give the voice a node.** The voice would still be something to hold, and the music and the pause would stay as they are.
- **One `Sound` that is heard from its place when it has one.** Placing a menu for its picture would then change how a click sounds.
- **`WebAudio.unlockOn` as a node of the page.** Somebody forgets it, and the page is silent. The layer is there anyway.
- **`AudioListener` and `PannerNode` with a small `z` for the plane.** It hides the jump and does not remove it, and the source and the ear would still move at different times.

## Appendix: the output

[`prove.ts`](prototype/prove.ts) opens real pages in Chromium with its autoplay rule on, clicks, and compares recorded samples. It runs from the root with `node design/audio/prototype/prove.ts` after `pnpm build`. No script may touch a page before the click, because Playwright's `evaluate`, and even `page.title()`, count as a gesture. So the locked page reports `navigator.userActivation` itself.

```text
Chromium 159.0.8154.112, --autoplay-policy=document-user-activation-required

1. Before and after the first click
  before the click: suspended, 0 samples played, activated: false, missed, missed, missed
  ok   nothing sounds while locked, and all three shots are reported as missed
  clicked: context running, left starts at sample 2881, right at 2881
  the next 24000 samples differ from the start of the clip by 7.6e-6 at most
  ok   both sounds that are on start on the same sample
  ok   they start from their beginning, and no missed shot is in them
  ok   a shot after the click is heard
  without the rule: three shots 150 ms apart give one burst with peak 0.90, one shot has 0.30
  ok   plain start() calls do burst, so the rule is needed

2. Layers stay in step
  calm alone                         -19.8 dB
  calm and its inverse, half each    -116.2 dB
  ok   two layers cancel, so no sample is between them
  calm alone again                   -19.8 dB
  paused: silent for 478 ms. 678 ms passed on the tape and 206 ms in the music
  ok   the pause held the place in the music
  half each after the pause          -116.2 dB
  calm alone                         -19.8 dB
  ok   the layers still cancel after a pause, and still play
  half each after the device slept   -116.1 dB
  calm alone                         -19.8 dB
  ok   the layers still cancel after the device slept, and still play

3. A siren that drives past a camera that flies the other way (nodes)
  seconds   left      right     side
  0.0       0.1161    0.0054    left
  0.5       0.1751    0.0208    left
  1.0       0.2667    0.1242    left
  1.5       0.1681    0.2696    right
  2.0       0.0297    0.1934    right
  2.5       0.0069    0.1252    right
  3.0       0.0025    0.0906    right
  3.5       0.0011    0.0706    right
  ok   it comes from the left and leaves to the right
  ok   the side changes step by step
  ok   it is loudest when it passes

4. The pause menu muffles the music (nodes)
  race         100 to 300 Hz 11.7 dB, 4 to 6 kHz 20.8 dB, Phase race
  pause        100 to 300 Hz 6.7 dB, 4 to 6 kHz -21.7 dB, Phase pause
  race again   100 to 300 Hz 11.7 dB, 4 to 6 kHz 20.7 dB, Phase race
  ok   the highs go
  ok   the lows only get quieter by the gain of the mix
  ok   closing the menu brings all of it back

3. A siren that drives past a camera that flies the other way (bank)
  seconds   left      right     side
  0.0       0.1168    0.0055    left
  0.5       0.1764    0.0213    left
  1.0       0.2672    0.1257    left
  1.5       0.1650    0.2699    right
  2.0       0.0293    0.1929    right
  2.5       0.0068    0.1250    right
  3.0       0.0025    0.0904    right
  3.5       0.0011    0.0706    right
  ok   it comes from the left and leaves to the right
  ok   the side changes step by step
  ok   it is loudest when it passes

4. The pause menu muffles the music (bank)
  race         100 to 300 Hz 11.7 dB, 4 to 6 kHz 20.7 dB, Phase race
  pause        100 to 300 Hz 6.8 dB, 4 to 6 kHz -21.7 dB, Phase pause
  race again   100 to 300 Hz 11.5 dB, 4 to 6 kHz 20.7 dB, Phase race
  ok   the highs go
  ok   the lows only get quieter by the gain of the mix
  ok   closing the menu brings all of it back

5. Ion Rush with the ported files
  title, before any key       context suspended, 0 samples
  race                       -26.2 dB
  pause                      -99.9 dB
  race again                 -26.5 dB
  muted with M               silent
  ok   the race sounds
  ok   the pause and the mute are silent

6. A boolean that turns a layer up over 700 ms
  level every 100 ms, of the full one: 0.07 0.20 0.35 0.48 0.63 0.78 0.92 1.01 1.00 1.00 1.00
  ok   it is half way after about 350 ms and there after about 700 ms

Everything holds.
```

The rules without a device, from `npx vitest run --config design/audio/prototype/vitest.config.ts`:

```text
guess taken back: music at 0.25, Hum starts, Pick starts, Hum stops, music at 1, Fanfare 1 starts
 ✓ rules.test.ts > a tick that is rolled back > makes no sound, and what took its place makes its own 78ms
guess was right: music at 0.25, Hum starts, Pick starts, Hum stops, music at 1, Mine starts, Fanfare 0 starts, Bang starts
coin came back: music at 0.25, Hum starts
plays its end: music at 0.25, Hum starts, Hum stops, music at 1, Mine starts, Fanfare 0 starts, Cut starts, Bang starts, Cut stops
a predicted signal: TypeError: Page/Home/Arena.Eager/#/Pick would play for a tick that a rollback can take back. Connect to the `confirmed` of the signal, or read with `Node.confirmed`
a fork in one: TypeError: Page/Home/Arena.Eager/#/Pick would play for a tick that a rollback can take back. Connect to the `confirmed` of the signal, or read with `Node.confirmed`
a signal of the page that one emits: TypeError: Page/Home/Arena.Eager/#/Pick would play for a tick that a rollback can take back. Connect to the `confirmed` of the signal, or read with `Node.confirmed`
 ✓ rules.test.ts > a tick that is rolled back > sounds once when the guess was right 38ms
 ✓ rules.test.ts > a tick that is rolled back > ends neither a sound nor a mix when the node comes back 36ms
 ✓ rules.test.ts > a tick that is rolled back > lets a sound that plays its end finish at home 28ms
 ✓ rules.test.ts > a tick that is rolled back > is refused, also at home, for a predicted signal 9ms
 ✓ rules.test.ts > a tick that is rolled back > is refused, also at home, for a fork in one 10ms
 ✓ rules.test.ts > a tick that is rolled back > is refused, also at home, for a signal of the page that one emits 3ms
a process that reads what is shown: TypeError: Page/Home/Arena.Eager/#/Pick would play for a tick that a rollback can take back. Connect to the `confirmed` of the signal, or read with `Node.confirmed`
source seen from the ear, -0.1: gain 0.999 pan -0.002 | 0.1: gain 0.999 pan 0.002 | 3: gain 0.970 pan 0.060 | -50: gain 0.500 pan -1.000 | -200: gain 0.000 pan -1.000
title    bus master at gain 1
 ✓ rules.test.ts > a tick that is rolled back > is refused, also at home, for a process that reads what is shown 2ms
 ✓ rules.test.ts > a tick that is rolled back > does not see a guess that a state of the page or a fork has read 14ms
 ✓ rules.test.ts > a tick that is rolled back > plays for what is confirmed, and may look where that is 2ms
 ✓ rules.test.ts > a locked device > starts what is on, together, and forgets what was played 13ms
 ✓ rules.test.ts > a sound in the plane > does not jump from one side to the other, and is heard from the listener 16ms
 ✓ rules.test.ts > the ear > looks where the camera looks 4ms
 ✓ rules.test.ts > the ear > is upright in the plane, whatever carries the camera 3ms
 ✓ rules.test.ts > the ear > is everywhere on a page without one 4ms
race     Signal starts, Turbine starts, Music starts, Rush starts
pause    bus music at gain 0, Turbine stands still
resume   bus music at gain 0.26, Turbine goes on
restart  Turbine stops over 0.35 s, Signal stops over 0.00 s, Rush stops over 0.00 s, Music stops over 0.60 s, Turbine starts, Music starts
mute     bus master at gain 0
leave    Turbine stops over 0.35 s, Music stops over 0.60 s
 ✓ rules.test.ts > ion-rush > pauses, resumes, starts over and leaves 138ms
 Test Files  1 passed (1)
      Tests  16 passed (16)
```

The API of today, from `node design/audio/prototype/today.ts`:

```text
1. play on "musik", mute "music": master {"voices":0,"gain":1,"muted":false}, musik {"voices":1,"gain":1,"muted":false}, music {"voices":0,"gain":0,"muted":true}
2. music.transition while locked: Failure {"_id":"Cause","reasons":[{"_tag":"Fail","error":{"reason":"suspended","_tag":"AudioError"}}]}
3. x, left, right of a PannerNode at z = 0: -3 0.33 0.00 | -0.1 1.00 0.00 | 0 0.71 0.71 | 0.1 0.00 1.00 | 3 0.00 0.33
```
