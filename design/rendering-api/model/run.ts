/** node --experimental-strip-types design/rendering-api/model/run.ts */
import { bindings, race, shell } from "./harbor.ts"
import { type Bindings, type Devices, idle, machine, peer, predict, sample } from "./host.ts"
import {
  type Button, type Child, type Fact, type Frame, type Input, type Json, type Model, neutral, type Note, type Program,
  program, type Scene, type State
} from "./kernel.ts"

let failed = 0
function check(what: string, holds: () => boolean) {
  let reason = ""
  try { if (holds()) return console.log(`ok   ${what}`) } catch (error) { reason = `: ${(error as Error).message}` }
  failed++
  console.log(`FAIL ${what}${reason}`)
}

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
const failure = (run: () => unknown) => { try { run(); return "" } catch (error) { return (error as Error).message } }
const n = (value: Json | undefined) => Number(value ?? 0)
const plus = (field: string): Step => $ => $.evolve({ [field]: n($.model[field]) + 1 })
const append = (field: string, value: Json): Step => $ => $.evolve({ [field]: [...$.model[field] as Json[], value] })

// One long race with everything in it: three players, a join, a leave, timers, player messages, a shared button --------

const Join = 14, Leave = 26, Length = 48
const go = { "sail.throttle": 1, "sail.steer": 1 }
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
const notes = (player: string, tick: number): readonly Note[] => player === "b" && tick === 12
  ? [{ to: "Race/Boat:b", tag: "TapBoost" }, { to: "Race/Boat:a", tag: "TapBoost" }] : []
const rosterAt = (tick: number) =>
  [["a", true] as const, ["b", tick < Leave] as const, ["c", tick >= Join] as const].flatMap(([id, here]) => here ? [id] : [])
const truth: readonly Input[] = Array.from({ length: Length }, (_, i) => ({
  roster: rosterAt(i + 1),
  frames: Object.fromEntries(rosterAt(i + 1).map(player =>
    [player, sample(bindings, devices(player, i), devices(player, i + 1), notes(player, i + 1))]))
}))
const harbor = race(), begin = harbor.start(["a", "b"])
const events: Fact[] = [], mail: string[] = []
const history = truth.reduce<State[]>((states, input) => [...states, harbor.tick(states.at(-1)!, input, {
  emitted: fact => events.push(fact),
  mail: (round, from, to, tag) => mail.push(`${states.length} ${round} ${from} ${to} ${tag}`)
})], [begin])
const end = history.at(-1)!

// Rounds --------------------------------------------------------------------------------------------------------------

check("a photo finish crosses four scenes in one tick, one round per hop, and the lowest slot wins", () => {
  const won = history.findIndex(state => model(state, "Race")["winner"] !== null)
  return won > 0 && model(end, "Race")["winner"] === "a" && same(mail.filter(line => line.startsWith(`${won} `)), [
    `${won} 1 Race/Boat:a Race/Scoreboard Boat.LapCompleted`,
    `${won} 1 Race/Boat:b Race/Scoreboard Boat.LapCompleted`,
    `${won} 2 Race/Scoreboard Race/Course Finish`,
    `${won} 2 Race/Scoreboard Race/Course Finish`,
    `${won} 3 Race/Course Race Course.Won`
  ])
})
check("an inbox is sorted by the sender's place in the tree, then by call order", () => {
  const Log: Scene = { name: "Log", init: () => ({ lines: [] }), update: { Say: $ => append("lines", $.body)($) } }
  const Talker: Scene = {
    name: "Talker", uses: ["Log"], step: $ => $.send("Log", "Say", `${$.key}1`).send("Log", "Say", `${$.key}2`)
  }
  const room = program({
    name: "Room", children: () => [{ scene: Talker, key: "x" }, { scene: Log }, { scene: Talker, key: "y" }]
  })
  return [false, true].every(reverse => {
    const state = play(room, room.start([]), [{ roster: [], frames: {} }], reverse)
    return same(model(state, "Room/Log")["lines"], ["x1", "x2", "y1", "y2"])
  })
})
const rally = (hits: number) => {
  const Player = (name: string, other: string): Scene => ({
    name, uses: [other], init: $ => $.props,
    step: $ => n($.model["serve"]) > 0 ? $.send(other, "Ball", $.model["serve"]) : $,
    update: { Ball: $ => n($.body) > 1 ? $.send(other, "Ball", n($.body) - 1) : $ }
  })
  const Ping = Player("Ping", "Pong"), Pong = Player("Pong", "Ping")
  const court = program({ name: "Court", children: () => [{ scene: Ping, props: { serve: hits } }, { scene: Pong }] })
  const state = court.start([]), before = JSON.stringify(state)
  return { error: failure(() => drive(court, state, {})), untouched: JSON.stringify(state) === before }
}
check("64 rounds settle, and a 65th fails the tick and leaves the last commit alone", () =>
  rally(64).error === "" && rally(65).error.startsWith("TickFailed") && rally(65).untouched)

