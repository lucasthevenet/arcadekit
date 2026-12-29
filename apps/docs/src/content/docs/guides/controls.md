---
title: "Lay out a HUD"
topics: [core, browser]
---

Controls are nodes of a page that have a size. `arcadekit/ui` has labels, bars, pictures, buttons, sliders, text fields and the containers that arrange them. They are laid out by Arcadekit and drawn with whatever [renderer](/guides/renderers/) the page has, so a HUD looks the same over Canvas, PixiJS or WebGPU. [HTML](/guides/ui/) stays the better choice for text that a player selects or a form.

```ts
import { Effect } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

class Craft extends Node.Service<Craft>()("Craft", {
  make: Effect.gen(function*() {
    const health = yield* Node.state(100)
    yield* Node.every("1 second", health.update(n => Math.max(0, n - 1)))
    return { health: health.get }
  })
}) {}

class Status extends Node.Service<Status>()("Status", {
  make: Effect.fn(function*(craft: Node.Observed<typeof Craft>) {
    yield* UI.column({ align: { x: "start", y: "end" }, margin: 16, gap: 4 })
    yield* UI.Label.add("Text", { text: Effect.map(craft.health, health => `Hull ${health}%`) })
    yield* UI.ProgressBar.add("Bar", { label: "Hull", value: Node.between(craft.health), max: 100, minWidth: 180 })
  })
}) {}

class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", Node.simulation(Craft))
    yield* Node.follow(Craft, Status, { in: match })
  })
}) {}
const PageView = Browser.surface(Page, { size: "fill", label: "Canyon" })

export const play = (element: Element) =>
  Effect.runFork(Browser.run(PageView, element).pipe(Effect.provide(Canvas.layer), Effect.scoped))
```

`Status` follows the craft, so its column comes and goes with it. Like the props of any node that draws, those of a control can be an Effect that is asked before each frame.

## Say where a control lies

Whatever holds a control gives it a cell, and the control says how it lies in there.

| Prop | What it says |
| --- | --- |
| `align: { x, y }` | `"start"`, `"center"`, `"end"`, or `"fill"`, which is what it does without this |
| `margin` | Room that stays free around it: one number, or `{ left, right, top, bottom }` |
| `grow` | Its share of the room that is left in a row or a column |
| `minWidth`, `minHeight`, `maxWidth`, `maxHeight` | How small and how large it can be |
| `visible` | Without it, the control takes no room and is not drawn |

What the cell is depends on what is around the control.

