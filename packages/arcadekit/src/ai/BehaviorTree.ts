import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"

export type Status = "Running" | "Success" | "Failure"

/** One running leaf identifies the entire continuation of a sequential tree. */
export interface State<N extends string, B, L extends string = string> {
  readonly tree: N
  readonly board: B
  readonly active: L | null
  readonly elapsed: number
}

export interface Frame<N extends string, B, L extends string = string> {
  readonly state: State<N, B, L>
  readonly status: Status
  /** Leaf names in execution order, including conditions. */
  readonly visited: readonly L[]
  /** A previously running leaf skipped this tick by a guard or a higher priority. */
  readonly interrupted: L | null
}

export interface Read<B, I> {
  readonly board: B
  readonly input: I
}

export interface Result<B> {
  readonly status: Status
  readonly board: B
}

export interface Task<B, I> extends Read<B, I> {
  /** Number of consecutive prior ticks spent running this leaf. */
  readonly elapsed: number
  readonly running: (board?: B) => Result<B>
  readonly success: (board?: B) => Result<B>
  readonly failure: (board?: B) => Result<B>
}

const token = Symbol("arcadekit/BehaviorTree/Node")
export interface Node<K extends string = string> {
  /** Maximum running ticks for each leaf. Conditions cannot run. */
  readonly [token]: ReadonlyMap<K, number>
}

type Predicate<B, I> = (ctx: Read<B, I>) => boolean
type Composite = <K extends string>(first: Node<K>, ...rest: readonly Node<K>[]) => Node<K>
export interface Builder<B, I> {
  readonly action: <K extends string>(name: K, run: (ctx: Task<B, I>) => Result<B>) => Node<K>
  readonly condition: <K extends string>(name: K, test: Predicate<B, I>) => Node<K>
  /** Run for exactly ticks visits, then succeed on the next visit. */
  readonly wait: <K extends string>(name: K, ticks: number) => Node<K>
  /** Resume at the running child. Stop on failure. */
  readonly sequence: Composite
  /** Resume at the running child. Stop on success. */
  readonly selector: Composite
  /** Try children from the start on every tick. Stop on success or running. */
  readonly priority: Composite
  /** Recheck the guard even while the child is running. */
  readonly when: <K extends string>(test: Predicate<B, I>, child: Node<K>) => Node<K>
  readonly invert: <K extends string>(child: Node<K>) => Node<K>
}

type Codec = Schema.ConstraintCodec<unknown, unknown>
type Input<I> = I extends Schema.Constraint ? I["Type"] : undefined
export interface Tree<N extends string, B extends Codec, I extends Schema.Constraint | undefined, L extends string = string> {
  readonly name: N
  readonly leaves: readonly L[]
  readonly schema: Schema.Codec<State<N, B["Type"], L>, State<N, B["Encoded"], L>>
  readonly initial: (board: B["Type"]) => State<N, B["Type"], L>
  readonly step: (state: State<N, B["Type"], L>, ...args: I extends Schema.Constraint ? [input: I["Type"]] : []) => Frame<N, B["Type"], L>
}

function boolean(value: boolean) {
  if (typeof value !== "boolean") throw new TypeError("A behavior condition must return a boolean")
  return value
}

