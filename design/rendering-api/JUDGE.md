# Judge's report

Written by a read-only Claude Opus 5.6 session that read every candidate, reran its checks and probed claims on throwaway copies. Reproduced verbatim. Paths are relative to each candidate's folder.

# Verdict: base on A, with B's runtime semantics

A has the best public shape. Its tick and focus rules are the weakest of the three, but replacing them changes little game code. The totals are nearly tied (25, 25, 24), so the disagreements decided it, not the sum.

**What I ran**
- All three typecheck (exit 0) and all three models pass.
- With the `@ts-expect-error` directives removed, every negative case fails: 33 in A, 25 in B, 18 in C. I skimmed the errors and they match the stated reasons.
- I ran type and model probes on copies in my scratch directory. The repo is unchanged.
- The `api/` files are declarations only, so no Story test has run for any candidate.

## Scores

| | A | B | C |
|---|---|---|---|
| Coverage | **5** Its story covers countdown, pause, per-owner inventory and replay (`game/story.ts:19-50`). | **4** Rebinding covers only buttons (`game/settings/Settings.ts:9-12`, `api/Controls.ts:66`). View-mounted HUDs don't exist in Story (`api/Story.ts:28`). | **4** All six problems are covered, but confirm and boost share pad South (`game/boat/contract.ts:7`, `game/menu/controls.ts:8`). |
| Determinism | **3** Rollback converges, but sibling order decides whether a capture works (`game/race/race.ts:17`). | **4** Visit order is irrelevant (`model/run.ts:89`), but mount serial misorders a late joiner. | **4** It has the widest model checks (`model/run.ts:67-90`), but no frame slot for command results (`api/Session.ts:15-20`). |
| Types and inference | **5** Unannotated handlers stay typed even when written before `children`; it has the most negative cases. | **5** Its requirement rejected a fake scene with the same name, which C's name-based `InScope` accepted. | **3** A handler may return another scene's `Step` (`AnyStep`, `api/Scene.ts:146-147`). |
| Ergonomics | **4** One `logic()` call with controls beside the feature, but own children are repeated in `uses` (`race.ts:12`). | **3** It adds a `compose` step, triple-named classes and a layer list (`game/app/main.ts:11`). | **5** It has the smallest game (545 lines) and the same verbs in logic and views. |
| Idiomatic Effect | **4** Tree-only `InScope` requirements plus ordinary services and Layers (`api/Scene.ts:103`). | **5** Scenes are Context services, and tests stub them with `Layer.succeed` (`game/story.ts:60`). | **3** Contracts are plain addresses, and fakes need a second logic (`DESIGN.md:192`). |
| Subtraction | **4** Removes `onEmit`, `Status`, `Match` and `extension` (`DESIGN.md:221-229`). | **4** Also removes simulation commands, but adds drivers and `compose` (`DESIGN.md:237-249`). | **5** Removes the most, and reuses existing modules (`api/unchanged.ts`). |

## Disagreements

**1. Cross-scene delivery: B.**
- Two players confirming a shared modal on consecutive ticks fired its choice twice in A and once in B and C. A's modal stays alive while its event is in the mail.
- When a listener handled a lap event and then read the boat, B returned the new lap and C the old one (`{"event":1,"read":0}`).
- A also puts mail in the checkpoint and takes two ticks from a lap to `Finish`.
- B's cost is that a read means "at the start of this round", which needs one clear sentence in the docs.

**2. Which modal is in front: B's rule, with a fix.** There are two separate questions here.
- *What a capture blocks:* B and C are right that everything outside the captor's subtree goes neutral. Moving the countdown first let boats move in A (x = 3) but not in B or C (x = 0).
- *Which captor wins:* recency is better. A modal declared first but opened later won in B and lost in A and C.
- *B's hole:* with a race-wide modal open, a late joiner's inventory beat it, while an existing player's did not.
- *B's overclaim:* "Declaration order never decides" (`DESIGN.md:184`) is false for two modals mounted on the same commit.
- *Proposed fix, not tested:* unowned captors beat player-owned ones, then most recent wins.

**3. Controls: A and C's declarations, with C's press handling.**
- Defaults beside the feature avoid B's central layer list. Rebinding by message also covers axes.
- A's rule that handling a press consumes it is wrong. A tutorial scene that only listened for boost took it from the boat (boat 0, tutorial 1). In B and C both heard it.
- Keep B's compile-time ban on capturing a global control (`game/negative.ts:188-190`). C accepted that capture silently.

**4. Effects in simulation: B.**
- A says a confirmed effect's result is recorded (`DESIGN.md:198`), but not which peer runs it. A scene that sends itself `Math.random()` typechecks in A and C.
- C has nowhere in a frame to put the result.
- Today the authority runs these effects on confirmation (`apps/docs/src/content/docs/guides/composition.md:52`). That should become a named policy whose result enters as a recorded message.

**5. Projection and `compose`: A on both.**
- A's `shares` hides internals and can derive values (`game/course/contract.ts:14-20`). B and C both copy `laps` from props into the model. C also exposes the whole model (`DESIGN.md:204`).
- Restrict `shares` to data plus pure helpers, because A's version returns closures.
- `compose` is avoidable. A and C infer everything in one call, at the cost of listing own children in `uses`.

**6. Tier spelling: A.**
- `Scene.define` and `Scene.local` put the tier at the declaration without a flag or class boilerplate.
- All three enforce the boundary in types, so this is only about readability. Consider naming the first one `Scene.simulation`.

## Grafts

**From B**
1. Ordered same-tick rounds, round-start reads and the 64-round limit, replacing A's mailbox.
2. Subtree capture with recency, amended as in item 2, plus typed rejection of capturing a global.
3. No `run` in simulation scenes, and B's scope lookup. A resolves `Boat` from inside a boat to itself, so a boat cannot see its rivals. B found the rival, and its rules resolve an inventory to its own boat (`DESIGN.md:102`).

**From C**
1. Presses are not consumed by handling them.
2. Frames carry `{ held, pressed }`, so short taps survive and predictions never repeat a press (`DESIGN.md:105`, `model/run.ts:85`).
3. The sibling-order check in `model/run.ts:87-90`, extended to reorder captors, plus the "already declared by logic" view error (`game/negative.ts:67-69`).

## Flaws shared by all three

1. **Discarded transitions compile.** `$.evolve(...)` without returning it loses the change silently. The synthesis needs a mutable draft, a lint rule or a development-time check.
2. **Captures work on actions, not physical buttons.** In C, one pad South press both confirmed and boosted. B (`DESIGN.md:270`) and C (`:202`) admit this. A's bindings only avoid the overlap. Consider letting a captured press also suppress other actions from the same source, resolved before the frame is built.
3. **A closing modal can fire twice.** Two seats confirming on the same tick produced two choices in B and C. A failed on consecutive ticks; I did not run it for the same tick. Define when a scene stops accepting input.
4. **The hardest state is unmodeled.** No model covers roster changes, timers or player messages. B's kernel threw when I changed the roster on a committed state. Its specification applies the roster first, but finds nodes by re-evaluating `children`. Model joining and leaving before building the runtime.
