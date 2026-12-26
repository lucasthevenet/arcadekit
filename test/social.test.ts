/** The chat panel: what joining and leaving a party starts and stops, and how a refused post reads. */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Stream } from "effect"
import { RpcTest } from "effect/rpc"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { party } from "./fixtures/social/party.ts"
import { ChatPanel, Social } from "./fixtures/social/social.ts"

/** Tick until a counter reaches this many, so no case sleeps a set time and then asserts. */
const counted = (story: Story.Local, read: () => number, wanted: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < 40 && read() < wanted; at++) {
      yield* story.tick()
      yield* Effect.sleep("5 millis")
    }
    return read()
  })

/** Tick until the panel has something to show, so no case sleeps a set time and then asserts. */
const waitFor = <A>(story: Story.Local, read: () => Effect.Effect<A>, ticks: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < ticks; at++) {
      const seen = yield* read()
      if (seen !== null && seen !== undefined) return seen
      yield* story.tick()
      yield* Effect.sleep("5 millis")
    }
    return yield* read()
  })

it.live("revoked party members and spectators cannot receive queued chat through a reused slot", () =>
  Effect.gen(function*() {
    const join = party()
    let current = "original"
    const ada = yield* join({ author: "Ada", active: () => true, muted: () => false })
    const one = yield* join({ author: "One", active: () => current === "original", muted: () => false })
    const viewer = yield* join({ author: "Viewer", active: () => false, muted: () => false })
    const client = yield* RpcTest.makeClient(Social).pipe(Effect.provide(ada.handlers))
    const old = yield* RpcTest.makeClient(Social).pipe(Effect.provide(one.handlers))
    const spectator = yield* RpcTest.makeClient(Social).pipe(Effect.provide(viewer.handlers))
    yield* client.PostChat({ text: "before departure" })
    current = "replacement"
    const next = yield* join({ author: "Two", active: () => current === "replacement", muted: () => false })
    const fresh = yield* RpcTest.makeClient(Social).pipe(Effect.provide(next.handlers))
    yield* client.PostChat({ text: "new" })
    assert.equal(yield* Effect.flip(old.PostChat({ text: "stale" })), "Unavailable")
    for (const peer of [old, spectator]) {
      const result = yield* peer.Inbox().pipe(Stream.runHead, Effect.timeoutOption(5))
      assert.equal(result._tag, "None")
    }
    assert.deepEqual(yield* fresh.Inbox().pipe(Stream.take(1), Stream.runCollect), [
      { _tag: "ChatLine", author: "Ada", text: "new", id: "2" }
    ])
  }))

type Client = Parameters<typeof ChatPanel.make>[0]["client"]

/** A page of one node: the panel, under a view that paints nothing. */
const Page = Browser.node(ChatPanel, h => h.text(""))

const last = (story: Story.Local) => story.look(ChatPanel, ({ inbox }) =>
  Effect.flatMap(inbox, inbox => inbox ? inbox.last : Effect.succeed(null)))
const joined = (story: Story.Local) => story.look(ChatPanel, ({ inbox }) => Effect.map(inbox, inbox => inbox?.party))
const failure = (story: Story.Local) => story.look(ChatPanel, panel => panel.failure)

/** Count the inbox subscriptions the panel opens and retires, which is what the party it is in decides. */
const counting = (client: Client) => {
  const feeds = { open: 0, closed: 0 }
  const listen = () =>
    Stream.unwrap(Effect.sync(() => {
      feeds.open++
      return client.Inbox().pipe(Stream.ensuring(Effect.sync(() => { feeds.closed++ })))
    }))
  return {
    feeds,
    client: new Proxy(client, {
      get: (target, key, self) => key === "Inbox" ? listen : Reflect.get(target, key, self)
    })
  }
}

it.live("runs one party feed at a time, and retires it when the panel joins another or leaves", () =>
  Effect.scoped(Effect.gen(function*() {
    const join = party()
    const member = yield* join({ author: "Ada", active: () => true, muted: () => false })
    const { client, feeds } = counting(yield* RpcTest.makeClient(Social).pipe(Effect.provide(member.handlers)))
    const story = yield* Story.run(Page, { props: { client } })
    yield* story.tick()
    assert.deepEqual(feeds, { open: 0, closed: 0 })

    yield* story.click(ChatPanel, panel => panel.join("alpha"))
    assert.equal(yield* counted(story, () => feeds.open, 1), 1)
    member.invite("alpha", "Grace")
    yield* waitFor(story, () => last(story), 20)
    assert.deepEqual(yield* last(story), { _tag: "PartyInvite", partyId: "alpha", invitedBy: "Grace" })

    // Joining the party it is already in is the feed that is already running, and keeps what it has shown.
    yield* story.click(ChatPanel, panel => panel.join("alpha"))
    yield* story.tick(4)
    assert.deepEqual(feeds, { open: 1, closed: 0 })
    assert.deepEqual(yield* last(story), { _tag: "PartyInvite", partyId: "alpha", invitedBy: "Grace" })

    // Another party is another inbox: the first feed is retired and a second one starts in its place.
    yield* story.click(ChatPanel, panel => panel.join("beta"))
    assert.equal(yield* counted(story, () => feeds.open, 2), 2)
    assert.equal(yield* counted(story, () => feeds.closed, 1), 1)
    assert.equal(yield* joined(story), "beta")
    assert.equal(yield* last(story), null)

    // Leaving retires that one too, and what the party says afterwards reaches nobody.
    yield* story.click(ChatPanel, panel => panel.leave)
    assert.equal(yield* counted(story, () => feeds.closed, 2), 2)
    member.invite("beta", "Grace")
    yield* waitFor(story, () => last(story), 20)
    assert.equal(yield* last(story), null)
    assert.equal(yield* joined(story), undefined)
    assert.equal(feeds.open, 2)

    // Coming back is a third feed, and it is handed what the party kept for this member.
    yield* story.click(ChatPanel, panel => panel.join("beta"))
    assert.equal(yield* counted(story, () => feeds.open, 3), 3)
    yield* waitFor(story, () => last(story), 20)
    assert.deepEqual(yield* last(story), { _tag: "PartyInvite", partyId: "beta", invitedBy: "Grace" })
  })), 15000)

it.live("posts a chat line and says why one was refused", () =>
  Effect.scoped(Effect.gen(function*() {
    const join = party()
    let muted = false
    const member = yield* join({ author: "Ada", active: () => true, muted: () => muted })
    const client = yield* RpcTest.makeClient(Social).pipe(Effect.provide(member.handlers))
    const story = yield* Story.run(Page, { props: { client } })
    yield* story.tick()
    yield* story.click(ChatPanel, panel => panel.join("alpha"))
    yield* story.tick(4)

    yield* story.click(ChatPanel, panel => panel.say("first lap"))
    yield* waitFor(story, () => last(story), 20)
    assert.deepEqual(yield* last(story), {
      _tag: "ChatLine", author: "Ada", id: "1", text: "first lap"
    })
    assert.equal(yield* failure(story), null)

    muted = true
    yield* story.click(ChatPanel, panel => panel.say("second lap"))
    yield* waitFor(story, () => failure(story), 20)
    assert.equal(yield* failure(story), "Muted")
  })), 15000)
