/** Branches of the tree that belong to a player: who gets one, when it ends, and what a node in it hears. */
import { Context, Effect, Option, Random, Schema } from "effect"
import { assert, describe, it } from "@effect/vitest"
import { Input, Message, Node, Player, type Session } from "arcadekit"
import { Story } from "arcadekit/testing"
import { load, save } from "../src/internal/kernel/checkpoint.js"
import type { Game } from "../src/internal/kernel/game.js"
import { type Member, present } from "../src/internal/kernel/players.js"
import { program } from "../src/internal/kernel/program.js"
import type { State } from "../src/internal/kernel/records.js"
import { sessionTimeline } from "../src/internal/kernel/timeline.js"

const Pad = Input.actions("Pad", {
  Steer: Input.axis({ steps: 4 }),
  Fire: Input.button()
})
class Pick extends Message.player("Pad.Pick", { item: Schema.Int }) {}

const steer = (value: number): Input.Frame => ({ actions: { [Pad.Steer.id]: value }, groups: [] })
const fire = (frame: Input.Frame = Input.neutral) => Input.raise(frame, Pad.Fire)
const pick = (item: number) => Input.raise(Input.neutral, new Pick({ item }))

/** What goes wrong in a node, and which node it is in. The kernel here is not the one of the package, so go by the tag. */
function failure(run: () => unknown): Session.NodeFailed {
  try {
    run()
  } catch (error) {
    if ((error as Session.NodeFailed)._tag === "NodeFailed") return error as Session.NodeFailed
    throw error
  }
  throw new Error("Expected a node to fail")
}

/** A game that a test drives tick by tick, with whoever it names. */
function driven(game: Game<any, any>, players: readonly string[] = ["a", "b"]) {
  const run = program(game as never, { services: Context.empty() })
  let state = run.start(present(players), 1)
  const go = (who: readonly (string | Member)[], frames: Record<string, Input.Frame> = {}) => {
    state = run.tick(state, { players: who.map(one => typeof one === "string" ? { id: one, here: true } : one), frames })
    return state
  }
  return { run, go, state: () => state, read: (what: (root: any) => any): any => state.game.read(what) }
}

/** What it is in comes from its branch, however deep it is. */
class Sight extends Node.Service<Sight>()("Sight", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, aim = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => aim.set(Steer)))
    return { of: id, aim: aim.get }
  })
}) {}
class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me
    const x = yield* Node.state(slot * 10), picks = yield* Node.state<readonly number[]>([]), here = yield* Node.state(true)
    const sights = yield* Node.group("Sights", Sight)
    const sight = yield* Sight.add("Sight")
    yield* Node.process(Effect.gen(function*() {
      const { Steer } = yield* Input.read(Pad)
      yield* x.update(n => n + Steer)
      yield* here.set(yield* Player.here)
    }))
    yield* Node.connect(Node.told(Pick), ({ item }) => Effect.gen(function*() {
      yield* picks.update(all => [...all, item])
      if (item === 9) yield* Node.free
      if (item === 5) yield* sights.spawn()
    }))
    return { id, slot, x: x.get, picks: picks.get, here: here.get, sight, sights: sights.all }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const heard = yield* Node.state<readonly string[]>([])
    const cars = yield* Player.each("Cars", Car)
    const say = (what: string, player: Player.Info) => Effect.gen(function*() {
      const has = Option.isSome(yield* cars.of(player.id))
      yield* heard.update(all => [...all, `${what} ${player.id}${player.slot} ${has ? "with" : "without"} a car`])
    })
    yield* Node.connect(Player.joined, player => say("joined", player))
    yield* Node.connect(Player.left, player => say("left", player))
    yield* Node.connect(Player.anyone.pressed(Pad.Fire), ({ by }) => cars.renew(by))
    return { cars, heard: heard.get }
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad], accepts: [Pick] })
const lanes = (track: Context.Service.Shape<typeof Track>) => Effect.map(track.cars.all, all => all.map(({ id, slot }) => `${id}${slot}`))

