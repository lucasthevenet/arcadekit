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
const part = "internal/node/part.ts", telling = "server/telling.ts", showing = "server/showing.ts"
const hidden = "shows in nothing before they are near", older = "is what they may know in that commit alone", guessed = "takes no bytes for a crater that it saw coming"
const waits = "holds bodies and rules there", meshAhead = "goes out beside the ticks", forgets = "forgets geometry when it has much of it"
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
  { rule: "land that was refused is fine in the next tick", breaks: "is refused at the corner of four lands", file: ground, edits: [["  check(ground, nodes, found ?? before, !tree.part)\n", "  last.set(tree, ground)\n  check(ground, nodes, found ?? before, !tree.part)\n"]] },
  { rule: "a crater asks for the name of all the land", breaks: "looks at the tiles of a crater and at no other", file: value, edits: [["    sealed(this)\n", "    sealed(this)\n    void this.name\n"]] },

  // Whoever joins
  { rule: "tiles go in any order", breaks: "sends the tiles around the player", file: "server/dues.ts", edits: [["if (tiles) {", "if (tiles && eyes.length > 99) {"]] },
  { rule: "a joiner gets all tiles of the land", breaks: "sends whoever joins the tiles that changed", file: text, edits: [["const at = differing(land, first), { tiles } = partsOf(land)", "const { tiles } = partsOf(land), at = differing(land, first).length === 0 ? [] : tiles.map((_, i) => i)"]] },
  { rule: "whoever comes back gets all changed tiles again", breaks: "goes on with the craters while somebody loads", file: "server/authority.ts", edits: [["new Sending(new Set(guest.holds))", "new Sending(new Set([...guest.holds ?? []].slice(0, 1)))"]] },
  { rule: "the names of tiles do not fit in a greeting", breaks: "has room in a greeting for the names", file: "internal/kernel/wire.ts", edits: [["maxHolds * 27", "maxHolds * 26"]] },
  { rule: "a mesh is a tile of a land", breaks: "takes no tile of a land for a mesh", file: "physics/3d/Shape.ts", edits: [["!isTile(value[key]) && ", "(isTile(value[key]) || true) && "]] },

  // A game with secrets
  { rule: "everybody learns of every crater", breaks: hidden, file: part, edits: [["const knows = (tile: number) => among(players, who(tile))", "const knows = (tile: number) => who(tile) !== undefined"]] },
  { rule: "a tile is asked about only when it changes", breaks: hidden, file: part, edits: [["Math.floor((tick + tile) / again) > Math.floor((since + tile) / again)", "tick < since && again === tile"]] },
  { rule: "a player forgets the ground that they saw last", breaks: hidden, file: part, edits: [["const { told } = seen ?? { told: first }, since", "const { told } = { told: first }, since"]] },
  { rule: "the bytes of a hidden crater go out", breaks: hidden, file: telling, edits: [["const now = known.land(node), was", "const now = node.cells[cell] as Land, was"]] },
  { rule: "a land hides nothing though it says who may know it", breaks: "makes no difference to them", file: part, edits: [["return own ? this.ground(id, own, those) :", "return own && those.length > 99 ? this.ground(id, own, those) :"], ["land?.cell === at ? this.ground(saved.id, land, players) :", "land?.cell === at ? land.now :"]] },
  { rule: "somebody is near who is not", breaks: "is their own for each player of a page", file: node, edits: [["if (x * x + z * z <= range * range) those.add(", "if (x * x + 0 * z <= range * range * 4) those.add("]] },
  { rule: "the solver tells a view of ground that its player does not know", breaks: older, file: bodies, edits: [["const hides = tree.part && !!lands", "const hides = tree.part && tree.dt < 0 && !!lands"]] },
  { rule: "an older commit is what a player was told last", breaks: older, file: part, edits: [["if (!before || before.players !== all || before.tick <= tick) this.lands.set(", "this.lands.set("]] },
  { rule: "a game without secrets hides its craters", breaks: "says what is wrong", file: node, edits: [["if (known) secretive(node)", "if (known && node.id < 0) secretive(node)"]] },
  { rule: "a page compares the borders of two lands", breaks: "can differ from one land to the next", file: ground, edits: [["if (!borders) continue", "if (!borders && cell < 0) continue"]] },
  { rule: "a page names no tile that it made", breaks: guessed, file: "server/attend.ts", edits: [["named, showing.guessed())", "named, showing.guessed().slice(99))"]], also: { file: showing, edits: [["return names\n  }\n  /** Geometry", "return names.slice(99)\n  }\n  /** Geometry"]] } },
  { rule: "a page does not keep what it made", breaks: guessed, file: showing, edits: [["this.geometry.get(name) ?? this.made.get(name)?.geometry", "this.geometry.get(name)"]] },
  { rule: "the room sends what a page has made", breaks: guessed, file: telling, edits: [["(this.guesses.get(name) ?? -1) >= tick", "(this.guesses.get(name) ?? -1) > tick + 9999"]] },
  { rule: "a value goes out ahead of its geometry", breaks: meshAhead, file: telling, edits: [["filter(({ geometry }) => !there(geometry.name))", "filter(({ geometry }) => !there(geometry.name) && geometry.name === \"\")"]] },
  { rule: "a page is not told where something is missing", breaks: meshAhead, file: telling, edits: [["const numbers = area && numbersOf(area)", "const numbers = area && this.tick < -9 ? numbersOf(area) : undefined"]] },
  { rule: "a reference stays nowhere when its node has come", breaks: meshAhead, file: telling, edits: [["if (came.size > 0) for", "if (came.size > 99) for"]] },
  { rule: "a body moves where something is missing", breaks: waits, file: bodies, edits: [["const waits = areas.length > 0 &&", "const waits = areas.length > 99 &&"]] },
  { rule: "a question goes through what is missing", breaks: waits, file: bodies, edits: [["if (way !== Infinity && of(answer) > way) throw unknown", "if (way < 0 && of(answer) > way) throw unknown"]] },
  { rule: "a hit in front of what is missing counts for nothing", breaks: waits, file: bodies, edits: [["of(answer) > way) throw unknown", "of(answer) > -1) throw unknown"]] },
  { rule: "a cast is as thin as a ray where something is missing", breaks: waits, file: "physics/internal/missing.ts", edits: [["radius = shape ? radiusOf(shape) : 0", "radius = shape ? 0 * radiusOf(shape) : 0"]] },
  { rule: "`Land.at` tells the old ground where it is missing", breaks: waits, file: node, edits: [["  if (isMissing(tree.unsure, { x, z, radius: 0 })) throw unknown\n", ""]] },
  { rule: "a page digs in ground that is missing", breaks: waits, file: node, edits: [["  if (isMissing(tree.unsure, circle)) throw unknown\n", ""]] },
  { rule: "a view waits for the ground as a rule does", breaks: waits, file: "internal/node/tree.ts", edits: [["this.journal && this.making === 0 && !this.reading ? this.missing", "this.missing.length > 0 ? this.missing"]] },
  { rule: "a missing tile ends at its border", breaks: waits, file: ground, edits: [["min: { x: min.x - cell, y: -Infinity, z: min.z - cell }", "min: { x: min.x, y: -Infinity, z: min.z }"]] },
  { rule: "only the room forgets", breaks: forgets, file: showing, edits: [["if (!(has & Has.forget)) return", "if (has >= 0) return"]] },
  { rule: "a link never forgets", breaks: forgets, file: telling, edits: [["sending.size > this.most && !sending.amid", "sending.size > this.most * 99 && !sending.amid"]] },
  { rule: "land hides on a page that draws it", breaks: "in a game with secrets, draws a crater", file: node, page: true, edits: [["if (x * x + z * z <= range * range) those.add(", "if (x * x + z * z < -1) those.add("]] },
  { rule: "a page draws a tile again that it guessed right", breaks: "in a game with secrets, draws a crater", file: showing, page: true, edits: [["this.geometry.get(name) ?? this.made.get(name)?.geometry", "this.geometry.get(name)"]] },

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
