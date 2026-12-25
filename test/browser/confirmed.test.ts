/** A session that predicts on a real page: what each view paints, before and after the room corrects a guess. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Scene, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const Pad = Input.actions("Arena", { Grab: Input.button(), Jump: Input.button([Input.key("KeyJ")]) })
const Page = Input.actions("Page", { Board: Input.button() })

/** One coin, which belongs to the first member who grabs it. */
const Arena = Scene.simulation({
  name: "Arena", input: Pad, model: Schema.Struct({ owner: Schema.String, jumps: Schema.Int }), shares: ({ model }) => model
})
const ArenaLogic = Arena.logic({
  init: () => ({ owner: "nobody", jumps: 0 }),
  on: {
    Grab: $ => $.evolve({ owner: owner => owner === "nobody" ? $.player : owner }),
    Jump: $ => $.evolve({ jumps: n => n + 1 })
  }
})
const match = Session.online(ArenaLogic, { room: "room", seats: 2 })

const Banner = Scene.local({ name: "Banner", key: Schema.String })
const BannerView = Browser.scene(Banner.logic({})).make({ view: h => h.p.attr("class", "banner").children(`${h.key} wins`) })

const Coin = Canvas.scene(ArenaLogic).make({
  size: [20, 20], view: (h, { owner }) => h.rect("coin", { x: 0, y: 0, width: 20, height: 20, fill: owner === "nobody" ? "gold" : "gray" })
})
const Board = Browser.scene(ArenaLogic).make({
  view: (h, { owner, jumps }) => h.section(
    h.viewport(Coin, { label: "A coin" }),
    h.p.attr("id", "seen").children(`${owner}, ${jumps} jumps`),
    h.p.attr("id", "agreed").children(h.confirmed.model?.owner ?? "nobody"),
    h.button.attr("id", "grab").on("click", Pad.Grab).children("Grab"),
    owner !== "nobody" && h.place(BannerView, { key: owner })
  )
})
const Lobby = Scene.local({ name: "Lobby", input: Page, model: Schema.Struct({ board: Schema.Boolean }) })
const LobbyLogic = Lobby.logic({
  uses: [Scene.optional(Arena)],
  init: () => ({ board: true }),
  children: () => ({ match }),
  on: { Board: $ => $.evolve({ board: shown => !shown }) }
})
const LobbyView = Browser.scene(LobbyLogic).make({
  view: (h, { board }) => h.main(
    h.p.attr("id", "score").children(h.get(Arena)?.owner ?? "nobody"),
    h.p.attr("id", "guess").children(h.predicted.get(Arena)?.owner ?? "nobody"),
    h.button.attr("id", "board").on("click", Page.Board).children("Board"),
    board && h.children.match(Board)
  )
})

const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

/**
 * The page as member "0" of a room whose authority, the rival, moves while `beat` is true. The room runs a tick once the
 * page has sent two later ones, so the page is ahead of it on a slow machine too. It stands still from the moment the
 * page grabs the coin, so a test can look at the guess before the room answers it.
 */
const open = Effect.gen(function*() {
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    const made = document.createElement("div")
    document.body.append(made)
    return made
  }), made => Effect.sync(() => made.remove()))
  const room: { host?: SessionHost.Host; beat: boolean; rival: Input.Frame; joined: number; sent: number; grabbed: number } =
    { beat: true, rival: Input.neutral, joined: 0, sent: 0, grabbed: 0 }
  const joining = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () => Effect.gen(function*() {
      room.joined++
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      const host = yield* SessionHost.host(match, { match: "room", signature: "test", authority: "1" }) as
        Effect.Effect<SessionHost.Host, never, never>
      yield* host.serve("0", there)
      room.host = host
      const send: typeof here.send = packet => {
        room.sent = (JSON.parse(packet) as { readonly tick: number }).tick
        if (packet.includes(`"${Pad.Grab.id}":{"held":false,"pressed":true}`)) {
          room.beat = false
          room.grabbed = room.sent
        }
        return here.send(packet)
      }
      return { connection: { ...here, send }, member: "0", signature: "test" }
    })
  }))
  yield* Effect.forkScoped(Browser.run(LobbyView, element, { actions: [Pad, Page] }).pipe(
    Effect.provide(Layer.provide(Input.layerBindings({ key: "confirmed" }), KeyValueStore.layerMemory)), Effect.provide(joining)
  ))
  yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
    if (room.host && room.beat && room.sent > room.host.session.confirmed.tick + 2) {
      // Taken before the tick, because the test may set the next one while this tick is still running.
      const { rival } = room
      room.rival = Input.neutral
      yield* Effect.orDie(room.host.advance({ "1": rival }))
    }
    yield* Effect.sleep("16 millis")
  })))
  const text = (at: string) => element.querySelector(at)?.textContent
  yield* until(() => expect(text("#seen")).toBe("nobody, 0 jumps"))
  yield* until(() => expect(room.host!.session.confirmed.tick).toBeGreaterThan(30))
  return { element, room, text }
})

