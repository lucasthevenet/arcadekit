/** A page of a game with `authority: "server"` that runs ahead of its room: what it does itself, what it leaves to the room, and how it is corrected. */
import { Context, Effect, Exit, Fiber, Layer, Random, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Message, Mode, Node, Node2D, Player, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Tween } from "arcadekit/timeline"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Browser, Canvas } from "arcadekit/browser"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { compiledOf, type Game } from "../dist/internal/kernel/game.js"
import { present } from "../dist/internal/kernel/players.js"
import { program } from "../dist/internal/kernel/program.js"
import { greeting } from "../dist/internal/kernel/wire.js"
import type { View } from "../dist/internal/node/tree.js"
import { attend } from "../dist/server/attend.js"
import { Showing } from "../dist/server/showing.js"
import { Telling } from "../dist/server/telling.js"
import { hosted, type Play } from "./hosted.ts"
import { Drive, Shooter } from "./known-games.ts"

const Go = Input.actions("Go", { Do: Input.button(), Walk: Input.axis({ steps: 10 }), Menu: Input.button() })
const None = Context.empty() as Context.Context<never>
type Page = ReturnType<ReturnType<typeof hosted>["page"]>
type Asks = (root: any) => Effect.Effect<any, any, any>
const ask = (view: View<any>, what: Asks) => view.read(root => Effect.catch(what(root), () => Effect.succeed("?")) as Effect.Effect<any>)
/** What the page shows, and what it was told. */
const both = (page: Page, what: Asks) => {
  const eye = page.showing.eye(page.ids)!
  return [ask(eye.view, what), ask(eye.sure, what)]
}
class Chip extends Node.Service<Chip>()("Chip", {
  make: ({ n }: { readonly n: number }) => Effect.gen(function*() { return { n, self: yield* Node.self } })
}) {}
const once: Play = tick => ({ [Go.Do.id]: tick === 10 })
/** A match in which player 0 is told `delay` ticks late, and is ahead of the room by as much. */
function late(game: Game<any, any>, delay: number, play: Play, { players = ["0"], services = None, props = {} }: {
  readonly players?: readonly string[]; readonly services?: Context.Context<never>; readonly props?: unknown
} = {}) {
  const match = hosted(game, services, players, props, play), page = match.page(["0"]), way: Uint8Array[] = []
  const eye = () => page.showing.eye(page.ids)!
  return {
    match, page, eye,
    tick() {
      match.tick()
      page.telling.hear(match.news, page.ids, match.state)
      way.push(page.telling.packet(match.state)!)
      if (way.length <= delay) return
      page.showing.read(way.shift()!)
      page.ahead(2 * delay)
    },
    run(ticks: number) { for (let i = 0; i < ticks; i++) this.tick() }
  }
}

