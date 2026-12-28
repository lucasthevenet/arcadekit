# Model a game from its rules

## Describe one playthrough

Write down what the player sees, what they can do, what could prevent it and how they learn the outcome. Identify the initial state, the choices that advance play, the end conditions and what survives a restart. Turn that description into [a story](./testing.md) as you implement it.

In **Beacon Run**, a boat leaves the harbor and lights a course's beacons in order before fog closes the route. One player can steer and light the beacons. A crew shares the same boat, and anyone aboard can do either. Both modes run the same game.

Trace a single interaction. The keeper presses the lamp control. If the boat is close enough, the next beacon lights. The last light ends the run, shows the time and can improve the course record. Pressing too early leaves the beacon dark. The player can keep moving and try again.

## Find the nodes

Name the things in the playthrough. A thing with state or behavior of its own is a node.

- **One owner per value.** The boat owns where it is. The run asks for it and never sets it.
- **Compose instead of adding flags.** When cars, crates and doors can all break, write one `Health` node and add it to each. `Node.part(ref, Health)` finds it on whatever a shell hit.
- **The scene above decides.** A beacon knows whether it is lit. Which one is next, and when the run is over, belongs to the run.
- **Fixed data is not state.** Levels, stats and courses are constants or props.
- **A crowd is one node.** Hundreds of equal things with the same rule are entities of an [ECS world](./worlds.md) in one node. Do not start with one.
- **What only this machine knows is on the [page](./page.md).** Menus, settings, sound and the network are there, never in the game.

| Question | Representation |
| --- | --- |
| Does it stay fixed for every run? | A constant shared by the rules and the view |
| Does the caller choose it at the start? | A prop of the node |
| Does it require loading before the rules can run? | Load it on the page first, then pass it as a prop of the game. Supply a fixture in tests. |
| Must a future tick remember it? | A `Node.state` of the node that owns it |
| Can it be computed from the current state? | An Effect the node offers. Do not store it as well. |
| Does the page or HTML need it? | `match.read(root => ...)`, or `shows` when it has to leave the machine |

Beacon Run has fixed courses and three kinds of nodes.

```ts
// src/run/course.ts
import { Schema } from "effect"

export const CourseId = Schema.Literals(["cove", "strait"])
export type CourseId = typeof CourseId.Type

/** Where the beacons of a course stand, in the order they are lit. */
export const beacons = { cove: [280, 40, 160], strait: [120, 260, 60, 220] } as const
/** Seconds until the fog closes the route. */
export const fog = 20
export const reach = 12
```

Read [A first node](https://arcadekit.dev/guides/first-node/) and [Build bigger games with nodes](https://arcadekit.dev/guides/nodes/).

## Name intent and outcomes

- Everything a player does is input. Name an action for the intent, such as `Steer` or `Lamp`, so the same rule works with a keyboard, gamepad or touchscreen. Write the names in PascalCase.
- Use a `Message.player` for a request that carries data. Name it with a verb. List every condition that could refuse it. Give a refusal enough data to explain it to the player.
- Name a signal or a message in the past tense, such as `died` or `RunEnded`, and include what listeners need. Announce something significant, such as crossing a finish line, not the motion of every tick.
- A missed jump or a refused move is ordinary play. Test that the player can recover from it.

Here the lamp is a press. The run announces `OutOfReach` for an attempt that failed and `BeaconLit` for one that worked. The last accepted press also announces `RunEnded`. The [page](./page.md) listens for it to show results and [save the best time](./persistence.md). Neither the controls nor the view write a score.

## Decide when a rule takes effect

Consider the tick a player enters a target area while pressing the lamp. A press is handled before anything moves, so it sees the previous position. An automatic pickup on arrival belongs after movement, in `Node.process` or in an area's `entered` signal. If a press should stay valid for a few ticks, remember it with a `Node.timer`.

Specify simultaneous requests, ties and the exact tick a cooldown expires. Keep input buffering and grace periods in the game, so a replay makes the same decisions.

Read [the order of a tick](./nodes.md) and [Timers](https://arcadekit.dev/guides/time/).

## Match a mechanic to an existing module

Define a ruleset once. For definitions that expose `.schema` and `.initial()`, keep a fresh initial value in a `Node.state` of the node it belongs to, such as the inventory of a player. When an operation returns an Effect `Result`, match its success and failure in the handler. Set the state on success, or announce a refusal.

| Mechanic | Design choice |
| --- | --- |
| [Items and crafting](https://arcadekit.dev/guides/inventory/) | `Inventory` and `Crafting` from `arcadekit/inventory` check capacity and ingredients together. Test that a refused batch preserves every slot. |
| [Abilities](https://arcadekit.dev/guides/abilities/) | Use `Ability.make` from `arcadekit/abilities` for costs, charges, cooldowns and casts that take time. The cast is a `Timeline` whose calls act on the game. Handle the refusal of `cast`. |
| [Hit stop](https://arcadekit.dev/guides/hit-stop/) | Use `HitStop.make` from `arcadekit/combat` in the `make` of each fighter, and `target.stop.hit({ for, by: attacker.stop, knock })` when a blow lands. Push the target in `release`, never next to `hit`. Hits that follow each other get shorter by themselves. |
| [Modes](https://arcadekit.dev/guides/modes/) | Use `Mode.make` when a node does different things at different times. Declare handlers, timers and children in the mode they belong to. Do not keep a mode in a `Node.state` that every handler has to check. |
| [Tweens and timelines](https://arcadekit.dev/guides/timeline/) | Use `Tween.make` for a value that is sent somewhere while the game runs and `Timeline.make` for a known sequence. |
| [Turn order](https://arcadekit.dev/guides/turns/) | Use `Turns` from `arcadekit/turns` for simultaneous or sequential choices. Check the turn number and player. Advance timed windows in ticks. |
| [Dialogue and quests](https://arcadekit.dev/guides/dialogue/) | Use `Dialogue` from `arcadekit/dialogue` for guarded replies and `Quest` from `arcadekit/quests` for objectives and one-time claims. |
| [Progression](https://arcadekit.dev/guides/progression/) | Use `Progression` from `arcadekit/progression` for XP, unlocks and ranks. Derive available points from the track and bought ranks. |

## Check the design

Can a headless test reach the goal using only props, a seed and ordered inputs? Can the same test explain a refusal? If an answer depends on frame rate, a DOM read or a pending request, move that dependency to the page and give the game the result as input or props.
