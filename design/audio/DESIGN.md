# Audio: a sound belongs to a node

Status: **for review.** Nothing is implemented and no source has changed. This document shows two shapes and recommends the first. Pick one, or take halves of both (section 6).

## In short

```ts
// Shape 1, recommended. Which buses there are, as data.
const Mix = Audio.buses({ music: {}, effects: { maxVoices: 12 } })

// A sound that something sets off. It is loaded with its node, and `play` starts it.
const boosted = yield* Audio.Sound.add("Boost", { clip: boost, bus: Mix.effects })
yield* Node.connect(race.heard(Boosted), () => boosted.play())

// A sound that is there for as long as something is so. It moves with its node, and the camera hears it.
yield* Audio.Loop.add("Hum", { clip: hum, reach: 900, rate: Effect.map(drone.thrust, t => 0.8 + 0.5 * t) })

// In the mode of the menu. It ends with the mode.
yield* Audio.hold(Mix.music, { lowpass: 500, fade: "250 millis" })
```

- **A sound is a node**, like `Draw2D.Particles`. Its props can be bound. It ends with its node, so there is no `Node.fork`, no voice to keep and no scope to manage.
- **Nobody passes positions.** A sound with a `reach` is where its node is, and the camera of that picture hears it.
- **Unlocking the device and pausing in a hidden tab** move into `WebAudio.layer`.
- **ion-rush can lose its engine and music for a whole race today.** It happened in 17 of 19 starts with the Enter key (section 1). That repair is stage 1, and it is worth having whichever shape you pick.

Shape 2 is a sheet of sounds with a player, like `Animation`, and the tree itself is the mixer. It is shorter for a thing with many sounds. It is weaker when a menu has to reach music that is elsewhere in the tree.

Labels: **(measured)** ran in Chromium 159 or on the real node tree, **(read)** comes from source code, **(guess)** is neither.

## 1. The problems today

A **trap** is code that looks right and is wrong. **Untidy** code works and costs attention.

| # | Problem | Example | Verdict |
| --- | --- | --- | --- |
| 1 | A sound that starts with the first gesture is refused | The device needs a moment to run after the gesture. It was still suspended in the next frame in 16 of 16 trials, and the mixer refuses everything until it runs. ion-rush, started with Enter as the first key: no engine and no music for the whole race in 17 of 19 runs. With a click, or with another key before it: 0 of 12 (measured, with a device that was suspended by hand, because a headless browser never locks one) | **Trap** |
| 2 | A camera that turns does not turn the sound | `Audio.listener` takes a position and no direction. In 3D, what is on the right stays on the right after the camera has turned around (read, `WebAudio.ts:45`) | **Trap** |
| 3 | In 2D, a sound jumps from one ear to the other | With `voice.spatial({ x, y })`, a sound 1 unit left of the listener is 0% right, and 1 unit right of it is 100% right (measured) | **Trap** |
| 4 | A mistyped bus is a new bus | `Audio.bus("musci").mute(true)` mutes nothing, silently (read, `mixer.ts:85`) | **Trap** |
| 5 | A slow clip plays late | `Audio.cue` loads first and plays then, so a boost can sound seconds after the boost (read) | **Trap** |
| 6 | Stopping a sound clicks | A stop is a cut. The click is 47 dB below the tone, and 83 to 88 dB with a release of 10 ms (measured) | **Untidy** |
| 7 | A sound that moves needs a call for each frame | `voice.spatial(…)` and `Audio.listener(…)`, by hand, from a place that the tree already knows | **Untidy** |
| 8 | Loops are started and stopped by hand | ion-rush sends "start", "pause", "resume" and "stop" through a service of its own, because a node cannot own a sound. It takes 56 lines of `services.ts` and four places that call it | **Untidy** |
| 9 | The device is set up in three places | `WebAudio.layer`, `unlockOn` and `pauseWhileHidden`, and a waiting effect for title music | **Untidy** |

What is good stays: `WebAudio`'s faders, filters that join without a gap, one start time for a group, voice limits with priorities, and a silent device that writes down what it is told.

## 2. What Godot does

