// Harbor Rush reduced to its routing and messaging. Run: node --experimental-strip-types model/harbor.ts
import { program, route, type Frames, type Listener, type Scene, type State } from "./kernel.ts"

const num = (v: unknown) => typeof v === "number" ? v : 0

// The simulation ------------------------------------------------------------------------------------------------------

const Course: Scene = {
  name: "Course", init: { finished: [] },
  on: { Finish: $ => ({ finished: [...$.model["finished"] as string[], String($.body)] }) }
}
const Inventory: Scene = {
  name: "Inventory", init: { index: 0 }, input: ["ui.down", "ui.confirm"], captures: ["ui.down", "ui.confirm", "sail.steer"],
  press: {
    "ui.down": $ => ({ index: num($.model["index"]) + 1 }),
    "ui.confirm": $ => { $.emit("Used", $.model["index"] ?? 0); return $.model }
  }
}
const Boat: Scene = {
  name: "Boat", uses: ["Inventory"], init: { x: 0, heading: 0, boosts: 0, bag: false },
  input: ["sail.steer", "sail.throttle", "sail.boost", "sail.inventory"],
  children: m => m["bag"] ? [{ scene: Inventory }] : [],
  press: {
    "sail.boost": $ => ({ ...$.model, boosts: num($.model["boosts"]) + 1 }),
    "sail.inventory": $ => ({ ...$.model, bag: !$.model["bag"] })
  },
  on: { "Inventory.Used": $ => ({ ...$.model, bag: false }) },
  step: $ => {
    const before = num($.model["x"]), x = before + num($.input["sail.throttle"])
    // A lap is ten units long and the race is two laps.
    if (Math.floor(x / 10) > Math.floor(before / 10)) $.emit("LapCompleted", Math.floor(x / 10))
    return { ...$.model, x, heading: num($.model["heading"]) + num($.input["sail.steer"]) }
  }
}
const Scoreboard: Scene = {
  name: "Scoreboard", uses: ["Boat", "Course"], init: {},
  on: { "Boat.LapCompleted": $ => {
    if ($.body === 2) $.send("Course", "Finish", $.from)
    return { ...$.model, [String($.from)]: $.body }
  } }
}
const Countdown: Scene = {
  name: "Countdown", init: { left: 3 }, captures: ["sail.steer", "sail.throttle", "sail.boost", "sail.inventory"],
  step: $ => { if ($.model["left"] === 1) $.emit("Go", null); return { left: num($.model["left"]) - 1 } }
}
const Race: Scene = {
  name: "Race", uses: ["Countdown"], init: { phase: "Start" },
  children: (m, players) => [
    { scene: Course }, ...players.map(key => ({ scene: Boat, key })), { scene: Scoreboard },
    ...(m["phase"] === "Start" ? [{ scene: Countdown }] : [])
  ],
  on: { "Countdown.Go": () => ({ phase: "Racing" }) }
}
const race = program(Race, { Race, Course, Boat, Inventory, Scoreboard, Countdown })
const players = ["0", "1"]

// The local stage: Pause and PauseMenu are in front of the simulation, which is itself the last listener --------------

const actions = ["sail.steer", "sail.throttle", "sail.boost", "sail.inventory", "ui.down", "ui.confirm"]
interface Local { readonly open: boolean; readonly latches: Readonly<Record<string, Readonly<Record<string, number>>>> }

function localStage(local: Local, raw: Frames): { local: Local; frames: Frames } {
  const at = (id: string) => local.latches[id] ?? {}
  const gate: Listener[] = players.map(p => ({ id: `sim:${p}`, owner: p, input: actions, handles: [], captures: [], latches: at(`sim:${p}`) }))
  const menu: Listener = { id: "PauseMenu", owner: null, input: ["ui.confirm"], handles: ["ui.confirm"], captures: "all", latches: at("PauseMenu") }
  const pause: Listener = { id: "Pause", owner: null, input: ["pause"], handles: ["pause"], captures: [], latches: at("Pause") }
  const routed = route([...(local.open ? [menu] : []), pause, ...gate], raw, players, ["pause"])
  const pressed = (id: string) => (routed.get(id)?.presses.length ?? 0) > 0
  const open = pressed("Pause") ? !local.open : local.open && !pressed("PauseMenu")
  // A menu born while confirm is down has not seen its press.
  const born = open && !local.open ? { PauseMenu: Object.fromEntries(players.filter(p => raw[p]?.["ui.confirm"]).map(p => [`${p}/ui.confirm`, -1])) } : {}
  return {
    local: { open, latches: { ...Object.fromEntries([...routed].map(([id, r]) => [id, r.latches])), ...born } },
    frames: Object.fromEntries(players.map(p => [p, Object.fromEntries(
      Object.entries(routed.get(`sim:${p}`)!.input).filter(([, v]) => v !== 0 && v !== false))]))
  }
}

