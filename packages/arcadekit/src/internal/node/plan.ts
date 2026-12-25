/**
 * A tree of nodes as the world of one simulation scene. The kernel saves, rolls back, replays and compares that world, so
 * a session does not know whether nodes or a scene's own handlers are inside.
 */
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Group } from "../../input/actions.js"
import type * as Message from "../../Message.js"
import { jsonOf } from "../json.js"
import { simulation } from "../kernel/contract.js"
import type { Frame, Geometry, Opening, Plan } from "../world.js"
import { image, type Kind, opened, pathOf, type Tree, View } from "./tree.js"

interface Writer {
  readonly mount: (props: unknown, random: number) => undefined
  readonly tell: (message: { readonly _tag: string }) => undefined
  readonly read: (what: (root: never) => unknown) => unknown
}

/** What a server lets a development tool see. */
export interface Measured {
  readonly measure: () => Geometry
}

const parse = Schema.decodeUnknownSync(image, { onExcessProperty: "error" })
const empty = Context.empty()

function planOf(kind: Kind): Plan<View<unknown>, Writer> {
  function begin(previous?: unknown, { services, dt }: Opening = { services: empty, dt: 1 / 60 }) {
    const from = previous as View<unknown> | undefined
    let tree: Tree | undefined
    let mail: { readonly _tag: string }[] = []
    if (from) {
      tree = from.tree
      const there = tree.at === from
      // Whatever happens now, this tree is ahead of the commit until the next one.
      tree.at = undefined
      if (!there) tree.restore(from.image)
    }
    const open = () => {
      if (!tree) throw new TypeError("The game has no nodes yet")
      return tree
    }
    const read: Writer["read"] = what => {
      const at = open()
      return at.read(at.root, what)
    }
    return {
      reader: { read } as unknown as View<unknown>,
      writer: {
        read,
        mount(props: unknown, random: number): undefined { tree = opened(kind, props, services, { dt, tick: 0, random }) },
        tell(message: { readonly _tag: string }): undefined { mail.push(message) }
      },
      execute(frame: Frame, handlers: () => void, step: () => void) {
        handlers()
        const told = mail
        mail = []
        open().run(frame, told)
        step()
      },
      finish() {
        const at = open()
        return at.at = new View<unknown>(at, at.save())
      },
      revoke() {}
    }
  }

  const lease = (view: unknown) => (view as View<unknown>).tree.lease(view as View<unknown>)
  return Object.freeze({
    "~arcadekit/World": Object.freeze({
      produces: () => false,
      scene: () => [],
      begin,
      encode: (view: unknown) => lease(view).encode(),
      decode(data: unknown, services: Context.Context<never>) {
        const saved = parse(data)
        const { props } = saved.root
        const tree = opened(kind, kind.props ? jsonOf(kind.props).decode(props) : props, services, { dt: saved.dt, ...saved.root.born! })
        tree.restore(saved, true)
        return tree.at = new View<unknown>(tree, tree.save())
      },
      metrics(view: unknown) {
        const tree = lease(view), entities = tree.nodes().length
        const physics = [...tree.servers.values()].flatMap(server =>
          "measure" in server ? [(server as unknown as Measured).measure()] : [])
        return { entities, slots: entities, columnBytes: 0, physics }
      },
      inspect(view: unknown, index?: number) {
        const nodes = lease(view).nodes()
        const position = Math.max(0, nodes.findIndex(node => node.id === index)), node = nodes[position]!
        return {
          size: nodes.length, entity: { index: node.id, generation: 1 },
          previous: nodes[position - 1]?.id, next: nodes[position + 1]?.id,
          components: {
            [pathOf(node)]: node.props,
            ...Object.fromEntries(node.cells.map((value, i) => [`State ${i + 1}`, value]))
          },
          relations: {}, resources: {}, systems: []
        }
      }
    })
  })
}

interface Options {
  readonly input?: readonly Group[]
  readonly emits?: readonly Message.Any[]
  readonly accepts?: readonly Message.Any[]
  readonly shows?: {
    readonly model: Schema.ConstraintCodec<unknown, unknown>
    readonly read: (root: never) => Effect.Effect<unknown>
  }
}

/** The scene that carries a tree. */
export function simulated(kind: Kind, { input = [], emits, accepts, shows }: Options) {
  const heard = accepts?.find(message => message.source !== "authority")
  if (heard) throw new TypeError(`${heard.tag} is not a Message.authority, and nodes tell each other things with signals`)
  // Two groups can use one name for different actions, so here each action goes by its id.
  const actions = Object.fromEntries(input.flatMap(group => Object.values(group)).map(action => [action.id, action]))
  const contract = simulation({
    name: kind.key, world: planOf(kind), input: actions, ...(kind.props && { props: kind.props }),
    ...(shows && { model: shows.model }), ...(emits && { emits }), ...(accepts && { accepts })
  } as never) as unknown as { readonly logic: (program: unknown) => unknown }
  const shown = (world: Pick<Writer, "read">) => world.read(shows!.read)
  return contract.logic({
    init: ($: { readonly props: unknown; readonly random: () => number; readonly world: Writer }) => {
      $.world.mount($.props, Math.floor($.random() * 2 ** 32))
      return shows ? shown($.world) : {}
    },
    on: Object.fromEntries((accepts ?? []).map(({ tag }) =>
      [tag, ($: { readonly write: (change: (world: Writer) => undefined) => unknown }, message: { readonly _tag: string }) =>
        $.write(world => world.tell(message))])),
    ...(shows && {
      step: ($: { readonly world: Pick<Writer, "read">; readonly set: (model: unknown) => unknown }) => $.set(shown($.world))
    })
  })
}
