# A sound says where it is as it is heard

Status: **proposed.** This is C22 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). A prototype gave the numbers here, and it is not part of this change. "Today" below is fe83f91e.

## In short

1. A `Sound` says where it is. `song.position()` is the second of the clip that the player hears, with the delay of the speaker taken off.
2. It answers for the moment that asks. In a drawing that is the displayed frame, and in a handler the end of the tick.
3. It takes the `ago` of a press. `song.position(ago)` is what the player heard when the key went down.
4. A game with [audio nodes of its own](../audio-own-nodes/DESIGN.md) asks the device. `WebAudio.Device` gets `heard(ago)`, the second of its `context`.
5. It is always a number. Before the first sample it is 0, and it stands still while the sound does.
6. There is no option to turn on, and no frame, checkpoint or packet changes.

How far off a page is, in ms, at 60 frames a second in Chromium:

| | Lowest / median / highest |
| --- | --- |
| `context.currentTime`, which is all a game has today, ahead of what is heard | 32 / 38 / 45 |
| How unevenly `currentTime` goes from frame to frame | −6.6 / 0 / 7.4 |
| How unevenly `heard()` goes | −0.09 / 0 / 0.08 |
| `position()` against the sample that the device played | −0.01 / 0 / 0.01 |
| A press judged at the end of its tick | −17.5 / −10.8 / −1.4 |
| A press judged with `ago` | −0.09 / 0 / 0.10 |

"Heard" is what the browser says of its speaker. Nobody has put a microphone in front of one.

## The API

```ts
// arcadekit/audio, what Audio.Sound.add gives
{
  readonly ended: Node.Heard<void>
  /** Where it is in its clip as the player hears it, in seconds. */
  readonly position: (ago?: number) => Node.Reading<number>
}

// arcadekit/browser, WebAudio.Device, beside `context` and `input`
/** Which second of `context` the player hears. */
readonly heard: (ago?: number) => Effect.Effect<number>

// Audio.silent
/** How much later something is heard than it is played. 0 by default. */
readonly latency?: Duration.Input
```

Both answer for the same moment:

| Who asks | The moment |
| --- | --- |
| A drawing, or `Node.frame` | The displayed frame |
| A handler or `Node.process` | The end of the tick |
| A click in a view | The click |
| Anybody else, such as a fiber of `Node.fork` or a service in a Layer | Now |

`ago` counts back from that moment, in seconds of the node that asks. That is the `ago` of [a press](../press-moment/DESIGN.md), so a handler passes it on as it came. For a node in slow motion at half speed, the same `ago` is twice as long for the player, and the answer goes by that.

## What a game writes

**A rhythm game whose song leads.** The notes move with the song, and a press is judged by what was heard:

```ts
const song = yield* Audio.Sound.add("Song", { clip })
yield* Draw2D.Rect.add("Note", { y: Effect.map(song.position(), at => (at - note) * 400), x: 0, width: 40, height: 10, fill: "green" })
yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.flatMap(song.position(ago), judge))
```

**The same with a match that counts.** No match knows of sound, so the page tells it what was heard:

```ts
yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) =>
  Effect.flatMap(song.position(ago), at => Seat.of(Seat.first).tell(new Strum({ at }))))
```

The match gets a message like any other, so replays and rooms have it. A player can lie in it, as with every message.

**A cutscene that a voice leads**, with a subtitle and a door that opens at a word:

```ts
const line = Effect.map(voice.position(), at => lines.findLast(({ from }) => from <= at)!.text)
yield* UI.Label.add("Subtitle", { text: line })
yield* Node.process(Effect.flatMap(voice.position(), at => at >= 1.5 ? open.set(true) : Effect.void))
```

**Lip sync.** `mouth` is what a tool took from the recording, 50 times a second:

```ts
height: Effect.map(voice.position(), at => 2 + 20 * (mouth[Math.floor(at * 50)] ?? 0))
```

**Feral Frets**, read from its published bundle. Its match leads, and a `Deck` with nodes of its own follows:

```ts
const { context, input, heard } = yield* WebAudio.Device
follow: second => Effect.map(heard(), now => { const off = second - songAt(now) /* seek when far, bend when near */ })
// What the player sees is one tick behind the match, and so is what they hear.
yield* Node.process(Effect.flatMap(Effect.zip(second, Node.delta), ([second, dt]) => deck.follow(second - dt)))
```