// Reads and scope -----------------------------------------------------------------------------------------------------

check("a listener that handles LapCompleted and reads the boat sees the new lap", () => {
  const { laps, seen } = model(end, "Race/Scoreboard")
  return same(laps, { b: 2, a: 3, c: 2 }) && same(seen, laps)
})
check("in round 0 every scene reads the last commit, whichever ran first", () => {
  const level = drive(harbor, begin, ...Array.from({ length: 9 }, () => ({ a: frame(go), b: frame(go) })))
  return ["a", "b"].every(id => model(level, `Race/Boat:${id}`)["x"] === 6 && model(level, `Race/Boat:${id}`)["lead"] === 0)
})
check("scope: a boat sees its rivals and not itself, and what is inside it sees the whole fleet", () => {
  const seen: Step = $ => $.evolve({ ships: [...$.all("Ship").keys()] })
  const Cargo: Scene = { name: "Cargo", uses: ["Ship"], step: seen }
  const Ship: Scene = { name: "Ship", owned: true, uses: ["Ship"], children: () => [{ scene: Cargo }], step: seen }
  const sea = program({ name: "Sea", children: ({ roster }) => roster.map((key): Child => ({ scene: Ship, key })) })
  const state = drive(sea, sea.start(["a", "b", "c"]), {})
  return same(model(state, "Sea/Ship:b")["ships"], ["a", "c"]) &&
    same(model(state, "Sea/Ship:b/Cargo")["ships"], ["a", "b", "c"])
})
check("scope: own children come first, then the nearest ancestor's, so the innermost of a kind finds the one around it", () => {
  const folder = (depth: number, inner?: Scene): Scene => ({
    name: "Folder", uses: ["Folder"], init: () => ({ depth }), children: () => [inner !== undefined && { scene: inner }],
    step: $ => $.evolve({ found: $.get("Folder")?.["depth"] ?? null })
  })
  const nested = program(folder(0, folder(1, folder(2)))), alone = program(folder(0))
  const state = drive(nested, nested.start([]), {})
  return same(["Folder", "Folder/Folder", "Folder/Folder/Folder"].map(path => model(state, path)["found"]), [1, 2, 1]) &&
    model(drive(alone, alone.start([]), {}), "Folder")["found"] === null
})

// Order cannot be observed --------------------------------------------------------------------------------------------

check("visiting scenes in reverse gives the same bytes on every tick and the same events", () => {
  const heard: Fact[] = []
  let state = begin
  return truth.every((input, i) => {
    state = harbor.tick(state, input, { reverse: true, emitted: fact => heard.push(fact) })
    return same(state, history[i + 1])
  }) && same(heard, events)
})
check("declaring listeners and captors in another order changes no scene", () => {
  const flipped = race(true)
  const sorted = (state: State) => state.nodes.toSorted((a, b) => a.path < b.path ? -1 : 1)
  return same(sorted(play(flipped, flipped.start(["a", "b"]), truth)), sorted(end))
})