/** Everything one part of the page shows from now on, in order. */
const watched = (element: Element, at: string) => Effect.gen(function*() {
  const seen: string[] = []
  const read = () => {
    const now = [...element.querySelectorAll(at)].map(found => found.textContent).join()
    if (seen.at(-1) !== now) seen.push(now)
  }
  read()
  yield* Effect.acquireRelease(Effect.sync(() => {
    const observer = new MutationObserver(read)
    observer.observe(element, { subtree: true, childList: true, characterData: true })
    return observer
  }), observer => Effect.sync(() => observer.disconnect()))
  return seen
})

it.live("paints a guess before the room answers and then its correction, and beside them only what is confirmed", () =>
  Effect.gen(function*() {
    const { element, room, text } = yield* open
    const [seen, agreed, score, guess, banner] = yield* Effect.forEach(
      ["#seen", "#agreed", "#score", "#guess", ".banner"], at => watched(element, at)
    ) as Effect.Effect<[string[], string[], string[], string[], string[]]>

    yield* Effect.promise(() => userEvent.click(element.querySelector("#grab")!))
    yield* until(() => expect(text("#seen")).toBe("0, 0 jumps"))
    expect([text("#agreed"), text("#score"), text("#guess"), text(".banner")]).toEqual(["nobody", "nobody", "0", undefined])
    // The rival grabs it in the tick the room is about to run, which comes before the one the page grabbed it in.
    expect(room.host!.session.confirmed.tick + 1).toBeLessThan(room.grabbed)
    room.rival = { actions: { [Pad.Grab.id]: { held: true, pressed: true } }, groups: [], messages: [] }
    room.beat = true
    yield* until(() => expect(text(".banner")).toBe("1 wins"))

    expect(seen).toEqual(["nobody, 0 jumps", "0, 0 jumps", "1, 0 jumps"])
    expect(guess).toEqual(["nobody", "0", "1"])
    expect(agreed).toEqual(["nobody", "1"])
    expect(score).toEqual(["nobody", "1"])
    expect(banner).toEqual(["", "1 wins"])
  }))

it.live("takes a session off the page and puts it back on the same connection", () =>
  Effect.gen(function*() {
    const { element, room, text } = yield* open
    const press = (at: string) => Effect.promise(() => userEvent.click(element.querySelector(at)!))
    const canvas = element.querySelector("canvas")!
    for (let i = 0; i < 3; i++) {
      yield* press("#board")
      yield* until(() => expect(element.querySelector("canvas")).toBeNull())
      yield* press("#board")
      yield* until(() => expect(element.querySelectorAll("canvas").length).toBe(1))
    }
    expect(element.querySelector("canvas")).not.toBe(canvas)
    // One set of listeners is left, so one key press is one jump on every machine.
    yield* Effect.promise(() => userEvent.keyboard("j"))
    yield* until(() => expect(text("#seen")).toBe("nobody, 1 jumps"))
    yield* until(() => expect(room.host!.session.model(Arena)?.jumps).toBe(1))
    expect(room.joined).toBe(1)
  }))