I read [godotengine/godot at `1d0a6fe`](https://github.com/godotengine/godot/tree/1d0a6fe97e8e19781f4915dafa6f745f795ce73e) (4.9 dev). I read the code and did not run it.

### Who owns a sound

| Godot | Verdict | Why |
| --- | --- | --- |
| The player is a node and owns its voices ([`audio_stream_player_internal.cpp:92-141`][INT]) | **Adopt** | It is the idea this design is built on |
| Leaving the tree pauses a sound, and freeing the node stops it ([`:108-121`][INT]) | **Adapt** | Our nodes do not leave and return. The end of a node is the end of its sound: 10 ms for a one-shot, its own `fade` for a loop |
| Pausing the tree pauses its players ([`:123-141`][INT]) | **Adapt** | We have no tree-wide pause. A loop has a bound `playing`, and a mode or `phase` says what it is. It keeps its place, as in Godot |
| One flag for "the user paused it" and "the tree is paused" ([`:105`, `:140`][INT]) | **Reject** | Unpausing the tree restarts a sound that the user had paused. One bound value has one answer |
| `autoplay` on each entry to the tree ([`:101-104`][INT]) | **Adapt** | A loop plays because it is there. There is no flag |
| No fire and forget. The engine itself adds a player and frees it on `finished` ([`scene_tree.cpp:1828-1837`][TREE]) | **Reject** | `play({ at })` plays at a place without a node for each explosion |
| `max_polyphony` for each player, 1 by default, and the oldest is cut ([`:92-97`][INT]). No limit for all, and no priority ([`audio_server.cpp:1091`][SRV]) | **Reject** | We keep what we have: a limit for each bus and for the device, with priorities. A second shot should not cut the first |
| `finished` also fires while other voices still play, and not for a sound that was cut ([`:71-90`][INT]) | **Adapt** | `ended` is heard once for each `play`, however it ended. Whoever waits for it is never stuck |

### How it follows the tree

| Godot | Verdict | Why |
| --- | --- | --- |
| The player reads its place and the listener's on each physics tick ([`audio_stream_player_2d.cpp:62-80`][P2D]) | **Adopt** | We read once per tick too, so headless tests take the same path as a browser. The device glides in between |
| `play()` in 2D and 3D waits for the next physics tick ([`:62-73`][P2D]) | **Reject** | It exists for the lookup of areas. Ours starts at once, at the right volume |
| Three classes, for no place, 2D and 3D | **Reject** | C++ needs a class for each kind of place. Our node already has one, so `reach` is the only difference |
| The camera hears, unless a listener node is current ([`audio_stream_player_3d.cpp:439-444`][P3D]) | **Adopt** | `Audio.listen` in a node makes that node the ear |
| A 2D listener must be made current, and the first 3D one is by itself ([`audio_listener_2d.cpp:66-72`][L2D], [`audio_listener_3d.cpp:83-88`][L3D]) | **Reject** | Being there is enough, and the first of a picture wins, as for cameras |
| 2D: loudness from the distance in the world, side from pixels on the screen ([`audio_stream_player_2d.cpp:166-188`][P2D]) | **Adapt** | Loudness as there: `1 - distance / reach`. The side is `x / reach`, because a headless page has no screen, and zooming should not move a sound |
| 3D: the side from the direction, as seen by the listener, and never quite silent in the far ear ([`audio_stream_player_3d.cpp:153-163`][P3D]) | **Adapt** | It is what makes a camera that turns work. Ours also comes in gradually within a tenth of the `reach`, because Godot's jumps when a sound passes the ear, which is problem 3 again |
| Several viewports count by the loudest ([`audio_stream_player_2d.cpp:194`][P2D]) | **Defer** | One picture has one ear. Split screens can come later, and nothing here is in the way |
| Doppler, damping with distance, cones of emission | **Reject for now** | Bind `rate` or `lowpass`. No game here asks for more |

### Buses

| Godot | Verdict | Why |
| --- | --- | --- |
| Buses are a named list beside the tree, with effects and a send | **Adopt** in shape 1 | A volume slider for "effects" has to find sounds all over the tree |
| An unknown bus is silently Master, and so is a send in the wrong order ([`audio_server.cpp:387-389`, `:580-586`][SRV]) | **Reject** | A bus is a value of a table. A wrong name does not compile |
| An area of the physics space can move a sound to another bus ([`audio_stream_player_2d.cpp:85-126`][P2D]) | **Reject** | It depends on where the sound is, needs a physics world, and nobody here asks for it. Changing what is heard inside a room is `Audio.hold` with sends, in the node of the room |
| No way to say "everything below this node" | **Adapt** in shape 2 | There, the tree is the mixer |
| Bus volume and mute change in one step ([`audio_server.cpp:403-417`][SRV]) | **Reject** | Our faders already glide |

### Streams, layers and animation

| Godot | Verdict | Why |
| --- | --- | --- |
| Layers are exact because one voice mixes them all ([`audio_stream_synchronized.cpp:216-256`][SYNC]) | **Adapt** | The same promise from one node, `Audio.Layers`. Web Audio gives it with one start time |
| The volume of a layer sits on the shared resource, without a fade | **Reject** | It is a bound value of the node, and it glides |
| Clips with a table of transitions on beats and bars ([`audio_stream_interactive.cpp`][INTER]) | **Defer** | No game here needs it. A bound `clip` crossfades. A later `Audio.Score` could stand beside `Layers` |
| A random clip and pitch, inside the resource ([`audio_stream_randomizer.cpp:332-349`][RND]) | **Reject** | `play({ rate })` does it where the reason is |
| Looping is part of the file | **Reject** | The same file can be a one-shot and a loop. Here the class says which |
| An audio track takes over a player, and several keys in one step play only the last ([`animation_mixer.cpp:1772-1800`][MIX]) | **Reject** | `Timeline.call(line.play())` and `Node.connect(walk.markers.step, () => step.play())` already work |

### Headless and web

| Godot | Verdict | Why |
| --- | --- | --- |
| Without a device it mixes on a thread, by the clock of the machine ([`audio_driver_dummy.cpp:56-74`][DUMMY]) | **Reject** | Our silent device keeps to the Effect clock, so a test is exact |
| On the web, sounds bypass the mixer, and bus effects do nothing for them ([`AudioServer.xml:428-431`][XML]) | **Reject** | Muffling would fail. Ours is Web Audio all the way |
| `source.start(0, …)` without a time ([`library_godot_audio.js:445`][JS]) | **Reject** | Layers need the time |
| Pausing sets the speed to 0 ([`:461-477`][JS]) | **Reject** | The source then holds its last sample at full level (measured: 0.156) |

I left out what C++ and threads require, and nothing here copies it: the voice state machine, `play()` parked in a float, buses by index, volumes in dB and linear side by side, and `parameters/<name>` strings.

## 3. What I measured

Chromium 159 on Linux, 4 cores. **Firefox and Safari are not measured.** The scripts are in [`prototypes/web-audio`](prototypes/web-audio), and the appendix says how to run them.

| Question | Result | Decision |
| --- | --- | --- |
| Do sounds started in one task start together? | Not always. Of 160 groups of four, 1 came apart with nothing in between, and 29 with half a millisecond of work between the calls, by up to 11.6 ms | Layers get one start time. 20 ms ahead was enough and 10 ms was not. Today's 60 ms stays |
| Can a layer that loads late join in step? | Yes. No sample differed in 5 of 5 trials of about 37,000 samples each, when the offset is counted in samples | `Audio.Layers` starts with what is loaded, and the rest joins |
| Can loops pause and go on in step? | Yes. Stop, and start again with an offset: no sample differed from its twin or from where it was | `playing: false` keeps the place |
| Can two streams be layers? | No. In 7 of 40 pairs they were apart, by up to 13.3 ms | A stream in `Layers` does not compile |
| How smooth is reading a place once per tick? | Today's fader over 30 ms leaves artefacts 100 to 115 dB below the tone, also with uneven ticks and at 20 ticks a second. Setting the value at once: 58 to 69 dB | One read per tick, and the fader glides |
| Must the browser's listener move? | No. A sound placed as seen from the camera gives the same samples as moving the listener, for both panning models | The library works out the side itself, and `AudioListener` is not used |
| What does a voice cost? | For 32 voices, in % of one core: gain only 0.57, gain and pan 0.92, `PannerNode` 1.44, with HRTF 2.92 | Gain and pan. HRTF is not offered, as today |
| What do 100 sounds that move cost the tree? | 0.35 ms per tick for 100 loops without a place, and 1.0 ms with one. The page without sounds takes 0.2 ms. The prototype looks for the camera once for each sound, and the real one would look once per tick | Reading places from the tree is affordable |
| What happens to sounds started on a locked device? | They wait, and all sound at once when it unlocks: 12 of 12, at 12 times the level of one | A locked device drops one-shots, and loops begin when it unlocks |
| And in the gesture that unlocks it? | The device ran 1 to 13 ms later, and the sound was heard | From the gesture on, a sound may wait for the device, for up to 200 ms. This is the repair of problem 1 |
| How long must a stop fade? | The click is 47 dB below the tone with 0 ms, 73 to 76 with 3 ms, 83 to 88 with 10 ms | 10 ms |
| Clip or stream for ion-rush's music? | 2.4 MB of MP3 become 33.9 MB of samples, decoded in 323 ms. The turbine: 0.9 MB, 8 ms | Your choice in each game. `Audio.stream(url)` goes wherever a clip goes, except in layers |

## 4. Shape 1: a sound is a node, and buses have names

```ts
// Buses. A name that is not in the table does not compile, and sends in a circle throw here.
declare const buses: (table: { [name]: { gain?; lowpass?; maxVoices?; compressor?; reverb?; sends? } }) => { [name]: Bus }
declare const master: Bus

// Nodes. Bound<A> is A or a reading of A, as in Draw2D.
Audio.Sound.add(name, { clip, bus?, gain?: Bound, rate?: Bound, lowpass?: Bound, priority?, reach? })
  // => { play(options?: { gain?, rate?, at? }), stop, drain, ended }
Audio.Loop.add(name, { clip: Bound, playing?: Bound, fade?, …the same })
Audio.Layers.add(name, { layers: { [name]: { clip, gain?: Bound, lowpass?: Bound } }, playing?: Bound, fade?, bus?, … })

// For a node, and for as long as it lives.
Audio.hold(bus, { gain?: Bound, lowpass?: Bound, sends?, fade? })   // the strongest hold of a bus wins
Audio.volume(bus, Bound)                                            // what the player set. One node for each bus
Audio.listen                                                        // this node hears, and not the camera
```

The rules:

1. **A sound is an event, and a loop is a state.** `play` happens now or not at all: a sound whose clip is still loading, or on a locked device, is dropped and logged once. The gesture that unlocks the device is the exception. Its sounds may wait for up to 200 ms, and are dropped if the device does not run by then, because not every gesture unlocks. A loop starts as soon as it can. This is the same line that runs between `Node.announce` and `Node.state`.
2. **Bound values and places are read once per tick**, after the tree has settled. `fade` says how long gain and filter take to follow, and a clip that changes crossfades over it. Without one they glide for 30 ms.
3. **`reach` gives a sound a place.** It is silent at that distance from the ear, and in full where the ear is. Without `reach` it is heard everywhere. On a plane the side is `x / reach`. In space it is `0.7 · x / max(distance, reach / 10)`, where x points to the right of the camera, and `lookAt` counts. The 0.7 leaves the far ear about 12 dB below the near one, and is a matter of taste.
4. **Where volumes meet, they multiply**: the sound, its place, the gain of its bus, the player's volume and the strongest hold. The strongest hold is the lowest gain, the lowest filter and the highest send.
5. **A loop keeps its voice.** Among sounds of one priority, a one-shot gives way to a new one-shot, and loops give way to nobody. A loop that lost its voice to a higher priority returns when there is room, in the place it would be in by then. A loop beyond its `reach` needs no voice. Today the oldest voice goes, so 12 shots on a bus of 12 silence a hum for good (measured).
6. **The impulse of a reverb loads** with the first sound on a bus that sends to it. `Audio.prepare(Mix.hall)` loads it earlier.

### The race of the audio guide

```ts
const Mix = Audio.buses({ music: {}, effects: { maxVoices: 12, sends: { hall: 0.3 } }, hall: { reverb: { impulse: hall } } })

class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    const boosted = yield* Audio.Sound.add("Boost", { clip: boost, bus: Mix.effects })
    const over = yield* Audio.Sound.add("Finish", { clip: finish, bus: Mix.effects, priority: 5 })
    yield* Node.connect(race.heard(Boosted), () => boosted.play())
    yield* Node.connect(race.heard(Finished), () => over.play())
  })
}) {}

// Unlocking and the hidden tab are the layer's business.
export const play = (element: HTMLElement) => Audio.prepare(finish).pipe(
  Effect.andThen(Browser.run(PracticeView, element)),
  Effect.scoped,
  Effect.provide([Input.layer(PadKeys), Layer.provideMerge(WebAudio.layer(), Asset.layer())])
)
```

A test needs no device and no files. The silent device takes every clip as loaded, unless a test says otherwise.

```ts
const heard: string[] = []
const story = yield* Story.run(PracticeView).pipe(Effect.provide([
  Input.layer(PadKeys), Audio.silent({ trace: event => { if (event._tag === "Play") heard.push(event.node) } })]))
yield* story.tap(0, Input.key("Space"))
yield* story.tick(3)   // heard is ["Practice/Boost"]
```

### ion-rush

```ts
// In Run. A paused race keeps the place in its loops, and goes on from there.
const racing = Effect.map(phase.now, now => now === "race")
yield* Audio.Loop.add("Engine", { clip: clips.turbine, gain: 0.63, playing: racing, fade: "350 millis" })
yield* Audio.Loop.add("Music", { clip: clips.music, gain: 0.26, playing: racing, fade: "600 millis" })
const signal = yield* Audio.Sound.add("Signal", { clip: clips.signal, gain: 3 })
const rush = yield* Audio.Sound.add("Rush", { clip: clips.rush, gain: 0.8 })
const impact = yield* Audio.Sound.add("Impact", { clip: clips.impact, gain: 1.2 })
yield* Node.connect(race.heard(Boosted), () => rush.play())
yield* Node.connect(race.heard(Countdown), ({ seconds }) => signal.play({ rate: seconds === 0 ? 1.5 : 1 }))
// …

// In IonRush, for the button that mutes.
yield* Audio.volume(Audio.master, Effect.map(muted.get, muted => (muted ? 0 : 1)))
```

`Platform` keeps the saved time and loses everything about sound. The files that change go from 240 lines to 194. One thing sounds different: today the song goes on in silence during a pause, and here it stands still.

What becomes possible is an engine that follows the speed, with one more line in `PilotView`: `rate: Effect.map(flight, ({ speed }) => 0.7 + speed / 300)`.

### A sound on a moving node

```ts
class DroneView extends Node.Service<DroneView>()("DroneView", {
  make: Effect.fn(function*(drone: Node.Observed<typeof Drone>) {
    yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 9, fill: "white" })
    yield* Audio.Loop.add("Hum", { clip: hum, bus: Mix.effects, reach: 900, rate: Effect.map(drone.thrust, t => 0.8 + 0.5 * t) })
  })
}) {}

// In the node of the picture. The drone is gone when it explodes, so the sound stands here and is told where.
yield* Node.follow(Drone, DroneView, { in: sky })
yield* Draw2D.Camera.add("Camera", { zoom: 2 })
const booms = yield* Audio.Sound.add("Boom", { clip: boom, bus: Mix.effects, reach: 2000 })
yield* Node.connect(sky.heard(Exploded), ({ x, y }) => booms.play({ at: { x, y } }))
```

To hear from the player and not from the camera, write `yield* Audio.listen` in the node that follows the player.

### Adaptive layers

```ts
yield* Audio.Layers.add("Music", {
  bus: Mix.music, priority: 10, fade: "700 millis",
  layers: {
    calm: { clip: calm, gain: Effect.map(chased, on => on ? 0.3 : 1) },
    chase: { clip: chase, gain: Effect.map(chased, on => on ? 1 : 0) }
  }
})
```

### Muffling the music while a menu is open

```ts
menu: Effect.gen(function*() {
  yield* Audio.hold(Mix.music, { lowpass: 500, gain: 0.6, fade: "250 millis" })
  // …what the menu does
})
```

The menu says it, the music does not know, and the end of the mode takes it back.

### These do not compile

I checked this with the compiler, against the built types of `main` and stand-ins for the new ones ([`prototypes/shapes`](prototypes/shapes)).

- `Mix.musci`, and `sends: { hal: 0.3 }`, in the table and in a hold
- a stream in `Audio.Layers`
- `loop: true` on an `Audio.Sound`
- a sound in the tree of a game, which would play it again for each tick that is rolled back
- a page with sounds and no device

## 5. Shape 2: a sheet and its player, and the tree is the mixer

```ts
// What a thing can sound like, as data. This is `Animation.sprites` for the ear.
declare const sheet: (table: { [name]: { clip, loop?, gain?, rate?, priority? } }) => Sheet
Audio.add(name, sheet, { reach?, playing?: Bound, loops?: { [loop]: { gain?: Bound, rate?: Bound, lowpass?: Bound } }, fade? })
  // => { play(sound, options?), stop, drain, ended }

// For this node and all below it, as `Draw2D.item` is for opacity. There are no buses.
Audio.mix({ gain?: Bound, lowpass?: Bound, compressor?, reverb?, maxVoices?, fade? })
Audio.listen
```

All loops of one sheet start on the same sample, so layers need nothing of their own. Gains multiply on the way up the tree, and filters follow each other. Rules 1, 2, 3 and 5 of shape 1 hold here too. To change the track with a crossfade, each track stands in a node or mode of its own, and the `fade` of the one that ends overlaps with that of the next.

### The race of the audio guide

```ts
const RaceSounds = Audio.sheet({ boost: { clip: boost }, finish: { clip: finish, priority: 5 } })

class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    yield* Audio.mix({ maxVoices: 12, reverb: { impulse: hall, wet: 0.3, dry: 1 } })
    const sounds = yield* Audio.add("Sounds", RaceSounds)
    yield* Node.connect(race.heard(Boosted), () => sounds.play("boost"))
    yield* Node.connect(race.heard(Finished), () => sounds.play("finish"))
  })
}) {}
```

The device and the test are those of shape 1.

### ion-rush

```ts
export const Cues = Audio.sheet({
  signal: { clip: clips.signal, gain: 3 }, rush: { clip: clips.rush, gain: 0.8 }, impact: { clip: clips.impact, gain: 1.2 }
})
export const Engine = Audio.sheet({ turbine: { clip: clips.turbine, loop: true, gain: 0.63 } })
export const Soundtrack = Audio.sheet({ music: { clip: clips.music, loop: true, gain: 0.26 } })

// In Run
const racing = Effect.map(phase.now, now => now === "race")
yield* Audio.add("Engine", Engine, { playing: racing, fade: "350 millis" })
yield* Audio.add("Music", Soundtrack, { playing: racing, fade: "600 millis" })
const cues = yield* Audio.add("Cues", Cues)
yield* Node.connect(race.heard(Boosted), () => cues.play("rush"))
yield* Node.connect(race.heard(Countdown), ({ seconds }) => cues.play("signal", { rate: seconds === 0 ? 1.5 : 1 }))

// In IonRush
yield* Audio.mix({ gain: Effect.map(muted.get, muted => (muted ? 0 : 1)) })
```

The engine and the song need a sheet each. In one sheet they would share a `fade` and be tied to each other. The files go from 240 lines to 201.

### A sound on a moving node

```ts
const DroneSounds = Audio.sheet({ hum: { clip: hum, loop: true } })
const SkySounds = Audio.sheet({ boom: { clip: boom } })

// In DroneView
yield* Audio.add("Sounds", DroneSounds, { reach: 900, loops: { hum: { rate: Effect.map(drone.thrust, t => 0.8 + 0.5 * t) } } })

// In the node of the picture
const sounds = yield* Audio.add("Sounds", SkySounds, { reach: 2000 })
yield* Node.connect(sky.heard(Exploded), ({ x, y }) => sounds.play("boom", { at: { x, y } }))
```

### Adaptive layers, and muffling them while a menu is open

```ts
const Music = Audio.sheet({ calm: { clip: calm, loop: true, priority: 10 }, chase: { clip: chase, loop: true, priority: 10 } })

class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ chased, muffled }: { readonly chased: Node.Reading<boolean>; readonly muffled: Node.Reading<boolean> }) {
    yield* Audio.mix({
      lowpass: Effect.map(muffled, on => on ? 500 : 20_000), gain: Effect.map(muffled, on => on ? 0.6 : 1), fade: "250 millis"
    })
    yield* Audio.add("Music", Music, {
      fade: "700 millis",
      loops: { calm: { gain: Effect.map(chased, on => on ? 0.3 : 1) }, chase: { gain: Effect.map(chased, on => on ? 1 : 0) } }
    })
  })
}) {}

// Above both of them, which is the only place that knows the menu and the music.
yield* Score.add("Score", { chased, muffled: Effect.map(screen.now, now => now === "menu") })
```

The menu is not above the music, so it cannot reach it. The node above both passes down that the menu is open.

### These do not compile

`sounds.play("bost")`, playing a loop, a bound value for a loop that the sheet does not have, and a stream that loops beside another loop. Checked in the same way.

## 6. Which one

| | 1: nodes and named buses | 2: sheets, and the tree mixes |
| --- | --- | --- |
| Its model in the library | `Draw2D.Particles` | `Animation` and `Draw2D.item` |
| Names to learn | `Sound`, `Loop`, `Layers`, `buses`, `master`, `hold`, `volume` | `sheet`, `add`, `mix` |
| To add one beep | One node | A sheet and a player |
| A thing with ten sounds | Ten nodes | One sheet and a player |
| Where a sound is described | In one place | Its file in the sheet, and what moves it where it is added |
| Two loops that start and stop apart | Two nodes | Two sheets and two players |
| A menu muffles the music | One line in the menu | The node above both passes it down |
| "Effects" volume, with sounds all over the tree | `Audio.volume(Mix.effects, …)` | Every place that has effects reads the setting |
| Two voice lines lower the music at once | Each says so where it is, and the strongest counts, as today | The node above both passes down whether any of them speaks |
| Another track, with a crossfade | Bind `clip` | One node or mode for each track |
| Muting or limiting everything below a node | Not possible. Name a bus for it | One line |
| Reverb | One, shared by sends | One for each `mix` that has it |
| ion-rush, from 240 lines | 194 | 201. The difference is one table written over more lines |

**I recommend shape 1.**

- An animation needs a sheet because its clips exclude each other: one plays, and the next takes over. Sounds do not exclude each other, so a sheet only collects them, and `Asset.bundle` already does that.
- Music and menus are seldom above one another in a tree. Reaching across it is what a bus is for, and the case you asked for is the example.
- Every prop of a sound is in one place.

**What speaks for shape 2:** if you expect things with many one-shots each, such as ten kinds of footsteps, its table is easier to balance and `play(name)` can take the name from data.

**The halves can be exchanged.** Nodes with `Audio.mix` in place of buses work, and so do sheets whose entries name a bus. I would not offer both ways to mix. Then "why is this so quiet?" has two answers.

## 7. What must survive

The prototype on the real tree has one-shots, layers, places, `listen`, and a hold of the gain. `Loop` stands in it as a group of one layer. A bound `rate` or `clip`, `Audio.volume`, the filter of a hold, `stop`, `drain` and `ended` have types and have never run.

| Requirement | How | Shown by |
| --- | --- | --- |
| Once for what a match announces, never for a tick that was rolled back | Unchanged: `heard` tells a page what is confirmed, once. `play` happens in that handler and starts nothing that could run again | Prototype on the real tree: in a room with latency, the page guesses that player 0 took the coin, and the room says player 1. The guess was drawn, and one sound played, for player 1 (measured) |
| Layers start on the same sample | One start time, counted in samples, which `WebAudio` has today | Section 3, and the prototype: three layers, one start, a late one in step |
| Headless, without a device | `Audio.silent()`. Places come from the tree and are read per tick, so nothing has to be drawn | Prototype: a drone passes the camera, and its gain and side per tick are 0.8/−0.2, 0.9/−0.1, 1/0, 0.9/0.1, 0.8/0.2, with no call and no drawing |
| What the tests cover | The next table | |

Two traps stay, in both shapes. The guide has to say both where it shows `Node.follow`.

- **A signal of a followed node is heard as it is predicted**, so `play` in such a handler can sound for a guess. `.confirmed` of that signal is the right one, as today.
- **A loop in the view of a followed node is there when its picture is**, so it can hum for two ticks for a thing that never was (measured in the room of the prototype). For a drone that is right, because picture and sound agree. Where it matters, `playing: Effect.map(Node.confirmed(prize.owner), owner => owner !== undefined)` holds the loop back, and then it started once, at the confirmed tick (measured).

### The current tests

The library has 55. 34 keep what they check, though most are written with the new names. 16 change what they expect. 5 go. ion-rush has two more.

| Tests | | |
| --- | --- | --- |
| `browser/audio-*` (16) | 15 **stay**, 1 **changes** | They check the graph of `WebAudio`, which stays. That includes the two loops on one sample. The one that joins a `PannerNode` in step joins the pan instead |
| `audio-effects` (7) | 6 **stay**, 1 **changes** | Sends in a circle throw in `Audio.buses`, before there is a mixer |
| `page-audio` (6) | 3 **stay**, 3 **change** | A clip that fails to load is logged, or fails `Audio.prepare`, and no longer goes to an `onError`. A sound "ends with the node that forked it" becomes "with its node". The hidden tab is tested through the layer |
| `audio-together`: room for all or nobody stops, a single sound starts at once, release after a refused start, closing the mixer (4) | **Stay** | Layers take their places together, also for those that still load |
| `audio-together`: waits for the slowest, one failure silences the group, locked device refuses, suspended during the load (4) | **Change** | Layers start with what is there and the rest joins, because that is sample exact. A layer that fails is logged and missing. A locked device keeps the loops until it unlocks |
| `audio`: sharing a clip, cutoff, speed without a device, typed failure without Web Audio, partial work released, one cue per fact (6) | **Stay** | |
| `audio`: driver calls, admission and stealing (2) | **Change** | The first loses `pan`, `spatial` and `listener`, and gets the read of places per tick. The second uses loops that steal from each other, which rule 5 ends. Limits and priorities are checked as before |
| `audio`: levels, mute and overlapping ducks; crossfades and a missing replacement; the title track; an unlock that never settles; the gesture helper (5) | **Change** | They test `volume`, `hold`, a bound `clip` and the layer. What they expect is the same, except that nobody asks for "ready" any more |
| `audio`: `ready` on a running device; closing before the unlock (2) | **Go** | There is no `ready` to wait for. A loop starts when it can |
| `audio`: `music.stop` cancels the outgoing side (1) | **Goes** | There is no `stop` during a crossfade. The end of the node fades both sides, which gets a test |
| Pending loads are bounded, in `audio` and `audio-together` (2) | **Go** | A sound that is not loaded does not wait, so nothing piles up. A clip is held by its node |

| ion-rush: the order of start, pause, resume and stop (2) | **Change** | They read the trace of `Audio.silent` instead of calls to `Platform`. I wrote them, and they pass the type check |
| `feedback.contract.ts`, the types of `Audio.play` | **Changes** | It holds the types of `Sound` and `Loop` instead |

New tests: problems 1, 2 and 3 of section 1, `lookAt`, a sound dropped while its clip loads, a loop that was stolen and returns in its place, `playing` in step, and the listener.

## 8. What it costs

### What goes and what replaces it

| Deleted | Instead |
| --- | --- |
| `Audio.cue`, `Audio.play`, `Audio.stream(url, options)`, and the voice with `fade`, `rate`, `lowpass`, `pan`, `stop`, `awaitEnd` | `Audio.Sound` and `Audio.Loop` with bound props. `Audio.stream(url)` names a stream |
| `Audio.playTogether` | `Audio.Layers` |
| `Audio.music`, `transition`, `stop` | `Audio.Loop` with a bound `clip` and a `fade` |
| `Audio.listener`, `voice.spatial`, the option `position` | `reach`, `Audio.listen`, `play({ at })` |
| `Audio.bus(name).{gain,fade,mute}`, `Audio.snapshot` | `Audio.volume`, and `gain` in the table |
| `Audio.bus(name).{lowpass,send}`, `Audio.duck` | `Audio.hold` |
| `buses` of the device layer | `Audio.buses` |
| `Audio.unlock`, `Audio.suspend`, `WebAudio.unlockOn`, `WebAudio.pauseWhileHidden` | `WebAudio.layer`. Whoever supplies a `context` can suspend it themselves |
| `Audio.bus(name).prepare` | `Audio.prepare(Mix.hall)`, or nothing, because sounds load it |
| `onError` of a cue | The log, and the failure of `Audio.prepare` |
| `maxPending` | Nothing waits any more |
| `Mixer` as the service that nodes ask for | `Audio.Device` |
| The sound half of `Platform` in ion-rush | Nodes |

`Audio.prepare`, `Audio.stats` and `Audio.silent({ trace })` stay. Events of the trace name the node. `pan` goes without a replacement, because only tests use it.

About 350 of the 1,176 lines in `audio/` and `WebAudio.ts` would go, and about as many come (guess). Five changesets about audio are not released yet. I would rewrite them, so that nobody reads about an API that never shipped.

### Costs

- **A late sound is a missing sound.** Today it plays late. A game has to load what it needs early, with `Audio.prepare` or higher up in the tree. ion-rush needs one line for its countdown.
- **More nodes.** A page with ten sounds has ten more nodes. They do nothing in a tick unless they loop.
- **A sound follows its tick.** What it is bound to is heard up to one tick plus 30 ms later. For a gain or a place I expect nobody to notice (guess).
- **No HRTF, and nothing about above or behind.** The browser's default, which is what plays today, has no "behind" either.
- **Every file that touches audio changes.** That is about 35, mostly tests and guides.

### The weakest points

1. **`hold` and `volume` are two words for turning something down.** One word would do if holds multiplied. Then two voice lines at once would lower the music twice, which a test forbids today. I kept the behaviour and paid with a word.
2. **A plane and a space in one picture.** A sound takes the kind of place of the nearest node around it that has one, or else that of the camera of its picture. If a picture has cameras of both kinds, a sound with a `reach` needs a node with a place, and fails with a message that says so. I found no such game here.
3. **A straight line to silence.** `1 - distance / reach` is easy to explain. Real distance falls faster at first. If it sounds wrong in ion-rush, the curve is one function.
4. **Layers have no `rate`.** A late layer would have to work out how far the others came while their speed changed. I did not measure that, so I left it out.
5. **A loop whose `rate` changed and that then pauses** goes on from a place that was worked out, not read. I expect an error of a few milliseconds (guess). Nobody hears that in a loop on its own.
6. **Only Chromium was measured.** Stage 1 should run its tests on WebKit and on a real iPhone before the rest builds on it.

### What does not change

Games, sessions, recordings and rollback. The driver between mixer and device, apart from an offset at the start and a release at the end. The limits of voices and their priorities, apart from rule 5. `Asset.sound`. No runtime dependency is added.

## 9. Stages

Each is a pull request with its changeset, its rows in the migration guide and its lines in `gone.contract.ts`. Each one deletes what it replaces, so no old way outlives its stage.

1. **The device.** `WebAudio.layer` unlocks and pauses by itself, a sound of the unlocking gesture is heard, a loop or a track asked for on a locked device waits for the unlock, a stop takes 10 ms, and a start can have an offset. `unlockOn` with its waiting effect, `pauseWhileHidden`, `unlock` and `suspend` go. This repairs ion-rush and helps both shapes. *Check:* start ion-rush with Enter as the first key.
2. **Buses.** `Audio.buses`, `master`, `volume` and `hold`. The option `bus` of today's `play`, `cue` and `music` takes a bus of the table. `bus()`, `duck` and `buses` of the layer go. `snapshot` stays for one more stage, because ion-rush sets its levels from a layer, where there is no node. *Check:* the muffled menu, and two ducks at once.
3. **`Sound` and `Loop`**, without a place. The guide's race and ion-rush move to them. `cue`, `music`, `snapshot` and the `stream` that plays go, and so does the sound half of `Platform`. *Check:* play ion-rush, pause it, restart it, mute it.
4. **Places.** `reach`, `listen` and `play({ at })`. A renderer tells the page where its camera looks, which `lookAt` needs. `listener`, `spatial`, `position` and `pan` go. *Check:* a new page in the guide with a drone that flies past, and a 3D camera that turns.
5. **`Layers`.** `playTogether` and `play` go, and with them the voice and `maxPending`. *Check:* the music of the guide, with a slow connection for one layer.

For shape 2, stage 1 is the same, stage 2 is `Audio.mix`, stage 3 is the sheet and its player with layers included, and stage 5 only deletes `play`, `playTogether`, the voice and `maxPending`.

## 10. Rejected

- **Keep the API and repair the traps.** It fixes 1, 5 and 6. A place that the tree knows would still be passed by hand, and every game would write its own `Platform`.
- **A node for each sound that plays**, spawned into a group. It is what Godot does by hand. An explosion would be a class, a group and a spawn.
- **Play by state for one-shots too**, such as `playing: justBoosted`. A guess that is taken back would be heard, and two boosts in one tick would be one sound.
- **Sounds in the tree of the game**, muted while it predicts. A server would load them, and "once" would depend on how often a tick runs again.
- **Follow each drawn frame, not each tick.** The fader already glides in between, and a headless page draws no frames. It would be a second path that only browsers take.

## Appendix: run it yourself

Three independent reviewers tried to break an earlier version of this document. What they found and I could confirm is in it now: `lookAt`, the side in space, a page node without a place, loops that lose their voice, sends in a hold, the wait after a gesture, the order of the stages, six tests in the map, and two rows of section 6 that were unfair to shape 2. `tree/next-review.test.ts` and `tree/next-guess.test.ts` hold the ones that could run.

The prototypes are throwaway. They are here so that you can check the numbers, and go when this folder goes.

```bash
pnpm run build && pnpm exec tsc -p design/audio/prototypes/shapes/tsconfig.json
```

```bash
node design/audio/prototypes/web-audio/motion.mjs
```

`CHROMIUM_PATH` names another browser. `shapes/*/ion-rush` has `run.ts`, `game.ts` and `sounds.ts` as they would be. I checked those with the compiler in a copy of the example, and they do not compile from here. `tree/next.ts` is shape 1 on the real node tree, with a device that writes down what it is told. To run it, copy it to `packages/arcadekit/src/audio/`, copy the tests beside it to `packages/arcadekit/test/`, and build.

[INT]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/audio/audio_stream_player_internal.cpp#L71-L141
[TREE]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/main/scene_tree.cpp#L1828-L1837
[SRV]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/servers/audio/audio_server.cpp#L380-L417
[P2D]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/2d/audio_stream_player_2d.cpp#L62-L195
[P3D]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/3d/audio_stream_player_3d.cpp#L153-L163
[L2D]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/2d/audio_listener_2d.cpp#L66-L72
[L3D]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/3d/audio_listener_3d.cpp#L82-L89
[SYNC]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/modules/interactive_music/audio_stream_synchronized.cpp#L216-L256
[INTER]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/modules/interactive_music/audio_stream_interactive.cpp#L913-L924
[RND]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/resources/audio/audio_stream_randomizer.cpp#L332-L349
[MIX]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/scene/animation/animation_mixer.cpp#L1772-L1800
[DUMMY]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/servers/audio/audio_driver_dummy.cpp#L56-L74
[XML]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/doc/classes/AudioServer.xml#L428-L431
[JS]: https://github.com/godotengine/godot/blob/1d0a6fe97e8e19781f4915dafa6f745f795ce73e/platform/web/js/libs/library_godot_audio.js#L443-L477
