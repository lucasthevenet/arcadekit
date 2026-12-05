# A waiting event is a row

A waiting event is a row in its channel. The channel does not keep the object a game used to pass to `emit`.

The events in the measured case are structs of numbers. For those, the row is columns, and the hash reads the columns as words. On the run in [#663](https://github.com/lucasthevenet/arcadekit/pull/663), a hash check added about 7 µs to that case when the rows were columns, and about 330 µs when each waiting event was encoded through its schema. The fold of the object in [#672](https://github.com/lucasthevenet/arcadekit/pull/672) still cost 36 µs on top of the tick. Those are medians from those runs, on a shared machine. The hash of the columns does not walk the schema.

`Event.define` compiles a layout from the schema once. The game does not pick a layout. There is one define, one emit, and one read. This is the rework [issue 673](https://github.com/lucasthevenet/arcadekit/issues/673) asks for.

## The channel stores columns, and cells for everything else

`Channel` in `packages/arcadekit/src/EventBus.ts` holds one layout and the rows waiting to be read.

```typescript
interface Layout {
  /** How many arguments `emit` takes. Zero when the event has no payload. */
  readonly arity: number;
  /** True when every leaf is a column. With no refused row, the hash does not call the schema. */
  readonly columnsOnly: boolean;
  /** Column leaves in schema order. A nested struct is walked in field order. */
  readonly columns: readonly ColumnLeaf[];
  /** Leaves a column cannot hold. Empty when `columnsOnly` is true. */
  readonly cells: readonly CellLeaf[];
}

interface ColumnLeaf {
  readonly kind: "f64" | "bool" | "string";
  /** True for `EntityId`. The stored value is still the id number. */
  readonly entity: boolean;
  /** Which argument holds this leaf. */
  readonly argument: number;
  /** The top-level field name. Empty when the payload is not a struct. */
  readonly field: string;
  /** Names under that field. Empty when the argument is the leaf itself. */
  readonly path: readonly string[];
  /**
   * How a missing value is written, for `Schema.NullishOr`, `Schema.NullOr`,
   * `Schema.UndefinedOr`, `Schema.optional`, and `Schema.optionalKey`.
   * `"none"` when the leaf is required.
   */
  readonly nullish: "none" | "null" | "absent";
  /**
   * A constraint the schema would refuse, such as an integer range.
   * Absent on `Schema.Number`, which accepts NaN and the infinities.
   */
  readonly accepts?: (value: unknown) => boolean;
}

interface CellLeaf {
  readonly argument: number;
  readonly field: string;
  readonly path: readonly string[];
}
```

A cell is a leaf the walk does not recognize as a column. An array, a `Date`, a bigint, a class instance, `Schema.Unknown`, a union other than the nullish wrappers above, and a struct field the walk cannot place all become cells. An unrecognized schema becomes a cell too. The hash and the save then use the codec, which already knows how to write it.

The channel keeps:

- `count` and `base`. Live rows are `[0, count)`. `base` is the number of the oldest live row among every row ever emitted, so a reader's cursor outlives a drop.
- One `Float64Array` per `f64` leaf, one `Uint8Array` per `bool` leaf, one `string[]` per `string` leaf. Capacity may exceed `count`. The hash, the save, and the read use `count` only.
- One `Uint8Array` per nullish leaf. A `1` means the value is present. A `0` means the schema's written form for a missing value, and the column slot is unused.
- `readers`, `mark`, `txEnd`, `emittedIn`, and `endBefore`, with the same meaning they have now.
- `refused`, the arguments of a row whose types do not fit, keyed by row index. Every emit takes the next index, including a refused row, so later rows keep their order. The column slots of an ill-typed row stay unused. A row that fails `accepts` is written in the columns and marked beside them. Both marks are empty on the hot path, and a `Schema.Number` leaf has no `accepts`.
- One `unknown[]` per cell, only when the layout has a cell. The cell holds the value the game passed.

A zero is stored as `0`. JSON has one zero, and a load writes `0`, so the stored bits are the bits a loaded row has. `addColumn` can then hash the `Float64Array` as it stands. A reader sees `0` for a value that was passed as `-0`.

NaN is stored as a NaN. `addColumn` in `packages/arcadekit/src/Ecs/hash.ts` counts every NaN as one NaN. An infinity is stored as its bits. `Schema.Number` accepts both. A schema that refuses an infinity marks the row refused. The bits stay so the reader still sees the value.

An entity id is the number `idOf` reads, stored in an `f64` column. `EntityId` in `packages/arcadekit/src/Schemas.ts` encodes to that number and decodes with `entityOf`. The view's field is `entityOf` of the stored number. A `Spawned` id and an `Entity` share that number. The row is read only after the run that spawned it has ended. `accepts` for `EntityId` is the integer range the schema already states.

The columns grow by doubling. Spare capacity is not part of the hash, the save, or a capture.

## The game writes define, emit, and read

`Event.define` keeps the signature it has. The payload type still comes from the schema. An event with no payload is still `Event.define(name)`.

```typescript
function define(name: string): Event<void>;
function define<S extends Schema.Codec<unknown, unknown>>(
  name: string,
  payload: S
): Event<S["Type"]>;
```

The event stores the layout beside `codec`. The struct overload captures the schema's fields as a const type parameter, so the argument order of `emit` is the field order. A type test must reject `emit("hi", entity)` for a struct whose fields are an entity id and then a string, and accept `emit(entity, "hi")`.

`read` stays a list of the payload type.

```typescript
interface Reader<P> {
  readonly read: () => readonly P[];
}

interface Emitter<P> extends Reader<P> {
  emit(...args: Args<P>): void;
}
```

`Args<P>` is one tuple.

- `Event<void>` takes no arguments. The call is `emit()`.
- A struct takes one argument per top-level field, in schema order. Each argument is `WithSpawned` of that field. A nullish field's argument includes `undefined`. The caller passes `undefined` for a nullish field that is not last. A trailing nullish field may be left off.
- Any other payload takes one argument, the payload. `Event<number>` stays `emit(n)`. A class instance stays `emit(instance)`.

The type is a tuple, so the call checks the count and the types. `...args` is only in that type. The function is declared with sixteen named parameters, and it reads only as many as the layout has fields. It does not read `arguments`, and it does not pack the arguments into an array when the values fit. A rest parameter allocates. #663 measured that array at 389 collections for 638 events, and named parameters at none.

`Event.define` throws when a struct has more than sixteen top-level fields. The error names the event. Sixteen is how many parameters the function declares. A nested struct counts as one argument, so a wide payload nests and uses the same `emit`.

The game writes `emit(x, y, amount)`. An object literal `emit({ x, y, amount })` is allocated before the function runs, and the kit cannot stop that while the call is written as a literal. The probe in #663 measured the literal at 29 to 30 ns an event and 664 garbage collections across 638 events a tick. The same probe measured named parameters at 4.9 to 6.7 ns and no collections. `emit(x, y, amount)` is that named-parameter call. A rare event uses it too. There is no second signature that still takes the object.

```typescript
const Asked = Event.define(
  "arcadekit/Save.Asked",
  Schema.Struct({ slot: Schema.String })
);
asked.emit(slot);

const Started = Event.define("game/Started");
started.emit();
```

`Save.Asked` is that shape today, in `packages/arcadekit/src/Save.ts`. The call changes from `emit({ slot })` to `emit(slot)`.

`emit` validates nothing. It does not call the codec. A value whose type fits its column and passes `accepts` is written into the columns and the cells. `emit` reads the fields of a nested object and then drops that object. A value that fails `accepts` is still written. The row is marked refused, and a reader sees the value. A value whose type does not fit is kept in `refused` with the other arguments of that row. Both kinds of refusal hash as null and throw on save.

`read` returns a new array of views. A view of a struct is a plain object. A view of a bare number, boolean, or string is that value, with no object. A view of an event with no payload is `undefined`. The array and the struct views are allocated for that read. They stay valid after a later read. The channel does not keep them.

`Sound.on` and `ui.events` receive those views. `Sound.on`'s function still takes the payload type. `ui.events` is still a `Stream` of the payload type. A UI may hold the view. The channel keeps the columns.

## What the bus, the outbox, the hash, the save, and a migration see

The layout's `write` is created once in `Event.define`. `Waiting.emit` calls it with the named parameters. On the hot path that call writes columns and increments `count`. It does not allocate.

`EventBus.emit` and `EventBus._emit` take the same arguments and call `Waiting.emit`. Every write into a channel goes through that path.

`Waiting.read` and the outbox's read build the array of views from columns, cells, and `refused`.

The outbox is told a copy of the rows. Each batch owns that copy. A `Float64Array` or `Uint8Array` in the batch is a new array of length `count`, filled from the live rows, not a view of the channel's buffer. The channel later splices that buffer from the front. A string column is a new array of the same strings. Strings are not copied character by character.

```typescript
interface ToldBatch {
  readonly def: Event<unknown>;
  readonly count: number;
  readonly numbers: readonly Float64Array[];
  readonly bools: readonly Uint8Array[];
  readonly strings: readonly (readonly string[])[];
  readonly present: readonly Uint8Array[];
  readonly cells: readonly (readonly unknown[])[];
  readonly refused: ReadonlyMap<number, readonly unknown[]>;
}
```

Each array in the batch has length `count`. One batch covers one event's new rows. #663 measured a column copy at about 1 µs for the port's case. That number is a record of their copy. The implementation profiles one unreported run of this copy before treating 1 µs as its cost.

`EventBus.close` copies first and drops second. Queued actions run before `events.open`, in `packages/arcadekit/src/App/Loop.ts`. `open` then sets `mark` to the end, so those rows sit below the mark. `Waiting.close` drops every row below `mark`. A drop that ran first would destroy them before the frame had a copy. Today `Waiting.emit` pushes the payload object onto `emitted` as well as onto `values`, and `close` drops `values` before `told` takes `emitted`. The object survives that order. A row in a column does not, so the copy has to happen first.

`Listener.echo` stores row values in the same shape as a batch. A tick run again matches a row by those values. Numbers use `Object.is`. A cell uses the deep equality `same` already uses.

`Outbox.lastTick` is built when something asks, from the batches told for that tick. It returns the emitted values by name, so a refused amount of `"three"` is `"three"`. `app.inspect().events` reads that record. The tick does not build it. On #663, `hits` was 18% faster than `main`, and the comment attributed the gap to building this record only when inspect asks.

`Waiting.hashed` returns a number, or `undefined` when no channel holds a row. `World.hashing` is unchanged. It still calls `store.hashed()` and `addData`. `addData` of one number is the store's contribution. The number is the column fold, then `addData` mixes that number's bits. `hashed` does not return the list of payloads, so `addData` does not stringify that list. `Store` does not grow a second hash method.

When `columnsOnly` is true and the channel has no refused row, `hashed` folds each holding channel in order of event name:

- the event name, with `addString`
- the live count, with `add`
- each `f64` column, with `addColumn`
- each `bool` column, with `addColumn` as `u8`
- each `string` column, with `addString` of each live string
- each presence column, with `addColumn` as `u8`

The fold uses `add`, `addString`, and `addColumn` only. A string column does not go through `addColumn`. That function has no string kind.

Otherwise `hashed` encodes each live row through the schema, folds a failure as null, and folds a success with `addData`. That is the cost #672 measured, and it applies to a layout that has a cell, or to a channel that holds a refused row. A horde event has neither.

How far a reader got is not in the hash. `Waiting.hashed` today returns the encoded payloads only, in `EventBus.ts`. The cursors stay in the save, under `read`, and out of the hash.

A world with no waiting event hashes as it does today. `hashed` returns `undefined`, and `World.hash` skips the store. A world with a waiting event hashes differently from a release that encoded those events into a list and stringified it. A recording from before fails its first hash check taken while an event is waiting. Matching that earlier number is not required. A game and the same game loaded from its save hash alike, because emit and load write the same bits.

`Waiting.contents` returns the record `inspect().stores["arcadekit/events"]` shows today. Each held name maps to the JSON form of its waiting rows, oldest first, and a refused row is null. It encodes to build that record. `World.hash` does not call it. Today `contents` calls `hashed`, at the end of `Waiting` in `EventBus.ts`, so a hash that returned a number would change what inspect shows. `contents` builds the record itself.

`Waiting.save` returns the same snapshot entry as today, or `undefined` when nothing is waiting.

```typescript
{ name: string; waiting: readonly unknown[]; read: Record<string, number> }
```

`waiting` is the JSON form, oldest first, produced by `Event.encode`. A refused row throws `SnapshotError` with problem `"cannot be saved"`, as an encode failure does today. `read` is how far each system and handler got, as a count from the oldest kept row. `base` is not stored.

`Waiting.load` decodes each JSON value with `Event.decode`, writes a row with the same rules as `emit`, and restores cursors from `read`. A name this program does not define, or a value the schema refuses, throws `SnapshotError` as it does today. A loaded row is not refused. The schema has already accepted it.

`Waiting.capture` copies the live slice of each column and the cell arrays. It does not call the schema. `Waiting.rewind` puts that copy back. `begin`, `rollback`, and `commit` truncate `count` and `refused` the way they truncate `values` today, and they move readers back.

`Migrate.to(event, { payload })` is unchanged. `changePayloads` in `packages/arcadekit/src/MigrateMoves.ts` maps each JSON element of `waiting` and encodes it again with the event's codec. It never sees a column. A save from this design is readable by that move because `waiting` is still that JSON.

`Event.encode` and `Event.decode` stay. They still return `Exit` and fail with `Event.Invalid`. They are the schema boundary for a tool. A tick does not call them.

## What each kind of payload does

A flat struct of numbers is columns only. The bench's five-field event is five `f64` columns. `emit(x, y, amount, kind, who)` writes five numbers and keeps no object. `read` builds one view object per row for that call.

A string leaf is a string column. `asked.emit(slot)` keeps the string and does not keep a wrapper. The string is the one the game already had.

An entity id is an `f64` column of the id number. The view's field is `entityOf` of it. The save writes the number, because that is what `EntityId` encodes. A load decodes to an `Entity` and stores the number again.

A nested struct of column leaves is columns. `argument` and `path` say which value they come from. The call passes the nested struct as one argument. `emit` copies its leaves into the columns and drops the object. A nested value the game wrote as a literal still allocates that value. The measured case is flat, so its `emit` has no nested literal.

An array is a cell. The channel keeps the array the game passed. A later write to that array is visible in the row, as it is today, because today the channel keeps the same object. The hash and the save run the schema for an event that has a cell. The measured case has no arrays.

A class instance, a `Date`, or a bigint is a cell. The channel keeps that value. `read` puts it on a view. The hash and the save run the schema, which is what turns a `Date` into its string and a bigint into its decimal text. A reader of a live row sees the `Date`. A reader after a load sees the `Date` the schema decoded. `inspect().stores` shows the JSON form, as `contents` does today.

An event with no payload has no columns and no cells. `emit()` increments `count`. The hash folds the name and the count. `read` returns an array of `undefined` of that length. `Event.encode` of `undefined` is null, and `Event.decode` of null is `undefined`.

A payload the schema refuses is still emitted. `read` and `lastTick` show the values that were passed, including a string in a number field. `hashed` counts that row as null. `save` throws. The channel already treats a refused payload that way.

These are the cases a save and a load must hash alike, the ones #672 pinned. `-0` against `0`. NaN and the infinities. A field left out, set to `undefined`, or set to a number, for `Schema.optional` and `Schema.optionalKey`. A nested array and a nested struct. A payload that is a bare number. A `Date`. An entity id the tick spawned, which the frame then reads. A refused row is the case that hashes as null and throws on save. Two events with the same numbers and different names hash differently, because the name is in the fold.

## Who keeps each promise

Each promise has one owner.

- One way to define, emit, and read. `Event.define` owns it. The layout is part of the event, and the game never names it.
- Every system reads each event once, whatever order the systems run in. `Waiting.read` owns it, with one cursor per reader in `readers`.
- A system reads only what was emitted before its run began. `Waiting.read` owns it, by stopping at `endBefore` when `emittedIn` is the current run.
- The emitter reads its own event on its next run. `Waiting.emit` records `endBefore` on the first emit of a run. `Waiting.read` uses that record.
- An event emitted during a tick is kept until the end of the following tick. `Waiting.open` stores the end in `mark`. `Waiting.close` drops the rows below that mark and advances `base`.
- A system that `System.runIf` skipped misses those ticks' events. The runner owns the skip, by not calling `read`. `Waiting.close` owns the drop. It drops by `mark`. A reader that never ran does not keep the rows.
- The tick, the frame stage, and the input stage each hear a tick's events. `Waiting` owns the tick's cursors. `Outbox` owns the frame stage, the input stage, and outside code.
- The outbox is not saved, not hashed, and a rewind does not take back what a stage has already heard. `Outbox` owns that. Rewind of the world restores `Waiting` only. `EventBus.rewound` tells the outbox the moment the game returned to.
- After a rewind that plays on, events are heard afresh. `Outbox.rewound` owns that, when `again` is false. `echo` stays empty.
- After a session runs the same ticks again, each event of those ticks is heard once. `Outbox.rewound` stores the heard rows on `echo`. `Outbox.read` drops a rerun row that matches one, in order, the way `same` does today.
- Events a refused action emitted are never heard. `Waiting.rollback` owns that. It truncates `count`, restores readers, and truncates the not-yet-told list. `EventBus.close` copies only what that list still holds, so the outbox is told only what survived.
- An event emitted outside the simulation throws. `EventBus.emit` owns that. It throws when there is no reader. No log holds an event. The action log is unchanged and still holds actions.
- The frame stage and the input stage cannot emit. `Listener.emit` owns the throw. `Waiting.emit` also throws while `world.frozen` is set, which is the same refusal for a handle that outlived its system.
- An entity an event names is spawned by the time the event is read. `Waiting.read` owns the timing, by hiding the current run's rows until the run has ended. The column holds the id number from the moment of `emit`.
- The waiting rows hash, save, load, rewind, and replay exactly. `Waiting` owns hash, save, load, capture, and rewind. Replay emits the rows again by running the ticks. `Outbox` owns hearing them once.
- A game hashes the same as the same game loaded from its save. The layout owns the stored form. `Waiting.emit` and `Waiting.load` both write it. Load decodes through the schema, then writes columns.
- The hash changes from an earlier release only when an event is waiting. `Waiting.hashed` owns that. It returns `undefined` when nothing is waiting, and a number when rows are waiting.
- How far a reader got is not in the hash. `Waiting.hashed` owns that. It folds names, counts, and row values.
- A snapshot entry stays `{ name, waiting, read }`. `Waiting.save` owns the entry. `name` is the event name. `waiting` is JSON, oldest first. `read` is a count from the oldest kept row.
- `Migrate.to` can still map a save of waiting events. `changePayloads` owns that. It maps JSON and encodes with the codec.
- `Event.encode` and `Event.decode` stay, and fail with `Event.Invalid`. Those two functions own that.
- Emitting validates nothing. The schema runs when a value leaves the program. `Waiting.emit` owns the silence. `Waiting.save`, `Event.encode`, and `Event.decode` own the schema. `Waiting.hashed` calls the schema only for a layout that has a cell, or a channel with a refused row.
- A refused row hashes as null and throws on save. `Waiting.hashed` owns the null. `Waiting.save` owns the `SnapshotError`.
- `Sound.on` and `ui.events` keep working, and a reader that wants one object gets a view. `Waiting.read` and `Outbox.read` own the view. `Sound.cues` and the view bridge keep calling `read`. The columns remain the channel's stored row.
- Two different events with one name throw on first use. `Waiting.channel` owns that, the first time an app uses the name.
- `-0` and `0`, a missing field and `undefined`, and the schema's field order. The layout owns the rule. `Waiting.emit` and `Waiting.load` apply it, so both sides hash the same bits.
- `EventBus.close` copies the new rows into batches the outbox owns, then `Waiting.close` drops. `EventBus.close` owns that order.
- `app.inspect` shows the waiting store and the last tick without hashing. `Waiting.contents` owns the store record. `Outbox.lastTick` owns `inspect().events`.

## The port writes the same define

grimbonk's four events, `Damaged`, `Burst`, `Zapped`, and `Cued`, stay `Event.define` of the structs they have. The port does not gain a second event type. Nothing in the port calls `push`.

Each call site passes one argument per top-level field, in the order that struct writes them. A number field is an `f64` column. A string field is a string column. The call allocates no payload object. The bench's case is the hot shape. Three hundred events of five number fields and three hundred of two. `damaged` is the handle from `yield* Event.Emitter(Damaged)`, and `cued` is the handle from `Cued`.

```typescript
damaged.emit(x, y, amount, kind, who);
cued.emit(cue, at);
```

The names in that sample are the bench's shape, five numbers and then two. The port's own field names stay the ones in its structs. The call is the same call `asked.emit(slot)` uses. The field names are in the type of `emit`, in schema order, and a swapped argument is a type error.

The implementation changes every struct emit in this repository in the same change. `emit({ a, b })` becomes `emit(a, b)`. `emit()` and `emit(n)` stay. The guide in `website/src/content/docs/guides/events-and-actions.md` changes with the call. The object form is not left in place as a second signature.

## What an implementation measures

The bar from #673 has three parts.

The port's case costs about as much with a hash check every tick as without one. On #663's machine, columns met that at 24.8 µs against 17.9 µs, a hash check of about 7 µs. The fold in #672 missed it at 70.84 µs against 34.44 µs, a hash check of 36 µs. "About as much" is the columns result on that run.

An emit makes no object. The call above is the one the #663 probe measured at no collections. `read` still builds views. The channel does not keep them. Whether those views bring collections back is not measured yet.

Every existing benchmark is no slower, by the rules in `packages/arcadekit/bench/verdict.ts`.

Add `hits` and `hitsHashed` to `packages/arcadekit/bench/app.ts`. They are not on `main`. The case is the one #663 and #672 timed. One system emits 300 events of five number fields and 300 of two. One frame system reads them and checks that it saw 600 and their damage. A pass is `app.tick` then `app.frame`. `hits` sets no hash check. `hitsHashed` hashes every tick.

Add `hashWaiting` to `packages/arcadekit/bench/accessors.ts`. It hashes a world that has 256 events of five numbers waiting, and nothing else in the pass. #663 measured that case at 6.8 µs in columns and 117.4 µs as objects. It guards the fold without the rest of a tick. The pair `hits` and `hitsHashed` is still the bar, because that is the port's case.

Compare `hits` and `hitsHashed` to each other on this build, turn and turn about, and report the median and the range. The frame's check is what shows the work happened. A run that did not see the damage throws, so it is not a timing sample. The base checkout cannot run these two. Its `emit` still takes one object, the damage check fails, and `bench/compare.ts` treats a variant the base cannot run as new. Do not read a time for them from the base.

Run the app suite against `main`.

```
bun run --cwd packages/arcadekit bench:compare <base> --suite app
```

Every variant that `main` already has should come out the same under `judgeAll`. `hits` and `hitsHashed` are new.

Run the storage-core suite against `main`.

```
bun run --cwd packages/arcadekit bench:compare <base>
```

That is `packages/arcadekit/bench/core.ts`, judged by `judge`. This design leaves `packages/arcadekit/src/Ecs` and `packages/arcadekit/src/Query.ts` alone. The suite checks that the storage core stayed as fast.

Profile one run of `hitsHashed` and leave that run out of the reported medians. The profile names the limiter. The column fold, the views built in `read`, and the outbox copy are the three places to look. The reported claim is the pair of medians.

Records this design reuses, from those earlier runs:

- The column hash on this case added about 7 µs, and named parameters allocated nothing. The outbox copy was about 1 µs. Building `lastTick` every tick was expensive enough to stop.
- Encoding the 600 payloads was 191 µs, `JSON.stringify` of the list was 65 µs, and hashing that text was 26 µs. A fold of the objects was 30 µs and missed the bar. Caching an encoded form saved nothing in the steady state, because each waiting event is hashed once. The columns-only hash does not encode and does not return a list, so it does not pay those three.

What the implementation still has to measure is the pair `hits` and `hitsHashed`, `hashWaiting`, the existing app variants, and the storage-core suite. The view objects in `read` are on both sides of the pair. The two variants do the same work apart from the hash check. A gap far past the column fold is a reason to read the profile before calling the bar met. The save and load cases listed above are tests, not benches. Each one compares `world.hash()` of a game with `world.hash()` of that game loaded from its save.
