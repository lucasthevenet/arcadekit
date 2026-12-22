/** node --experimental-strip-types model/run.ts */
import { type Definition, type Frames, focusOrder, listeners, type Model, start, type State, tick } from "./kernel.ts"

const number = (model: Model | undefined, field: string) => Number(model?.[field] ?? 0)

const Course: Definition = {
  name: "Course", init: () => ({ laps: 1, finished: [] }),
  update: { Finish: ($, { player }) => $.set({ finished: [...$.model["finished"] as string[], String(player)] }) }
}
const Scoreboard: Definition = {
  name: "Scoreboard", init: () => ({ standings: [] }),
  on: {
    "Boat.LapCompleted": ($, { lap }) => {
      $.set({ standings: [...$.model["standings"] as string[], `${$.from}@${$.tick}`] })
      if (lap === $.read("Course")?.["laps"]) $.send("Course", { tag: "Finish", player: $.from! })
    }
  }
}
const Inventory: Definition = {
  name: "Inventory", init: () => ({ slot: 0 }), captures: ["Ui", "Helm.steer"],
  on: { "Ui.confirm": $ => { $.send("Boat", { tag: "UseItem", slot: 0 }); $.emit({ tag: "Dismissed" }) } }
}
const Boat: Definition = {
  name: "Boat", init: () => ({ x: 0, turned: 0, fuel: 0, open: false, lapped: false }),
  children: model => model["open"] ? [{ scene: Inventory }] : [],
  on: {
    "Helm.inventory": $ => $.set({ open: !$.model["open"] }),
    "Helm.boost": $ => $.set({ x: number($.model, "x") + 5 }),
    "Inventory.Dismissed": $ => $.set({ open: false })
  },
  update: { UseItem: $ => $.set({ fuel: number($.model, "fuel") + 1 }) },
  step: $ => {
    const x = number($.model, "x") + $.value("Helm.throttle")
    $.set({ x, turned: number($.model, "turned") + $.value("Helm.steer") })
    if (x >= 6 && !$.model["lapped"]) { $.set({ lapped: true }); $.emit({ tag: "LapCompleted", lap: 1 }) }
  }
}
const Countdown: Definition = {
  name: "Countdown", init: () => ({ left: 2 }), captures: ["Helm"],
  step: $ => { $.set({ left: number($.model, "left") - 1 }); if ($.model["left"] === 0) $.emit({ tag: "Go" }) }
}
const Race: Definition = {
  name: "Race", init: () => ({ phase: "start" }),
  children: (model, roster) => [
    ...(model["phase"] === "start" ? [{ scene: Countdown }] : []), // declared before the boats, and still in front of them
    { scene: Course }, { scene: Scoreboard }, ...roster.map(id => ({ scene: Boat, key: id, owner: id }))
  ],
  on: { "Countdown.Go": $ => $.set({ phase: "racing" }) }
}

const drive = (presses: readonly string[] = [], steer = 0) => ({ presses, values: { "Helm.throttle": 1, "Helm.steer": steer } })
const log: readonly Frames[] = [
  { a: drive(["Helm.boost"]), b: drive() },          // 1  the countdown captures Helm, so nobody moves
  { a: drive(), b: drive() },                        // 2  Go: racing from the next tick
  { a: drive(["Helm.inventory"], 1), b: drive([], 1) }, // 3  a still steers: capture starts on the next tick
  { a: drive([], 1), b: drive([], 1) },              // 4  only b steers
  { a: drive(["Ui.confirm"], 1), b: drive([], 1) },  // 5  a uses an item, which closes the inventory
  { a: drive(["Helm.boost"]), b: drive(["Helm.boost"]) } // 6  both boats finish on the same tick
]
const encode = (state: State) => JSON.stringify(state)
const play = (from: State, frames: readonly Frames[], reverse = false) => frames.reduce((s, f) => tick(Race, s, f, { reverse }), from)
const boat = (state: State, id: string) => JSON.stringify(state.nodes.find(n => n.path === `Race/Boat:${id}`)!.model)

const print = (line: string) => console.log(line)
function check(label: string, passed: boolean) {
  print(`${passed ? "ok  " : "FAIL"} ${label}`)
  if (!passed) throw new Error(label)
}

const opening = start(Race, ["b", "a"])
print("== who hears an action")
print("countdown  a Helm.throttle -> " + JSON.stringify(listeners(Race, opening, "a", "Helm.throttle")))
const open = play(opening, log.slice(0, 3))
print("front to back -> " + focusOrder(open.nodes).toReversed().map(n => n.path).join(", "))
for (const [player, action] of [["a", "Helm.steer"], ["b", "Helm.steer"], ["a", "Ui.confirm"]] as const) {
  print(`inventory  ${player} ${action} -> ${JSON.stringify(listeners(Race, open, player, action))}`)
}
check("a's inventory takes a's steer only", listeners(Race, open, "a", "Helm.steer").join() === "Race/Boat:a/Inventory" &&
  listeners(Race, open, "b", "Helm.steer").includes("Race/Boat:b"))

print("== messages on the final tick")
const five = play(opening, log.slice(0, 5))
const truth = tick(Race, five, log[5]!, { trace: print })
print("a " + boat(truth, "a"))
print("b " + boat(truth, "b"))
print("Course " + JSON.stringify(truth.nodes.find(n => n.path === "Race/Course")!.model))

print("== determinism")
check("visiting scenes in reverse changes nothing", encode(play(opening, log, true)) === encode(truth))
check("replay from the start", encode(play(start(Race, ["a", "b"]), log)) === encode(truth))
check("replay from a serialized checkpoint while the inventory is open",
  encode(play(JSON.parse(encode(open)) as State, log.slice(3))) === encode(truth))

// b's machine never hears a in time. It predicts a's continuous values and no presses, then rolls back.
const confirmed = play(opening, log.slice(0, 2))
const guess = log.slice(2).map(f => ({ ...f, a: { ...log[1]!["a"]!, presses: [] } }))
const predicted = play(confirmed, guess)
print("predicted a " + boat(predicted, "a"))
check("the prediction was wrong", encode(predicted) !== encode(truth))
check("restoring tick 2 and replaying corrected frames converges", encode(play(confirmed, log.slice(2))) === encode(truth))

// The first routing stage uses the same function over local scenes. Its result is the frame above.
print("== local focus, before a frame exists")
const Settings: Definition = { name: "Settings", init: () => ({}), captures: "all" }
const Pause: Definition = { name: "Pause", init: () => ({}), captures: "all", children: () => [{ scene: Settings }] }
const Game: Definition = {
  name: "Game", init: () => ({ paused: false }),
  children: model => [...(model["paused"] ? [{ scene: Pause }] : []), { scene: { name: "Race", init: () => ({}) } }],
  on: { "System.pause": $ => $.set({ paused: !$.model["paused"] }) }
}
const playing = start(Game, ["0"])
const paused = tick(Game, playing, { 0: { presses: ["System.pause"], values: {} } })
print("playing  Helm.throttle -> " + JSON.stringify(listeners(Game, playing, "0", "Helm.throttle")))
print("paused   Helm.throttle -> " + JSON.stringify(listeners(Game, paused, "0", "Helm.throttle")))
check("the frame of a paused machine is neutral", !listeners(Game, paused, "0", "Helm.throttle").includes("Game/Race"))
