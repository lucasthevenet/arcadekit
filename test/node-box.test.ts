/** A box holds what a node puts in it. What is declared in there is of the node that writes it. */
import { Context, Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { load, save } from "../packages/arcadekit/src/internal/kernel/checkpoint.js"
import { program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Input as Frames } from "../packages/arcadekit/src/internal/kernel/records.js"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"

const Pad = Input.actions("Pad", { Add: Input.button([Input.key("KeyA")]), End: Input.button([Input.key("KeyE")]) })
const size = [100, 100] as const
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)

/** Something with a signal and a number, which a node in a box would otherwise have to hand up. */
class Knob extends Node.Service<Knob>()("Knob", {
  make: Effect.fnUntraced(function*() {
    const turned = yield* Node.signal<number>(), count = yield* Node.state(0)
    return { turned, count: count.get, turn: Effect.andThen(count.update(n => n + 1), Effect.flatMap(count.get, n => turned.emit(n))) }
  })
}) {}

it("belongs to the node that fills it, with its state, its handlers and its end", () => run(Effect.gen(function*() {
  const ended: string[] = []
  class Desk extends Node.Service<Desk>()("Desk", {
    make: Effect.fnUntraced(function*() {
      const knob = yield* Node.box("Left", Effect.void, Node.box("Deep", Effect.void, Effect.gen(function*() {
        const heard = yield* Node.state(0)
        const knob = yield* Knob.add("Knob")
        yield* Node.connect(knob.turned, n => n < 3 ? heard.set(n) : Node.free)
        yield* Node.fork(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => void ended.push("desk"))), Effect.never))
        return { ...knob, heard: heard.get }
      })))
      // A box has names of its own.
      yield* Node.box("Right", Node.fork(Effect.never), Knob.add("Knob"))
      return { turn: knob.turn, heard: knob.heard, self: yield* Node.self }
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      const desks = yield* Node.group("Desks", Desk), knobs = yield* Node.state(0)
      yield* Node.connect(Seat.anyone.pressed(Pad.Add), Effect.fnUntraced(function*() {
        const [desk] = yield* desks.all
        if (!desk) return yield* Effect.asVoid(desks.spawn())
        // What is in a box is a part of the node that filled it.
        if (Option.isSome(yield* Node.part(desk.self, Knob))) yield* knobs.update(n => n + 1)
        yield* desk.turn
      }))
      return { heard: Effect.flatMap(desks.all, all => Effect.forEach(all, desk => desk.heard)), knobs: knobs.get }
    })
  }) {}
  const story = yield* Story.run(Browser.surface(Page, { size }), { input: [Pad] })
  const press = Effect.andThen(story.press(0, Pad.Add), Effect.all([story.read(page => page.heard), story.read(page => page.knobs)]))
  expect(yield* press).toEqual([[0], 0])
  expect(yield* press).toEqual([[1], 1])
  expect(yield* press).toEqual([[2], 2])
  expect(ended).toEqual([])
  // The box asks to end, and that ends the desk.
  expect(yield* press).toEqual([[], 3])
  expect(ended).toEqual(["desk"])
})))

it("moves and hides what is in it, and nothing else", () => run(Effect.gen(function*() {
  const dot = (name: string) => Draw2D.Circle.add(name, { x: 0, y: 0, radius: 1, fill: name })
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* dot("before")
      yield* Node.box("Moved", Node2D.place({ x: 5, y: 7 }), Effect.gen(function*() {
        yield* dot("moved")
        // This is drawn for the page, and not for the box.
        yield* Canvas.paint(h => h.circle("page", { x: 0, y: 0, radius: 1, fill: "page" }))
      }))
      yield* Node.box("Hidden", Draw2D.item({ visible: false }), dot("hidden"))
      yield* dot("after")
    })
  }) {}
  const at = (nodes: readonly Canvas.Node[], x = 0): readonly (readonly [string, number])[] => nodes.flatMap(node =>
    node._tag === "Circle" ? [[node.fill, x] as const] : node._tag === "Group" ? at(node.children, x + (node.transform?.[6] ?? 0)) : [])
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  expect(at(story.paint(view) as readonly Canvas.Node[])).toEqual([["page", 0], ["before", 0], ["moved", 5], ["after", 0]])
})))

it("gives what is in it the services that are around it", () => run(Effect.gen(function*() {
  const Accent = Context.Reference<string>("test/Accent", { defaultValue: () => "white" }), seen: string[] = []
  class Sign extends Node.Service<Sign>()("Sign", {
    make: () => Effect.map(Accent, color => void seen.push(color))
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* Sign.add("Sign")
      yield* Node.box("Red", Effect.void, Effect.provideService(Sign.add("Sign"), Accent, "red"))
      yield* Node.box("Blue", Sign.add("Own"), Effect.void).pipe(Effect.provideService(Accent, "blue"))
    })
  }) {}
  yield* Story.run(Browser.surface(Page, { size }))
  expect(seen).toEqual(["white", "red", "blue"])
})))

describe("in a game", () => {
  class Bolt extends Node.Service<Bolt>()("Bolt", {
    make: Effect.fnUntraced(function*() {
      const at = yield* Node2D.place({ x: 0, y: 0 })
      yield* Node.process(at.update(p => ({ ...p, x: p.x + 1 })))
    })
  }) {}
  class Tank extends Node.Service<Tank>()("Tank", {
    make: Effect.fnUntraced(function*() {
      const shots = yield* Node.state(0), at = yield* Node2D.place({ x: 100, y: 0 })
      yield* Node.process(at.update(p => ({ ...p, x: p.x + 10 })))
      const gun = yield* Node.box("Turret", Node2D.place({ x: 7, y: 0 }), Effect.gen(function*() {
        const bolts = yield* Node.group("Bolts", Bolt)
        yield* Node.every("50 millis", Effect.andThen(shots.update(n => n + 1), bolts.spawn()))
        yield* Knob.add("Knob")
        return bolts
      }))
      yield* Node.connect(Player.anyone.pressed(Pad.End), () => gun.free())
    })
  }) {}
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.fnUntraced(function*() {
      const tanks = yield* Node.group("Tanks", Tank)
      yield* Node.connect(Player.anyone.pressed(Pad.Add), () => tanks.spawn())
    })
  }) {}

  it("is saved, loaded and rolled back with the node that filled it", () => {
    const open = () => program(Node.simulation(Field, { input: [Pad] }), { services: Context.empty() })
    const quiet: Frames = { players: present(["0"]), frames: {} }
    const press = (name: keyof typeof Pad): Frames => ({ players: present(["0"]), frames: { "0": Input.raise(Input.neutral, Pad[name]) } })
    const inputs = [quiet, press("Add"), quiet, quiet, quiet, quiet, press("Add"), quiet, press("End"), quiet, quiet, quiet, quiet]
    const play = (game: ReturnType<typeof open>, from: ReturnType<typeof game.start>, list = inputs) =>
      list.reduce((state, input) => game.tick(state, input), from)
    const game = open(), end = save(game, play(game, game.start(present(["0"]), 1)))
    expect(end).toContain('"Turret"')
    let state = game.start(present(["0"]), 1)
    inputs.forEach((input, i) => {
      const other = open()
      expect(save(other, play(other, load(other, save(game, state)), inputs.slice(i)))).toBe(end)
      const next = game.tick(state, input)
      // Another prediction, in which nothing is pressed, from a tick on which the tank may not be there yet.
      play(game, state, [quiet, quiet, quiet, quiet])
      state = next
    })
    expect(save(game, state)).toBe(end)
  })
})
