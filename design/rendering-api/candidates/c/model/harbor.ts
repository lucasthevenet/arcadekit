import { of, type Rules, type Turn } from "./engine.ts"

const Drive = ["steer", "throttle", "boost", "inventory"]
const Ui = ["up", "down", "confirm", "back"]
const LapLength = 400
const down = ($: Turn) => $.set({ cursor: Number($.model["cursor"]) + 1 })

const Course: Rules = {
  name: "Course",
  init: () => ({ laps: 2, home: [] }),
  update: { Finish: ($, { player }) => {
    const home = [...$.model["home"] as string[], player as string]
    $.set({ home })
    if (home.length === 2) $.emit("AllHome")
  } }
}
const Inventory: Rules = {
  name: "Inventory", input: Ui, captures: [...Ui, "steer"],
  init: () => ({ cursor: 0 }),
  press: { down }
}
const Boat: Rules = {
  name: "Boat", owned: true, input: Drive,
  init: () => ({ x: 0, heading: 0, lap: 0, boosts: 0, lead: 0, open: false }),
  children: model => model["open"] ? [of(Inventory)] : [],
  press: {
    boost: $ => $.set({ boosts: Number($.model["boosts"]) + 1 }),
    inventory: $ => $.set({ open: !$.model["open"] })
  },
  step: $ => {
    const x = Number($.model["x"]) + $.input("throttle"), lap = Math.floor(x / LapLength)
    // Reads the rival as of the last commit, so it does not matter which boat steps first.
    const rival = $.read("Boat", $.key === "ana" ? "bo" : "ana")
    $.set({ x, lead: x - Number(rival!["x"]), heading: Number($.model["heading"]) + $.input("steer") })
    if (lap > Number($.model["lap"])) { $.set({ lap }); $.emit("LapCompleted", { lap }) }
  }
}
const Scoreboard: Rules = {
  name: "Scoreboard",
  init: () => ({}),
  on: { Boat: { LapCompleted: ($, { lap }, player) => {
    $.set({ [player]: lap! })
    if (lap === $.read("Course")!["laps"]) $.send("Course", "Finish", { player })
  } } }
}
const Countdown: Rules = {
  name: "Countdown", captures: Drive,
  init: () => ({ left: 3 }),
  step: $ => { $.set({ left: Number($.model["left"]) - 1 }); if ($.model["left"] === 0) $.emit("Go") }
}
export const race = (flip = false): Rules => ({
  name: "Race",
  init: () => ({ started: false, over: false }),
  children: (model, players) => {
    const siblings = [of(Course), ...players.map(player => of(Boat, player)), of(Scoreboard)]
    return [...(flip ? [siblings[3]!, siblings[1]!, siblings[2]!, siblings[0]!] : siblings), ...(model["started"] ? [] : [of(Countdown)])]
  },
  on: { Countdown: { Go: $ => $.set({ started: true }) }, Course: { AllHome: $ => $.set({ over: true }) } }
})

const Settings: Rules = {
  name: "Settings", input: Ui, captures: true,
  init: () => ({ cursor: 0 }),
  press: { down, back: $ => $.emit("Done") }
}
const Menu: Rules = {
  name: "PauseMenu", input: Ui, captures: true,
  init: () => ({ cursor: 0, settings: false }),
  children: model => model["settings"] ? [of(Settings)] : [],
  press: { down, confirm: $ => $.set({ settings: true }), back: $ => $.emit("Resumed") },
  on: { Settings: { Done: $ => $.set({ settings: false }) } }
}
/** Local: it holds input back before a frame exists, so the simulation never learns about it. */
export const Pause: Rules = {
  name: "Pause", input: ["pause"],
  init: () => ({ open: false }),
  children: model => model["open"] ? [of(Menu)] : [],
  press: { pause: $ => $.set({ open: !$.model["open"] }) },
  on: { PauseMenu: { Resumed: $ => $.set({ open: false }) } }
}
