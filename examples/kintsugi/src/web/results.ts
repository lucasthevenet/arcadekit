import type { DuelState } from "../fight/model.ts"
import type { GameModel } from "../game/menu.ts"
import { nameOf, seats } from "./catalogue.ts"
import { brushed, type Drawer, type H } from "./ink.ts"

/** How a match ended, as a headline and a sentence. In a draw both may have fallen, or both may still stand. */
export function verdict({ looks, mode, winner }: Pick<GameModel, "looks" | "mode" | "winner">, ticks: number) {
  const seconds = Math.round(ticks / 60)
  const time = `${seconds < 60 ? "" : `${Math.floor(seconds / 60)} min `}${seconds % 60} s`
  if (winner === -1) return { title: "Neither gives way.", line: `The gold stays in the bowl, after ${time}.` }
  return {
    title: `${nameOf(mode, looks, winner)} stands.`,
    line: `${nameOf(mode, looks, winner === 0 ? 1 : 0)} lies in pieces on the lake, after ${time}.`
  }
}

export function resultsSheet(h: H, m: GameModel, menu: Drawer, fight: DuelState) {
  const { line, title } = verdict(m, fight.tick)
  const [a, b] = m.tally
  const [one, two] = fight.fighters
  const head = (seat: 0 | 1) =>
    h.th.attr("scope", "col").children(m.looks[0] === m.looks[1] ? seats[m.mode][seat] : nameOf(m.mode, m.looks, seat))
  const row = (label: string, left: number, right: number) =>
    h.tr.key(label).children(h.td(String(left)), h.th.attr("scope", "row").children(label), h.td(String(right)))
  return h.section.class("sheet results").attrs({ role: "dialog", "aria-label": "Result" }).children(
    h.header(brushed(h, m.winner === -1 ? "破" : "勝", "giant"), h.div(h.h2(title), h.p(line))),
    h.table(
      h.thead(h.tr(head(0), h.th(), head(1))),
      h.tbody(
        row("Rounds", one.wins, two.wins), row("Blows landed", a.hits, b.hits), row("Longest combo", a.combo, b.combo),
        row("Hardest combo", a.damage, b.damage), row("Parries", a.parries, b.parries),
        row("Throws", a.throws, b.throws), row("Times mended", a.mends, b.mends)
      )
    ),
    m.mode === "cpu" && m.streak > 1 ? h.p.class("small").children(`${m.streak} wins in a row`) : null,
    h.div.class("list").children(
      menu.button("rematch", h.span("Rematch")),
      menu.button("setup", h.span("Choose again")),
      menu.button("photo", h.span("Photo mode")),
      menu.button("leave", h.span("Title"))
    )
  )
}
