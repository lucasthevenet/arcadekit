import { Node3D } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import type { Lens, Look, Three } from "./types.js"
import { cast, type EyeNode, type ListNode } from "./declare.js"
import { cellOf, present, three, type Values } from "./kinds.js"
import type { Plan } from "./plan.js"

type Pose = Node3D.Pose
interface Show { readonly _tag: "Show"; readonly key: string; readonly plan: Plan; readonly data: Values }
interface Given { readonly _tag: "Row"; readonly key: string; readonly list: ListNode; readonly gives: Values }
interface Looking { readonly _tag: "Look"; readonly eye: EyeNode; readonly lens: Lens }
interface Placed { readonly _tag: "Placed"; readonly pose: Pose; readonly nodes: readonly Said[] }
/** What the nodes of a page say, before each displayed frame. A `key` is a name that nothing else on the canvas has. */
export type Said = Show | Given | Looking | Placed

/** Says that nodes give a list its rows, or an eye its look. */
export const fromNodes = Object.freeze({ kind: "from nodes" })

/** A row that a node gives. It is another object when something in it has changed, as `Rows` wants to have it. */
export class NodeRow {
  readonly gives: Values
  constructor(readonly id: string, private readonly own: Values, private readonly pose: Pose, list: ListNode) {
    this.gives = placed(own, pose, list)
  }
  is(own: Values, pose: Pose) {
    return samePose(pose, this.pose) && Object.keys(own).every(name => own[name] === this.own[name])
  }
}
const samePose = (a: Pose, b: Pose) => a.x === b.x && a.y === b.y && a.z === b.z && sameTurn(a.rotation, b.rotation)
const sameTurn = (a: Quat.Quat, b: Quat.Quat) => a === b || a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w

/** What a node says of its row is as seen from where it stands. A field that the list lacks stays out. */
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
/** How far something is turned around the upright. */
function heading(name: string, { x, y, z, w }: Quat.Quat) {
  if (Math.hypot(x, z) > 1e-3) {
    throw new TypeError(`A node with a row of ${JSON.stringify(name)} leans, and an "angle" only turns around the upright. Declare \`turn: "quat"\``)
  }
  return 2 * Math.atan2(y, w)
}

function lookFrom({ rotation, ...eye }: Pose, lens: Lens): Look {
  if ("sun" in lens) return { ...lens, around: eye }
  const ahead = () => Vec3.add(eye, Quat.rotate(rotation, Vec3.make(0, 0, -1)))
  return { ...lens, eye, target: lens.target ?? ahead(), up: lens.target ? Vec3.unitY : Quat.rotate(rotation, Vec3.unitY) }
}

/** One picture on a canvas, with all that it is shown with. */
export interface Shown { readonly key: string; readonly plan: Plan; readonly data: Values }

/** Sorts what the nodes of one canvas say into the pictures that they say it to. */
export function gathering() {
  let known: ReadonlyMap<string, NodeRow> = new Map()
  return (said: readonly Said[]): readonly Shown[] => {
    const shows: Show[] = [], rows = new Map<string, NodeRow>()
    const given = new Map<unknown, NodeRow[] | Look>()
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
            if (!given.has(node.eye)) given.set(node.eye, lookFrom(pose, node.lens))
            break
          case "Row": {
            const { key, list, gives } = node, before = known.get(key)
            const row = before?.is(gives, pose) ? before : new NodeRow(key, gives, pose, list)
            rows.set(key, row)
            const others = given.get(list)
            if (others) cast<NodeRow[]>(others).push(row)
            else given.set(list, [row])
            break
          }
          default: {
            const never: never = node
            throw new TypeError(`Nothing to show: ${JSON.stringify(never)}`)
          }
        }
      }
    }
    visit(said, Node3D.space.identity)
    known = rows
    for (const to of given.keys()) {
      if (shows.some(({ plan }) => plan.given.names.has(to))) continue
      throw new TypeError(`A node gives something to ${JSON.stringify(cast<ListNode | EyeNode>(to).name)}, and no picture on this canvas has that`)
    }
    return shows.map(({ key, plan, data }) => ({ key, plan, data: filled(plan, data, given) }))
  }
}

/** Puts what nodes give into the places that the picture has left to them. */
function filled({ given: { names } }: Plan, data: Values, given: ReadonlyMap<unknown, NodeRow[] | Look>): Values {
  const made: Record<string, unknown> = { ...data }
  for (const [to, name] of names) {
    const own = given.get(to)
    if (cast(present(data, name)) === fromNodes) made[name] = own ?? (cast<ListNode | EyeNode>(to).kind === "list" ? [] : null)
    else if (own) throw new TypeError(`A node gives something to ${JSON.stringify(name)}, and so does the picture. Show it with \`${name}: Gpu.fromNodes\``)
  }
  return cast(made)
}