describe("Player.each", () => {
  it("has a branch for each player, which ends when the player leaves", () => {
    const { go, read } = driven(TrackGame)
    go(["a", "b"])
    assert.deepEqual(read(lanes), ["a0", "b1"])
    go(["b"])
    assert.deepEqual(read(lanes), ["b1"])
    go(["b", "c"])
    assert.deepEqual(read(lanes), ["c0", "b1"], "a free slot is taken, and the branches are listed by slot")
    assert.deepEqual(read(track => track.heard), [
      "joined a0 with a car", "joined b1 with a car", "left a0 with a car", "joined c0 with a car"
    ])
  })

  it("reads the controls of its own player, in every node of the branch", () => {
    const { go, read } = driven(TrackGame)
    go(["a", "b"])
    go(["a", "b"], { a: steer(1), b: pick(5) })
    go(["a", "b"], { a: pick(3), b: steer(-1) })
    const car = (id: string) => (track: Context.Service.Shape<typeof Track>) =>
      Effect.flatMap(track.cars.of(id as Player.Id), found => {
        const { x, picks, sight, sights } = Option.getOrThrow(found)
        return Effect.all({ x, picks, sight: Effect.succeed(sight.of), aim: sight.aim, sights: Effect.flatMap(sights, Effect.forEach(it =>
          Effect.map(it.aim, aim => it.of + aim))) })
      })
    assert.deepEqual(read(car("a")), { x: 1, picks: [3], sight: "a", aim: 0, sights: [] })
    assert.deepEqual(read(car("b")), { x: 9, picks: [5], sight: "b", aim: -1, sights: ["b-1"] })
  })

  it("says whether somebody is at the controls", () => {
    const { go, read } = driven(TrackGame)
    const here = (track: Context.Service.Shape<typeof Track>) => Effect.flatMap(track.cars.all, Effect.forEach(car => car.here))
    go(["a", "b"])
    go(["a", { id: "b", here: false }])
    assert.deepEqual(read(here), [true, false])
    go(["a", "b"])
    assert.deepEqual(read(here), [true, true])
  })

  it("leaves a branch that ended away until it is renewed", () => {
    const { go, read } = driven(TrackGame)
    go(["a", "b"])
    go(["a", "b"], { a: steer(1) })
    go(["a", "b"], { b: pick(9) })
    assert.deepEqual(read(lanes), ["a0"])
    go(["a", "b"])
    go(["a", "b", "c"])
    assert.deepEqual(read(lanes), ["a0", "c2"], "somebody who joins does not bring it back")
    go(["a", "b", "c"], { b: fire(), a: fire() })
    assert.deepEqual(read(lanes), ["a0", "b1", "c2"])
    assert.deepEqual(read(track => Effect.flatMap(track.cars.all, Effect.forEach((car: Context.Service.Shape<typeof Car>) => car.x))), [0, 10, 20],
      "a branch that was still there is a new one too")
  })

  it("gives nobody a second branch, and none to a stranger", () => {
    class Eager extends Node.Service<Eager>()("Eager", {
      make: Effect.gen(function*() {
        const cars = yield* Player.each("Cars", Car), again = yield* Node.state(false)
        // It is heard on the tick on which the group is still empty, and for somebody who is not there.
        yield* Node.connect(Player.anyone.pressed(Pad.Fire), ({ by }) =>
          Effect.andThen(cars.renew(by), Effect.andThen(cars.renew("nobody" as Player.Id), again.set(true))))
        return { cars, again: again.get }
      })
    }) {}
    class Late extends Node.Service<Late>()("Late", {
      make: Effect.gen(function*() {
        const eager = yield* Node.group("Eager", Eager)
        yield* Node.connect(Player.joined, () => eager.spawn())
        return { eager: eager.all }
      })
    }) {}
    const { go, read } = driven(Node.simulation(Late, { input: [Pad] }), ["a"])
    go(["a"], { a: fire() })
    const state = (late: Context.Service.Shape<typeof Late>) => Effect.flatMap(late.eager, ([one]) =>
      Effect.all({ cars: Effect.map(one!.cars.all, all => all.map(car => car.id)), again: one!.again }))
    assert.deepEqual(read(state), { cars: [], again: true })
    go(["a"])
    assert.deepEqual(read(state), { cars: ["a"], again: true }, "a group added in the middle of a match is filled")
  })

  it("gives a branch its props once, from a handler, and connects to it", () => {
    class Tank extends Node.Service<Tank>()("Tank", {
      make: Effect.fn(function*({ colour, luck }: { readonly colour: string; readonly luck: number }) {
        const shot = yield* Node.signal<number>(), { slot } = yield* Player.Me
        yield* Node.connect(Input.pressed(Pad.Fire), () => shot.emit(slot))
        return { colour, luck, shot }
      })
    }) {}
    class Arena extends Node.Service<Arena>()("Arena", {
      make: Effect.gen(function*() {
        const shots = yield* Node.state<readonly string[]>([])
        const tanks = yield* Player.each("Tanks", Tank, {
          props: ({ slot }) => Effect.gen(function*() {
            return { colour: ["red", "blue"][slot]!, luck: (yield* Player.all).length + (yield* Random.next) }
          }),
          wire: ({ shot }, { id }) => Node.connect(shot, slot => shots.update(all => [...all, `${id}${slot}`]))
        })
        return { tanks: Effect.map(tanks.all, all => all.map(({ colour, luck }) => ({ colour, luck }))), shots: shots.get }
      })
    }) {}
    const game = driven(Node.simulation(Arena, { input: [Pad] }))
    game.go(["a", "b"])
    const tanks = game.read(arena => arena.tanks)
    assert.deepEqual(tanks.map((tank: any) => [tank.colour, Math.floor(tank.luck)]), [["red", 2], ["blue", 2]])
    game.go(["a", "b"], { b: fire() })
    const loaded = load(game.run, save(game.run, game.state()))
    const next = game.run.tick(loaded, { players: present(["a", "b"]), frames: { a: fire() } })
    assert.deepEqual(next.game.read((arena: any) => arena.shots), ["b1", "a0"])
    assert.deepEqual(next.game.read((arena: any) => arena.tanks), tanks, "a checkpoint holds what the props were")
  })

  it("names the node whose props went wrong", () => {
    class Broken extends Node.Service<Broken>()("Broken", {
      make: Player.each("Cars", Node.Service<{ readonly Any: true }>()("Any", { make: (_: { readonly n: number }) => Effect.void }), {
        props: () => Effect.die(new Error("no colours left"))
      })
    }) {}
    const { go } = driven(Node.simulation(Broken))
    const { node, cause } = failure(() => go(["a"]))
    assert.equal(node, "Broken")
    assert.match(String(cause), /no colours left/)
  })
})