// Captures ------------------------------------------------------------------------------------------------------------

const full: Frames = { a: frame(go), b: frame(go) }
const racing = drive(harbor, begin, full, full, full)
check("the countdown, declared first, blocks both boats until the commit that removes it", () => {
  const next = drive(harbor, racing, full)
  return at(racing, "Race/Countdown") === undefined && ["a", "b"].every(id =>
    model(racing, `Race/Boat:${id}`)["x"] === 0 && model(next, `Race/Boat:${id}`)["x"] === 1)
})
const bag = drive(harbor, racing, { a: frame({ "sail.inventory": press }), b: frame() })
check("an inventory takes its owner's steering and menu keys, and nothing else", () => {
  const both = frame({ ...go, "ui.down": press }), state = drive(harbor, bag, { a: both, b: both })
  const a = model(state, "Race/Boat:a"), b = model(state, "Race/Boat:b")
  return a["heading"] === 0 && a["x"] === 1 && b["heading"] === 1 && model(state, "Race/Boat:a/Inventory")["index"] === 1
})
const Modal = (name: string): Scene => ({ name, input: ["ok"], captures: ["ok"], press: { ok: plus("heard") } })
/** Which modal hears a press. `opened` gives the tick that opens each, and `declared` the order in `children`. */
const inFront = (declared: readonly string[], opened: Readonly<Record<string, number>>) => {
  const scenes = declared.map(name => ({ name, scene: Modal(name) }))
  const desk = program({
    name: "Desk", init: () => ({ tick: 0 }), step: $ => $.evolve({ tick: $.tick }),
    children: ({ model }) => scenes.map(({ name, scene }) => opened[name]! <= n(model["tick"]) && { scene })
  })
  const state = drive(desk, desk.start(["a"]), {}, {}, {}, { a: frame({ ok: press }) })
  return declared.filter(name => model(state, `Desk/${name}`)["heard"] === 1).join()
}
check("the modal opened last is in front, wherever it is declared", () =>
  inFront(["Late", "Early"], { Early: 1, Late: 2 }) === "Late" &&
  inFront(["Early", "Late"], { Early: 1, Late: 2 }) === "Late")
check("two modals of one commit: the later in tree order is in front", () =>
  inFront(["One", "Two"], { One: 1, Two: 1 }) === "Two")
check("a race-wide modal beats the inventory of a player who joined after it opened", () => {
  const Flag = Modal("Flag"), Bag = Modal("Bag")
  const Pilot: Scene = { name: "Pilot", owned: true, children: () => [{ scene: Bag }] }
  const arena = program({
    name: "Arena", children: ({ roster }) => [{ scene: Flag }, ...roster.map((key): Child => ({ scene: Pilot, key }))]
  })
  const joined = arena.tick(arena.start(["a"]), { roster: ["a", "late"], frames: {} })
  const state = drive(arena, joined, { late: frame({ ok: press }) }), late = "Arena/Pilot:late/Bag"
  return at(state, late)!.mounted > at(state, "Arena/Flag")!.mounted &&
    model(state, "Arena/Flag")["heard"] === 1 && model(state, late)["heard"] === undefined
})
check("handling a press does not consume it: a sibling and an ancestor hear it too", () => {
  const Ear = (name: string, ...inner: readonly Scene[]): Scene => ({
    name, input: ["boost"], press: { boost: plus("heard") }, children: () => inner.map(scene => ({ scene }))
  })
  const game = program(Ear("Root", Ear("Boat"), Ear("Tutorial")))
  const state = drive(game, game.start(["a"]), { a: frame({ boost: press }) })
  return ["Root", "Root/Boat", "Root/Tutorial"].every(path => model(state, path)["heard"] === 1)
})
check("when a capture ends, held values return and a press made meanwhile does not", () => {
  const held = { a: frame({ ...go, "sail.boost": hold }) }
  const during = drive(harbor, begin, {}, { a: frame({ ...go, "sail.boost": press }) }, held)
  const boat = model(drive(harbor, during, held), "Race/Boat:a")
  return boat["x"] === 1 && boat["burn"] === 1 && boat["boosts"] === 0
})

