/**
 * The rules of a tick as data: a name and a `run` that throws on failure. `test/scene-kernel.test.ts` runs them against
 * the model in this folder and against the kernel the package ships. `scripts/sabotage-kernel.ts` finds them by name.
 */
import type { KernelDriver, Machine } from "./driver.ts"
import { bindings, race, shell } from "./harbor.ts"
import type { Bindings, Choices, Devices } from "./host.ts"
import type { Button, Child, Fact, Frame, Input, Json, Model, Note, Program, Scene, State } from "./kernel.ts"

export interface Check {
  readonly name: string
  /** Throws if the kernel behind the driver breaks the rule. */
  readonly run: (driver: KernelDriver) => void
}

const holds = (condition: boolean) => { if (!condition) throw new Error("does not hold") }

type Frames = Input["frames"]
type Step = NonNullable<Scene["step"]>
const press: Button = { held: true, pressed: true }, hold: Button = { held: true, pressed: false }
const frame = (actions: Frame["actions"] = {}, notes: readonly Note[] = []): Frame => ({ actions, groups: [], notes })
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const at = (state: State, path: string) => state.nodes.find(node => node.path === path)
const model = (state: State, path: string): Readonly<Record<string, any>> => at(state, path)?.model ?? {}
const play = (game: Program, from: State, inputs: readonly Input[], reverse = false) =>
  inputs.reduce((state, input) => game.tick(state, input, { reverse }), from)
/** Run frames for a fixed roster. */
const drive = (game: Program, from: State, ...frames: readonly Frames[]) =>
  play(game, from, frames.map(it => ({ roster: from.roster, frames: it })))
/** Run frames in which `a` is the authority. */
const ruled = (game: Program, from: State, ...frames: readonly Frames[]) =>
  play(game, from, frames.map(it => ({ roster: from.roster, frames: it, authority: "a" })))
const failure = (run: () => unknown) => { try { run(); return "" } catch (error) { return (error as Error).message } }
const n = (value: Json | undefined) => Number(value ?? 0)
const plus = (field: string): Step => $ => $.evolve({ [field]: n($.model[field]) + 1 })
const append = (field: string, value: Json): Step => $ => $.evolve({ [field]: [...$.model[field] as Json[], value] })

// One long race with everything in it: three players, a join, a leave, timers, a choice, a shared button ---------------

const Join = 14, Leave = 26, Length = 48
const go = { "Sail.Throttle": 1, "Sail.Steer": 1 }
const devices = (player: string, tick: number): Devices => {
  const down = (button: string, from: number, to = from) => tick >= from && tick <= to ? [button] : []
  const buttons: Readonly<Record<string, readonly string[]>> = {
    a: [...down("Tab", 10), ...down("Down", 11), ...down("South", 13, 17), ...down("South", 22)],
    b: [...down("Space", 2, 8), ...down("Tab", 20)],
    c: down("Tab", 30)
  }
  const tapped = player === "c" && tick === 18 ? ["Space"] : []
  return { down: buttons[player]!, tapped, axes: tick % 9 === 8 ? {} : go }
}
const chosen = (player: string, tick: number): Choices => player === "b" && tick === 12 ? { "Sail.Burst": [4] } : {}
const rosterAt = (tick: number) =>
  [["a", true] as const, ["b", tick < Leave] as const, ["c", tick >= Join] as const].flatMap(([id, here]) => here ? [id] : [])

const Pause = "Game/Race/Pause", Menu = `${Pause}/PauseMenu`
const full: Frames = { a: frame(go), b: frame(go) }
const confirm = frame({ "Ui.Confirm": press })
const choices = (state: State) => model(state, Pause)["choices"]

/** Everything the long race, the couch and the shells cost, built once per driver. */
interface World {
  readonly truth: readonly Input[]
  readonly harbor: Program
  readonly begin: State
  readonly history: readonly State[]
  readonly end: State
  /** What every tick emitted. */
  readonly facts: readonly Fact[]
  readonly mail: readonly string[]
  /** Three ticks in: the countdown is gone. */
  readonly racing: State
  /** One tick later: player `a` has the inventory open. */
  readonly bag: State
  /** The same race on a couch, where seat b opens the menu on tick 10 and leaves it on tick 15 with South. */
  readonly couch: Machine
  /** The shell whose pause menu belongs to the seat that opened it, and the one whose menu is shared. */
  readonly opened: Program
  readonly shared: Program
}