// 1. Routing ----------------------------------------------------------------------------------------------------------

const go = { "sail.throttle": 1, "sail.steer": 1 }
const script: readonly (readonly [string, Frames])[] = [
  ["countdown", { 0: go, 1: go }],
  ["countdown", { 0: { ...go, "sail.boost": true }, 1: go }],
  ["countdown ends", { 0: { ...go, "sail.boost": true }, 1: go }],
  ["Go is in the mail", { 0: { ...go, "sail.boost": true }, 1: go }],
  ["racing, boost still held", { 0: { ...go, "sail.boost": true }, 1: go }],
  ["boost released", { 0: go, 1: go }],
  ["boost pressed", { 0: { ...go, "sail.boost": true }, 1: go }],
  ["0 opens inventory", { 0: { ...go, "sail.inventory": true }, 1: go }],
  ["0 steers the menu, 1 the boat", { 0: { ...go, "ui.down": true }, 1: go }],
  ["1 pauses", { 0: go, 1: { ...go, pause: true } }],
  ["paused", { 0: go, 1: go }],
  ["0 resumes with confirm", { 0: { ...go, "ui.confirm": true }, 1: go }],
  ["confirm still held", { 0: { ...go, "ui.confirm": true }, 1: go }],
  ["confirm released", { 0: go, 1: go }],
  ["confirm uses the item", { 0: { ...go, "ui.confirm": true }, 1: go }],
  ["Used is in the mail", { 0: go, 1: go }],
  ["0 steers the boat again", { 0: go, 1: go }]
]

let local: Local = { open: false, latches: {} }
let state = race.initial(players)
const recording: Frames[] = []
console.log("tick  boat 0 (x heading boosts)  boat 1         inventory  pause   what happened")
for (const [what, raw] of script) {
  const stage = localStage(local, raw)
  local = stage.local
  recording.push(stage.frames)
  state = race.tick(state, stage.frames)
  const boat = (p: string) => { const m = race.find(state, `Race/Boat:${p}`)!.model; return `${m["x"]} ${m["heading"]} ${m["boosts"]}` }
  const bag = race.find(state, "Race/Boat:0/Inventory")
  console.log([String(state.tick).padStart(4), boat("0").padEnd(27), boat("1").padEnd(13),
    (bag ? `index ${bag.model["index"]}` : "-").padEnd(9), (local.open ? "open" : "-").padEnd(6), what].join("  "))
}

// 2. Replay: the recording is what left the local stage, so no pause menu is needed to reproduce the race -------------

const replay = recording.reduce<State>(race.tick, race.initial(players))
console.log("\nreplay matches:", race.checkpoint(replay) === race.checkpoint(state))

// 3. Cross-scene order under rollback ---------------------------------------------------------------------------------

const truth: Frames[] = Array.from({ length: 30 }, (_, t) => ({
  0: { "sail.throttle": 1 }, 1: { "sail.throttle": t % 7 === 6 ? 0 : 1, ...(t === 12 && { "sail.boost": true }) }
}))
const straight = truth.reduce<State>(race.tick, race.initial(players))

/** Player 1's frames arrive `delay` ticks late. Until then the peer predicts neutral input. */
function peer(delay: number) {
  const saved: State[] = [race.initial(players)]
  let rollbacks = 0
  for (let t = 0; t < truth.length + delay; t++) {
    const late = t - delay
    if (late >= 0 && late < truth.length) {
      const current = saved.length - 1
      saved.length = late + 1
      for (let i = late; i < current; i++) saved.push(race.tick(saved[i]!, known(i, late)))
      rollbacks++
    }
    if (t < truth.length) saved.push(race.tick(saved[t]!, known(t, late)))
  }
  return { state: saved[truth.length]!, rollbacks }
}
const known = (t: number, latest: number): Frames => t <= latest ? truth[t]! : { 0: truth[t]![0]!, 1: {} }

console.log("\nmail in flight on the confirmed timeline")
truth.reduce<State>((s, frames) => {
  const next = race.tick(s, frames)
  for (const m of next.mail) console.log(`  sent ${next.tick}, handled ${next.tick + 1}: ${m.tag}(${m.body}) from ${m.from ?? "-"} to ${m.to}`)
  return next
}, race.initial(players))
console.log("finish order:", JSON.stringify(race.find(straight, "Race/Course")!.model["finished"]))
for (const delay of [1, 4, 9]) {
  const { state: end, rollbacks } = peer(delay)
  console.log(`delay ${delay}: ${rollbacks} rollbacks, same checkpoint: ${race.checkpoint(end) === race.checkpoint(straight)}`)
}
