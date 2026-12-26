import { Browser } from "arcadekit/browser"
import { Effect } from "effect"
import { fade, LastLight } from "../game/game.ts"
import { Menu } from "../game/menu.ts"
import { hopeless, type Trouble } from "../game/platform.ts"
import { goal } from "../game/rival.ts"
import { Ride, type RideState } from "../ride/contract.ts"
import { sceneOf } from "../ride/moment.ts"
import { courseIds, courses, type CourseId } from "../road/courses.ts"
import { mix, smooth } from "../road/road.ts"
import type { World } from "../world/world.ts"
import { clock, count, feet, hud, span, words } from "./hud.ts"
import { chart } from "./map.ts"

const charts = new Map(courseIds.map(road => [road, chart(courses[road])]))
type Choice = (typeof Menu)["Go" | "Again" | "Onward" | "Pause" | "Leave"]

/** Ticks a new ride takes to come out of the white. */
const dawn = 28

/** It fills before a ride opens, and clears over the first moments of the new one. */
function white(next: number, now: RideState | undefined) {
  if (next > 0 && next <= fade) return 1 - (next - 1) / fade
  return now ? 1 - smooth(0, dawn, now.ticks) : 0
}

const troubles: Readonly<Record<Trouble, string>> = {
  browser: "This browser has no WebGPU, and the picture is drawn with it. Try a current Chrome, Edge or Safari.",
  address: "Browsers offer WebGPU only at a secure address. Open this page with https, or from localhost.",
  device:
    "This browser has WebGPU but could not start the graphics card. Close other tabs that draw in 3D, and see that " +
    "hardware acceleration is on in its settings.",
  connection: "Part of the game did not load. Check the connection and try again."
}

export function screen(world: World) {
  const moment = world.renderer.node(
    Ride,
    Effect.fnUntraced(function* (h, { state, course }) {
      const now = yield* state
      const before = h.between(ride => ride.state, then => then)
      return h.ride("ride", sceneOf(pick => mix(pick(before), pick(now), h.alpha), now, course))
    })
  )
  // The canvas belongs to the page and not to a ride, so it stays when one ride gives way to the next.
  const picture = world.renderer.node(
    LastLight,
    { size: "fill" },
    Effect.fnUntraced(function* (h, game) {
      const run = yield* game.run
      return run ? h.session(run.match, moment) : null
    })
  )

  return Browser.node(
    LastLight,
    Effect.fnUntraced(function* (h, game) {
      const at = yield* game.screen
      const run = yield* game.run
      const now = run && (yield* run.ride)
      const said = run && (yield* run.notice)
      const records = yield* game.records
      const result = yield* game.result
      const muted = yield* game.muted
      const eager = yield* game.eager
      const next = yield* game.next
      const picked = yield* game.roads.picked
      const ready = yield* game.roads.ready
      const share = yield* game.roads.share
      const trouble = yield* game.roads.trouble
      const riding = at === "ride" || at === "pause"
      const best = records[picked]
      const course = courses[picked]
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
            .attrs({ "aria-label": muted ? "Sound on" : "Sound off", title: "Sound (M)" })
            .on("click", Menu.Sound)
            .children(icon(muted ? "silent" : "sound")),
          document.fullscreenEnabled
            ? h.button.attrs({ "aria-label": "Full screen" }).on("click", fullscreen).children(icon("expand"))
            : null,
          at === "ride"
            ? h.button
                .attrs({ "aria-label": "Pause", title: "Pause (Esc)" })
                .on("click", Menu.Pause)
                .children(icon("pause"))
            : null
        )
      }

      function notice() {
        if (!said || !riding) return null
        const { id, kind, points, left } = said
        const { title, help, touch = help } = words[kind]
        const beginner = run?.beginner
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
          .children(h.div.children(h.i.style({ transform: `translateY(${100 * share}%)` })))
      }

      function road(id: CourseId) {
        const { title, start, finish, road } = courses[id]
        const { box: [width, height], road: path, spot } = charts.get(id)!
        const time = records[id]?.time ?? null
        const chosen = id === picked
        const done = !chosen ? 0 : id === ready ? 1 : share
        const place = id === run?.course && now ? spot(now.player.s, now.player.u) : null
        const line = (name: string, value: string) => h.span.children(h.small(name), value)
        return h.button
          .key(id)
          .attr("aria-pressed", chosen ? "true" : "false")
          .on("click", Menu.Choose({ road: id }))
          .children(
            h.svg
              .attrs({ class: "chart", viewBox: `-7 -7 ${width + 14} ${height + 14}`, "aria-hidden": "true" })
              .children(
                h.path.attrs({ class: "whole", d: path }),
                chosen
                  ? h.path.attrs({ class: "done", d: path, pathLength: "1", "stroke-dashoffset": (1 - done).toFixed(3) })
                  : null,
                place && h.circle.attrs({ cx: place[0].toFixed(1), cy: place[1].toFixed(1), r: "4.4" })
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
        const progress = picked === ready || trouble ? "" : Math.round(100 * share) + "%"
        return h.section.class("start").children(
          h.header(h.h1("Last Light"), h.p("Race Remy to the bottom of the hill while the sun is still up.")),
          h.div.class("roads").attrs({ role: "group", "aria-label": "Road" }).children(...courseIds.map(road)),
          h.footer(
            trouble
              ? h.p.class("trouble").attr("role", "alert").children(troubles[trouble])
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
            hopeless(trouble)
              ? null
              : item(Menu.Go, trouble ? "Try again" : eager ? "Get ready" : "Start", "Enter", true, progress)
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
        if (!result) return null
        const { time, points, parts, won, margin, topSpeed, closest, record } = result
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

      return h.main.attr("data-screen", at).children(
        h.viewport(picture, { label: course.title + ". Steer with A and D, slide with Space, tuck with W." }),
        !run ? dusk() : null,
        h.div.class("shade"),
        ...(riding && !run?.demo && now?.player.finished === null ? h.nodes(hud) : []),
        notice(),
        h.div.class("white").style({ opacity: white(next, now).toFixed(3) }),
        at === "start" ? start() : null,
        at === "pause" ? pause() : null,
        at === "end" ? end() : null,
        tools()
      )
    })
  )
}