// Frames --------------------------------------------------------------------------------------------------------------

check("a tap shorter than a tick is still a press", () => {
  const tapped = sample(bindings, idle, { down: [], tapped: ["Space"] })
  return same(tapped.actions, { "sail.boost": { held: false, pressed: true } }) &&
    model(drive(harbor, racing, { a: tapped }), "Race/Boat:a")["boosts"] === 1
})
check("a held button is pressed once, and a prediction repeats the hold and not the press", () => {
  const space: Devices = { down: ["Space"], axes: go }
  const first = sample(bindings, idle, space, [{ to: "Race/Boat:a", tag: "TapBoost" }]), second = sample(bindings, space, space)
  const guess = predict(first)
  const boat = model(drive(harbor, racing, { a: first }, { a: second }, { a: guess }, { a: guess }), "Race/Boat:a")
  // One press and one message boost twice, on the first tick. The hold lasts for all four.
  return same(second.actions["sail.boost"], hold) && same(guess, frame({ ...go, "sail.boost": hold })) &&
    boat["boosts"] === 2 && boat["x"] === 8 && boat["burn"] === 4
})

// Press groups --------------------------------------------------------------------------------------------------------

const South: Devices = { down: ["South"] }
const south = sample(bindings, idle, South), stillSouth = sample(bindings, South, South)
check("confirm and boost on one button: the open inventory confirms and the boat does not boost", () => {
  const boat = model(drive(harbor, bag, { a: south }), "Race/Boat:a")
  return same(south.groups, [["sail.boost", "ui.confirm"]]) && same(boat["used"], [0]) && boat["boosts"] === 0
})
check("without a captor the same button boosts", () =>
  model(drive(harbor, racing, { a: south }), "Race/Boat:a")["boosts"] === 1)
check("the press stays with the captor until release, although the captor is gone", () => {
  const released = drive(harbor, bag, { a: south }, { a: stillSouth }, { a: stillSouth })
  const again = drive(harbor, released, { a: neutral }, { a: south }, { a: stillSouth })
  return at(released, "Race/Boat:a/Inventory") === undefined && model(released, "Race/Boat:a")["burn"] === 0 &&
    same(released.spent, { a: ["sail.boost"] }) && model(again, "Race/Boat:a")["burn"] === 2 && same(again.spent, {})
})
/** One press through a local tree of a session and a panel beside it. */
const front = (panel: Scene, binding: Bindings, down: string, globals: readonly string[] = []) => {
  const Session: Scene = { name: "Session" }
  const app = program({
    name: "App", input: globals, press: { pause: plus("paused") }, children: () => [{ scene: Session }, { scene: panel }]
  }, { tier: "local", globals })
  const input: Input = { roster: ["a"], frames: { a: sample(binding, idle, { down: [down] }) } }
  return { passed: app.pass(app.start(["a"]), input, "App/Session", "a"), state: app.tick(app.start(["a"]), input) }
}
check("a local captor keeps the whole group out of the frame", () => {
  const Chat: Scene = { name: "Chat", input: ["ui.confirm"], captures: ["ui.confirm"], press: { "ui.confirm": plus("sent") } }
  const open = front(Chat, bindings, "South"), closed = front({ name: "Chat" }, bindings, "South")
  return model(open.state, "App/Chat")["sent"] === 1 && same(open.passed, neutral) && same(closed.passed, south)
})
check("a global action passes every capture and every group", () => {
  const Dialog: Scene = { name: "Dialog", input: ["back"], captures: "all", press: { back: plus("closed") } }
  const { state } = front(Dialog, { back: ["Escape"], pause: ["Escape"] }, "Escape", ["pause"])
  return model(state, "App/Dialog")["closed"] === 1 && model(state, "App")["paused"] === 1
})