describe("what a page does ahead of its room", () => {
  /** Each press runs one of these. The secret is known to nobody here, and `mine` to its player. */
  const table = (rule: (its: {
    readonly secret: Node.HiddenState<number>; readonly score: Node.State<number>; readonly other: Node.State<number>
    readonly chips: Node.Group<{ readonly n: number }, { readonly n: number }>; readonly said: Node.Signal<number>; readonly fuse: Node.Timer
  }) => Effect.Effect<unknown, Known.Unknown, any>) => {
    class Own extends Node.Service<Own>()("Own", {
      make: Effect.gen(function*() {
        const secret = yield* Node.state(7, { known: Known.nobody }), score = yield* Node.state(0), other = yield* Node.state(0)
        const chips = yield* Node.group("Chips", Chip), said = yield* Node.signal<number>(), fuse = yield* Node.timer("1 second")
        yield* chips.spawn({ n: 100 })
        yield* Node.connect(Input.pressed(Go.Do), () => rule({ secret, score, other, chips, said, fuse }) as Effect.Effect<void>)
        return {
          score: score.get, other: other.get, secret: secret.get, left: fuse.left,
          chips: Effect.map(chips.all, all => all.map(({ n }) => n))
        }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", { make: Effect.map(Player.each("Seats", Own), seats => ({ seat: Effect.map(seats.all, ([first]) => first) })) }) {}
    return Node.simulation(Root, { input: [Go], authority: "server" })
  }
  const seat = (what: (seat: any) => Effect.Effect<any, any, any>): Asks => root => Effect.flatMap(root.seat, what)

  it("shows what its player does at once", () => {
    const it = late(table(({ score }) => score.update(n => n + 1)), 3, once)
    it.run(7)
    // The room is at tick 7, the page was told of tick 4 and runs tick 10.
    expect(it.eye().view.image.tick).toBe(10)
    expect(both(it.page, seat(({ score }) => score))).toEqual([1, 0])
    it.run(30)
    expect(both(it.page, seat(({ score }) => score))).toEqual([1, 1])
    // It was right all the time, so no tick ran twice.
    expect(it.page.showing.progress()).toMatchObject({ mispredicted: 0, rollbacks: 0 })
  })

  it("takes back all of a rule that asks for something it may not know", () => {
    const it = late(table(({ secret, score, other, chips, said, fuse }) => Effect.gen(function*() {
      yield* score.set(5)
      yield* said.emit(1)
      yield* chips.spawn({ n: 1 })
      yield* chips.free(({ n }) => n === 100)
      yield* fuse.start()
      yield* other.set(yield* secret.get)
    })), 3, once), all = seat(({ score, other, chips, left }) => Effect.all([score, other, chips, left]))
    it.run(7)
    const [view, sure] = both(it.page, all)
    expect(view).toEqual([0, 0, [100], 0])
    expect(sure).toEqual(view)
    expect(it.eye().sees().guessed).toEqual([])
    it.run(6)
    expect(both(it.page, all).map(it => it.slice(0, 3))).toEqual([[5, 7, [1]], [5, 7, [1]]])
  })

  it("does the rest of a rule when `Known.wait` is around a part of it, or when it says what else to do", () => {
    const wait = late(table(({ secret, score, other }) => Effect.andThen(score.set(1), Effect.andThen(
      Known.wait(Effect.andThen(score.set(2), Effect.flatMap(secret.get, other.set))), other.update(n => n + 1)))), 3, once)
    wait.run(7)
    expect(both(wait.page, seat(({ score, other }) => Effect.all([score, other])))[0]).toEqual([1, 1])
    wait.run(6)
    expect(both(wait.page, seat(({ score, other }) => Effect.all([score, other])))).toEqual([[2, 8], [2, 8]])

    const caught = late(table(({ secret, other }) =>
      Effect.flatMap(Effect.catchTag(secret.get, "Unknown", () => Effect.succeed(-1)), other.set)), 3, once)
    caught.run(7)
    expect(both(caught.page, seat(({ other }) => other))).toEqual([-1, 0])
    caught.run(6)
    expect(both(caught.page, seat(({ other }) => other))).toEqual([7, 7])
  })

  it("leaves to the room what is the server's, and what is drawn at random", () => {
    const server = late(table(({ score }) => Effect.andThen(score.set(1), Known.server(score.set(2)))), 3, once)
    server.run(7)
    expect(both(server.page, seat(({ score }) => score))).toEqual([1, 0])
    server.run(6)
    expect(both(server.page, seat(({ score }) => score))).toEqual([2, 2])

    const dice = late(table(({ score }) => Effect.andThen(score.set(1), Effect.flatMap(Random.next, n => score.set(2 + n)))), 3, once)
    dice.run(7)
    expect(both(dice.page, seat(({ score }) => score))).toEqual([0, 0])
    dice.run(6)
    const [view, sure] = both(dice.page, seat(({ score }) => score))
    expect(view).toBeGreaterThan(2)
    expect(sure).toBe(view)
  })

  it("waits for a draw also when the rule takes the error away", () => {
    for (const draw of [Random.next, Effect.flatMap(Node.tick, tick => Random.nextIntBetween(tick, tick + 9))]) {
      const it = late(table(({ score, other }) => Effect.gen(function*() {
        yield* score.set(1)
        const drawn = yield* Effect.exit(draw)
        yield* other.set(Exit.isSuccess(drawn) ? 1 + drawn.value : -1)
      })), 3, once), own = seat(({ score, other }) => Effect.all([score, other]))
      it.run(7)
      expect(both(it.page, own)).toEqual([[0, 0], [0, 0]])
      it.run(6)
      const [view, sure] = both(it.page, own)
      expect(view).toEqual(sure)
      expect(sure[0]).toBe(1)
      expect(sure[1]).toBeGreaterThanOrEqual(1)
    }
  })

  it("takes back only what `Known.wait` is around when that draws", () => {
    const it = late(table(({ score, other }) => Effect.gen(function*() {
      yield* score.set(1)
      yield* Known.wait(Effect.gen(function*() {
        yield* score.set(2)
        yield* other.set(10 + (yield* Random.next))
      }))
      yield* other.update(n => n + 1)
    })), 3, once), own = seat(({ score, other }) => Effect.all([score, other]))
    it.run(7)
    expect(both(it.page, own)).toEqual([[1, 1], [0, 0]])
    it.run(6)
    const [view, sure] = both(it.page, own)
    expect(view).toEqual(sure)
    expect(sure[0]).toBe(2)
    expect(sure[1]).toBeGreaterThanOrEqual(11)
  })

  it("does the rest of a rule when it is a listener that draws, and that one takes the error away", () => {
    class Dice extends Node.Service<Dice>()("Dice", {
      make: Effect.gen(function*() {
        const rolls = yield* Node.state(0), score = yield* Node.state(0), said = yield* Node.signal<void>()
        yield* Node.connect(said, () => Effect.andThen(Effect.ignoreCause(Random.next), rolls.update(n => n + 1)))
        yield* Node.connect(Input.pressed(Go.Do), () => Effect.andThen(said.emit(), score.update(n => n + 1)))
        return { all: Effect.all([score.get, rolls.get]) }
      })
    }) {}
    class Table extends Node.Service<Table>()("Table", {
      make: Effect.map(Player.each("Dice", Dice), dice => ({ all: Effect.flatMap(dice.all, Effect.forEach(({ all }) => all)) }))
    }) {}
    const it = late(Node.simulation(Table, { input: [Go], authority: "server" }), 3, once)
    it.run(7)
    expect(both(it.page, root => root.all)).toEqual([[[1, 0]], [[0, 0]]])
    it.run(6)
    expect(both(it.page, root => root.all)).toEqual([[[1, 1]], [[1, 1]]])
  })

  it.effect("leaves no trace of a rule that it took back, whatever that rule did", () => Effect.gen(function*() {
    const Heat = Component.struct("Heat", { heat: Field.f32() }), Hot = Prefab.make("Hot", { heat: Heat })
    const Embers = World.define({ components: [Heat], systems: [] })
    class Said extends Message.make("Said", { n: Schema.Int }) {}
    class Ball extends Node.Service<Ball>()("Ball", {
      make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
        const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.4) }), { x, y: 0 }), inner = yield* Node.group("Inner", Chip)
        yield* inner.spawn({ n: x })
        return { body, inner }
      })
    }) {}
    let ran = 0
    class Heap extends Node.Service<Heap>()("Heap", {
      make: Effect.gen(function*() {
        yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
        const secret = yield* Node.state(0, { known: Known.nobody }), n = yield* Node.state(0), heard = yield* Node.state<readonly number[]>([])
        const balls = yield* Node.group("Balls", Ball), embers = yield* World.add("Embers", Embers), fuse = yield* Node.timer("1 second", n.set(-1))
        const mood = yield* Mode.make<{ Calm: void; Wild: { readonly by: number } }>()("Mood", "Calm", () => ({
          Calm: Mode.enter(n.update(n => n + 100)), Wild: Effect.asVoid(Node.state(3))
        }))
        const said = yield* Node.signal<number>(), slide = yield* Tween.make(0)
        yield* Node.connect(said, by => heard.update(all => [...all.slice(-3), by]))
        yield* balls.spawn({ x: 0 })
        yield* balls.spawn({ x: 5 })
        // It does all of this in every tick on the server, and on a page it asks for the secret only at the end.
        yield* Node.process(Known.wait(Effect.gen(function*() {
          ran++
          const tick = yield* Node.tick, all = yield* balls.all
          yield* n.update(n => n + 1)
          for (const { body, inner } of all) {
            yield* body.push({ x: 1, y: 0 })
            yield* body.velocity.update(now => ({ ...now, y: now.y + 1 }))
            yield* inner.spawn({ n: tick })
            yield* inner.free(({ n }) => n < tick - 2)
          }
          if (tick % 3 === 0) yield* balls.free(({ x }) => x === 5)
          yield* balls.spawn({ x: 5 })
          if (tick % 4 === 0) yield* balls.free()
          yield* embers.change(world => { world.spawn(Hot, { heat: { heat: tick } }) })
          yield* tick % 2 ? fuse.start() : fuse.stop
          yield* tick % 2 ? mood.go("Wild", { by: tick }) : mood.go("Calm")
          yield* slide.to(tick, "1 second")
          yield* said.emit(tick)
          yield* Node.announce(new Said({ n: tick }))
          yield* secret.set((yield* secret.get) + 1)
        })))
      })
    }) {}
    const it = late(Node.simulation(Heap, { input: [Go], emits: [Said], authority: "server" }), 3, () => ({}), { services: yield* Effect.context<never>() })
    let most = 0
    for (let i = 0; i < 60; i++) {
      it.tick()
      if (i < 3) continue
      const { view, sure, facts } = { ...it.eye().sees() }
      expect(view.image.tick).toBe(sure.image.tick + 6)
      // Clocks go on and what moves goes on, which is no work of the rule.
      const held = (at: View<any>) => at.tree.lease(at).nodes().map(({ id, kind, timers, place, cells, codecs }) => [id, kind.key, cells.flatMap((value, cell) =>
        timers.some(timer => timer.cell === cell) || kind.key === "Ball" && (cell === place?.cell || cell === place!.cell! + 1) ? []
          : [codecs[cell] ? codecs[cell].encode(value) : value])])
      expect(held(view), `tick ${i}`).toEqual(held(sure))
      most = Math.max(most, sure.tree.nodes().length)
      expect(facts.length).toBeLessThanOrEqual(1)
    }
    expect(most).toBeGreaterThan(5)
    expect(ran).toBeGreaterThan(60 * 4)
  }).pipe(Effect.provide(Jolt2D.layer)) as Effect.Effect<void>)

  it.effect("is right about its own body when that meets one that it added", () => Effect.gen(function*() {
    const services = yield* Effect.context<never>()
    // A shell starts inside of its tank. Who of the two comes first is no matter of the ids, which are others on a page.
    for (let match = 0; match < 4; match++) {
      const it = late(Shooter, 3, tick => ({ [Drive.Gas.id]: 1, [Drive.Steer.id]: 0.3, [Drive.Fire.id]: tick % 20 === 0 }),
        { services, props: { squad: 1 } })
      const place: Asks = root => Effect.map(Effect.flatMap(root.tanks, ([tank]: any) => tank.pose), ({ x, y }: any) => [x, y])
      const shown = new Map<number, unknown>()
      for (let i = 0; i < 70; i++) {
        it.tick()
        if (i < 3) continue
        const { view, sure } = it.eye()
        shown.set(view.image.tick, ask(view, place))
        const then = shown.get(sure.image.tick) as readonly number[] | undefined
        ;(ask(sure, place) as readonly number[]).forEach((at, i) => { if (then) expect(then[i]).toBeCloseTo(at, 4) })
      }
    }
  }).pipe(Effect.provide(Jolt2D.layer)) as Effect.Effect<void>)

  it("works the bots of its own players, and lets the room work the others", () => {
    class Walker extends Node.Service<Walker>()("Walker", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Input.drive(Go, Effect.succeed({ Walk: 1 }))
        yield* Node.process(Effect.flatMap(Input.read(Go), ({ Walk }) => x.update(at => at + Walk)))
        return { x: x.get }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.map(Player.each("Walkers", Walker), all => ({ xs: Effect.flatMap(all.all, Effect.forEach(({ x }) => x)) }))
    }) {}
    const it = late(Node.simulation(Field, { input: [Go], authority: "server" }), 3, () => ({}), { players: ["0", "1"] })
    it.run(15)
    const [[mine, other], [sure, told]] = both(it.page, root => root.xs)
    expect(sure).toBe(told)
    expect(mine).toBe(sure + 6)
    expect(other).toBe(told)

    // What makes the other one walk is hidden. The page goes by what it is told, and not by what the bot would do here.
    class Shy extends Node.Service<Shy>()("Shy", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0), pace = yield* Node.state(1, { known: Known.owner })
        yield* Input.drive(Go, Effect.map(Effect.catchTag(pace.get, "Unknown", () => Effect.succeed(-1)), Walk => ({ Walk })))
        yield* Node.process(Effect.flatMap(Input.read(Go), ({ Walk }) => x.update(at => at + Walk)))
        return { x: x.get }
      })
    }) {}
    class Yard extends Node.Service<Yard>()("Yard", {
      make: Effect.map(Player.each("All", Shy), all => ({ xs: Effect.flatMap(all.all, Effect.forEach(({ x }) => x)) }))
    }) {}
    const shared = late(Node.simulation(Yard, { input: [Go], authority: "server", shares: [Go] }), 3, () => ({}), { players: ["0", "1"] })
    shared.run(15)
    const [view, now] = both(shared.page, root => root.xs)
    expect(view).toEqual(now.map((x: number) => x + 6))
  })

  it("lets a clock run that is known, and leaves one to the room that is not", () => {
    class Clocks extends Node.Service<Clocks>()("Clocks", {
      make: Effect.gen(function*() {
        const open = yield* Node.state(false), hidden = yield* Node.state(false)
        yield* Node.after("200 millis", open.set(true))
        const fuse = yield* Node.timer("200 millis", hidden.set(true), { known: Known.nobody }), lit = yield* Node.state(false)
        yield* Node.process(Effect.flatMap(lit.get, on => on ? Effect.void : Effect.andThen(lit.set(true), fuse.start())))
        return { all: Effect.all([open.get, hidden.get]) }
      })
    }) {}
    const it = late(Node.simulation(Clocks, { input: [Go], authority: "server" }), 3, () => ({})), seen: string[] = []
    for (let i = 0; i < 24; i++) {
      it.tick()
      if (i > 2) seen.push(both(it.page, root => root.all).map(all => all.map(Number).join("")).join(" "))
    }
    expect([...new Set(seen)]).toEqual(["00 00", "10 00", "10 10", "11 11"])
  })

  it("knows a node that it saw coming when the room tells of it", () => {
    const it = late(table(({ chips }) => chips.spawn({ n: 1 })), 3, once)
    const ids = (view: View<any>) => view.tree.lease(view).nodes().filter(({ kind, freed }) => kind.key === "Chip" && !freed).map(({ id }) => id)
    it.run(7)
    const guessed = ids(it.eye().view)
    expect(guessed).toHaveLength(2)
    expect(ids(it.eye().sure)).toHaveLength(1)
    it.run(6)
    expect(ids(it.eye().sure)).toEqual(guessed)
    expect(ids(it.eye().view)).toEqual(guessed)
    expect(it.page.showing.progress().mispredicted).toBe(0)
  })
})

