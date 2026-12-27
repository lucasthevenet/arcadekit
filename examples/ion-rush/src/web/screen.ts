import { Node } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Browser } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { Effect, Option } from "effect"
import { IonRush } from "../game/game.ts"
import { Menu } from "../game/menu.ts"
import { laps } from "../race/course.ts"
import { grid } from "../race/rival.ts"
import { hud, outline, time } from "./hud.ts"

// The world and its controls share a single surface. The game owns the run,
// so a restart replaces the race without replacing the browser host.
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.gen(function* () {
    const game = yield* IonRush.add("Game")
    yield* UI.Html.add("Overlay", {}, overlay(game))
    return game
  })
}) {}

export const screen = Browser.surface(Screen, {
  size: "fill",
  label:
    "Ion Rush · Solstice Canyon. Hold W or Up Arrow to accelerate. Steer with A and D, brake with S and boost with Space."
})

function overlay(game: typeof IonRush.Service) {
  return Effect.fn(function* (h: Browser.HtmlHelper) {
    const now = yield* game.screen
    const muted = yield* game.muted
    const best = yield* game.best
    const record = yield* game.record
    const open = yield* game.controls
    const run = yield* game.run
    const race =
      run &&
      Option.getOrUndefined(
        yield* run.race.predicted(({ pilot, clock, place, rivals }) => Effect.all({ pilot, clock, place, rivals }))
      )
    const results = now === "results"
    const locked = now === "title" && !muted && (yield* Audio.stats).state === "locked"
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
        h.div
          .class("brand")
          .children(h.img.attrs({ src: "./arcadekit.svg", alt: "" }), h.div(h.small("Made with"), "Arcadekit")),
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
            h.div(h.strong("Solstice Canyon"), h.small(laps + " laps", h.i(), `${grid.length + 1} pilots`))
          ),
          h.div
            .class("best")
            .children(icon("cup"), h.div(h.small("Best time"), h.strong(best ? time(best) : "––:––.––")))
        )
      )
    }

    function toolbar() {
      return h.nav.attrs({ inert: open || now === "pause" ? "" : undefined }).children(
        // The first gesture unlocks WebAudio and removes the play button.
        // Keep the other buttons under the same finger through that change.
        locked
          ? h.button
              .key("listen")
              .attrs({ class: "listen", "aria-label": "Play music" })
              .children(icon("play"), h.span("Play music"))
          : null,
        now === "race"
          ? h.button
              .key("pause")
              .attrs({ "aria-label": "Pause", title: "Pause (Esc)" })
              .on("click", Menu.Pause)
              .children(icon("pause"))
          : null,
        h.button
          .key("sound")
          .attrs({ "aria-label": muted ? "Unmute" : "Mute", title: "Sound (M)" })
          .on("click", Menu.Sound)
          .children(icon(muted ? "muted" : "sound")),
        document.fullscreenEnabled
          ? h.button
              .key("fullscreen")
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
            .attrs({ class: "help", role: "dialog", "aria-label": "Controls" })
            .children(
              h.h2("Controls"),
              h.div
                .class("bindings")
                .children(
                  control("Accelerate", "Hold W   ·   ↑"),
                  control("Steer", "A / D   ·   ← / →"),
                  control("Brake", "S   ·   ↓"),
                  control("Boost", "Space"),
                  control("Pause", "Esc   ·   P"),
                  control("Restart", "R")
                ),
              h.div(
                h.p("Hold the throttle to boost. Cross blue pads for a burst of speed and a quarter charge."),
                h.p(
                  "Gamepad · Hold RT to accelerate. Steer with the left stick, brake with LT and boost with the bottom face button."
                ),
                h.p("Touch · Hold Accelerate while you steer. Tap Boost for a burst of speed.")
              ),
              button(Menu.Controls, "Back", "close", true)
            )
        )
    }

    function raceMenu() {
      if (!race || now === "race") return null
      if (results) {
        const fastest = Math.min(...race.pilot.splits)
        return h.div
          .class("finish")
          .children(
            h.section
              .attrs({ role: "dialog", "aria-label": "Race results" })
              .children(
                h.small.class("circuit").children("Solstice Canyon"),
                h.h2(race.place === 1 ? "Victory" : "Race complete"),
                h.div
                  .class("result")
                  .children(
                    h.div(
                      h.small("Position"),
                      h.strong(String(race.place)),
                      h.span(" / " + (race.rivals.length + 1))
                    ),
                    h.div(h.small(record ? "New best" : "Race time"), h.strong(time(race.clock)))
                  ),
                h.div
                  .class("times")
                  .children(
                    ...race.pilot.splits.map((split, i) =>
                      h.div
                        .class("row")
                        .children(
                          h.span("Lap " + (i + 1)),
                          split === fastest ? h.small("Fastest") : null,
                          h.strong(time(split))
                        )
                    )
                  ),
                h.div
                  .class("choices")
                  .children(button(Menu.Confirm, "Race again", "go", true), button(Menu.Leave, "Main menu"))
              )
          )
      }
      return h.div
        .class("veil")
        .children(
          h.section(
            h.small("Solstice Canyon"),
            h.h2("Paused"),
            button(Menu.Confirm, "Resume", "go", true),
            button(Menu.Restart, "Restart race"),
            button(Menu.Controls, "Controls", "pad"),
            button(Menu.Leave, "Main menu")
          )
        )
    }

    return h.main
      .attr("data-screen", now)
      .children(
        race && !results ? hud(h, race, now === "race") : null,
        now === "title" ? titleScreen() : null,
        toolbar(),
        open ? controls() : raceMenu()
      )
  })
}