function build(driver: KernelDriver): World {
  const truth: readonly Input[] = Array.from({ length: Length }, (_, i) => ({
    roster: rosterAt(i + 1),
    frames: Object.fromEntries(rosterAt(i + 1).map(player =>
      [player, driver.sample(bindings, devices(player, i), devices(player, i + 1), chosen(player, i + 1))]))
  }))
  const harbor = race(driver.program), begin = harbor.start(["a", "b"])
  const facts: Fact[] = [], mail: string[] = []
  const history = truth.reduce<State[]>((states, input) => [...states, harbor.tick(states.at(-1)!, input, {
    emitted: fact => facts.push(fact),
    mail: (round, from, to, tag) => mail.push(`${states.length} ${round} ${from} ${to} ${tag}`)
  })], [begin])
  const racing = drive(harbor, begin, full, full, full)
  const couch = driver.machine(shell(driver.program), race(driver.program), "Game/Race", bindings, ["a", "b"])
  for (let tick = 1; tick <= 40; tick++) {
    const down = tick === 10 ? ["Escape"] : tick === 15 ? ["South"] : []
    couch.tick({ a: { down: [], axes: go }, b: { down, axes: go } }, { b: chosen("b", tick) })
  }
  return {
    truth, harbor, begin, history, end: history.at(-1)!, facts, mail, racing, couch,
    bag: drive(harbor, racing, { a: frame({ "Sail.Bag": press }), b: frame() }),
    opened: shell(driver.program), shared: shell(driver.program, { shared: true })
  }
}

const built = new WeakMap<KernelDriver, World>()
const world = (driver: KernelDriver): World => {
  const found = built.get(driver)
  if (found) return found
  const fresh = build(driver)
  built.set(driver, fresh)
  return fresh
}

// Fixtures of single checks -------------------------------------------------------------------------------------------

const rally = (driver: KernelDriver, hits: number) => {
  const Player = (name: string, other: string): Scene => ({
    name, uses: [other], init: $ => $.props,
    step: $ => n($.model["serve"]) > 0 ? $.send(other, "Ball", $.model["serve"]) : $,
    update: { Ball: $ => n($.body) > 1 ? $.send(other, "Ball", n($.body) - 1) : $ }
  })
  const Ping = Player("Ping", "Pong"), Pong = Player("Pong", "Ping")
  const court = driver.program({ name: "Court", children: () => [{ scene: Ping, props: { serve: hits } }, { scene: Pong }] })
  const state = court.start([]), before = JSON.stringify(state)
  return { error: failure(() => drive(court, state, {})), untouched: JSON.stringify(state) === before }
}

const Modal = (name: string): Scene => ({ name, input: ["ok"], captures: ["ok"], press: { ok: plus("heard") } })
/** Which modal hears a press. `opened` gives the tick that opens each, and `declared` the order in `children`. */
const inFront = (driver: KernelDriver, declared: readonly string[], opened: Readonly<Record<string, number>>) => {
  const scenes = declared.map(name => ({ name, scene: Modal(name) }))
  const desk = driver.program({
    name: "Desk", init: () => ({ tick: 0 }), step: $ => $.evolve({ tick: $.tick }),
    children: ({ model }) => scenes.map(({ name, scene }) => opened[name]! <= n(model["tick"]) && { scene })
  })
  const state = drive(desk, desk.start(["a"]), {}, {}, {}, { a: frame({ ok: press }) })
  return declared.filter(name => model(state, `Desk/${name}`)["heard"] === 1).join()
}

/** One press through a local tree of a session and a panel beside it. */
const beside = (
  driver: KernelDriver, panel: Scene, binding: Bindings, down: string, globals: readonly string[] = []
) => {
  const Session: Scene = { name: "Session" }
  const app = driver.program({
    name: "App", input: globals, press: { pause: plus("paused") }, children: () => [{ scene: Session }, { scene: panel }]
  }, { tier: "local", globals })
  const input: Input = { roster: ["a"], frames: { a: driver.sample(binding, driver.idle, { down: [down] }) } }
  return { passed: app.pass(app.start(["a"]), input, "App/Session", "a"), state: app.tick(app.start(["a"]), input) }
}

const fromB = (game: Program) => drive(game, game.start(["a", "b"]), { b: frame({ "System.Pause": press }) })

// The checks ----------------------------------------------------------------------------------------------------------

