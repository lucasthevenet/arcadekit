/**
 * What a tick promises to every game: in which order its nodes run, who hears which input of whom, and that the same
 * inputs give the same bytes, however a machine got to a commit. The checks go through the program that sessions, replays
 * and hosts all drive.
 */
import { Clock, Context, Effect, Random, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story, TestDevices } from "arcadekit/testing"
import { load, save } from "../packages/arcadekit/src/internal/kernel/checkpoint.js"
import type { Game as AnyGame } from "../packages/arcadekit/src/internal/kernel/game.js"
import { type Program, program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Fact, Input as Frames, State } from "../packages/arcadekit/src/internal/kernel/records.js"
import { LapCompleted, Race as RaceRoot, RaceGame, RaceOver, Sail, Ui } from "./fixtures/harbor/index.ts"
import { peer } from "./peers.ts"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"

const one = Player.Id.make("0"), two = Player.Id.make("1"), three = Player.Id.make("2")
const open = (game: AnyGame<any>, props: object = {}) => program(game, { services: Context.empty(), props })
/** As long as this many ticks. */
const ticks = (count: number) => `${count * 50 / 3} millis` as const
/** What the root of a game offers at a commit. The program does not know the type of the game it runs. */
const at = <Root, A>(_root: { readonly Service: Root }, state: State, what: (root: Root) => Effect.Effect<A>): A =>
  (state.game as unknown as Node.View<Root>).read(what)
const message = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return String((error as Error).message)
  }
  return "nothing"
}

// ---------------------------------------------------------------------------------------------------------------------

const Pad = Input.actions("Pad", {
  Left: Input.button([Input.key("KeyA")]),
  Right: Input.button([Input.key("KeyD")])
})
class Pay extends Message.player("Pad.Pay", { coins: Schema.Array(Schema.Int) }) {}
class Ruled extends Message.authority("Ruled", { word: Schema.String }) {}
class Unlisted extends Message.authority("Unlisted") {}
class Said extends Message.make("Said", { words: Schema.Array(Schema.String) }) {}

