# Input: one owner for a pointer, one place for each fact

Status: **a proposal, waiting for approval.** Nothing in it is implemented. It builds on [#964](https://github.com/lucasthevenet/arcadekit/pull/964), which gave controls to branches of the tree, and changes none of that.

## In short

One click presses twice because two systems hear the same pointer, and nothing says which one has it. The proposal is one rule and four smaller changes.

- **The rule.** A pointer belongs to what it goes down on, until it lifts. If that is the picture of the game, the game hears it. If it is HTML, the page does, and the game hears nothing.
- **`hold`.** A view can say that an element holds an action down. It replaces touch zones written as fractions.
- **`Input.vector`.** A direction is one control that is never longer than 1.
- **`Input.pointerDown()`** replaces `Input.click()`, without the options `surface` and `zone`.
- **Seats** describe their own devices in `Browser.run`. The rules of a game no longer mention seat 1.

Recordings, the wire and rollback keep their form. Declarations keep their default devices next to the meaning of an action. There are six stages. The first one is the fix and stands on its own.

## 1. The problems

A **trap** is code that looks right and is wrong. **Untidy** code works and costs attention.

### What a click does today

Measured in Chromium at f911937, with real mouse and touch events, for `Boost: Input.button([Input.key("Space"), Input.click()])`. The mouse is down for longer than one tick.

| The pointer goes down on | Presses of `Boost` | Right answer |
| --- | --- | --- |
| An HTML button with `on("click", Pad.Boost)` or `on("click", Input.press(Pad.Boost))`, an icon in it, or a clickable `div` | **2** | 1 |
| An HTML button for `Pause` | **1**, and the pause | 0 |
| A disabled button, a link, a field, a label, a panel, a scrolling list | **1** | 0 |
| The picture inside a clickable `div` | **2** | 1 |
| The picture | 1 | 1 |
| A `UI.Button` drawn on the picture, also a disabled one | 0 from the source | 0 |

- It is the same with and without a canvas on the page, with a `zone`, and with a finger.
- In a page that runs at 60 Hz, clicks held for 0 to 120 ms all pressed twice. Down and up inside one tick give one press, because the two are merged. So a test that ticks by hand can miss it.
- Controls drawn on a canvas do claim their pointers (`internal/page/hands.ts`). HTML controls are never asked.

### All of them

| # | Problem | Example | Verdict |
| --- | --- | --- | --- |
| 1 | A pointer has two owners | The table above | **Trap** |
| 2 | A press that starts outside the game can end up in it | Press the mouse beside the mounted element and drag it over the canvas: `Boost` goes down, also with `surface: true` (measured) | **Trap** |
| 3 | A wheel has two owners | Over a scrolling HTML list, the list scrolls and the zoom turns (measured) | **Trap** |
| 4 | Aim snaps to the center | `pointer("x", { surface: true })` goes from 0.95 to 0 when the mouse crosses an HTML button (measured) | **Trap** |
| 5 | A place on the screen is written twice | `Input.click({ zone: { x: 0.5, y: 0.5, width: 0.25, height: 0.5 } })` repeats what the CSS says. Four fixtures build a held button by hand from `pointerdown` and `pointerup` | **Trap** |
| 6 | A direction is two axes | `W` and `D` together walk 1.41 times as fast. The guide corrects it by hand | **Trap** |
| 7 | A stick needs `hover: false`, twice | Without it, a mouse that only rests there walks | **Trap** |
| 8 | One bad saved binding deletes all of them | One stored source that no longer decodes makes the whole list load as `[]` (measured). Any source we remove would spring it | **Trap** |
| 9 | `Input.click()` is not a click | It counts on the way down and holds until the lift, next to `on("click")`, which counts on the lift | **Untidy** |
| 10 | Two ways to press from a view | `on("click", Pad.Boost)` and `on("click", Input.press(Pad.Boost))` | **Untidy** |
| 11 | A game knows the seats of one machine | `{ seats: { 1: [Input.key("Enter")] } }` in the rules, which a server runs too. `seats` and `pads` of the page are two more places for the same subject | **Untidy** |
| 12 | One flat `Input` | `raise`, `merge`, `predict`, `sampler` and others are for hosts and tests | **Untidy** |

### What I looked at and would leave alone

- **Default devices beside the meaning.** This is what keeps the smallest game small, and the types check each source there. Only `seats` is out of place.
- **`Input.press` and `Input.pressed`.** They are cause and effect of one thing. The word that did not fit was `click`.
- **A wheel in an `axis`.** The frame already treats a turn on its own (`turned`), and one zoom from keys and a wheel is common. A vector refuses a wheel, because a direction says where something is.
- **A click in a view outside a seat's branch counts for the first seat.** It surprised me, but the guide says so, and a shared mouse has no seat. A Pause button on a page for two has to work.
- **The flat namespace (12).** Moving the host names touches about 300 places, nearly all of them tests, and prevents no mistake. It can be done at any time.

### Why `Input.vector()` went

It came in #843 with a length of at most 1 and a round dead zone, and it was a pair on the wire. The rewrite of the kernel had only `axis` and `button`, and its own review listed the vector as lost (`design/rendering-api/COVERAGE.md` before #882). I found no argument against it. #927 later refused a *source* for sticks, because that needs a stored tag, a label and a path in the sampler. The proposal below needs none of the three.

## 2. The rule

> A pointer belongs to what it goes down on, until it lifts.

`browser/surface.ts` decides once, at `pointerdown`, from the element that the browser says was hit:

1. An element that **holds** an action (section 3): it holds that action. A disabled one holds nothing, and still has the pointer.
2. A **picture**, which is what `Browser.surface` draws: the controls drawn on it are asked first, as now. Then it is the game's.
3. **Everything else** is the page's. The game's sources do not hear it until it lifts, wherever it goes.
4. A pointer that went down **outside** the mounted element is nobody's here.

There is no list of tags or roles. A list cannot see a clickable `div`, because effect/ui keeps its handlers out of the DOM. It would also have to guess about panels.

| Case | Answer |
| --- | --- |
| A mouse that only moves | Its position is the last one on a picture. Crossing a button no longer moves the aim (stage 5) |
| A drag from the picture over a button, or out of the window | Stays the game's, as now |
| A drag from a button onto the picture | Stays the page's |
| Several fingers | Each has its own owner, so a thumb on a button and one on the picture work together |
| A wheel | Decided for each event: over HTML it is the page's; over a picture, a control that scrolls goes first, and then the game |
| A key | Unchanged. The focus already decides it in the same way |

**A page without a canvas.** It has no picture, so a pointer source hears nothing there. "Tap anywhere" is `on("click", action)` on the root of the view, and a button inside it keeps its own click, because effect/ui gives a click to the innermost handler. The `animation` fixture is written like this today. To keep this from failing in silence, the host logs once when a pointer goes down on a page that never showed a picture and that has a pointer source: *"Landing.Again listens to the pointer on a picture, and this page has none. Use `on("click", …)`."*

**HTML over a canvas.** It has the pointer, also where it is transparent. A HUD that covers the picture needs `pointer-events: none`, and `auto` on its buttons. This is the browser's form of Godot's `mouse_filter`, the game guide asks for it already, and ion-rush does it already.

**A click handler around a picture.** `h.div.on("click", Pad.Boost).children(h.viewport(field))` presses twice today, and the four steps do not change that, because the click comes from the element around. If a pointer source listens, the element of the picture therefore gets a click handler of its own that does nothing. I measured that this gives one press. If no pointer source listens, the outer handler works as now.

## 3. Two shapes

Both use the rule. They differ in who names the devices. The five games below pass the type checker in both shapes, against copies of the built types that I changed to the proposed signatures. Nothing of them runs yet.

### Shape A: the action names its default devices, the view names places on the screen

```ts
// Sources. A position is always read on the picture, from -1 to 1.
declare const pointerDown: (options?: { device?: PointerDevice; button?: number }) => ButtonSource   // was `click`
declare const pointer: (axis: "x" | "y") => PlacedSource       // `zone`, `surface` and `hover` are gone
declare const wheel: (axis: "x" | "y") => WheelSource          // an axis takes both kinds, a vector takes the first

// Controls. `seats` is gone from `axis` and `button`.
declare function vector(
  sources: { x: readonly PlacedSource[]; y: readonly PlacedSource[] },
  options?: { steps?: number; deadZone?: number }
): Vector                                                      // Input.read gives { x, y }, never longer than 1

// Views
type Holdable = Action<string, Button | Axis | Vector>
interface HtmlHelper { hold(action: Holdable): Attributes }    // h.button.attrs(h.hold(Drive.Brake))
interface ButtonProps { hold?: Holdable }                      // UI.Button and UI.control

// Browser.run, Browser.attach, Story
interface Station { pad?: number; bindings?: readonly Binding[] }
interface Options { seats?: number | readonly Station[] }      // `pads` is gone
```

`hold` lasts from the moment a pointer goes down on the element until that pointer lifts. A button is down. An axis or a vector is where the pointer is across the element, with 0 in the middle and 1 at the edge. Space or Enter on a focused element holds a button too.

`on("click")` is for something that happens, and sliding off the button calls it off. `hold` is for something that lasts.

**1. A canvas.** Only the name of the source changes.

```ts
const Pad = Input.actions("Pad", {
  Run: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")]),
  Jump: Input.button([Input.key("Space"), Input.pad("South"), Input.pointerDown()])
})
Browser.run(Browser.game(RunnerGame, RunnerView, { size: [320, 180] }), element, { input: [Pad] })
```

**2. An HTML HUD.** Each line does one thing once, and nothing has to be remembered.

```ts
const PageView = Browser.node(Page, Effect.fn(function*(h, { paused }) {
  return h.main(
    h.viewport(Field),                                                     // a tap here jumps
    h.p("Press anywhere on the game to jump"),                             // here it does nothing
    h.button.on("click", Pad.Jump).children("Jump"),                       // here it jumps once
    h.button.on("click", Menu.Pause).children((yield* paused) ? "Go on" : "Pause")   // and here it only pauses
  )
}))
```

**3. Two players at one machine.** The game does not know that they share a keyboard. The page does.

```ts
Browser.run(Browser.game(DuelGame, DuelView, { size: [320, 180] }), element, {
  input: [Pad],
  seats: [{ pad: 0 }, {
    pad: 1,
    bindings: [
      Input.bind(Pad.Run, Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")),
      Input.bind(Pad.Jump, Input.key("Enter"), Input.pad("South"))
    ]
  }]
})
```

For two fingers on two halves of one screen, the view in each seat's branch draws its own element with `h.hold(Pad.Jump)`. The branch says whose press it is, as #964 already does for clicks.

**4. Touch.** The brake is held, the steering follows the thumb, and a stick gives a direction. The box that the player sees is the box that counts.

```ts
const Drive = Input.actions("Drive", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.12 })], { steps: 127 }),
  Brake: Input.button([Input.key("KeyS"), Input.pad("LeftTrigger")])
})
const Walk = Input.actions("Walk", {
  Move: Input.vector({
    x: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
    y: [Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
  }, { steps: 127, deadZone: 0.15 })
})
const ThumbsView = Browser.node(Thumbs, Effect.fn(function*(h, { tilt }) {
  const { x, y } = yield* tilt                                   // the node keeps what it read from Walk.Move
  return h.div(
    h.div.class("wheel").attrs(h.hold(Drive.Steer)),
    h.button.attrs(h.hold(Drive.Brake)).children("Brake"),
    h.div.class("stick").attrs(h.hold(Walk.Move)).children(
      h.div.class("knob").style({ transform: `translate(${36 * x}px, ${36 * y}px)` }))
  )
}))
// On a canvas:
yield* UI.Button.add("Brake", { label: "Brake", hold: Drive.Brake })
```

**5. A card game.** The same as today.

```ts
const Table = Input.actions("Table", {
  Play: Input.choice({ card: Schema.String }), Undo: Input.button([Input.key("KeyU")])
})
const HandView = Browser.node(Hand, Effect.fn(function*(h, hand) {
  return h.main(
    ...(yield* hand.cards).map(card => h.button.on("click", Table.Play({ card })).children(card)),
    h.button.on("click", Table.Undo).children("Undo")
  )
}))
```

These do not compile, and each was checked: `h.hold` of a choice, `on("click", Walk.Move)`, a wheel in a vector, a key in an axis, `Input.pointerDown({ zone })`, `seats` in a declaration, `Input.bind(Pad.Jump, Input.keys(…))`, and a page that does not list what its game hears.

### Shape B: the action says only what it means, a layout names the devices

This is Godot's InputMap with types. The rules hold no device, and no pointer is a source: the picture is one more element that says what it does.

```ts
declare function axis(options?: { steps?: number }): Axis      // `button` and `vector` too: no sources
declare function layout<G extends Group>(group: G, devices: Devices<G>): Layout<G>   // every action but choices
interface SurfaceOptions { pointer?: { press?: Action; x?: Action; y?: Action; wheel?: Action } }
interface Options { seats: readonly { pad?: number; controls: readonly Layout[] }[] }   // `input` is gone
```

```ts
// 1. A canvas
const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })
const Solo = Input.layout(Pad, {
  Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], Jump: [Input.key("Space"), Input.pad("South")]
})
Browser.run(Browser.game(RunnerGame, RunnerView, { size: [320, 180], pointer: { press: Pad.Jump } }), element, {
  seats: [{ controls: [Solo] }]
})

// 2. An HTML HUD. The view is that of A. The surface and the seat name the rest.
const Menu = Input.actions("Menu", { Pause: Input.button() })
const MenuKeys = Input.layout(Menu, { Pause: [Input.key("Escape")] })
const Field = Browser.surface(Page, { size: [320, 180], pointer: { press: Pad.Jump } })
Browser.run(PageView, element, { seats: [{ controls: [Solo, MenuKeys] }] })

// 3. Two players. Both are described alike, which is where this shape is best.
Browser.run(Duelling, element, { seats: [{ pad: 0, controls: [Solo] }, {
  pad: 1,
  controls: [Input.layout(Pad, {
    Run: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")], Jump: [Input.key("Enter"), Input.pad("South")]
  })]
}] })

// 4. Touch. The view is that of A. The declarations split in two.
const Walk = Input.actions("Walk", { Move: Input.vector({ steps: 127, deadZone: 0.15 }) })
const WalkKeys = Input.layout(Walk, { Move: {
  x: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], y: [Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
} })

// 5. A card game. The view is that of A.
const Table = Input.actions("Table", { Play: Input.choice({ card: Schema.String }), Undo: Input.button() })
const TableKeys = Input.layout(Table, { Undo: [Input.key("KeyU")] })
Browser.run(Browser.game(HandGame, HandView), element, { seats: [{ controls: [TableKeys] }] })
```

### Compared

| | A | B |
| --- | --- | --- |
| Places to touch before a key jumps | 1 | 3: the declaration, the layout, the seat |
| Answers to "what makes me jump?" | The declaration, and views | The layout, the surface, and views |
| Rules free of devices | No, but free of seats and of places | Yes |
| `Input.click()` on a page without a canvas | Logs a warning | Cannot be written |
| Moving Fire to another mouse button in the settings | Possible | Not possible, since no pointer is a source |
| Saved pointer and wheel bindings | Stay | Lose their meaning |
| What changes in the repository | The pointer sources, 12 seat defaults | Those, and all 24 files that declare actions |

## 4. Recommendation: Shape A

B is the cleaner theory. But every game would pay for it with a second table, and most games have one player and one layout. A gets what B does better for two players from `seats`, and takes from B the idea that a place on the screen belongs to a view.

### What goes and what replaces it

| Deleted | Instead |
| --- | --- |
| `Input.click(options)` | `Input.pointerDown(options)` |
| `surface` of `click` and `pointer` | Leave it out. Every pointer source reads the picture |
| `zone` of `click`, for a control on the screen | `h.hold(action)`, or `hold` of a `UI` control |
| `zone` of `click` or `pointer`, for a part of the picture | The position on the whole picture, compared in the game's own units |
| `pointer(axis, { zone, hover: false })` twice, for a stick | `Input.vector` and `h.hold(vector)` |
| `seats` of `axis` and `button` | `seats: [{}, { bindings: [Input.bind(…)] }]` of the page |
| `pads: { 0: 0, 1: 1 }` | `seats: [{ pad: 0 }, { pad: 1 }]` |
| The type `Zone` | Nothing |
| `Input.press` in the view examples of the guides | The action itself. `Input.press` stays, for nodes. No type can refuse it in a view, because a view may run any Effect |

New are `hold`, `Input.vector` and the list form of `seats`.

The stored tag is already `PointerDown`. The rename also makes every place fail to compile, which matters because the meaning of a bare `click()` changes.

### What it does to everything else

| | Effect |
| --- | --- |
| **Wire, recordings, checkpoints, rollback** | No change of form. A hold is `{ held, pressed }`, like a key. A vector is two ordinary axes with the ids `Walk.Move.x` and `Walk.Move.y`. Names may not contain a dot today, so nothing can collide |
| **Determinism** | A frame holds the two numbers. `Input.read` shortens them to 1, and a square root is exact in IEEE 754, so every machine gets the same result. A client that sends (1, 1) is no faster either |
| **Old recordings** | They play. A game that turns its own `MoveX` and `MoveY` into `Move` renames two actions, and its older recordings do not follow, as with any rename |
| **Saved bindings** | Keys and gamepad buttons, which are all that the settings screen ever stores, keep their form. A stored `surface: true` is ignored and means the same. A stored `zone` exists only where a game called `rebind` with one. It must **fail to decode**, or a brake button would become the whole screen. Only that entry then goes back to its default, which is why stage 2 comes early |
| **Rebinding** | Three layers: what the action declares, what the page gives the seat, what the player saved. Reset goes back to the second. A vector is rebound by its parts, `keys.rebind(Walk.Move.x, …)`. A hold is not a binding |
| **Capture, `global`, `repeat`, `Input.map`** | A hold enters the sampler as one more source, so they treat it like a key |
| **Bots** | `Input.drive` answers a vector with `{ x, y }`. Otherwise unchanged |
| **Several seats** | A hold belongs to the seat of its branch, like a click in a view |
| **Keyboard access** | Better. A held button is a real `button`, takes the focus and is held with Space. ion-rush draws `span`s today. A stick has no form for the keyboard, so its action needs keys |

### Costs

- **A page that relied on a press beside its canvas loses it.** I know of one in this repository: `landing` removes its canvas when the ball lands, and "Again" listens to a bare `click()`. Space and the button still work, and that source goes.
- **`zone` goes also where it was no control.** That is the paddle court of `server` and the sonar of `replication`. The court gets a factor. The sonar's zone is a region of the page that stands for its whole picture, so there the numbers should stay as they are.
- **ion-rush gets real buttons** in place of its four zones, with `pointer-events: auto`, because its HUD turns pointers off.
- **Pointer sources and seat defaults change in about 40 files.** Most of it is mechanical.

### The weakest points

1. **HTML that covers the canvas makes the game deaf** until it has `pointer-events: none`, without a message. I accept it because it shows at the first tap and has an ordinary fix. Today's mistake shows nowhere in the code. The guides must say it where they first put a HUD over a game.
2. **An element with both `h.hold(Pad.Boost)` and `on("click", Pad.Boost)` presses twice.** The author wrote both on one line, so it is far easier to see than today's trap, but it is the same fault.
3. **`h.hold` is an attribute and not an event**, unlike `on`. An event cannot say when a press ends if the button is redrawn away under a thumb. The host knows the pointer, and lets go when it lifts.
4. **Two arrow buttons cannot push one axis to its ends.** They hold two button actions, `Left` and `Right`, as ion-rush does. One of the drafts had `h.hold(Drive.Steer(-1))` for this. It can be added later if games ask for it.

## 5. Stages

Each is a pull request with its changeset, its rows in the migration guide and its lines in `test/gone.contract.ts`.

1. **One owner.** The rule for pointers and wheels in `surface.ts`, the handler on the element of a picture, and the log line. No name changes, and `surface` and `zone` still work. The test in the appendix fails today. It gets rows for a finger, an icon, a clickable `div` around and beside the picture, a drag in each direction, a press that starts outside, a wheel over a list, and a page without a canvas. The paragraph in the input guide that explains the trap goes.
2. **A bad saved binding costs only itself.** `layerBindings` decodes entry by entry.
3. **`hold`.** `h.hold`, and `hold` of `UI.Button` and `UI.control`. ion-rush and the fixtures `rollback`, `worker`, `constraints` and `testing` move to it.
4. **`Input.vector`**, with `read`, `drive`, `map`, `capture` and `hold`.
5. **Sources read the picture.** `click` becomes `pointerDown`. `surface`, `zone` and `hover` go. The aim stays where it was when the mouse leaves the picture. Needs stages 1 to 4.
6. **Seats on the page.** `seats` takes a list. `seats` of the declarations and `pads` go. It depends on no other stage, and is the one to drop if six are too many.

Stages 1 and 2 repair faults and are worth having even if the rest is refused.

## 6. What other libraries do

| | What it does | What fits here |
| --- | --- | --- |
| **Godot, order of events** | `_input`, then the GUI (`_gui_input`), then `_unhandled_input`, which it recommends for the game | The order: the page first, then the game. Not the mechanism: a node that consumes an event during a tick would make the result depend on the order of nodes, and a frame has to be complete before the tick |
| **Godot, `mouse_filter` and `accept_event()`** | A `Control` stops the pointer by default | "Stop by default" is the rule for HTML. `pointer-events: none` is its *ignore* |
| **Godot, `Input` polling** | `is_action_pressed` is not stopped by the GUI | The same trap as ours. Here, reading and hearing come from one frame, so one rule fixes both |
| **Godot, InputMap** | Actions are strings, and devices are bound outside the code | Named actions, which exist here with types. The separate table is Shape B |
| **Godot, `get_vector`** | A length of at most 1, and a round dead zone | Both. As a declaration here, because rebinding, bots and the wire need to know the action |
| **Godot, `TouchScreenButton`** | A node with an `action` that it holds | This is `hold` |
| **Unity Input System** | Its manual says that nothing prevents the UI and the game from using the same click, and that by default both do. On-screen controls stand in for a device | A warning, and the reason why a hold enters the sampler like a device |
| **leafwing (Bevy)** | The kind of control is on the action, and devices are in an `InputMap`. Version 0.15 removed its API for consuming input as too complex | A reason for a rule about ownership, and against an API for consuming |

Sources: Godot's [input events](https://docs.godotengine.org/en/stable/tutorials/inputs/inputevent.html) and [`TouchScreenButton`](https://docs.godotengine.org/en/stable/classes/class_touchscreenbutton.html), Unity on [input target ambiguity](https://docs.unity3d.com/Packages/com.unity.inputsystem@1.20/manual/handling-input-target-ambiguity.html), and leafwing's [release notes](https://github.com/Leafwing-Studios/leafwing-input-manager/blob/main/RELEASES.md).

## 7. Rejected

- **Make `surface: true` the default and change nothing else.** It fixes the click on a HUD. It leaves the press from outside, the wheel, the aim, the zones, and a page without a canvas that is silent.
- **The page's controls are a list of tags and roles, and the rest is the game's.** One of the drafts did this, with marks on every element that has a handler. It keeps "tap anywhere" on a page without a canvas. But it has to guess about panels and backgrounds, a clickable `div` from another library still presses twice in silence, and adding the first canvas to a page changes who owns the rest of it.
- **Merge two presses that come close together.** It hides the double press, leaves the wrong `Boost` under Pause, and loses fast presses that were meant.
- **Respect `preventDefault` on a pointer**, as keys do. Pages use it on `pointerdown` to keep the focus or to stop a selection, and that must not switch the game off. The rule does not need it.
- **Refuse a click outside a seat's branch on a page for two.** A view inside a match would have no way out, and the button of the `input` fixture is one.
- **A control kind of its own for a wheel, and a source of its own for a stick.** See section 1.

## Appendix: the reproduction

This is the core of the test of stage 1. It ran against f911937: the first three cases fail with 2, 1 and 1, and the last one passes. It is not in the repository yet, because it would fail there.

```ts
/** A pointer has one owner, from the moment it goes down until it lifts. */
const Pad = Input.actions("Owner", {
  Boost: Input.button([Input.key("Space"), Input.click()]), Pause: Input.button([Input.key("KeyP")])
})
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
    const boosts = yield* Node.state(0)
    yield* Node.connect(Seat.anyone.pressed(Pad.Boost), () => boosts.update(n => n + 1))
    return { boosts: boosts.get }
  })
}) {}
const Field = Browser.surface(Page, { size: [400, 200] })
const at = (left: number) => `position:absolute;top:0;left:${left}px;width:100px;height:40px`
const PageView = Browser.node(Page, h => h.div(
  h.viewport(Field),
  h.button.attr("style", at(0)).on("click", Pad.Boost).children("Boost"),
  h.button.attr("style", at(100)).on("click", Pad.Pause).children("Pause"),
  h.p.attr("style", at(200) + ";margin:0;background:white").children("Lap 1")
))

const cases = [
  ["a button that boosts", 50, 20, 1], ["a button that pauses", 150, 20, 0], ["a panel", 250, 20, 0],
  ["the picture", 200, 150, 1]
] as const
for (const [name, x, y, times] of cases) {
  it.live(`a click on ${name} boosts ${times} times`, () => Effect.gen(function*() {
    const element = yield* Effect.acquireRelease(Effect.sync(() => {
      const element = document.createElement("div")
      element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px"
      document.body.append(element)
      return element
    }), element => Effect.sync(() => element.remove()))
    const handle = yield* Browser.attach(PageView, element, { input: [Pad] }).pipe(Effect.provide(Canvas.layer))
    yield* Effect.promise(() => vi.waitFor(() =>
      expect(element.querySelector<HTMLElement>("[data-arcadekit-surface]")?.style.touchAction).toBe("none")))
    // The tick between them keeps the two presses from becoming one.
    yield* mouse("mousePressed", x, y, 1)
    yield* handle.tick
    yield* mouse("mouseReleased", x, y)
    yield* handle.tick
    yield* handle.tick
    expect(handle.read(page => page.boosts)).toBe(times)
  }))
}
```

`mouse` is the helper of `test/controls.ts`, which sends real events to Chromium.
