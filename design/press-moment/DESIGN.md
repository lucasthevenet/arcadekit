# A press says how long ago it was

Status: **a design to decide on, with a prototype that ran.** This is C20 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). [`prototype.patch`](prototype.patch) applies to f245b2fc with `git apply`. "Today" below is that commit.

## In short

1. Every press says when it was. `Input.pressed` brings `{ ago }`, the seconds from the press to the end of this tick. A key presses when it goes down, and a click when the finger lifts.
2. `ago` can be below 0. The issue asks for the share of the tick, from 0 to 1, and that cannot say it. On common displays 15 to 69 % of all presses fall after the end of the tick that hears them.
3. The frame carries it. So replays, rollback and rooms have it, and no checkpoint changes.
4. A room that hears the press late, or a client that skips a tick, corrects `ago`. The moment stays the same.
5. There is no option to turn on. It costs about 1 µs of the 16,667 µs in a tick at most, and up to 17 characters for each press.
6. A handler that does not ask for `ago` works as before.

How far off the moment is that a game reads, in ms. Each row is a minute with about 400 presses at 60 ticks a second:

| Display | Today, the end of the tick | With `ago` | Presses after the end of their tick |
| --- | --- | --- | --- |
| 30 Hz | −33.1 to 16.7 | −0.07 to 0.07 | 69 % |
| 59.94 Hz | −15.4 to 15.9 | −0.07 to 0.07 | 46 % |
| 60 Hz | −16.7 to 16.6 | −0.07 to 0.07 | 30 % |
| 144 Hz | −5.4 to 16.0 | −0.07 to 0.07 | 19 % |
| 60 Hz, 2 % of frames 50 ms late | −56.4 to 16.6 | −0.07 to 0.07 | 34 % |

## Why a press can be after its tick

A display never keeps step with the ticks. A frame of the display runs the ticks that were due by then, and all input since the last frame goes into the first of them. At 30 Hz a frame runs two ticks, and a press during the second one is heard in the first.

To wait for the right tick would delay those presses by a tick. So the press stays where it is heard today, and says when it was.

## What others do