// Who a scene belongs to ----------------------------------------------------------------------------------------------

const Pause = "Game/Race/Pause", Menu = `${Pause}/PauseMenu`
const opened = shell(), shared = shell({ shared: true })
const fromB = (game: Program) => drive(game, game.start(["a", "b"]), { b: frame({ "system.pause": press }) })
const confirm = frame({ "ui.confirm": press }), choices = (state: State) => model(state, Pause)["choices"]
check("an owned modal: two seats confirm on the same tick, and one choice fires", () => {
  const state = drive(opened, fromB(opened), { a: confirm, b: confirm })
  return choices(state) === 1 && at(state, Menu) === undefined
})
check("an owned modal: two seats confirm on consecutive ticks, and only the owner's choice fires", () => {
  const first = (seat: string) => drive(opened, fromB(opened), { [seat]: confirm })
  return choices(first("a")) === 0 && choices(drive(opened, first("a"), { b: confirm })) === 1 &&
    choices(first("b")) === 1 && choices(drive(opened, first("b"), { a: confirm })) === 1
})
check("an owned modal hears only the seat that opened it, and still takes every seat's input", () => {
  const open = fromB(opened)
  // Seat a cannot move the cursor either, so b's confirm on the same tick still means "Resume".
  const moved = drive(opened, open, { a: frame({ "ui.down": press }), b: confirm })
  return at(open, Menu)?.opener === "b" && choices(moved) === 1 && ["a", "b"].every(seat =>
    same(opened.pass(open, { roster: ["a", "b"], frames: full }, "Game/Race", seat), neutral))
})
check("a shared modal takes one press per tick, from the lowest slot", () => {
  const Vote: Scene = {
    name: "Vote", input: ["ok"], captures: ["ok"], init: () => ({ by: [] }), press: { ok: $ => append("by", $.player)($) }
  }
  const hall = program({ name: "Hall", children: () => [{ scene: Vote }] }), ok = frame({ ok: press })
  const by = (...roster: readonly string[]) =>
    model(drive(hall, hall.start(roster), { a: ok, b: ok }, { b: ok }), "Hall/Vote")["by"]
  return same(by("a", "b"), ["a", "b"]) && same(by("b", "a"), ["b", "b"])
})
check('`owner: "shared"` lets another seat choose, and still fires one choice', () =>
  choices(drive(shared, fromB(shared), { a: confirm })) === 1 &&
  choices(drive(shared, fromB(shared), { a: confirm, b: confirm }, { b: confirm })) === 1)
check("a scene opened by a chain of events belongs to the seat whose press started it", () => {
  const settings = (game: Program, seat: string) =>
    at(drive(game, fromB(game), { [seat]: frame({ "ui.down": press }) }, { [seat]: confirm }), `${Menu}/Settings`)
  return settings(opened, "b")?.opener === "b" && settings(shared, "a")?.opener === "a" &&
    at(fromB(opened), Pause)?.opener === null
})

check("a race that one seat started can be paused by another, and the title one seat returned to serves everybody", () => {
  const game = shell({ title: true }), down = { b: frame({ "ui.down": press }) }
  const raced = drive(game, game.start(["a", "b"]), { a: confirm })
  const paused = drive(game, raced, { b: frame({ "system.pause": press }) })
  const quit = drive(game, paused, down, down, { b: confirm })
  return at(paused, Menu)?.opener === "b" && at(quit, "Game/Title") !== undefined && !at(quit, "Game/Race") &&
    at(drive(game, quit, { a: confirm }), "Game/Race") !== undefined
})

// Roster --------------------------------------------------------------------------------------------------------------

