/** Pages that come to a room and leave it, over links that a test can slow down and break. */
import { Effect, Exit, Layer, Option, Scope } from "effect"
import { expect } from "@effect/vitest"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Physics3D } from "arcadekit/physics/3d"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"
import type { Game } from "../dist/internal/kernel/game.js"
import { isParts, Taking } from "../dist/server/parts.js"

export const kb = 1024
type Controls = Parameters<typeof Input.layerSeats>[0]

export interface Coming {
  /** Whoever has the same name has the same key. */
  readonly name?: string
  readonly playing?: readonly number[]
  readonly admission?: Room.Admission
  readonly network?: TestNetwork.Options
  /** What becomes of a packet of the room on its way. It is lost when this gives nothing. */
  readonly spoil?: (packet: Transport.Packet) => Transport.Packet | undefined
  /** What the page draws of the match. It may offer something for a test to read. */
  readonly draws?: (match: any) => Effect.Effect<unknown, never, any>
  /** What the page says of itself in place of the truth. */
  readonly greets?: (greeting: Readonly<Record<string, unknown>>) => unknown
}
/** One link of a page to the room, from the first packet to the last. */
export interface Trip {
  readonly link: TestNetwork.Link
  /** The size of each packet of parts, and the bytes of parts that it brought. */
  readonly packets: { readonly size: number; readonly bytes: number }[]
  /** The parts in the order in which they were whole. */
  readonly names: string[]
  /** The packets of the room and those of the page, by kind. */
  readonly told: string[]
  readonly said: string[]
  /** The most bytes of parts that were on their way at once. */
  most: number
}
export const total = ({ packets }: Trip) => packets.reduce((sum, { bytes }) => sum + bytes, 0)

const without = () => { throw new Error("Give `visits` a solver, because this game has bodies") }
const none = Layer.succeed(Physics3D.Engine)({ version: "none", step: without, restore: without })

/** Let what waits for a packet run. */
const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })
/** A game with `authority: "server"` says all that it tells of a match as bytes too, and here that is a `Tick`. */
export const kindOf = (packet: Transport.Packet) =>
  typeof packet === "string" ? (JSON.parse(packet) as { readonly _tag: string })._tag : isParts(packet) ? "Parts" : "Tick"

const visiting = (game: Game<any, Physics3D.Engine>, room: Room.Room<any, any, any>, controls: Controls, solver: Layer.Layer<Physics3D.Engine, unknown>, { name, playing = [0], admission, network = {}, spoil = packet => packet, draws = () => Effect.void, greets = said => said }: Coming) =>
  Effect.gen(function*() {
    const scope = yield* Effect.flatMap(Effect.scope, Scope.fork), trips: Trip[] = [], wishes = { frozen: false }
    const transport = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        const link = yield* TestNetwork.pair({ capacity: 4096, latency: 2, maxPacketBytes: 256 * kb, ...network })
        const taking = new Taking(), trip: Trip = { link, packets: [], names: [], told: [], said: [], most: 0 }
        trips.push(trip)
        let sent = 0, got = 0
        const server: Transport.Connection = {
          ...link.server,
          receive: Effect.tap(link.server.receive, packet => Effect.sync(() => {
            const { _tag, bytes } = JSON.parse(String(packet)) as { readonly _tag: string; readonly bytes: number }
            if (_tag === "Got") got = Math.max(got, bytes)
          })),
          send: packet => Effect.suspend(() => {
            trip.told.push(kindOf(packet))
            if (typeof packet !== "string" && isParts(packet)) {
              const { got: now, whole } = taking.take(packet)
              trip.packets.push({ size: packet.length, bytes: now - sent })
              trip.names.push(...whole.map(({ name }) => name))
              sent = now
              trip.most = Math.max(trip.most, sent - got)
            }
            const spoiled = spoil(packet)
            return spoiled === undefined ? Effect.void : link.server.send(spoiled)
          })
        }
        yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(server), caller =>
          room.admit(caller, { ...(name !== undefined && { key: name }), ...admission }))))
        return {
          ...link.client, send: packet => {
            trip.said.push(kindOf(packet))
            return link.client.send(kindOf(packet) === "Greet" ? JSON.stringify(greets(JSON.parse(String(packet)))) : packet)
          }
        }
      })
    }))
    /** One match of a page. The page can leave it and come again. */
    class Visit extends Node.Service<Visit>()("Visit", {
      make: Effect.fnUntraced(function*({ room, playing, frozen }: { readonly room: string; readonly playing: readonly number[]; readonly frozen: () => boolean }) {
        const match = yield* Session.add("Match", game, {
          at: Session.room(room), playing: Effect.succeed(playing.map(seat => Seat.Id.make(seat))), frozen: Effect.sync(frozen)
        })
        const read = (what: (root: any) => Effect.Effect<unknown>) => match.read(what as never), drawn = yield* draws(match) as Effect.Effect<unknown>
        return { link: match.link, tick: match.tick, mine: match.mine, save: match.checkpoint, read, drawn }
      })
    }) {}
    class Screen extends Node.Service<Screen>()("Screen", {
      make: Effect.gen(function*() {
        const visits = yield* Node.group("Visits", Visit)
        const come = (room = "valley") => Effect.asVoid(visits.spawn({ room, playing, frozen: () => wishes.frozen }))
        yield* come()
        return { come, leave: visits.free(), now: Effect.map(visits.all, all => all[0]!) }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Screen, h => h.p("match"))).pipe(
      Effect.provide([Input.layerSeats(controls), transport, solver]), Scope.provide(scope))
    const link = story.read(screen => Effect.flatMap(screen.now, visit => visit.link))
    return {
      story, trips, wishes, link, close: Scope.close(scope, Exit.void),
      status: Effect.map(link, ({ status }) => status),
      tick: story.read(screen => Effect.flatMap(screen.now, visit => visit.tick)),
      mine: Effect.map(story.read(screen => Effect.flatMap(screen.now, visit => visit.mine)), all => all.map(({ player }) => player.id)),
      /** Something in the match, as this page has it. */
      read: (what: (root: any) => Effect.Effect<unknown>) =>
        Effect.map(story.read(screen => Effect.flatMap(screen.now, visit => visit.read(what))) as Effect.Effect<Option.Option<any>>, Option.getOrUndefined),
      /** Something that what it draws offers. */
      drawn: (what: (drawn: any) => Effect.Effect<unknown>) => story.read(screen => Effect.flatMap(screen.now, visit => what(visit.drawn))) as Effect.Effect<any>,
      save: Effect.map(story.read(screen => Effect.flatMap(screen.now, visit => visit.save)), Option.getOrUndefined),
      /** The link breaks, as when a phone changes its network. */
      cut: Effect.suspend(() => trips.at(-1)!.link.client.close),
      leave: story.click(Screen, screen => screen.leave), come: (room?: string) => story.click(Screen, screen => screen.come(room))
    }
  })
