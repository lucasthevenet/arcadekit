/// <reference types="node" />
/** Break each rule of `arcadekit/replication`, and of the two places where the core lets it in, and confirm that a test fails. */
import { type Sabotage, sabotage } from "./sabotage.ts"

const peer = "replication/peer.ts", authority = "server/authority.ts", match = "internal/page/match.ts"
const projection = "replication/projection.ts", serving = "replication/serving.ts", presentation = "replication/presentation.ts"
const cards = "sends the same to a page whatever the other hand", fog = "sends the same to a page whatever moves out of its sight"

const rules: readonly Sabotage[] = [
  // What the room sends
  { rule: "a page that is shown a match also gets the start of it", breaks: cards, file: authority,
    edits: [["const showing = shows?.begin(match), parts = showing ? undefined : new Sending", "const showing = shows?.begin(match), parts = new Sending"]] },
  { rule: "a room that shows its match sends the commits as well", breaks: cards, file: authority,
    edits: [["          broadcast = session.confirmed.tick\n", ""]] },
  { rule: "every page is shown the view of the last player", breaks: cards, file: authority,
    edits: [["peer.showing!.due(session.confirmed as State, peer.voices.map(({ player }) => player))",
      "peer.showing!.due(session.confirmed as State, session.confirmed.roster.slice(-1))"]] },
  { rule: "a page plays for the first member of the match", breaks: "reaches the hand its player owns and nobody else's", file: authority,
    edits: [["    const { match, places, fill, grace, saved, maxPrediction, pause, shows, ...rest } = options",
      "    const { match, places, fill, grace, saved, maxPrediction, pause, ...rest } = options, shows = options.shows && { ...options.shows, begin: (match: string) => { const it = options.shows!.begin(match); return { ...it, due: (at: State) => it.due(at, [\"0\"]) } } }"]] },
  { rule: "a view that cannot be made ends the match", breaks: "a view that cannot be made closes that peer alone", file: authority,
    edits: [["), cause => Effect.andThen(Effect.logError(`${match} could not show a machine what it may know`, cause), drop(peer)))", "), cause => Effect.die(cause))"]] },
  { rule: "a room queues every view for a link that takes nothing", breaks: "a link that takes nothing keeps one unsent view", file: authority,
    edits: [["new Set(shows && attached.filter(({ outbox }) => Queue.sizeUnsafe(outbox) > 0))", "new Set(shows && attached.filter(({ outbox }) => Queue.sizeUnsafe(outbox) > 9))"]] },
  { rule: "a room shows the match of another game", breaks: "is refused by a room that would show it another game", file: authority,
    edits: [["if (shows !== undefined && shows.game !== child.game)", "if (shows !== undefined && shows.game === undefined)"]] },
  { rule: "a page that would run the match gets into a room that only shows it", breaks: "is told why it cannot be in this match", file: "server/Room.ts",
    edits: [["shows ?? { name: game.name, version }", "{ name: game.name, version }"]] },

  // What a view is made of
  { rule: "the view of one player has what belongs to another", breaks: cards, file: serving,
    edits: [["eye: open(match, player, see), shown: 0", "eye: open(match, player && \"1\", see), shown: 0"]] },
  { rule: "a page gets every row, whatever its player is interested in", breaks: fog, file: projection,
    edits: [["if (gets(item, known(id)) === true) take", "gets(item, known(id)); take"]] },
  { rule: "an id that nobody may know ends the view of a page", breaks: "what is wrong with an id of the things that a viewer does not get", file: projection,
    edits: [["          const item = items[i], id = idOf(item)\n",
      "          const item = items[i], id = idOf(item)\n          if (!id) throw new TypeError(\"id\")\n"]] },
  { rule: "a spectator gets what a player is interested in", breaks: "what anybody gets is said for players and spectators apart", file: "replication/Interest.ts",
    edits: [["player === null ? Effect.succeed(none) : Effect.provideService(interest, Me, player))", "Effect.provideService(interest, Me, player ?? { id: \"coral\", slot: 0 } as Info))"]] },
  { rule: "what is the same for everybody is made for each of them", breaks: "what is the same for everybody is asked of the game once", file: projection,
    edits: [["    commits.set(state, made)\n", ""]] },
  { rule: "sending a view in another way forgets how it was sent", breaks: "a projection that is sent in another way twice", file: serving,
    edits: [["{ ...what.delivery, ...how }", "how"]] },
  { rule: "a player who joins is shown the tick before they came", breaks: "is shown the paused tick by a host", file: serving,
    edits: [["if (player !== null && !found) return undefined", "void found"]] },
  { rule: "a view has the name of its game", breaks: "is the view it wants to be shown", file: "replication/contract.ts",
    edits: [["=> `view ${key}`", "=> key"]] },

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
  { rule: "a branch sees the view of the first player", breaks: "shows each player their own secrets", file: "replication/match.ts",
    edits: [["views.find(({ player }) => player?.id === id)", "views.find(({ player }) => player !== null && id !== \"\")"]] },
  { rule: "a page that only looks at a match at home knows all of it", breaks: "shows each player their own secrets", file: match,
    edits: [["latest = sight ?? (running &&", "latest = !running && sight ? sight : (running &&"]] },

  // What the page shows
  { rule: "what a page shows differently is taken for confirmed", breaks: "stays on the page for as long as it says", file: presentation,
    edits: [["{ ...sight, now: same(shown, confirmed) ? sight.confirmed : known(shown) }", "{ ...sight, now: known(shown), confirmed: known(shown) }"]] },
  { rule: "what is only shown may be kept as if it were confirmed", breaks: "what a page keeps of what is shown is a guess", file: match,
    edits: [["  const model = (at: \"now\" | \"confirmed\") => Effect.sync(() => {\n    if (at === \"now\") node.tree.suspect()\n",
      "  const model = (at: \"now\" | \"confirmed\") => Effect.sync(() => {\n"]] },
  { rule: "the players of one machine share what is remembered", breaks: "is remembered for the player who saw it", file: presentation,
    edits: [["const idOf = ({ player }: Seen) => player && player.id", "const idOf = ({ player }: Seen) => player && \"0\""]] },
  { rule: "a presentation makes a view that of another tick or player", breaks: "runs in order from the first picture on", file: presentation,
    edits: [["{ ...shown, ...changes, match: view.match, player: view.player, tick: view.tick }", "{ ...shown, ...changes }"]] },
  { rule: "a page at home shows what is confirmed alone", breaks: "does the same on a page at home", file: "replication/look.ts",
    edits: [["mirror(view, projection, show())", "mirror(view, projection, show([]))"]] },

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
    edits: [["import type { State } from \"../internal/kernel/records.js\"", "import type { State } from \"../internal/kernel/records.js\"\nexport type { Contract } from \"../replication/contract.js\""]] },
  { rule: "a page that has a contract loads what makes the views", breaks: "each part of a replica loads only what it stands on", file: peer,
    edits: [["import { headOf, streamOf } from \"./wire.js\"", "import { headOf, streamOf } from \"./wire.js\"\nimport \"./projection.js\""]] }
]

sabotage({
  name: "replication", rules,
  suites: [
    "replication", "replication-peer", "replication-leaks", "replication-present", "core-knows-no-views", "room", "page-pause", "session-places", "session-joining"
  ].map(name => `packages/arcadekit/test/${name}.test.ts`)
})
