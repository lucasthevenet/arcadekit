/** node --experimental-strip-types model/run.ts */
import { filter, machine, type Frame, type Frames, type Node } from "./engine.ts"
import { Pause, race } from "./harbor.ts"

const players = ["ana", "bo"]
const press = { held: true, pressed: true }
const find = (node: Node, name: string, key = ""): Node | undefined =>
  node.name === name && node.key === key ? node : node.children.map(kid => find(kid, name, key)).find(Boolean)
const boat = (state: Node, key: string) => find(state, "Boat", key)!.model
function check(what: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`)
  if (!ok) throw new Error(what)
}

const mail: string[] = []
const simulation = machine(race(), players, line => mail.push(line))
const local = machine(Pause, players)

// Drive the raw devices through the local tree, and record the frames that come out.
const devices = (t: number): Frames => ({
  ana: { throttle: 1, steer: 1, ...(t === 10 && { inventory: press }), ...(t === 12 && { down: press }), ...(t === 20 && { inventory: press }) },
  bo: { throttle: 1, steer: 1, ...(t === 30 || t === 40 ? { pause: press } : {}), ...(t >= 5 && t < 9 && { boost: { held: true, pressed: t === 5 } }) }
})
let state = simulation.start(), overlay = local.start()
const recording: Frames[] = [], history: Node[] = [state]
for (let t = 1; t <= 900; t++) {
  const raw = devices(t), frames = filter(Pause, overlay, players, raw)
  recording.push(frames)
  history.push(state = simulation.tick(state, frames))
  overlay = local.tick(overlay, raw)
}
const at = (t: number) => history[t]!

console.log("Routing")
check("the countdown captures Drive until the commit of its last tick", boat(at(3), "ana")["x"] === 0 && boat(at(4), "ana")["x"] === 1)
check("a boost press fires once and only for its player", boat(at(9), "bo")["boosts"] === 1 && boat(at(9), "ana")["boosts"] === 0)
check("the open inventory hears Ana's menu keys", find(at(12), "Inventory")?.model["cursor"] === 1)
check("it withholds Ana's steering, and not her throttle", boat(at(20), "ana")["heading"] === boat(at(10), "ana")["heading"] && boat(at(20), "ana")["x"] === 17)
check("it does not touch Bo", boat(at(20), "bo")["heading"] === 17)
check("pause passes an open inventory and blocks both boats from the next tick", boat(at(30), "ana")["x"] === 27 && boat(at(40), "ana")["x"] === 27 && boat(at(40), "bo")["x"] === 27)
check("closing it returns input from the next tick", boat(at(41), "bo")["x"] === 28)

check("both boats see the other as of the last commit, whoever steps first", boat(at(9), "ana")["lead"] === 1 && boat(at(9), "bo")["lead"] === 1)

const menu = (...presses: string[]) => presses.reduce((node, control) => local.tick(node, { bo: { [control]: press } }), local.start())
const stacked = menu("pause", "confirm", "down")
check("the topmost modal hears the press, and the one below does not",
  find(stacked, "Settings")?.model["cursor"] === 1 && find(stacked, "PauseMenu")?.model["cursor"] === 0)
check("back closes one modal at a time", !find(menu("pause", "confirm", "back"), "Settings") && !!find(menu("pause", "confirm", "back"), "PauseMenu")
  && !find(menu("pause", "confirm", "back", "back"), "PauseMenu"))
check("a global press passes both", !find(menu("pause", "confirm", "pause"), "PauseMenu"))

console.log("Settling (the tick both boats finish lap 2)")
mail.length = 0
const last = history.findIndex(node => node.model["over"])
simulation.tick(at(last - 1), recording[last - 1]!)
for (const line of mail) console.log(`     ${line}`)
check("mail is delivered first in, first out", mail.map(line => line.split(" ")[2]).join() === "LapCompleted,LapCompleted,Finish,Finish,AllHome")
check("three hops settle in one tick", at(last - 1).model["over"] === false && at(last).model["over"] === true)
const echo = machine({ name: "Echo", init: () => ({}), step: $ => $.send("Echo", "Again"), update: { Again: $ => $.send("Echo", "Again") } }, players)
let failure = ""
try { echo.tick(echo.start(), {}) } catch (error) { failure = (error as Error).message }
check("a message loop fails the tick instead of hanging it", failure === "Message loop at Echo.Again")

console.log("Replay and rollback")
const json = (node: Node) => JSON.stringify(node)
check("the recording replays without the pause scene", json(recording.reduce((node, frames) => simulation.tick(node, frames), simulation.start())) === json(state))
check("the checkpoint contains no trace of Pause", !json(at(35)).includes("Pause"))

/** Bo's frames arrive 6 ticks late. Until then, repeat what he held and never repeat a press. */
const delay = 6
const guess = (frame: Frame = {}): Frame => Object.fromEntries(Object.entries(frame).map(([control, value]) =>
  [control, typeof value === "number" ? value : { ...value, pressed: false }]))
let confirmed = simulation.start(), predicted = confirmed, wrong = 0, boosts = 0
for (let t = 1; t <= recording.length; t++) {
  if (t > delay) confirmed = simulation.tick(confirmed, recording[t - delay - 1]!)
  const heard = Math.max(0, t - delay)
  predicted = confirmed
  for (let s = heard + 1; s <= t; s++) predicted = simulation.tick(predicted, { ana: recording[s - 1]!["ana"]!, bo: guess(recording[heard - 1]?.["bo"]) })
  if (json(predicted) !== json(at(t))) wrong++
  boosts = Math.max(boosts, Number(boat(predicted, "bo")["boosts"]))
}
for (let t = recording.length - delay; t < recording.length; t++) confirmed = simulation.tick(confirmed, recording[t]!)
check(`${wrong} predicted ticks were wrong, and the confirmed race is identical`, wrong > 0 && json(confirmed) === json(state))
check("a predicted frame never repeats a press", boosts === 1)

const flipped = machine(race(true), players)
const other = recording.reduce((node, frames) => flipped.tick(node, frames), flipped.start())
check("moving Scoreboard before the boats and Course after them changes nothing", ["Course", "Scoreboard"].every(name =>
  JSON.stringify(find(other, name)!.model) === JSON.stringify(find(state, name)!.model)) && players.every(p => JSON.stringify(boat(other, p)) === JSON.stringify(boat(state, p))))
