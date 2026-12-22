/**
 * The whole page, drawn from the dive. One view holds the reef, the gauges and the upgrades, because every control
 * sends a message to the local scene, which forwards it to the reef session below.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import {
  Again, air, blocked, canExtend, capacity, Diver, DiveLogic, Keys, Learn, nothing, Reassign, ReefRunner,
  Swim, tiles, vault, width, won
} from "./progression.ts"

const labels = { Fins: "Move diagonally", Tank: "+4 air per rank", Magnet: "Pull in nearby pearls" }

export const DiveView = Screen.scene(DiveLogic).make({
  view: (h, seen) => {
    const m = h.get(ReefRunner) ?? nothing
    const view = Diver.view(m.diver)
    const unlocked = Diver.unlocked(m.diver, "Vault")
    const done = won(m)
    const stranded = air(m) === 0
    const left = new Set(m.remaining)
    const icon = (name: string) =>
      h.svg.attrs({ "aria-hidden": "true", class: "art " + name }).children(h.use.attr("href", "#art-" + name))
    const loop = h.svg.attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "2.4",
      "aria-hidden": "true"
    }).children(h.path.attr("d", "M4 5V11H10M4 11A8 8 0 1 1 6 18"))
    const hint = !m.moves ? "Tap a glowing tile to move. Each move uses 1 air."
      : unlocked ? "Reach the golden vault before your air runs out."
      : "Collect pearls to level up and earn upgrade points."
    const notice = done ? "Dive complete! Try reaching the vault in fewer moves."
      : stranded
      ? canExtend(m) ? "Out of air. Put more points into Tank to keep going."
      : "Out of air! Restart to try a new route."
      : seen.note === "" ? hint
      : seen.note
    /** One labelled bar: the heading, the reading beside it, and how full it is. */
    const gauge = (
      title: string, heading: string | undefined, reading: string, id: string, fill: string, portion: number,
      low: boolean
    ) =>
      h.div.class("gauge").children(
        h.div(
          heading === undefined ? h.strong(title) : h.strong.attr("id", heading).children(title),
          h.span.attr("id", id).children(reading)
        ),
        h.div.class("meter").children(h.i.attr("id", fill).class(low && "low").style({ width: portion * 100 + "%" }))
      )
    return h.main(
      h.header(
        h.div.class("brand").children(icon("gold"), h.h1("Reef ", h.span("Runner"))),
        h.button.attrs({ id: "reset", "aria-label": "Restart dive", title: "Restart (R)" })
          .on("click", new Again()).children(loop, h.span("Restart"))
      ),
      h.div.class("game").children(
        h.section.attr("aria-label", "Dive").class("water").children(
          h.div.class("gauges").children(
            gauge(
              "Level " + view.level, "level", m.diver.xp + " / " + Diver.maxXp + " XP", "xp", "xpFill",
              m.diver.xp / Diver.maxXp, false
            ),
            gauge(
              "Air", undefined, air(m) + " / " + capacity(m), "air", "airFill", air(m) / capacity(m), air(m) <= 3
            )
          ),
          h.div.class("sea").children(
            h.svg.attrs({
              class: "ocean", viewBox: "0 0 700 500", "aria-hidden": "true", preserveAspectRatio: "none"
            }).children(h.use.attr("href", "#art-ocean")),
            h.div.class("grid").children(
              ...tiles.map((tile, i) => {
                const here = i === m.position
                const pearl = left.has(i)
                const what = here ? "Submarine"
                  : tile === "#" ? "Coral"
                  : i === vault ? unlocked ? "Open vault" : "Locked vault"
                  : pearl ? tile === "G" ? "Golden pearl, 30 XP" : "Pearl, 10 XP"
                  : "Open water"
                return h.button.attrs({
                  id: "cell-" + i,
                  "aria-label": what + ", row " + (1 + Math.floor(i / width)) + ", column " + (1 + i % width)
                })
                  .class("cell", here && "here", !pearl && tile !== "V" && tile !== "#" && "empty", i === vault && unlocked && "unlocked")
                  .disabled(!!blocked(m, i))
                  .on("click", new Swim({ to: i }))
                  .children(
                    tile === "P" ? icon("pearl")
                      : tile === "G" ? icon("gold")
                      : tile === "#" ? icon("rock")
                      : i === vault ? [icon("lock"), icon("vault")]
                      : []
                  )
              }),
              h.div.attr("id", "diver").style({
                transform: `translate(${m.position % width * 100}%,${Math.floor(m.position / width) * 100}%)`
              }).children(icon("sub"))
            ),
            h.section.attrs({ id: "victory", "aria-label": "Vault opened", hidden: done ? undefined : "" }).children(
              h.div(
                icon("vault"),
                h.h2("Vault opened!"),
                h.p.attr("id", "score").children(m.moves + " moves · " + air(m) + " air left"),
                h.button.attr("id", "again").on("click", new Again()).children("Dive again")
              )
            )
          ),
          h.div.class("message").attr("role", "status").children(
            h.span.attr("id", "notice").class(stranded && !done && "warn").children(notice)
          )
        ),
        h.aside(
          h.div.class("heading").children(
            h.h2("Upgrades"),
            h.span.class("balance").children(
              icon("point"),
              h.span.attr("id", "points").children(view.points + (view.points === 1 ? " point" : " points"))
            )
          ),
          h.div.class("skills").children(
            ...Diver.skills.map((skill, i) => {
              const { rank, failure, cost, ready } = Diver.status(m.diver, skill)
              const price = cost === 1 ? "1 point" : cost + " points"
              return h.button.attrs({ id: skill, "aria-keyshortcuts": String(i + 1) })
                .class(
                  "skill",
                  rank > 0 && "owned",
                  cost === null && "max",
                  (failure?._tag === "LevelRequired" || failure?._tag === "Prerequisite") && "needs"
                )
                .disabled(!ready || done)
                .on("click", new Learn({ skill }))
                .children(
                  icon(skill),
                  h.span.class("details").children(
                    h.strong(
                      skill,
                      h.span.class("ranks").children(
                        ...Diver.get(skill).costs.map((_, at) => h.i.class(at < rank && "filled"))
                      )
                    ),
                    h.span.class("desc").children(labels[skill]),
                    h.span.class("price").children(
                      icon("point"),
                      h.span.attr("id", skill + "Cost").children(
                        cost === null ? "Max rank"
                          : failure?._tag === "LevelRequired" ? "Level " + failure.level + " required"
                          : failure?._tag === "Prerequisite" ? "Needs " + failure.requires
                          : ready && !done ? "Spend " + price
                          : price
                      )
                    )
                  )
                )
            })
          ),
          h.button.attr("id", "respec").disabled(!view.spent || done).on("click", new Reassign())
            .children(loop, "Reassign points"),
          h.div.class("goal").children(
            icon(unlocked ? "vault" : "lock"),
            h.span.attr("id", "goal").children(
              done ? "Treasure recovered!"
                : unlocked ? "Vault unlocked! Swim to the chest."
                : "Open the vault at level 5. " + view.remaining + " XP to level " + (view.level + 1) + "."
            )
          )
        )
      ),
      h.footer(
        h.span.class("legend").children(icon("pearl"), " 10 XP ", icon("gold"), " 30 XP"),
        h.span.class("controls").children(
          h.kbd("↑"), h.kbd("←"), h.kbd("↓"), h.kbd("→"), " Move ", h.kbd("1"), "–", h.kbd("3"), " Upgrade"
        )
      )
    )
  }
})

const bindings = Layer.provide(Actions.layerBindings({ key: "progression" }), KeyValueStore.layerMemory)

/** Mount the page and run it until the tab goes away. */
export const start = () => {
  const screen = Screen.run(DiveView, document.getElementById("game")!, { actions: [Keys] })
  const fiber = Effect.runFork(Effect.scoped(Effect.provide(screen, bindings)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
}
