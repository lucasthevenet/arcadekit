# Whether the player is at the page

Status: **proposed.** This is C25 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). A prototype of all of it ran, and nothing of it is on `main`. "Today" below is 821b08b.

## In short

1. Two readings, as the issue asks: `Browser.visible` and `Browser.focused`.
2. One signal, `Browser.away`, for a pause menu. The issue does not ask for it.
3. A page that gets hidden runs **two last ticks**. Today it runs none, so no reading could ever be false for another tab.
4. `story.show("hidden")` does the same in a test without a browser.
5. arcadekit pauses nothing by itself. The game says what leaving means.

## The cause

`document.hidden` is easy to read, but no node is there to read it. `Browser.drive` runs no tick in a hidden page, and in the next tick the player is back. Measured in Chromium 159 with real tabs and windows:

| What the player does | What the browser says | Ticks today |
| --- | --- | --- |
| Goes to another tab | `blur` and `visibilitychange`, a few ms apart, in either order | None until they are back |
| Goes to another window, with the page in view | `blur`, and `hasFocus()` is false | Go on |
| Clicks into a frame of the page | `blur`, but `hasFocus()` stays true | Go on |

So two bare readings work for another window and silently fail for another tab. An early prototype was run without the last ticks. No menu opened, and 0.7 seconds after the return the match had run on by 40 ticks.

A room is worse. `frozen` is asked before a tick, so a page that stops first asks the room for nothing while the others play on.

Feral Frets works around this with a service of its own, listeners for both events, a state that keeps the news until the next tick, and a second layer for tests.

## The shape

```ts
// arcadekit/browser, beside Browser.screen and Browser.pointer

/** Whether the player can see the page: no other tab is in front of it, and its window is not minimized. */
export const visible: Node.Reading<boolean>

/** Whether what the player types goes to the page. It is false while the page is hidden, too. */
export const focused: Node.Reading<boolean>

/** The player turns away: the page loses the focus, or is hidden. Connect to it to open a pause menu. */
export const away: Node.Heard<void>

// arcadekit/testing, on what Story.run gives

/** Put the page where the player has it: in front, behind another window, or behind another tab. */
readonly show: (as: "focused" | "visible" | "hidden") => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
```

`away` is a plain signal and no Effect. So `if (yield* Browser.away)`, which would always be true, does not compile.

One small class of the page holds everything:

```ts
type Standing = "focused" | "visible" | "hidden"           // what is hidden never has the focus
const rank = { hidden: 0, visible: 1, focused: 2 }

notice() {                                                 // on blur, focus and visibilitychange
  const before = this.latest
  this.latest = this.ask()                                 // document.hidden, then document.hasFocus()
  if (rank[this.latest] < rank[before]) this.left = true
}
begin() {                                                  // first in every beat, before `frozen` is asked
  this.notice()
  this.now = this.latest                                   // what both readings answer from
  if (!this.left) return Effect.void
  this.left = false
  return this.away.tell(undefined)
}
```

| State | Owner | Written |
| --- | --- | --- |
| Where the page is in this tick | `Attention` of the page | Once, when the tick begins |
| Whether the player has left since the last tick | `Attention` of the page | By the events. Cleared when `away` is told |
| Whether a hidden page had its last ticks | `Browser.drive` | When it is hidden, and with the next frame |
| Whether the game is paused | The game | By the game |

Four choices make it right, and each has a test that fails without it:

- **Two last ticks and not one.** The nodes run after the matches. A game that asks `visible` in `Node.process` and sets a state is heard by `frozen` one tick later. With one last tick the room of such a game plays on, and nobody notices before it is online.
- **`away` is told before the matches run.** So a match that a menu freezes does not play the tick that heard of it.
- **The signal remembers and the readings do not.** `away` also comes for a window that was in front between two ticks, and for a browser that stops the page before its last ticks. If the readings remembered too, a tap that brings the focus back and presses "Go on" would find the page still unfocused.
- **Hiding tells `away` again.** Someone goes on with a gamepad while another window has the focus, and then opens another tab. The focus was gone already, but this is a new leave.

## What a game writes

A pause menu that opens when the player leaves, and stays until they close it. Only `Play` listens, so it opens once:

```ts
const phase = yield* Mode.make<{ Play: void; Pause: void }>()("Phase", "Play", phase => ({
  Play: Effect.gen(function*() {
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => phase.go("Pause"))
    yield* Node.connect(Browser.away, () => phase.go("Pause"))
  }),
  Pause: Node.connect(Seat.anyone.pressed(Pad.Confirm), () => phase.go("Play"))
}))
yield* Session.add("Match", RaceGame, { frozen: Effect.map(phase.now, now => now === "Pause") })
```

