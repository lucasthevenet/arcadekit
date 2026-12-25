import { Browser } from "arcadekit/browser"
import { fade, gameLogic, hopeless, Menu, type GameState, type Services, type Trouble } from "../game/game.ts"
import { goal } from "../game/rival.ts"
import { Ride, type RideState } from "../ride/contract.ts"
import { sceneOf } from "../ride/moment.ts"
import { courseIds, courses, type CourseId } from "../road/courses.ts"
import { smooth } from "../road/road.ts"
import type { World } from "../world/world.ts"
import { clock, count, feet, hud, span, words } from "./hud.ts"
import { chart } from "./map.ts"

const charts = new Map(courseIds.map(road => [road, chart(courses[road])]))
type Choice = (typeof Menu)["Go" | "Again" | "Onward" | "Pause" | "Leave"]

/** Ticks a new ride takes to come out of the white. */
const dawn = 28

/** It fills before a ride opens, and clears over the first moments of the new one. */
function white({ next, ride }: GameState, now: RideState | undefined) {
  if (next > 0 && next <= fade) return 1 - (next - 1) / fade
  if (now) return 1 - smooth(0, dawn, now.ticks)
  return ride === null ? 0 : 1
}

const troubles: Readonly<Record<Trouble, string>> = {
  browser: "This browser has no WebGPU, and the picture is drawn with it. Try a current Chrome, Edge or Safari.",
  address: "Browsers offer WebGPU only at a secure address. Open this page with https, or from localhost.",
  device:
    "This browser has WebGPU but could not start the graphics card. Close other tabs that draw in 3D, and see that " +
    "hardware acceleration is on in its settings.",
  connection: "Part of the game did not load. Check the connection and try again."
}

export function screen(services: Services, world: World) {
  const logic = gameLogic(services)
  // The canvas belongs to the game and not to a ride, so it stays when one ride gives way to the next.
  const picture = world.renderer.scene(logic).make({
    size: "fill",
    view(h, m) {
      const ride = h.get(Ride)
      if (!ride || !m.ride) return null
      return h.ride("ride", sceneOf(read => h.lerp(Ride, read)!, ride, courses[m.ride.road], String(m.ride.id)))
    }
  })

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
      const item = (action: Choice, label: string, key: string, first = false, note = "") =>
        h.button
          .class(first ? "item first" : "item")
          .on("click", action)
          .children(h.span(label), note ? h.small(note) : key ? h.kbd(key) : null)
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

      /** The sun goes down over a road that is still being made, until there is a picture of it. */
      function dusk() {
        return h.div
          .class("dusk")
          .attr("aria-hidden", "true")
          .children(h.div.children(h.i.style({ transform: `translateY(${100 * m.share}%)` })))
      }

      function road(id: CourseId) {
        const { title, start, finish, road } = courses[id]
        const { box: [width, height], road: path, spot } = charts.get(id)!
        const time = m.records[id]?.time ?? null
        const picked = id === m.road
        const done = !picked ? 0 : id === m.ready ? 1 : m.share
        const at = id === m.ride?.road && now ? spot(now.player.s, now.player.u) : null
        const line = (name: string, value: string) => h.span.children(h.small(name), value)
        return h.button
          .key(id)
          .attr("aria-pressed", picked ? "true" : "false")
          .on("click", Menu.Choose({ road: id }))
          .children(
            h.svg
              .attrs({ class: "chart", viewBox: `-7 -7 ${width + 14} ${height + 14}`, "aria-hidden": "true" })
              .children(
                h.path.attrs({ class: "whole", d: path }),
                picked
                  ? h.path.attrs({ class: "done", d: path, pathLength: "1", "stroke-dashoffset": (1 - done).toFixed(3) })
                  : null,
                at && h.circle.attrs({ cx: at[0].toFixed(1), cy: at[1].toFixed(1), r: "4.4" })
              ),
            h.strong(title),
            h.span.class("size").children(
              `${feet(finish - start)}, ${feet(road.at(start).y - road.at(finish).y)} down`
            ),
            h.span
              .class("best")
              .children(line("You", time === null ? "no time yet" : clock(time, 2)), line("Remy", clock(goal(id, time), 2)))
          )
      }

      function start() {
        const share = m.road === m.ready || m.trouble ? "" : Math.round(100 * m.share) + "%"
        return h.section.class("start").children(
          h.header(h.h1("Last Light"), h.p("Race Remy to the bottom of the hill while the sun is still up.")),
          h.div.class("roads").attrs({ role: "group", "aria-label": "Road" }).children(...courseIds.map(road)),
          h.footer(
            m.trouble
              ? h.p.class("trouble").attr("role", "alert").children(troubles[m.trouble])
              : [
                  h.p
                    .class("keys")
                    .children(
                      h.span(h.kbd("A D"), " steer"),
                      h.span(h.kbd("Space"), " slide"),
                      h.span(h.kbd("W"), " tuck")
                    ),
                  h.p.class("touch").children("Thumbs left and right steer. The middle slides. Let go to tuck.")
                ],
            hopeless(m.trouble)
              ? null
              : item(Menu.Go, m.trouble ? "Try again" : m.eager ? "Get ready" : "Start", "Enter", true, share)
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
            item(Menu.Leave, "Roads", "")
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
            h.p.class("margin").children(`by ${Math.max(0.01, margin).toFixed(2)} seconds on ${course.title}`),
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
            item(Menu.Pause, "Roads", "Esc")
          )
      }

      return h.main.attr("data-screen", m.screen).children(
        h.viewport(picture, { label: course.title + ". Steer with A and D, slide with Space, tuck with W." }),
        m.ride === null ? dusk() : null,
        h.div.class("shade"),
        riding && !m.ride?.demo && now?.player.finished === null ? h.children.ride(hud) : null,
        notice(),
        h.div.class("white").style({ opacity: white(m, now).toFixed(3) }),
        m.screen === "start" ? start() : null,
        m.screen === "pause" ? pause() : null,
        m.screen === "end" ? end() : null,
        tools()
      )
    }
  })
}
