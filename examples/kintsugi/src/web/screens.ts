import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Duel } from "../fight/duel.ts"
import type { DuelState } from "../fight/model.ts"
import { gameLogic, type Services } from "../game/game.ts"
import { type GameModel, Menu, type Mode, pictures } from "../game/menu.ts"
import { TheatreLogic } from "../view/theatre.ts"
import type { World } from "../view/world.ts"
import { modes, nameOf } from "./catalogue.ts"
import { delayDial, setupScreen } from "./folio.ts"
import { duelScreen } from "./hud.ts"
import { brushed, type Drawer, type H, menuOf, wordmark } from "./ink.ts"
import { cap } from "./keys.ts"
import type { LinkStats } from "./lab.ts"
import { helpSheet, settingsSheet } from "./sheets.ts"

/**
 * Title, setup, pause, results and settings, over the duel that is always running underneath. `link` tells how the
 * pretend network is doing while a duel is played across it.
 */
export function screens(services: Services, world: World, link?: () => LinkStats | undefined) {
  const duel = duelScreen(world, link)
  // A page opened with ?picture=low ignores what was saved, which is how tests keep up without a GPU.
  const asked = new URLSearchParams(window.location.search).get("picture")
  const forced = pictures.find(picture => picture === asked)
  const theatre = Browser.scene(TheatreLogic).make({
    view: h => h.div.class("theatre").children(
      h.viewport(world.view, { label: "Two porcelain fighters on a mirror lake" })
    )
  })
  return Browser.scene(gameLogic(services)).make({
    uses: [Input.Bindings],
    view(h, m) {
      world.picture = forced ?? m.settings.picture
      const menu = menuOf(h, m)
      return h.main.attrs({ "data-screen": m.screen, "data-panel": m.panel ?? undefined })
        .class(!m.settings.flashes && "calm")
        .on("pointerdown", event => event.pointerType === "touch" && !m.touch ? Menu.Touch : undefined).children(
        h.children.theatre(theatre),
        h.children.duel(duel),
        m.panel === "help" ? helpSheet(h, m, menu, h.get(Input.Bindings)!)
          : m.panel === "settings" ? settingsSheet(h, m, menu)
          : screen(h, m, menu, h.get(Duel)),
        m.screen === "duel" ? trouble(h, h.links.duel?.status) : null
      )
    }
  })

  function screen(h: H, m: GameModel, menu: Drawer, fight: DuelState | undefined) {
    switch (m.screen) {
      case "title":
        return titleScreen(h, m, menu)
      case "setup":
        return setupScreen(h, m, menu)
      case "pause":
        return pauseSheet(h, m, menu)
      case "results":
        return fight ? resultsSheet(h, m, menu, fight) : null
      case "photo":
        return photoBar(h)
      case "duel":
        return null
      default:
        return m.screen satisfies never
    }
  }

  function photoBar(h: H) {
    const hint = (what: string, ...keys: readonly string[]) => h.span(...keys.map(key => cap(h, key)), what)
    return h.div.class("photo").children(
      h.strong("Photo mode"),
      hint("Look around", "Drag"), hint("Closer", "Wheel"), hint("Lens", "Z", "X"),
      world.exposed > 0 ? h.small(`${world.exposed} light paths a pixel`) : null,
      h.button.attr("type", "button").on("click", Menu.Photo).children(cap(h, "P"), "Done")
    )
  }
}

function titleScreen(h: H, m: GameModel, menu: Drawer) {
  const line = menu.now && menu.now in modes ? modes[menu.now as Mode].line
    : menu.now === "help" ? "The idea, the controls and every move." : "Sound, picture and comfort."
  return h.div.class("title").children(
    h.h1(wordmark(h)),
    h.p.class("gloss").children(h.em("kintsugi"), ", the art of mending broken pottery with gold"),
    brushed(h, "金継ぎ", "upright"),
    h.nav.attr("aria-label", "Main menu").children(
      ...(Object.keys(modes) as Mode[]).map(mode => menu.button(mode, h.span(modes[mode].title))),
      h.div.class("minor").children(
        menu.button("help", h.span("How to play")), menu.button("settings", h.span("Settings"))
      ),
      h.p.class("line").children(line)
    ),
    h.footer(
      m.wins > 0 ? h.span(`${m.wins} won${m.streak > 1 ? `, ${m.streak} in a row` : ""}`) : null,
      h.a.attrs({ href: "https://arcadekit.dev", target: "_blank", rel: "noopener" }).children("Made with Arcade Kit")
    )
  )
}

/** Why there is no duel to see, when it is played across a network. */
function trouble(h: H, status: "connecting" | "live" | "lost" | "desynced" | "rejected" | undefined) {
  if (status === undefined || status === "live") return null
  return h.p.class("trouble").attr("role", "status").children(
    status === "connecting" ? "Calling the far end…" : "The far end is gone. Press R to call again, or Escape to leave."
  )
}

function pauseSheet(h: H, m: GameModel, menu: Drawer) {
  const boxes = m.boxes ? "Shown" : "Hidden"
  return h.section.class("sheet pause").attrs({ role: "dialog", "aria-label": "Paused" }).children(
    h.h2("Paused"),
    h.p.class("small").children(modes[m.mode].title, m.mode === "link" ? ". The far end does not wait for you." : null),
    h.div.class("list").children(
      menu.button("resume", h.span("Resume")),
      menu.button("rematch", h.span(m.mode === "training" ? "Start over" : "Rematch")),
      menu.dial("boxes", "Boxes", boxes, { now: Number(m.boxes), most: 1 }, boxes),
      delayDial(menu, m.delay),
      menu.button("photo", h.span("Photo mode")),
      menu.button("help", h.span("How to play")),
      menu.button("settings", h.span("Settings")),
      menu.button("leave", h.span("Leave the lake"))
    )
  )
}

function resultsSheet(h: H, m: GameModel, menu: Drawer, fight: DuelState) {
  const names = m.looks.map(nameOf)
  const [a, b] = m.tally
  const [one, two] = fight.fighters
  const seconds = Math.round(fight.tick / 60)
  const row = (label: string, left: number | string, right: number | string) =>
    h.tr.key(label).children(h.td(String(left)), h.th.attr("scope", "row").children(label), h.td(String(right)))
  const lost = m.winner === 0 ? names[1] : names[0]
  const time = `${seconds < 60 ? "" : `${Math.floor(seconds / 60)} min `}${seconds % 60} s`
  return h.section.class("sheet results").attrs({ role: "dialog", "aria-label": "Result" }).children(
    h.header(
      brushed(h, m.winner === -1 ? "破" : "勝", "giant"),
      h.div(
        h.h2(m.winner === -1 ? "Both fall." : `${names[m.winner]} stands.`),
        h.p(m.winner === -1 ? `Nobody was left to pour the gold, after ${time}.`
          : `${lost} lies in pieces on the lake, after ${time}.`)
      )
    ),
    h.table(
      h.thead(h.tr(
        h.th.attr("scope", "col").children(names[0]!), h.th(), h.th.attr("scope", "col").children(names[1]!)
      )),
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