describe("Player.group", () => {
  class Menu extends Node.Service<Menu>()("Menu", {
    make: Effect.gen(function*() {
      const { id } = yield* Player.Me
      yield* Input.capture([Pad.Steer])
      yield* Node.connect(Node.told(Pick), () => Node.free)
      return { of: id }
    })
  }) {}
  class Match extends Node.Service<Match>()("Match", {
    make: Effect.gen(function*() {
      const menus = yield* Player.group("Menus", Menu), last = yield* Node.state<Player.Id | null>(null)
      const cars = yield* Player.each("Cars", Car)
      yield* Node.connect(Player.anyone.pressed(Pad.Fire), ({ by }) => Effect.andThen(last.set(by), menus.spawn(by)))
      yield* Node.connect(Player.joined, () => Effect.flatMap(last.get, by => by ? menus.spawn(by) : Effect.void))
      return { cars, menus: Effect.map(menus.all, all => all.map(menu => menu.of)) }
    })
  }) {}
  const MatchGame = Node.simulation(Match, { input: [Pad], accepts: [Pick] })
  const xs = (match: Context.Service.Shape<typeof Match>) => Effect.flatMap(match.cars.all, Effect.forEach(car => car.x))

  it("opens a branch for the player that is named, and holds back only what they do", () => {
    const { go, read } = driven(MatchGame)
    go(["a", "b"])
    go(["a", "b"], { b: fire() })
    assert.deepEqual(read(match => match.menus), ["b"])
    go(["a", "b"], { a: steer(1), b: steer(1) })
    assert.deepEqual(read(xs), [1, 10], "the menu of one player does not stop the other")
    go(["a", "b"], { b: pick(1) })
    go(["a", "b"], { a: steer(1), b: steer(1) })
    assert.deepEqual(read(match => match.menus), [])
    assert.deepEqual(read(xs), [2, 11])
  })

  it("ends its branches when their player leaves, and makes none for somebody who has left", () => {
    const { go, read } = driven(MatchGame)
    go(["a", "b"])
    go(["a", "b"], { b: fire() })
    go(["a"])
    assert.deepEqual(read(match => match.menus), [])
    go(["a", "c"])
    assert.deepEqual(read(match => match.menus), [])
  })
})