| Feral Frets today | With this |
| --- | --- |
| A filter of its own over `getOutputTimestamp()` | `heard()` |
| A tap test that compares `event.timeStamp` with the clock of the sound | `heard(ago)` in the handler of a button, with the bindings that the player has |

## How it behaves

| The sound | `position()` |
| --- | --- |
| Loads, or its device is locked | 0 |
| Has started, and nothing is heard yet | 0 |
| Plays, at any `rate` | What is heard. A new `rate` counts from when it is heard |
| `playing: false` | Goes on for the delay of the speaker, then stands still. A `fade` does not move it |
| Is silent, too far away or without a voice | Goes on, as the sound does |
| Loops | From 0 to the length of the clip, again and again |
| Came to its end | The length. `ended` comes when the device has the last sample, so one delay of the speaker earlier |
| Could not be loaded | 0, and `ended` is told |
| Is in step with others | Where all of them are, also for one that does not play |
| Is a stream | The same, a little less exact. See below |
| Goes through a compressor | 6 ms less for each one, because a compressor delays its sound by that |
| Is on a page that is hidden, or a call takes the device | Stands still, and goes on from there |
| Is of a node that is gone | Stands still |
| Is in a view of a match | It is not predicted, as no sound is. When a wrong guess makes the view again, it is where it would have been |

- **It can go back.** A device can lose samples, and a player can put on headphones. Then what is heard is further back, and so is this. So a game compares with `<=` and does not count frames.
- **A match does not keep the time of a song.** A page that drops ticks goes on behind its song. So either the song leads, or a deck follows the match.

## Who owns what

| State | Owner | Written |
| --- | --- | --- |
| Which second of the device is heard | `Ear`, new, one for each device | On each tick, and once for each frame that asks |
| Where a clip was in the last 2 s | The `Cursor` of a sound, or of its `Audio.inStep` | At a start, a hold and a new `rate` |
| Which moment is meant | The page | By the host, for as long as a tick, a drawing or a click runs |

`position` keeps nothing. It asks the page for the moment, the device for the second that is heard then, and the cursor where the clip was in that second.

**`Ear`** keeps the last nine stamps of `getOutputTimestamp()` and takes the middle one. One wrong stamp does not move it, and a loss that stays gets through within five frames. A browser without stamps gets the lowest of nine `currentTime` less `outputLatency`. Its median error against the stamps was up to 1 ms in four runs of 20 s. With the newest `currentTime` it was 4 to 9 ms.

**`Cursor`** has to remember. What is heard is some 40 ms old, and a press up to 8 ticks older. Today a cursor knows only its last start, hold or `rate`, so it is wrong just after each of them.

## Why `position(ago)` and not a sum

A game could take `position()` and subtract `ago * rate`. That is right while nothing changes, and wrong just after something did. A press 30 ms before the end of its tick:

| | `position(ago)` | The sum |
| --- | --- | --- |
| A loop has just started over, at 1 s | 0.987 | −0.013 |
| The speed has just doubled | 0.487 | 0.473 |
| The sound was just held | 0.487 | 0.470 |

A window for "perfect" is 45 ms in Feral Frets, so 13 to 17 ms of it would be gone.

## What a test writes

```ts
Audio.silent({ length: "3 minutes", latency: "50 millis" })
yield* story.tick(31)
yield* story.press(0, Frets.Green, 0.004)
```

The time of `Audio.silent` is that of the ticks, so each place is one exact number. With this `latency` a sound is heard three ticks after it is played. A deck of a game keeps its stand-in, because `Audio.silent` has no `Device`.

## What others do

