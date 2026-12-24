/** Harbor Rush reduced to what crosses scene boundaries. The full game is in `test/fixtures/harbor`. */
import type { KernelDriver } from "./driver.ts"
import type { Child, Json, Model, Scene } from "./kernel.ts"

/** Every fixture is built through the driver under test, never through one kernel. */
type Build = KernelDriver["program"]

/** `Sail.Burst` is a choice: its data is the number of ticks the boost lasts. */
export const Sail = ["Sail.Steer", "Sail.Throttle", "Sail.Boost", "Sail.Burst", "Sail.Bag"]
export const Ui = ["Ui.Down", "Ui.Confirm", "Ui.Back"]
export const Globals = ["System.Pause"]
/** `South` is both confirm and boost. */
export const bindings = {
  "Sail.Boost": ["Space", "South"], "Sail.Bag": ["Tab"],
  "Ui.Down": ["Down"], "Ui.Confirm": ["Enter", "South"], "Ui.Back": ["Backspace"],
  "System.Pause": ["Escape"]
}
const num = (model: Model | undefined, field: string) => Number(model?.[field] ?? 0)
const ticks = (data: Json) => {
  if (typeof data === "number") return data
  throw new TypeError("Expected a number of ticks")
}

// Simulation ----------------------------------------------------------------------------------------------------------

const Course: Scene = {
  name: "Course",
  init: $ => ({ laps: num($.props, "laps"), buoy: Math.floor($.random() * 100), finished: [] }),
  update: {
    Finish: $ => {
      const finished = $.model["finished"] as readonly string[], next = $.evolve({ finished: [...finished, String($.body)] })
      return finished.length === 0 ? next.emit("Won", $.body) : next
    }
  }
}
const Inventory: Scene = {
  name: "Inventory", input: Ui, captures: [...Ui, "Sail.Steer"],
  init: () => ({ index: 0 }),
  press: {
    "Ui.Down": $ => $.evolve({ index: num($.model, "index") + 1 }),
    "Ui.Confirm": $ => $.emit("Used", $.model["index"]!),
    "Ui.Back": $ => $.emit("Closed")
  }
}
export const LapLength = 12
const Boat: Scene = {
  name: "Boat", owned: true, uses: ["Boat", "Inventory"], input: Sail, choices: { "Sail.Burst": ticks },
  init: () => ({ x: 0, heading: 0, boosts: 0, fast: false, burn: 0, lap: 0, lead: 0, bag: false, used: [] }),
  children: ({ model }) => [model["bag"] === true && { scene: Inventory }],
  update: { Slow: $ => $.evolve({ fast: false }) },
  press: {
    "Sail.Boost": $ => $.evolve({ fast: true, boosts: num($.model, "boosts") + 1 }).after("boost", 4, "Slow"),
    "Sail.Burst": $ => $.evolve({ fast: true, boosts: num($.model, "boosts") + 1 }).after("boost", Number($.body), "Slow"),
    "Sail.Bag": $ => $.evolve({ bag: !$.model["bag"] })
  },
  on: {
    "Inventory.Used": $ => $.evolve({ bag: false, used: [...$.model["used"] as number[], $.body] }),
    "Inventory.Closed": $ => $.evolve({ bag: false })
  },
  step: $ => {
    const x = num($.model, "x") + $.input("Sail.Throttle") * ($.model["fast"] ? 2 : 1), lap = Math.floor(x / LapLength)
    const rivals = [...$.all("Boat").values()].map(rival => num(rival, "x"))
    const next = $.evolve({
      x, lap, lead: num($.model, "x") - Math.max(0, ...rivals),
      heading: num($.model, "heading") + $.input("Sail.Steer"),
      burn: num($.model, "burn") + $.input("Sail.Boost") // The hold, where `press` is the edge.
    })
    return lap > num($.model, "lap") ? next.emit("LapCompleted", lap) : next
  }
}
const Scoreboard: Scene = {
  name: "Scoreboard", uses: ["Boat", "Course"],
  init: () => ({ laps: {}, seen: {} }),
  on: {
    "Boat.LapCompleted": $ => {
      const next = $.evolve({
        laps: { ...$.model["laps"] as object, [$.from!]: $.body },
        /** What a read of the emitter says while its message is handled. */
        seen: { ...$.model["seen"] as object, [$.from!]: $.get("Boat", $.from!)?.["lap"] ?? null }
      })
      return $.body === $.get("Course")?.["laps"] ? next.send("Course", "Finish", $.from) : next
    }
  }
}
const Countdown: Scene = {
  name: "Countdown", captures: Sail,
  init: () => ({ left: 3 }),
  step: $ => $.model["left"] === 1 ? $.evolve({ left: 0 }).emit("Go") : $.evolve({ left: num($.model, "left") - 1 })
}
/** `flip` declares the same children in another order. */
export const race = (program: Build, flip = false) => {
  const Race: Scene = {
    name: "Race", uses: ["Countdown", "Course"],
    init: () => ({ phase: "Start", winner: null }),
    children: ({ model, roster }) => {
      const children: (Child | false)[] = [
        model["phase"] === "Start" && { scene: Countdown },
        { scene: Course, props: { laps: 2 } },
        ...roster.map((key): Child => ({ scene: Boat, key })),
        { scene: Scoreboard }
      ]
      return flip ? [children.at(-1)!, ...children.slice(2, -1), children[1]!, children[0]!] : children
    },
    on: {
      "Countdown.Go": $ => $.evolve({ phase: "Racing" }),
      "Course.Won": $ => $.evolve({ phase: "Over", winner: $.body })
    }
  }
  return program(Race)
}