describe("a page that is wrong, or that knows too little", () => {
  const simple = <R>(make: Effect.Effect<{ readonly all: Effect.Effect<unknown, Known.Unknown, any> }, never, R>, options = {}) => {
    class Root extends Node.Service<Root>()("Root", { make }) {}
    return Node.simulation(Root as any, { input: [Go], authority: "server", ...options } as any) as Game<any, any>
  }
  const all: Asks = root => root.all, never: Play = () => ({})

  it("lets work that waited for a node be done when a part of it is taken back", () => {
    const secret: Effect.Effect<number, Known.Unknown, any> = Effect.suspend(() => Effect.flatMap(Vault as any, (vault: any) => vault.secret as typeof secret))
    class Thing extends Node.Service<Thing>()("Thing", {
      make: Effect.gen(function*() {
        const one = yield* Node.state(0), two = yield* Node.state(0)
        const chips = yield* Node.group("Chips", Chip)
        // The first of them makes a node, and so the second one runs while the first is not done yet.
        yield* Mode.make<{ On: void }>()("First", "On", () => ({
          On: Mode.enter(Known.wait(Effect.gen(function*() {
            yield* chips.spawn({ n: 1 })
            yield* one.set(yield* secret)
          })))
        }))
        yield* Mode.make<{ On: void }>()("Second", "On", () => ({ On: Mode.enter(two.set(1)) }))
        return { both: Effect.all([one.get, two.get]) }
      }) as Effect.Effect<{ readonly both: Effect.Effect<readonly number[]> }, never, any>
    }) {}
    class Vault extends Node.Service<Vault>()("Vault", {
      make: Effect.gen(function*() {
        const secret = yield* Node.state(7, { known: Known.nobody }), things = yield* Node.group("Things", Thing)
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 10 ? things.spawn() : Effect.void))
        return { secret: secret.get, all: Effect.flatMap(things.all, Effect.forEach(({ both }) => both)) }
      }) as Effect.Effect<{ readonly secret: Effect.Effect<number, Known.Unknown>; readonly all: Effect.Effect<unknown, any, any> }, never, any>
    }) {}
    const it = late(Node.simulation(Vault as any, { input: [Go], authority: "server" } as any) as Game<any, any>, 3, never)
    it.run(7)
    expect(both(it.page, all)).toEqual([[[0, 1]], []])
    it.run(10)
    expect(both(it.page, all)).toEqual([[[7, 1]], [[7, 1]]])
  })

  it("leaves a press with the menu that took it, also after the page was wrong about something else", () => {
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.andThen(Input.capture([Go.Menu]), Node.connect(Input.pressed(Go.Menu), () => Effect.void))
    }) {}
    class Hero extends Node.Service<Hero>()("Hero", {
      make: Effect.gen(function*() {
        const menus = yield* Node.group("Menus", Menu), shots = yield* Node.state(0)
        yield* menus.spawn()
        yield* Node.process(Effect.flatMap(Input.read(Go), ({ Do }) => Do ? shots.update(n => n + 1) : Effect.void))
        return { shots: shots.get }
      })
    }) {}
    const it = late(simple(Effect.gen(function*() {
      const secret = yield* Node.state(1, { known: Known.nobody }), chips = yield* Node.group("Chips", Chip), heroes = yield* Player.each("Heroes", Hero)
      // The page cannot see this one coming.
      yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 20 ? Known.wait(Effect.flatMap(secret.get, n => chips.spawn({ n }))) : Effect.void))
      return { all: Effect.flatMap(heroes.all, Effect.forEach(({ shots }) => shots)) }
    })), 3, tick => ({ [Go.Do.id]: { held: tick >= 10, pressed: tick === 10 }, [Go.Menu.id]: { held: tick >= 10, pressed: tick === 10 } }))
    it.run(50)
    expect(both(it.page, all)).toEqual([[0], [0]])
    expect(it.page.showing.progress().mispredicted).toBeLessThanOrEqual(2)
  })

  it("goes on when a rule fails there, on a state that the room never has", () => {
    const it = late(simple(Effect.gen(function*() {
      const secret = yield* Node.state(1, { known: Known.nobody }), target = yield* Node.state<number | null>(null), hits = yield* Node.state(0)
      yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 9 ? Known.wait(Effect.flatMap(secret.get, target.set)) : Effect.void))
      yield* Node.after("200 millis", Effect.gen(function*() {
        yield* hits.update(n => n + 1)
        if ((yield* target.get) === null) throw new Error("There is no target")
      }))
      return { all: hits.get }
    })), 3, never)
    it.run(9)
    expect(both(it.page, all)).toEqual([0, 0])
    it.run(10)
    expect(both(it.page, all)).toEqual([1, 1])
  })

  it("does not run a tick again for what nobody can see", () => {
    const it = late(simple(Effect.gen(function*() {
      const hidden = yield* Node.state(0, { known: Known.nobody }), speed = yield* Node.state({ x: 0, y: 0 })
      yield* Node.process(Effect.flatMap(Node.tick, tick => Effect.andThen(hidden.set(tick), speed.set({ x: 0 * Math.cos(tick), y: 0 * Math.sin(tick) }))))
      return { all: speed.get }
    })), 3, never)
    it.run(60)
    expect(it.page.showing.progress()).toMatchObject({ mispredicted: 0, rollbacks: 0 })
  })

  it("is corrected by one in millions", () => {
    const it = late(simple(Effect.gen(function*() {
      const secret = yield* Node.state(1, { known: Known.nobody }), gold = yield* Node.state(2_000_000.5)
      yield* Node.connect(Player.anyone.pressed(Go.Do), () => Known.wait(Effect.flatMap(secret.get, more => gold.update(n => n + more))))
      return { all: gold.get }
    })), 3, once)
    it.run(30)
    expect(both(it.page, all)).toEqual([2_000_001.5, 2_000_001.5])
  })

  it("leaves a tick of a world to the room when a rule changed that while its systems ran, and was taken back", () => {
    class Ping extends Message.make("Ping", { n: Schema.Int }) {}
    const Heat = Component.struct("Heat", { heat: Field.f32() }), Hot = Prefab.make("Hot", { heat: Heat })
    const Beat = System.define("Beat", { phase: Phase.motion, sends: [Ping] }).make(({ send, tick }) => { if (tick === 10) send(new Ping({ n: tick })) })
    const Embers = World.define({ components: [Heat], systems: [Beat] })
    const it = late(simple(Effect.gen(function*() {
      const secret = yield* Node.state(1, { known: Known.nobody }), n = yield* Node.state(0), embers = yield* World.add("Embers", Embers)
      yield* Node.connect(embers.heard(Ping), () => Known.wait(Effect.gen(function*() {
        yield* n.update(n => n + 1)
        yield* embers.change(world => { world.spawn(Hot, { heat: { heat: 1 } }) })
        yield* n.set(yield* secret.get)
      })))
      return { all: Effect.all([n.get, Effect.map(embers.view, view => view.size)]) }
    })), 3, never)
    it.run(7)
    expect(both(it.page, all)).toEqual([[0, 0], [0, 0]])
    it.run(6)
    expect(both(it.page, all)).toEqual([[1, 1], [1, 1]])
  })

  it("runs the systems of a world for as long as none of them reads how others steer", () => {
    const Far = Component.struct("Far", { far: Field.f32() }), Speed = Component.struct("Speed", { speed: Field.f32() })
    const Flag = Prefab.make("Flag", { at: Far, by: Speed })
    const Drift = System.define("Drift", { phase: Phase.motion, query: Query.make({ write: { at: Far } }) })
      .make(({ rows }) => { rows.forEach(({ at }) => { at.far += 1 }) })
    const March = System.define("March", {
      phase: Phase.motion, query: Query.make({ write: { by: Speed } }), actions: { Walk: Go.Walk }, when: ({ tick }) => tick > 30
    }).make(({ rows, input }) => { rows.forEach(({ by }) => { by.speed = input.Walk }) })
    const Plain = World.define({ components: [Far, Speed], systems: [Drift, March] })
    const it = late(simple(Effect.map(
      World.add("Plain", Plain, world => void world.spawn(Flag, { at: { far: 0 }, by: { speed: 0 } })),
      ({ view }) => ({ all: Effect.map(view, world => world.rows(Query.make({ read: { at: Far } })).reduce((_, { at }) => at.far, 0)) })
    )), 3, () => ({ [Go.Walk.id]: 1 }), { players: ["0", "1"] })
    const ahead = () => {
      const [now, sure] = both(it.page, all)
      return now - sure
    }
    it.run(20)
    expect(ahead()).toBe(6)
    it.run(20)
    expect(ahead()).toBe(0)
  })

  it("waits for how others steer also when a rule or a system takes the error away", () => {
    const Far = Component.struct("Far", { far: Field.f32() }), Flag = Prefab.make("Flag", { at: Far })
    const March = System.define("March", { phase: Phase.motion, query: Query.make({ write: { at: Far } }), actions: { Walk: Go.Walk } })
      .make(({ rows, seats }) => {
        rows.forEach(({ at }) => {
          for (const { input } of seats) {
            try {
              at.far += input.Walk
            } catch {
              at.far += 100
            }
          }
        })
      })
    const Plain = World.define({ components: [Far], systems: [March] })
    const it = late(simple(Effect.gen(function*() {
      const sum = yield* Node.state(0), { view } = yield* World.add("Plain", Plain, world => void world.spawn(Flag, { at: { far: 0 } }))
      yield* Node.process(Effect.flatMap(Effect.exit(Player.of("1" as Player.Id).read(Go)), read =>
        sum.update(n => n + (Exit.isSuccess(read) ? read.value.Walk : 100))))
      const far = Effect.map(view, world => world.rows(Query.make({ read: { at: Far } })).reduce((_, { at }) => at.far, 0))
      return { all: Effect.all([sum.get, far]) }
    })), 3, () => ({ [Go.Walk.id]: 1 }), { players: ["0", "1"] })
    it.run(20)
    const [view, sure] = both(it.page, all)
    expect(sure).toEqual([17, 34])
    expect(view).toEqual(sure)
  })

  it("leaves to the room what is revealed", () => {
    class Hero extends Node.Service<Hero>()("Hero", {
      make: Effect.gen(function*() {
        const steps = yield* Node.state(0, { known: Known.owner }), revealed = yield* Known.reveal(steps.get)
        yield* Node.process(Known.wait(steps.update(n => n + 1)))
        return { all: Effect.all([steps.get, revealed]) }
      })
    }) {}
    const it = late(simple(Effect.map(Player.each("Heroes", Hero), heroes => ({
      all: Effect.flatMap(heroes.all, Effect.forEach(({ all }) => all))
    }))), 3, never)
    it.run(20)
    const [[now], [sure]] = both(it.page, all) as [[number[]], [number[]]]
    // The page is 6 ticks ahead of what it was told.
    expect(now).toEqual([sure[0]! + 6, sure[1]])
  })

  it("tells the bots of one node apart", () => {
    const First = Input.actions("First", { A: Input.button() }), Second = Input.actions("Second", { B: Input.button() })
    class Wave extends Message.player("Wave", {}) {}
    /** What a page makes of a hero whose first bot holds a button for 60 ticks. */
    const play = (other: Effect.Effect<void, never, any>) => {
      class Hero extends Node.Service<Hero>()("Hero", {
        make: Effect.gen(function*() {
          const presses = yield* Node.state(0)
          yield* Input.drive(First, Effect.succeed({ A: true }))
          yield* other as Effect.Effect<void>
          yield* Node.connect(Input.pressed(First.A), () => presses.update(n => n + 1))
          return { presses: presses.get }
        })
      }) {}
      const it = late(simple(Effect.map(Player.each("Heroes", Hero), heroes => ({
        all: Effect.flatMap(heroes.all, Effect.forEach(({ presses }) => presses))
      })), { input: [First, Second], accepts: [Wave] }), 3, never)
      it.run(60)
      return { presses: both(it.page, all), mispredicted: it.page.showing.progress().mispredicted }
    }
    const alone = play(Effect.void)
    expect(alone).toEqual({ presses: [[1], [1]], mispredicted: 1 })
    expect(play(Input.drive(Second, Effect.succeed({ B: true })))).toEqual(alone)
    // One that only sends messages holds no button.
    expect(play(Player.drive(Effect.succeed([new Wave()])))).toEqual(alone)
  })

  it("forgets the bots that are gone", () => {
    class Bot extends Node.Service<Bot>()("Bot", {
      make: Effect.andThen(Input.drive(Go, Effect.succeed({ Walk: 1 })), Node.after("50 millis", Node.free))
    }) {}
    class Mine extends Node.Service<Mine>()("Mine", {
      make: Effect.flatMap(Node.group("Bots", Bot), bots => Node.every("50 millis", bots.spawn()))
    }) {}
    const it = late(simple(Effect.as(Player.each("Mines", Mine), { all: Effect.void })), 3, never), kept: number[] = []
    for (const ticks of [1300, 1200]) {
      it.run(ticks)
      kept.push((it.eye() as unknown as { readonly downs: { readonly all: ReadonlyMap<string, unknown> } }).downs.all.size)
    }
    expect(kept[0]).toBeGreaterThan(0)
    expect(kept[1]).toBe(kept[0])
  })

  it.effect("holds nothing down in the room while it is hidden", () => Effect.gen(function*() {
    class Hero extends Node.Service<Hero>()("Hero", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0), said = yield* Node.signal<number>()
        yield* Node.process(Effect.flatMap(Input.read(Go), ({ Walk }) => Effect.andThen(x.update(at => at + Walk), said.emit(1))))
        return { x: x.get }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.map(Player.each("Heroes", Hero), heroes => ({ xs: Effect.flatMap(heroes.all, Effect.forEach(({ x }) => x)) }))
    }) {}
    const game = Node.simulation(Root, { input: [Go], authority: "server" }), settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })
    const room = yield* Room.open(game, { name: "heroes", seed: 5 }), [here, there] = yield* Transport.pair({ capacity: 512 })
    yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(there), caller => room.admit(caller))))
    yield* here.send(greeting({ room: "heroes", game: game.name, rules: compiledOf(game).version, props: {}, pass: null, seats: [0] } as never))
    const coming = yield* Effect.forkScoped(attend(game, here, None, { match: "heroes" }))
    for (let i = 0; i < 5; i++) yield* Effect.andThen(settle, room.advance)
    const page = yield* Fiber.join(coming), walk = { actions: { [Go.Walk.id]: 1 }, groups: [] }
    const go = (ticks: number, shown: boolean) => Effect.gen(function*() {
      for (let i = 0; i < ticks; i++) {
        if (shown) yield* page.advance([walk])
        yield* settle
        yield* room.advance
        yield* settle
      }
      return (yield* room.read(root => root.xs))[0]!
    })
    expect(yield* go(40, true)).toBeGreaterThan(30)
    // After half a second without a picture it lets go.
    const stopped = yield* go(60, false)
    expect(yield* go(200, false)).toBe(stopped)
    // It does not keep all that was said meanwhile either.
    expect(page.beat().all[0]!.echoes.length).toBeLessThan(100)
    expect(yield* go(20, true)).toBeGreaterThan(stopped + 10)
  }).pipe(Effect.scoped))
})