check("a player who joins mid-race gets a boat at that commit, and it sails from the next tick", () => {
  const boat = "Race/Boat:c", joined = history[Join]!
  return !at(history[Join - 1]!, boat) && at(joined, boat)?.mounted === Join && model(joined, boat)["x"] === 0 &&
    model(history[Join + 1]!, boat)["x"] === 1
})
check("a player who leaves takes the boat, the open inventory inside it and the timers along", () => {
  const left = history[Leave]!
  return at(history[Leave - 1]!, "Race/Boat:b/Inventory") !== undefined && same(left.roster, ["a", "c"]) &&
    !left.nodes.some(node => node.path.includes("Boat:b")) && ["a", "c"].every(id => at(end, `Race/Boat:${id}`))
})
check("a player who returns gets a new boat, and frames of non-members are ignored", () => {
  const frames = { b: frame({ ...go, "sail.boost": press }) }
  const [, , back] = [["a"], ["a"], ["a", "b"]].reduce<State[]>((states, roster, i) =>
    [...states, harbor.tick(states.at(-1) ?? drive(harbor, racing, frames), { roster, frames: i < 2 ? frames : {} })], [])
  const boat = at(back!, "Race/Boat:b")!
  return boat.mounted === 7 && boat.timers.length === 0 && same(boat.model, model(begin, "Race/Boat:b"))
})

// Timers and player messages ------------------------------------------------------------------------------------------

check("a timer fires on its tick, and scheduling its key again moves it", () => {
  const boost: Frames = { a: frame({ "sail.boost": press }) }
  const fast = (...frames: readonly Frames[]) => model(drive(harbor, racing, ...frames), "Race/Boat:a")["fast"]
  return fast(boost, {}, {}, {}) && !fast(boost, {}, {}, {}, {}) &&
    fast(boost, {}, boost, {}, {}, {}) && !fast(boost, {}, boost, {}, {}, {}, {})
})
check("round 0 runs timers in key order, then messages, presses and step, and a timer can cancel a later one", () => {
  const Clock: Scene = {
    name: "Clock", input: ["ok"], submits: ["Note"], init: () => ({ log: [] }),
    press: { ok: append("log", "press") },
    update: {
      A: $ => $.evolve({ log: [...$.model["log"] as Json[], "a"] }).cancel("c"),
      B: append("log", "b"), C: append("log", "c"), Note: append("log", "note")
    },
    step: $ => $.tick === 1 ? $.after("c", 1, "C").after("b", 1, "B").after("a", 1, "A") : append("log", "step")($)
  }
  const game = program(Clock), second = { p: frame({ ok: press }, [{ to: "Clock", tag: "Note" }]) }
  return same(model(drive(game, game.start(["p"]), {}, second), "Clock")["log"], ["a", "b", "note", "press", "step"])
})
check("a player message reaches a scene of its sender, and is dropped by a scene another player owns", () => {
  const boosts = (tick: number, id: string) => model(history[tick]!, `Race/Boat:${id}`)["boosts"]
  return boosts(11, "b") === 0 && boosts(12, "b") === 1 && boosts(12, "a") === 0
})
check("a message no player may submit, and one to a scene that is gone, are dropped", () => {
  const forged = [
    { to: "Race/Course", tag: "Finish", body: "a" }, { to: "Race/Boat:a", tag: "Slow" }, { to: "Race/Boat:z", tag: "TapBoost" }
  ]
  const boosted = drive(harbor, racing, { a: frame({ "sail.boost": press }) })
  return same(drive(harbor, boosted, { a: frame({}, forged) }), drive(harbor, boosted, {}))
})

// Transitions and random ----------------------------------------------------------------------------------------------