describe("the controls of others", () => {
  class Referee extends Node.Service<Referee>()("Referee", {
    make: Effect.gen(function*() {
      const seen = yield* Node.state<unknown>(null), said = yield* Node.state<readonly unknown[]>([])
      const first = Player.of("a" as Player.Id)
      yield* Node.process(Effect.gen(function*() {
        yield* seen.set({ first: yield* first.read(Pad), all: yield* Player.anyone.read(Pad) })
      }))
      yield* Node.connect(first.told(Pick), ({ item }) => said.update(all => [...all, { first: item }]))
      yield* Node.connect(Player.anyone.told(Pick), one => said.update(all => [...all, one]))
      return { seen: seen.get, said: said.get }
    })
  }) {}

  it("are those of one player, or the strongest of everybody", () => {
    const { go, read } = driven(Node.simulation(Referee, { input: [Pad], accepts: [Pick] }))
    go(["a", "b"])
    go(["a", "b"], { a: steer(-1), b: fire(steer(0.25)) })
    assert.deepEqual(read(it => it.seen), { first: { Steer: -1, Fire: false }, all: { Steer: -1, Fire: true } })
    go(["a", "b"], { a: pick(1), b: pick(2) })
    assert.deepEqual(read(it => it.said), [{ first: 1 }, { by: "a", data: new Pick({ item: 1 }) }, { by: "b", data: new Pick({ item: 2 }) }])
  })
})

describe("a game for one player", () => {
  class Runner extends Node.Service<Runner>()("Runner", {
    make: Effect.gen(function*() {
      const x = yield* Node.state(0), picks = yield* Node.state<readonly number[]>([])
      yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(n => n + Steer)))
      yield* Node.connect(Node.told(Pick), ({ item }) => picks.update(all => [...all, item]))
      yield* Input.capture([Pad.Fire])
      return { x: x.get, picks: picks.get }
    })
  }) {}
  const Solo = Node.simulation(Runner, { input: [Pad], accepts: [Pick], players: 1 })

  it.effect("belongs to its player from the root on", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Solo), [player] = story.state.roster as readonly [Player.Id]
    story.hold(player, Pad.Steer, 1)
    story.tell(player, new Pick({ item: 4 }))
    story.tick(2)
    assert.deepEqual(story.read(({ x, picks }) => Effect.all({ x, picks })), { x: 3, picks: [4] })
  }))

  it("goes on when nobody is there, also from a checkpoint", () => {
    const { run, go, state, read } = driven(Solo, [])
    go([])
    go(["a"], { a: steer(1) })
    go([])
    go(["b"], { b: steer(0.5) })
    assert.equal(read(runner => runner.x), 1.5)
    const next = run.tick(load(run, save(run, state())), { players: present(["b"]), frames: { b: pick(2) } })
    assert.deepEqual(next.game.read((runner: any) => runner.picks), [2])
  })
})

it("refuses the controls of nobody, and names the node", () => {
  class Lost extends Node.Service<Lost>()("Lost", {
    make: Node.process(Input.read(Pad))
  }) {}
  const { go } = driven(Node.simulation(Lost, { input: [Pad] }) as never)
  assert.match(String(failure(() => go(["a"])).cause), /Lost is in the branch of no player\. Add it below Player\.each/)
})

it("refuses a checkpoint in which a branch belongs to somebody who is not in the match", () => {
  const { run, go, state } = driven(TrackGame)
  go(["a", "b"])
  const text = save(run, state())
  assert.include(text, '"owner":{"id":"a","slot":0}')
  assert.throws(() => load(run, text.replace('"owner":{"id":"a","slot":0}', '"owner":{"id":"z","slot":0}')))
  assert.throws(() => load(run, text.replace('"owner":{"id":"a","slot":0}', '"owner":{"id":"a","slot":1}')))
})

it("loads a checkpoint with a part that ended while its players were there", () => {
  class Half extends Node.Service<Half>()("Half", {
    make: Effect.gen(function*() {
      const cars = yield* Player.each("Cars", Car)
      yield* Node.connect(Player.anyone.pressed(Pad.Fire), () => Node.free)
      return { cars: cars.all }
    })
  }) {}
  class Whole extends Node.Service<Whole>()("Whole", {
    make: Effect.gen(function*() {
      const half = yield* Half.add("Half")
      return { half }
    })
  }) {}
  const { run, go, state } = driven(Node.simulation(Whole, { input: [Pad] }))
  go(["a", "b"])
  go(["a", "b"], { a: fire() })
  go(["a"])
  const text = save(run, state())
  assert.equal(save(run, load(run, text)), text)
})