export type Page = Effect.Success<ReturnType<typeof visiting>>

/** A room and its pages. Each machine has a seat for each of these controls. A game with bodies needs a solver. */
export const visits = (
  game: Game<any, Physics3D.Engine>, room: Room.Room<any, any, any>, controls: Controls, solver: Layer.Layer<Physics3D.Engine, unknown> = none
) => {
  const pages: Page[] = []
  /** A tick of the links and of the pages, without the room. */
  const flow = (those: readonly Page[]) => Effect.gen(function*() {
    for (const { story, trips } of those) {
      trips.at(-1)?.link.advance()
      yield* settle
      yield* story.tick()
    }
    yield* settle
  })
  const beat = (times = 1) => Effect.gen(function*() {
    for (let i = 0; i < times; i++) {
      yield* flow(pages)
      yield* room.advance
      yield* settle
    }
  })
  const visit = (coming: Coming = {}) => Effect.gen(function*() {
    const page = yield* visiting(game, room, controls, solver, coming)
    pages.push(page)
    return page
  })
  /** Beat until this is so. Answers with how many beats that took. */
  const until = (what: Effect.Effect<boolean>, most = 200) => Effect.gen(function*() {
    let beats = 0
    for (; beats < most && !(yield* what); beats++) yield* beat()
    expect(beats).toBeLessThan(most)
    return beats
  })
  /** Beat until this page is in the match. */
  const arrived = (page: Page, most?: number) => Effect.gen(function*() {
    const beats = yield* until(Effect.map(page.status, status => status !== "connecting"), most)
    expect(yield* page.link).toMatchObject({ status: "live" })
    return beats
  })
  /** Beat until this page has got that many bytes, and is still on its way. */
  const halfway = (page: Page, least = 1) => Effect.gen(function*() {
    yield* until(Effect.map(page.link, link => link.status !== "connecting" || (link.loading?.got ?? 0) >= least))
    expect(yield* page.status).toBe("connecting")
  })
  /** The page has the same match as the room, once all that is on its way has come. */
  const same = (page: Page) => Effect.gen(function*() {
    const { checkpoint } = JSON.parse(yield* room.save) as { readonly checkpoint: string }
    const { tick } = JSON.parse(checkpoint) as { readonly tick: number }
    for (let i = 0; i < 60 && (yield* page.tick) < tick; i++) yield* flow([page])
    expect((yield* page.save) === checkpoint).toBe(true)
  })
  /** Each player as `id:key`, with a `?` for one who is away. */
  const list = Effect.map(room.members, all => all.map(({ id, key, here }) => `${id}:${key ?? ""}${here ? "" : "?"}`))
  return { visit, beat, until, arrived, halfway, same, list }
}
