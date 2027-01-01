/** The rules of land in a match: one ground that bodies stand on, that a save finds again, and that is drawn where it is. */
import { type Sabotage, sabotage } from "./sabotage.ts"

const ground = "land/ground.ts", node = "land/node.ts", text = "land/text.ts", bodies = "physics/internal/nodes.ts", frames = "physics/internal/frames.ts"
const lands = "./packages/jolt/src/internal/lands.ts", engine = "./packages/jolt/src/internal/engine.ts"
const world = "./packages/jolt/src/internal/world.ts", asking = "./packages/jolt/src/internal/queries.ts"
const drawn = "./packages/three/src/land.ts", nodes = "./packages/three/src/Draw3D.ts"

const value = "land/value.ts", geometry = "internal/geometry.ts"

const refuses = "refuses land that does not make one ground"
const wakes = "wakes what lies on the ground that changes", atOnce = "gives `Land.at` the new ground at once", rolls = "rolls back a crater that was only guessed"
const saves = "goes on the same way from every save, which has the tiles that changed", damaged = "is refused when it has"
const everySave = "goes on the same way from every save"
const telling = "server/telling.ts", showing = "server/showing.ts", missing = "physics/internal/missing.ts"
const guessed = "takes no bytes for a crater that it saw coming", fewTiles = "is told and compared without a look at all of its tiles"
const waits = "holds bodies and rules there", meshAhead = "goes out beside the ticks", forgets = "forgets geometry when it has much of it"
const missed = "is missed by every rule that asks for its body", letsGo = "does not let go of what lies on it"
const inStates = "waits for a mesh in its states too", noLonger = "does not wait for a mesh that its player may not know", first = "is missed by whoever takes the first of its class"
const gone = "is not gone for whoever has a reference to it", cast = "is the cast or the mode of its holder", inPlane = "is missed in the plane by every rule", branch = "is not missed by whoever asks for the branch of a player"
const behind = "leaves no names of tiles behind"
const near = "is missed by whoever looks for one near them", entities = "leaves a world of entities as it was"
const triangles = "draws the triangles that bodies stand on"
const again = "makes only the meshes again whose heights are others"

