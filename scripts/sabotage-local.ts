/**
 * The rules of a page: what is left of a raw frame for each session it holds, what its nodes read and hear of them, how
 * a link begins and ends, and what is drawn.
 *
 * node --experimental-strip-types scripts/sabotage-local.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

const page = "internal/page/page.ts"
const match = "internal/page/match.ts"
const painting = "internal/page/painting.ts"
const poses = "internal/page/poses.ts"
const follow = "internal/page/follow.ts"
const scene = "internal/page/scene.ts"
const standing = "internal/page/standing.ts"
const place = "internal/node/place.ts"
const particles = "internal/page/particles.ts"
const seats = "internal/page/seats.ts"

/** Titles that several rules name. */
const seated = "stays away when it frees itself, and a click in another one is of its own seat"
const ownKeys = "hears the keys of its own seat, and the node above can tell them apart"
const comesAndGoes = "comes and goes with the seats that play"
const online = "pauses an online one for everybody"
const replicated = "pauses a replicated one for everybody"
const both = "tells a node of the page what is confirmed, and what is predicted when it asks"
const beside = "draws a node of the session as it is predicted, with what is confirmed beside it"
const station = "takes a click in the match as one of the station that plays its member"
const window = "keeps only the retained window of confirmed input"
const renumbered = "knows a node that a correction gave another number"
const hides = "hides a node with all below it, or lets what is behind them through"
const layered = "draws a layer over the rest, where the camera does not move it"
const nowhere = "is not drawn while it is nowhere, with all that is below it"
const placedOnce = "has one place, and is part of a page"
const surface = "a surface pointer reads the canvas under it and ignores the page around it"

