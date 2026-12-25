import { Browser } from "arcadekit/browser"
import { fade, Game, gameLogic, Menu, roads, type GameState, type Services } from "../game/game.ts"
import { goal } from "../game/rival.ts"
import { Ride, type RideState } from "../ride/contract.ts"
import { sceneOf } from "../ride/moment.ts"
import { RideLogic } from "../ride/ride.ts"
import { courses } from "../road/courses.ts"
import { smooth } from "../road/road.ts"
import type { World } from "../world/world.ts"
import { clock, count, feet, hud, span, words } from "./hud.ts"
import { chart } from "./map.ts"

const charts = new Map(roads.map(road => [road, chart(courses[road])]))
type Choice = (typeof Menu)["Go" | "Again" | "Onward" | "Pause" | "Leave"]

/** Ticks a new ride takes to come out of the white. */
const dawn = 28

/** It fills before a ride opens, and clears over the first moments of the new one. */
function white({ next, screen }: GameState, ride: RideState | undefined) {
  if (next > 0 && next <= fade) return 1 - (next - 1) / fade
  if (ride) return 1 - smooth(0, dawn, ride.ticks)
  return screen === "start" ? 1 : 0
}

export function screen(services: Services, world: World) {
  const logic = gameLogic(services)
  const ride = world.renderer.scene(RideLogic).make({
    uses: [Game],
    view: (h, m) => h.ride("ride", sceneOf(h.lerp, m, courses[h.props.course], String(h.get(Game)?.ride?.id)))
  })
  // The canvas belongs to the game and not to the ride, so it stays when a ride gives way to the next.
  const picture = world.renderer.scene(logic).make({ size: [1920, 1080], view: h => h.children.ride(ride) })

  return Browser.scene(logic).make({
    view(h, m) {
      const riding = m.screen === "ride" || m.screen === "pause"
      const now = h.get(Ride)
      const best = m.records[m.road]
      const course = courses[m.road]
      const icon = (name: string) =>
        h.svg
          .attrs({ class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" })
          .children(h.use.attr("href", "#" + name))
      const item = (action: Choice, label: string, key: string, first = false) =>
        h.button
          .class(first ? "item first" : "item")
          .on("click", action)
          .children(h.span(label), key ? h.kbd(key) : null)
      const fact = (name: string, value: string, note = "", record = false) =>
        h.div.class(record ? "fact record" : "fact").children(h.dt(name), h.dd(value, note ? h.small(note) : null))

      function fullscreen() {
        // The browser only allows it inside the click itself, before the next tick.
        if (document.fullscreenElement) void document.exitFullscreen()
        else void document.documentElement.requestFullscreen().catch(() => {})
        return Menu.Fullscreen
      }

      function tools() {
        return h.nav.children(
          h.button
            .attrs({ "aria-label": m.muted ? "Sound on" : "Sound off", title: "Sound (M)" })
            .on("click", Menu.Sound)
            .children(icon(m.muted ? "silent" : "sound")),
          document.fullscreenEnabled
            ? h.button.attrs({ "aria-label": "Full screen" }).on("click", fullscreen).children(icon("expand"))
            : null,
          m.screen === "ride"
            ? h.button
                .attrs({ "aria-label": "Pause", title: "Pause (Esc)" })
                .on("click", Menu.Pause)
                .children(icon("pause"))
            : null
        )
      }

      function notice() {
        if (!m.notice || !riding) return null
        const { id, kind, points, left } = m.notice
        const { title, help, touch = help } = words[kind]
        const beginner = m.ride?.beginner
        return h.p
          .key("notice-" + id)
          .class(kind === "bend" ? "notice warning" : "notice")
          .attr("role", "status")
          .style({ opacity: Math.min(1, left / 18).toFixed(2) })
          .children(
            h.strong(title),
            points ? h.b("+" + count(points)) : null,
            beginner && help ? h.span.class("keys").children(help) : null,
            beginner && touch ? h.span.class("touch").children(touch) : null
          )
      }

      function loading() {
        return h.section.class("loading").children(
          h.div
            .class("sky")
            .attr("aria-hidden", "true")
            .children(h.i.style({ transform: `translateY(${100 * m.share}%)` })),
          h.h1("Last Light"),
          h.p
            .attrs({ role: "status" })
            .children(
              m.screen === "failed"
                ? "The picture could not start. This game needs WebGPU, so try it in a current Chrome, Edge or Safari."
                : `${course.title} ${Math.round(100 * m.share)}%`
            )
        )
      }

      function start() {
        const drawn = charts.get(m.road)!
        const [width, height] = drawn.box
        const at = now && drawn.spot(now.player.s, now.player.u)
        return h.section.class("start").children(
          h.header(h.h1("Last Light"), h.p("Race Remy to the bottom of the hill while the sun is still up.")),
          h.div
            .class("road")
            .children(
              h.svg
                .attrs({ class: "chart", viewBox: `-6 -6 ${width + 12} ${height + 12}`, "aria-hidden": "true" })
                .children(
                  h.path.attrs({ d: drawn.road }),
                  at && h.circle.attrs({ cx: at[0].toFixed(1), cy: at[1].toFixed(1), r: "3.4" })
                ),
              roads.length > 1
                ? h.div.class("roads").attrs({ role: "group", "aria-label": "Road" }).children(
                    ...roads.map(road =>
                      h.button
                        .key(road)
                        .attr("aria-pressed", road === m.road ? "true" : "false")
                        .on("click", Menu.Choose({ road }))
                        .children(courses[road].title)
                    )
                  )
                : h.h2(course.title),
              h.dl(
                fact("Down", feet(course.road.at(course.start).y - course.road.at(course.finish).y)),
                best ? fact("Your best", clock(best.time, 2)) : null,
                fact("Remy", clock(goal(m.road, best?.time ?? null), 2))
              )
            ),
          h.footer(
            h.p
              .class("keys")
              .children(
                h.span(h.kbd("A D"), " steer"),
                h.span(h.kbd("Space"), " slide"),
                h.span(h.kbd("W"), " tuck")
              ),
            h.p.class("touch").children("Thumbs left and right steer. The middle slides. Let go to tuck."),
            item(Menu.Go, "Start", "Enter", true)
          )
        )
      }

      function pause() {
        return h.section
          .class("pause")
          .attrs({ role: "dialog", "aria-label": "Paused" })
          .children(
            h.h2("Paused"),
            item(Menu.Pause, "Ride on", "Esc", true),
            item(Menu.Again, "Same ride again", "R"),
            item(Menu.Leave, roads.length > 1 ? "Roads" : "Leave", "")
          )
      }

      function end() {
        if (!m.result) return null
        const { time, points, parts, won, margin, topSpeed, closest, record } = m.result
        const sum = (name: string, worth: number) => h.div.key(name).children(h.dt(name), h.dd("+" + count(worth)))
        return h.section
          .class("end")
          .attrs({ role: "dialog", "aria-label": "The ride is over" })
          .children(
            h.h2(won ? "You were first" : "Remy was first"),
            h.p.class("margin").children(`by ${Math.max(0.01, margin).toFixed(2)} seconds`),
            h.dl(
              fact("Time", clock(time, 2), record ? "new best" : best ? "best " + clock(best.time, 2) : "", record),
              fact("Points", count(points), best && best.points > points ? "most " + count(best.points) : ""),
              fact("Top speed", Math.round(topSpeed * 2.237) + " mph"),
              closest === null ? null : fact("Closest car", span(closest))
            ),
            h.dl
              .class("parts")
              .children(
                sum("Slides", parts.slides),
                sum("Close calls", parts.passes),
                sum("Clock", parts.clock),
                sum("Remy", parts.rival)
              ),
            ...(won
              ? [item(Menu.Onward, "Next ride", "Enter", true), item(Menu.Again, "Same ride again", "R")]
              : [item(Menu.Again, "Same ride again", "Enter", true), item(Menu.Onward, "Another ride", "N")]),
            item(Menu.Pause, roads.length > 1 ? "Roads" : "Leave", "Esc")
          )
      }

      return h.main.attr("data-screen", m.screen).children(
        h.viewport(picture, { label: course.title + ". Steer with A and D, slide with Space, tuck with W." }),
        h.div.class("shade"),
        riding && !m.ride?.demo && now?.player.finished === null ? h.children.ride(hud) : null,
        notice(),
        m.ride === null ? loading() : null,
        h.div.class("white").style({ opacity: white(m, now).toFixed(3) }),
        m.screen === "start" && m.ride !== null ? start() : null,
        m.screen === "pause" ? pause() : null,
        m.screen === "end" ? end() : null,
        m.screen === "loading" || m.screen === "failed" ? null : tools()
      )
    }
  })
}
