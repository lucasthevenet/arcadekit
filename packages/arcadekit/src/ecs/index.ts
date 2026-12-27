/** Define a column layout, a schema-backed value or a tag that marks entities without adding data. */
export * as Component from "./Component.js"
/** Refer to an entity across systems without depending on its current row in storage. */
export * as Entity from "./Entity.js"
/** Select the numeric storage type for a column in a structured component. */
export * as Field from "./Field.js"
/** Place a system in the tick order, from input and decisions through physics and cleanup. */
export * as Phase from "./Phase.js"
/** Combine components into a reusable template for spawning entities. */
export * as Prefab from "./Prefab.js"
/** Select entities by the components they have and declare which fields a system may read or write. */
export * as Query from "./Query.js"
/** Connect entities with one-to-one, one-to-many or parent links. */
export * as Relation from "./Relation.js"
/** Declare data shared by systems in a world, independent of individual entities. */
export * as Resource from "./Resource.js"
/** Declare component access, order systems relative to one another and control which ticks they run on. */
export * as System from "./System.js"
/** Convert between local and world coordinates and reparent objects in a transform hierarchy. */
export * as Transform2D from "./Transform2D.js"
/** Compose parent and child transforms and query an object’s pose in world space. */
export * as Transform3D from "./Transform3D.js"
/** Assemble the components, prefabs, resources and systems a node holds, then compare world snapshots. */
export * as World from "./World.js"
export type { Commands } from "./Commands.js"