describe("how others steer", () => {
  /** A walker goes where its player holds, and one of two scouts of a player can be hidden from the rest. */
  const walkers = (shared: boolean, away: boolean) => {
    class Scout extends Node.Service<Scout>()("Scout", {
      make: Effect.gen(function*() { yield* Known.only(Known.owner) })
    }) {}
    class Walker extends Node.Service<Walker>()("Walker", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0), rests = yield* Node.state(0), presses = yield* Node.state(0), { slot } = yield* Player.Me
        yield* Node.process(Effect.flatMap(Input.read(Go), ({ Walk }) => Walk === 0 ? rests.update(n => n + 1) : x.update(at => at + Walk)))
        yield* Node.connect(Input.pressed(Go.Do), () => presses.update(n => n + 1))
        return { x: x.get, rests: rests.get, presses: presses.get, slot }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() {
        const all = yield* Player.each("Walkers", Walker)
        if (away) yield* Player.each("Scouts", Scout)
        return { xs: Effect.flatMap(all.all, Effect.forEach(({ x }) => x)), presses: Effect.flatMap(all.all, Effect.forEach(({ presses }) => presses)),
          rests: Effect.flatMap(all.all, Effect.forEach(({ rests }) => rests)) }
      })
    }) {}
    return Node.simulation(Field, { input: [Go], authority: "server", ...(shared && { shares: [Go] }) })
  }
  /** Both walk, and the other one turns around at tick 20. It also presses, which nobody is told. */
  const play: Play = (tick, id) => ({ [Go.Walk.id]: id === "0" ? 1 : tick < 20 ? 1 : -1, [Go.Do.id]: id === "1" && tick === 12 })
  const xs: Asks = root => root.xs, presses: Asks = root => root.presses

  it("lets the page walk others on as they are held, and corrects it when they turn", () => {
    const it = late(walkers(true, false), 3, play, { players: ["0", "1"] })
    it.run(15)
    // The page is at tick 18 and was told of tick 12. A walker joins in tick 1 and walks from the next one on.
    expect(both(it.page, xs)).toEqual([[17, 17], [11, 11]])
    // Until the room tells of the turn, the page walks it on: at tick 25 it was told of tick 19.
    it.run(7)
    expect(both(it.page, xs)).toEqual([[24, 24], [18, 18]])
    it.run(1)
    expect(both(it.page, xs)).toEqual([[25, 11], [19, 17]])
    it.run(20)
    expect(both(it.page, xs)[0]).toEqual([45, -9])
    const { mispredicted } = it.page.showing.progress()
    // Wrong when it came and when it began to walk, at the press and at the turn. Between those no tick ran twice.
    expect(mispredicted).toBeLessThanOrEqual(4)
  })

  it("runs its ticks again when somebody turns, also when nothing came of that yet", () => {
    // It takes a step in every third tick, and the other one turns in a tick between two of them.
    class Hopper extends Node.Service<Hopper>()("Hopper", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Node.process(Effect.gen(function*() {
          const { Walk } = yield* Input.read(Go)
          if ((yield* Node.tick) % 3 === 0) yield* x.update(at => at + Walk)
        }))
        return { x: x.get }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.map(Player.each("Hoppers", Hopper), all => ({ xs: Effect.flatMap(all.all, Effect.forEach(({ x }) => x)) }))
    }) {}
    const it = late(Node.simulation(Field, { input: [Go], authority: "server", shares: [Go] }), 3, play, { players: ["0", "1"] })
    it.run(22)
    const [before] = both(it.page, xs)
    expect(it.eye().sure.image.tick).toBe(19)
    it.run(1)
    // It was told of tick 20, in which no step is due, and it is at tick 26: the steps of 21 and 24 go the other way.
    const [after, sure] = both(it.page, xs)
    expect(before[1]).toBe(before[0])
    expect(after[1]).toBe(sure[1] - 2)
  })

  it("leaves them where the room told, without `shares`, and when a part of what is theirs is hidden", () => {
    for (const game of [walkers(false, false), walkers(true, true)]) {
      const it = late(game, 3, play, { players: ["0", "1"] })
      it.run(15)
      expect(both(it.page, xs)).toEqual([[17, 11], [11, 11]])
      // Nor does it take them for players who let go of everything.
      const [view, sure] = both(it.page, root => root.rests)
      expect(view).toEqual(sure)
    }
  })

  it("does not tell how somebody steers what is out of sight, or what is not theirs", () => {
    const steered = (Root: any) => {
      const it = late(Node.simulation(Root, { input: [Go], authority: "server", shares: [Go] } as any) as Game<any, any>, 3, play, { players: ["0", "1"] })
      it.run(15)
      return [...(it.eye() as unknown as { readonly steers: ReadonlyMap<number, unknown> }).steers.keys()]
    }
    const walks = (whose: { readonly read: typeof Input.read }) => Effect.flatMap(Node.state(0), x =>
      Node.process(Effect.flatMap(whose.read(Go) as unknown as Effect.Effect<{ readonly Walk: number }>, ({ Walk }) => x.update(at => at + Walk))))
    class Open extends Node.Service<Open>()("Open", { make: walks(Input) as Effect.Effect<void> }) {}
    class Spy extends Node.Service<Spy>()("Spy", { make: Effect.andThen(Known.only(Known.owner), walks(Input)) as Effect.Effect<void, never, any> }) {}
    class Base extends Node.Service<Base>()("Base", {
      make: Effect.flatMap(Node.group("Spies", Spy as any), (spies: any) => spies.spawn()) as Effect.Effect<void>
    }) {}
    class Score extends Node.Service<Score>()("Score", { make: Effect.asVoid(Node.state(0)) }) {}
    class Tank extends Node.Service<Tank>()("Tank", {
      make: ({ id }: { readonly id: string }) => Effect.andThen(Known.only(Known.those(player => player.id === id)),
        walks(Player.of(Player.Id.make(id)) as never)) as Effect.Effect<void, never, any>
    }) {}
    const seen = class extends Node.Service<any>()("Seen", { make: Effect.asVoid(Player.each("All", Open)) }) {}
    expect(steered(seen)).toEqual([1])
    // Everybody sees the base, and nobody else the spy in it.
    const below = class extends Node.Service<any>()("Below", { make: Effect.asVoid(Player.each("Bases", Base)) }) {}
    expect(steered(below)).toEqual([])
    // The tanks are in no branch, and everybody has a public score.
    const beside = class extends Node.Service<any>()("Beside", {
      make: Effect.gen(function*() {
        yield* Player.each("Scores", Score)
        const tanks: any = yield* Node.group("Tanks", Tank as any)
        yield* Node.connect(Player.joined, ({ id }) => tanks.spawn({ id }))
      }) as Effect.Effect<void>
    }) {}
    expect(steered(beside)).toEqual([])
    // The root moves something for each of them, and only it knows what.
    const above = class extends Node.Service<any>()("Above", {
      make: Effect.gen(function*() {
        yield* Player.each("All", Open)
        yield* Node.process(Effect.asVoid(Player.anyone.read(Go)))
      }) as Effect.Effect<void>
    }) {}
    expect(steered(above)).toEqual([])
  })

  it("tells of nothing that a menu holds back", () => {
    class Menu extends Node.Service<Menu>()("Menu", { make: Effect.andThen(Known.only(Known.owner), Input.capture("all")) }) {}
    class Walker extends Node.Service<Walker>()("Walker", {
      make: Effect.gen(function*() {
        const menus = yield* Node.group("Menus", Menu), x = yield* Node.state(0), { slot } = yield* Player.Me
        yield* Node.process(Effect.gen(function*() {
          if (slot === 1 && (yield* Node.tick) === 20) yield* menus.spawn()
          const { Walk } = yield* Input.read(Go)
          yield* x.update(at => at + Walk)
        }))
        return { x: x.get }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.map(Player.each("Walkers", Walker), all => ({ xs: Effect.flatMap(all.all, Effect.forEach(({ x }) => x)) }))
    }) {}
    const it = late(Node.simulation(Field, { input: [Go], authority: "server", shares: [Go] }), 3, () => ({ [Go.Walk.id]: 1 }), { players: ["0", "1"] })
    it.run(50)
    const [view, sure] = both(it.page, xs)
    expect(view[1]).toBe(sure[1])
    expect(view[0]).toBe(sure[0] + 6)
    expect(it.page.showing.progress().mispredicted).toBeLessThanOrEqual(4)
  })

  it("tells how somebody steers who came back in another place", () => {
    const game = walkers(true, false), run = program(game, { services: None }), telling = new Telling(run.compiled.emits, 1 / 60, 12)
    const showing = new Showing(program(game, { services: None }), 1 / 60)
    let state = run.start([], "ab".repeat(32))
    const tick = (...players: readonly string[]) => {
      const before = state
      state = run.tick(state, { players: present(players), frames: Object.fromEntries(players.map(id => [id, { actions: { [Go.Walk.id]: id === "1" ? 1 : 0 }, groups: [] }])) } as never)
      telling.hear([{ before, now: state, facts: [] }], ["0"], state)
    }
    const told = () => {
      showing.read(telling.packet(state)!)
      return [...(showing.eye(["0"]) as unknown as { readonly steers: ReadonlyMap<number, readonly number[]> }).steers].map(([slot, now]) => [slot, now[1]])
    }
    for (let i = 0; i < 4; i++) tick("0", "1")
    expect(told()).toEqual([[1, 1]])
    // It is told of nothing in between. Somebody else has the place of the first now.
    tick("0")
    for (let i = 0; i < 4; i++) tick("0", "2", "1")
    expect(told().sort()).toEqual([[1, 0], [2, 1]])
  })

  it("never tells of a press", () => {
    const it = late(walkers(true, false), 3, play, { players: ["0", "1"] })
    for (let i = 0; i < 14; i++) {
      it.tick()
      if (it.eye()) expect(both(it.page, presses)[0]).toEqual([0, 0])
    }
    it.run(1)
    expect(both(it.page, presses)).toEqual([[0, 1], [0, 1]])
  })

  it("takes only groups of the input, in a game with server authority", () => {
    class Empty extends Node.Service<Empty>()("Empty", { make: Effect.void }) {}
    const Other = Input.actions("Other", { X: Input.button() })
    // @ts-expect-error: the game does not read this group
    expect(() => Node.simulation(Empty, { input: [Go], authority: "server", shares: [Other] })).toThrow(/lists in `input`/)
    // @ts-expect-error: everybody knows all of this game
    expect(() => Node.simulation(Empty, { input: [Go], shares: [Go] })).toThrow(/without `authority: "server"`/)
  })
})