// Local ---------------------------------------------------------------------------------------------------------------

const Menu: Scene = {
  name: "Menu", input: Ui,
  init: () => ({ index: 0 }),
  press: {
    "Ui.Down": $ => $.evolve({ index: num($.model, "index") + 1 }),
    "Ui.Confirm": $ => $.emit("Chosen", ["Resume", "Settings", "Quit"][num($.model, "index")]!)
  }
}
const Settings: Scene = {
  name: "Settings", input: Ui, captures: "all",
  init: () => ({ row: 0 }),
  press: { "Ui.Down": $ => $.evolve({ row: num($.model, "row") + 1 }), "Ui.Back": $ => $.emit("Done") }
}
const PauseMenu = (shared: boolean): Scene => ({
  name: "PauseMenu", captures: "all", uses: ["Menu", "Settings", "Game"], ...(shared && { owner: "shared" }),
  init: () => ({ settings: false }),
  children: ({ model }) => [{ scene: Menu }, model["settings"] === true && { scene: Settings }],
  on: {
    "Menu.Chosen": $ => $.body === "Settings" ? $.evolve({ settings: true })
      : $.body === "Quit" ? $.send("Game", "ToTitle") : $.emit("Resumed"),
    "Settings.Done": $ => $.evolve({ settings: false })
  }
})
/** Counts choices, so that a modal that fires twice is visible. */
const Pause = (menu: Scene): Scene => ({
  name: "Pause", uses: ["PauseMenu"], input: Globals,
  init: () => ({ open: false, choices: 0 }),
  children: ({ model }) => [model["open"] === true && { scene: menu }],
  press: { "System.Pause": $ => $.evolve({ open: !$.model["open"] }) },
  on: { "PauseMenu.Resumed": $ => $.evolve({ open: false, choices: num($.model, "choices") + 1 }) }
})
/** Keyed by player, and fed only by what confirmed ticks emitted. */
const Hud: Scene = {
  name: "Hud", owned: true,
  init: () => ({ banner: null, banners: 0 }),
  update: { Hide: $ => $.evolve({ banner: null }) },
  on: {
    "Boat.LapCompleted": $ => $.from === $.key
      ? $.evolve({ banner: $.body, banners: num($.model, "banners") + 1 }).after("banner", 5, "Hide") : $
  }
}
const Title: Scene = {
  name: "Title", owner: "shared", uses: ["Game"], input: Ui, press: { "Ui.Confirm": $ => $.send("Game", "NewRace") }
}
/** The shell. `shared` is the owner of the pause menu, and `title` starts on the title screen. */
export const shell = (program: Build, { shared = false, title = false } = {}) => {
  const menu = PauseMenu(shared), pause = Pause(menu)
  // Stands for the session. It belongs to its roster and not to the seat that started it, and so does what its view places.
  const Session: Scene = {
    name: "Race", owner: "shared",
    children: ({ roster }) => [{ scene: pause }, ...roster.map((key): Child => ({ scene: Hud, key }))]
  }
  const Game: Scene = {
    name: "Game", init: () => ({ racing: !title }),
    children: ({ model }) => [{ scene: model["racing"] === true ? Session : Title }],
    update: { NewRace: $ => $.evolve({ racing: true }), ToTitle: $ => $.evolve({ racing: false }) }
  }
  return program(Game, { tier: "local", globals: Globals })
}
