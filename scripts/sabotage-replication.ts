/// <reference types="node" />
/** Break each rule of `arcadekit/replication`, and of the two places where the core lets it in, and confirm that a test fails. */
import { type Sabotage, sabotage } from "./sabotage.ts"

const peer = "replication/peer.ts", publisher = "replication/publisher.ts", board = "replication/board.ts", wire = "replication/wire.ts"
const authority = "server/authority.ts", match = "internal/page/match.ts", follow = "internal/page/follow.ts"
const cards = "sends the same to a page whatever the other hand", fog = "sends the same to a page whatever moves out of its sight"

const rules: readonly Sabotage[] = [
  // What the room sends
  { rule: "a page that is shown a match also gets the start of it", breaks: cards, file: authority,
    edits: [["const showing = shows?.begin(match, rate), parts = showing ? undefined : new Sending", "const showing = shows?.begin(match, rate), parts = new Sending"]] },
  { rule: "a room that shows its match sends the commits as well", breaks: cards, file: authority,
    edits: [["          broadcast = session.confirmed.tick\n", ""]] },
  { rule: "every page is shown the view of the last player", breaks: cards, file: authority,
    edits: [["peer.showing!.due(session.confirmed as State, peer.voices.map(({ player }) => player))",
      "peer.showing!.due(session.confirmed as State, session.confirmed.roster.slice(-1))"]] },
  { rule: "a page plays for the first member of the match", breaks: "reaches the hand its player owns and nobody else's", file: authority,
    edits: [["    const { match, places, fill, grace, saved, maxPrediction, pause, shows, ...rest } = options",
      "    const { match, places, fill, grace, saved, maxPrediction, pause, ...rest } = options, shows = options.shows && { ...options.shows, begin: (match: string, rate: number) => { const it = options.shows!.begin(match, rate); return { ...it, due: (at: State) => it.due(at, [\"0\"]) } } }"]] },
  { rule: "a view that cannot be made ends the match", breaks: "a view that cannot be made closes that peer alone", file: authority,
    edits: [["), cause => Effect.andThen(Effect.logError(`${match} could not show a machine what it may know`, cause), drop(peer)))", "), cause => Effect.die(cause))"]] },
  { rule: "a room queues every view for a link that takes nothing", breaks: "a link that takes nothing keeps one unsent view", file: authority,
    edits: [["new Set(shows && attached.filter(({ outbox }) => Queue.sizeUnsafe(outbox) > 0))", "new Set(shows && attached.filter(({ outbox }) => Queue.sizeUnsafe(outbox) > 9))"]] },
  { rule: "a page that would run the match gets into a room that only shows it", breaks: "is told why it cannot be in this match", file: "server/Room.ts",
    edits: [["shows ? { name: asking(shows), version: shows.version } : { name: game.name, version }", "{ name: game.name, version: shows && asking(shows) ? version : version }"]] },

  // What a view is made of
  { rule: "the view of one player has what belongs to another", breaks: cards, file: "replication/session.ts",
    edits: [["publisher(listing, { match, player, rate })", "publisher(listing, { match, player: player && \"1\", rate })"]] },
  { rule: "a page can count the nodes that it does not see", breaks: fog, file: publisher,
    edits: [["if (seen === false) place = stop.end\n", "if (seen === false) { place = stop.end; next++ }\n"]] },
  { rule: "a hidden node still shows what is below it", breaks: "a node that somebody may not see is hidden with all below it", file: publisher,
    edits: [["if (seen === false) place = stop.end\n", "if (seen === false) place++\n"]] },
  { rule: "a node that no contract is for hides nothing", breaks: "hides what is below one that no contract is for", file: board,
    edits: [["if (codec || rule) {", "if (codec) {"]] },
  { rule: "of two rules for one node the last one counts", breaks: "a node says once whom it is visible to", file: "replication/audience.ts",
    edits: [["if (rules.has(node)) throw", "if (rules.has(node) && node.kind.key === \"\") throw"]] },
  { rule: "everybody is sent what is for the owner alone", breaks: "a field for its owner is not even named", file: board,
    edits: [["slots } = this, own = mine && secrets", "slots } = this, own = mine || secrets"], ["mine && secrets ? this.all : this.open", "mine || secrets ? this.all : this.open"]] },
  { rule: "the owner is not sent what is for them alone", breaks: "each connection sees only the nodes and fields", file: board,
    edits: [["slots } = this, own = mine && secrets", "slots } = this, own = mine && !secrets"], ["mine && secrets ? this.all : this.open", "mine && !secrets ? this.all : this.open"]] },
  { rule: "a page takes the secret of another player", breaks: "cross-session, forged or malformed messages", file: wire,
    edits: [["if (!field || field.secret && !mine) throw", "if (!field) throw"]] },
  { rule: "every viewer has the commit read again", breaks: "everybody's publishers read a commit once between them", file: publisher,
    edits: [["ready.get(listing) ?? prepared(listing)", "(listing.version < 0 ? ready.get(listing) : undefined) ?? prepared(listing)"]] },
  { rule: "a node with the name of a contract passes for it", breaks: "a listing has contracts with fields", file: board,
    edits: [["if (codec && kind.data !== codec.data)", "if (codec && kind.data !== codec.data && kind.key === \"\")"]] },
  { rule: "a page knows a node again that was out of its sight", breaks: "gives a beast that comes back another number", file: publisher,
    edits: [["{ id: next++, type:", "{ id: Math.max(live.id, next++ * 0), type:"]] },
  { rule: "a node that the viewer knows is gone as soon as it is not near", breaks: "a node that leaves and returns is another one", file: publisher,
    edits: [["previous?.nodes.has(live.id) === true", "false"]] },
  { rule: "a player is told that every node is theirs", breaks: "a player is told which nodes are theirs", file: publisher,
    edits: [["owner !== undefined && owner === player", "owner !== undefined && player !== null"]] },
  { rule: "a room takes a field that is no Effect", breaks: "an answer that is not the contract's is refused", file: board,
    edits: [["if (!Effect.isEffect(ask)) throw", "if (!Effect.isEffect(ask) && ask === \"\") throw"]] },
  { rule: "a player who joins is shown the tick before they came", breaks: "is shown the paused tick by a host", file: publisher,
    edits: [["player !== null && !state.roster.includes(player) ? undefined : attempt", "attempt"]] },
  { rule: "a view has the name of its game", breaks: "is the view it wants to be shown", file: "server/showing.ts",
    edits: [["`view ${name}`", "name"]] },

  // What the page makes of it
  { rule: "a page that is shown a match does not hear why it is out", breaks: "ends when the room closes", file: peer,
    edits: [["if (no !== undefined) throw no", "if (no === null) throw no"]] },
  { rule: "a page at another rate goes on", breaks: "is refused to a page that runs at another rate", file: peer,
    edits: [["if (Math.abs(dt * head.rate - 1) > 1e-9)", "if (Math.abs(dt * head.rate - 1) > 9)"]] },
  { rule: "a hidden page holds the room up", breaks: "lets the room go on while a browser has stopped the clock", file: peer,
    edits: [["unattended > rate / 2", "unattended > rate * 1e6"]] },
  { rule: "a page speaks for itself and the reader does too", breaks: "lets the room go on while a browser has stopped the clock", file: peer,
    edits: [["unattended > rate / 2", "unattended > 0"]] },
  { rule: "a page does not hear about its players", breaks: "shows each player their own secrets", file: peer,
    edits: [["mine = wish.mine\n", "mine = [...mine]\n"]] },
  { rule: "a page cannot pause a match it is shown", breaks: "pauses a replicated one for everybody", file: peer,
    edits: [["play: wish.play, freeze: wish.freeze,", "play: wish.play, freeze: () => {},"]] },
  { rule: "the link says nothing of a pause", breaks: "pauses a replicated one for everybody", file: peer,
    edits: [["get paused() { return wish.paused }", "get paused() { return undefined }"]] },
  { rule: "a branch sees the view of the first player", breaks: "shows each player their own secrets", file: "replication/watch.ts",
    edits: [["? Context.getOrUndefined(inside, Me)?.id : undefined", "? void Context.getOrUndefined(inside, Me) : undefined"]] },
  { rule: "a node in the branch of a seat follows what the first player knows", breaks: "shows each player their own secrets", file: "replication/stage.ts",
    edits: [["of: player => find(player)?.saved", "of: () => find(undefined)?.saved"]] },
  { rule: "a match that is only shown is asked for nodes it never has", breaks: "follows no class that the match does not list", file: follow,
    edits: [["if (!match.has(follow.type))", "if (!match.has(follow.type) && follow.type === \"\")"]] },
  { rule: "a page that only looks at a match at home knows all of it", breaks: "shows each player their own secrets", file: match,
    edits: [["latest = sight ? { now: sight, confirmed: sight } : running", "latest = sight && !running ? { now: sight, confirmed: sight } : running"]] },

  { rule: "a page that runs the match tells its nodes every secret", breaks: "tells the nodes of a page that runs the match no secret", file: follow,
    edits: [["followed.mine ? Effect.asSome(value) : Effect.succeedNone", "followed.mine || true ? Effect.asSome(value) : Effect.succeedNone"]] },
  { rule: "a node in the branch of a seat sees with the eyes of the first player", breaks: "tells the nodes of a page that runs the match no secret", file: match,
    edits: [["eyes: asker => sitting(asker) ?? whose()[0]?.player.id", "eyes: () => whose()[0]?.player.id"]] },

  // What the page sends
  { rule: "a page skips the ticks between its first view and its lead", breaks: "sends a frame for every tick after its first view", file: "replication/sending.ts",
    edits: [["const tick = Math.max(sent + 1, known + 1)", "const tick = Math.max(sent + 1, known + lead)"]] },
  { rule: "a page that holds forgets what the held ticks would have sent", breaks: "reaches the table everyone shares once, and is not lost while the peer holds",
    file: "replication/sending.ts", edits: [["if (holds) return void later.set(player, next)", "if (holds) return"]] },
  { rule: "a page forgets the turns one frame has no room for", breaks: "counts each notch of a wheel once however long a replicated peer holds",
    file: "replication/sending.ts", edits: [["      if (left !== undefined) later.set(player, left)\n", "      void left\n"]] },
  { rule: "a page plays on while the match stands still", breaks: "pauses a replicated one for everybody", file: "replication/sending.ts",
    edits: [["if (tick > wish.at) {", "if (tick > Infinity) {"]] },

  // The core stands without it
  { rule: "the core knows the module", breaks: "only the replication module itself imports replication", file: "server/showing.ts",
    edits: [["import type { State } from \"../internal/kernel/records.js\"", "import type { State } from \"../internal/kernel/records.js\"\nexport type { Contract } from \"../replication/model.js\""]] }
]

sabotage({
  name: "replication", rules,
  suites: [
    "replication", "replication-nodes", "replication-peer", "replication-leaks", "core-knows-no-views", "room", "page-pause", "session-places", "session-joining"
  ].map(name => `packages/arcadekit/test/${name}.test.ts`)
})
