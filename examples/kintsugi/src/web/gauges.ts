import {
  bar, type DuelState, type Fighter, type Look, maxGold, maxHealth, roundsToWin, roundTicks
} from "../fight/model.ts"
import type { Mode } from "../game/menu.ts"
import { entries, numerals, ordinals, ownedName } from "./catalogue.ts"
import { brushed, type H } from "./ink.ts"
import { shards, slant, strip, veins } from "./shards.ts"

/** Ticks a finished combo stays readable. */
const lingering = 45
const three = [0, 1, 2] as const

/** The health of one seat. It empties from the outer end, so what is left always meets at the clock. */
function porcelain(h: H, f: Fighter, seat: Look) {
  const { width, height } = strip
  // The whole of a combo stays marked until it is over, and then drops at once.
  const ghost = f.health + (f.combo > 0 && f.calm < 12 ? f.comboDamage : 0)
  const saved = f.health + f.fracture
  return h.svg.attrs({
    class: f.look === 0 ? "porcelain" : "porcelain lacquer", viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: "none", "aria-hidden": "true"
  }).children(
    h.path.attrs({ class: "bed", d: `M${-slant} 0H${width}V${height}H${slant}Z` }),
    h.g.attrs({ class: "ghost", style: `transform:scaleX(${(ghost / maxHealth).toFixed(3)})` }).children(
      h.path.attr("d", `M${-slant} 0H${width}V${height}H${slant}Z`)
    ),
    ...shards[seat].map(({ d, fall, holds }, i) => {
      const at = f.health > holds ? "" : saved > holds ? "open" : "gone"
      return h.path.key(String(i))
        .attrs({ class: at, d, style: fall, ...(at !== "open" && { fill: `url(#glaze${f.look})` }) })
    }),
    ...veins.slice(0, f.seams).map((d, i) =>
      h.g.key("vein" + i).attr("class", "vein").children(h.path.attr("d", d), h.path.attr("d", d))
    )
  )
}

export function side(h: H, f: Fighter, seat: Look, mode: Mode) {
  const { kanji, name } = entries[f.look]
  return h.div.class("side", seat === 0 ? "west" : "east").children(
    h.div.class("strip")
      .attrs({
        role: "meter", "aria-label": `${ownedName(mode, seat, f.look)}, health`,
        "aria-valuemin": "0", "aria-valuemax": `${maxHealth}`, "aria-valuenow": `${f.health}`
      })
      .children(porcelain(h, f, seat)),
    h.div.class("plate").children(
      brushed(h, kanji), h.strong(name),
      mode === "training" ? null : h.span.class("wins").attr("aria-label", `${f.wins} rounds won`).children(
        ...Array.from({ length: roundsToWin }, (_, i) => h.i.key(String(i)).class(i < f.wins && "won"))
      )
    )
  )
}

/** Three bars of gold leaf in the bottom corner. One pays for a mend, and all of them for the Art. */
export function hoard(h: H, f: Fighter, seat: Look, mode: Mode) {
  const full = Math.floor(f.gold / bar)
  return h.div.class("hoard", seat === 0 ? "west" : "east", f.gold === maxGold && "brim")
    .attrs({
      role: "meter", "aria-label": `${ownedName(mode, seat, f.look)}, gold`,
      "aria-valuemin": "0", "aria-valuemax": `${maxGold}`, "aria-valuenow": `${f.gold}`
    })
    .children(
      ...three.map(i => h.span.key(String(i)).class("bar", i < full && "full").children(
        h.i.style({ transform: `scaleX(${Math.max(0, Math.min(1, f.gold / bar - i)).toFixed(2)})` })
      )),
      h.b(f.gold === maxGold ? "Art" : full > 0 ? "Mend" : "")
    )
}

/** The slip of paper between the two strips. */
export function clock(h: H, m: DuelState, training: boolean) {
  const seconds = Math.ceil(m.clock / 60)
  const late = seconds <= 10 && m.phase === "fight"
  const spoken = training ? "Training" : `Round ${ordinals[m.round - 1] ?? m.round}, ${seconds} seconds`
  const shown = String(m.clock === roundTicks ? 90 : seconds).padStart(2, "0")
  return h.div.class("clock", late && "late").attrs({ role: "timer", "aria-label": spoken })
    .children(
      brushed(h, training ? "継" : numerals[m.round - 1] ?? ""),
      training ? h.small("Training") : h.strong.key(late ? String(seconds) : "calm").children(shown)
    )
}

/** How many blows, and what they cost. It stands on the side of whoever struck them. */
export function combo(h: H, rival: Fighter, seat: Look) {
  if (rival.combo < 2 || rival.calm > lingering) return null
  const leaving = rival.calm > lingering - 12 && "leaving"
  return h.div.key("combo" + seat).class("combo", seat === 0 ? "west" : "east", leaving).children(
    h.strong.key(String(rival.combo)).children(String(rival.combo)),
    h.span(h.b("hits"), h.small(`${rival.comboDamage} damage`))
  )
}