export const checks: readonly Check[] = [
  // Rounds
  {
    name: "a photo finish crosses four scenes in one tick, one round per hop, and the lowest slot wins",
    run: driver => {
      const { history, end, mail } = world(driver)
      const won = history.findIndex(state => model(state, "Race")["winner"] !== null)
      holds(won > 0 && model(end, "Race")["winner"] === "a" && same(mail.filter(line => line.startsWith(`${won} `)), [
        `${won} 1 Race/Boat:a Race/Scoreboard Boat.LapCompleted`,
        `${won} 1 Race/Boat:b Race/Scoreboard Boat.LapCompleted`,
        `${won} 2 Race/Scoreboard Race/Course Finish`,
        `${won} 2 Race/Scoreboard Race/Course Finish`,
        `${won} 3 Race/Course Race Course.Won`
      ]))
    }
  },
  {
    name: "an inbox is sorted by the sender's place in the tree, then by call order",
    run: driver => {
      const Log: Scene = { name: "Log", init: () => ({ lines: [] }), update: { Say: $ => append("lines", $.body)($) } }
      const Talker: Scene = {
        name: "Talker", uses: ["Log"], step: $ => $.send("Log", "Say", `${$.key}1`).send("Log", "Say", `${$.key}2`)
      }
      const room = driver.program({
        name: "Room", children: () => [{ scene: Talker, key: "x" }, { scene: Log }, { scene: Talker, key: "y" }]
      })
      holds([false, true].every(reverse => {
        const state = play(room, room.start([]), [{ roster: [], frames: {} }], reverse)
        return same(model(state, "Room/Log")["lines"], ["x1", "x2", "y1", "y2"])
      }))
    }
  },
  {
    name: "64 rounds settle, and a 65th fails the tick and leaves the last commit alone",
    run: driver => holds(
      rally(driver, 64).error === "" && rally(driver, 65).error.startsWith("TickFailed") && rally(driver, 65).untouched
    )
  },

  // Reads and scope
  {
    name: "a listener that handles LapCompleted and reads the boat sees the new lap",
    run: driver => {
      const { laps, seen } = model(world(driver).end, "Race/Scoreboard")
      holds(same(laps, { b: 2, a: 3, c: 2 }) && same(seen, laps))
    }
  },
  {
    name: "in round 0 every scene reads the last commit, whichever ran first",
    run: driver => {
      const { harbor, begin } = world(driver)
      const level = drive(harbor, begin, ...Array.from({ length: 9 }, () => ({ a: frame(go), b: frame(go) })))
      holds(["a", "b"].every(id =>
        model(level, `Race/Boat:${id}`)["x"] === 6 && model(level, `Race/Boat:${id}`)["lead"] === 0))
    }
  },
  {
    name: "scope: a boat sees its rivals and not itself, and what is inside it sees the whole fleet",
    run: driver => {
      const seen: Step = $ => $.evolve({ ships: [...$.all("Ship").keys()] })
      const Cargo: Scene = { name: "Cargo", uses: ["Ship"], step: seen }
      const Ship: Scene = { name: "Ship", owned: true, uses: ["Ship"], children: () => [{ scene: Cargo }], step: seen }
      const sea = driver.program({ name: "Sea", children: ({ roster }) => roster.map((key): Child => ({ scene: Ship, key })) })
      const state = drive(sea, sea.start(["a", "b", "c"]), {})
      holds(same(model(state, "Sea/Ship:b")["ships"], ["a", "c"]) &&
        same(model(state, "Sea/Ship:b/Cargo")["ships"], ["a", "b", "c"]))
    }
  },
  {
    name: "scope: own children come first, then the nearest ancestor's, so the innermost of a kind finds the one around it",
    run: driver => {
      const folder = (depth: number, inner?: Scene): Scene => ({
        name: "Folder", uses: ["Folder"], init: () => ({ depth }), children: () => [inner !== undefined && { scene: inner }],
        step: $ => $.evolve({ found: $.get("Folder")?.["depth"] ?? null })
      })
      const nested = driver.program(folder(0, folder(1, folder(2)))), alone = driver.program(folder(0))
      const state = drive(nested, nested.start([]), {})
      holds(same(["Folder", "Folder/Folder", "Folder/Folder/Folder"].map(path => model(state, path)["found"]), [1, 2, 1]) &&
        model(drive(alone, alone.start([]), {}), "Folder")["found"] === null)
    }
  },

  // Order cannot be observed
  {
    name: "visiting scenes in reverse gives the same bytes on every tick and emits the same messages",
    run: driver => {
      const { truth, harbor, begin, history, facts } = world(driver)
      const heard: Fact[] = []
      let state = begin
      holds(truth.every((input, i) => {
        state = harbor.tick(state, input, { reverse: true, emitted: fact => heard.push(fact) })
        return same(state, history[i + 1])
      }) && same(heard, facts))
    }
  },
  {
    name: "declaring listeners and captors in another order changes no scene",
    run: driver => {
      const { truth, end } = world(driver)
      const flipped = race(driver.program, true)
      const sorted = (state: State) => state.nodes.toSorted((a, b) => a.path < b.path ? -1 : 1)
      holds(same(sorted(play(flipped, flipped.start(["a", "b"]), truth)), sorted(end)))
    }
  },

  // Captures
  {
    name: "the countdown, declared first, blocks both boats until the commit that removes it",
    run: driver => {
      const { harbor, racing } = world(driver)
      const next = drive(harbor, racing, full)
      holds(at(racing, "Race/Countdown") === undefined && ["a", "b"].every(id =>
        model(racing, `Race/Boat:${id}`)["x"] === 0 && model(next, `Race/Boat:${id}`)["x"] === 1))
    }
  },
  {
    name: "an inventory takes its owner's steering and menu keys, and nothing else",
    run: driver => {
      const { harbor, bag } = world(driver)
      const both = frame({ ...go, "Ui.Down": press }), state = drive(harbor, bag, { a: both, b: both })
      const a = model(state, "Race/Boat:a"), b = model(state, "Race/Boat:b")
      holds(a["heading"] === 0 && a["x"] === 1 && b["heading"] === 1 && model(state, "Race/Boat:a/Inventory")["index"] === 1)
    }
  },
  {
    name: "the modal opened last is in front, wherever it is declared",
    run: driver => holds(
      inFront(driver, ["Late", "Early"], { Early: 1, Late: 2 }) === "Late" &&
      inFront(driver, ["Early", "Late"], { Early: 1, Late: 2 }) === "Late"
    )
  },
  {
    name: "two modals of one commit: the later in tree order is in front",
    run: driver => holds(inFront(driver, ["One", "Two"], { One: 1, Two: 1 }) === "Two")
  },
  {
    name: "a race-wide modal beats the inventory of a player who joined after it opened",
    run: driver => {
      const Flag = Modal("Flag"), Bag = Modal("Bag")
      const Pilot: Scene = { name: "Pilot", owned: true, children: () => [{ scene: Bag }] }
      const arena = driver.program({
        name: "Arena", children: ({ roster }) => [{ scene: Flag }, ...roster.map((key): Child => ({ scene: Pilot, key }))]
      })
      const joined = arena.tick(arena.start(["a"]), { roster: ["a", "late"], frames: {} })
      const state = drive(arena, joined, { late: frame({ ok: press }) }), late = "Arena/Pilot:late/Bag"
      holds(at(state, late)!.mounted > at(state, "Arena/Flag")!.mounted &&
        model(state, "Arena/Flag")["heard"] === 1 && model(state, late)["heard"] === undefined)
    }
  },
  {
    name: "a player's panel inside a race-wide dialog keeps that player's input inside the panel",
    run: driver => {
      const Panel: Scene = { name: "Panel", owned: true, input: ["ok"], captures: ["ok"], press: { ok: plus("heard") } }
      const Dialog: Scene = {
        name: "Dialog", input: ["ok"], captures: ["ok"], init: () => ({ by: [] }),
        press: { ok: $ => append("by", $.player)($) },
        // A panel for every player but `c`, who is left to the dialog itself.
        children: ({ roster }) => roster.filter(key => key !== "c").map((key): Child => ({ scene: Panel, key }))
      }
      const arena = driver.program({ name: "Arena", children: () => [{ scene: Dialog }] }), ok = frame({ ok: press })
      const state = drive(arena, arena.start(["a", "b", "c"]), { a: ok, b: ok, c: ok })
      holds(same(model(state, "Arena/Dialog")["by"], ["c"]) &&
        ["a", "b"].every(key => model(state, `Arena/Dialog/Panel:${key}`)["heard"] === 1))
    }
  },
  {
    name: "handling a press does not consume it: a sibling and an ancestor hear it too",
    run: driver => {
      const Ear = (name: string, ...inner: readonly Scene[]): Scene => ({
        name, input: ["boost"], press: { boost: plus("heard") }, children: () => inner.map(scene => ({ scene }))
      })
      const game = driver.program(Ear("Root", Ear("Boat"), Ear("Tutorial")))
      const state = drive(game, game.start(["a"]), { a: frame({ boost: press }) })
      holds(["Root", "Root/Boat", "Root/Tutorial"].every(path => model(state, path)["heard"] === 1))
    }
  },
  {
    name: "when a capture ends, held values return and a press made meanwhile does not",
    run: driver => {
      const { harbor, begin } = world(driver)
      const held = { a: frame({ ...go, "Sail.Boost": hold }) }
      const during = drive(harbor, begin, {}, { a: frame({ ...go, "Sail.Boost": press }) }, held)
      const boat = model(drive(harbor, during, held), "Race/Boat:a")
      holds(boat["x"] === 1 && boat["burn"] === 1 && boat["boosts"] === 0)
    }
  },

  // Frames
  {
    name: "a tap shorter than a tick is still a press",
    run: driver => {
      const { harbor, racing } = world(driver)
      const tapped = driver.sample(bindings, driver.idle, { down: [], tapped: ["Space"] })
      holds(same(tapped.actions, { "Sail.Boost": { held: false, pressed: true } }) &&
        model(drive(harbor, racing, { a: tapped }), "Race/Boat:a")["boosts"] === 1)
    }
  },
  {
    name: "a held button is pressed once, and a prediction repeats the hold and neither the press nor the choice",
    run: driver => {
      const { harbor, racing } = world(driver)
      const space: Devices = { down: ["Space"], axes: go }
      const first = driver.sample(bindings, driver.idle, space, { "Sail.Burst": [4] })
      const second = driver.sample(bindings, space, space)
      const guess = driver.predict(first)
      const boat = model(drive(harbor, racing, { a: first }, { a: second }, { a: guess }, { a: guess }), "Race/Boat:a")
      // One press and one choice boost twice, on the first tick. The hold lasts for all four.
      holds(same(second.actions["Sail.Boost"], hold) && same(guess, frame({ ...go, "Sail.Boost": hold })) &&
        boat["boosts"] === 2 && boat["x"] === 8 && boat["burn"] === 4)
    }
  },

  // Press groups
  {
    name: "confirm and boost on one button: the open inventory confirms and the boat does not boost",
    run: driver => {
      const { harbor, bag } = world(driver)
      const south = driver.sample(bindings, driver.idle, { down: ["South"] })
      const boat = model(drive(harbor, bag, { a: south }), "Race/Boat:a")
      holds(same(south.groups, [["Sail.Boost", "Ui.Confirm"]]) && same(boat["used"], [0]) && boat["boosts"] === 0)
    }
  },
  {
    name: "without a captor the same button boosts",
    run: driver => {
      const { harbor, racing } = world(driver)
      const south = driver.sample(bindings, driver.idle, { down: ["South"] })
      holds(model(drive(harbor, racing, { a: south }), "Race/Boat:a")["boosts"] === 1)
    }
  },
  {
    name: "the press stays with the captor until release, although the captor is gone",
    run: driver => {
      const { harbor, bag } = world(driver)
      const South: Devices = { down: ["South"] }
      const south = driver.sample(bindings, driver.idle, South), stillSouth = driver.sample(bindings, South, South)
      const released = drive(harbor, bag, { a: south }, { a: stillSouth }, { a: stillSouth })
      const again = drive(harbor, released, { a: driver.neutral }, { a: south }, { a: stillSouth })
      holds(at(released, "Race/Boat:a/Inventory") === undefined && model(released, "Race/Boat:a")["burn"] === 0 &&
        same(released.spent, { a: ["Sail.Boost"] }) && model(again, "Race/Boat:a")["burn"] === 2 && same(again.spent, {}))
    }
  },
  {
    name: "a local captor keeps the whole group out of the frame",
    run: driver => {
      const Chat: Scene = {
        name: "Chat", input: ["Ui.Confirm"], captures: ["Ui.Confirm"], press: { "Ui.Confirm": plus("sent") }
      }
      const open = beside(driver, Chat, bindings, "South"), closed = beside(driver, { name: "Chat" }, bindings, "South")
      const south = driver.sample(bindings, driver.idle, { down: ["South"] })
      holds(model(open.state, "App/Chat")["sent"] === 1 && same(open.passed, driver.neutral) && same(closed.passed, south))
    }
  },
  {
    name: "a global action passes every capture and every group",
    run: driver => {
      const Dialog: Scene = { name: "Dialog", input: ["back"], captures: "all", press: { back: plus("closed") } }
      const { state } = beside(driver, Dialog, { back: ["Escape"], pause: ["Escape"] }, "Escape", ["pause"])
      holds(model(state, "App/Dialog")["closed"] === 1 && model(state, "App")["paused"] === 1)
    }
  },

  // Who a scene belongs to
  {
    name: "an owned modal: two seats confirm on the same tick, and one choice fires",
    run: driver => {
      const { opened } = world(driver)
      const state = drive(opened, fromB(opened), { a: confirm, b: confirm })
      holds(choices(state) === 1 && at(state, Menu) === undefined)
    }
  },
  {
    name: "an owned modal: two seats confirm on consecutive ticks, and only the owner's choice fires",
    run: driver => {
      const { opened } = world(driver)
      const first = (seat: string) => drive(opened, fromB(opened), { [seat]: confirm })
      holds(choices(first("a")) === 0 && choices(drive(opened, first("a"), { b: confirm })) === 1 &&
        choices(first("b")) === 1 && choices(drive(opened, first("b"), { a: confirm })) === 1)
    }
  },
  {
    name: "an owned modal hears only the seat that opened it, and still takes every seat's input",
    run: driver => {
      const { opened } = world(driver)
      const open = fromB(opened)
      // Seat a cannot move the cursor either, so b's confirm on the same tick still means "Resume".
      const moved = drive(opened, open, { a: frame({ "Ui.Down": press }), b: confirm })
      holds(at(open, Menu)?.opener === "b" && choices(moved) === 1 && ["a", "b"].every(seat =>
        same(opened.pass(open, { roster: ["a", "b"], frames: full }, "Game/Race", seat), driver.neutral)))
    }
  },
  {
    name: "a shared modal takes one press per tick, from the lowest slot",
    run: driver => {
      const Vote: Scene = {
        name: "Vote", input: ["ok"], captures: ["ok"], init: () => ({ by: [] }), press: { ok: $ => append("by", $.player)($) }
      }
      const hall = driver.program({ name: "Hall", children: () => [{ scene: Vote }] }), ok = frame({ ok: press })
      const by = (...roster: readonly string[]) =>
        model(drive(hall, hall.start(roster), { a: ok, b: ok }, { b: ok }), "Hall/Vote")["by"]
      holds(same(by("a", "b"), ["a", "b"]) && same(by("b", "a"), ["b", "b"]))
    }
  },
  {
    name: '`owner: "shared"` lets another seat choose, and still fires one choice',
    run: driver => {
      const { shared } = world(driver)
      holds(choices(drive(shared, fromB(shared), { a: confirm })) === 1 &&
        choices(drive(shared, fromB(shared), { a: confirm, b: confirm }, { b: confirm })) === 1)
    }
  },
  {
    name: "a scene opened by a chain of messages belongs to the seat whose press started it",
    run: driver => {
      const { opened, shared } = world(driver)
      const settings = (game: Program, seat: string) =>
        at(drive(game, fromB(game), { [seat]: frame({ "Ui.Down": press }) }, { [seat]: confirm }), `${Menu}/Settings`)
      holds(settings(opened, "b")?.opener === "b" && settings(shared, "a")?.opener === "a" &&
        at(fromB(opened), Pause)?.opener === null)
    }
  },
  {
    name: "a race that one seat started can be paused by another, and the title one seat returned to serves everybody",
    run: driver => {
      const game = shell(driver.program, { title: true }), down = { b: frame({ "Ui.Down": press }) }
      const raced = drive(game, game.start(["a", "b"]), { a: confirm })
      const paused = drive(game, raced, { b: frame({ "System.Pause": press }) })
      const quit = drive(game, paused, down, down, { b: confirm })
      holds(at(paused, Menu)?.opener === "b" && at(quit, "Game/Title") !== undefined && !at(quit, "Game/Race") &&
        at(drive(game, quit, { a: confirm }), "Game/Race") !== undefined)
    }
  },

  // Roster
  {
    name: "a player who joins mid-race gets a boat at that commit, and it sails from the next tick",
    run: driver => {
      const { history } = world(driver)
      const boat = "Race/Boat:c", joined = history[Join]!
      holds(!at(history[Join - 1]!, boat) && at(joined, boat)?.mounted === Join && model(joined, boat)["x"] === 0 &&
        model(history[Join + 1]!, boat)["x"] === 1)
    }
  },
  {
    name: "a player who leaves takes the boat, the open inventory inside it and the timers along",
    run: driver => {
      const { history, end } = world(driver)
      const left = history[Leave]!
      holds(at(history[Leave - 1]!, "Race/Boat:b/Inventory") !== undefined && same(left.roster, ["a", "c"]) &&
        !left.nodes.some(node => node.path.includes("Boat:b")) && ["a", "c"].every(id => at(end, `Race/Boat:${id}`)))
    }
  },
  {
    name: "a player who returns gets a new boat, and frames of non-members are ignored",
    run: driver => {
      const { harbor, begin, racing } = world(driver)
      const frames = { b: frame({ ...go, "Sail.Boost": press }) }
      const [, , back] = [["a"], ["a"], ["a", "b"]].reduce<State[]>((states, roster, i) =>
        [...states, harbor.tick(states.at(-1) ?? drive(harbor, racing, frames), { roster, frames: i < 2 ? frames : {} })], [])
      const boat = at(back!, "Race/Boat:b")!
      holds(boat.mounted === 7 && boat.timers.length === 0 && same(boat.model, model(begin, "Race/Boat:b")))
    }
  },

  // Choices
  {
    name: "a choice reaches the scenes of the player who made it, and none another player owns",
    run: driver => {
      const { history } = world(driver)
      const boosts = (tick: number, id: string) => model(history[tick]!, `Race/Boat:${id}`)["boosts"]
      holds(boosts(11, "b") === 0 && boosts(12, "b") === 1 && boosts(12, "a") === 0)
    }
  },
  {
    name: "every choice of a tick is heard, by slot and then in the order made, and data that does not fit is dropped",
    run: driver => {
      const coins = (data: Json) => {
        if (typeof data === "number") return data
        throw new TypeError("Expected coins")
      }
      const till = driver.program({
        name: "Till", input: ["pay"], choices: { pay: coins }, init: () => ({ log: [] }),
        press: { pay: $ => append("log", `${$.player}${$.body}`)($) }
      })
      const state = drive(till, till.start(["a", "b"]), { b: frame({ pay: [3] }), a: frame({ pay: [1, "two", 2] }) })
      holds(same(model(state, "Till")["log"], ["a1", "a2", "b3"]))
    }
  },

  // Timers and messages from outside the tick
  {
    name: "a timer fires on its tick, and scheduling its key again moves it",
    run: driver => {
      const { harbor, racing } = world(driver)
      const boost: Frames = { a: frame({ "Sail.Boost": press }) }
      const fast = (...frames: readonly Frames[]) => model(drive(harbor, racing, ...frames), "Race/Boat:a")["fast"]
      holds(fast(boost, {}, {}, {}) && !fast(boost, {}, {}, {}, {}) &&
        fast(boost, {}, boost, {}, {}, {}) && !fast(boost, {}, boost, {}, {}, {}, {}))
    }
  },
  {
    name: "round 0 runs timers in key order, then messages, input and step, and a timer can cancel a later one",
    run: driver => {
      const Clock: Scene = {
        name: "Clock", input: ["ok"], authorized: ["Note"], init: () => ({ log: [] }),
        press: { ok: append("log", "press") },
        update: {
          A: $ => $.evolve({ log: [...$.model["log"] as Json[], "a"] }).cancel("c"),
          B: append("log", "b"), C: append("log", "c"), Note: append("log", "note")
        },
        step: $ => $.tick === 1 ? $.after("c", 1, "C").after("b", 1, "B").after("a", 1, "A") : append("log", "step")($)
      }
      const game = driver.program(Clock), second = { a: frame({ ok: press }, [{ to: "Clock", tag: "Note" }]) }
      holds(same(model(ruled(game, game.start(["a"]), {}, second), "Clock")["log"], ["a", "b", "note", "press", "step"]))
    }
  },
  {
    name: "a simulation takes a message only from its authority, and only one the scene expects from it",
    run: driver => {
      const Court: Scene = {
        name: "Court", authorized: ["Rule"], init: () => ({ log: [] }),
        update: { Rule: $ => append("log", $.body)($), Adjourn: append("log", "adjourned") }
      }
      const game = driver.program(Court), begin = game.start(["a", "b"])
      const rule = (body: string, to = "Court"): Note => ({ to, tag: "Rule", body })
      const said = {
        a: frame({}, [rule("yes"), { to: "Court", tag: "Adjourn" }, rule("gone", "Court/Jury")]), b: frame({}, [rule("no")])
      }
      holds(same(model(ruled(game, begin, said), "Court")["log"], ["yes"]) &&
        same(model(drive(game, begin, said), "Court")["log"], []))
    }
  },
  {
    name: "a local scene takes a message only from the seat it belongs to",
    run: driver => {
      const Card: Scene = { name: "Card", init: () => ({ log: [] }), update: { Say: $ => append("log", $.body)($) } }
      const desk = driver.program({
        name: "Desk", input: ["open"], init: () => ({ open: false }), press: { open: $ => $.evolve({ open: true }) },
        children: ({ model }) => [model["open"] === true && { scene: Card }]
      }, { tier: "local" })
      const say = (body: string) => frame({}, [{ to: "Desk/Card", tag: "Say", body }])
      const state = drive(desk, desk.start(["a", "b"]), { b: frame({ open: press }) }, { a: say("a"), b: say("b") })
      holds(same(model(state, "Desk/Card")["log"], ["b"]))
    }
  },

  // Transitions and random
  {
    name: "a handler that drops a transition fails with its name",
    run: driver => {
      const error = (step: Step) => {
        const game = driver.program({ name: "Leak", step })
        return failure(() => drive(game, game.start([]), {}))
      }
      const leaks: readonly Step[] = [
        $ => { $.evolve({ n: 1 }); return $ },
        $ => { const next = $.evolve({ n: 1 }); next.emit("Lost"); return next },
        $ => { $.evolve({ n: 1 }); return { n: 2 } satisfies Model }
      ]
      const sound: readonly Step[] = [$ => $, () => ({ n: 1 }), $ => $.evolve({ n: 1 }).emit("Kept")]
      holds(leaks.every(step => error(step) === "Leak.step discarded a transition") && sound.every(step => error(step) === ""))
    }
  },
  {
    name: "another scene's draws do not shift this scene's random stream",
    run: driver => {
      const dice = (name: string): Scene => ({
        name, init: $ => ({ first: $.random() }), step: $ => $.evolve({ next: $.random() })
      })
      const roll = (...scenes: readonly Scene[]) => {
        const table = driver.program({ name: "Table", children: () => scenes.map(scene => ({ scene })) })
        return at(drive(table, table.start([], 7), {}, {}), "Table/Dice")!
      }
      const Dice = dice("Dice"), alone = roll(Dice)
      holds(same(alone, roll(dice("Other"), Dice)) && alone.model["first"] !== alone.model["next"])
    }
  },

  // Replay and rollback
  {
    name: "replaying the inputs from the start gives the same checkpoint",
    run: driver => {
      const { truth, harbor, end } = world(driver)
      holds(same(play(harbor, harbor.start(["a", "b"]), truth), end))
    }
  },
  {
    name: "replaying from the serialized checkpoint of any tick does too",
    run: driver => {
      const { truth, harbor, history, end } = world(driver)
      const restored = history.map(state => JSON.parse(JSON.stringify(state)) as State)
      const hard: readonly ((state: State) => unknown)[] = [
        state => at(state, "Race/Boat:a/Inventory"), state => state.nodes.some(node => node.timers.length > 0),
        state => state.spent["a"], state => state.roster.length === 3
      ]
      holds(hard.every(test => restored.some(test)) &&
        restored.every((state, tick) => same(play(harbor, state, truth.slice(tick)), end)))
    }
  },
  {
    name: "a checkpoint whose tree does not follow from its models is rejected",
    run: driver => {
      const { harbor, racing, bag } = world(driver)
      const inventory = bag.nodes.find(node => node.path.endsWith("Inventory"))!
      const missing = { ...bag, nodes: bag.nodes.filter(node => node !== inventory) }
      const extra = { ...racing, nodes: [...racing.nodes, inventory] }
      holds([missing, extra].every(state => failure(() => drive(harbor, state, {})).startsWith("InvalidCheckpoint")))
    }
  },
  {
    name: "a pause menu empties this machine's frames of keys and choices, and its confirm button does not boost",
    run: driver => {
      const { couch } = world(driver)
      const paused = couch.recording.slice(10, 15), boat = model(couch.state, "Race/Boat:b")
      // Three ticks went to the countdown and five to the menu.
      holds(paused.every(({ frames }) => same(frames, { a: driver.neutral, b: driver.neutral })) &&
        boat["x"] === 40 - 3 - 5 && boat["boosts"] === 0 && choices(couch.shell) === 1)
    }
  },
  {
    name: "the recording replays the race without the pause menu",
    run: driver => {
      const { couch } = world(driver)
      const game = race(driver.program), replayed = play(game, game.start(["a", "b"]), couch.recording)
      holds(same(replayed, couch.state) && !JSON.stringify(couch.state).includes("Pause"))
    }
  },
  {
    name: "a HUD hears the laps of its own player, once each",
    run: driver => {
      const { couch } = world(driver)
      holds(["a", "b"].every(id => model(couch.state, `Race/Boat:${id}`)["lap"] === 2 &&
        model(couch.shell, `Game/Race/Hud:${id}`)["banners"] === 2))
    }
  },
  ...[1, 4, 9].map((delay): Check => ({
    name: `rollback with ${delay} ticks of input delay converges, and each emitted message is confirmed once`,
    run: driver => {
      const { truth, harbor, begin, end, facts } = world(driver)
      const { state, mispredicted, heard } = driver.peer(harbor, begin, truth, "a", delay)
      holds(mispredicted > 0 && same(state, end) && same(heard, facts))
    }
  }))
]