/** Build a synchronous decision tree once and share it among independent agents. */
export function make<const N extends string, B extends Codec, L extends string, I extends Schema.Constraint | undefined = undefined>(
  spec: { readonly name: N; readonly board: B; readonly input?: I },
  build: (b: Builder<B["Type"], Input<I>>) => Node<L>
): Tree<N, B, I, L> {
  type Board = B["Type"]
  type Current = State<N, Board, L>
  interface Tick {
    readonly previous: State<N, Board>
    readonly input: Input<I>
    readonly visited: string[]
    board: Board
  }
  type Run = (tick: Tick) => Status
  const { name } = spec
  if (!name.trim()) throw new TypeError("Expected a tree name")
  const validBoard = Schema.is(spec.board)
  const validInput = spec.input && Schema.is(spec.input)
  const nodes = new WeakMap<Node, Run>()
  function node<K extends string>(leaves: ReadonlyMap<K, number>, run: Run): Node<K> {
    const handle = Object.freeze({ [token]: leaves })
    nodes.set(handle, run)
    return handle
  }
  function get<K extends string>(handle: Node<K>) {
    const run = nodes.get(handle)
    if (!run) throw new TypeError("Expected a node created by this tree's builder")
    return { leaves: handle[token], run }
  }
  function leaf<K extends string>(key: K, limit: number, run: (tick: Tick, elapsed: number) => Status) {
    if (!key.trim()) throw new TypeError("Expected a leaf name")
    return node(new Map([[key, limit]]), t => {
      t.visited.push(key)
      return run(t, t.previous.active === key ? t.previous.elapsed : 0)
    })
  }

  function composite(kind: "sequence" | "selector" | "priority"): Composite {
    return <K extends string>(...children: readonly Node<K>[]) => {
      if (!children.length) throw new TypeError("Expected at least one child")
      const plans = children.map(child => get(child))
      const leaves = new Map<K, number>()
      const resume = new Map<string, number>()
      for (const [i, child] of plans.entries()) {
        for (const [key, limit] of child.leaves) {
          if (leaves.has(key)) throw new TypeError(`Duplicate leaf ${key}`)
          leaves.set(key, limit)
          if (limit && kind !== "priority") resume.set(key, i)
        }
      }
      const proceed = kind === "sequence" ? "Success" : "Failure"
      return node(leaves, t => {
        const active = t.previous.active
        const start = active === null ? 0 : resume.get(active) ?? 0
        for (let i = start; i < plans.length; i++) {
          const status = plans[i]!.run(t)
          if (status !== proceed) return status
        }
        return proceed
      })
    }
  }

  const root = get(build({
    sequence: composite("sequence"),
    selector: composite("selector"),
    priority: composite("priority"),
    when(test, child) {
      const plan = get(child)
      return node(plan.leaves, t => boolean(test({ board: t.board, input: t.input })) ? plan.run(t) : "Failure")
    },
    invert(child) {
      const plan = get(child)
      return node(plan.leaves, t => {
        const status = plan.run(t)
        return status === "Running" ? status : status === "Success" ? "Failure" : "Success"
      })
    },
    condition(key, test) {
      return leaf(key, 0, t => boolean(test({ board: t.board, input: t.input })) ? "Success" : "Failure")
    },
    wait(key, ticks) {
      if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive wait in ticks")
      return leaf(key, ticks, (_, elapsed) => elapsed < ticks ? "Running" : "Success")
    },
    action(key, run) {
      return leaf(key, Number.MAX_SAFE_INTEGER, (t, elapsed) => {
        const { board, input } = t
        const result = run({
          board, input, elapsed,
          success: (next = board) => ({ status: "Success", board: next }),
          running: (next = board) => ({ status: "Running", board: next }),
          failure: (next = board) => ({ status: "Failure", board: next })
        })
        if (!result || (result.status !== "Running" && result.status !== "Success" && result.status !== "Failure") ||
            !Object.hasOwn(result, "board")) {
          throw new TypeError(`Expected a synchronous behavior result from ${key}`)
        }
        if (result.board !== board) {
          if (!validBoard(result.board)) throw new TypeError(`Invalid board from ${key}`)
          t.board = freeze(result.board)
        }
        return result.status
      })
    }
  }))
  const leaves = Object.freeze([...root.leaves.keys()])
  const boardCodec: Schema.ConstraintCodec<Board, B["Encoded"]> = spec.board
  const schema = Schema.Struct({
    tree: Schema.Literal(name), board: boardCodec, active: Schema.NullOr(Schema.Literals(leaves)), elapsed: Schema.Int
  }).check(Schema.makeFilter(s => s.active === null ? s.elapsed === 0 :
    s.elapsed > 0 && s.elapsed <= (root.leaves.get(s.active) ?? 0)))
  const validState = Schema.is(schema)
  const known = new WeakSet<Current>()
  function remember(state: Current) {
    known.add(Object.freeze(state))
    return state
  }
  function initial(board: Board) {
    if (!validBoard(board)) throw new TypeError(`Invalid board for ${name}`)
    return remember({ tree: name, board: freeze(board), active: null, elapsed: 0 })
  }
  function step(previous: Current, ...args: I extends Schema.Constraint ? [input: I["Type"]] : []): Frame<N, Board, L> {
    if (!known.has(previous)) {
      if (!validState(previous)) throw new TypeError(`Invalid state for ${name}`)
      remember(freeze(previous))
    }
    if (validInput ? !validInput(args[0]) : args.length !== 0) throw new TypeError(`Invalid input for ${name}`)
    const visited: L[] = []
    const t: Tick = { previous, input: args[0] as Input<I>, board: previous.board, visited }
    const status = root.run(t)
    const active = status === "Running" ? visited[visited.length - 1]! : null
    const elapsed = active === null ? 0 : previous.active === active ? previous.elapsed + 1 : 1
    if (!Number.isSafeInteger(elapsed)) throw new RangeError("Behavior timer overflow")
    const state = remember({ tree: name, board: t.board, active, elapsed })
    const interrupted = previous.active !== null && !visited.includes(previous.active) ? previous.active : null
    return Object.freeze({ state, status, visited: Object.freeze(visited), interrupted })
  }
  return Object.freeze({ name, leaves, schema, initial, step })
}
