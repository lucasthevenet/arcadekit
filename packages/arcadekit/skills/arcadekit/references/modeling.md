# Model a game from its rules

## Describe one playthrough

Write down what the player sees, what they can do, what could prevent it and how they learn the outcome. Identify the initial state, the choices that advance play, the end conditions and what survives a restart. Turn that description into [a story](./testing.md) as you implement it.

In **Beacon Run**, a boat leaves the harbor and lights a course's beacons in order before fog closes the route. One player can steer and light the beacons. A crew shares the same boat, and anyone aboard can do either. Both modes run the same `Run` scene.

Trace a single interaction. The keeper presses the lamp control. If the boat is close enough, the next beacon lights. The last light ends the run, shows the time and can improve the course record. Pressing too early leaves the beacon dark. The player can keep moving and try again.

## Classify each value

| Question | Representation |
| --- | --- |
| Does it stay fixed for every run? | A constant shared by the rules and the view |
| Does the caller choose it at the start of a run? | A field in the contract's `props` schema |
| Does it require loading before the rules can run? | Load it in a local scene first, then pass it as `props`. Supply a fixture in tests. |
| Must a future tick remember it? | A field in the `model` or a component in the world |
| Can it be computed from the current state? | A pure selector shared by rules and presentation |
| Does another scene need it? | A field in the contract's `shares`, projected from the model and props |
| Does it exist only on this machine? | The model of a local scene, or a resource owned by the view |

For each value with a lifetime, decide who can change it and when it resets. Avoid storing a derived flag alongside the data that determines it. The view and the decision should agree about whether a move is available.

The harbor passes the chosen course to the run. The number of lit beacons determines the next target, and the boat's position determines whether it's in reach. Both the lamp decision and the [prompt](./browser.md) use this selector. A finish or a timeout sets `finishedAt` and makes the lamp unavailable.

```ts
// src/run/Course.ts
import { Schema } from "effect"

export const CourseId = Schema.Literals(["cove", "strait"])
export type CourseId = typeof CourseId.Type

export const hz = 60
export const fogTick = 20 * hz
export const beacons = { cove: [280, 40, 160], strait: [120, 260, 60, 220] } as const
export const RunModel = Schema.Struct({
  x: Schema.Finite,
  lit: Schema.Int,
  finishedAt: Schema.NullOr(Schema.Int)
})

export function lampTarget(course: CourseId, model: typeof RunModel.Type) {
  const x = beacons[course][model.lit]
  if (model.finishedAt !== null || x === undefined) return undefined
  return { x, inReach: Math.abs(model.x - x) <= 12 }
}
```

Read [A first scene](https://arcadekit.dev/guides/scene/) and [Load assets](https://arcadekit.dev/guides/assets/).

## Name intent and outcomes

- Everything a player does is input. Name an action for the intent, such as `Steer` or `Lamp`, so the same rule works with a keyboard, gamepad or touchscreen. Write the names in PascalCase.
- Use a choice for a request that carries data. Name it with a verb. List every condition that could refuse it. Give a refusal enough data to explain it to the player.
- What a scene tells others is a message. Name one it emits in the past tense and include the result that other scenes need. For continuous motion, return the updated model from `step`. Emit when something significant happens, such as crossing a finish line.
- Reserve `invariants` for states that should be impossible. A missed jump or a refused move is ordinary play. Test that the player can recover from it.

Here the lamp is a press. The scene emits `OutOfReach` for an attempt that failed and `BeaconLit` for one that worked. The last accepted press also emits `RunEnded`. The [campaign](./runtime.md) listens for it to show results and [save the best time](./persistence.md). Neither the controls nor the view write a score.

Read [Handle input and messages](https://arcadekit.dev/guides/messages/).

## Decide when a rule takes effect

Consider the tick a player enters a target area while pressing the lamp. A press is handled before movement in the scene's `step`. It sees the previous position plus any changes made by earlier handlers. An automatic pickup on arrival belongs after movement, in `step` or a contacts system. If a press should stay valid for a few ticks, model its expiry explicitly.

Specify simultaneous requests, ties and the exact tick a cooldown expires. Use ticks for deadlines and seconds for rates. Keep input buffering and grace periods in the simulation so a replay makes the same decisions.

Read [Tick timers](https://arcadekit.dev/guides/time/) and [the order of a tick](./building-blocks.md).

## Choose where state lives

- **A few objects.** A schema-backed model and pure helpers often cover a whole game. Start here for a board, a runner or a single vehicle.
- **One of something per player.** Give a scene a `key` and select one child for each member of `players`. Each has its own model and receives its owner's input.
- **An entity with rules of its own.** Give each kind of player, enemy, vehicle, door or projectile a scene that lives in a shared world. Its body, rules, damage and end are in one file. See [Give an entity its own scene](./worlds.md).
- **Many objects sharing behaviors.** Keep score and match rules in the model. Give moving objects components and process them in systems. See [Worlds and physics](./worlds.md).
- **A separate lifetime.** Use a child scene when a menu, level or phase starts and ends on its own. For a score label, read the existing state in a view. See [Compose the game](./runtime.md).
- **Progress across sessions.** A run's current position belongs in its checkpoint. Preferences and unlocked courses belong in a versioned profile. See [Saves and replay](./persistence.md).

## Match a mechanic to an existing module

Define a ruleset once. For definitions that expose `.schema` and `.initial()`, use the schema for the model field and create a fresh initial value for each player. When an operation returns an Effect `Result` synchronously, match its success and failure in the handler. Return the updated model on success or `$.emit` a refusal.

| Mechanic | Design choice |
| --- | --- |
| [Items and crafting](https://arcadekit.dev/guides/inventory/) | `Inventory` and `Crafting` from `arcadekit/inventory` check capacity and ingredients together. Test that a refused batch preserves every slot. |
| [Abilities](https://arcadekit.dev/guides/abilities/) | Use `Ability` from `arcadekit/abilities` for costs, charges, cooldowns and channels. Process requests, step each actor once per tick and apply each pulse in the scene. |
| [Turn order](https://arcadekit.dev/guides/turns/) | Use `Turns` from `arcadekit/turns` for simultaneous or sequential choices. Check the turn number and player. Advance timed windows in simulation ticks. |
| [Dialogue and quests](https://arcadekit.dev/guides/dialogue/) | Use `Dialogue` from `arcadekit/dialogue` for guarded replies and `Quest` from `arcadekit/quests` for objectives and one-time claims. A reply can emit a message that advances a quest. |
| [Progression](https://arcadekit.dev/guides/progression/) | Use `Progression` from `arcadekit/progression` for XP, unlocks and ranks. Derive available points from the track and bought ranks. |

## Check the design

Can a headless test reach the goal using only props, a seed and ordered inputs? Can the same test explain a refusal? If an answer depends on frame rate, a DOM read or a pending request, move that dependency to a local scene and give the simulation the result as input or props.