describe("after a rollback", () => {
  /** Belongs to whoever fired. Late presses change whose it is, on the same tick and with the same number. */
  class Flag extends Node.Service<Flag>()("Flag", {
    make: Effect.gen(function*() {
      const way = yield* Node.state(0)
      yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => way.update(n => n + Steer)))
      yield* Node.after("0.3 seconds", Node.free)
      return { way: way.get }
    })
  }) {}
  /** Added in the middle of a match. */
  class Round extends Node.Service<Round>()("Round", { make: Player.each("Cars", Car) }) {}
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.gen(function*() {
      const cars = yield* Player.each("Cars", Car, { props: () => Effect.as(Random.next, {}) })
      const rounds = yield* Node.group("Rounds", Round), flags = yield* Player.group("Flags", Flag)
      yield* Node.after("0.2 seconds", rounds.spawn())
      yield* Node.connect(Player.anyone.pressed(Pad.Fire), ({ by }) => Effect.andThen(flags.spawn(by), cars.renew(by)))
      return { cars: cars.all, flags: flags.all }
    })
  }) {}
  const FieldGame = Node.simulation(Field, { input: [Pad], accepts: [Pick] })

  it("does not take the branch of one player for that of another", () => {
    const { run } = driven(FieldGame), who = present(["a", "b"])
    const input = (by?: string) => ({ players: who, frames: Object.fromEntries(["a", "b"].map(id =>
      [id, id === by ? fire() : steer(id === "a" ? 1 : -1)])) })
    const first = run.tick(run.start(who, 1), input())
    const expected = save(run, run.tick(run.tick(first, input("a")), input()))
    const again = driven(FieldGame).run, start = again.tick(again.start(who, 1), input())
    const there = again.tick(start, input("a"))
    again.tick(start, input("b")) // The same number, the same tick and the same props. Only the owner differs.
    assert.equal(save(again, again.tick(there, input())), expected)
  })

  it("is what a clean run is, in any order of arrival and from any checkpoint", () => {
    const random = (seed: number) => {
      let state = seed >>> 0
      return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
    }
    /** The nodes that a handler added deep in a branch. From a checkpoint they are made without that handler around them. */
    const sights = (field: Context.Service.Shape<typeof Field>) =>
      Effect.map(Effect.flatMap(field.cars, Effect.forEach(car => car.sights)), all => all.flat())
    let rolled = 0, deep = 0
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed), ticks = 40, some = <A>(from: readonly A[]) => from[Math.floor(next() * from.length)]!
      const plan: { readonly players: readonly Member[]; readonly frames: Record<string, Input.Frame> }[] = []
      let players = present(["p0", "p1"]), minted = 2
      for (let tick = 0; tick < ticks; tick++) {
        const chance = next()
        if (chance < 0.06 && players.length < 4) players = [...players, { id: `p${minted++}`, here: true }]
        else if (chance < 0.12 && players.length > 1) { const out = some(players); players = players.filter(one => one !== out) }
        else if (chance < 0.2) { const one = some(players); players = players.map(it => it === one ? { ...it, here: !it.here } : it) }
        plan.push({ players, frames: Object.fromEntries(players.map(({ id }) => {
          const frame = steer(Math.round(next() * 8 - 4) / 4), what = next()
          return [id, what < 0.15 ? fire(frame) : what < 0.3 ? Input.raise(frame, new Pick({ item: some([1, 5, 9]) })) : frame]
        })) })
      }
      const clean = driven(FieldGame, ["p0", "p1"]).run
      let state: State = clean.start(present(["p0", "p1"]), seed)
      const saves = [save(clean, state)]
      for (const input of plan) saves.push(save(clean, state = clean.tick(state, input)))

      const game = driven(FieldGame, ["p0", "p1"]).run
      const line = sessionTimeline(game, game.start(present(["p0", "p1"]), seed), {
        onConfirmed: ({ tick, state }) => assert.equal(save(game, state), saves[tick], `seed ${seed}, tick ${tick}`)
      })
      let late: { readonly at: number; readonly run: () => void }[] = []
      for (let tick = 1; tick <= ticks; tick++) {
        const { players, frames } = plan[tick - 1]!, after = () => tick + Math.floor(next() * 6)
        late.push({ at: after(), run: () => line.enroll(tick, players) })
        for (const { id } of players) late.push({ at: after(), run: () => line.submit(tick, id, frames[id]!) })
        for (const one of late) if (one.at <= tick) one.run()
        late = late.filter(it => it.at > tick)
        line.advance()
        if (tick > 7) line.settle(tick - 7)
      }
      for (const one of late) one.run()
      line.settle(ticks)
      rolled += line.progress().rollbacks

      for (const from of [5, 13, 21, 33]) {
        const other = driven(FieldGame, ["p0", "p1"]).run
        let at = load(other, saves[from]!)
        deep += (at.game.read(sights as never) as readonly unknown[]).length
        for (const input of plan.slice(from)) at = other.tick(at, input)
        assert.equal(save(other, at), saves[ticks], `seed ${seed}, from tick ${from}`)
      }
    }
    assert.isAbove(rolled, 300)
    assert.isAbove(deep, 20)
  })
})