check("a handler that drops a transition fails with its name", () => {
  const error = (step: Step) => { const game = program({ name: "Leak", step }); return failure(() => drive(game, game.start([]), {})) }
  const leaks: readonly Step[] = [
    $ => { $.evolve({ n: 1 }); return $ },
    $ => { const next = $.evolve({ n: 1 }); next.emit("Lost"); return next },
    $ => { $.evolve({ n: 1 }); return { n: 2 } satisfies Model }
  ]
  const sound: readonly Step[] = [$ => $, () => ({ n: 1 }), $ => $.evolve({ n: 1 }).emit("Kept")]
  return leaks.every(step => error(step) === "Leak.step discarded a transition") && sound.every(step => error(step) === "")
})
check("another scene's draws do not shift this scene's random stream", () => {
  const dice = (name: string): Scene => ({ name, init: $ => ({ first: $.random() }), step: $ => $.evolve({ next: $.random() }) })
  const roll = (...scenes: readonly Scene[]) => {
    const table = program({ name: "Table", children: () => scenes.map(scene => ({ scene })) })
    return at(drive(table, table.start([], 7), {}, {}), "Table/Dice")!
  }
  const Dice = dice("Dice"), alone = roll(Dice)
  return same(alone, roll(dice("Other"), Dice)) && alone.model["first"] !== alone.model["next"]
})

// Replay and rollback -------------------------------------------------------------------------------------------------

check("replaying the inputs from the start gives the same checkpoint", () =>
  same(play(harbor, harbor.start(["a", "b"]), truth), end))
check("replaying from the serialized checkpoint of any tick does too", () => {
  const restored = history.map(state => JSON.parse(JSON.stringify(state)) as State)
  const hard: readonly ((state: State) => unknown)[] = [
    state => at(state, "Race/Boat:a/Inventory"), state => state.nodes.some(node => node.timers.length > 0),
    state => state.spent["a"], state => state.roster.length === 3
  ]
  return hard.every(test => restored.some(test)) && restored.every((state, tick) => same(play(harbor, state, truth.slice(tick)), end))
})
check("a checkpoint whose tree does not follow from its models is rejected", () => {
  const inventory = bag.nodes.find(node => node.path.endsWith("Inventory"))!
  const missing = { ...bag, nodes: bag.nodes.filter(node => node !== inventory) }
  const extra = { ...racing, nodes: [...racing.nodes, inventory] }
  return [missing, extra].every(state => failure(() => drive(harbor, state, {})).startsWith("InvalidCheckpoint"))
})

// The same race on a couch, where seat b opens the menu on tick 10 and leaves it on tick 15 with South.
const couch = machine(shell(), race(), "Game/Race", bindings, ["a", "b"])
for (let tick = 1; tick <= 40; tick++) {
  const down = tick === 10 ? ["Escape"] : tick === 15 ? ["South"] : []
  couch.tick({ a: { down: [], axes: go }, b: { down, axes: go } })
}
check("a pause menu empties this machine's frames, and its confirm button does not boost", () => {
  const paused = couch.recording.slice(10, 15), boat = model(couch.state, "Race/Boat:b")
  // Three ticks went to the countdown and five to the menu.
  return paused.every(({ frames }) => same(frames, { a: neutral, b: neutral })) &&
    boat["x"] === 40 - 3 - 5 && boat["boosts"] === 0 && choices(couch.shell) === 1
})
check("the recording replays the race without the pause menu", () => {
  const game = race(), replayed = play(game, game.start(["a", "b"]), couch.recording)
  return same(replayed, couch.state) && !JSON.stringify(couch.state).includes("Pause")
})
check("a HUD hears the laps of its own player, once each", () => ["a", "b"].every(id =>
  model(couch.state, `Race/Boat:${id}`)["lap"] === 2 && model(couch.shell, `Game/Race/Hud:${id}`)["banners"] === 2))
for (const delay of [1, 4, 9]) {
  check(`rollback with ${delay} ticks of input delay converges, and each event is confirmed once`, () => {
    const { state, mispredicted, heard } = peer(harbor, begin, truth, "a", delay)
    return mispredicted > 0 && same(state, end) && same(heard, events)
  })
}

if (failed > 0) throw new Error(`${failed} checks failed`)