| The control is | Its cell |
| --- | --- |
| In a container | What the container gives it |
| In no container | The whole surface |
| Carried by a [`Node2D` place](/guides/nodes/#draw-it), or following something that has one | That point, such as a name over a tank |
| Below a `Draw2D.layer` | The whole surface, whatever is around the layer. Menus use this |

There is nothing else to learn, such as anchors. A bar at the lower left is `align: { x: "start", y: "end" }` with a `margin`.

## Put controls into containers

`UI.column`, `UI.row`, `UI.grid` and `UI.stack` say it of the node that is being made: *this node is a column*. `UI.Column`, `UI.Row`, `UI.Grid` and `UI.Stack` take the same props and make a *part* of the node one, without a class for it.

```ts
class Scores extends Node.Service<Scores>()("Scores", {
  make: Effect.gen(function*() {
    const points = yield* Node.state(0)
    yield* UI.column({ align: { x: "end", y: "start" }, margin: 16, skin: "panel", label: "Scores" })
    yield* UI.Label.add("Title", { text: "Scores", heading: 3 })
    yield* UI.Row.add("Mine", { gap: 24 }, Effect.gen(function*() {
      yield* UI.Label.add("Name", { text: "Ada", grow: 1 })
      yield* UI.Label.add("Points", { text: Effect.map(points.get, String) })
      yield* Node.every("1 second", points.update(n => n + 1))
    }))
  })
}) {}
```

- **A container holds, and does not own.** The `Node.every` above is a timer of `Scores`, as with [`Node.box`](/guides/nodes/#put-a-part-of-a-node-into-a-box).
- **Nodes that are no controls are looked through.** The members of a `Node.group` or a `Node.follow` in a column are its rows, and they come and go with the group.
- **A place moves a control without a new layout.** Use a `Node2D` place on a control in a container to let it shake.
- **When there is no room**, texts that wrap and pictures get smaller. Everything else keeps the size it needs.
- **`skin`** paints something behind the container: a colour with `radius` and `stroke`, a picture whose borders keep their size, or `"panel"` for the one of the theme.

## Show a long list

`UI.Scroll` shows a part of what is in it, and scrolls the rest into it with a wheel, a finger or the focus. `Node.each` keeps one child for each item of a list. A child stays as long as its key does, and reads the newest item from its props.

```ts
interface Room { readonly id: string; readonly name: string; readonly players: number }

class RoomRow extends Node.Service<RoomRow>()("RoomRow", {
  make: Effect.fn(function*(room: Node.Reading<Room>) {
    const label = Effect.map(room, ({ name, players }) => `${name} (${players} of 4)`)
    const join = yield* UI.Button.add("Join", { label, disabled: Effect.map(room, ({ players }) => players === 4) })
    yield* Node.connect(join.pressed, () => Effect.flatMap(room, ({ id }) => Effect.log(`Join ${id}`)))
  })
}) {}

class Rooms extends Node.Service<Rooms>()("Rooms", {
  make: Effect.gen(function*() {
    const rooms = yield* Node.state<readonly Room[]>([])
    yield* UI.Scroll.add("List", { label: "Rooms", margin: 24 },
      UI.Column.add("Rows", { gap: 4 }, Node.each("Room", RoomRow, rooms.get, room => room.id)))
    return { rooms }
  })
}) {}
```

- **Give it a size from outside**, such as its cell, `grow` in a column or `maxHeight`. Otherwise it is as large as what is in it.
- **`axis`** is `"y"`, `"x"` or `"both"`.
- **What has the focus stays in sight** until the player scrolls away from it. The arrows leave the list at its end.
- **A text without buttons** gets the focus itself, so that arrows scroll it.
- **Each row is laid out in each frame**, also those out of sight. That is fine for some hundreds. Show a part of a longer list, such as one page of it.

For the nodes of a game, use `Node.follow` in the list instead of `Node.each`.

## The controls

| Control | What it is |
| --- | --- |
| `UI.Label` | A text. `wrap` breaks it at the width it is given, `maxWidth` cuts it with an ellipsis, and `heading: 1` makes it a title |
| `UI.ProgressBar` | How much there is of something, from 0 to `max` |
| `UI.Button` | Something to use, with its `label` or what you put inside. It says when it was `pressed` |
| `UI.Slider` | A number that the player sets, from `min` to `max` in steps of `step` |
| `UI.TextField` | One line that the player writes in |
| `UI.TextureRect` | A picture. `fit` is `"contain"`, `"cover"` or `"stretch"`. `label` says what it shows, or is `null` when it only decorates |
| `UI.Html` | A part of the page in HTML |
| `UI.control` | What makes a node of your own a control. Draw with `Draw2D` from 0, 0 to the `size` it gives |

```ts
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fn(function*({ on }: { readonly on: Node.Reading<boolean> }) {
    const label = Effect.map(on, on => on ? "On" : "Off")
    yield* UI.control({ role: "image", label, size: { width: 16, height: 16 }, align: { x: "start", y: "center" } })
    yield* Draw2D.Circle.add("Bulb", { x: 8, y: 8, radius: 8, fill: Effect.map(on, on => on ? "gold" : "#444") })
  })
}) {}
```

## Let a player use them

A button is a part of its node, which hears that it was `pressed`. A slider shows and sets a `value` that you own, such as a `Node.state`.

```ts
class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.gen(function*() {
    const volume = yield* Node.state(0.8)
    yield* Seat.anyone.capture("all")
    yield* Draw2D.layer
    yield* UI.column({ align: { x: "center", y: "center" }, skin: "panel", minWidth: 240, label: "Paused" })
    yield* UI.Label.add("Title", { text: "Paused", heading: 1 })
    yield* UI.Slider.add("Volume", { label: "Volume", value: volume, step: 0.1 })
    const resume = yield* UI.Button.add("Resume", { label: "Go on" })
    yield* Node.connect(resume.pressed, () => Node.free)
  })
}) {}

const playWithKeys = (element: Element) =>
  Effect.runFork(Browser.run(PageView, element).pipe(Effect.provide([Canvas.layer, Input.layer(UI.DefaultKeys)]), Effect.scoped))
```

| A player has | What it does |
| --- | --- |
| A mouse or a finger | Presses a control and lets go on it. The game under it hears nothing of that press |
| A gamepad, or arrows and Enter | Moves the focus to the next control that way and uses it, with the actions of `UI.Keys` |
| Tab, or a screen reader | Goes through elements that lie where the controls are drawn, which nobody sees |

`UI.DefaultKeys` is the table for `UI.Keys`. Give it to `Input.layer`, or [write your own](/guides/input/#say-which-keys-do-it). Its actions can be [rebound](/guides/input/#rebind-controls) like all others.

- **A menu holds the focus while it holds back the keys.** Use `Seat.anyone.capture("all")`, which also stops every press outside of it, or `Seat.anyone.capture([UI.Keys])`. The first control gets the focus, or the one whose `focus` you yield in `make`. It is where it was before when the menu is gone.
- **Without such a node, arrows belong to the game.** Only Tab, a screen reader or `focus` gives a control of a HUD the focus, and then `Enter` and `Space` use it and do not fire.
- **What has a skin is not pressed through.** A container without one lets a press go on to what is behind it.
- **`disabled`** takes a control out of all this, and dims it.
- **`live: true`** on a label lets a screen reader say it each time it changes.
- **Cancel is yours.** Connect `Seat.anyone.pressed(UI.Keys.Cancel)` in the menu to close it.

A menu in HTML has the same keys with [`UI.cursor`](/guides/ui/#build-a-menu).

For a control of your own, `UI.control({ role: "button", label })` gives `pressed`, `focus` and `now`, which says whether it is `hovered`, `held`, `focused` or `disabled`. Without `now` it still gets the line around it when it has the focus.

### Hold an action with a control

A button with `hold` keeps an action of the game down for as long as a player presses it, such as a brake for a thumb. With `pressed` it is only told afterwards that it was used.

```ts
const Drive = Input.actions("Drive", {
  Steer: Input.axis(), Brake: Input.button(), Look: Input.vector()
})

const pedals = Effect.gen(function*() {
  yield* UI.Button.add("Brake", { label: "Brake", hold: Drive.Brake })
  yield* Node.box("Wheel", UI.control({
    role: "image", label: "Wheel", hold: Drive.Steer, size: { width: 160, height: 48 }
  }), Draw2D.Rect.add("Rim", { width: 160, height: 48, fill: "gray" }))
  yield* Node.box("Stick", UI.control({
    role: "image", label: "Look around", hold: Drive.Look, size: { width: 72, height: 72 }
  }), Draw2D.Circle.add("Base", { x: 36, y: 36, radius: 36, fill: "gray" }))
})
```

It lasts until the pointer lifts, wherever it goes, or for as long as `UI.Keys.Accept` is down. A control of your own can hold an axis, which is 0 in its middle and 1 at the right edge, or at the lower one with `along: "y"`. It can also hold a vector, which points from its middle to the finger. In HTML the same is [`h.hold`](/guides/input/#hold-an-action-with-an-element).

## Let a player write

A field shows and sets a `value` that you own, while the player writes. `submitted` hears Enter.

```ts
class Profile extends Node.Service<Profile>()("Profile", {
  make: Effect.gen(function*() {
    const name = yield* Node.state("")
    yield* UI.column({ align: { x: "center", y: "center" }, skin: "panel", minWidth: 280, label: "Profile" })
    const field = yield* UI.TextField.add("Name", {
      label: "Your name", value: name, placeholder: "Ada", maxLength: 20, autocomplete: "nickname"
    })
    const save = yield* UI.Button.add("Save", { label: "Save", disabled: Effect.map(name.get, name => name === "") })
    const done = Effect.flatMap(name.get, name => Effect.log(`Hello ${name}`))
    yield* Node.connect(field.submitted, () => done)
    yield* Node.connect(save.pressed, () => done)
    return { name: name.get }
  })
}) {}
```

It is an `<input>` in a skin that is drawn. So the caret, the selection, the clipboard, spelling, the keyboard of a phone and methods for writing other scripts work as in every field of the browser.

- **The game hears nothing of what is written.** In a menu, up, down and Escape still leave the field or the menu.
- **The value is what your state keeps.** A `set` that makes all letters large, or cuts what is too long, changes the text in the field, and the caret stays where it is.
- **`type`** is `"text"`, `"password"`, `"email"` or `"search"`.

## Put HTML into it

`UI.Html` is a control with HTML in it. Use it for what the browser does better: an article with links, text to copy, a date picker. Its view is one of [`Browser.node`](/guides/ui/), and an Effect in it runs in the node that writes it.

```ts
class News extends Node.Service<News>()("News", {
  make: Effect.gen(function*() {
    const likes = yield* Node.state(0)
    yield* UI.row({ margin: 24, gap: 24 })
    yield* UI.Html.add("Article", { grow: 1 }, Effect.fn(function*(h) {
      return h.article(
        h.h2("The canyon opens"),
        h.p("Read the ", h.a.attr("href", "https://example.com/notes").children("notes"), "."),
        h.button.on("click", likes.update(n => n + 1)).children(`${yield* likes.get} likes`)
      )
    }))
    yield* UI.Button.add("Back", { label: "Back", align: { y: "start" } })
  })
}) {}
```

- **It takes the room of its cell** and scrolls when there is more in it. The layout does not know how large its content is, so give it `grow`, or a `minWidth` and `minHeight`.
- **It begins with the font and the colour of the theme.** Beyond that, the styles of your page count.
- **It is drawn in its place** among the controls, as a field is, with `Canvas` and with `Pixi`. A control that lies over it takes the click there. This needs a browser that [draws elements in a canvas](https://github.com/WICG/html-in-canvas), such as Chrome.
- **In other browsers it lies over the canvas**, and nothing in your code changes. A control that is drawn over it cuts a hole in it. What you draw there with `Draw2D` alone, such as a shade over the whole surface, is then behind it, so do not depend on that.
- **Its size is in the units of the surface**, and it is scaled with the canvas.

You do not need it for screen readers. Every control has an element for them already.

## Change how they look

`UI.Theme` is a service with the fonts, colours and gaps that controls use. Give another one to a part of the page, as you give any service.

```ts
const large = Effect.map(UI.Theme, theme => ({ ...theme, text: { ...theme.text, font: "24px serif" } }))
const LargeScores = Scores.add("Scores").pipe(Effect.provideServiceEffect(UI.Theme, large))
```

## Test where they are

`story.ui` lays a surface out without a browser and finds a control by what it is and what it is called. Without a browser there are no fonts, so each letter is half as wide as the font is high.

```ts
import { expect, it } from "@effect/vitest"
import { Story } from "arcadekit/testing"

it.effect("shows the hull at the lower left", () => Effect.gen(function*() {
  const story = yield* Story.run(PageView)
  yield* story.tick(60)
  const hull = yield* story.ui(PageView, { size: [800, 600] }).find("progressbar", "Hull")
  expect(hull.value).toBe(99)
  expect(hull.rect).toEqual({ x: 16, y: 572, width: 180, height: 12 })
}).pipe(Effect.provide(Canvas.layer), Effect.scoped))
```

The control that `find` gives has a `wheel({ y })` and a `tap`, which presses it as a pointer does and dies when something else lies over it. For a field it has `type("Grace")`, which writes this in place of what is in it, and `enter`. Press `UI.Keys` with `story.press`, and read what has the focus with `story.ui(view).focused`.

`story.ui(view).all` gives every control with its `role`, `name`, `value` and `rect`, from back to front.
