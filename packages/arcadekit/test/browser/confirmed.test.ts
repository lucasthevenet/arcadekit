/** A session that predicts on a real page: what each view paints, before and after the room corrects a guess. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Node, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { many, openHost } from "../hosting.ts"

const Pad = Input.actions("Arena", { Grab: Input.button(), Jump: Input.button() })
const PadKeys = Input.bind(Pad, { Grab: [], Jump: [Input.key("KeyJ")] })

/** One coin, which belongs to the first member who grabs it. */
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.fnUntraced(function*() {
    const owner = yield* Node.state("nobody"), jumps = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Pad.Grab), ({ by: player }) => owner.update(owner => owner === "nobody" ? player : owner))
    yield* Node.connect(Player.anyone.pressed(Pad.Jump), () => jumps.update(n => n + 1))
    return { owner: owner.get, jumps: jumps.get }
  })
}) {}
const online = many(Node.simulation(Arena, { input: [Pad] }), { room: "room", seats: 2 })

class Banner extends Node.Service<Banner>()("Banner", {
  make: ({ winner }: { readonly winner: string }) => Effect.succeed({ winner })
}) {}
const BannerView = Browser.node(Banner, (h, { winner }) => h.p.attr("class", "banner").children(`${winner} wins`))

class Coin extends Node.Service<Coin>()("Coin", {
  make: (arena: Node.Observed<typeof Arena>) => Draw2D.Rect.add("Coin", {
    x: 0, y: 0, width: 20, height: 20, fill: Effect.map(arena.owner, owner => owner === "nobody" ? "gold" : "gray")
  })
}) {}
const Board = Browser.node(Arena, Effect.fnUntraced(function*(h, arena) {
  return h.section(
    h.p.attr("id", "seen").children(`${yield* arena.owner}, ${yield* arena.jumps} jumps`),
    h.p.attr("id", "agreed").children(h.confirmed(arena => arena.owner) ?? "nobody"),
    h.button.attr("id", "grab").on("click", Pad.Grab).children("Grab")
  )
}))

class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", online.game, { at: Session.room("room") })
    yield* Node.follow(Arena, Coin, { in: match })
    const board = yield* Node.state(true), banners = yield* Node.group("Banner", Banner)
    const nobody = Option.getOrElse(() => "nobody")
    const score = Effect.map(match.read(arena => arena.owner), nobody)
    // A banner is put up once for the winner everybody agrees on.
    yield* Node.process(Effect.gen(function*() {
      const winner = yield* score
      if (winner !== "nobody" && (yield* banners.all).length === 0) yield* banners.spawn({ winner })
    }))
    return {
      match, score, guess: Effect.map(match.predicted(arena => arena.owner), nobody),
      board: board.get, turn: board.update(shown => !shown)
    }
  })
}) {}
const Table = Browser.surface(Lobby, { size: [20, 20], label: "A coin" })
const LobbyView = Browser.node(Lobby, Effect.fnUntraced(function*(h, lobby) {
  return h.main(
    h.p.attr("id", "score").children(yield* lobby.score),
    h.p.attr("id", "guess").children(yield* lobby.guess),
    h.button.attr("id", "board").on("click", lobby.turn).children("Board"),
    ...(yield* lobby.board) ? [h.viewport(Table), h.session(lobby.match, Board)] : [],
    ...h.nodes(BannerView)
  )
}))

const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

const hosted = openHost(online)

/**
 * The page as player "0" of a room whose authority, the rival, moves while `beat` is true. The room runs a tick once the
 * page has sent two later ones, so the page is ahead of it on a slow machine too. It stands still from the moment the
 * page grabs the coin, so a test can look at the guess before the room answers it.
 */
const open = Effect.gen(function*() {
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    const made = document.createElement("div")
    document.body.append(made)
    return made
  }), made => Effect.sync(() => made.remove()))
  const room: {
    host?: Effect.Success<typeof hosted>; beat: boolean; rival: Input.Frame; joined: number; sent: number; grabbed: number
  } = { beat: true, rival: Input.neutral, joined: 0, sent: 0, grabbed: 0 }
  const joining = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      room.joined++
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      const host = yield* hosted
      yield* host.meet("0", there)
      room.host = host
      const send: typeof here.send = packet => {
        room.sent = (JSON.parse(String(packet)) as { readonly tick: number }).tick
        if (String(packet).includes(`"${Pad.Grab.id}":{"held":false,"pressed":true`)) {
          room.beat = false
          room.grabbed = room.sent
        }
        return here.send(packet)
      }
      return { ...here, send }
    })
  }))
  yield* Effect.forkScoped(Browser.run(LobbyView, element).pipe(
    Effect.provide([Layer.provide(Input.layerStore({ key: "confirmed" }), KeyValueStore.layerMemory), joining, Canvas.layer, Input.layer(PadKeys)])
  ))
  yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
    if (room.host && room.beat && room.sent > room.host.session.confirmed.tick + 2) {
      // Taken before the tick runs, so what a test sets during it is left for the next one.
      const frame = room.rival
      room.rival = Input.neutral
      yield* Effect.orDie(room.host.advance({ "1": frame }))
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
    room.rival = { actions: { [Pad.Grab.id]: { held: true, pressed: true } }, groups: [] }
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
    yield* until(() => expect(room.host!.session.confirmed.game.read(arena => arena.jumps)).toBe(1))
    expect(room.joined).toBe(1)
  }))