A game in Godot [puts it together](https://docs.godotengine.org/en/stable/tutorials/audio/sync_with_audio.html) from three numbers: `get_playback_position() + get_time_since_last_mix() - get_output_latency()`. Its guide says that the result may be jittery, and tells the game to discard a value below the last one. A browser has `getOutputTimestamp()`, which knows of no clip. Here a game reads one number, and nothing is left for it to smooth.

## Limits

- **The delay of the screen is not in here.** A frame is seen some time after it is drawn, and no browser says how long. A rhythm game keeps its `offset` and its calibration for that.
- **It is as right as the browser is.** Headphones that lie about their delay make it wrong by as much.
- **A stream is less exact.** In five runs single frames were up to 9 ms off, and 98 of 100 were within 3 ms. An `<audio>` element says where it is only now and then.
- **A pause can put it off.** Chromium sometimes loses up to 9 ms of a clip when it stops for a hidden page. One prototype met this in 3 of 60 pauses. The clip is then late for good, and `position` does not know. That fault is there today, and it needs a change of its own.
- **The first tenth of a second** of a new device is less sure, because the browser has no stamps yet. One prototype saw 10 to 47 ms there.
- **It moves nothing.** To start in the middle is I29. That moves the `Cursor`, so `position` follows without a change.
- **A shot of an `Audio.cue` has no position.** It gives no `Sound` to ask.

## Rejected

| Shape | Why not |
| --- | --- |
| `position` as a plain reading, and the game subtracts `ago` | Wrong after each change, as shown above |
| `at`, and `before(ago)` for a press | Two names for one question |
| `Device.heard(performanceMs)` | The game has to know when its frame is shown, and has to listen for keys itself. In a page the moment is known |
| A latency in `Audio.stats` | The game would do all of the work above |
| `song.reached(3.2)`, or `song.beat` | Each is a line on top of `position`. A signal would come with a tick, and so up to one tick late |
| Nothing before the first sample, or a number below 0 | Every drawing would have to handle it |
| Blended from the last two ticks, as `Node.between` does | One tick behind what is heard |

## How it was chosen

Three designs were made apart from each other, each with a prototype. I then ran one test on all three, against the samples that the device really played:

| Off by, in ms | A | B | C |
| --- | --- | --- | --- |
| A clip | 0.01 | 0.01 | 0.01 |
| Through a compressor | 6.00 | 0.03 | 6.00 |
| At six speeds | 3.85 | 0.07 | 3.84 |
| A stream | 2.8 | 1.7 | 20.3 |

| Design | Where it differs | Verdict |
| --- | --- | --- |
| B | `position(ago)` and `heard(ago)` | **The base.** One way to ask, and the closest one in all four rows |
| A | `at`, and the game subtracts `ago * rate` | Its answer for a browser without stamps is in |
| C | `at` and `before(ago)`, and `heard(performanceMs)` | Its test of a wrong guess is in |

I left out a crossfade of B, which tried to hide the loss after a pause. It is a repair of another fault, and it added state to every voice.

No second reviewer compared the designs, so the choice rests on this test and on my reading.

## How to build it

Each step ends with tests that pass.

1. **Fix the late `rate`.** This is a fault of today, and `position` shows it. A new `rate` is told to the browser for the first sample of a block, and a rounding error can move it into the next block. That happened in 274 of 3,993 changes at 44.1 kHz and in 242 of 3,993 at 48 kHz. The clip is then off by up to 4 ms for good. Half a sample earlier it happened in none. It is one line in `WebAudio.ts`.
2. **The moment.** The page says which one is meant, and `Browser.attach` tells it what is drawn.
3. **The `Cursor` remembers** 2 s.
4. **`Sound.position` and the `latency` of `Audio.silent`.** All of the table of states can be tested here, without a browser.
5. **`Ear`, the compressor and `Device.heard`** in `WebAudio.ts`, with the test against the played samples.
6. **[The guide](../../apps/docs/src/content/docs/guides/audio.md)**, with the rhythm game, the cutscene and the face.

The prototype adds 203 lines to 9 files of `src` and removes 29. `ear.ts` is new and has 45.

## What was checked

All of this ran on the prototype, in headless Chromium.

- **Against the played samples.** A recorder in the device wrote down what it got, and the clip was noise, so each sample says where it is from. A clip was within 0.01 ms, one through a compressor within 0.03 ms, and one at six speeds within 0.09 ms.
- **A press and a click.** In two runs, presses of a key were within 0.13 ms of their own events, and clicks in a view within 0.08 ms. A tap test like that of Feral Frets was within 0.10 ms of the recorded click.
- **A deck that follows a match.** In 13 runs of 5 s its median error was below 0.5 ms, and the highest was 20 ms. Six of the runs wrote down the clocks of the match, the device and `heard()`. In three of them the device lost 10 ms at once, one time or two. `heard` followed each loss, and the deck needed about a second to catch up with 10 ms. In two others the deck was 6 to 9 ms off at the start. I did not find out why. The first tenth of a second above may be the reason.
- **Around a pause and a hold.** In one run of two a clip was up to 2.9 ms off around a pause, and in the other 0.01 ms. A held stream stands still from the moment that its hold is heard.
- **The states in the table**, on `Audio.silent`, with a wrong guess and with slow motion among them. All 126 audio tests of the unit project pass, and so do the 46 in the browser.

Not checked: a real speaker, Bluetooth, Safari, Firefox, a display that is not at 60 Hz, and Feral Frets itself.
