# Your own audio nodes on a bus

Status: **proposed.** This is C24 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). Nothing of it is in the source yet. [`prototype.patch`](prototype.patch) has all of it with its tests, on top of 821b08b.

## In short

`WebAudio.layer` provides one more service, `WebAudio.Device`. It gives a game the `AudioContext` and a node to connect to.

```ts
const { context, input } = yield* WebAudio.Device
source.connect(yield* input(music))   // was: source.connect(context.destination)
```

The issue asks for the `AudioNode` that a bus takes its input from. This gives **a node in front of that one, a new one for each caller**. The node of the bus itself belongs to everybody: on a bus without a compressor or a reverb it is the very gain that `Audio.mix` moves. In the prototype one `disconnect()` on it silenced the bus for all.

## Who needs it

[Feral Frets](https://feral-frets.arcadekit.dev/), read from its published bundle. A `Deck` plays a song with sources of its own, to bend their speed. A `Metronome` plays an oscillator for each beat. Both go to `context.destination`, so no bus reaches them, and the deck has a `volume` of its own.

Both are **services in a Layer and not nodes of a page**. So the API has to work outside of a node too.

## The API

```ts
// arcadekit/browser
export class Device extends Context.Service<Device, {
  /** What every bus is in. Whoever made it closes it, which is the layer unless it was given one. */
  readonly context: AudioContext
  /** A node that plays into a bus. It fades out in 20 ms with the scope, or with the node that asks. */
  readonly input: (bus: Audio.Bus | Audio.Master) => Effect.Effect<AudioNode, never, Scope.Scope>
}>()("arcadekit/WebAudio/Device") {}

// It was Layer<Audio.Mixer, …>. A layer that a game annotates that way still compiles.
export const layer: (settings?: Settings) => Layer.Layer<Audio.Mixer | Device, Audio.AudioError, Asset.Store>
```

Only `src/browser/WebAudio.ts` changes, and one line of TSDoc in `device.ts`. `arcadekit/audio`, `Driver`, `Desk`, `Buses` and `Audio.silent` stay as they are.

## What a game writes

`Speakers`, the service that made the `AudioContext`, goes. So does `Deck.volume`. The whole of it runs in `test/fixtures/audio/frets.ts` of the patch.

```ts
export const music = Audio.bus("music", { gain: 0.8 }), clicks = Audio.bus("clicks")

// Deck, in its Layer. Stems, speed and brake stay as they are.
const { context, input } = yield* WebAudio.Device, out = yield* input(music)
// Metronome, in its Layer. `ticking` asks for a scope and nothing else.
const { context, input } = yield* WebAudio.Device
return { ticking: Effect.gen(function*() { const out = yield* input(clicks) /* … a tone for each beat */ }) }

// The screen. The volume is a mix, as for any other sound.
yield* Audio.mix(music, { gain: volume.get })
yield* Node.fork(metronome.ticking)
```

A test provides the stand-ins that the game has already: `[Audio.silent({ trace }), Deck.silent, Metronome.silent]`. The trace now shows the volume of the music, because it is a mix.

## How it behaves

| | |
| --- | --- |
| **Lifetime** | That of the scope. In a Layer that is the program, and in `Node.fork` the node |
| **In `make` or a handler** | It ends with the node. The only scope there is that of the whole page, so without this rule a tone played on after its mode was left |
| **The end** | A fade of 20 ms. While the device stands still there is none, because it would be heard later |
| **A bus that nobody has used** | It counts as used from the call on. Its echo loads, its sends open, it is in `Audio.stats`, and a second bus of its name is refused |
| **`Audio.master`** | Allowed. It gets the mixes of the master and the compressor of the layer |
| **Lock and hidden page** | The clock of `context` stands still, and the nodes with it. What was started before the first gesture is heard with it, all at once |
| **`Audio.silent`** | It has no `Device`, so a test that forgets the stand-in of a service does not compile |
| **In a game, or in a node made for a guess** | Refused when it runs, with the messages that `Audio.mix` has |

Not covered: `maxVoices`, `priority`, a place, `inStep` and rollback. Such a sound takes no voice and never gives way. A game starts it from `.confirmed`, `match.heard` or a press. Where a sound is as it is heard is C22. It can join `Device` or `Audio.stats` without a change here.

`design/audio/DESIGN.md` dropped "sound without a page", because nobody could say whose sound it is. Here the scope says it. Clips still need a node.

## What was measured

Chromium 159, headless, recorded sample by sample.

- **Gain, mixes, filter, sends and echo** of a bus all reach a node of the game.
- **The end of one** leaves every sample of an `Audio.Sound` on the same bus as it was.
- **Two channels, always.** A mono source behind a filter clicked when a stereo sound came or went on the bus, by up to 0.9999 of full scale. So an input has two channels, whatever goes in.

All 13 new tests pass, and so do the audio tests from before. Each of these changes to the prototype makes at least one fail: the node of the bus itself, no fade, no fixed channels, no rule for `make`, a rule for `make` without handlers, no check for a guess.

```bash
git checkout -b own-nodes 821b08b && git apply design/audio-own-nodes/prototype.patch && pnpm install && pnpm run build && pnpm exec vitest run --project 'browser*' packages/arcadekit/test/browser/audio-own.test.ts
```

## Weak points

1. **One `NaN` silences a bus with a low-pass for good**, and with it all that is heard. A filter never forgets it. A worklet with a bug is enough. Without a filter the bus recovers, also with a compressor or an echo. The guide should say so. To prevent it takes a worklet of ours.
2. **A source that stops at once clicks.** The game has to stop it a moment after the fade, with `stop(context.currentTime + 0.1)`. The TSDoc says so.
3. **The same clip is louder.** A mono clip is heard at 0.707 on each side in an `Audio.Sound`, and at 1 here, as at `context.destination`.
4. **A compressor delays its bus by 6 ms**, as the guide says for sounds. A rhythm game should leave it off the bus of its song.
5. **`WebAudio.layer()` twice is two devices.** Then a mix of the page does not reach the deck. The entry has to share one, and nothing warns.
6. **Only Chromium was heard**, without a speaker. Safari, Firefox, a microphone, a video and a worklet did not run.

## Rejected

| Shape | Why not |
| --- | --- |
| The node of the bus itself, as the issue says | See above. Nothing would end it either |
| `WebAudio.destination(bus)`, a function that asks for `Device` | It needs three names. A method such as `ticking` would ask for `Device` too, or provide it by hand |
| `Audio.input(bus)` that needs the `Mixer` | `Audio.silent` has one too. So a test compiles, and then fails or finds nothing |
| `Audio.connect(bus, context => node)`, skipped when silent | `Deck` needs its nodes later, in `brake` and `follow` |
| A `Sound` with a node in place of its clip | The deck has no page. `loop`, `rate` and a voice that can be taken away mean nothing for a microphone. It can come later, on top of `input` |
| To refuse it in `make` | `Audio.mix` works there, and a beep on a press is made in a handler |

## To build it

1. Apply the patch.
2. Add "Play audio nodes of your own" to `guides/audio.md`, with weak points 1 to 4.
3. Add a line to `skills/arcadekit/references/browser.md`, a changeset, and a sentence in section 7 of `design/audio/DESIGN.md`.
