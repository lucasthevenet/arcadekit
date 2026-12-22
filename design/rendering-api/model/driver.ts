/**
 * The kernel surface the conformance suite in `checks.ts` needs, and the model driver over `kernel.ts` and `host.ts`.
 *
 * This is the whole contract: a program for one tree, the sampler, the prediction, a machine of two tiers, a rollback
 * peer, and the two neutral values. Phase 2 of PLAN.md ports the kernel into `packages/arcadekit`, and that kernel must
 * implement `KernelDriver` as a second driver, so that the same checks and the same sabotages run against it.
 */
import { type Bindings, type Devices, idle, machine, peer, predict, sample } from "./host.ts"
import {
  type Fact, type Frame, type Input, neutral, type Note, program, type Program, type Scene, type State
} from "./kernel.ts"

/** One machine: local scenes in front, one session behind them. */
export interface Machine {
  /** The local tree. */
  readonly shell: State
  /** The simulation behind it. */
  readonly state: State
  /** The frames after the local pass, which is what a replay needs. */
  readonly recording: readonly Input[]
  readonly tick: (
    devices: Readonly<Record<string, Devices>>, notes?: Readonly<Record<string, readonly Note[]>>
  ) => void
}

/** The result of a peer that corrects its predictions by rollback. */
export interface Peer {
  readonly state: State
  readonly mispredicted: number
  /** Confirmed events, in tick order, as a local scene hears them. */
  readonly heard: readonly Fact[]
}

export interface KernelDriver {
  /** One tree of scenes: `start`, `tick`, and `pass` for the first of the two routing passes. */
  readonly program: (root: Scene, options?: {
    readonly tier?: "simulation" | "local"
    readonly globals?: readonly string[]
  }) => Program
  /** Devices and bindings to one seat's raw frame. Press edges and press groups are found here and nowhere later. */
  readonly sample: (bindings: Bindings, before: Devices, now: Devices, notes?: readonly Note[]) => Frame
  /** The guess for a frame that has not arrived: held values continue and nothing happens twice. */
  readonly predict: (frame: Frame) => Frame
  readonly machine: (
    local: Program, simulation: Program, path: string, bindings: Bindings, seats: readonly string[]
  ) => Machine
  readonly peer: (
    simulation: Program, start: State, truth: readonly Input[], own: string, delay: number
  ) => Peer
  /** A member without a frame. */
  readonly neutral: Frame
  /** A seat whose devices are all up. */
  readonly idle: Devices
}

export const modelDriver: KernelDriver = { program, sample, predict, machine, peer, neutral, idle }
