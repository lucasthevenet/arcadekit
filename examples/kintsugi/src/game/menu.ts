import { Input } from "arcadekit"
import { Schema } from "effect"
import { Level, Look } from "../fight/model.ts"
import { Drill } from "./drill.ts"

export const Mode = Schema.Literals(["cpu", "versus", "training", "link"])
export type Mode = typeof Mode.Type
export const pictures = ["auto", "low", "medium", "high", "ultra"] as const
const Picture = Schema.Literals(pictures)
type Picture = typeof Picture.Type
const Panel = Schema.NullOr(Schema.Literals(["help", "settings"]))
/** The leaves of "How to play": the idea and the controls, then the moves of each fighter. */
const Page = Schema.Literals([0, 1, 2])
type Page = typeof Page.Type

export const loudest = 10
/**
 * Ticks each way that the pretend network can take. A page predicts at most twelve ticks ahead. On a longer way the
 * hands of the player reach the referee too late to count.
 */
export const longestDelay = 5
export const usualDelay = 3

const Volume = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: loudest }))
/** Settings that outlive a visit. */
export const Settings = Schema.Struct({
  music: Volume,
  sounds: Volume,
  muted: Schema.Boolean,
  picture: Picture,
  /** Camera shake and flashes, for people who would rather not. */
  shake: Schema.Boolean,
  flashes: Schema.Boolean
})
export type Settings = typeof Settings.Type
export const defaults: Settings = { music: 7, sounds: 9, muted: false, picture: "auto", shake: true, flashes: true }

/** The keyboard belongs to the first seat, except the arrows. A second player has those, or a pad. */
type PadButton = Parameters<typeof Input.pad>[0]
const button = (keys: readonly string[], pads: readonly PadButton[]) =>
  Input.button([...keys.map(Input.key), ...pads.map(Input.pad)], { seats: { 1: pads.map(Input.pad) } })
const arrow = (letter: string, key: string, pad: "Up" | "Down" | "Left" | "Right") =>
  Input.button([Input.key(letter), Input.pad(pad)], { repeat: true, seats: { 1: [Input.key(key), Input.pad(pad)] } })

export const Menu = Input.actions("Menu", {
  Up: arrow("KeyW", "ArrowUp", "Up"),
  Down: arrow("KeyS", "ArrowDown", "Down"),
  Left: arrow("KeyA", "ArrowLeft", "Left"),
  Right: arrow("KeyD", "ArrowRight", "Right"),
  /** A stick presses the four above. See `stick.ts`. */
  Across: Input.axis([Input.padAxis("LeftX", { deadZone: 0.55 })], { steps: 1 }),
  Along: Input.axis([Input.padAxis("LeftY", { deadZone: 0.55 })], { steps: 1 }),
  Confirm: button(["Enter"], ["South"]),
  /** Pauses a duel and leaves every other screen. */
  Back: button(["Escape"], ["Start"]),
  /** The same button is an attack while a duel is played. */
  Cancel: button(["Backspace"], ["East"]),
  Sound: button(["KeyM"], []),
  /** No pad button, because training listens for it while a duel is played. */
  Rematch: button(["KeyR"], []),
  Photo: button(["KeyP"], ["Select"]),
  Boxes: button(["KeyB"], []),
  /** Fights with what the setup screen shows. */
  Begin: Input.button(),
  /** Back to choosing fighters. */
  Setup: Input.button(),
  Leave: Input.button(),
  /** Somebody has touched the screen, so the thumbs get a pad. */
  Touch: Input.button(),
  /** Somebody has gone back to the mouse, which must not walk a fighter from where it rests. */
  Mouse: Input.button(),
  /** The pointer or the Tab key has moved to an item. */
  Point: Input.choice({ id: Schema.String }),
  Open: Input.choice({ mode: Mode }),
  Pick: Input.choice({ seat: Look, look: Look }),
  Grade: Input.choice({ level: Level }),
  Panel: Input.choice({ panel: Panel }),
  Page: Input.choice({ page: Page }),
  Change: Input.choice({ settings: Settings }),
  /** One-way delay of the pretend network, in ticks. */
  Delay: Input.choice({ ticks: Schema.Int })
})

export const Screen = Schema.Literals(["title", "setup", "duel", "pause", "photo", "results"])
export type Screen = typeof Screen.Type

/** What a seat did in a match, for the results. */
export const Tally = Schema.Struct({
  hits: Schema.Int,
  parries: Schema.Int,
  throws: Schema.Int,
  mends: Schema.Int,
  /** The longest combo, and the most damage one did. */
  combo: Schema.Int,
  damage: Schema.Int
})
export type Tally = typeof Tally.Type
export const blank: Tally = { hits: 0, parries: 0, throws: 0, mends: 0, combo: 0, damage: 0 }

export const GameModel = Schema.Struct({
  /** `title` and `setup` show two CPU fighters behind the menu. */
  screen: Screen,
  mode: Mode,
  panel: Panel,
  page: Page,
  /** The item that Enter would press. */
  at: Schema.String,
  looks: Schema.Tuple([Look, Look]),
  level: Level,
  /** Counts matches, those behind the menu included, so a rematch is a new session. */
  attempt: Schema.Int,
  settings: Settings,
  /** Draw hit boxes and frame data. */
  boxes: Schema.Boolean,
  delay: Schema.Int,
  /** The screen a photograph was opened from. */
  behind: Screen,
  winner: Schema.Literals([-1, 0, 1]),
  /** The fighters hear nothing, because a menu is up or the button that closed it is still down. */
  covered: Schema.Boolean,
  /** How far the running session has been heard: its tick, its newest impact and its phase. */
  heard: Schema.Struct({ tick: Schema.Int, impact: Schema.Int, phase: Schema.String }),
  tally: Schema.Tuple([Tally, Tally]),
  drill: Drill,
  touch: Schema.Boolean,
  wins: Schema.Int,
  streak: Schema.Int
})
export type GameModel = typeof GameModel.Type

