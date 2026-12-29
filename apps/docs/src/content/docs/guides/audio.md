---
title: "Play sounds"
topics: [audio]
---

A game announces what happened, and never plays a sound itself. Sound belongs to the [page](/guides/page/), where a node says what is heard as it says what is seen. There are two kinds:

| What you want to hear | Use |
| --- | --- |
| Something that happens: a shot, a click, a finish | `Audio.cue`, which plays a clip each time a signal is told |
| Something that goes on: music, an engine, a voice-over | `Audio.Sound`, a node that is heard while it is there |

This race announces `Boosted` when the player spends a charge and `Finished` when the time is up. Its page has a sound for both, and music.

```ts
import { Effect } from "effect"
import { Input, Message, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

const Pad = Input.actions("Race", { Boost: Input.button() })
class Boosted extends Message.make("Boosted") {}
class Finished extends Message.make("Finished") {}

class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    const charges = yield* Node.state(3), speed = yield* Node.state(10)
    yield* Node.connect(Input.pressed(Pad.Boost), Effect.fn(function*() {
      if ((yield* charges.get) === 0) return
      yield* charges.update(n => n - 1)
      yield* speed.update(speed => speed + 5)
      yield* Node.announce(new Boosted())
    }))
    yield* Node.after("30 seconds", Node.announce(new Finished()))
    return { speed: speed.get }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Boosted, Finished], players: 1 })

const music = Audio.bus("music", { gain: 0.6 })
const effects = Audio.bus("effects", { maxVoices: 12 })

class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    yield* Audio.Sound.add("Music", { clip: Asset.sound("/drive.ogg"), loop: true, bus: music, fade: "1 second" })
    yield* Audio.cue(race.heard(Boosted), Asset.sound("/boost.ogg"), { bus: effects })
    yield* Audio.cue(race.heard(Finished), Asset.sound("/finish.ogg"), { bus: effects, priority: 5 })
  })
}) {}
```

A sound loads its clip by itself. One that cannot be loaded is reported in the log and stays silent, and the page goes on.

## Provide a device

```ts
import { Layer } from "effect"
import { Browser, WebAudio } from "arcadekit/browser"

const PadKeys = Input.bind(Pad, { Boost: [Input.key("Space")] })
const PracticeView = Browser.node(Practice, h => h.main("Listen"))

export const play = (element: HTMLElement) =>
  Effect.scoped(Browser.run(PracticeView, element)).pipe(
    Effect.provide([Input.layer(PadKeys), Layer.provide(WebAudio.layer(), Asset.layer())])
  )
```

If the page loads pictures too, use `Layer.provideMerge` in place of `Layer.provide`, so that both share one store.

A browser keeps the device **locked** until the player clicks, taps or presses a key. The layer unlocks it with the first gesture that the browser accepts, and nobody has to wait for that:

- Time stands still for an `Audio.Sound` until then. Music that a title screen adds is heard from its first sample with the gesture.
- A shot of an `Audio.cue` is on time or not at all. It waits for a fifth of a second, so the click that unlocks the device is heard, and nothing piles up before it.

While the page is hidden the device stands still in the same way, and goes on where it was. `yield* Audio.stats` says whether the device is `"locked"`, `"running"` or `"hidden"`, for a hint that a click turns the sound on.

