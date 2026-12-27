# Input: one owner for a pointer, a contract apart from its keys

Status: **second version, approved.** Stages 1 to 5 are implemented, and the other stages are not. It builds on [#964](https://github.com/lucasthevenet/arcadekit/pull/964), which gave controls to branches of the tree, and changes none of that.

The [first version](https://github.com/lucasthevenet/arcadekit/blob/faaa36b/design/input/DESIGN.md) recommended to keep the devices inside the declaration. The review chose the other shape and asked for two more things. This version works them out:

1. **A contract and its implementation are two things**, as with a `Toolkit` or an `HttpApi` in Effect.
2. **`Input.choice` leaves the inputs.** What a player decides, with data, is a message of the player.
3. **Bindings are data that a player can change.** They live in a config, and one key of an action can be exchanged for another.

## In short

```ts
// The contract. The game, the server, bots and tests need no more than this.
const Pad = Input.actions("Pad", { Run: Input.axis({ steps: 127 }), Jump: Input.button() })
class Play extends Message.player("Table.Play", { card: Schema.String }) {}
const Game = Node.simulation(Table, { input: [Pad], accepts: [Play] })

// The implementation. It is plain data, and only a page has it.
const PadKeys = Input.bind(Pad, {
  Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
  Jump: [Input.key("Space"), Input.pad("South"), Input.pointerDown()]
})
Browser.run(View, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]))

// The player changes it.
const keys = yield* Input.bindings
yield* keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyK"))   // the gamepad and the mouse stay
```

- **The double press** goes away with one rule: a pointer belongs to what it goes down on, until it lifts. This is stage 1 and needs none of the rest.
- **A page without keys for an action does not compile**, and the error names the action.
- **The default keys, a preset and what a player saved have one form**, `{ action, sources }`. It is the form that is saved today, so nobody loses their keys.
- **Recordings, the wire and rollback keep their form.** A message of a player travels where a choice travels now.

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
| 5 | Choosing one key throws the others away | `keys.listen(Pad.Boost)`, then K: `[Space, South]` becomes `[KeyK]`, and the gamepad no longer boosts (measured) | **Trap** |
| 6 | An axis that listens goes dead | `keys.listen(Pad.Run)`, then J: the axis has no source left (measured). The settings screen of `harbor` offers every action, axes too | **Trap** |
| 7 | One bad saved binding deletes all of them | One stored source that no longer decodes makes the whole list load as `[]` (measured) | **Trap** |
| 8 | A place on the screen is written twice | `Input.click({ zone: { x: 0.5, y: 0.5, width: 0.25, height: 0.5 } })` repeats what the CSS says | **Trap** |
| 9 | A direction is two axes | `W` and `D` together walk 1.41 times as fast. The guide corrects it by hand | **Trap** |
| 10 | A stick needs `hover: false`, twice | Without it, a mouse that only rests there walks | **Trap** |
| 11 | A choice is no input | It has no device, no binding, cannot be read or held, and `Input.press` "presses" a card. Thirteen places in the source test whether something is a choice | **Untidy** |
| 12 | Meaning and devices are mixed | A server runs rules that name the Enter key of seat 1: `{ seats: { 1: [Input.key("Enter")] } }` | **Untidy** |
| 13 | `Input.click()` is not a click | It counts on the way down and holds until the lift, next to `on("click")`, which counts on the lift | **Untidy** |
| 14 | Two ways to press from a view | `on("click", Pad.Boost)` and `on("click", Input.press(Pad.Boost))` | **Untidy** |

### What I looked at and would leave alone

- **`Input.press` and `Input.pressed`.** They are cause and effect of one thing. The word that did not fit was `click`.
- **A wheel in an `axis`.** The frame already treats a turn on its own (`turned`), and one zoom from keys and a wheel is common. A vector refuses a wheel, because a direction says where something is.
- **A click in a view outside a seat's branch counts for the first seat.** The guide says so, and a shared mouse has no seat.
- **The flat namespace.** Moving the names for hosts (`raise`, `merge`, `sampler`) touches about 300 places, nearly all of them tests, and prevents no mistake.

### Why `Input.vector()` went

It came in #843 with a length of at most 1 and a round dead zone, and it was a pair on the wire. The rewrite of the kernel had only `axis` and `button`, and its own review listed the vector as lost. I found no argument against it. #927 later refused a *source* for sticks, because that needs a stored tag, a label and a path in the sampler. The proposal below needs none of the three.

## 2. The rule

> A pointer belongs to what it goes down on, until it lifts.

`browser/surface.ts` decides once, at `pointerdown`, from the element that the browser says was hit:

1. An element that **holds** an action (`hold`, section 3): it holds that action. A disabled one holds nothing, and still has the pointer.
2. A **picture**, which is what `Browser.surface` draws: the controls drawn on it are asked first, as now. Then it is the game's.
3. **Everything else** is the page's. The game's sources do not hear it until it lifts, wherever it goes.
4. A pointer that went down **outside** the mounted element is nobody's here.

There is no list of tags or roles. A list cannot see a clickable `div`, because effect/ui keeps its handlers out of the DOM. It would also have to guess about panels.

| Case | Answer |
| --- | --- |
| A mouse that only moves | Its position is the last one on a picture. Crossing a button no longer moves the aim (stage 6) |
| A drag from the picture over a button, or out of the window | Stays the game's, as now |
| A drag from a button onto the picture | Stays the page's |
| Several fingers | Each has its own owner, so a thumb on a button and one on the picture work together |
| A wheel | Decided for each event: over HTML it is the page's; over a picture, a control that scrolls goes first, and then the game |
| A key | Unchanged. The focus already decides it in the same way |

**A page without a canvas.** It has no picture, so a pointer source hears nothing there. "Tap anywhere" is `on("click", action)` on the root of the view, and a button inside it keeps its own click, because effect/ui gives a click to the innermost handler. The `animation` fixture is written like this today. To keep this from failing in silence, the host logs once when a click does nothing on a page that never showed a picture and that has a pointer source: *"Nothing heard a click. A pointer presses Landing.Again on a picture, and this page has shown none. Use `.on("click", …)` in a view."* A menu that comes before the picture says nothing, because its buttons do something.

**HTML over a canvas.** It has the pointer, also where it is transparent. A HUD that covers the picture needs `pointer-events: none`, and `auto` on its buttons. This is the browser's form of Godot's `mouse_filter`, the game guide asks for it already, and ion-rush does it already.

**A click handler around a picture.** `h.div.on("click", Pad.Boost).children(h.viewport(field))` presses twice today, and the four steps do not change that, because the click comes from the element around. If a button listens to a pointer, the host therefore drops what a view does with a click whose pointer went down on a picture. That holds for a drag too: one from the picture to the text beside it is a click on the element around both. If no button listens to a pointer, the outer handler works as now.

## 3. The contract, and what drives it

### The contract

```ts
declare function axis(options?: { steps?: number }): Axis
declare function button(options?: { repeat?: boolean | Repeat; global?: boolean }): Button
declare function vector(options?: { steps?: number; deadZone?: number }): Vector   // read as { x, y }, never longer than 1
```

`Input.actions` stays as it is, and so does everything in a game that uses an action: `Input.read`, `Input.pressed`, `capture`, `drive`, `Node.simulation({ input })`. A contract names no device, so the module of the rules no longer does either.

### The implementation

```ts
/** Every action is named. An empty list says that no device drives it. */
declare function bind<G extends Group>(group: G, devices: Devices<G>): Bound<IdsOf<G>>

declare function layer(...bound: Bound[]): Layer<…>                                          // one seat, with every gamepad
declare function layerSeats(seats: { pad?: number; controls: Bound[] }[]): Layer<…>          // several
```

This is Effect's own split. `Toolkit.make` says what there is, `toLayer` says how, and a program that lacks the layer does not compile. Here `Browser.run`, `Browser.attach` and `Story.run` ask for the actions that their nodes and matches listen to, and `Input.layer` provides them.

- **What a page samples follows from the layer.** The option `input` of a page goes, and with it the second list to keep in step. `seats` and `pads` go too.
- **Two layers add up**, so a feature can bring its own. There is one entry in the context for each action, as Effect's `RpcGroup` has one for each handler.
- **`Bound` is plain data**: `{ action: "Pad.Jump", sources: [{ _tag: "Key", code: "Space" }] }`. That is `Input.Binding`, which already has a schema and is already what is saved.
- **A game without a page needs no keys.** `Story.simulate`, a server and a bot never see them.

**The mouse is in the table.** In the first version of this shape no pointer was a source, and a surface named its actions. That would have left Fire on the right mouse button as the one control that a player cannot change. With the rule of section 2 a pointer source is safe, so the table is the whole answer to "which device makes me jump?".

```ts
declare const pointerDown: (button?: PointerButton, options?: { device?: PointerDevice }) => ButtonSource    // was `click`
declare const pointer: (axis: "x" | "y") => PlacedSource                                             // always on the picture
```

### A place on the screen belongs to a view

`h.hold(action)` in HTML, and `hold` of `UI.Button` and `UI.control` on a canvas, replace `zone`. The box that the player sees is the box that counts.

It lasts from the moment a pointer goes down on the element until that pointer lifts. A button is down. An axis or a vector is where the pointer is across the element, with 0 in the middle and 1 at the edge. Space or Enter on a focused element holds a button too. `on("click")` is for something that happens, and `hold` is for something that lasts.

## 4. What a player decides

A choice went into the inputs in #884. Before it there was `Message.player`, and a scene had three tables of handlers whose names could clash. The reason was sound then, and it is gone now: a node hears everything with `Node.connect`. So a decision can go back to where data already has a home.

```ts
class Play extends Message.player("Table.Play", { card: Schema.String }) {}

Node.simulation(Table, { input: [Pad], accepts: [Play] })                       // or it does not compile
yield* Node.connect(Node.told(Play), ({ card }) => …)                           // in a player's branch: from its owner
yield* Node.connect(Player.anyone.told(Play), ({ by, data }) => …)              // a referee; Player.of(id).told is there too
h.button.on("click", new Play({ card })).children(card)                         // a view sends it
```

`Message` then has one constructor for each direction across the border of a game:

| | From | To | Listed in | Heard with |
| --- | --- | --- | --- | --- |
| `Message.make` | the game | the page, a policy, a server | `emits` | a subscription |
| `Message.authority` | the session's authority | the game | `accepts` | `Node.told` |
| `Message.player` | a player | the game | `accepts` | `Node.told`, in the branch of its owner |

Which one to use has a short answer: **if it carries data, it is a message. If a key could do it, it is an input.** `Undo` is a button, also when only the page has it.

| | Effect |
| --- | --- |
| **Wire, recordings, rollback** | The frame keeps its entry: under the id, the list of data in the order it was made. The tag is that id, so `"Table.Play"` instead of `Table.Play` keeps old recordings valid. A prediction still never repeats one |
| **Who may send it** | A host takes from the frame of a peer only what `accepts` lists as a player's, and checks it against the schema, as with a choice |
| **A name that an action already has** | Refused when the game is made |
| **Capture** | `capture("all")` holds messages of players back as well, and `capture([Play])` takes the class |
| **Bots** | `Input.drive` keeps axes and buttons. `Player.drive(think)` sends messages in place of the owner: a list, or nothing to leave it to them |
| **Pages** | A node of a page needs no message for itself. A view calls its method: `on("click", hand.choose(card))`. A page passes one on to a match with `Seat.tell` or `Seat.of(seat).tell` |
| **Tests and hosts** | `story.tell(player, message)` and `session.tell(player, message)`. `press` is for buttons |

**What I would not do.** `Player.choice` would be the same thing under another name, and still a second kind of declaration beside `Message`. A view that calls a method of a node in the match, `hand.play(card)`, reads best of all, but a method has no schema, no id for the wire and no list that says what a peer may ask for.

## 5. Bindings that a player can change

There are three layers, and all have the form of `Input.bind`:

1. **The defaults**, from `Input.layer`.
2. **A preset**, such as a left-handed one: another `Input.bind`.
3. **The player's config**, with only what differs from the defaults, for each seat.

```ts
interface Bindings {                                     // yield* Input.bindings, or Seat.of(seat).bindings
  actions: readonly Action[]
  slots(action): Effect<readonly Slot[]>                 // one for each key, each end of an axis, each stick
  label(action): Effect<string>

  change(action, from, to): Effect<boolean>              // exchange one key for another
  listen(slot | action): Effect<void>                    // the next key takes that slot, or is added to the action
  listening: Effect<Action | null>
  cancel: Effect<void>
  use(bound): Effect<void>                               // take a preset
  reset(action?): Effect<void>                           // one action, or all of them
}
interface Slot { action: Action; end?: -1 | 1; source: Source; label: string; listening: boolean; shared: readonly Action[] }
```

```ts
yield* keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyK"))              // a button
yield* keys.change(Pad.Run, Input.key("KeyA"), Input.key("KeyQ"))                // one end of an axis
yield* keys.change(Walk.Move.x, Input.padAxis("LeftX"), Input.padAxis("RightX")) // a stick

const SettingsView = Browser.node(Settings, Effect.fn(function*(h, { keys }) {
  const slots = (yield* Effect.forEach(keys.actions, keys.slots)).flat()
  return h.section(
    ...slots.map(slot => h.button.on("click", keys.listen(slot)).children(
      `${slot.action.id}: ${slot.listening ? "press a key" : slot.label}`)),
    h.button.on("click", keys.use(LeftHanded)).children("Left-handed"),
    h.button.on("click", keys.reset()).children("Restore the defaults")
  )
}))
```

**The rules**

- **`change` touches one key.** The other keys of the action, the gamepad and the other end of the axis stay. It answers `false` when `from` is not there, and then nothing happens.
- **A key that is taken is exchanged.** If another action of the *same group* has the new key, it gets the old one. No action loses its key, and none fires by surprise. When the other side cannot take the old key, because an end of an axis takes no mouse button, nothing changes and the answer is `false`. Two groups may share a key, because Space is often Jump in the game and Confirm in the menu. `slot.shared` tells a screen about actions in one group that share a key from the start.
- **A slot listens to its own device.** A keyboard slot takes a key, or a mouse button if it belongs to a button. A gamepad slot takes a button, and a stick slot takes the stick that is pushed more than halfway. So a player cannot lose the keyboard by touching the pad.
- **While a seat listens**, its controls are mute, as now. The main mouse button counts only on the picture, so that Cancel can be clicked, and the others count anywhere. A screen that covers the picture can offer the main button with `change`.
- **A key or a gamepad button that a slot cannot take ends the wait.** Without this, somebody who opens a gamepad slot and has no gamepad could never leave it with the keyboard, because the seat is mute.
- **`reset(action)` gives keys back.** An action of the group that took one of them gets the other one in return, or both would have the same key.
- **A page without a picture takes no mouse buttons**, because by the rule in section 2 nothing would hear them.
- **The types refuse** a stick for a key, an axis source for a button and the reverse.

**The config**

```ts
const Saved = Input.layerStore({ key: "runner/controls" })     // Effect's KeyValueStore, was `layerBindings`
```

```json
[{ "action": "Pad.Jump", "seat": 0, "sources": [{ "_tag": "Key", "code": "KeyK" }, { "_tag": "Pad", "button": 0 }] }]
```

`Input.BindingStore` stays the place to plug in another home for it, such as an account on a server: `{ load, save }` over `Input.Binding`, which has a schema.

An action that the player never touched is not in the config, so it follows the defaults of a new release. One that they did touch keeps their whole list. An entry that no longer decodes, or names an action that is gone, is left out by itself.

**Data that players have.** The form and the ids stay, so saved keys and gamepad buttons load as they are, and that is all the settings screen ever saves. A stored `surface: true` is ignored and means the same. A stored `zone` exists only where a game called `rebind` with one. It must fail to decode, or a brake button would become the whole screen, and that action goes back to its default.

## 6. The five games

They pass the type checker, with the settings screen above, a bot and a test, against copies of the built types that I changed to these signatures. Nothing of them runs yet.

**1. A canvas**

```ts
const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })          // pad.ts
const PadKeys = Input.bind(Pad, {                                                       // keys.ts
  Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
  Jump: [Input.key("Space"), Input.pad("South"), Input.pointerDown()]
})
Browser.run(Browser.game(RunnerGame, RunnerView, { size: [320, 180] }), element).pipe(  // main.ts
  Effect.provide([Canvas.layer, Input.layer(PadKeys)])
)
```

**2. An HTML HUD.** Each line does one thing once, and nothing has to be remembered.

```ts
const Menu = Input.actions("Menu", { Pause: Input.button() })
const MenuKeys = Input.bind(Menu, { Pause: [Input.key("Escape")] })
const PageView = Browser.node(Page, Effect.fn(function*(h, { paused }) {
  return h.main(
    h.viewport(Field),                                                     // a tap here jumps
    h.p("Press anywhere on the game to jump"),                             // here it does nothing
    h.button.on("click", Pad.Jump).children("Jump"),                       // here it jumps once
    h.button.on("click", Menu.Pause).children((yield* paused) ? "Go on" : "Pause")   // and here it only pauses
  )
}))
Browser.run(PageView, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys, MenuKeys)]))
```

**3. Two players at one machine.** The game does not know that they share a keyboard.

```ts
const Left = Input.bind(Pad, {
  Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], Jump: [Input.key("Space"), Input.pad("South")]
})
const Right = Input.bind(Pad, {
  Run: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")], Jump: [Input.key("Enter"), Input.pad("South")]
})
Browser.run(Browser.game(DuelGame, DuelView, { size: [320, 180] }), element).pipe(
  Effect.provide([Canvas.layer, Input.layerSeats([{ pad: 0, controls: [Left] }, { pad: 1, controls: [Right] }])])
)
```

A seat that lacks an action the page listens to does not compile. For two fingers on two halves of one screen, the view in each seat's branch draws its own element with `h.hold(Pad.Jump)`, and the branch says whose press it is.

**4. Touch**

```ts
const Drive = Input.actions("Drive", { Steer: Input.axis({ steps: 127 }), Brake: Input.button() })
const Walk = Input.actions("Walk", { Move: Input.vector({ steps: 127, deadZone: 0.15 }) })
const WalkKeys = Input.bind(Walk, { Move: {
  x: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], y: [Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
} })
const ThumbsView = Browser.node(Thumbs, Effect.fn(function*(h, { tilt }) {
  const { x, y } = yield* tilt                                   // the node keeps what it read from Walk.Move
  return h.div(
    h.div.class("wheel").attrs(h.hold(Drive.Steer)),
    h.button.attrs(h.hold(Drive.Brake)).children("Brake"),
    h.div.class("stick").attrs(h.hold(Walk.Move)).children(
      h.div.class("knob").style({ transform: `translate(${36 * x}px, ${36 * y}px)` }))
  )
}))
yield* UI.Button.add("Brake", { label: "Brake", hold: Drive.Brake })   // on a canvas
```

**5. A card game**

```ts
class Play extends Message.player("Table.Play", { card: Schema.String }) {}
const Table = Input.actions("Table", { Undo: Input.button() })
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly string[]>(["Fox", "Hare", "Owl"])
    yield* Node.connect(Node.told(Play), ({ card }) => cards.update(all => all.filter(one => one !== card)))
    yield* Node.connect(Input.pressed(Table.Undo), () => cards.set(["Fox", "Hare", "Owl"]))
    return { cards: cards.get }
  })
}) {}
const HandView = Browser.node(Hand, Effect.fn(function*(h, hand) {
  return h.main(
    ...(yield* hand.cards).map(card => h.button.on("click", new Play({ card })).children(card)),
    h.button.on("click", Table.Undo).children("Undo")
  )
}))
const HandGame = Node.simulation(Hand, { input: [Table], accepts: [Play], players: 1 })
Browser.run(Browser.game(HandGame, HandView), element).pipe(
  Effect.provide(Input.layer(Input.bind(Table, { Undo: [Input.key("KeyU")] })))
)
// A bot, in the branch of a player
Player.drive(Effect.gen(function*() {
  if (yield* Player.here) return undefined                       // somebody is there, so it is up to them
  const [card] = yield* (yield* Hand).cards
  return card === undefined ? [] : [new Play({ card })]
}))
```

**These do not compile**, and I checked each one:

- a page without a layer, with the layer of another group, or with a seat that lacks a group;
- `Input.bind` without a line for an action, with a key for an axis, an axis source for a button, or a wheel in a vector;
- a device in a contract;
- a message of a player that the game does not accept, or that a node hears outside a player's branch or on a page;
- a view that sends a `Message.authority` or a `Message.make`;
- `keys.change` from a key to a stick, and `h.hold` of a message.

The error for a missing layer names the action: `Type 'InScope<"Pad.Jump">' is not assignable to type 'never'`. That is how a missing service reads everywhere in Effect.

### The shape that was not chosen

The [first version](https://github.com/lucasthevenet/arcadekit/blob/faaa36b/design/input/DESIGN.md#shape-a-the-action-names-its-default-devices-the-view-names-places-on-the-screen) shows the same games with the devices inside the declaration.

| | Devices in the declaration | Contract and layer |
| --- | --- | --- |
| Places to touch before a key jumps | 1 | 3: the contract, the table, the layer |
| Rules free of devices | No | Yes |
| Two players | The second is an exception to the first | Both alike |
| A preset | A form of its own | Another `Input.bind` |
| The list of what a page samples | Written by hand | Follows from the layer |
| A test of the rules | Carries keys it does not use | Has none |

## 7. What it costs

### What goes and what replaces it

| Deleted | Instead |
| --- | --- |
| Sources in `Input.axis([…])` and `Input.button([…])` | `Input.bind(Pad, { … })` |
| `seats` of `axis` and `button` | One table for each seat in `Input.layerSeats` |
| `input`, `seats` and `pads` of `Browser.run`, `Browser.attach` and `Story.run` | `Input.layer`, `Input.layerSeats` |
| `Input.bind(action, ...sources)` | `Input.bind(group, { … })` |
| `Input.choice`, and a choice in `Input.pressed`, `Input.press` and `Input.drive` | `Message.player`, `Node.told`, `Seat.tell`, `Player.drive` |
| `input` of `Replica.define` for choices, `choice` and `maxChoices` of `Property` | `accepts`, `message` and `maxMessages` |
| `keys.rebind(action, sources)`, `keys.sources(action)` | `keys.change`, `keys.use`, `keys.slots` |
| `Input.layerBindings` | `Input.layerStore` |
| `Input.click(options)`, `surface`, `zone`, `hover`, the type `Zone` | `Input.pointerDown(options)`, `h.hold(action)`, or the position in the game's own units |
| `Input.press` in the view examples of the guides | The action itself. `Input.press` stays for nodes |

`UI.Keys` splits in the same way: the contract keeps its name, and `UI.DefaultKeys` is its table.

### Costs

- **Every page needs a layer.** That is one more file or a few more lines for the smallest game. The guide for the first game has to explain it.
- **It touches about 250 files**, counting tests, examples and guides: 129 of them name devices in a declaration. Most of it is mechanical, and I would do it with a script and put its output in a commit of its own.
- **A page that relied on a press beside its canvas loses it.** I know of one: `landing` removes its canvas when the ball lands, and "Again" listens to a bare `click()`. Space and the button still work, and that source goes.
- **`zone` goes also where it was no control**: the paddle court of `server`, which gets a factor, and the sonar of `replication`.
- **ion-rush gets real buttons** in place of its four zones, with `pointer-events: auto`, because its HUD turns pointers off.

### The weakest points

1. **`[]` for a button that only the page has.** `Input.bind(Hud, { Close: [] })` looks odd, and 24 of the 150 buttons in the fixtures and ion-rush need it. I would keep it, because an action that is left out should be a mistake. Today `Input.button()` compiles whether the empty list was meant or forgotten.
2. **Seats that come from two layers are not checked against each other.** Inside one `layerSeats` every seat must have every action. If two layers describe different numbers of seats, the types cannot see it, so the host says it once at the start.
3. **HTML that covers the canvas makes the game deaf** until it has `pointer-events: none`, without a message. It shows at the first tap and has an ordinary fix. The guides must say it where they first put a HUD over a game.
4. **An element with both `h.hold(Pad.Boost)` and `on("click", Pad.Boost)` presses twice.** The author wrote both on one line, but it is the same fault.
5. **`Message.player` comes back** two redesigns after it went. Section 4 says what is different. If you expect views to call into a match in more ways than this, tell me, because then a method with a schema deserves a design of its own.

### What does not change

Frames, checkpoints and rollback keep their form. A hold is `{ held, pressed }`, like a key. A vector is two ordinary axes with the ids `Walk.Move.x` and `Walk.Move.y`, and names may not contain a dot today, so nothing can collide. `Input.read` shortens it to 1 from the two numbers in the frame, so every machine gets the same result and a client that sends (1, 1) is no faster. `global`, `repeat` and `Input.map` work as before.

## 8. Stages

Each is a pull request with its changeset, its rows in the migration guide and its lines in `packages/arcadekit/test/gone.contract.ts`.

1. **One owner. Done.** The rule for pointers, clicks and wheels in `surface.ts`, and the log line. No name changes, and `surface` and `zone` still work. The test in the appendix fails today. It gets rows for a finger, an icon, a clickable `div` around and beside the picture, a drag in each direction, a press that starts outside, a wheel over a list, and a page without a canvas. The paragraph in the input guide that explains the trap goes.
2. **A bad saved binding costs only itself. Done.** The store decodes entry by entry.
3. **Keys that can be exchanged. Done.** `slots`, `change`, `listen` for one slot, `cancel` and `reset` for one action. It works on today's declarations, so players get it before the large change. `harbor` gets a settings screen with a row for each slot. Tests: the gamepad survives a new key, each end of an axis, an exchange inside a group, two groups that share a key, and a reload.
4. **`Message.player`. Done.** It replaces `Input.choice`, with `told`, `tell`, `Player.drive` and `capture`. A recording made before it plays the same after it, which is a test.
5. **`hold`. Done.** `h.hold`, and `hold` of `UI.Button` and `UI.control`. ion-rush and the fixtures `rollback`, `worker`, `constraints` and `testing` moved to it. Two things were settled on the way. One axis runs across its element, and `along: "y"` turns it. The innermost of an element that holds, a native control and a picture has the pointer, so a button in a held element keeps its press.
6. **Contract and layer. Done.** `Input.bind`, `Input.layer`, `Input.layerSeats`, `Input.layerStore` and `keys.use`. `click` becomes `pointerDown`, and `surface`, `zone` and `hover` go. Needs stages 1, 4 and 5. It is the large one, and so it comes when nothing else is mixed into it. Settled on the way: a mouse button keeps its name as the first argument, as in `Input.pointerDown("Right", { device })`; a mouse that rests over HTML keeps its last place on the picture, and of several fingers the first one aims; `keys.use` takes a table of `Input.bind` for the group; and the paddle of `server` aims over the whole picture.
7. **`Input.vector`. Done.** With `bind`, `read`, `drive`, `map`, `capture` and `hold`, and in a system of `World`. Settled on the way: of several players the longest vector counts, and not the strongest of each axis; the dead zone is that of sticks and held elements, so a stick that rests beside its center does not bend the way of a key; an element that holds a vector keeps the way to a finger beyond its edge; and `Walk.Move` stands for both axes in `slots`, `label` and `reset`.

Stages 1 to 3 repair faults that players meet, and are worth having even if the rest is refused.

## 9. What other libraries do

| | What it does | What fits here |
| --- | --- | --- |
| **Effect, `Toolkit`, `HttpApi`, `RpcGroup`** | `make` declares, `toLayer` or `HttpApiBuilder.group` implements, and a missing layer does not compile | All of it. This is section 3 |
| **Godot, order of events** | `_input`, then the GUI (`_gui_input`), then `_unhandled_input`, which it recommends for the game | The order: the page first, then the game. Not the mechanism: a node that consumes an event during a tick would make the result depend on the order of nodes, and a frame has to be complete before the tick |
| **Godot, `mouse_filter` and `accept_event()`** | A `Control` stops the pointer by default | "Stop by default" is the rule for HTML. `pointer-events: none` is its *ignore* |
| **Godot, `Input` polling** | `is_action_pressed` is not stopped by the GUI | The same trap as ours. Here, reading and hearing come from one frame, so one rule fixes both |
| **Godot, InputMap** | Actions apart from their events, `action_erase_event` and `action_add_event` at run time | The split, with types. `change` is the two in one step, so an action is never without its key, and the page saves it |
| **Godot, `get_vector`** | A length of at most 1, and a round dead zone | Both. As a declaration here, because rebinding, bots and the wire need to know the action |
| **Godot, `TouchScreenButton`** | A node with an `action` that it holds | This is `hold` |
| **Unity, rebinding** | Listens for the kind of control that the action expects, and saves only the overrides, as JSON | Both |
| **Unity, UI and game** | Its manual says that nothing prevents both from using the same click, and that by default both do | A warning |
| **leafwing (Bevy)** | The kind of control is on the action, and devices are in an `InputMap`. Version 0.15 removed its API for consuming input as too complex | The split again, and a reason for a rule about ownership instead of an API for consuming |

Sources: Effect's [Toolkit](https://github.com/effect-ts/effect/blob/effect@4.1.0/packages/effect/MCP.md) and [HttpApi](https://github.com/effect-ts/effect/blob/effect@4.1.0/packages/effect/HTTPAPI.md), Godot's [input events](https://docs.godotengine.org/en/stable/tutorials/inputs/inputevent.html), [`InputMap`](https://docs.godotengine.org/en/stable/classes/class_inputmap.html) and [`TouchScreenButton`](https://docs.godotengine.org/en/stable/classes/class_touchscreenbutton.html), Unity on [rebinding](https://docs.unity3d.com/Packages/com.unity.inputsystem@1.1/manual/ActionBindings.html#interactive-rebinding), [saving it](https://docs.unity3d.com/Packages/com.unity.inputsystem@1.20/manual/save-load-rebinds.html) and [input target ambiguity](https://docs.unity3d.com/Packages/com.unity.inputsystem@1.20/manual/handling-input-target-ambiguity.html), and leafwing's [release notes](https://github.com/Leafwing-Studios/leafwing-input-manager/blob/main/RELEASES.md).

## 10. Rejected

- **Make `surface: true` the default and change nothing else.** It fixes the click on a HUD. It leaves the press from outside, the wheel, the aim, the zones, and a page without a canvas that is silent.
- **The page's controls are a list of tags and roles, and the rest is the game's.** It has to guess about panels and backgrounds, a clickable `div` from another library still presses twice in silence, and adding the first canvas to a page changes who owns the rest of it.
- **Merge two presses that come close together.** It hides the double press, leaves the wrong `Boost` under Pause, and loses fast presses that were meant.
- **Respect `preventDefault` on a pointer**, as keys do. Pages use it on `pointerdown` to keep the focus or to stop a selection, and that must not switch the game off.
- **Default devices in the contract that a layer may replace.** It saves the layer in small games, and then there are two places to look for a key, and a page without its layer compiles.
- **Save each exchange as "Space became K".** It would follow new defaults of the same action more closely, but it needs a new stored form, and its meaning depends on defaults that may be gone.
- **Refuse a key that is taken, or take it away from the other action.** The first sends the player to look for the other action. The second leaves an action without a key, which is easy to miss before a match.

## Appendix: the reproduction

This is the core of the test of stage 1. It ran against f911937: the first three cases fail with 2, 1 and 1, and the last one passes. The whole test is [`packages/arcadekit/test/browser/owner.test.ts`](../../packages/arcadekit/test/browser/owner.test.ts).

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