describe("a tick", () => {
  it.effect("runs who left, who joined, the authority, presses, timers and then every process", () => Effect.gen(function*() {
    class Clock extends Node.Service<Clock>()("Clock", {
      make: Effect.fnUntraced(function*() {
        const log = yield* Node.state<readonly string[]>([])
        const say = (line: string) => log.update(all => [...all, line])
        // Connected the other way around, because only the kind of an event decides when it is heard.
        yield* Node.process(say("process"))
        yield* Node.after(ticks(2), say("timer"))
        yield* Node.connect(Player.anyone.pressed(Pad.Left), ({ by: player }) => say(`press ${player}`))
        yield* Node.connect(Node.told(Ruled), ({ word }) => say(word))
        yield* Node.connect(Player.joined, ({ id: player }) => say(`joined ${player}`))
        yield* Node.connect(Player.left, ({ id: player }) => say(`left ${player}`))
        return { log: log.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Clock, { input: [Pad], accepts: [Ruled] }), { roster: [one] })
    story.tick()
    story.roster([two])
    story.raise(two, Pad.Left)
    story.submit(new Ruled({ word: "ruled" }))
    story.tick()
    expect(story.read(clock => clock.log))
      .toEqual(["joined 0", "process", "left 0", "joined 1", "ruled", "press 1", "timer", "process"])
  }))

  it.effect("shows a listener what the node has changed before it told", () => Effect.gen(function*() {
    class Boat extends Node.Service<Boat>()("Boat", {
      make: Effect.fnUntraced(function*() {
        const laps = yield* Node.state(0), lap = yield* Node.signal()
        yield* Node.process(Effect.andThen(laps.update(n => n + 1), lap.emit()))
        return { laps: laps.get, lap }
      })
    }) {}
    class Board extends Node.Service<Board>()("Board", {
      make: Effect.fnUntraced(function*() {
        const seen = yield* Node.state<readonly number[]>([]), boat = yield* Boat.add("Boat")
        yield* Node.connect(boat.lap, () => Effect.flatMap(boat.laps, laps => seen.update(all => [...all, laps])))
        return { seen: seen.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Board))
    story.tick(3)
    expect(story.read(board => board.seen)).toEqual([1, 2, 3])
  }))

  it.effect("fails on signals that answer each other for ever, and keeps the commit before it", () => Effect.gen(function*() {
    class Court extends Node.Service<Court>()("Court", {
      make: Effect.fnUntraced(function*() {
        const ping = yield* Node.signal<number>(), pong = yield* Node.signal<number>(), hits = yield* Node.state(0)
        const answer = (to: Node.Signal<number>) => (left: number) =>
          Effect.andThen(hits.update(n => n + 1), left > 1 ? to.emit(left - 1) : Effect.void)
        yield* Node.connect(ping, answer(pong))
        yield* Node.connect(pong, answer(ping))
        yield* Node.connect(Player.anyone.told(Pay), ({ data }) => ping.emit(data.coins[0]!))
        return { hits: hits.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Court, { accepts: [Pay] }), { roster: [one] })
    // The handler of the press is the first of 256 calls inside each other.
    story.tell(one, new Pay({ coins: [255] }))
    expect(story.read(court => court.hits)).toBe(255)
    const before = story.checkpoint()
    expect(message(() => story.tell(one, new Pay({ coins: [256] })))).toMatch(/Court: signals still answer each other/)
    expect(story.checkpoint()).toBe(before)
    story.tick()
    expect(story.read(court => court.hits)).toBe(255)
  }))

  it.effect("keeps every announcement in order, also those nobody waits for, and refuses one the game does not list", () =>
    Effect.gen(function*() {
      const Child = Node.Service<{ readonly Child: true }>()("Child", {
        make: Effect.fnUntraced(function*() {
          const done = yield* Node.signal()
          yield* Node.process(Effect.gen(function*() {
            yield* Node.announce(new Said({ words: ["first"] }))
            yield* done.emit()
            yield* Node.announce(new Said({ words: ["last"] }))
          }))
          return { done }
        })
      })
      class Parent extends Node.Service<Parent>()("Parent", {
        make: Effect.fnUntraced(function*() {
          const child = yield* Child.add("Child")
          yield* Node.connect(child.done, () => Node.announce(new Said({ words: ["parent"] })))
        })
      }) {}
      const story = yield* Story.simulate(Node.simulation(Parent, { emits: [Said] }))
      story.tick()
      expect(story.emitted.map(fact => fact.message)).toEqual(["first", "parent", "last"].map(word => new Said({ words: [word] })))
      // The type of the game says so already. This is what a caller without TypeScript is told.
      const loose = yield* Story.simulate(Node.simulation(Parent) as never)
      expect(message(() => loose.tick())).toContain("Parent does not list Said in emits")
      expect(loose.state.tick).toBe(0)
    }))

  it.effect("takes on the random numbers a handler drew, though it changed nothing", () => Effect.gen(function*() {
    const lucky = (draws: number) => Effect.gen(function*() {
      class Bell extends Node.Service<Bell>()("Bell", {
        make: Effect.fnUntraced(function*() {
          const luck = yield* Node.state(0)
          yield* Node.after(ticks(1), Effect.replicateEffect(Random.next, draws))
          yield* Node.after(ticks(2), Effect.flatMap(Random.next, luck.set))
          return { luck: luck.get }
        })
      }) {}
      const story = yield* Story.simulate(Node.simulation(Bell), { seed: 4 })
      story.tick()
      const drawn = story.checkpoint()
      story.tick()
      const luck = story.read(bell => bell.luck)
      // Going back gives the numbers back too.
      story.restore(drawn)
      story.tick()
      expect(story.read(bell => bell.luck)).toBe(luck)
      return luck
    })
    expect(yield* lucky(0)).toBe(yield* lucky(0))
    expect(yield* lucky(3)).not.toBe(yield* lucky(0))
  }))

  it.effect("has the time of the match and not that of the machine", () => Effect.gen(function*() {
    class Watch extends Node.Service<Watch>()("Watch", {
      make: Effect.fnUntraced(function*() {
        const now = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Clock.currentTimeMillis, now.set))
        return { now: now.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Watch))
    story.tick(30)
    expect(story.read(watch => watch.now)).toBe(500)
  }))

  it.effect("freezes what a player and the authority tell it, and state before the next handler sees them", () => Effect.gen(function*() {
    const seen: unknown[] = []
    class Till extends Node.Service<Till>()("Till", {
      make: Effect.fnUntraced(function*() {
        const paid = yield* Node.state<{ readonly coins: readonly number[] }>({ coins: [] })
        yield* Node.connect(Player.anyone.told(Pay), ({ data }) => {
          seen.push(data, data.coins)
          return paid.set({ coins: [...data.coins] })
        })
        yield* Node.connect(Node.told(Ruled), ruled => Effect.sync(() => seen.push(ruled)))
        yield* Node.process(Effect.gen(function*() {
          const now = yield* paid.get
          seen.push(now, now.coins)
          yield* Node.announce(new Said({ words: ["paid"] }))
        }))
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Till, { accepts: [Pay, Ruled], emits: [Said] }), { roster: [one] })
    story.submit(new Ruled({ word: "pay" }))
    story.tell(one, new Pay({ coins: [1, 2] }))
    const [said] = story.emitted
    seen.push(said!.message, (said!.message as Said).words)
    expect(seen).toHaveLength(7)
    expect(seen.filter(value => !Object.isFrozen(value))).toEqual([])
  }))

  it.effect("keeps the identity of what no handler touched, also after going back", () => Effect.gen(function*() {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const walls = yield* Node.state([{ x: 1 }, { x: 2 }]), ticks = yield* Node.state(0)
        yield* Node.process(ticks.update(n => n + 1))
        return { walls: walls.get }
      })
    }) {}
    const Game = Node.simulation(Field), game = open(Game)
    const walls = (state: State) => at(Field, state, field => field.walls)
    const start = game.start(present([])), quiet = { players: present([]), frames: {} }
    const later = game.tick(game.tick(start, quiet), quiet)
    expect(walls(later)).toBe(walls(start))
    expect(walls(game.tick(start, quiet))).toBe(walls(start))
  }))

  it.effect("takes what the authority says, and only what the game accepts", () => Effect.gen(function*() {
    class Court extends Node.Service<Court>()("Court", {
      make: Effect.fnUntraced(function*() {
        const heard = yield* Node.state<readonly string[]>([])
        yield* Node.connect(Node.told(Ruled), ({ word }) => heard.update(all => [...all, word]))
        return { heard: heard.get }
      })
    }) {}
    const Game = Node.simulation(Court, { accepts: [Ruled] }), game = open(Game), players = present([one, two])
    const rule = (word: Schema.Json) => ({ tag: "Ruled", body: { _tag: "Ruled", word } })
    const told = [rule("yes"), { tag: "Unlisted", body: { _tag: "Unlisted" } }, rule(7), { tag: "Ruled", body: "nonsense" }, rule("sir")]
    const after = game.tick(game.start(players), { players, frames: {}, told })
    expect(at(Court, after, court => court.heard)).toEqual(["yes", "sir"])
    const story = yield* Story.simulate(Game)
    expect(message(() => story.submit(new Unlisted() as never))).toContain("does not list Unlisted in accepts")
  }))
})

describe("a timer", () => {
  class Egg extends Node.Service<Egg>()("Egg", {
    make: Effect.fnUntraced(function*() {
      const rings = yield* Node.state(0)
      yield* Node.every(ticks(3), rings.update(n => n + 1))
      return { rings: rings.get }
    })
  }) {}
  class Kitchen extends Node.Service<Kitchen>()("Kitchen", {
    make: Effect.fnUntraced(function*() {
      const eggs = yield* Node.group("Eggs", Egg)
      yield* Node.after(ticks(10), eggs.spawn())
      return { rings: Effect.flatMap(eggs.all, Effect.forEach(egg => egg.rings)) }
    })
  }) {}

  it.effect("counts from when its node joined, however long the game has run", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Node.simulation(Kitchen))
    const rings = () => story.read(kitchen => kitchen.rings)
    story.tick(9)
    expect(rings()).toEqual([])
    story.tick(3)
    expect(rings()).toEqual([0])
    // Timers run in the order of the tree, so the egg that joined in a timer already counted that tick.
    story.tick(1)
    expect(rings()).toEqual([1])
    story.tick(3)
    expect(rings()).toEqual([2])
  }))

  it.effect("is saved as far as it got, and restored once", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Node.simulation(Egg))
    story.tick(2)
    const waiting = story.checkpoint()
    story.tick()
    const after = story.checkpoint()
    for (let again = 0; again < 2; again++) {
      story.restore(waiting)
      expect(story.read(egg => egg.rings)).toBe(0)
      story.tick()
      expect(story.read(egg => egg.rings)).toBe(1)
      expect(story.checkpoint()).toBe(after)
    }
  }))

  it.effect("moves when it starts again, and may stop one that is due after it", () => Effect.gen(function*() {
    class Bench extends Node.Service<Bench>()("Bench", {
      make: Effect.fnUntraced(function*() {
        const log = yield* Node.state<readonly string[]>([])
        const say = (line: string) => log.update(all => [...all, line])
        const boost = yield* Node.timer(ticks(4), say("boost over"))
        const first = yield* Node.timer(ticks(6), Effect.andThen(say("first"), Effect.suspend(() => second.stop)))
        const second = yield* Node.timer(ticks(6), say("second"))
        yield* Node.connect(Player.anyone.pressed(Pad.Left), () => boost.start())
        yield* Node.connect(Player.anyone.pressed(Pad.Right), () => Effect.andThen(second.start(), first.start()))
        return { log: log.get, left: boost.left }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Bench, { input: [Pad] }), { roster: [one] })
    const press = (button: Input.Pressable) => {
      story.raise(one, button)
      story.tick()
    }
    const log = () => story.read(bench => bench.log)
    press(Pad.Left)
    story.tick(1)
    press(Pad.Left)
    story.tick(3)
    // Without the second press it would have ended on the tick before this one.
    expect(log()).toEqual([])
    story.tick(1)
    expect(log()).toEqual(["boost over"])
    press(Pad.Right)
    story.tick(10)
    expect(log()).toEqual(["boost over", "first"])
  }))

  it.effect("needs an end, and a tick that asks for another one leaves the commit before it", () => Effect.gen(function*() {
    class Fuse extends Node.Service<Fuse>()("Fuse", {
      make: Effect.fnUntraced(function*({ first }: { readonly first: number }) {
        const fuse = yield* Node.after(first, Effect.void)
        yield* Node.connect(Player.anyone.pressed(Pad.Left), () => fuse.start(Infinity))
        yield* Node.connect(Player.anyone.pressed(Pad.Right), () => fuse.start(1e300))
      })
    }) {}
    const Game = Node.simulation(Fuse, { input: [Pad] })
    for (const first of [Infinity, 1e300]) {
      expect(message(() => Effect.runSync(Story.simulate(Game, { props: { first } })))).toMatch(/Fuse: .*timer needs an end/)
    }
    const story = yield* Story.simulate(Game, { props: { first: 5000 }, roster: [one] })
    story.tick()
    const before = story.checkpoint()
    for (const button of [Pad.Left, Pad.Right]) {
      expect(message(() => story.press(one, button))).toMatch(/Fuse: .*timer needs an end/)
      expect(story.checkpoint()).toBe(before)
    }
  }))
})

// Who hears what --------------------------------------------------------------------------------------------------------

// `Ok` and `Go` share a button of the pad.
const Desk = Input.actions("Desk", {
  Ok: Input.button([Input.key("Enter"), Input.pad("South")]),
  Go: Input.button([Input.key("Space"), Input.pad("South")]),
  Push: Input.axis([Input.keys("KeyA", "KeyD")]),
  Help: Input.button([Input.key("F1"), Input.pad("South")], { global: true })
})
/** Opens a panel for one player or for everybody. */
class Open extends Message.player("Desk.Open", { by: Schema.NullOr(Player.Id) }) {}
/** Opens a dialog of everybody, with a panel inside for each of these. */
class Ask extends Message.player("Desk.Ask", { each: Schema.Array(Player.Id) }) {}
class Shut extends Message.player("Desk.Shut") {}
/** Closes every panel. */
class Close extends Message.player("Desk.Close") {}

/** Holds back `Ok` and `Push`, of one player or of everybody, and says whose presses it heard. */
class Panel extends Node.Service<Panel>()("Panel", {
  props: Schema.Struct({ by: Schema.NullOr(Player.Id) }),
  make: Effect.fnUntraced(function*({ by }) {
    yield* (by ? Player.of(by) : Player.anyone).capture([Desk.Ok, Desk.Push])
    const ok = yield* Node.state("")
    const add = (player: string) => ok.update(all => all + player)
    if (by) yield* Node.connect(Player.of(by).pressed(Desk.Ok), () => add(by))
    else yield* Node.connect(Player.anyone.pressed(Desk.Ok), ({ by: player }) => add(player))
    return { ok: ok.get }
  })
}) {}
/** Holds back `Go`, and waits for nothing. */
class Lock extends Node.Service<Lock>()("Lock", { make: () => Player.anyone.capture([Desk.Go]) }) {}

/** Counts what nobody holds back from it. */
class Ear extends Node.Service<Ear>()("Ear", {
  make: Effect.fnUntraced(function*() {
    const heard = yield* Node.state({ ok: "", go: "", help: "", held: 0, pushed: 0 })
    const add = (key: "ok" | "go" | "help") => ({ by }: { readonly by: Player.Id }) =>
      heard.update(all => ({ ...all, [key]: all[key] + by }))
    yield* Node.connect(Player.anyone.pressed(Desk.Ok), add("ok"))
    yield* Node.connect(Player.anyone.pressed(Desk.Go), add("go"))
    yield* Node.connect(Player.anyone.pressed(Desk.Help), add("help"))
    yield* Node.process(Effect.gen(function*() {
      for (const { id: player } of yield* Player.all) {
        const { Go, Push } = yield* Player.of(player).read(Desk)
        yield* heard.update(all => ({ ...all, held: all.held + Number(Go), pushed: all.pushed + Push }))
      }
    }))
    return { heard: heard.get }
  })
}) {}
/** Holds back what a `Panel` does, for everybody. It has panels of some players inside, and an ear that holds back nothing. */
class Dialog extends Node.Service<Dialog>()("Dialog", {
  make: Effect.fnUntraced(function*() {
    yield* Player.anyone.capture([Desk.Ok, Desk.Push])
    const ok = yield* Node.state(""), inner = yield* Node.group("Inner", Panel), ear = yield* Ear.add("Ear")
    yield* Node.connect(Player.anyone.pressed(Desk.Ok), ({ by: player }) => ok.update(all => all + player))
    return {
      ok: ok.get, add: inner.spawn, inner: Effect.flatMap(inner.all, Effect.forEach(panel => panel.ok)),
      ear: Effect.map(ear.heard, heard => heard.ok)
    }
  })
}) {}
class Office extends Node.Service<Office>()("Office", {
  make: Effect.fnUntraced(function*() {
    const ear = yield* Ear.add("Ear"), sibling = yield* Ear.add("Sibling")
    const panels = yield* Node.group("Panels", Panel), dialogs = yield* Node.group("Dialogs", Dialog)
    const locks = yield* Node.group("Locks", Lock)
    yield* Node.connect(Player.anyone.told(Open), ({ data }) => panels.spawn({ by: data.by }))
    yield* Node.connect(Player.anyone.told(Ask), Effect.fnUntraced(function*({ data: { each } }) {
      const dialog = yield* dialogs.spawn()
      for (const by of each) yield* dialog.add({ by })
    }))
    yield* Node.connect(Player.anyone.told(Shut), () => locks.spawn())
    yield* Node.connect(Player.anyone.told(Close), () => panels.free())
    return {
      ear: ear.heard, sibling: sibling.heard,
      panels: Effect.flatMap(panels.all, Effect.forEach(panel => panel.ok)),
      dialogs: Effect.flatMap(dialogs.all, Effect.forEach(({ ok, inner, ear }) => Effect.all({ ok, inner, ear })))
    }
  })
}) {}
const Offices = Node.simulation(Office, { input: [Desk], accepts: [Open, Ask, Shut, Close] })

const seen = (state: State) => at(Office, state, ({ ear, sibling, panels, dialogs }) =>
  Effect.all({ ear, sibling, panels, dialogs }))
const office = open(Offices)
const does = (...input: readonly Input.Act[]) => Input.raise(Input.neutral, ...input)
/** Run frames of a fixed roster. */
const drive = (state: State, ...frames: readonly Frames["frames"][]) =>
  frames.reduce((state, frames) => office.tick(state, { players: state.players, frames }), state)
const panel = (by: Player.Id | null) => ({ [one]: does(new Open({ by })) })
const ok = does(Desk.Ok)
/** What a pad sends when South goes down, and while it is held. */
const south = () => {
  const pad = TestDevices.seats({ actions: [Desk] }).button(0, "South", true)
  return { down: pad.sample()[0]!, held: pad.sample()[0]! }
}

describe("input", () => {
  it.effect("reaches each node by its own controls, whatever the nodes around it listen to", () => Effect.gen(function*() {
    const Side = Node.Service<{ readonly Side: true }>()("Side", {
      make: Effect.fnUntraced(function*({ button }: { readonly button: "Left" | "Right" }) {
        const heard = yield* Node.state(0)
        yield* Node.connect(Player.anyone.pressed(Pad[button]), () => heard.update(n => n + 1))
        return { heard: heard.get }
      })
    })
    class Both extends Node.Service<Both>()("Both", {
      make: Effect.fnUntraced(function*() {
        const left = yield* Side.add("Left", { button: "Left" }), right = yield* Side.add("Right", { button: "Right" })
        const all = yield* Node.state(0)
        yield* Node.connect(Player.anyone.pressed(Pad.Left), () => all.update(n => n + 1))
        yield* Node.connect(Player.anyone.pressed(Pad.Right), () => all.update(n => n + 1))
        return { heard: Effect.all([left.heard, right.heard, all.get]) }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Both, { input: [Pad] }), { roster: [one] })
    story.press(one, Pad.Left)
    story.press(one, Pad.Left)
    story.press(one, Pad.Right)
    expect(story.read(both => both.heard)).toEqual([2, 1, 3])
  }))

  it("is heard by everybody who listens, and ignored from a player who is not in the match", () => {
    const { ear, sibling } = seen(drive(office.start(present([one])), { [one]: ok, [two]: ok }))
    expect([ear.ok, sibling.ok]).toEqual(["0", "0"])
    // Nor does the commit keep anything of it, such as a button that would have to be let go.
    const { down, held } = south(), open = drive(office.start(present([one])), panel(null))
    expect(save(office, drive(open, { [one]: ok, [two]: down }, { [two]: held }))).toBe(save(office, drive(open, { [one]: ok }, {})))
  })

  it.effect("brings every message of a tick, by slot and then in the order made, without data that does not fit", () =>
    Effect.gen(function*() {
      class Till extends Node.Service<Till>()("Till", {
        make: Effect.fnUntraced(function*() {
          const log = yield* Node.state<readonly string[]>([])
          yield* Node.connect(Player.anyone.told(Pay), ({ by: player, data }) => log.update(all => [...all, `${player}: ${data.coins}`]))
          return { log: log.get }
        })
      }) {}
      const game = open(Node.simulation(Till, { accepts: [Pay] })), players = present([one, two])
      const pays = (...data: readonly Schema.Json[]) => ({ ...Input.neutral, actions: { [Pay.tag]: data } })
      const after = game.tick(game.start(players), {
        players, frames: { [two]: pays({ coins: [3] }), [one]: pays({ coins: [1] }, { coins: "two" }, { coins: [2, 2] }) }
      })
      expect(at(Till, after, till => till.log)).toEqual(["0: 1", "0: 2,2", "1: 3"])
    }))

  it("is a press when a tap is shorter than a tick, and one press however long a button is held", () => {
    const keys = TestDevices.seats({ actions: [Desk] })
    const tapped = drive(office.start(present([one])), { [one]: keys.tap("Space").sample()[0]! })
    expect(seen(tapped).ear).toMatchObject({ go: "0", held: 1 })

    const first = keys.key("Space", true).key("KeyD", true).sample()[0]!, second = keys.sample()[0]!
    const guess = Input.predict(Input.raise(first, new Open({ by: null })))
    const held = seen(drive(office.start(present([one])), { [one]: first }, { [one]: second }, { [one]: guess }, { [one]: guess }))
    // A prediction goes on holding. It neither presses nor tells again.
    expect(held).toMatchObject({ ear: { go: "0", held: 4, pushed: 4 }, panels: [] })
  })
})

describe("a capture", () => {
  it("holds back from the tick after it was made, for as long as its node lives", () => {
    const pushing = { ...ok, actions: { ...ok.actions, [Desk.Push.id]: 1 } }, start = office.start(present([one]))
    const opening = drive(start, { [one]: Input.raise(pushing, new Open({ by: null })) })
    expect(seen(opening)).toMatchObject({ ear: { ok: "0", pushed: 1 }, panels: [""] })
    const during = drive(opening, { [one]: pushing }, { [one]: Input.raise(pushing, new Close()) })
    expect(seen(during)).toMatchObject({ ear: { ok: "0", pushed: 1 }, panels: [] })
    // What is held comes back once the panel is gone. A press that was made meanwhile does not.
    const after = drive(during, { [one]: { ...Input.neutral, actions: { [Desk.Push.id]: 1 } } })
    expect(seen(after).ear).toMatchObject({ ok: "0", pushed: 2 })
  })

  it("is refused for a global action", () => {
    class Jail extends Node.Service<Jail>()("Jail", { make: () => Player.anyone.capture([Desk]) }) {}
    expect(message(() => Effect.runSync(Story.simulate(Node.simulation(Jail))))).toContain("Nobody can hold back a global action: Desk.Help")
  })

  it("of one player leaves everybody else alone", () => {
    const pushing = { ...ok, actions: { ...ok.actions, [Desk.Push.id]: 1 } }
    const state = drive(office.start(present([one, two])), panel(two), { [one]: pushing, [two]: pushing })
    expect(seen(state)).toMatchObject({ ear: { ok: "0", pushed: 1 }, panels: ["1"] })
  })

  it("made last is in front, and of two in one tick the later one", () => {
    const start = office.start(present([one]))
    expect(seen(drive(start, panel(null), panel(null), { [one]: ok })).panels).toEqual(["", "0"])
    const both = { [one]: does(new Open({ by: null }), new Open({ by: null })) }
    expect(seen(drive(start, both, { [one]: ok })).panels).toEqual(["", "0"])
  })

  it("of everybody beats one of a single player that was made later", () => {
    const state = drive(office.start(present([one, two])), panel(null), panel(two), { [one]: ok, [two]: ok })
    expect(seen(state).panels).toEqual(["01", ""])
  })

  it("of a player inside one of everybody keeps the input of that player", () => {
    const asked = drive(office.start(present([one, two, three])), { [one]: does(new Ask({ each: [two, three] })) })
    const inside = seen(drive(asked, { [one]: ok, [two]: ok, [three]: ok }))
    // The dialog and what is below it hear whoever has no panel in it, and nobody outside hears anything.
    expect(inside).toMatchObject({ ear: { ok: "" }, dialogs: [{ ok: "0", ear: "0", inner: ["1", "2"] }] })
    // It still beats a panel that is not in it, though that one is newer.
    const beside = seen(drive(asked, panel(two), { [two]: ok }))
    expect(beside).toMatchObject({ panels: [""], dialogs: [{ inner: ["1", ""] }] })
  })
})

describe("two actions on one button", () => {
  it("both happen while nobody holds one of them back", () => {
    const { down } = south()
    expect(down.groups).toEqual([["Desk.Ok", "Desk.Go", "Desk.Help"]])
    expect(seen(drive(office.start(present([one])), { [one]: down })).ear).toMatchObject({ ok: "0", go: "0", help: "0", held: 1 })
  })

  it("are one press for a panel that waits for it, and stay with the panel until the button is let go", () => {
    const { down, held } = south(), open = drive(office.start(present([one])), panel(null))
    const pressed = drive(open, { [one]: down }, { [one]: Input.raise(held, new Close()) })
    expect(seen(pressed)).toMatchObject({ ear: { ok: "", go: "", held: 0 }, panels: [] })
    // The panel is gone, and the button is still down.
    const still = drive(pressed, { [one]: held }, { [one]: held })
    expect(seen(still).ear).toMatchObject({ go: "", held: 0 })
    // Whoever starts from a checkpoint knows whose the button is.
    const loaded = drive(load(office, save(office, pressed)), { [one]: held })
    expect(seen(loaded).ear).toMatchObject({ go: "", held: 0 })
    const again = drive(still, { [one]: Input.neutral }, { [one]: down }, { [one]: held })
    expect(seen(again).ear).toMatchObject({ ok: "0", go: "0", held: 2 })
  })

  it("are not taken by a node that holds one back and waits for neither", () => {
    const state = drive(office.start(present([one])), { [one]: does(new Shut()) }, { [one]: south().down })
    expect(seen(state).ear).toMatchObject({ ok: "0", go: "", held: 0 })
  })

  it("do not hold back a global one", () => {
    const state = drive(office.start(present([one])), panel(null), { [one]: south().down })
    expect(seen(state)).toMatchObject({ ear: { ok: "", go: "", help: "0" }, panels: ["0"] })
  })
})

// ---------------------------------------------------------------------------------------------------------------------

describe("the nodes of a game", () => {
  const Keys = Input.actions("Match", { Next: Input.button() })
  const Round = Node.Service<{ readonly Round: true }>()("Round", {
    make: Effect.fnUntraced(function*() {
      const played = yield* Node.state(0)
      yield* Node.process(played.update(n => n + 1))
      return { played: played.get }
    })
  })
  const Bonus = Node.Service<{ readonly Bonus: true }>()("Bonus", {
    make: () => Effect.map(Random.next, luck => ({ luck }))
  })
  class Match extends Node.Service<Match>()("Match", {
    make: Effect.fnUntraced(function*() {
      const count = yield* Node.state(1)
      const rounds = yield* Node.group("Rounds", Round), bonuses = yield* Node.group("Bonuses", Bonus)
      yield* Node.connect(Player.joined, () => rounds.spawn())
      yield* Node.connect(Player.anyone.pressed(Keys.Next), Effect.fnUntraced(function*() {
        yield* rounds.free()
        yield* rounds.spawn()
        yield* bonuses.free()
        yield* count.update(n => n + 1)
        if ((yield* count.get) === 2) yield* bonuses.spawn()
      }))
      return {
        played: Effect.flatMap(rounds.all, Effect.forEach(round => round.played)),
        luck: Effect.map(bonuses.all, all => all.map(bonus => bonus.luck))
      }
    })
  }) {}
  const Matches = Node.simulation(Match, { input: [Keys] })

  it.effect("are the same in a story, in a session and in a replay", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Matches, { roster: [one], seed: 0 })
    const session = yield* Session.run(Matches, { seed: 0, record: true, checkpointInterval: 1 })
    for (let tick = 1; tick <= 6; tick++) {
      if (tick === 3 || tick === 5) {
        story.raise(one, Keys.Next)
        session.press("0", Keys.Next)
      }
      story.tick()
      yield* session.tick()
      expect(session.checkpoint()).toBe(story.checkpoint())
      expect(story.read(match => match.luck)).toHaveLength(tick === 3 || tick === 4 ? 1 : 0)
    }
    // The last round joined in tick 5, so it has played tick 6.
    expect(story.read(match => match.played)).toEqual([1])
    const again = yield* Replay.run(Matches, session.recording()!)
    expect(again.diverged).toEqual([])
    expect(again.checkpoint).toBe(story.checkpoint())
  }))
})

/**
 * One long race with everything in it: a player who joins late, one who leaves with an open bag and comes back, taps, held
 * buttons, and one button that means two things.
 */
describe("a long race", () => {
  const Join = 100, Leave = 420, Return = 500, Length = 900, laps = { laps: 1 }
  const race = open(RaceGame, laps)
  const pad = () => TestDevices.seats({ actions: [Sail, Ui] })
  const pads = new Map([
    // Opens the bag, looks at both items and takes the first with the button that also boosts, which stays down.
    [one, pad().at(200, it => it.tap("Tab")).at(205, it => it.tap("ArrowDown")).at(208, it => it.tap("ArrowUp"))
      .at(210, it => it.button(0, "South", true)).at(216, it => it.button(0, "South", false))
      .at(400, it => it.button(0, "South", true)).at(403, it => it.button(0, "South", false))],
    [two, pad().at(190, it => it.key("Space", true)).at(196, it => it.key("Space", false)).at(Leave - 20, it => it.tap("Tab"))],
    [three, pad().at(300, it => it.tap("Space")).at(600, it => it.tap("Tab"))]
  ])
  const rosterAt = (tick: number) => [...pads.keys()].filter(player =>
    player === one || (player === two ? tick < Leave || tick >= Return : tick >= Join))
  const fleet = (state: State) => at(RaceRoot, state, race => Effect.flatMap(race.fleet, Effect.forEach(boat =>
    Effect.map(race.next(boat.rounded), next => ({ ...boat, next })))))
  /** What the devices say, with somebody at the helm who steers at the next buoy. */
  const frameOf = (state: State, player: Player.Id): Input.Frame => {
    const raw = pads.get(player)!.sample()[0]!, boat = fleet(state).find(boat => boat.player === player)
    if (!boat) return raw
    const off = Math.atan2(boat.next.y - boat.y, boat.next.x - boat.x) - boat.heading
    const steer = Math.max(-1, Math.min(1, Math.atan2(Math.sin(off), Math.cos(off)) * 30))
    return { ...raw, actions: { ...raw.actions, [Sail.Steer.id]: steer, [Sail.Throttle.id]: 1 } }
  }

  const facts: Fact[] = [], truth: Frames[] = [], history = [race.start(present([one, two]), 7)]
  // Every tick is written while the game stands at it, so nothing in here has been gone back to.
  const saved = [save(race, history[0]!)]
  for (let tick = 1; tick <= Length; tick++) {
    const before = history.at(-1)!, roster = rosterAt(tick)
    // Every pad is sampled, so that each one knows which tick it is.
    const frames = Object.fromEntries([...pads.keys()].map(player => [player, frameOf(before, player)]))
    truth.push({ players: present(roster), frames: Object.fromEntries(roster.map(player => [player, frames[player]!])) })
    history.push(race.tick(before, truth.at(-1)!, { emitted: fact => facts.push(fact) }))
    saved.push(save(race, history.at(-1)!))
  }
  const end = saved.at(-1)!
  const boatOf = (tick: number, player: Player.Id) => fleet(history[tick]!).find(boat => boat.player === player)
  const play = (game: Program, from: State, inputs: readonly Frames[]) =>
    save(game, inputs.reduce((state, input) => game.tick(state, input), from))

  it("has everything in it that is hard to go back to", () => {
    expect(facts.map(fact => fact.tag)).toEqual(expect.arrayContaining([LapCompleted.tag, RaceOver.tag]))
    expect(saved.some(text => text.includes("Inventory/#") || text.includes('"type":"Inventory"'))).toBe(true)
    expect(saved.some(text => text.includes('"spent":{"0":["Sail.Boost"]}'))).toBe(true)
    // The first item of the bag gives three seconds, and the button that took it did not boost as well.
    expect(boatOf(212, one)!.boost).toBeCloseTo(3, 1)
    expect(boatOf(192, two)!.boost).toBeGreaterThan(0.6)
    expect(boatOf(301, three)!.boost).toBeGreaterThan(0.6)
  })

  it("gives a player who joins a boat, takes it away with all it has, and gives a new one to who returns", () => {
    expect(boatOf(Join - 1, three)).toBeUndefined()
    expect(boatOf(Join, three)).toMatchObject({ x: 10, rounded: 0 })
    const before = saved[Leave - 1]!, after = saved[Leave]!
    expect(boatOf(Leave - 1, two)!.rounded).toBeGreaterThan(0)
    expect(before).toContain('"type":"Inventory"')
    expect(after).not.toContain('"type":"Inventory"')
    expect(after).not.toContain('"player":"1"')
    expect(boatOf(Return, two)).toMatchObject({ rounded: 0, boost: 0 })
  })

  it("ends in the same bytes from the start and from a checkpoint of any tick, in another program", () => {
    expect(play(race, history[0]!, truth)).toBe(end)
    // Close together where the bag, the boosts and the shared button are.
    const picks = history.map((_, tick) => tick).filter(tick => tick % 90 === 0 || tick >= 196 && tick <= 220 && tick % 3 === 0)
    for (const tick of [...picks, Leave - 1, Leave, Return]) {
      const other = open(RaceGame, laps)
      expect(save(race, history[tick]!)).toBe(saved[tick])
      expect(play(other, load(other, saved[tick]!), truth.slice(tick, tick + 1))).toBe(saved[tick + 1] ?? end)
      expect(play(other, load(other, saved[tick]!), truth.slice(tick))).toBe(end)
    }
  })

  for (const delay of [1, 4, 9]) {
    it(`is corrected when everybody else is ${delay} ticks late, and confirms each announcement once`, () => {
      const { state, mispredicted, heard } = peer(open(RaceGame, laps), open(RaceGame, laps).start(present([one, two]), 7), truth, one, delay)
      expect(mispredicted).toBeGreaterThan(0)
      expect(save(race, state)).toBe(end)
      expect(heard).toEqual(facts)
    })
  }
})
