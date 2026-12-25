import { Browser } from "arcadekit/browser"
import { Effect, Option } from "effect"
import { IonRush, Menu } from "../game/game.ts"
import { Run } from "../game/run.ts"
import { laps } from "../race/course.ts"
import type { createWorld } from "../world/view.ts"
import { outline, raceScreen, time } from "./hud.ts"

export function screen(world: ReturnType<typeof createWorld>) {
  const racing = raceScreen(world)
  const running = Browser.node(Run, (h, { race }) => h.div.class("run").children(h.session(race, racing)))
  return Browser.node(
    IonRush,
    Effect.fnUntraced(function* (h, game) {
      const now = yield* game.screen
      const muted = yield* game.muted
      const best = yield* game.best
      const record = yield* game.record
      const open = yield* game.controls
      const run = yield* game.run
      const race = run && Option.getOrUndefined(
        yield* run.race.predicted(({ pilot, clock, place, rivals }) => Effect.all({ pilot, clock, place, rivals }))
      )
      const results = now === "results"
      const icon = (name: string) =>
        h.svg.attrs({ class: "icon", "aria-hidden": "true" }).children(h.use.attr("href", "#" + name))
      const button = (action: (typeof Menu)[keyof typeof Menu], label: string, glyph = "", primary = false) =>
        h.button
          .class(primary ? "action primary" : "action")
          .on("click", action)
          .children(h.span(label), glyph ? icon(glyph) : null)
      const control = (name: string, keys: string) => h.div.class("row").children(h.span(name), h.strong(keys))

      function fullscreen() {
        // Fullscreen must be requested in the user gesture, before the next tick.
        if (document.fullscreenElement) void document.exitFullscreen()
        else void document.documentElement.requestFullscreen().catch(() => {})
        return Menu.Fullscreen
      }

      function titleScreen() {
        return h.div.attrs({ class: "title", inert: open ? "" : undefined }).children(
          h.div.class("brand").children(
            h.img.attrs({ src: "./arcadekit.svg", alt: "" }),
            h.div(h.small("Made with"), "Arcadekit")
          ),
          h.div
            .class("menu")
            .children(
              h.h1(h.img.attrs({ src: "./ion-rush.svg", alt: "Ion Rush" })),
              button(Menu.Confirm, "Start race", "go", true),
              button(Menu.Controls, "Controls", "pad")
            ),
          h.footer(
            h.div.class("course").children(
              h.svg.attrs({ viewBox: "0 0 188 168", "aria-hidden": "true" }).children(
                h.polygon.attrs({
                  points: outline,
                  stroke: "currentColor",
                  "stroke-width": "10",
                  fill: "none",
                  "stroke-linejoin": "round"
                })
              ),
              h.div(h.strong("Solstice Canyon"), h.small(laps + " laps", h.i(), "6 pilots"))
            ),
            h.div
              .class("best")
              .children(icon("cup"), h.div(h.small("Best time"), h.strong(best ? time(best) : "––:––.––")))
          )
        )
      }

      function toolbar() {
        return h.nav.attrs({ inert: open || results || now === "pause" ? "" : undefined }).children(
          now === "race"
            ? h.button
                .attrs({ "aria-label": "Pause", title: "Pause (Esc)" })
                .on("click", Menu.Pause)
                .children(icon("pause"))
            : null,
          h.button
            .attrs({ "aria-label": muted ? "Unmute" : "Mute", title: "Sound (M)" })
            .on("click", Menu.Sound)
            .children(icon(muted ? "muted" : "sound")),
          document.fullscreenEnabled
            ? h.button
                .attrs({ "aria-label": "Toggle fullscreen", title: "Fullscreen" })
                .on("click", fullscreen)
                .children(icon("expand"))
            : null
        )
      }

      function controls() {
        return h.div
          .class("veil")
          .children(
            h.section
              .attrs({ role: "dialog", "aria-label": "Controls" })
              .children(
                h.h2("Controls"),
                h.p(
                  "Throttle is automatic. Steer into bends and cross the blue pads to gain speed and recharge your boost."
                ),
                control("Steer", "A / D   ·   ← / →"),
                control("Brake", "S   ·   ↓"),
                control("Boost", "Space"),
                control("Pause", "Esc   ·   P"),
                control("Restart", "R"),
                h.p(
                  "Gamepad · Left stick to steer, LT to brake, bottom face button to boost. On touchscreens, hold the controls along the bottom."
                ),
                button(Menu.Controls, "Back", "close", true)
              )
          )
      }

      function raceMenu() {
        if (!race || now === "race") return null
        return h.div
          .class("veil")
          .children(
            h.section(
              h.small("Solstice Canyon"),
              h.h2(results ? (race.place === 1 ? "Victory" : "Race complete") : "Paused"),
              results
                ? h.div
                    .class("times")
                    .children(
                      control("Position", race.place + " / " + (race.rivals.length + 1)),
                      ...race.pilot.splits.map((split, i) => control("Lap " + (i + 1), time(split))),
                      control(record ? "New best" : "Race time", time(race.clock))
                    )
                : null,
              button(Menu.Confirm, results ? "Race again" : "Resume", "go", true),
              results ? null : button(Menu.Restart, "Restart race"),
              results ? null : button(Menu.Controls, "Controls", "pad"),
              button(Menu.Leave, "Main menu")
            )
          )
      }

      return h.main
        .attr("data-screen", now)
        .children(
          ...h.nodes(running),
          now === "title" ? titleScreen() : null,
          toolbar(),
          open ? controls() : raceMenu()
        )
    })
  )
}
