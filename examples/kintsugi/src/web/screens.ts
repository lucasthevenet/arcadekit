import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Duel } from "../fight/duel.ts"
import type { DuelState } from "../fight/model.ts"
import { gameLogic, type Services } from "../game/game.ts"
import { type GameModel, Menu, type Mode, pictures } from "../game/menu.ts"
import { TheatreLogic } from "../game/theatre.ts"
import type { World } from "../view/world.ts"
import { modes } from "./catalogue.ts"
import { delayDial, setupScreen } from "./folio.ts"
import { duelScreen } from "./hud.ts"
import { brushed, type Drawer, type H, menuOf, wordmark } from "./ink.ts"
import { cap } from "./keys.ts"
import type { LinkStats } from "./lab.ts"
import { resultsSheet } from "./results.ts"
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
        .on("pointerdown", event => event.pointerType === "touch" && !m.touch ? Menu.Touch : undefined)
        .on("pointermove", event => event.pointerType === "mouse" && m.touch ? Menu.Mouse : undefined).children(
        h.children.theatre(theatre),
        h.children.duel(duel),
        m.panel === "help" ? helpSheet(h, m, menu, h.get(Input.Bindings)!)
          : m.panel === "settings" ? settingsSheet(h, m, menu)
          : screen(h, m, menu, h.get(Duel), truce(m, h.links.duel?.paused?.left)),
        m.screen === "duel" ? trouble(h, h.links.duel?.status) : null
      )
    }
  })

  function screen(h: H, m: GameModel, menu: Drawer, fight: DuelState | undefined, waits: string | undefined) {
    switch (m.screen) {
      case "title":
        return titleScreen(h, m, menu)
      case "setup":
        return setupScreen(h, m, menu)
      case "pause":
        return pauseSheet(h, m, menu, waits)
      case "results":
        return fight ? resultsSheet(h, m, menu, fight) : null
      case "photo":
        return photoBar(h, waits)
      case "duel":
        return null
      default:
        return m.screen satisfies never
    }
  }

  function photoBar(h: H, waits: string | undefined) {
    const hint = (what: string, ...keys: readonly string[]) => h.span(...keys.map(key => cap(h, key)), what)
    return h.div.class("photo").children(
      h.strong("Photo mode"),
      hint("Look around", "Drag"), hint("Closer", "Wheel"), hint("Lens", "Z", "X"),
      waits ? h.span(waits) : null,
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
    status === "connecting" ? "Calling the far end…" : "The far end is gone. Press R to call again.",
    // The pause button of a thumb belongs to a duel, and there is none.
    h.button.attr("type", "button").on("click", Menu.Back).children("Menu")
  )
}

/** Whether a match across a network stands still, and for how many seconds more. Nobody can stop it for good. */
function truce(m: GameModel, left: number | undefined) {
  if (m.mode !== "link" || m.screen === "photo" && m.behind === "results") return undefined
  return left === undefined ? "The match goes on." : `The far end waits, ${left} s left.`
}

function pauseSheet(h: H, m: GameModel, menu: Drawer, waits: string | undefined) {
  const boxes = m.boxes ? "Shown" : "Hidden"
  return h.section.class("sheet pause").attrs({ role: "dialog", "aria-label": "Paused" }).children(
    h.h2("Paused"),
    h.p.class("small").children(modes[m.mode].title, waits ? ". " + waits : null),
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