const rules: readonly Sabotage[] = [
  // One ground
  { rule: "lands have cells of different sizes", breaks: refuses, file: ground, edits: [["if (one.land.cell !== cell)", "if (one.land.cell < 0)"]] },
  { rule: "the corners of two lands do not meet", breaks: refuses, file: ground, edits: [["if (!Number.isInteger(own - other))", "if (!Number.isFinite(own - other))"]] },
  { rule: "two lands lie over each other", breaks: refuses, file: ground, edits: [["if (left < right && near < far)", "if (left < right && near < far && left > far + 1e9)"]] },
  { rule: "two lands have another border", breaks: refuses, file: ground, edits: [["if (one === two) continue", "if (one !== two || one === two) continue"]] },
  { rule: "a match has more land than a solver takes", breaks: refuses, file: ground, edits: [["if (to - from > span)", "if (to - from > span * 100)"]] },
  { rule: "land is so far away that its numbers get coarse", breaks: refuses, file: ground, edits: [["const reach = 2 ** 20", "const reach = 2 ** 30"]] },
  { rule: "some players stand on land that others do not know", breaks: "refuses a wrong surface, and a land that some players", file: ground, edits: [["if (at.hidden.some(", "if (at.hidden.length > 99 && at.hidden.some("]] },
  { rule: "the field of a tile misses the corners after it", breaks: "answers a ray as", file: ground, edits: [["const corners = size + 3", "const corners = size + 3, last1 = size"], ["Math.min(corners - 1, one.x + one.wide - x)", "Math.min(last1, one.x + one.wide - x)"]] },
  { rule: "a hole is ground", breaks: "lets a body fall through a hole", file: ground, edits: [["if (height !== hole) all[b * corners + a] = height / fine * this.cell", "all[b * corners + a] = height === hole ? 0 : height / fine * this.cell"]] },
  { rule: "a hole of one land hides the ground of the next", breaks: "has the ground of either land on their border", file: ground, edits: [["if (here._tag === \"Ground\") return here", "if (here._tag !== \"Outside\") return here"], ["if (!found || here._tag === \"Hole\") found = here", "found ??= here"]] },

  // The match
  { rule: "a match is asked for its land before it has any", breaks: "asks the match only when it runs", file: node, edits: [["if (node.tree.making > 0 && !node.tree.page)", "if (node.tree.making > 99 && !node.tree.page)"]] },
  { rule: "a save is loaded on other land", breaks: "asks for the land of the save", file: text, edits: [["if (from !== first.name)", "if (from.length > 99)"]] },
  { rule: "a land takes any surface", breaks: "refuses a wrong surface", file: node, edits: [["groups = Groups.all } = check(options)", "groups = Groups.all } = check.length < 0 ? check(options) : options"]] },
  { rule: "a save forgets the land of the step", breaks: "saves the land that bodies stood on", file: bodies, edits: [["lands.same(stood, now) ? data :", "lands.same(stood, now) || now ? data : stood ? data :"]] },
  { rule: "a match with land alone does not step", breaks: "has no ground in a gap", file: bodies, edits: [[" && (!lands || lands.same(ground, groundOf(before)))) return Effect.void", ") return Effect.void"]] },
  { rule: "a loaded frame stands on nothing", breaks: everySave, file: frames, edits: [["links: freeze(links), contacts, ground }", "links: freeze(links), contacts, ground: ground && undefined }"]] },

  // A change
  { rule: "only one of two lands gets a crater", breaks: atOnce, file: node, edits: [["return Effect.forEach(lands, ", "return Effect.forEach(lands.slice(0, 1), "]] },
  { rule: "a land is changed while a node is made", breaks: "says what is wrong", file: node, edits: [["const tree = running(node, \"Land.change changes\", \"Use `Land.edit` before `Land.add`\")", "const tree = rest(node)"]] },
  { rule: "a tick that runs again makes another land", breaks: rolls, file: value, edits: [["if (before && differing(before, now).length === 0) return before", "if (before === now) return before"]] },
  { rule: "a crater wakes all of its tile", breaks: wakes, file: ground, edits: [["return { x: x + box.x, z: z + box.z, right: x + box.right, low: z + box.low }", "return { x: x + 0 * box.x, z, right: x + size, low: z + size }"]] },
  { rule: "bodies sleep on over a crater", breaks: wakes, file: ground, edits: [["return differing(piece.land, was.land).map(at => {\n        const box", "return differing(piece.land, was.land).slice(99).map(at => {\n        const box"]] },
  { rule: "the tile before a crater keeps its border", breaks: atOnce, file: ground, edits: [["const first = (at: number) => Math.ceil((at - size - 1) / size)", "const first = (at: number) => Math.floor(at / size)"]] },
  { rule: "a save says that a land has not changed", breaks: saves, file: text, edits: [["return at.length === 0 ? first.name", "return at.length < 99 ? first.name"]] },
  { rule: "a crater that was filled again stays a change", breaks: "writes the land that `make` gave again", file: "land/tile.ts", edits: [["=> a === b || a.digest.every((word, i) => word === b.digest[i])", "=> a === b"]] },
  { rule: "a save says that bodies stood on the land of now", breaks: saves, file: ground, edits: [["return alike(piece, found) ? node :", "return found.land !== land || alike(piece, found) ? node :"]] },
  { rule: "a tile that is missing is that of the first land", breaks: "is refused when it names a tile that did not come along", file: geometry, edits: [["  if (!geometry?.tile) throw lacking(name, node)\n  return geometry.tile\n", "  if (!geometry && !node) throw lacking(name, node)\n  return geometry?.tile as Tile\n"], ["    if (first) throw lacking(...first)", "    if (first && this.all.size < 0) throw lacking(...first)"]], also: { file: text, edits: [["    const i = at[n]!, right", "    if (!tile) return [-1, tile]\n    const i = at[n]!, right"]] } },
  { rule: "a save has a tile twice", breaks: `${damaged} the same number twice`, file: text, edits: [["i <= (at[n - 1] ?? -1)", "i < (at[n - 1] ?? 0)"]] },
  { rule: "a tile reaches over the border of its land", breaks: `${damaged} a tile where the land ends`, file: text, edits: [["if (tile.heights.some(", "if (tile.heights.length < 9 && tile.heights.some("]] },
  { rule: "only the first of two lands is asked for a new border", breaks: "is refused in the tile of the second one", file: ground, edits: [["...others.get(b)!]", "...others.get(b)!.slice(99)]"]] },
  { rule: "only the second of two lands is asked for a new border", breaks: "is refused in the tile of the first one", file: ground, edits: [["[...others.get(a)!, ", "[...others.get(a)!.slice(99), "]] },
  { rule: "land that was refused is fine in the next tick", breaks: "is refused at the corner of four lands", file: ground, edits: [["  check(ground, nodes, found ?? before, !patchy(tree))\n", "  last.set(tree, ground)\n  check(ground, nodes, found ?? before, !patchy(tree))\n"]] },
  { rule: "a crater asks for the name of all the land", breaks: "looks at the tiles of a crater and at no other", file: value, edits: [["    sealed(this)\n", "    sealed(this)\n    void this.name\n"]] },

  // Whoever joins
  { rule: "tiles go in any order", breaks: "sends the tiles around the player", file: "server/dues.ts", edits: [["for (const piece of differing(now, first)) reach(", "for (const piece of differing(now, first)) if (eyes.length > 99) reach("]] },
  { rule: "a joiner gets all tiles of the land", breaks: "sends whoever joins the tiles that changed", file: text, edits: [["const at = differing(land, first), { tiles } = partsOf(land)", "const { tiles } = partsOf(land), at = differing(land, first).length === 0 ? [] : tiles.map((_, i) => i)"]] },
  { rule: "whoever comes back gets all changed tiles again", breaks: "goes on with the craters while somebody loads", file: "server/authority.ts", edits: [["new Sending(new Set(guest.holds))", "new Sending(new Set([...guest.holds ?? []].slice(0, 1)))"]] },
  { rule: "the names of tiles do not fit in a greeting", breaks: "has room in a greeting for the names", file: "internal/kernel/wire.ts", edits: [["maxHolds * 27", "maxHolds * 26"]] },
  { rule: "a mesh is a tile of a land", breaks: "takes no tile of a land for a mesh", file: "physics/3d/Shape.ts", edits: [["!isTile(value[key]) && ", "(isTile(value[key]) || true) && "]] },

  // A game with server authority
  { rule: "a page compares the borders of two lands", breaks: "comes for one land ahead of the next", file: ground, edits: [["if (!borders) continue", "if (!borders && cell < 0) continue"]] },
  { rule: "a page does not know where a tile is missing", breaks: "is that of the room, or waits", file: showing, edits: [["areas.push(...tiles.areas)", "areas.push(...tiles.areas.slice(99))"]] },
  { rule: "land comes from far away first", breaks: "comes with the nearest first after 500 craters", file: telling, edits: [["away: awayFromBox(eyes(), pieces.box(now, piece))", "away: -awayFromBox(eyes(), pieces.box(now, piece))"]] },
  { rule: "a page takes the same land for another one", breaks: guessed, file: value, edits: [["sameGrid(this.#grid, that.#grid) && differing(this, that).length === 0", "sameGrid(this.#grid, that.#grid) && this === that"]] },
  { rule: "the room looks for nodes in all heights of a land", breaks: fewTiles, file: "internal/node/part.ts", edits: [["value === null || isSealed(value) ||", "value === null || isSealed({}) ||"]] },
  { rule: "the room looks for meshes in all heights of a land", breaks: fewTiles, file: geometry, edits: [["one === null || isSealed(one)", "one === null || isSealed({})"]] },
  { rule: "a mesh goes to whoever may not know its node", breaks: "shows in nothing to a player who may not know its node", file: telling, edits: [["if (!mayKnow(live) ||", "if (!mayKnow(live) && cell === -1 ||"]] },
  { rule: "a page names no tile that it made", breaks: guessed, file: "server/attend.ts", edits: [["named, showing.guessed(),", "named, showing.guessed().slice(99),"]], also: { file: showing, edits: [["return names\n  }\n  /** Geometry", "return names.slice(99)\n  }\n  /** Geometry"]] } },
  { rule: "a page does not keep what it made", breaks: guessed, file: showing, edits: [["this.geometry.get(name) ?? this.made.get(name)?.geometry", "this.geometry.get(name)"]] },
  { rule: "the room sends what a page has made", breaks: guessed, file: telling, edits: [["(this.guesses.get(name) ?? -1) >= tick", "(this.guesses.get(name) ?? -1) > tick + 9999"]] },
  { rule: "a new node goes out ahead of the geometry in its props", breaks: meshAhead, file: telling, edits: [["filter(({ geometry }) => !there(geometry.name))", "filter(({ geometry }) => !there(geometry.name) && geometry.name === \"\")"]] },
  { rule: "a page is not told where a node is that is held back", breaks: missed, file: telling, edits: [["for (const area of areas) told.set(", "for (const area of areas.slice(99)) told.set("]] },
  { rule: "a new node goes out ahead of the geometry in its states", breaks: inStates, file: telling, edits: [["waits = piece === undefined && top.parent", "waits = cell === undefined && top.parent"], ["needs.filter(({ node, piece }) => {", "needs.filter(({ node, cell }) => {"]] },
  { rule: "a new node waits for its land", breaks: noLonger, file: telling, edits: [["waits = piece === undefined && top.parent", "waits = top.parent"], ["needs.filter(({ node, piece }) => {", "needs.filter(({ node }) => {"]] },
  { rule: "only the body of the first node counts of those that are held back", breaks: missed, file: telling, edits: [["[...areasOf(node),", "[...node === top ? areasOf(node) : [],"]] },
  { rule: "the land of a node that is held back is no ground", breaks: missed, file: telling, edits: [["...piecesIn(node).map(({ cell, pieces }) => pieces.around(", "...piecesIn(node).slice(99).map(({ cell, pieces }) => pieces.around("]] },
  { rule: "a page is not told of what class a node is that is held back", breaks: missed, file: telling, edits: [["of [node.kind.key, ...[...node.parts.keys()]", "of [...[...node.parts.keys()]"]] },
  { rule: "a page is not told what parts a node has that is held back", breaks: near, file: telling, edits: [["[...node.parts.keys()].flatMap(", "[...node.parts.keys()].slice(99).flatMap("]] },
  { rule: "what a mode declares that is held back is a part of the mode", breaks: cast, file: telling, edits: [["ofClass(part, actor(node).kind.key)", "ofClass(part, (actor(node), node).kind.key)"]] },
  { rule: "the members of a group are all there though one is held back", breaks: first, file: "internal/node/branches.ts", edits: [["        tree.needs(kind.key)\n", ""]] },
  { rule: "a player has no branch when that of another one is held back", breaks: branch, file: "internal/node/branches.ts", edits: [["        const found = here().find(is)\n", "        tree.needs(kind.key)\n        const found = here().find(is)\n"]] },
  { rule: "a player has no branch while it is held back", breaks: branch, file: "internal/node/branches.ts", edits: [["if (!found && !tree.hides?.get(kind.key)) tree", "if (found && !tree.hides?.get(kind.key)) tree"]] },
  { rule: "a branch of a class that hides is missed also when it is here", breaks: branch, file: "internal/node/known.ts", edits: [["Option.isNone(found) && mayHide(tree, type)", "(Option.isNone(found) || tree.short(type)) && mayHide(tree, type)"]] },
  { rule: "`Node.known` is about what is late too", breaks: first, file: "Node.ts", edits: [["  tree.needs(type.key)\n", ""]] },
  { rule: "the first of a class that hides is the first that is here", breaks: first, file: "internal/node/known.ts", edits: [["tree.hides?.get(type) && tree.short(type) ?", "tree.hides?.get(type) === null && tree.short(type) ?"]] },
  { rule: "a page confirms an answer without the nodes that are held back", breaks: first, file: "internal/node/tree.ts", edits: [["return lacks !== nothing && this.exact && (", "return lacks !== nothing && this.predicting && ("]] },
  { rule: "a node that is held back has no pose", breaks: gone, file: "internal/node/tree.ts", edits: [["    this.needs(type)\n", "    if (type !== undefined) this.needs(type)\n"]] },
  { rule: "a node that is held back is no part of what names it", breaks: gone, file: "internal/node/tree.ts", edits: [["    this.needs(type)\n", "    if (type === undefined) this.needs(type)\n"]] },
  { rule: "a node has no part that is in a mode which is held back", breaks: cast, file: "Node.ts", edits: [["if (it.join) modeOf(it, type)", "if (it.join && type === \"\") modeOf(it, type)"]] },
  { rule: "nothing is cast while a cast is held back", breaks: cast, file: "internal/node/mode.ts", edits: [["if (!on && !holder.freed) holder", "if (!on && holder.freed) holder"]] },
  { rule: "a body in the plane is held back and nobody is told where", breaks: inPlane, file: missing, edits: [["...flat ? [", "...flat && node.id < 0 ? ["]] },
  { rule: "a question looks where something is missing for the other dimension", breaks: inPlane, file: missing, edits: [["if ((area.of === \"plane\") !== (dimension === 2)) return Infinity", "if (dimension < 2) return Infinity"]] },
  { rule: "a player is told that something is held back that they may not know", breaks: "says nothing to a player of what is hidden in it", file: telling, edits: [["if (!knows(node.id) || node.freed) continue", "if (!knows(node.id) && node.freed) continue"]] },
  { rule: "a room that forgets takes it that what it named went out", breaks: "comes also when both ends forget much", file: telling, edits: [[".filter(this.kept))\n", ")\n"]] },
  { rule: "a rule reads what was there before the mesh that is late", breaks: "has no numbers for a rule", file: "internal/node/tree.ts", edits: [["return this.exact ? this.lack() : lacks.values.get(value)", "return this.exact && !this.predicting ? this.lack() : lacks.values.get(value)"]] },
  { rule: "a page confirms what was there before the mesh that is late", breaks: "never confirms a mesh beside a number", file: "internal/node/tree.ts", edits: [["return this.exact ? this.lack() : lacks.values.get(value)", "return this.predicting ? this.lack() : lacks.values.get(value)"]] },
  { rule: "a body falls through one whose mesh is late", breaks: letsGo, file: showing, edits: [["areas.push(inSpace(stood(node, Node3D.space)!, reach))", "if (reach < 0) areas.push(inSpace(stood(node, Node3D.space)!, reach))"]] },
  { rule: "a solver takes a body whose mesh is late", breaks: letsGo, file: bodies, edits: [["node.tree.whole(node.cells[kind.at]) as B", "node.cells[kind.at] as B"]] },
  { rule: "a solver lets go of what lies on a body that gets its mesh", breaks: letsGo, file: showing, edits: [["      if (was && bodyOf(node)?.at === cell) this.known = false\n", ""]] },
  { rule: "a body moves that hangs on one that is held back", breaks: "holds what hangs on its body", file: bodies, edits: [["classes.has(key) && body.joints", "classes.has(\"\") && body.joints"]] },
  { rule: "the nearest one is found though some are held back", breaks: near, file: "internal/node/near.ts", edits: [["tree.needs(ofClass(name, type.key))", "void ofClass"]] },
  { rule: "a unit walks as if nobody were held back", breaks: near, file: "navigation/Avoidance.ts", edits: [["  tree.needs(Key)\n", ""]] },
  { rule: "nobody sees a node though some eyes are held back", breaks: near, file: "spatial/Sight2D.ts", edits: [["  tree.needs(name)\n", ""]] },
  { rule: "the systems of a world go on from what was there before", breaks: entities, file: "ecs/internal/node.ts", edits: [["within(tx => tx.execute(frame), world.begin(tree.answer(", "within(tx => tx.execute(frame), world.begin(tree.whole("]] },
  { rule: "a value that is late is compared as if it had come", breaks: entities, file: "server/guess.ts", edits: [["if (isLate(cell) || isLate(other)) return false", "if (isLate(cell) && !isLate(cell) && isLate(other)) return false"]] },
  { rule: "a page waits forever for a tile that it made elsewhere", breaks: "gets it also when it makes the same ground elsewhere", file: showing, edits: [["      if (known) this.give(geometry)\n", ""]] },
  { rule: "a page keeps what it guessed before it knew that something is missing", breaks: "is missed at once by what the page has run ahead", file: showing, edits: [["view.lacks === sure.lacks)", "view.lacks !== null)"]] },
  { rule: "a reference stays nowhere when its node has come", breaks: meshAhead, file: telling, edits: [["if (came.size > 0) for", "if (came.size > 99) for"]] },
  { rule: "a body moves where something is missing", breaks: waits, file: bodies, edits: [["(areas.length > 0 && wayTo(areas", "(areas.length > 99 && wayTo(areas"]] },
  { rule: "a question goes through what is missing", breaks: waits, file: bodies, edits: [["if (way !== Infinity && far(answer) > way) tree.lack()", "if (way < 0 && far(answer) > way) tree.lack()"]] },
  { rule: "a hit in front of what is missing counts for nothing", breaks: waits, file: bodies, edits: [["far(answer) > way) tree.lack()", "far(answer) > -1) tree.lack()"]] },
  { rule: "a body says what it touches where something is missing", breaks: "does not say what a body touches there", file: bodies, edits: [[".filter(ref => tree.byId.get(ref.node)?.freed === false))", ".filter(ref => tree.byId.get(ref.node)?.freed === false), () => 0)"]] },
  { rule: "a cast is as thin as a ray where something is missing", breaks: waits, file: missing, edits: [["around + (shape ? radiusOf(shape) : 0)", "around + (shape ? 0 * radiusOf(shape) : 0)"]] },
  { rule: "`Land.at` tells the old ground where it is missing", breaks: waits, file: ground, edits: [["landsIn(tree, circle).length > 0 ?", "(circle ? landsOf(tree) : []).length > 0 ?"]] },
  { rule: "a page digs in ground that is missing", breaks: waits, file: node, edits: [["landsIn(tree, circle)", "landsIn(tree, { ...circle, x: Infinity })"]] },
  { rule: "a view waits for the ground as a rule does", breaks: waits, file: "internal/node/tree.ts", edits: [["return this.exact ? this.missing : nothing.areas", "return this.missing"]] },
  { rule: "a missing tile ends at its border", breaks: waits, file: ground, edits: [["min: { x: min.x - cell, z: min.z - cell }", "min: { x: min.x, z: min.z }"]] },
  { rule: "a page keeps the names of tiles that never come, for as long as it waits for others", breaks: behind, file: showing, edits: [["? this.enough : 0)", "? this.enough * 1e9 : 0)"]] },
  { rule: "a page keeps the names of tiles that never came once it waits for nothing", breaks: behind, file: showing, edits: [["? this.enough : 0)", "? this.enough : Infinity)"]] },
  { rule: "only the room forgets", breaks: forgets, file: showing, edits: [["if (!(has & Has.forget)) return", "if (has >= 0) return"]] },
  { rule: "a link never forgets", breaks: forgets, file: telling, edits: [["sending.size > this.most && !sending.amid", "sending.size > this.most * 99 && !sending.amid"]] },
  { rule: "a page draws a tile again that it guessed right", breaks: "in a game with server authority, draws a crater", file: showing, page: true, edits: [["this.geometry.get(name) ?? this.made.get(name)?.geometry", "this.geometry.get(name)"]] },

  // Jolt
  { rule: "what came near new land is not asked again", breaks: "holds a body at the height", file: engine, edits: [["return again ? undefined : count", "return again && count < -9 ? undefined : count"]] },
  { rule: "a question that came near new land is not asked again", breaks: "meets the land with a long ray", file: asking, edits: [["if (!world.met()) return found", "if (!world.met() || found > -9) return found"]] },
  { rule: "bodies sleep on where their land was", breaks: "wakes what lay on a land that goes", file: engine, edits: [["if (!first || !second) woken.push(first ? b.index : a.index)", "if ((!first || !second) && !went.length) woken.push(first ? b.index : a.index)"], ["of areas) native.stir(", "of areas.slice(99)) native.stir("]] },
  { rule: "bodies go on with a surface that is gone", breaks: "lets a body fall when the same land comes with groups", file: ground, edits: [["this.differs(kin, true)", "this.differs(kin, false)"]] },
  { rule: "hits name no land", breaks: "rolls over the border of two lands", file: world, edits: [["(({ entity }) => entity.index === index)", "(({ entity }) => entity.index === index && index < 0)"]] },
  { rule: "a solver keeps its land after its scope", breaks: "gives its memory back", file: engine, edits: [["      lands.free()\n", ""]] },
  { rule: "all land has the surface of the first", breaks: "gives each land its own friction", file: lands, edits: [["const { x, z, wide, deep, friction, restitution, groups } = piece", "const { x, z, wide, deep } = piece, { friction, restitution, groups } = pieces[0]!"]] },

  // Drawing
  { rule: "land goes along with its node", breaks: triangles, file: nodes, page: true, edits: [["draw.land(key, land, material, props) : null, true)", "draw.land(key, land, material, props) : null)"]] },
  { rule: "a cell is cut from the other corners", breaks: triangles, file: drawn, page: true, edits: [["there(below)) index.push(first, below, last)", "there(below)) index.push(first, below, first + 1)"], ["there(first + 1)) index.push(first, last, first + 1)", "there(first + 1)) index.push(below, last, first + 1)"]] },
  { rule: "a hole is drawn", breaks: triangles, file: drawn, page: true, edits: [["corner => !Number.isNaN(all[at(corner)]!)", "corner => corner >= 0 || !Number.isNaN(all[at(corner)]!)"]] },
  { rule: "light breaks where two meshes meet", breaks: "has the same light on both sides", file: drawn, page: true, edits: [["    if (p === 0 || q === 0 || p > across || q > low + 1) continue\n", "    if (p === 0 || q === 0 || p > across || q > low + 1) { all[q * row + p] = NaN; continue }\n"]] },
  { rule: "every mesh is made again for an edit", breaks: again, file: drawn, page: true, edits: [["if (!same || fromOf(", "if (same || !same || fromOf("]] },
  { rule: "an edit is not drawn", breaks: again, file: drawn, page: true, edits: [["if (!same || fromOf(part.a, part.b).some((tile, i) => tile !== part.from[i])) drop(key, part)", "if (!same) drop(key, part)"]] },
  { rule: "a mesh beside an edit keeps its old light", breaks: again, file: drawn, page: true, edits: [["some((tile, i) => tile !== part.from[i])", "some((tile, i) => i === 4 && tile !== part.from[i])"]] },
  { rule: "a tick that runs again draws its crater again", breaks: "shows a crater at once, and makes no mesh again", file: value, page: true, edits: [["if (before && differing(before, now).length === 0) return before", "if (before === now) return before"]] },
  { rule: "a mesh that is gone stays on the card", breaks: again, file: drawn, page: true, edits: [["    mesh?.geometry.dispose()\n", ""]] },
  { rule: "land that was left behind is still drawn", breaks: "draws a large land only around the camera", file: drawn, page: true, edits: [["if (!part.near) drop(key, part)", "if (!part.near && key === \"\") drop(key, part)"]] },
  { rule: "land is drawn further than it reaches", breaks: "draws a large land only around the camera", file: drawn, page: true, edits: [["look.reach ?? 512 * cell", "(look.reach ?? 512 * cell) * 4"]] },
  { rule: "all of a land is made for one picture", breaks: "makes the nearest first", file: drawn, page: true, edits: [["const most = 32", "const most = 3200"]] },
  { rule: "the furthest is made first", breaks: "makes the nearest first", file: drawn, page: true, edits: [["a.away - b.away", "b.away - a.away"]] },
  { rule: "a second camera takes land from the first", breaks: "stays in the picture when another camera", file: drawn, page: true, edits: [["    looked = true\n", "    looked = true\n    for (const [key, part] of parts) if (Math.hypot(camera.position.x - corners0(part.a), camera.position.z - corners0(part.b)) > 400) drop(key, part)\n"], ["export function landOf() {\n", "const corners0 = (n: number) => n * size - 1024\nexport function landOf() {\n"]] }
]

sabotage({
  name: "land", builds: ["@arcadekit/jolt...", "@arcadekit/three"], rules,
  suites: ["packages/jolt/test/land.test.ts", "packages/jolt/test/land-room.test.ts", "packages/jolt/test/land-change.test.ts", "packages/jolt/test/land-join.test.ts", "packages/jolt/test/land-secret.test.ts", "packages/jolt/test/geometry-secret.test.ts", "packages/arcadekit/test/geometry.test.ts"],
  pages: ["packages/three/test/browser/land.test.ts", "test/browser/land.test.ts"]
})
