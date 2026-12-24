import { attackOf } from "../fight/bout.ts"
import { bodyBox, type Box, hitBox, hurtBoxes, shotBox } from "../fight/boxes.ts"
import { Bit } from "../fight/controls.ts"
import { bar, type DuelState } from "../fight/model.ts"
import { moves } from "../fight/moves.ts"
import { type Drill, frames } from "../game/drill.ts"
import { entries } from "./catalogue.ts"
import type { H } from "./ink.ts"
import { cap } from "./keys.ts"

/** From the plane of the fight to the picture, in fractions from its top left. */
export type Project = (x: number, y: number) => readonly [number, number] | undefined

/** What can be struck, what strikes, and what keeps two bodies apart, drawn over the fighters. */
export function boxLayer(h: H, m: DuelState, project: Project) {
  const draw = (kind: string, { h: tall, w, x, y }: Box) => {
    const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => {
      const at = project(x + i * w / 2, y + j * tall / 2)
      return at && `${(at[0] * 1000).toFixed(1)} ${(at[1] * 1000).toFixed(1)}`
    })
    return corners.includes(undefined) ? null : h.path.attrs({ class: kind, d: `M${corners.join("L")}Z` })
  }
  return h.svg.attrs({
    class: "boxes", viewBox: "0 0 1000 1000", preserveAspectRatio: "none", "aria-hidden": "true"
  }).children(
    ...m.fighters.flatMap(f => {
      const strike = hitBox(f)
      return [
        draw("body", bodyBox(f)), ...hurtBoxes(f).map(box => draw("hurt", box)), strike ? draw("hit", strike) : null
      ]
    }),
    ...m.shots.map(shot => draw("hit", shotBox(shot, m.fighters[shot.owner].look)))
  )
}

const signed = (n: number) => n > 0 ? `+${n}` : String(n)

/** The last move of the first seat as a ruler of ticks, and what the thumbs did to get it. */
export function framePanel(h: H, m: DuelState, { inputs, move }: Drill) {
  return h.aside.class("frames").attr("aria-label", "Frame data").children(
    move ? ruler(h, m, move) : h.p("Strike to see the frames of a move."), history(h, inputs)
  )
}

function ruler(h: H, m: DuelState, { id, look }: NonNullable<Drill["move"]>) {
  const move = moves[look][id]
  const { active, advantage, recovery, startup, total } = frames(move.startup, move.active, move.recovery, move.hitstun)
  const onBlock = move.blockstun - active - recovery
  const f = m.fighters[0]
  const now = attackOf(f) === id ? Math.min(total, f.frame) : undefined
  const after = move.launch ? "lifts" : move.fells ? "floors" : move.shot ? "by distance" : signed(advantage)
  const cell = (label: string, value: string, kind = "") => h.div.class(kind).children(h.dt(label), h.dd(value))
  return h.div.class("ruler").children(
    h.h3(entries[look].moves[id], h.small(move.cost > 0 ? `${move.cost / bar} bars` : `${move.damage} damage`)),
    h.div.class("ticks").attr("aria-hidden", "true").children(
      ...Array.from({ length: total }, (_, i) =>
        h.i.key(String(i)).class(
          i < startup ? "startup" : i < startup + active ? "active" : "recovery",
          now !== undefined && i <= now && "past"
        ))
    ),
    h.dl(
      cell("Startup", String(startup), "startup"), cell("Active", String(active), "active"),
      cell("Recovery", String(recovery), "recovery"), cell("On hit", after),
      cell("On guard", move.guard === "none" ? "never" : move.shot ? "by distance" : signed(onBlock))
    )
  )
}

const ways = [[Bit.Left, "←"], [Bit.Right, "→"], [Bit.Up, "↑"], [Bit.Down, "↓"]] as const
const acts = [
  [Bit.Light, "Light"], [Bit.Heavy, "Heavy"], [Bit.Special, "Special"], [Bit.Mend, "Mend"],
  [Bit.Grab, "Grab"], [Bit.Art, "Art"], [Bit.Dash, "Dash"]
] as const

function history(h: H, inputs: Drill["inputs"]) {
  return h.ol.class("history").attr("aria-label", "Inputs").children(
    ...inputs.map(({ held, ticks }, i) =>
      h.li.key(String(i)).children(
        h.b(ticks > 98 ? "99" : String(ticks)),
        ...ways.filter(([bit]) => held & bit).map(([, arrow]) => cap(h, arrow)),
        ...acts.filter(([bit]) => held & bit).map(([, name]) => h.span(name))
      )
    )
  )
}
