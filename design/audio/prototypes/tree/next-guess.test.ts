import { Effect } from "effect"
import { expect, it } from "vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Next from "../dist/audio/next.js"
import { inRoom, pressing } from "./page-room.ts"
import { many } from "./hosting.ts"
const Pad = Input.actions("Arena", { Grab: Input.button() })
class Prize extends Node.Service<Prize>()("Prize", { make: ({ by }: { readonly by: string }) => Effect.map(Node.state(by), by => ({ by: by.get })) }) {}
class Arena extends Node.Service<Arena>()("Arena", { make: Effect.gen(function*() {
  const owner = yield* Node.state<string | null>(null), prizes = yield* Node.group("Prize", Prize)
  yield* Node.connect(Player.anyone.pressed(Pad.Grab), Effect.fnUntraced(function*({ by }) {
    if ((yield* owner.get) !== null) return
    yield* owner.set(by); yield* prizes.spawn({ by })
  }))
}) }) {}
const arena = many(Node.simulation(Arena, { input: [Pad] }), { room: "room", seats: 2 })
it("holds a loop back until every machine agrees that its node exists", async () => {
  const told: Next.Told[] = []
  class PrizeView extends Node.Service<PrizeView>()("PrizeView", { make: (prize: any) => Next.Layers.add("Hum", { layers: { hum: { clip: "hum" } }, playing: Effect.map(Node.confirmed(prize.by), by => by !== undefined) } as never) }) {}
  class Page extends Node.Service<Page>()("Page", { make: Effect.gen(function*() {
    const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
    yield* Node.follow(Prize, PrizeView as never, { in: match } as never)
  }) }) {}
  const page = Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide([Input.layer(Input.bind(Pad, { Grab: [Input.key("KeyE")] })), Next.device(told)]))
  await inRoom(arena, page as never, ({ story, beat }: any) => Effect.gen(function*() {
    yield* story.hold(0, Pad.Grab, true)
    for (let i = 0; i < 30; i++) { yield* story.tick(); yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral) }
  }) as never)
  expect(told.map(one => one._tag)).toEqual(["Start", "Stop"])
})