With a group of menus, as in [the page guide](../../apps/docs/src/content/docs/guides/page.md#pause-a-match), the handler asks first whether one is open.

| A game wants | It writes |
| --- | --- |
| A match that stands still while they are away, and goes on by itself | `frozen: Effect.map(Browser.focused, on => !on)` |
| A room that pauses for the menu | The menu above, with `at: Session.room("race")` |
| A room that pauses only for another tab | `frozen: Effect.map(Browser.visible, on => !on)` |
| To save as they leave | `Node.connect(Browser.away, () => save)`, with a store that writes at once |
| Silence while they are away | `Audio.mix(Audio.master, { gain: Effect.map(Browser.focused, on => on ? 1 : 0) })` |

A room needs `pause: { seconds }`, as today. Each pause uses the time of the player, so `visible` suits a room better than `focused`.

## How it behaves

| What happens | `visible` / `focused` | `away` | A match with the menu |
| --- | --- | --- | --- |
| Another tab in front | false / false, in the two last ticks | Yes | Stands at once |
| Back to the tab | true / true in the first tick | No | Stands until they close the menu |
| Another window in front | true / false | Yes | Stands at once |
| Another window, then another tab | true / false, then false / false | Twice | One menu |
| Focus into a frame of the page | true / true | No | Goes on |
| Opened in a background tab | false / false in its one tick | No | Starts when they come |
| In a frame of another page, before the first click | true / false | No | Goes on |
| A host that gives no last ticks | true / true when back | Yes, in the first tick back | Stands at once |
| The clock of the development tools stopped meanwhile | As it is now | Yes, in the first tick after | Stands at once |

- **A game cannot ask**, because its machines would not agree. It throws "only a page can do this", as `Browser.screen` does. Replays, checkpoints and rollback do not change.
- **A match without `frozen`** plays two ticks more as its page is hidden, and then stands still as today.
- **Held keys** are let go in the same event, as today.

## How an author tests it

```ts
const story = yield* Story.run(RunView)
yield* story.show("hidden")            // runs the two last ticks
yield* story.show("focused")
yield* story.tick(60)
expect(yield* story.read(run => run.phase)).toBe("Pause")
```

A story has the focus until a test says otherwise. `story.tick` dies while the page is hidden, because no browser would run that tick. Playwright says that every page has the focus, so a browser test has to replace `document.hasFocus`.

## Limits

- **Safari, Firefox, phones and minimizing are not measured.** A browser that stops the page before its last ticks still tells `away` when the player is back. But a room is then asked only at that moment.
- **A gamepad can close the menu as it opens.** This needs a press of "Go on" in the very tick that hears `away`. The page drops keys when it loses the focus, but reads a gamepad again in each tick.
- **`focused` is false in an embedded game** until the first click. `frozen` by `focused` holds such a game, so use the menu there.
- **Browser tools and dialogs** may take the focus too, and then `away` is told. Which ones do was not measured.
- **A host that ticks `Browser.attach` by hand** has to run the last ticks itself. `Browser.drive` does it.

## Which files change

| File in `packages/arcadekit` | Change |
| --- | --- |
| `src/internal/page/attention.ts` | New, 38 lines |
| `src/internal/page/page.ts`, `src/internal/node/tree.ts` | A page has an `Attention`, and a beat begins with it |
| `src/browser/Browser.ts` | The three names, the listeners, and the last ticks in `drive` |
| `src/testing/Story.ts` | `show` |
| Tests, `scripts/sabotage-local.ts`, a changeset, the skill, and the guides for the page, rooms, sound and tests | To write. The prototype has 16 tests and a script for real tabs |

## How it was chosen

Three designs were made apart from each other, each with a prototype. All three came to the two readings and the two last ticks. A judge scored them and ran six sequences of events through each. The judge was not from another vendor, because none was set up here.

| Design | What it did | Verdict |
| --- | --- | --- |
| B | The readings, `away` as a plain signal, and `story.show` | **The base.** It never missed a hidden tab and has the cleanest loop. But it played one tick more, and missed a window between two ticks |
| C | The same with the signal `focusLost`, which only the loss of the focus tells | From it come telling before the matches, and one value of three words. It missed the player who went on with a gamepad, and left a listener behind in each frame |
| A | Only the readings, false for all the time since the tick before | From it comes the memory between ticks, for the signal alone. Its menu opened again in every tick without the focus, and under a tap on "Go on" |

Also not taken:

- **Only the two readings.** A menu that asks `focused` in each tick cannot be closed with a gamepad, and opens on load in every embedded game.
- **One reading with three values.** Each use compares it with one word, and `!== "visible"` is an easy mistake.
- **A pause by default, or `frozen: "away"`.** It cannot open a menu, and it would spend the pause time of a player unasked.
- **`away` for a page that opens in a background tab.** The judge asked for it. But that player is arriving, and a pause menu would be the first thing they see.
- **`focused` false while a frame of the page has the focus.** The inspector of arcadekit is such a frame, so a click in it would pause the game.

## What was checked

On the merged prototype, except where it says otherwise:

- **Real Chromium 159 with a window**, over raw CDP, in one run: another tab, another window, focus in a frame of the page, a background tab, a host without last ticks, and the stopped clock all behaved as in the table. A save to `localStorage` was there after the tab was closed. A real `Room` over a WebSocket stood at the same tick 0.8 and 2.3 seconds after its player had gone to another tab, and ran on after they closed the menu.
- **16 new tests without a browser**, three of them in a room. Five changes that each break one part make one to five of them fail. The row with another window and then another tab ran only here.
- **The embedded row** ran in real Chromium on the prototype of C, and not on the merged one.
- **The rest of the suite:** 1393 unit tests of core and the development tools, the 16 among them, 66 browser tests of input, ticks, the screen and sound, and 3 e2e tests, one with a hidden page in a room. All of them pass, and the types are clean.
- **Not run:** the rest of the browser and e2e tests, the sabotage rules, the docs build, a real gamepad, and other browsers.

## To decide

1. **Two last ticks for every page**, also one that never asks. It is the part that makes C25 work, and it changes what "a hidden page stops the clock" means.
2. **The third name.** Without `away` each game keeps the last answer in a state and compares, and each has to find the gamepad and the embedded page by itself.
