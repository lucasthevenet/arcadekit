/**
 * What the types infer for Scrapyard. The file compiles only while each equality holds, so the sketch cannot pass
 * by inferring `unknown`, `any` or `never` where a real type is expected.
 */
import type { Asset } from "arcadekit/assets"
import type { Audio } from "arcadekit/audio"
import type { Physics2D } from "arcadekit/physics/2d"
import type { Above, Member, Ref, Session, StateOf } from "./api.ts"
import type {
  AppPage, Arena, ArenaScene, ArenaStage, Car, CarScene, Driver, HumanDriver, Shell, TurretScene, WheelScene
} from "./game.ts"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Requires<X> = X extends { readonly "~arcadekit/Requires"?: (_: never) => infer R } ? R : never
type ShapeOf<X> = X extends { readonly "~arcadekit/Shape": infer S } ? S : never
type SlotsOf<X> = X extends { readonly "~arcadekit/Slots": infer L } ? L : never
type PartsOf<X> = X extends { readonly "~arcadekit/Parts": infer P } ? P : never
type MembersOf<X> = X extends { readonly "~arcadekit/Members": infer M } ? M extends Member<infer Name, boolean> ? Name : never : never

// What each scene still needs from above, or from a Layer. Parts and slots pass their needs up until a node gives them.
export const turretNeeds: Equal<Requires<typeof TurretScene>, never> = true
export const wheelNeeds: Equal<Requires<typeof WheelScene>, never> = true
export const carNeeds: Equal<Requires<typeof CarScene>, Above<"World2D"> | Above<"Driver"> | Above<"Arena">> = true
export const driverNeeds: Equal<Requires<typeof HumanDriver>, Above<"World2D"> | Above<"Arena">> = true
export const arenaNeeds: Equal<Requires<typeof ArenaScene>, Physics2D.Engine> = true
export const stageNeeds: Equal<Requires<typeof ArenaStage>, never> = true
export const appNeeds: Equal<
  Requires<typeof AppPage>, Physics2D.Engine | Audio.Mixer | Asset.Store | Session.Transport
> = true

// State is inferred from the scene, with its literals.
export const carState: Equal<
  StateOf<typeof CarScene>, { readonly health: number; readonly boost: "ready" | "burning" | "cooling" }
> = true
export const driverState: Equal<StateOf<typeof HumanDriver>, { readonly kills: number }> = true
export const turretState: Equal<StateOf<typeof TurretScene>, {}> = true

// What a kind says to the rest of the game.
type CarShape = ShapeOf<typeof Car>
export const carShares: Equal<
  CarShape["shared"],
  { readonly health: number; readonly boost: "ready" | "burning" | "cooling"; readonly near: readonly Ref<"Car">[] }
> = true
export const carAccepts: Equal<CarShape["accepts"]["tag"], "Drive" | "Hit" | "Collected"> = true
export const carEmits: Equal<CarShape["emits"]["tag"], "Destroyed"> = true
export const carMortal: Equal<CarShape["mortal"], true> = true
export const shellProps: Equal<
  ShapeOf<typeof Shell>["props"], { readonly firer: Ref<"Car">; readonly by: Ref<"Driver"> }
> = true
export const arenaShares: Equal<ShapeOf<typeof Arena>["shared"], { readonly width: number; readonly height: number }> = true
export const driverInput: Equal<
  keyof ShapeOf<typeof Driver>["input"], "Throttle" | "Steer" | "AimX" | "AimY" | "Fire" | "Boost"
> = true

// The children of a scene, by name.
export const carParts: Equal<
  keyof PartsOf<typeof CarScene>, "frontLeft" | "frontRight" | "backLeft" | "backRight" | "turret" | "sensor"
> = true
export const arenaSlots: Equal<
  keyof SlotsOf<typeof ArenaScene>, "walls" | "humans" | "bots" | "horde" | "shells" | "wrecks"
> = true
export const driverSlots: Equal<keyof SlotsOf<typeof HumanDriver>, "car"> = true

// Every kind below a scene, which is what a stage has to cover and what a cue may name.
export const arenaMembers: Equal<
  MembersOf<typeof ArenaScene>,
  "Arena" | "Wall" | "Pickup" | "Driver" | "Car" | "Wheel" | "Turret" | "Sensor" | "Horde" | "Shell" | "Wreck"
> = true
export const carMembers: Equal<MembersOf<typeof CarScene>, "Car" | "Wheel" | "Turret" | "Sensor"> = true
