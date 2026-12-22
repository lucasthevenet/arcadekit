# Synthesis: how the three candidates become one design

Three candidates answered `BRIEF.md` independently, each on Claude Opus 5.6: [A](candidates/a/DESIGN.md) (one tree with typed keys), [B](candidates/b/DESIGN.md) (scenes as services) and [C](candidates/c/DESIGN.md) (subtraction first). A separate Opus 5.6 session judged them read-only against the rubric. Its report is [JUDGE.md](JUDGE.md). This file records what the synthesis takes from each and why.

## What all three agreed on

They converged without seeing each other, which is the strongest evidence in this exercise. The synthesis keeps all of it.

- **The contract is the key.** A scene contract is already a typed, importable value, so it is the address other scenes read, send to and listen to. No separate shared key, port or numeric instance id.
- **Dependencies belong to logic, not to the contract.** `uses` lives on `.logic(...)`, so contract modules never import each other and two features can depend on each other without a cycle.
- **Scope is resolved in the tree.** Listing a contract in `uses` adds a requirement in `R`, as `Shared<Name>` does in Effect UI. Selecting the scene in the tree removes it; a `Layer` never does.
- **Two tiers.** Simulation scenes are replicated, checkpointed and rolled back. Local scenes (shell, menus, HUD) live on one machine. A simulation cannot name, contain or depend on a local scene, and this is a type error.
- **Views may declare local children only.** A view runs on one machine and only when something draws, so it cannot create simulation state.
- **Focus is derived, not stored.** A scene that exists and `captures` an action takes it. Nothing keeps a focus stack that could disagree with the tree.
- **Input is routed twice.** First over local scenes, then inside the tick over simulation scenes. The frame between the two passes is what is recorded, sent and replayed, so a replay never contains the pause menu.
- **Local scenes read predicted state and hear confirmed events,** once each, in tick order. A banner never shows a lap that rollback took back.
- **Restart by key, props are live,** `Scene.Status` is deleted, and `onEmit`, `Match` addressing, screen `extension` and `Ui.mount` go with it.

## Base: A's public shape

The judge scored the totals 25, 25 and 24 and decided on the disagreements. I agree with its pick, against my first reading, which favoured C for brevity.

- **Types.** A rejects the most illegal programs (33 cases). C lets a handler return another scene's step (`AnyStep`, `candidates/c/api/Scene.ts:146-147`), and its name-based scope accepted a fake contract that B rejected.
- **Public projection.** A's `shares` hides a scene's internals and can derive values. C makes the whole model public, so every reader couples to its shape.
- **Tier at the declaration.** `Scene.define` and `Scene.local` say the tier where the contract is written, without B's class boilerplate or C's flag. The synthesis renames the first to `Scene.simulation`, so neither constructor is the unmarked default.
- **One `logic()` call.** A and C infer every handler without annotations in one call. B needed a separate `compose()` step because its children did not infer into `on`.

## Grafts

### From B: the runtime rules

A's rules were the weakest part of A. The judge reproduced three defects on copies of A: a shared modal fired its choice twice across consecutive ticks, moving the countdown before the boats let them move, and a modal declared first but opened later lost.

1. **Messages settle within the tick in ordered rounds.** Round 0 runs timers, player messages, presses and `step`. Everything sent or emitted in round `k` is delivered in round `k + 1`. Each recipient's inbox is sorted by the sender's position in the tree, then by call order. More than 64 rounds fails the tick with `TickFailed`. This replaces A's next-tick mail, which cost a tick per hop and put mail in the checkpoint.
2. **Reads see the start of the current round.** Visiting scenes in any order gives the same result, and a listener that handles `LapCompleted` and then reads the boat sees the new lap.
3. **A capture blocks everything outside the captor's subtree.** This replaces A's "front to back" walk, under which a sibling declared after a captor still received input.
4. **The most recently mounted captor wins.** Each node gets a mount serial, which is part of the checkpoint. The judge found a hole: a late joiner's inventory beat a race-wide modal. The synthesis amends the rule. An unowned captor beats a player-owned one, then the most recent wins, then tree order breaks a tie between nodes mounted on the same commit.
5. **Capturing a `global` action is a type error** (`candidates/b/game/negative.ts:188-190`).
6. **No `$.run` in simulation scenes.** A simulation scene cannot start an effect. An effect that should follow a simulation fact is a policy or a local scene that hears the confirmed event and sends a player message with the result. The result is then an ordinary recorded input, so replay needs no services and no peer has to guess who runs the effect.
7. **B's scope lookup.** Look at the reader's children, then at each ancestor's children, nearest first, skipping the reader itself. A resolved `Boat` from inside a boat to that boat, so a boat could not see its rivals.

### From C: input handling

1. **Handling a press does not consume it.** A tutorial scene that listens for boost must not take it from the boat. Only `captures` excludes.
2. **A button in a frame is `{ held, pressed }`.** The press edge is found when sampling, so a tap shorter than a tick survives, and a predicted frame never repeats a press.
3. **C's order-flip check,** extended to reorder captors as well as listeners.
4. **The "already declared by logic" view error** (`candidates/c/game/negative.ts:67-69`).

### Not grafted

- **B's controls as services** (`$.read(Helm)`, `on: { Helm: { boost } }`, one `Layer` of bindings per seat). It is the most uniform idea in the arena, but the judge found its rebinding covers buttons only and the central layer list is the wiring problem 6 asks to remove. Controls stay as A declares them: actions with default bindings beside the feature, read through `$.input` and handled with `press`.
- **B's own children in scope without listing.** B paid for it with `compose()`. Listing own children in `uses` is one word per child and keeps one call.
- **C's `Logic.of` / `.at` spelling.** It reads well but changes vocabulary without removing a concept. It is noted as an open question below.

## Flaws all three share, and the fixes

1. **Discarded transitions compile.** `$.evolve(...)` that is not returned loses the change. Types cannot catch an unused value. The runtime records the last transition each handler creates from `$`; in development, returning anything that does not descend from it fails with the handler's name. A lint rule that reports a statement made only of a call chain starting at `$` catches the rest. The stock `no-unused-expressions` rule skips calls, so it is not enough (DESIGN.md section 9).
2. **Captures work on actions, not physical buttons.** If `Ui.confirm` and `Sail.boost` share pad South, an open inventory confirms and the boat boosts. The fix is resolved before the frame exists, where bindings are known. Actions that one physical press drives for one seat form a **press group**, which the frame records. When routing delivers an action of a group to a captor, the other actions of that group are blocked for that press. The group is part of the recorded frame, so every peer and every replay agrees.
3. **A closing modal can fire twice.** Two seats confirming on the same tick fired two choices in B and C. Two rules fix it. A local scene is owned by the seat whose press or message created it, unless its logic says `owner: "shared"`. An owned modal still captures every seat's actions, but only its owner's presses reach its handlers. A shared scene handles at most one press per action per tick, the lowest slot first.
4. **Roster changes, timers and player messages were never modeled.** B's kernel threw when the roster changed on a committed state. The synthesis model must cover a player joining and leaving mid-race before any runtime work starts.

## Open questions for the implementation

- Whether `uses` should also accept a contract's own children implicitly, if a later TypeScript version infers `children` into `on` without a second call.
- `Logic.of(key, props)` and `Contract.at(key)` as the spelling for declaring and addressing an instance, from C.
- Whether `shares` may return functions. The judge asked to restrict it to data plus pure helpers so it stays serializable for inspection.