const rules: readonly Sabotage[] = [
  // What a session is left of a raw frame
  { rule: "a node of the page does not hold input back from a session", breaks: "blocks boats while the countdown", file: page,
    edits: [["open(action) && (!isChosen(entry) ||",
      "(isPress(entry) || !isChosen(entry) || open(action)) && (!isChosen(entry) ||"]] },
  { rule: "a click reaches a session past the captures of the nodes around it",
    breaks: "holds back a click while a node captures what it raises", file: page,
    edits: [["open(action) && (!isChosen(entry) ||", "(isChosen(entry) || open(action)) && (!isChosen(entry) ||"]] },
  { rule: "a session is sent the choices only the page hears", breaks: "sends the room the choices the game lists",
    file: page, edits: [["(!isChosen(entry) || match.listens.has(action))", "(!isChosen(entry) || match.listens.size >= 0)"]] },
  { rule: "a click in a match is one of the first station", breaks: station, file: page,
    edits: [["press(doing as Pressable, match ? match.speaker() : whose(node))", "press(doing as Pressable, whose(node))"]] },
  { rule: "a click in the branch of a seat is one of the first seat", breaks: seated, file: page,
    edits: [["match.speaker() : whose(node))", "match.speaker() : whose(node) && undefined)"]] },
  { rule: "a drawn button is used by the first seat whatever branch it is in", breaks: "uses a control in the branch of a seat for that seat", file: "internal/page/hands.ts",
    edits: [["player = seatOf(node)?.toString() ?? this.player", "player = seatOf(node) === -1 ? \"\" : this.player"]] },

  // Whose a branch of the page is
  { rule: "a node in the branch of a seat hears the first seat", breaks: ownKeys, file: "internal/node/controls.ts",
    edits: [["return String(here.id)", "return String(here.id * 0)"]] },
  { rule: "the only seat of a machine is one of several", breaks: "is everybody, so what it opens last is in front",
    file: "internal/node/controls.ts", edits: [["if (page.seats.length === 1) return undefined", "if (page.seats.length < 1) return undefined"]] },
  { rule: "a seat that is named is everybody", breaks: ownKeys, file: seats,
    edits: [["return seats.length === 1 ? undefined : String(seat)", "return seats.length >= 1 ? undefined : String(seat)"]] },
  { rule: "a branch is made for a seat the machine does not have", breaks: "end when the page says so, and are for seats", file: seats,
    edits: [["if (!seats.includes(seat)) throw refused(seat, seats.length)\n        return", "if (seats.length < 1) throw refused(seat, seats.length)\n        return"]] },
  { rule: "a branch stays when its seat plays no more", breaks: comesAndGoes, file: seats,
    edits: [["if (!there.has(own) && live)", "if (there.has(own) && live)"]] },
  { rule: "a branch that freed itself comes back", breaks: "stays away once it has freed itself, while its seat plays on", file: seats,
    edits: [["now.filter(one => !had.has(key(one)))", "now.filter(one => !had.has(key(one)) || had.get(key(one))!.freed)"]] },
  { rule: "a follower for the people here follows everybody", breaks: "waits for the room, and plays whom the room says", file: follow,
    edits: [["if (sat) found = found.filter(one => sitter(one) !== undefined)", ""]] },
  { rule: "a game for one player belongs to nobody", breaks: "belongs to the one player of a game for one", file: follow,
    edits: [["view!.tree.solo ? view!.image.players[0] : undefined", "view!.tree.solo ? undefined : undefined"]] },
  { rule: "a seat plays its own number instead of whom the room says", breaks: "waits for the room, and plays whom the room says",
    file: match, edits: [["Object.freeze({ seat, player: Object.freeze({ id, slot }) })", "Object.freeze({ seat, player: Object.freeze({ id, slot: slot * 0 + seat }) })"]] },
  { rule: "bindings of a seat say what another seat waits for", breaks: "are read, changed and reset without saying which seat",
    file: "input/rebinding.ts", edits: [["now?.seat === seat ?", "now !== null ?"]] },
  { rule: "an action listed twice is sampled twice", breaks: "list each action of the page once", file: "internal/input.ts",
    edits: [["[...new Set(sampled([...input.flatMap(", "[...Array.from(sampled([...input.flatMap("]] },
  { rule: "a key two players share is heard twice", breaks: "hears a key that two seats share once",
    file: "internal/node/tree.ts",
    edits: [["const shared = this.page && data === undefined", "const shared = !this.page && data === undefined"]] },

  // What a page makes of a frame before a session has it
  { rule: "a session is sent the frame as it was sampled", breaks: "is sent each seat's frame as the page maps it", file: match,
    edits: [["steer ? steer[\"~arcadekit/Mapping\"](frame, seat) : frame",
      "steer && seat < 0 ? steer[\"~arcadekit/Mapping\"](frame, seat) : frame"]] },
  { rule: "a session keeps the mapping it opened with", breaks: "is sent the stick as the camera turned it", file: match,
    edits: [["      steer = ask(live.input)\n", "      steer ??= ask(live.input)\n"]] },
  { rule: "a mapping that throws takes the page down", breaks: "fails the tick when the mapping throws", file: page,
    edits: [["      return yield* Effect.fail(failed(cause))\n    }\n    for (const match",
      "      return yield* Effect.die(cause)\n    }\n    for (const match"]] },
  { rule: "a mapping moves an axis past its end", breaks: "is sent each seat's frame as the page maps it",
    file: "input/map.ts",
    edits: [["scalar(value as number, action.control.steps)", "scalar(0, undefined) + (value as number)"]] },
  { rule: "a mapping drops what is no axis without a word", breaks: "refuses to be sent anything but axes",
    file: "input/map.ts",
    edits: [["throw new TypeError(`${action?.id ?? name} is not an axis. Only an axis can be mapped`)", "return []"]] },
  { rule: "an axis a wheel is mapped to is held", breaks: "counts every notch of a mapped wheel once",
    file: "input/map.ts",
    edits: [["        else turned[action] = at", "        else if (action in turned) turned[action] = at"]] },
  { rule: "a wheel at rest turns once it is mapped", breaks: "counts every notch of a mapped wheel once",
    file: "input/map.ts",
    edits: [["        if (level(actions[action]) === at) delete turned[action]\n        else turned[action] = at",
      "        turned[action] = at"]] },

  // What a session has confirmed, and what it predicts
  { rule: "a node of the page reads what a session predicts", breaks: both, file: match,
    edits: [["read: read(\"confirmed\")", "read: read(\"now\")"]] },
  { rule: "a node that asks for the prediction is told what is confirmed", breaks: both, file: match,
    edits: [["predicted: read(\"now\")", "predicted: read(\"confirmed\")"]] },
  { rule: "a player is shown what a session has confirmed", breaks: beside, file: match,
    edits: [["latest = { now: running.state, confirmed", "latest = { now: running.confirmed, confirmed"]] },
  { rule: "a view takes the prediction of its session for confirmed",
    breaks: "paints a guess before the room answers and then its correction", page: true, file: "internal/page/views.ts",
    edits: [["find(shown.confirmed.game, node)", "find(shown.now.game, node)"]] },
  { rule: "an earlier tick is shown with the newest commit of its session",
    breaks: "shows a tool an earlier tick of a session as it was kept",
    file: match, edits: [["past ? { seats, now: past, confirmed: past }", "past ? { seats, ...latest }"]] },
  { rule: "a tick without news moves the last step again", breaks: "holds still on a tick that brought no news",
    file: match, edits: [
    ["    before = latest\n    let facts", "    const was = latest\n    let facts"],
    ["    look()\n    return facts", "    look()\n    if (latest?.now.tick !== was?.now.tick) before = was\n    return facts"]
  ] },
  { rule: "what a session confirmed is delivered twice", breaks: "hears each lap of its own player once", file: match,
    edits: [["    now.drain().map(", "    [...now.heard, ...now.drain()].map("]] },
  { rule: "what a session confirmed is never delivered", breaks: "hears each lap of its own player once", file: match,
    edits: [["    now.drain().map(", "    now.drain().slice(0, 0).map("]] },

  // Links
  { rule: "a link never says it is connecting", breaks: "reports connecting, then runs the match", file: match,
    edits: [["status: \"connecting\", member: null }", "status: \"live\", member: null }"]] },
  { rule: "an online session is ticked alone instead of through its link", breaks: "reports connecting, then runs the match",
    file: match, edits: [["    client = joined\n", "    void joined\n"]] },
  { rule: "a page shows the match of a link that is lost", breaks: "has no game to show once the link is lost", file: match,
    edits: [["    projected = undefined\n    before = undefined\n    latest = undefined\n",
      "    projected = undefined\n    before = undefined\n"],
      ["    } else if (running) latest = { now: running.state, confirmed: running.confirmed }\n    else latest = undefined",
        "    } else if (running) latest = { now: running.state, confirmed: running.confirmed }"]] },
  { rule: "a message that was confirmed goes with the link that breaks",
    breaks: "hears what the room confirmed right before the link broke", file: match,
    edits: [["      facts = heard(now)\n      if", "      facts = Exit.isFailure(outcome) ? [] : heard(now)\n      if"]] },
  { rule: "a page stays in the room of a link that broke", breaks: "hands the page what the room confirmed before the link broke",
    file: match, edits: [["    Deferred.doneUnsafe(over, Effect.void)\n", ""]] },
  { rule: "a join outlives the node that asked for it", breaks: "leaves the room when the node that holds the session ends",
    file: page, edits: [["      node.undo.push(stop)\n", "      void stop\n"]] },
  { rule: "a page that closes keeps its links", breaks: "closes the page's links when the page itself goes", file: page,
    edits: [["      tree.close()\n", ""]] },
  { rule: "a room is given the props as the page holds them", breaks: "is the name of the game, and its props", file: match,
    edits: [["encodeProps(compiledOf(game), session.props) : {}",
      "encodeProps(compiledOf(game), session.props) && session.props as never : {}"]] },
  { rule: "a page predicts twelve ticks whatever its room says", breaks: "is how far the page predicts", file: match,
    edits: [["      ...(given.maxPrediction !== undefined && { maxPrediction: given.maxPrediction })\n", ""]] },
  { rule: "a page sees the whole roster at its own stations", breaks: station, file: match,
    edits: [["[{ seat: talks, player: member as PlayerId }]",
      "running!.confirmed.roster.map((player, seat) => ({ seat, player: player as PlayerId }))"]] },
  { rule: "the first station of a machine speaks for every match", breaks: station, file: match,
    edits: [["(stations[talks] ?? stations[0]!).player", "(stations[talks * 0] ?? stations[0]!).player"]] },
  { rule: "the policies of a page never reach the sessions it opens",
    breaks: "runs on a confirmed message and submits its result into the simulation", file: match,
    edits: [["...(policies.length > 0 && { policies })", "...(policies.length < 0 && { policies })"]] },

  // A replicated peer
  { rule: "a peer skips the ticks between its first view and its lead",
    breaks: "sends a frame for every tick after its first view", file: "replication/peer.ts",
    edits: [["          const tick = Math.max(sent + 1, view!.tick + 1)",
      "          const tick = Math.max(sent + 1, view!.tick + lead)"]] },
  { rule: "a held peer forgets what the held ticks would have sent",
    breaks: "reaches the table everyone shares once, and is not lost while the peer holds", file: "replication/peer.ts",
    edits: [["            carried = next\n", "            void next\n"]] },
  { rule: "a replica asks the room for a station even when it wants none", breaks: "asks the room for no station", file: match,
    edits: [["asked(opened, plan.seats)", "asked(opened, stations.length)"]] },
  { rule: "a replicated match holds no station", breaks: "shows the chart its member was sent", file: match,
    edits: [["const member = peer ? peer.player : client?.player", "const member = peer ? null : client?.player"]] },

  // Pausing
  { rule: "a page freezes a session only as it opens", breaks: "pausing stops the night's clock", file: match,
    edits: [["if (plan.mode === \"local\") running?.freeze(frozen)",
      "if (plan.mode === \"local\") running?.freeze(plan.frozen)"]] },
  { rule: "a page cannot pause a match that others share", breaks: online, file: match,
    edits: [["      else (client ?? peer)?.freeze(frozen)\n", ""]] },
  { rule: "a page cannot pause a replicated match", breaks: replicated, file: match,
    edits: [["(client ?? peer)?.freeze(frozen)", "client?.freeze(frozen)"]] },
  { rule: "the link of an online session says nothing of a pause", breaks: online, file: match,
    edits: [["      else tell(client.paused)\n", ""]] },
  { rule: "the link of a replicated session says nothing of a pause", breaks: replicated, file: match,
    edits: [["      else tell(peer.paused)\n", ""]] },
  { rule: "a link says that the match is paused after it went on", breaks: online, file: match,
    edits: [["if (paused === link.paused) return", "if (paused === undefined || paused === link.paused) return"]] },
  { rule: "a replicated peer plays on while the match stands still", breaks: replicated,
    file: "replication/peer.ts", edits: [["          if (tick > pause.at) {", "          if (tick > Infinity) {"]] },

  // What a node of the page started
  { rule: "what a node started goes on without it", breaks: "lets go of what it holds when it ends", file: page,
    edits: [["        fiber.interruptUnsafe()\n", ""], ["        closing.push(Fiber.await(fiber))\n", "        void Fiber\n"]] },
  { rule: "a beat does not wait until what has ended let go of everything",
    breaks: "says nothing while the tick that stopped it is closing a link", file: page,
    edits: [["        closing.push(Fiber.await(fiber))\n", "        void Fiber\n"]] },
  { rule: "a rebind changes every seat", breaks: "rebinds one seat", file: "input/rebinding.ts",
    edits: [["{ ...binding, seat }", "{ action: binding.action, sources: binding.sources }"]] },

  // Saving and resuming a whole session from a page
  { rule: "a session ignores the checkpoint its plan told it to resume from", breaks: "autosaves and resumes after a reload",
    file: "internal/kernel/session.ts",
    edits: [["const anchor = options.checkpoint ?? plan.resume", "const anchor = options.checkpoint"]] },
  { rule: "a refused checkpoint takes down the page instead of its own session",
    breaks: "leaves the session closed and says why when the checkpoint is not this game's", file: match,
    edits: [["      link = { room: null, status: \"rejected\", member: null, reason: cause instanceof Error ? cause.message : String(cause) }",
      "      throw cause"]] },

  // Bounded memory
  { rule: "a drained fact is kept", breaks: "hands each confirmed fact to the page exactly once",
    file: "internal/kernel/session.ts",
    edits: [["    drain: () => heard.splice(0, heard.length),", "    drain: () => heard.slice(0),"]] },
  { rule: "confirmed input grows for the life of the session", breaks: window, file: "internal/kernel/timeline.ts",
    edits: [["        while (confirmedInputs.length > retain) {", "        while (confirmedInputs.length > 1e9) {"]] },
  { rule: "fingerprints grow for the life of the session", breaks: window, file: "internal/kernel/timeline.ts",
    edits: [["            if (fingerprints.size <= retain) break", "            if (fingerprints.size <= 1e9) break"]] },
  { rule: "a forgotten tick answers with the newest input instead", breaks: window, file: "internal/kernel/timeline.ts",
    edits: [["    inputAt: tick => confirmedInputs[tick - oldest],",
      "    inputAt: tick => confirmedInputs[tick - oldest] ?? confirmedInputs.at(-1),"]] },

  // Where a pointer landed: a zone is a region of the page, a surface is the drawing the player aimed at
  { rule: "a surface source answers off the surface too", breaks: surface, file: "input/sampler.ts",
    edits: [
      ["(source.surface !== true || at.on !== undefined)", "(source.surface !== true || at.buttons !== 0)"],
      ["          const at = onSurface()\n", "          const at = onSurface() ?? { x: mouse.x, y: mouse.y }\n"]
    ] },
  { rule: "a surface axis measures from the page rather than from the surface", breaks: surface, file: "input/sampler.ts",
    edits: [["          return at === undefined ? 0 : clamp(2 * at[source.axis] - 1)",
      "          return at === undefined ? 0 : mouse[source.axis]"]] },

  // What is drawn
  { rule: "a node is drawn without what carries it", breaks: "draws each part where the game has it", file: poses,
    edits: [["space.compose(carried, own)", "own"]] },
  { rule: "a node is drawn where the tick left it", breaks: "draws in the order the page says it, each node where it is", file: follow,
    edits: [["then?.type === type ? space.lerp(then.pose, here.pose, alpha)", "then?.type === type ? space.lerp(then.pose, here.pose, alpha && 1)"]] },
  { rule: "a node does not know how large its surface is", breaks: "tells a node how large the surface is", file: "internal/page/surface.ts",
    edits: [["{ alpha, size }, { size,", "{ alpha, size: [0, 0] }, { size,"]] },

  // Nodes of a page that follow the nodes of a game
  { rule: "a node of the game is known by its number", breaks: renumbered, file: follow,
    edits: [["a.saved.id - a.origin.saved.id === b.saved.id - b.origin.saved.id && same(a.origin, b.origin)",
      "a.saved.id === b.saved.id && same(a.origin, b.origin)"]] },
  { rule: "a node is drawn on its way from the one that had its number", breaks: renumbered, file: follow,
    edits: [["id = this.was.at === at ? this.was.id : this.saved.id", "id = this.saved.id"]] },
  { rule: "a value is mixed with that of the node that had its number", breaks: renumbered, file: follow,
    edits: [["const then = earlier && !this.last() ? this.earlier() : undefined",
      "const then = earlier && !this.last() ? { at: this.match.shown()!.before!.now.game!, id: this.saved.id } : undefined"]] },
  { rule: "a node that a rollback brought back goes on ending",
    breaks: "takes back the end of a node that was never gone, and keeps the page node", file: follow,
    edits: [["          known.stop?.()\n", ""]] },
  { rule: "a signal that a correction moves is heard again",
    breaks: "does not hear again what a correction moves to another tick", file: follow,
    edits: [["if (!take(open.length - 1)) told.push(", "if (open.length >= 0) told.push("]] },
  { rule: "what was taken back is forgotten before its tick is settled",
    breaks: "knows what was taken back until its tick is settled", file: follow,
    edits: [["open.filter(it => it.tick > settled)", "open.filter(it => it.tick > settled && it.tick < 0)"]] },
  { rule: "a new listener hears what was there before it listened",
    breaks: "tells a new listener nothing of what was there before it listened", file: follow,
    edits: [["open: this.past.filter(echo => from(key, echo))", "open: this.past.filter(echo => echo.tick < 0 && from(key, echo))"]] },

  // Nodes that draw themselves
  { rule: "a part is drawn as if its carrier stood at the origin of the game",
    breaks: "draws each part where the game has it, and lets the chase camera ride along", file: standing,
    edits: [["inside ? space.relative(stands, pose) : pose", "pose"]] },
  { rule: "a layer is moved by what carries its node", breaks: layered, file: scene,
    edits: [["    const base = picture === outer ? into : picture.nodes, inner = moved ? [] : base, seen = seeing(node, shown)\n",
      "    const base: unknown[] = picture === outer ? into : [], inner = moved ? [] : base, seen = seeing(node, shown)\n    if (picture !== outer) picture.nodes.push(stage.place(\"moved\", above.here, base))\n"]] },
  { rule: "a layer is drawn where its node was added", breaks: "draws the small map in a picture of its own", file: scene,
    edits: [["    pictures.push(picture)\n", "    pictures.unshift(picture)\n"]] },
  { rule: "the last camera is used", breaks: layered, file: scene, edits: [["        if (picture.look) return\n", ""]] },
  { rule: "the opacity of a node replaces that of what is around it", breaks: hides, file: scene,
    edits: [["seen.opacity * own", "own"]] },
  { rule: "a node in a hidden one is drawn", breaks: hides, file: scene,
    edits: [["seen.opacity === undefined || own === undefined ? undefined : seen.opacity * own", "own === undefined ? undefined : (seen.opacity ?? 1) * own"]] },
  { rule: "a node fades only what it says after that", breaks: hides, file: scene,
    edits: [["seen = seeing(node, shown)", "seen = seeing(node, shown), first = shown"],
      ["picture, inner, seen))\n", "picture, inner, node.drawings.slice(0, i).some(({ _tag }) => _tag === \"Item\") ? seen : first))\n"]] },
  { rule: "a hidden node is asked what it draws", breaks: hides, file: scene,
    edits: [["        if (opacity === undefined) return\n", ""], ["opacity === 1 ? all : all.map(", "opacity === undefined ? [] : opacity === 1 ? all : all.map("]] },
  { rule: "what a match is asked jumps from tick to tick", breaks: "is on its way between two ticks, both when it is predicted", file: match,
    edits: [["(earlier && before ? before : latest)", "(earlier && !before ? before : latest)"]] },
  { rule: "a node does not know where it is drawn", breaks: "is where it is drawn, with what it follows", file: place,
    edits: [["rest(node).page ? poseOn(space, node) : poseOf(node, space)", "rest(node).page && !node.shape ? poseOn(space, node) : poseOf(node, space)"]] },
  { rule: "another node of the game is where the game has it, wherever the page draws that game",
    breaks: "gives the place of another node of the game where", file: standing,
    edits: [["origin: inside ? origin : here", "origin: inside ? origin : here && space.identity"]] },
  { rule: "a layer knows another node from the origin of the game", breaks: "gives the place of another node of the game where", file: standing,
    edits: [["layerOf(space, node) ? space.relative(stands, space.identity) : origin", "layerOf(space, node) ? stands && origin : origin"]] },
  { rule: "a node that is where another one is asks itself", breaks: "can be where another node is, of the game or of the page", file: standing,
    edits: [["return space.compose(originOf(", "return stand(space, asker, above, tree.alpha, false) && space.compose(originOf("]] },
  { rule: "a whole match answers with what it predicts where the confirmed tick is asked for",
    breaks: "is what the room has confirmed, where the page has predicted more", file: match,
    edits: [["[agreed ? \"confirmed\" : what]", "[agreed && what === \"confirmed\" ? \"confirmed\" : what]"]] },
  { rule: "another node with the same number is taken for the one that is confirmed",
    breaks: "is nothing for a node that never was, also when its number went to another one", file: follow,
    edits: [[" && born!.tick === own.tick && born!.random === own.random", " && born !== own"]] },
  { rule: "a node reads the cost of another surface", breaks: "is the one that is drawn now", file: "browser/Browser.ts",
    edits: [["if (node.tree.screen) return node.tree.screen", ""]] },
  { rule: "a node draws with what is not loaded yet", breaks: "shows nothing, and asks for nothing, until", file: scene,
    edits: [["ready ? contents(painter, root, at, over) : { nodes: [], behind: undefined }", "ready || !ready ? contents(painter, root, at, over) : { nodes: [], behind: undefined }"]] },
  { rule: "the layer of a space holds the plane as well", breaks: "does not move the plane with what stands in space", file: standing,
    edits: [[" && by.renderer.stage.space === space)", " && by.renderer.stage.space !== undefined && space !== undefined)"]] },
  { rule: "what is said first is behind, whether it is flat or not", breaks: "draws the plane over what is in space", file: scene,
    edits: [[".sort((a, b) => Number(flat(a)) - Number(flat(b)))", ""]] },
  { rule: "a plane hides the world without a word", breaks: "says so when the plane would hide the space", file: scene,
    edits: [["if (below && !over && opaque) {", "if (below && !over && opaque === null) {"]] },
  { rule: "two renderers draw one plane", breaks: "says so when two renderers draw the plane", file: scene,
    edits: [["else if (other.by.renderer.stage !== stage) {", "else if (other.by === undefined) {"]] },
  { rule: "the plane and the space of one canvas share their names",
    breaks: "gives one renderer for both a single list", file: scene,
    edits: [["over ? `layer/plane/${picture.key}` : `layer/${picture.key}`", "`layer/${picture.key}`"]] },
  { rule: "a number of the game jumps from tick to tick",
    breaks: "moves everything with the display between two ticks, also a number of the game", file: scene,
    edits: [["  tree.alpha = at.alpha\n", "  tree.alpha = at.alpha * 0 + 1\n"]] },
  { rule: "a node that is nowhere is drawn where its carrier is", breaks: nowhere, file: standing,
    edits: [["if (placed === undefined) return undefined\n    moved = moved ? space.compose(moved, placed) : placed",
      "if (placed !== undefined) moved = moved ? space.compose(moved, placed) : placed"]] },

  // Particles
  { rule: "particles go where their node goes", breaks: "are born where the game has it, and stay there while it goes on", file: scene,
    edits: [["if (!drawing.stays) into.push", "if (!drawing.stays || shapes.length > 0) into.push"]] },
  { rule: "particles are drawn from the corner of whatever surface shows them",
    breaks: "are where they were on a surface that shows only a part of the page", file: scene,
    edits: [["const all = standing(space, node, at.alpha)", "const all = standing(space, node, at.alpha) && here"]] },
  { rule: "particles are in the picture around the layer of their node", breaks: "keep their place among what the others draw", file: standing,
    edits: [["layer = layerOf(space, node) !== undefined,", "layer = layerOf(space, node) !== undefined && first,"]] },
  { rule: "a node that drains goes on emitting", breaks: "keep their node until the last of them is gone", file: particles,
    edits: [["rate !== 0 && !drained && waiting.size === 0", "rate !== 0 && !drained"]] },
  { rule: "a node that has drained emits again", breaks: "emit only bursts once their node has drained them", file: particles,
    edits: [["rate !== 0 && !drained && waiting.size === 0", "rate !== 0 && (drained || waiting.size === 0)"]] },
  { rule: "a node that came back emits nothing more", breaks: "goes on emitting when a rollback brings back the node", file: particles,
    edits: [["Effect.sync(() => { waiting.delete(done) })", "Effect.sync(() => { drained = waiting.has(done) })"]] },
  { rule: "a node is empty while a burst is still to come", breaks: "can be waited for by a node that then ends itself", file: particles,
    edits: [["emitter.count === 0 && bursts.length === 0", "emitter.count === 0 || bursts.length < 0"]] },
  { rule: "a burst does not turn with its place", breaks: "leave in the direction of the node, and a burst from a place beside it", file: particles,
    edits: [["one.at ? space.compose(at, whole(one.at)) : at", "one.at ? whole(one.at) : at"]] },
  { rule: "a view changes the page while it is drawn", breaks: "cannot be emitted while the page is drawn", file: particles,
    edits: [["        touch(node)\n", "        if (node.freed) touch(node)\n"]] },
  { rule: "a particle jumps from tick to tick", breaks: "a particle is drawn on its way between two ticks", file: "particles/pool.ts",
    edits: [["return born ? left : 0", "return born ? 0 : left"]] },
  { rule: "a particle is there before it is born", breaks: "a particle is drawn on its way between two ticks", file: "particles/pool.ts",
    edits: [["out.size = born ? small + (large - small) * t : 0", "out.size = small + (large - small) * t"]] },

  { rule: "a node of a game is where an effect says", breaks: placedOnce, file: "internal/node/place.ts",
    edits: [["    pageOf(node)\n    open(node)\n", "    if (node.tree.page) pageOf(node)\n    open(node)\n"]] },
  { rule: "a node has two places", breaks: placedOnce, file: "internal/node/place.ts",
    edits: [["    pageOf(node)\n    open(node)\n", "    pageOf(node)\n"]] },
  { rule: "a node that follows is not given what the page provides", breaks: nowhere, file: "internal/node/tree.ts",
    edits: [["parent.join ? Effect.succeed(parent.services)", "parent.join ? Effect.succeed(this.services)"]] },
  { rule: "a node keeps what it loaded after its end",
    breaks: "gives back what a node loaded when the node ends", file: "Node.ts",
    edits: [["fork(node, Effect.flatMap(Effect.exit(acquire(ref))", "fork(node.tree.root, Effect.flatMap(Effect.exit(acquire(ref))"]] },
  { rule: "what could not be loaded is never there and nobody says why",
    breaks: "gives back what a node loaded when the node ends", file: "Node.ts",
    edits: [["loaded ? Effect.orDie(loaded) : Effect.undefined", "loaded && Exit.isSuccess(loaded) ? Effect.orDie(loaded) : Effect.undefined"]] },

  // What a page samples and draws in a browser
  { rule: "the button that opened a rebind answers it", breaks: "the button that opened a rebind is not its answer",
    page: true, file: "internal/kernel/station.ts",
    edits: [["!known?.has(index)", "index >= 0 || !known"]] },
  { rule: "a pad the browser lists late loses its first press", breaks: "the first press of a pad the browser had not listed yet",
    page: true, file: "internal/kernel/station.ts",
    edits: [["!known?.has(index)", "known !== undefined && !known.has(index)"]] },
  { rule: "a drag is lost at the edge of the game", breaks: "a drag that leaves the game still steers", page: true,
    file: "browser/surface.ts",
    edits: [["if (grabbed.has(event.pointerId) && !event.composedPath()", "if (grabbed.size < 0 && !event.composedPath()"]] },
  { rule: "a surface never fades, because its own node is always behind", breaks: "fades when another node draws the back",
    page: true, file: scene, edits: [["behind ??= node.id", "behind = root.id"]] },
  { rule: "a picture fades in from nothing", breaks: "opens its devices and shows nothing until", page: true,
    file: "internal/page/surface.ts", edits: [["if (!ready) return", "if (!ready && !box) return"]] },
  { rule: "a node never hears what the card needed", breaks: "tells its nodes how large it is and what a draw took", page: true,
    file: "internal/page/surface.ts", edits: [["{ ...frame.at, gpuCost }", "{ ...frame.at, gpuCost: gpuCost && undefined }"]] },
  { rule: "a world that comes late covers the plane", breaks: "puts a world that comes late behind", page: true,
    file: "internal/page/surface.ts", edits: [["put(flat)", "put(flat || true)"]] },
  { rule: "a canvas stays when its surface goes", breaks: "takes its canvases with it", page: true,
    file: "internal/page/surface.ts", edits: [["one => Effect.sync(() => one.remove())", "() => Effect.void"]] },
  { rule: "a surface shows the newest tick while a tool looks at an earlier one", breaks: "draws the game as it was, for a tool that shows an earlier tick",
    page: true, file: "internal/page/surface.ts", edits: [["tree.past = frame.past", "tree.past = undefined"]] },
  { rule: "a value is the newest one in an earlier tick", breaks: "draws the game as it was, for a tool that shows an earlier tick",
    page: true, file: match, edits: [["return match.past ?? (", "return ("]] },
  { rule: "a node is drawn in a tick before it came", breaks: "draws the game as it was, for a tool that shows an earlier tick",
    page: true, file: standing, edits: [["if (own && !own.drawn()) return undefined\n", ""]] },
  { rule: "a picture sticks out of its round corners", breaks: "lets the page round its corners", page: true,
    file: "internal/canvas.ts", edits: [["box.style.overflow = \"clip\"", "box.style.overflow = \"\""]] },
  { rule: "a pointer over the plane is over no picture", breaks: "is one thing to a keyboard, a pointer", page: true,
    file: "browser/surface.ts",
    edits: [["target.closest<HTMLElement>(\"[data-arcadekit-surface]\") ?? target.closest(\"canvas\")",
      "target.closest(\"[data-arcadekit-surface]\") ? null : target.closest(\"canvas\")"]] },
  { rule: "a missing renderer is a bug of the game", breaks: "a renderer the machine does not have", page: true, file: painting,
    edits: [["reason instanceof Asset.LoadError || reason instanceof Unavailable", "reason instanceof Asset.LoadError"]] },
  { rule: "a view shows the first of its nodes only", breaks: "two nodes of one class hear only their own player", page: true,
    file: "internal/page/screen.ts",
    edits: [["placed(found.live, views).map(",
      "placed(found.live, views).slice(0, 1).map("]] },
  { rule: "a frame draws the earlier tick that a tool showed before", breaks: "draws the game as it was, for a tool",
    page: true, file: painting, edits: [["spot.node)) frame = latest\n", "spot.node)) void latest\n"]] },
  { rule: "what the surfaces of a game share goes before them",
    breaks: "a renderer keeps what its surfaces share until the last one has closed",
    page: true, file: "browser/Browser.ts",
    edits: [["const shared = yield* Scope.fork(yield* Effect.scope)", "const shared = yield* Effect.scope"]] },
  { rule: "a time of the card that its clock rounds to zero says nothing was drawn",
    breaks: "a draw too short for the clock of the card still counts", page: true, file: painting,
    edits: [["Math.max(spent, leastCost)", "spent"]] },
  { rule: "a picture that cannot be loaded is a bug of the game", breaks: "ends the page with the error of the store", page: true,
    file: painting, edits: [["cause instanceof NodeFailed ? cause.cause : cause", "cause instanceof NodeFailed ? cause : cause"]] }
]

const suites = [
  "test/harbor-page.test.ts", "test/seats.test.ts", "test/ui-input.test.ts", "test/page-nodes.test.ts", "test/page-confirmed.test.ts", "test/page-steering.test.ts",
  "test/page-feeds.test.ts", "test/node-between.test.ts", "test/page-pause.test.ts", "test/node-drawing.test.ts",
  "test/node-follow.test.ts", "test/node-follow3d.test.ts", "test/node-bind.test.ts", "test/node-surface.test.ts", "test/node-reading.test.ts",
  "test/node-particles.test.ts", "test/particles.test.ts",
  "test/session-joining.test.ts", "test/session-link.test.ts", "test/session-memory.test.ts", "test/session-online.test.ts",
  "test/session-policy.test.ts", "test/session-replica.test.ts", "test/session-save.test.ts", "test/timers.test.ts",
  "test/actions.test.ts"
]

const pages = [
  "test/browser/input.test.ts", "test/browser/page-renderers.test.ts", "test/browser/gpu-cost.test.ts",
  "test/browser/surface.test.ts", "test/browser/page-assets.test.ts",
  "test/browser/confirmed.test.ts"
]

sabotage({ name: "page", rules, suites, pages })
