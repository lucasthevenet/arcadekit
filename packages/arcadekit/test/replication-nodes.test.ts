/** The nodes of a match that a page is only shown, which it follows as it does those of a game. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Story } from "arcadekit/testing"

/** What a page can know: a hull, and the guns and the balloons on it. Both of those are a `Part`. */
class Hull extends Node.Contract<Hull>()("Hull", { name: Schema.String, x: Schema.Finite }) {}
class Part extends Node.Contract<Part>()("Part", { kind: Schema.Literals(["gun", "balloon"]), count: Schema.Int }) {}
class Rumour extends Node.Contract<Rumour>()("Rumour", { text: Schema.String }) {}
const FleetView = Replica.define({ name: "Fleet", version: 1, nodes: [Hull, Part] })

class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.fnUntraced(function*({ rate }: { readonly rate: number }) {
    const shots = yield* Node.state(0)
    yield* Node.process(shots.update(n => n + rate))
    return { shots: shots.get }
  })
}) {}
class Balloon extends Node.Service<Balloon>()("Balloon", { make: Effect.succeed({ count: 9 }) }) {}
/** No contract is for it, so what is on it looks as if it were on the ship itself. */
class Deck extends Node.Service<Deck>()("Deck", {
  make: (props: { readonly rate: number }) => Effect.andThen(Gun.add("Gun", props), Balloon.add("Balloon"))
}) {}
class Ship extends Node.Service<Ship>()("Ship", {
  make: Effect.fnUntraced(function*({ name, speed }: { readonly name: string; readonly speed: number }) {
    const x = yield* Node.state(0)
    yield* Node.process(x.update(x => x + speed))
    yield* Deck.add("Deck", { rate: speed + 1 })
    return { name, x: x.get }
  })
}) {}
class Fleet extends Node.Service<Fleet>()("Fleet", {
  make: Effect.gen(function*() {
    yield* Ship.add("Swift", { name: "Swift", speed: 1 })
    yield* Ship.add("Slow", { name: "Slow", speed: 0 })
  })
}) {}
const FleetGame = Node.simulation(Fleet, { players: 2 })

const asked: (Player.Id | null)[] = []
/** Ships hide in the fog between 3 and 6. */
const fog = Replica.perViewer(({ player }) => Effect.sync(() => {
  asked.push(player && player.id)
  return (x: number) => x > 3 && x < 6
}))
const shown = FleetView.project(FleetGame, [
  Replica.implement(Hull, Ship, Effect.fnUntraced(function*({ name, x }, viewer) {
    const hidden = yield* fog(viewer), at = yield* x
    return hidden(at) ? null : { name, x: at }
  })),
  Replica.implement(Part, Gun, ({ shots }) => ({ kind: "gun", count: shots })),
  Replica.implement(Part, Balloon, ({ count }) => ({ kind: "balloon", count }))
])

const made: string[] = []
class PartSight extends Node.Service<PartSight>()("PartSight", {
  make: ({ kind, count }: Node.Observed<typeof Part>) => Effect.succeed({ seen: Effect.all({ kind, count }) })
}) {}
class HullSight extends Node.Service<HullSight>()("HullSight", {
  make: Effect.fnUntraced(function*({ name, x }: Node.Observed<typeof Hull>) {
    made.push(yield* name)
    // It looks below its own hull alone.
    yield* Node.follow(Part, PartSight)
    return { name, x }
  })
}) {}
class Harbor extends Node.Service<Harbor>()("Harbor", {
  make: Effect.gen(function*() {
    const match = yield* Replica.watch("Fleet", shown)
    yield* Node.follow(Hull, HullSight, { in: match })
    return {
      hulls: match.all(Hull),
      ships: Effect.flatMap(Node.all(HullSight), Effect.forEach(({ name, x }) => Effect.all({ name, x }))),
      parts: Effect.flatMap(Node.all(PartSight), Effect.forEach(({ seen }) => seen))
    }
  })
}) {}
const names = (all: readonly { readonly name: string }[]) => all.map(({ name }) => name)

describe("a node of a match that is only shown", () => {
  it.effect("has a follower for as long as it is shown, and another one when it comes back", () => Effect.gen(function*() {
    made.length = 0
    const story = yield* Story.run(Browser.node(Harbor, h => h.main()))
    yield* story.tick(3)
    expect(names(yield* story.read(page => page.ships))).toEqual(["Swift", "Slow"])
    expect(yield* story.read(page => page.ships)).toEqual(yield* story.read(page => page.hulls))
    yield* story.tick(2)
    expect(names(yield* story.read(page => page.ships))).toEqual(["Slow"])
    yield* story.tick(3)
    // The order is that in which they were first shown.
    expect(names(yield* story.read(page => page.hulls))).toEqual(["Slow", "Swift"])
    expect(made).toEqual(["Swift", "Slow", "Swift"])
  }).pipe(Effect.scoped))

  it.effect("is below the nearest one that is shown, and several classes can be the same to a page", () => Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Harbor, h => h.main()))
    yield* story.tick(2)
    expect(yield* story.read(page => page.parts)).toEqual([
      { kind: "gun", count: 4 }, { kind: "balloon", count: 9 }, { kind: "gun", count: 2 }, { kind: "balloon", count: 9 }
    ])
  }).pipe(Effect.scoped))

  it.effect("follows no class that the match does not list", () => Effect.gen(function*() {
    class Gossip extends Node.Service<Gossip>()("Gossip", { make: (_: Node.Observed<typeof Rumour>) => Effect.succeed({}) }) {}
    class Tavern extends Node.Service<Tavern>()("Tavern", {
      make: Effect.gen(function*() {
        const match = yield* Replica.watch("Fleet", shown)
        yield* Node.follow(Rumour, Gossip, { in: match as never })
      })
    }) {}
    const opened = yield* Effect.exit(Effect.flatMap(Story.run(Browser.node(Tavern, h => h.main())), story => story.tick()))
    expect(opened._tag === "Failure" && String(opened.cause)).toContain("does not list Rumour, so no node of it can be followed")
  }).pipe(Effect.scoped))
})

it.effect("perViewer asks once for each viewer and tick, however many nodes want to know", () => Effect.gen(function*() {
  const session = yield* Session.run(FleetGame, { people: 2 }), plan = shown.bind()
  const all = ["0", "1", null].map(player => plan.open("fleet", player))
  for (let i = 0; i < 2; i++) {
    yield* session.tick()
    asked.length = 0
    for (const publisher of all) publisher.snapshot(session.confirmed)
    expect(asked).toEqual(["0", "1", null])
  }
}).pipe(Effect.scoped))