| Engine | When an input was | Other times that a game gets |
| --- | --- | --- |
| Unity | [`time`](https://docs.unity.com/en-us/com.unity.inputsystem/7.1.0/script-reference/unityengine/inputsystem/lowlevel/inputevent/time) of an event, in **seconds** since the start | |
| Unreal | `GetLastTriggeredWorldTime()` of an [action](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Plugins/EnhancedInput/FInputActionInstance), a time of the world and not a count of ticks | `GetElapsedTime()` |
| Godot | Nothing. [Proposal 552](https://github.com/godotengine/godot-proposals/issues/552) asks for it | `delta` in [**seconds**](https://docs.godotengine.org/en/stable/tutorials/scripting/idle_and_physics_processing.html), also in the physics tick |
| Counter-Strike 2 | A share of the tick, from 0 to 1. I found this only in posts of third parties | |

Godot has fixed ticks too, 60 [physics ticks](https://docs.godotengine.org/en/stable/classes/class_engine.html) a second by default. Its scripts still get `delta` in seconds. The one number that it gives as a share of a tick is `get_physics_interpolation_fraction()`, which is for drawing between two ticks.

So **a game reads seconds** here as well. We differ in where they count from. A time since the start of the machine or the program means nothing in a replay or on another machine, so `ago` counts from the tick that hears the press. The frame has it in ticks, and a handler never sees those.

## The API

```ts
Input.pressed(Frets.Green)             // hears { ago }, where it hears nothing today
Player.anyone.pressed(Frets.Green)     // hears { by, ago }, and so does Seat.anyone
```

A button is declared as before.

A view chooses which moment is the press:

```ts
h.button.attrs(h.hold(Frets.Green))    // when the finger goes down
h.button.on("click", Frets.Green)      // when the finger lifts
```

Both say when that was. So does an `Input.press` that the click runs, and a drawn `UI.Button`. That one acts when the finger lifts, or when the key of `Keys.Accept` goes down.

For hosts and tests:

```ts
Tick.driver(clock).advance(now).due    // when the first of these steps was due
handle.tickAt(due)                     // `tick` for a host with a clock. Browser.drive calls it
receiver.key(code, down, time)         // `Pointer` and `GamepadState` can have a time too
story.press(seat, Frets.Green, 0.004)  // 4 ms before the end of the tick
```

## What the number means

| `ago` | Meaning |
| --- | --- |
| 0.004 | The press was 4 ms before the end of this tick |
| 0 | It was at the end. A press that no device made says so: one of a bot, a repeat, a tool or a timer |
| −0.004 | It was 4 ms after the end, and the display was behind |

- **0 is 0 seconds, and not "unknown".** The game treats such a press as it treats every press today, as if it were at the end of its tick.
- **It is in seconds of the node that hears it**, as `Node.delta` is. In slow motion at half speed the same press is half as long ago. In a node that stands still it is 0.
- **It is right to 0.07 ms at 60 ticks a second.** The frame holds whole 128ths of a tick.
- **A device says 8 ticks at most**, to either side. That covers each press of a page that drops no tick. A press further into a long stall is cut there. A room adds the ticks that it was late.
- **The picture is one tick behind the match**, because it blends the last two ticks. A game that judges what the player saw takes one more `Node.delta` off.

## What a game writes

The judging of Feral Frets:

```ts
yield* Node.connect(Input.pressed(Frets.Green), Effect.fnUntraced(function*({ ago }) {
  const now = start + (yield* Node.tick) * (yield* Node.delta)
  // What the player saw is one tick behind.
  yield* judge(lane, now - (yield* Node.delta) - ago - offset)
}))
```

| Feral Frets today, read from its published bundle | With this |
| --- | --- |
| Five axes `LateGreen` to `LateOrange`, without a binding | Gone |
| `Hands`, a node that writes the times into those axes with `Input.map` | Gone |
| `Stopwatch`, which listens for keys and pointers on the window and copies the player's bindings | Only the tap test of the settings still needs it |
| A gamepad counts at the end of its tick | It says when, like a key |

I ran a copy of that judging with a player who is up to 44 ms off. 45 ms is still perfect:

| Display | Perfect today | Perfect with `ago` |
| --- | --- | --- |
| 30 Hz | 348 of 399 | 399 of 399 |
| 60 Hz | 352 of 399 | 399 of 399 |
| 144 Hz | 367 of 398 | 398 of 398 |

## Who owns what

| State | Owner | Written |
| --- | --- | --- |
| When a device was used | The browser, in `Event.timeStamp` and `Gamepad.timestamp` | Never by us |
| When a button first went down since the last tick | The sampler | When it goes down. `sample` empties it |
| When the event was that makes a view or a drawn control do something | The page | For as long as the event is handled |
| When a tick was due | `Tick.driver` | On each displayed frame |
| `ago`, in ticks, and nothing for 0 | The entry of the button in the frame | By `sample`. A client changes it when it skips or doubles a tick, and a room when the press is late |

## How it behaves

- **Several taps in one tick** are one press, as today. The first one says when.
- **A click and a key in one tick** are one press too, and the earlier of the two says when.
- **A late press in a room.** Said for tick 22 and heard in tick 61, it is 39 ticks older. Both name the same moment.
- **A skipped or doubled tick.** An online client does this to keep pace with its room. The picture then stands still or goes twice as fast, and `ago` follows what the player saw.
- **Rollback.** Nobody guesses a press, so nobody guesses `ago`.
- **Gamepads.** A gamepad tells nobody of a press. While one is connected, the page looks every 4 ms, and not only once per displayed frame.
- **Formats.** The wire goes from 14 to 15, because an old peer refuses a frame with a key that it does not know. Recordings stay 12 and checkpoints 7. An old recording says 0. A press of a bot, a tool or a test without a time is written as today.

## What a client that lies can gain

- **By a false `ago`:** 8 ticks, 133 ms at 60 Hz. The room cuts the rest.
- **By holding a frame back:** much more. A room takes a press up to 600 ticks late, and `ago` then says that it was long ago. In a test a press that was held back for 290 ticks, with a false `ago`, was heard as 298 ticks old.

The library cannot tell this from a bad link, so the game sets the limit. A game in which the first press wins must refuse an `ago` above what a fair link needs. The guide has to say so. For a fixed song there is little to gain, because a program can also press in time.

## Limits

- The press is still heard in the next tick. A note that already counted as missed is for the game to take back.
- A release has no moment of its own. A game that acts when the finger lifts uses a click.
- An `Input.press` that runs later than its click, such as after a sleep, says 0. Nobody pressed at that moment, so the game hears it as today: at the end of the tick, which is up to one tick after the code ran.
- The delay of the speaker is not in here. `offset` and its calibration stay.
- The tap test of Feral Frets compares a press with the clock of the sound. It needs the time of the machine, which `ago` leaves out on purpose. A listener in that one screen is enough.
- In a match that a page only shows (`Session.watch`), the distance between the picture and the match changes. The one tick above does not hold there.

## What it costs

Two builds played the same two games, three runs each. A game is one player for 20,000 ticks, which is five and a half minutes. In the first one a device presses 1,671 times, about five a second. In the second one it presses 348 times, about one a second.

| | `main` | With `ago` |
| --- | --- | --- |
| A tick of the first game | 21.5 to 22.1 µs | 22.1 to 23.1 µs |
| A tick of the second game | 20.5 to 20.9 µs | 20.7 to 21.0 µs |
| The recording of the first game | 2,153,395 characters | 2,178,903, which is 1.2 % more |
| The recording of the second game | 2,094,884 characters | 2,100,192, which is 0.3 % more |

A tick lasts 16,667 µs at 60 a second, so at most about 1 µs of it is new. That is close to the noise of the runs.

- **A gamepad.** To look 250 times a second costs 0.4 to 0.5 µs a time in our code, and 0.8 µs in Chromium with no pad connected. That is about 0.3 ms in each second. What Chromium needs with a real pad I could not measure. Without a pad there are no such looks.
- **The network.** A packet gets up to 17 characters longer for each press in it.

## How it was chosen

Three designs were made apart from each other, each with a prototype. All three came to a signed `ago` in the frame. A reviewer that saw none of my scores compared them by running the same tests on all three, and we both picked C.

| Design | Where it differs | Verdict |
| --- | --- | --- |
| C | `ago` in ticks, and an option to turn it on, as in A and B. It follows the pacer, and keeps the clock from before dropped ticks | **The base.** In an unsteady room it was the only one that was right for every press. The other two were wrong for 39 of 352 |
| B | `ago` in seconds, gamepads every 4 ms, a type error for a click | The first two came into C |
| A | `Node.due`, the time of the machine for a tick. It cuts late presses at 16 ticks | Not taken. Judging does not need `Node.due`, and a cut press names a wrong moment |

Where I did not follow the reviewer:

- **Seconds and not ticks.** The reviewer prefers ticks, because `tick - ago` is exact. But the windows of a game are in seconds, as are `Node.delta` and `Node.after`. Unity and Godot give seconds too. All machines still compute the same bits.
- **No `Node.due`.** The reviewer would keep it for the tap test, and calls it the first thing to cut.

Two faults came up as I joined the designs. C looked at gamepads once per displayed frame, so a stick that never rests put presses up to 16 ms off. And its cut at 5 ticks was too low, because a browser can tell of a press only after the frame that ends a stall.

Two things of the first version are gone:

- **An option, `Input.button({ timed: true })`.** The issue asks for one, and I kept it to spare games that do not need it. The cost above is too small for that. Without the option there are fewer types, and a drawn control can say when its key went down.
- **A type error for a click.** A game may well act when the finger lifts, and the browser knows when that was.

Also not taken:

| | Why |
| --- | --- |
| `Input.ago(action)`, apart from the press | It needs an answer for ticks without a press |
| The moment on the clock of the match, in the frame | A page can hold several matches, and each would need a frame of its own |

## What was checked

All of it ran on the patch as it is here.

- **Displays.** Seven rates from 30 to 144 Hz, and three with late frames, through the real driver, sampler and session. The true moments come from the test.
- **Real events in Chromium**, with frames made late on purpose. Keys, clicks of a mouse and touches on an element are within 0.13 ms of each other. Without `ago` they spread over 21 to 28 ms.
- **Lifts in Chromium**, with a mouse and a finger, each held for a different time. A click, an `Input.press` of a click and a drawn button are within 0.13 ms of when the finger lifted. Without `ago` they spread over 31 to 63 ms.
- **`Keys.Accept`.** A drawn button that Enter uses says when Enter went down.
- **A made-up gamepad in Chromium.** Its presses spread over 3 to 8 ms, with a stick that always moves and with a `timestamp` of 0. With one look per displayed frame it was up to 16 ms.
- **Replay.** 123 presses in 600 ticks give the same checkpoint.
- **Rooms.** 42 predicted presses are the same on both machines. With 68 skipped and 42 doubled ticks, all 420 presses that the room heard are what the player saw.
- **Presses without a time.** 20,000 ticks give the same bytes as `main` in frames, checkpoints and recording.
- **The tests notice.** Thirteen changes that each break one part make a test fail.
- **Everything else.** All 1602 unit tests, the type checks, all 61 e2e tests and the 12 browser files that touch input pass.

Three existing tests changed: the number of the wire, `due` in what the driver returns, and one that looked for the exact text of a press in a packet. No example, adapter or other test needed a change for the new `{ ago }`.

Not checked: a real gamepad, Firefox and Safari, a real network, and Feral Frets itself. The guide and a changeset come with the build. So does an update of 11 sabotage rules, which quote lines that the patch changes. `pnpm run sabotage:check` fails until then.
