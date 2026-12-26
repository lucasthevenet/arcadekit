import { Node3D } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import type { Particles3D } from "arcadekit/particles"
import type { Lens, Look, Three } from "./types.js"
import { cast, type EyeNode, type ListNode } from "./declare.js"
import type { Flat } from "./flat.js"
import { cellOf, present, three, type Values } from "./kinds.js"
import type { Plan } from "./plan.js"

type Pose = Node3D.Pose
interface Show { readonly _tag: "Show"; readonly key: string; readonly plan: Plan; readonly data: Values }
interface Given { readonly _tag: "Row"; readonly key: string; readonly list: ListNode; readonly gives: Values }
interface Cloud { readonly _tag: "Cloud"; readonly list: ListNode; readonly rows: readonly ReadyRow[] }
interface Looking { readonly _tag: "Look"; readonly eye: EyeNode; readonly lens: Lens }
interface Placed { readonly _tag: "Placed"; readonly pose: Pose; readonly nodes: readonly Said[] }
/** What the nodes of a page say, before each displayed frame. A `key` is a name that nothing else on the canvas has. */
export type Said = Show | Given | Cloud | Looking | Placed | Flat

/** Says that nodes give a list its rows, or an eye its look. */
export const fromNodes = Object.freeze({ kind: "from nodes" })

/** A thing of a list that is a row already, so `from` does not run for it. */
export class ReadyRow {
  constructor(readonly id: string, readonly gives: Values) {}
}
/** The row of a node. It is another object when something in it has changed, as `Rows` wants to have it. */
class NodeRow extends ReadyRow {
  constructor(id: string, private readonly own: Values, private readonly pose: Pose, list: ListNode) {
    super(id, placed(own, pose, list))
  }
  is(own: Values, pose: Pose) {
    return samePose(pose, this.pose) && Object.keys(own).every(name => own[name] === this.own[name])
  }
}
const samePose = (a: Pose, b: Pose) => a.x === b.x && a.y === b.y && a.z === b.z && sameTurn(a.rotation, b.rotation)
const sameTurn = (a: Quat.Quat, b: Quat.Quat) => a === b || a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w

/** What a node says of its row is as seen from where it stands. Its own place and turn go in where the list has `at` and `turn`. */
function placed(own: Values, { rotation, ...place }: Pose, { name, layout }: ListNode): Values {
  const { at, turn } = cast<{ readonly at?: Three; readonly turn?: number | Quaternion }>(own), made: Record<string, unknown> = { ...own }
  if (cellOf(layout, "at")) made.at = at ? Vec3.add(place, Quat.rotate(rotation, vector(at))) : place
  const kind = cellOf(layout, "turn")?.kind
  if (kind === "quat") made.turn = turn === undefined ? rotation : Quat.multiply(rotation, quaternion(cast(turn)))
  else if (kind) made.turn = heading(name, rotation) + cast<number>(turn ?? 0)
  return cast(made)
}
type Quaternion = Quat.Quat | readonly [number, number, number, number]
const quaternion = (q: Quaternion) => "x" in q ? q : Quat.make(...q)
const vector = (at: Three) => Vec3.make(...three(at))
function heading(name: string, { x, y, z, w }: Quat.Quat) {
  if (Math.hypot(x, z) > 1e-3) {
    throw new TypeError(`A node with a row of ${JSON.stringify(name)} leans, and an "angle" only turns around the upright. Declare \`turn: "quat"\``)
  }
  return 2 * Math.atan2(y, w)
}

/** A row for each particle that there is. */
export function cloud(key: string, list: ListNode, { count, id, write }: Particles3D.Emitter, alpha: number, row: (one: Particles3D.Billboard) => unknown): Said {
  const rows = Array.from({ length: count }, (_, index) => {
    const one = { x: 0, y: 0, z: 0, size: 0, rotation: 0, tint: 0, alpha: 0 }
    write(one, index, alpha)
    return new ReadyRow(`${key}/${id(index)}`, cast(row(one)))
  })
  return { _tag: "Cloud", list, rows }
}

