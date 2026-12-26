---
title: "Lay out a HUD"
topics: [core, browser]
---

Controls are nodes of a page that have a size. `arcadekit/ui` has labels, bars, pictures and the containers that arrange them. They are laid out by Arcadekit and drawn with whatever [renderer](/guides/renderers/) the page has, so a HUD looks the same over Canvas, PixiJS or WebGPU. [HTML](/guides/ui/) stays the better choice for text that a player selects or a form.

```ts
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

class Craft extends Node.Service<Craft>()("Craft", {
  make: Effect.fnUntraced(function*() {
    const health = yield* Node.state(100)
    yield* Node.every("1 second", health.update(n => Math.max(0, n - 1)))
    return { health: health.get }
  })
}) {}

class Status extends Node.Service<Status>()("Status", {
  make: Effect.fnUntraced(function*(craft: Node.Observed<typeof Craft>) {
    yield* UI.column({ align: { x: "start", y: "end" }, margin: 16, gap: 4 })
    yield* UI.Label.add("Text", { text: Effect.map(craft.health, health => `Hull ${health}%`) })
    yield* UI.ProgressBar.add("Bar", { label: "Hull", value: Node.between(craft.health), max: 100, minWidth: 180 })
  })
}) {}

class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Session.local(Node.simulation(Craft)))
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
  make: Effect.fnUntraced(function*() {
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

## The controls

| Control | What it is |
| --- | --- |
| `UI.Label` | A text. `wrap` breaks it at the width it is given, `maxWidth` cuts it with an ellipsis, and `heading: 1` makes it a title |
| `UI.ProgressBar` | How much there is of something, from 0 to `max` |
| `UI.TextureRect` | A picture. `fit` is `"contain"`, `"cover"` or `"stretch"`. `label` says what it shows, or is `null` when it only decorates |
| `UI.control` | What makes a node of your own a control. Draw with `Draw2D` from 0, 0 to the `size` it gives |

```ts
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fnUntraced(function*({ on }: { readonly on: Node.Reading<boolean> }) {
    const label = Effect.map(on, on => on ? "On" : "Off")
    yield* UI.control({ role: "image", label, size: { width: 16, height: 16 }, align: { x: "start", y: "center" } })
    yield* Draw2D.Circle.add("Bulb", { x: 8, y: 8, radius: 8, fill: Effect.map(on, on => on ? "gold" : "#444") })
  })
}) {}
```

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

`story.ui(view).all` gives every control with its `role`, `name`, `value` and `rect`, from back to front.
