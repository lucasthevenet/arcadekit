import { Input } from "arcadekit"
import { moves } from "../fight/moves.ts"
import type { Look } from "../fight/model.ts"
import { type GameModel, loudest, Menu, pictures } from "../game/menu.ts"
import { commands, entries } from "./catalogue.ts"
import { bowl } from "./drawings.ts"
import { brushed, type Children, type Drawer, type H } from "./ink.ts"
import { cap, deeds, keysOf } from "./keys.ts"

/** The sound, the picture and the comfort of the player, on one sheet. */
export function settingsSheet(h: H, { settings }: GameModel, menu: Drawer) {
  const volume = (id: "music" | "sounds", label: string) => {
    const now = settings[id]
    const ticks = Array.from({ length: loudest }, (_, i) =>
      h.i.class(i < now && "full").on("click", Menu.Change({ settings: { ...settings, [id]: i + 1 } })))
    return menu.dial(id, label, `${now} of ${loudest}`, { now, most: loudest }, h.span.class("ticks").children(...ticks))
  }
  const toggle = (id: "muted" | "shake" | "flashes", label: string) => {
    const text = settings[id] ? "On" : "Off"
    return menu.dial(id, label, text, { now: Number(settings[id]), most: 1 }, text)
  }
  const { picture } = settings
  return h.section.class("sheet settings").attrs({ role: "dialog", "aria-label": "Settings" }).children(
    h.h2("Settings"),
    h.div.class("list").children(
      volume("music", "Music"),
      volume("sounds", "Sounds"),
      toggle("muted", "Mute"),
      menu.dial(
        "picture", "Picture", picture, { now: pictures.indexOf(picture), most: pictures.length - 1 },
        picture[0]!.toUpperCase() + picture.slice(1)
      ),
      toggle("shake", "Camera shake"),
      toggle("flashes", "Flashes")
    ),
    h.p.class("small").children("Auto keeps the picture as sharp as this machine can draw it at full speed."),
    menu.button("close", "Done")
  )
}

/** The idea of the game and its controls, then what each fighter can do. */
export function helpSheet(h: H, { page }: GameModel, menu: Drawer, bound: Input.Bound) {
  const tab = (i: 0 | 1 | 2, ...children: Children) =>
    menu.button("page" + i, ...children)?.attrs({ role: "tab", "aria-selected": `${page === i}` })
  return h.section.class("sheet help").attrs({ role: "dialog", "aria-label": "How to play" }).children(
    h.div.class("tabs").attr("role", "tablist").children(
      tab(0, "How to play"),
      tab(1, brushed(h, entries[0].kanji), entries[0].name),
      tab(2, brushed(h, entries[1].kanji), entries[1].name)
    ),
    page === 0 ? basics(h, bound) : moveList(h, page === 1 ? 0 : 1),
    menu.button("close", "Done")
  )
}

function basics(h: H, bound: Input.Bound) {
  const idea = (stage: 0 | 1 | 2, ...text: Children) =>
    h.li.key("idea" + stage).children(bowl(h, stage), h.p.children(...text))
  return h.div.class("basics").children(
    h.ol(
      idea(0, h.strong("Every blow cracks the glaze."), " The gold line on your health is what can still be saved."),
      idea(1, h.strong("Hold Mend to pour gold into the cracks."), " It costs one bar and leaves you open."),
      idea(2, h.strong("Each seam makes you stronger."), " Three of them, and every blow lands harder.")
    ),
    h.table(
      h.thead(h.tr(
        h.th(), ...["Player one", "Player two", "Gamepad"].map(who => h.th.attr("scope", "col").children(who))
      )),
      h.tbody(...deeds.map(deed => {
        const keys = (seat: number, device: "keyboard" | "pad") =>
          h.td(...keysOf(deed, bound, seat, device).map(key => cap(h, key)))
        return h.tr.key(deed.name).children(
          h.th.attr("scope", "row").children(deed.name, deed.note ? h.small(deed.note) : null),
          keys(0, "keyboard"), keys(1, "keyboard"), keys(0, "pad")
        )
      }))
    )
  )
}

function moveList(h: H, look: Look) {
  const entry = entries[look]
  return h.div.class("moves", look === 1 && "tetsu").children(
    h.header(
      brushed(h, entry.kanji, "giant"),
      h.div(
        h.h2(entry.name), h.p(entry.nature),
        h.p.class("small").children("Arrows point as if your rival stood on the right.")
      )
    ),
    h.table(
      h.thead(h.tr(
        h.th.attr("scope", "col").children("Move"), h.th.attr("scope", "col").children("Input"),
        h.th.class("n").attr("scope", "col").children("Startup"),
        h.th.class("n").attr("scope", "col").children("Damage"), h.th()
      )),
      h.tbody(...commands.map(({ id, input, note }) => {
        const move = moves[look][id]
        const chain = id === "jab" ? [move, moves[look].cross, moves[look].kick] : [move]
        const times = 1 + (move.repeat?.times ?? 0)
        const remark = move.armour ? "Shrugs off one hit"
          : id === "wave" && move.guard === "crouch" ? "Guard low" : note
        return h.tr.key(id).children(
          h.th.attr("scope", "row").children(entry.moves[id]),
          h.td.class("input").children(
            ...input.split(/(?<=[→↓]) /).map(part => /[→↓]/.test(part) ? cap(h, part) : part)
          ),
          h.td.class("n").children(String(move.startup)),
          h.td.class("n").children(chain.map(one => one.damage).join(" ") + (times > 1 ? ` × ${times}` : "")),
          h.td.class("small").children(remark ?? "")
        )
      }))
    )
  )
}
