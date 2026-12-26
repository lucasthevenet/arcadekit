/** What the view of a renderer is told about its surface and about the session it draws. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Watch extends Node.Service<Watch>()("Watch", {
  make: Effect.fnUntraced(function*() {
    const at = yield* Node.state(0)
    yield* Node.process(at.update(n => n + 1))
    return { at: at.get }
  })
}) {}
const WatchGame = Node.simulation(Watch)

it.effect("a view drawn inside another reads the size of that surface", () => Effect.gen(function*() {
  class Badge extends Node.Service<Badge>()("Badge", { make: () => Effect.succeed({}) }) {}
  class Frame extends Node.Service<Frame>()("Frame", { make: () => Badge.add("Badge") }) {}
  class Stage extends Node.Service<Stage>()("Stage", { make: () => Frame.add("Frame") }) {}
  const BadgeView = Canvas.node(Badge, h =>
    h.rect("badge", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#fff" }))
  const StageView = Canvas.node(Stage, { size: [320, 180] }, h => h.nodes(BadgeView))
  const story = yield* Story.run(Browser.node(Stage, h => h.div(h.viewport(StageView))))
  yield* story.tick(2)
  expect(JSON.stringify(story.paint(StageView))).toContain('"width":320,"height":180')
  // A surface that fills its element has the size of that element, and so has what is drawn on it.
  expect(JSON.stringify(story.paint(StageView, { size: [64, 48] }))).toContain('"width":64,"height":48')
}))

it.effect("a view inside a session is told the tick of that session, whichever one a surface draws", () => Effect.gen(function*() {
  class Room extends Node.Service<Room>()("Room", {
    make: () => Effect.map(Session.add("Watch", Session.local(WatchGame)), match => ({ match }))
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      const rooms = yield* Node.group("Rooms", Room)
      yield* rooms.spawn()
      // This session opens three ticks after the page, so the clocks differ.
      yield* Node.after(`${3 / 60} seconds`, rooms.spawn())
    })
  }) {}
  const told: (readonly [tick: number, at: number])[] = []
  const WatchView = Canvas.node(Watch, Effect.fnUntraced(function*(h, watch) {
    told.push([h.tick, yield* watch.at])
    return h.circle("watch", { x: h.lerp(watch => watch.at), y: 0, radius: 1, fill: "#fff" })
  }))
  const RoomView = Canvas.node(Room, (h, { match }) => h.session(match, WatchView))
  const PageView = Canvas.node(Page, { size: [10, 10] }, h => {
    told.push([h.tick, -1])
    return h.nodes(RoomView)
  })
  const story = yield* Story.run(Browser.node(Page, h => h.div(h.viewport(PageView))))
  yield* story.tick(6)
  const drawn = story.paint(PageView, { alpha: 0.5 })
  expect(told).toEqual([[6, -1], [6, 6], [3, 3]])
  // Each one moves between its own last two ticks, though the surface belongs to the page.
  expect(JSON.stringify(drawn).match(/"x":[\d.]+/g)).toEqual(['"x":5.5', '"x":2.5'])
}))
