import type { Look } from "../fight/model.ts"
import { type GameModel, longestDelay } from "../game/menu.ts"
import { entries, levels, modes } from "./catalogue.ts"
import { brushed, chevron, type Drawer, type H } from "./ink.ts"

/** Choosing: two pages of a catalogue, open side by side with the lake between them. */
export function setupScreen(h: H, model: GameModel, menu: Drawer) {
  const { mode, level, delay } = model
  const seats = [
    mode === "versus" ? "Player one" : "You",
    { cpu: "The machine", versus: "Player two", training: "Your partner", link: "The far end" }[mode]
  ] as const
  return h.div.class("setup").children(
    page(h, model, menu, 0, seats[0]),
    h.div.class("spine").children(
      h.h2(modes[mode].title),
      mode === "cpu"
        ? menu.dial("level", "Strength", levels[level], { now: level, most: 2 },
          h.span.class("grades").children(
            ...([0, 1, 2] as const).map(it => h.span.class(it === level && "chosen").children(levels[it]))
          ))
        : mode === "link" ? delayDial(menu, delay, " each way") : null,
      menu.button("begin", "Begin")?.class("begin"),
      menu.button("back", "Back")
    ),
    page(h, model, menu, 1, seats[1])
  )
}

/** The slider that slows the pretend network down. */
export function delayDial(menu: Drawer, delay: number, more = "") {
  const wait = Math.round(delay * 1000 / 60)
  const text = `${wait} milliseconds each way`
  return menu.dial("delay", "Delay", text, { now: delay, most: longestDelay }, `${wait} ms${more}`)
}

function page(h: H, { looks }: GameModel, menu: Drawer, seat: Look, who: string) {
  const look = looks[seat]
  const entry = entries[look]
  const [speed, strength, reach] = entry.traits
  const trait = (name: string, n: number) =>
    h.div(h.dt(name), h.dd.attr("aria-label", `${n} of 5`).children(
      ...Array.from({ length: 5 }, (_, i) => h.i.class(i < n && "full"))
    ))
  return menu.button("seat" + seat,
    h.span.class("leaf").key(entry.name).children(
      h.span.class("who").children(who),
      brushed(h, entry.kanji, "giant"),
      h.strong(entry.name),
      h.em(entry.epithet),
      h.span.class("text").children(entry.nature),
      h.span.class("text small").children(`${entry.body} Height ${entry.height} cm.`),
      h.dl(trait("Speed", speed), trait("Strength", strength), trait("Reach", reach))
    ),
    h.span.class("flip less").children(chevron(h)), h.span.class("flip more").children(chevron(h))
  )?.class("page", look === 0 ? "sagi" : "tetsu", seat === 0 ? "west" : "east")
    .attr("aria-label", `${who}: ${entry.name}, ${entry.epithet}. ${entry.nature}`)
}