describe("a page that was wrong about where something is", () => {
  const Walk = Input.actions("Walk", { X: Input.axis({ steps: 10 }), Home: Input.button() })
  /** Everybody sees both, and where the other one goes is told a moment late. */
  class Runner extends Node.Service<Runner>()("Runner", {
    make: Effect.gen(function*() {
      const at = yield* Node2D.place({ x: 0, y: 0 }), { slot } = yield* Player.Me
      yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => at.update(({ x, y, angle }) => ({ x: x + X, y, angle }))))
      yield* Node.connect(Input.pressed(Walk.Home), () => at.update(it => ({ ...it, x: 500 })))
      return { slot, x: Effect.map(at.get, ({ x }) => x) }
    })
  }) {}
  class Track extends Node.Service<Track>()("Track", { make: Effect.asVoid(Player.each("Runners", Runner)) }) {}
  const Race = Node.simulation(Track, { input: [Walk], authority: "server", shares: [Walk] })
  class RunnerView extends Node.Service<RunnerView>()("RunnerView", {
    make: Effect.fnUntraced(function*(runner: Node.Observed<typeof Runner>) {
      yield* Canvas.paint(h => Effect.succeed(h.circle(String(runner.slot), { x: 0, y: 0, radius: 1, fill: "red" })))
    })
  }) {}
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Race", Race, { at: Session.room("race") })
      yield* Node.follow(Runner, RunnerView, { in: match })
      return { match }
    })
  }) {}
  const Surface = Browser.surface(Screen, { size: [10, 10] })
  /** Where each runner is drawn, by its slot. */
  const drawn = (nodes: readonly any[], x = 0): Record<string, number> => Object.assign({}, ...nodes.map(node =>
    node._tag === "Group" ? drawn(node.children, node.key.endsWith("/camera") ? 0 : x + (node.transform?.[6] ?? 0)) : { [node.key]: x }))
  const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })

  /** Two pages in a room. What the room says gets to the first one some beats late. It answers with what that one draws of the other runner. */
  const race = (late: number, does: (beat: number) => { readonly x: number; readonly home?: boolean }) => Effect.gen(function*() {
    const room = yield* Room.open(Race, { name: "race", grace: 10, seed: 5 }), way: { readonly at: number; readonly send: Effect.Effect<unknown> }[] = []
    let beat = 0
    const enter = (late: number) => Story.run(Surface).pipe(Effect.provide([
      Input.layer(Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")], Home: [Input.key("KeyH")] })), Canvas.layer,
      Layer.succeed(Session.Transport)(Session.Transport.of({
        connect: () => Effect.gen(function*() {
          const [here, there] = yield* Transport.pair({ capacity: 512 })
          const link: Transport.Connection = { ...there, send: packet => Effect.sync(() => void way.push({ at: beat + late, send: Effect.ignore(there.send(packet)) })) }
          yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(link), caller => room.admit(caller))))
          return here
        })
      }))
    ]))
    const page = yield* enter(late), other = yield* enter(0), seen: number[] = []
    for (; beat < 110; beat++) {
      const { x, home = false } = does(beat)
      yield* other.hold(0, Walk.X, x)
      yield* other.hold(0, Walk.Home, home)
      yield* page.tick()
      yield* other.tick()
      for (const alpha of [0.25, 0.5, 0.75, 1]) {
        const at = drawn(page.paint(Surface, { alpha }) as readonly unknown[])["1"]
        // Until then it comes in, and the page finds out how far it has to run ahead.
        if (at !== undefined && beat > 40) seen.push(at)
      }
      yield* settle
      yield* room.advance
      yield* settle
      while (way[0] && way[0].at <= beat) yield* way.shift()!.send
      yield* settle
    }
    return seen
  })
  const steps = (seen: readonly number[]) => seen.slice(1).map((x, i) => Math.abs(x - seen[i]!))

  it.effect("draws it on its way to the right place, in small steps", () => Effect.gen(function*() {
    const seen = yield* race(8, beat => ({ x: beat < 60 ? 1 : -1 }))
    // It walks a quarter of a step in each of these pictures. Once the room tells of the turn it is about 20 too far.
    expect(Math.max(...steps(seen))).toBeLessThan(2)
    expect(Math.max(...steps(seen))).toBeGreaterThan(0.5)
    // It is even again after half a second.
    expect(steps(seen.slice(-20))).toEqual(Array.from({ length: 19 }, () => expect.closeTo(0.25, 1)))
    expect(Math.max(...seen)).toBeGreaterThan(seen.at(-1)! + 20)
  }).pipe(Effect.scoped))

  it.effect("puts it where it is at once, when it was put there", () => Effect.gen(function*() {
    const seen = yield* race(8, beat => ({ x: 1, home: beat === 60 }))
    expect(seen.filter(x => x > 200 && x < 495).length).toBeLessThanOrEqual(3)
    expect(seen.at(-1)).toBeGreaterThan(500)
  }).pipe(Effect.scoped))
})