/** One thing in a menu. */
interface Item {
  readonly id: string
  /** What a click, Enter and the confirm button do. */
  readonly press: Input.Pressable
  /** What left and right do. Without it they move to the neighbour. */
  readonly turn?: (by: 1 | -1) => Input.Pressable
}

const wrap = <A>(all: readonly A[], now: A, by: number) => all[(all.indexOf(now) + by + all.length) % all.length]!
const within = (n: number, most: number) => Math.max(0, Math.min(most, n))
const open = (mode: Mode): Item => ({ id: mode, press: Menu.Open({ mode }) })
const help: Item = { id: "help", press: Menu.Panel({ panel: "help" }) }
const settings: Item = { id: "settings", press: Menu.Panel({ panel: "settings" }) }
const leave: Item = { id: "leave", press: Menu.Leave }

/**
 * The items of the menu that is open, in rows from the top. The view draws them, and the logic moves between them, so
 * a menu works with a keyboard, a pad, a pointer and in a test without a browser.
 */
export function rowsOf(model: GameModel): readonly (readonly Item[])[] {
  if (model.panel === "help") {
    return [
      ([0, 1, 2] as const).map(page => ({
        id: "page" + page, press: Menu.Page({ page }), turn: by => Menu.Page({ page: wrap([0, 1, 2], model.page, by) })
      })),
      [{ id: "close", press: Menu.Panel({ panel: null }) }]
    ]
  }
  if (model.panel === "settings") {
    const now = model.settings
    const change = (next: Partial<Settings>) => Menu.Change({ settings: { ...now, ...next } })
    const volume = (id: "music" | "sounds"): Item => ({
      id, press: change({ [id]: now[id] === loudest ? 0 : now[id] + 1 }),
      turn: by => change({ [id]: within(now[id] + by, loudest) })
    })
    const toggle = (id: "muted" | "shake" | "flashes"): Item => ({
      id, press: change({ [id]: !now[id] }), turn: () => change({ [id]: !now[id] })
    })
    return [
      [volume("music")], [volume("sounds")], [toggle("muted")],
      [{
        id: "picture", press: change({ picture: wrap(pictures, now.picture, 1) }),
        turn: by => change({ picture: wrap(pictures, now.picture, by) })
      }],
      [toggle("shake")], [toggle("flashes")],
      [{ id: "close", press: Menu.Panel({ panel: null }) }]
    ]
  }
  switch (model.screen) {
    case "title":
      return [[open("cpu")], [open("versus")], [open("training")], [open("link")], [help, settings]]
    case "setup": {
      const fighter = (seat: Look): Item => {
        const other = Menu.Pick({ seat, look: model.looks[seat] === 0 ? 1 : 0 })
        return { id: "seat" + seat, press: other, turn: () => other }
      }
      const level: Item = {
        id: "level", press: Menu.Grade({ level: wrap([0, 1, 2], model.level, 1) }),
        turn: by => Menu.Grade({ level: within(model.level + by, 2) as Level })
      }
      return [
        [fighter(0)], [fighter(1)],
        ...model.mode === "cpu" ? [[level]] : model.mode === "link" ? [[delay(model)]] : [],
        [{ id: "begin", press: Menu.Begin }, { id: "back", press: Menu.Back }]
      ]
    }
    case "pause":
      return [
        [{ id: "resume", press: Menu.Back }], [{ id: "rematch", press: Menu.Rematch }],
        ...model.mode === "training" || model.mode === "link"
          ? [[{ id: "boxes", press: Menu.Boxes, turn: () => Menu.Boxes }]] : [],
        ...model.mode === "link" ? [[delay(model)]] : [],
        [{ id: "photo", press: Menu.Photo }], [help, settings], [leave]
      ]
    case "results":
      return [
        [{ id: "rematch", press: Menu.Rematch }], [{ id: "setup", press: Menu.Setup }],
        [{ id: "photo", press: Menu.Photo }], [leave]
      ]
    case "duel":
    case "photo":
      return []
    default:
      return model.screen satisfies never
  }
}
const delay = ({ delay }: GameModel): Item => ({
  id: "delay", press: Menu.Delay({ ticks: delay === longestDelay ? 0 : delay + 1 }),
  turn: by => Menu.Delay({ ticks: within(delay + by, longestDelay) })
})

/** The item in focus. A menu that has just opened starts at the one most people want. */
export function focused(model: GameModel): Item | undefined {
  const items = rowsOf(model).flat()
  const first = model.panel === "help" ? "page" + model.page : model.screen === "setup" ? "begin" : undefined
  return items.find(item => item.id === model.at) ?? items.find(item => item.id === first) ?? items[0]
}
/** The item above, below or beside the one in focus. Past an end it starts again from the other. */
export function neighbour(model: GameModel, down: number, along: number): string {
  const rows = rowsOf(model)
  const id = focused(model)?.id
  const row = rows.findIndex(items => items.some(item => item.id === id))
  if (row < 0) return model.at
  const column = rows[row]!.findIndex(item => item.id === id)
  const next = rows[(row + down + rows.length) % rows.length]!
  return next[(Math.min(column, next.length - 1) + along + next.length) % next.length]!.id
}