| Setting of `WebAudio.layer` | Meaning |
| --- | --- |
| `maxVoices` | Sounds at once, 32 by default. See [voices](#when-there-are-more-sounds-than-voices) |
| `unlockOn: element` | Listen to the gestures of this element only, and not of the document |
| `playHidden: true` | Go on while the page is hidden |
| `compressor` | [Evens out](#declare-buses) everything, as the last thing before the speakers |
| `context`, `latencyHint` | Share an `AudioContext`, which its owner closes, or say how the layer makes its own |

Serve the audio files at the paths in `Asset.sound`. Start the page with `Effect.runFork(play(element))` and press Space to boost.

## Play what happens

`Audio.cue(signal, clip, shot)` plays the clip each time the signal is told, for as long as the node is there. Give several clips, and it is another one each time. Give a function, and what was told decides how the shot sounds. It returns nothing for no shot.

```ts
import { Seat } from "arcadekit"

const Menu = Input.actions("Menu", { Open: Input.button() })

class Wall extends Node.Service<Wall>()("Wall", {
  make: Effect.gen(function*() {
    return { hit: yield* Node.signal<number>() }
  })
}) {}

export class WallView extends Node.Service<WallView>()("WallView", {
  make: Effect.fn(function*(wall: Node.Observed<typeof Wall>) {
    yield* Audio.cue(wall.hit.confirmed, [Asset.sound("/hit-1.ogg"), Asset.sound("/hit-2.ogg")],
      force => force > 0.1 ? { gain: force, rate: 0.9 + force / 5, bus: effects } : undefined)
    yield* Audio.cue(Seat.anyone.pressed(Menu.Open), Asset.sound("/click.ogg"))
  })
}) {}
```

A sound cannot be taken back. In an online match a page shows a [prediction](/guides/multiplayer/#show-what-is-confirmed-or-predicted) that can turn out wrong, so a cue takes only signals that are certain:

| Signal | When it is heard |
| --- | --- |
| `race.heard(Finished)` | Once, when every machine agrees on what the game announced |
| `wall.hit.confirmed` | The same, for a signal of the game node that this node follows. `wall.hit` itself does not compile |
| `Seat.anyone.pressed(Menu.Open)` | With the press. Use it for what has to follow the finger |
| A signal of a node of the page | When it is told. A handler of something predicted cannot tell it to a cue |

A shot plays to its end, also when its node is gone by then. So the last word of a node, such as the crash that ends it, is heard too.

## Play what goes on

An `Audio.Sound` starts when its node comes, and fades out when it goes. Give each [mode](/guides/modes/) its own track, and they crossfade:

```ts
import { Mode } from "arcadekit"

const track = (url: string) => ({ clip: Asset.sound(url), loop: true, bus: music, fade: "1 second" }) as const

export class Band extends Node.Service<Band>()("Band", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ Title: void; Race: void }>()("Phase", "Title", () => ({
      Title: Audio.Sound.add("Theme", track("/theme.ogg")),
      Race: Audio.Sound.add("Drive", track("/drive.ogg"))
    }))
    return { race: phase.go("Race") }
  })
}) {}
```

| Prop | Meaning |
| --- | --- |
| `clip` | An `Asset.sound`, or `Audio.stream(url)` for a long track that plays while it loads. Another origin has to allow the request |
| `loop: true` | Start over at the end |
| `playing` | Whether it plays. While it does not, it holds its place |
| `gain` | How loud it is. Linear, and 1 is as it was recorded |
| `rate` | Speed and pitch together, above 0. 2 is an octave higher and twice as fast. A stream keeps its pitch |
| `lowpass` | Cutoff of a low-pass filter in hertz, at least 10. Without it there is no filter |
| `pan` | From -1, which is left, to 1 |
| `from` | [A place](#give-a-sound-a-place) in the plane or in space, in place of `pan` |
| `fade` | How long it takes to come in, to go out and to reach a new `gain` |
| `bus` | [Where it goes](#declare-buses). The master without it |
| `priority` | Who gives way when there are [more sounds than voices](#when-there-are-more-sounds-than-voices) |

`playing`, `gain`, `rate`, `lowpass` and `pan` can be Effects, which are asked on each tick. An engine rises with the speed of the car:

```ts
export class RaceView extends Node.Service<RaceView>()("RaceView", {
  make: Effect.fn(function*(race: Node.Observed<typeof Race>) {
    yield* Audio.Sound.add("Engine", {
      clip: Asset.sound("/engine.ogg"), loop: true, bus: effects,
      rate: Effect.map(race.speed, speed => 0.7 + speed / 50),
      lowpass: Effect.map(race.speed, speed => 400 + speed * 100)
    })
  })
}) {}
```

A step from one tick to the next does not click. For a glide that you decide on, bind a [`Tween`](/guides/timeline/).

`Audio.Sound.add` returns [`position`](#follow-a-song-or-a-voice) and `ended`, a signal for the end of a sound that does not loop. The signal is told as well when the clip cannot be loaded, so nobody waits for good. While the device is locked no sound comes to its end, so count the ticks of a splash screen and not its jingle.

In a node that follows a node of an online match, a sound starts once every machine agrees that the game node is there. A wrong prediction of its end does not interrupt the sound. `playing` and `gain` are asked of the confirmed tick, and the other props of what the player sees.

### Pause with the match

A match that is `frozen` does not hold its sounds, because music may go on behind a menu. Say it with `playing`:

```ts
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.gen(function*() {
    const paused = yield* Node.state(false)
    const race = yield* Session.add("Race", RaceGame, { frozen: paused.get })
    yield* Node.connect(Seat.anyone.pressed(Menu.Open), () => paused.update(paused => !paused))
    yield* Audio.Sound.add("Turbine", {
      clip: Asset.sound("/turbine.ogg"), loop: true, fade: "350 millis",
      playing: Effect.map(paused.get, paused => !paused)
    })
    return { race }
  })
}) {}
```

## Give a sound a place

With `from`, a sound comes from where its node is. Nothing has to move it, and nothing has to move the ears: the [camera](/guides/camera/) hears.

```ts
import { Node3D } from "arcadekit"

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.gen(function*() {
    const place = yield* Node3D.place({ x: 0, y: 0, z: 0 })
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(({ x, ...at }) => ({ ...at, x: x + 12 * dt }))))
  })
}) {}

export class KartView extends Node.Service<KartView>()("KartView", {
  make: Audio.Sound.add("Engine", {
    clip: Asset.sound("/engine.ogg"), loop: true, from: Audio.point3D({ near: 6, far: 150 })
  })
}) {}
```

`Audio.point2D` is the same in the plane. Both work in a shot of a cue too.

| Option | Meaning |
| --- | --- |
| `near` | Up to here all of it is heard, and at twice as far half of it. 200 in the plane and 1 in space by default |
| `far` | From here on it is silent and takes no voice |
| `at` | Where it is, seen from the node |

Without a camera, the middle of the picture hears. To hear from a hero and not from the camera, say `yield* Audio.ears2D` in the node of the hero, or `Audio.ears3D` in space.

A `Node.box` takes it as a part of what the box is: `Node.box("Hero", Effect.andThen(Node2D.place(at), Audio.ears2D), …)`.

## Declare buses

A bus is a constant. Everything that goes through it can be changed together, and goes on to `Audio.master`.

```ts
const hall = Audio.bus("hall", { reverb: { impulse: Asset.sound("/hall.wav") } })
export const voices = Audio.bus("voices", {
  gain: 0.9, compressor: { threshold: -18, ratio: 4 }, sends: [{ to: hall, gain: 0.1 }]
})
```

| Setting | Effect |
| --- | --- |
| `gain: 0.8` | How loud it is while nobody asks for something else. Linear |
| `maxVoices: 12` | How many voices of the device it has at most |
| `lowpass: 4000` | Low-pass filter with its cutoff in hertz |
| `compressor: { threshold, knee, ratio, attack, release }` | Evens out loud and quiet sounds. `{}` takes the defaults of a browser |
| `reverb: { impulse, wet, dry }` | Echo of a place, from a recording of one short bang in it with one, two or four channels. `wet` is the gain of the echo and defaults to 1. `dry` is the gain of the sound itself and defaults to 0, for a bus that others send to |
| `sends: [{ to: hall, gain: 0.3 }]` | Feed another bus as well. Several buses can share a reverb this way |

A sound passes the compressor, the reverb, the gain and then the filter of its bus. Sends come last, so a bus that is quiet or muffled sends less as well. Buses cannot send in a circle, and two buses cannot have the same name.

An impulse loads when the first node uses its bus, and until then there is no echo. A compressor delays its bus by 6 ms, so keep sounds that must stay in step on one bus.

## Change a bus for a while

`Audio.mix` changes a bus for as long as its node is there. A pause menu that muffles the music needs no code for its end:

```ts
export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const muted = yield* Node.state(false)
    yield* Audio.mix(Audio.master, { gain: Effect.map(muted.get, muted => muted ? 0 : 1) })
    const phase = yield* Mode.make<{ Play: void; Pause: void }>()("Phase", "Play", () => ({
      Play: Effect.void,
      Pause: Audio.mix(music, { lowpass: 500, gain: 0.6, fade: "250 millis" })
    }))
    return { mute: muted.update(muted => !muted), pause: phase.go("Pause"), play: phase.go("Play") }
  })
}) {}
```

`gain`, `lowpass` and the gain of `sends` can be Effects. Several mixes of one bus count together: gains multiply, and of the filters and the sends the strongest one counts. So a menu, a volume that the player chose and a voice that ducks the music do not have to know of each other.

For silence while another window has the focus, add `Audio.mix(Audio.master, { gain: Effect.map(Browser.focused, focused => focused ? 1 : 0) })`. [`Browser.focused`](/guides/page/#pause-when-the-player-leaves) is false in a hidden page as well.

## Follow a song or a voice

`position()` of an `Audio.Sound` is the second of its clip that the player hears, with the delay of the speakers taken off. Draw with it, and the picture goes with the sound:

```ts
import { Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

const lines = [{ from: 0, text: "" }, { from: 0.4, text: "Who is there?" }, { from: 2.1, text: "Come in." }]

export class Door extends Node.Service<Door>()("Door", {
  make: Effect.gen(function*() {
    const open = yield* Node.state(false)
    const voice = yield* Audio.Sound.add("Voice", { clip: Asset.sound("/door.ogg") })
    yield* UI.Label.add("Subtitle", { text: Effect.map(voice.position(), at => lines.findLast(({ from }) => from <= at)!.text) })
    yield* Node.process(Effect.flatMap(voice.position(), at => at >= 2.1 ? open.set(true) : Effect.void))
    return { open: open.get }
  })
}) {}
```

Give it the `ago` of [a press](/guides/input/#judge-when-a-button-was-pressed), and it says what the player heard at that moment. Do not subtract `ago` yourself, because that is wrong just after a loop, a new `rate` or a pause:

```ts
const Guitar = Input.actions("Guitar", { Strum: Input.button() })
const notes = [0.5, 1, 1.5, 2]

export class Highway extends Node.Service<Highway>()("Highway", {
  make: Effect.gen(function*() {
    const hits = yield* Node.state(0)
    const song = yield* Audio.Sound.add("Song", { clip: Asset.sound("/song.ogg"), bus: music })
    for (const [i, note] of notes.entries()) {
      yield* Draw2D.Rect.add(`Note${i}`, { x: 0, y: Effect.map(song.position(), at => (at - note) * 400), width: 40, height: 10, fill: "green" })
    }
    yield* Node.connect(Seat.anyone.pressed(Guitar.Strum), ({ ago }) => Effect.flatMap(song.position(ago), at =>
      notes.some(note => Math.abs(note - at) < 0.045) ? hits.update(n => n + 1) : Effect.void))
    return { hits: hits.get }
  })
}) {}
```

| The sound | `position()` |
| --- | --- |
| Loads, waits for the first gesture, or is not heard yet | 0 |
| Is held with `playing`, or its page is hidden | Stands still where the player heard it stop |
| Is silent, or has no voice | Goes on, as the sound does |
| Starts over with `loop` | Goes from 0 to the length of the clip each time |
| Came to its end | The length of the clip |

- **It answers for whoever asks.** In a drawing on a canvas that is the displayed frame, in a handler the end of the tick, in a click of a view the click, and in a view of HTML now.
- **It can go back a little**, when the device loses samples or the player puts on headphones. So compare with `>=`, and do not count frames.
- **A game in a match cannot ask**, because no match knows of sound. Ask on the page, and send what was heard with [a message](/guides/input/#send-what-carries-data).
- **The delay of the screen is not in it**, and some headphones do not tell theirs. Let the players of a rhythm game set an offset, and add it.
- **A stream** is right to a few milliseconds, and a clip to a sample. Just after a start or a pause a stream can be up to 40 ms behind for some frames, so give a rhythm game a clip.

## Keep layers in step

Adaptive music is often a set of loops of one length, which come and go while they play. A few milliseconds between them are audible. `Audio.inStep` gives all sounds below a node one clock:

```ts
const layer = (url: string) => ({ clip: Asset.sound(url), loop: true, bus: music, fade: "700 millis" }) as const

export class Score extends Node.Service<Score>()("Score", {
  make: Effect.gen(function*() {
    const danger = yield* Node.state(false)
    yield* Audio.inStep()
    yield* Audio.Sound.add("Calm", layer("/calm.ogg"))
    yield* Audio.Sound.add("Chase", { ...layer("/chase.ogg"), gain: Effect.map(danger.get, danger => danger ? 1 : 0) })
    return { alarm: danger.set(true) }
  })
}) {}
```

They start on the same sample once all of them are loaded. A layer that comes later, for example with a mode, joins where the others are, and so does one that was silent or had lost its voice. One that cannot be loaded holds up nobody.

`Audio.inStep({ rate })` sets the speed of all layers together, so they have no `rate` of their own. A stream cannot be a layer, because nobody knows exactly where it is.

## When there are more sounds than voices

The device plays 32 sounds at once unless `maxVoices` says otherwise, and a bus can have a limit of its own. When there are more, the ones with the highest `priority` are heard, and of equal ones the newest.

A `Sound` without a voice goes on in silence, and comes back where it would be as soon as there is room. A shot without a voice is over. A sound that is held, has a `gain` of 0 or is beyond its `far` takes no voice.

## Play audio nodes of your own

A synthesiser, a voice chat or a deck that bends the speed of a song is no clip, so it makes Web Audio nodes itself. Connected to `context.destination`, they would miss the gain, the mixes and the effects of every bus. `WebAudio.layer` also provides `WebAudio.Device`, which has the `AudioContext` and a node to connect to instead:

```ts
import { Context } from "effect"

const beeps = Audio.bus("beeps", { gain: 0.5 })

export class Beeper extends Context.Service<Beeper, { readonly beep: (hertz: number) => Effect.Effect<void> }>()("Beeper") {
  static readonly live = Layer.effect(Beeper)(Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device
    const out = yield* input(beeps)
    return {
      beep: hertz => Effect.sync(() => {
        const tone = new OscillatorNode(context, { frequency: hertz })
        tone.connect(out)
        tone.start()
        tone.stop(context.currentTime + 0.1)
      })
    }
  }))
  static readonly silent = Layer.succeed(Beeper)({ beep: () => Effect.void })
}

export const sound = Layer.provideMerge(Beeper.live, Layer.provide(WebAudio.layer(), Asset.layer()))
```

Provide `sound` in place of the device at the entry. Make one `WebAudio.layer` for the page and the services, because a mix does not reach the nodes on another one.

`Audio.silent` has no `WebAudio.Device`, since there are no audio nodes without a browser. So keep such nodes in a service, and give a test its stand-in: `Effect.provide([Audio.silent(), Beeper.silent])`.

Each `input(bus)` is a node of its own, and what you do to it changes nothing for the others on the bus. It fades out in 20 ms with whoever asked for it:

| Where you ask | How long it lasts |
| --- | --- |
| In a `Layer` | As long as the program |
| In the `make` or a handler of a node of the page | As long as that node |
| In `Node.fork` or `Effect.scoped` | As long as that scope |

These nodes differ from an `Audio.Sound` in a few ways:

- **They take no voice.** `maxVoices` and `priority` do not count them, and they have no place. Start them from something certain, such as `race.heard(Finished)` or a press, because no rollback takes them back.
- **Their clock stands still** while the device is locked or the page is hidden. What you start before the first gesture is heard with it, all at once.
- **Stop a source a moment after its node**, with `source.stop(context.currentTime + 0.1)`. One that stops at once clicks.
- **A mono clip is louder** than in an `Audio.Sound`, which plays it at 0.71 on each side.
- **One `NaN` silences a bus with a `lowpass` for good**, and with it all that is heard. An `AudioWorklet` with a bug is enough, so check what yours puts out.

To know what the player hears of them, ask `yield* heard()` of the `Device`. It is a second on the clock of `context`, some 30 to 300 ms behind `context.currentTime`. As [`position`](#follow-a-song-or-a-voice) does, it answers for whoever asks, and `heard(ago)` for a press. In a `Layer` it means now. How late a tap was for a beat is then:

```ts
export const late = (every: number, ago: number) => Effect.gen(function*() {
  const { heard } = yield* WebAudio.Device
  const at = yield* heard(ago)
  return at - Math.round(at / every) * every
})
```

A `compressor` delays its bus by 6 ms for these nodes too. `position` knows of that, and `heard` does not. Leave it off the bus of a song that a player has to hit in time.

## Wait for a clip

Each sound loads what it plays, and a cue loads its clips with its node, so that the first shot is on time. To load a clip on a loading screen, or to do something else when it fails, use `Audio.prepare`. It also works while the device is locked, and keeps the clips for its scope:

```ts
export const ready = Effect.catch(
  Audio.prepare(Asset.sound("/drive.ogg"), Asset.sound("/finish.ogg")),
  error => Effect.logWarning("Playing without music", error)
)
```

## Test what is heard

Provide `Audio.silent` in place of the Web Audio layer. It makes no sound, and its time is that of the ticks of the page. So a test hears the same every time, and needs no browser:

```ts
import { Story } from "arcadekit/testing"

export const boosts = Effect.gen(function*() {
  const heard: string[] = []
  const device = Audio.silent({ trace: event => { if (event._tag === "Start") heard.push(event.url) } })
  yield* Effect.gen(function*() {
    const story = yield* Story.run(PracticeView)
    yield* story.tick()
    yield* story.click(Race, Pad.Boost)
    yield* story.tick()
  }).pipe(Effect.scoped, Effect.provide([device, Input.layer(PadKeys)]))
  return heard // ["/drive.ogg", "/boost.ogg"]
})
```

| Event of the trace | When |
| --- | --- |
| `Start`, with `id`, `url`, `at`, `bus`, `loop`, `offset`, `gain`, `rate` and `look` | A voice starts. `offset` is where in the clip |
| `Gain`, `Rate`, `Look` | It changes. `look` has `near`, `pan` and `lowpass`, as the ears have them |
| `End`, `Stop` | It came to its end, or it was stopped before |
| `Bus`, with `bus`, `gain`, `lowpass`, `sends` and `fade` | A bus sounds different from now on |

Each clip is one second long unless `length` says otherwise. `state` is asked on each tick, so a test can start with a locked device and unlock it. With `latency: "50 millis"` the player hears everything three ticks later, and `position()` says so.

A game, a server and a replay need no device. A sound inside a game does not compile.