function lookFrom({ rotation, ...eye }: Pose, lens: Lens): Look {
  if ("sun" in lens) return { ...lens, around: eye }
  const ahead = () => Vec3.add(eye, Quat.rotate(rotation, Vec3.make(0, 0, -1)))
  return lens.target ? { ...lens, eye, target: lens.target } : { ...lens, eye, target: ahead(), up: Quat.rotate(rotation, Vec3.unitY) }
}

export interface Shown { readonly key: string; readonly plan: Plan; readonly data: Values }

export interface Gathered {
  readonly pictures: readonly Shown[]
  /** What `Draw2D` draws over them. */
  readonly shapes: readonly Flat[]
}

/** Sorts what the nodes of one canvas say into the pictures that they say it to. `loaded` are all that could be shown. */
export function gathering(loaded: ReadonlySet<Plan>) {
  let known: ReadonlyMap<string, NodeRow> = new Map()
  return (said: readonly Said[]): Gathered => {
    const shows: Show[] = [], shapes: Flat[] = [], next = new Map<string, NodeRow>()
    const rows = new Map<ListNode, ReadyRow[]>(), looks = new Map<EyeNode, Look>()
    const rowsOf = (list: ListNode) => {
      const known = rows.get(list) ?? []
      rows.set(list, known)
      return known
    }
    const visit = (nodes: readonly Said[], pose: Pose) => {
      for (const node of nodes) {
        switch (node._tag) {
          case "Placed":
            visit(node.nodes, Node3D.compose(pose, node.pose))
            break
          case "Show":
            shows.push(node)
            break
          case "Look":
            if (!looks.has(node.eye)) looks.set(node.eye, lookFrom(pose, node.lens))
            break
          case "Row": {
            const { key, list, gives } = node, before = known.get(key)
            const row = before?.is(gives, pose) ? before : new NodeRow(key, gives, pose, list)
            next.set(key, row)
            rowsOf(list).push(row)
            break
          }
          case "Cloud": {
            // Particles know where they are in the world, and what carries their node now does not matter to them.
            const others = rowsOf(node.list)
            for (const row of node.rows) others.push(row)
            break
          }
          case "Circle":
          case "Rect":
          case "Text":
          case "Picture":
          case "Quads":
          case "Group":
            shapes.push(node)
            break
          default: {
            const never: never = node
            throw new TypeError(`Nothing to show: ${JSON.stringify(never)}`)
          }
        }
      }
    }
    visit(said, Node3D.space.identity)
    known = next
    for (const to of [...rows.keys(), ...looks.keys()]) check(to, shows, loaded)
    const pictures = shows.map(({ key, plan, data }) => {
      const made: Record<string, unknown> = { ...data }
      for (const [to, name] of plan.given.names) {
        if (!leaves(data, name)) continue
        const node = cast<ListNode | EyeNode>(to)
        made[name] = node.kind === "list" ? rows.get(node) ?? [] : looks.get(node) ?? null
      }
      return { key, plan, data: cast<Values>(made) }
    })
    return { pictures, shapes }
  }
}
/** Whether the page has left this to the nodes. */
const leaves = (data: Values, name: string) => cast(present(data, name)) === fromNodes

/** What a node gives needs a picture that takes it. One that is loaded and not shown right now will take it later. */
function check(to: ListNode | EyeNode, shows: readonly Show[], loaded: ReadonlySet<Plan>) {
  const names = shows.flatMap(({ plan, data }) => {
    const name = plan.given.names.get(to)
    return name === undefined ? [] : [{ name, left: leaves(data, name) }]
  })
  if (names.some(({ left }) => left)) return
  const [taken] = names
  if (taken) {
    throw new TypeError(`A node gives something to ${JSON.stringify(taken.name)}, and so does the picture. Show it with \`${taken.name}: Gpu.fromNodes\``)
  }
  if (Array.from(loaded).some(plan => plan.given.names.has(to))) return
  throw new TypeError(`A node gives something to ${JSON.stringify(to.name)}, and no picture that is loaded has that`)
}
