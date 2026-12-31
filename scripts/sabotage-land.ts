/** The rules of land in a match: one ground that bodies stand on, that a save finds again, and that is drawn where it is. */
import { type Sabotage, sabotage } from "./sabotage.ts"

const ground = "land/ground.ts", node = "land/node.ts", text = "land/text.ts", bodies = "physics/internal/nodes.ts", frames = "physics/internal/frames.ts"
const lands = "./packages/jolt/src/internal/lands.ts", engine = "./packages/jolt/src/internal/engine.ts"
const world = "./packages/jolt/src/internal/world.ts", asking = "./packages/jolt/src/internal/queries.ts"
const drawn = "./packages/three/src/land.ts", nodes = "./packages/three/src/Draw3D.ts"

const refuses = "refuses land that does not make one ground"
const everySave = "goes on the same way from every save"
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
  { rule: "a mesh that is gone stays on the card", breaks: again, file: drawn, page: true, edits: [["    mesh?.geometry.dispose()\n", ""]] },
  { rule: "land that was left behind is still drawn", breaks: "draws a large land only around the camera", file: drawn, page: true, edits: [["if (!part.near) drop(key, part)", "if (!part.near && key === \"\") drop(key, part)"]] },
  { rule: "land is drawn further than it reaches", breaks: "draws a large land only around the camera", file: drawn, page: true, edits: [["look.reach ?? 512 * cell", "(look.reach ?? 512 * cell) * 4"]] },
  { rule: "all of a land is made for one picture", breaks: "makes the nearest first", file: drawn, page: true, edits: [["const most = 32", "const most = 3200"]] },
  { rule: "the furthest is made first", breaks: "makes the nearest first", file: drawn, page: true, edits: [["a.away - b.away", "b.away - a.away"]] },
  { rule: "a second camera takes land from the first", breaks: "stays in the picture when another camera", file: drawn, page: true, edits: [["    looked = true\n", "    looked = true\n    for (const [key, part] of parts) if (Math.hypot(camera.position.x - corners0(part.a), camera.position.z - corners0(part.b)) > 400) drop(key, part)\n"], ["export function landOf() {\n", "const corners0 = (n: number) => n * size - 1024\nexport function landOf() {\n"]] }
]

sabotage({
  name: "land", builds: ["@arcadekit/jolt...", "@arcadekit/three"], rules,
  suites: ["packages/jolt/test/land.test.ts", "packages/jolt/test/land-room.test.ts"],
  pages: ["packages/three/test/browser/land.test.ts"]
})
