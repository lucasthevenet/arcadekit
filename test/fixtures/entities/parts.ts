/** What the things of these games have in common. A component is data, and any rule may work with it. */
import { Component, Field } from "arcadekit"

/** Where it is, in metres. A spawn has to say, because no default would be right. */
export const Position = Component.make("Position", { x: Field.f32(), y: Field.f32() })
/** Which way it faces, in radians. */
export const Heading = Component.make("Heading", { angle: Field.f32(0) })
/** Metres per second. */
export const Velocity = Component.make("Velocity", { x: Field.f32(0), y: Field.f32(0) })
