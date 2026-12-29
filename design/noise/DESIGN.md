# Noise: a function of a seed, a pattern and a place

Status: **built.** This is C8 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973), and [the guide](../../apps/docs/src/content/docs/guides/math.mdx#smooth-random-numbers) teaches it. [Noise.ts](../../packages/arcadekit/src/math/Noise.ts) is the whole module, and [noise.test.ts](../../packages/arcadekit/test/noise.test.ts) is its test. The [prototype](https://github.com/lucasthevenet/arcadekit/tree/9baffd85ba75d9e03e90b5131640a2bbce47b129/design/noise) is no longer in the tree. Its `check.ts` measured the numbers here and those in the table of `Noise.ts`.

## In short

1. There are two functions, `Noise.simplex` and `Noise.value`. They take the same arguments, so one can stand in for the other.
2. They keep nothing. A checkpoint holds the seed and no noise.
3. `size` is the distance from one hilltop to the next. It means the same for both kinds and in 1D, 2D and 3D.
4. The result is from -1 to 1, and more octaves do not make the hills flatter.
5. Node, Bun and Chromium give the same bits.

## The API

```ts
// packages/arcadekit/src/math/Noise.ts
interface Pattern {
  readonly size: number      // From one hilltop to the next, in metres, tiles or ticks
  readonly octaves?: number  // Layers of detail, 1 to 16. Without it, 1
}
interface Sample {
  (seed: number, pattern: Pattern, x: number): number
  (seed: number, pattern: Pattern, x: number, y: number): number
  (seed: number, pattern: Pattern, x: number, y: number, z: number): number
}
const simplex: Sample // The one to begin with
const value: Sample   // Squarer: its hills lie along the axes
```

| State | Owner |
| --- | --- |
| Which world it is | The game, as one number in `Node.state` |
| How the noise looks | A constant in the code, as a `Scalar.Handling` is |
| Tables, instances, caches | There are none |

## What a game writes

| A game wants | It writes |
| --- | --- |
| Ground from 0 to 40 m, a hill every 200 m | `20 + 20 * Noise.simplex(seed, { size: 200, octaves: 5 }, x, z)` |
| A second map of the same world | The same with `seed + 1` |
| A camera that shakes | `Noise.simplex(1, wobble, tick)` for x, and seed 2 for y |
| Caves that are wide and low | `Noise.simplex(seed, caves, x, 2 * y, z) > 0.4` is air |
| A flag that moves | `Noise.simplex(5, cloth, x, y, 1.5 * seconds)` |
| A seed for each match | `const seed = yield* Node.state(yield* Random.nextInt)` |

## Why this shape

- **The seed cannot go stale.** It is read where the noise is sampled. A noise object made in `make` keeps the old seed when the state gets a new one.
- **A mix-up does not compile.** The pattern stands between the seed and the place, so a missing seed or pattern is an error of the compiler.
- **`size` has to be given.** With a default of 1, a game that samples whole tiles gets noise as jagged as dice.
- **Octaves keep the height.** The usual way is to divide by the sum of the strengths. With five octaves, the share of 2D ground above 0.4 then falls from 29% to 12%. Here it goes from 27% to 24%, so a limit keeps its meaning.
- **Any whole number is a seed, and all of it counts.** The lower 22 bits of `Random.nextInt` never change in a match (`tree.ts` makes the number out of 32 random bits). Noise that keeps 32 bits of the seed would have 1,024 worlds.

## Three details of the arithmetic

All of it is `+ - * /`, `Math.sqrt`, `Math.floor`, `Math.imul` and bit operations.

1. **1D simplex noise is a line across the 2D one.** The usual kind is 0 at every whole cell, so a shake goes back and forth on a beat. On a scale where 1 is a metronome, that one has 0.71 and this one 0.30.
2. **Each octave is moved by a part of a cell.** Otherwise simplex noise is 0 at (0, 0) for every seed, and games begin there.
3. **3D simplex noise uses a radius² of 0.5.** The common 0.6 leaves small steps. A test finds them.

## Edge cases

| Input | What happens |
| --- | --- |
| Whole or negative places | Nothing special |
| Past 2^31 cells | No seam. The noise repeats after 2^32 cells |
| Past 2^53 cells | It is no longer smooth, as a double has no fraction left. It stays from -1 to 1 |
| `NaN`, `Infinity`, or a `y` that is `undefined` | `RangeError`. A missing `z` never turns space into a plane |
| A seed such as 0.5 or 2^53 | `RangeError`. Otherwise `Random.next` would always give world 0 |
| `size` of 0 or less, or octaves that are not a whole number from 1 to 16 | `RangeError` |

**The bits are a promise.** A save holds the seed and not the hills, so another algorithm would move the ground under it. [noise.browser.ts](../../packages/arcadekit/test/noise.browser.ts) has fingerprints that Node and the browser have to find. A better noise gets a new name.

## How it was chosen

Three designs were made apart from each other, each with a prototype. Then one script measured all three.

| Design | Its shape | Verdict |
| --- | --- | --- |
| C | `simplex(seed, pattern, x, y?, z?)` | **The base.** It has the smallest API, refuses a coordinate that is `undefined`, and its curve reaches furthest towards -1 and 1 |
| B | The same | From it come the slanted 1D line, a salt for each kind and the calls that must not compile. Its curve stopped at 0.73 for 2D simplex noise with one octave |
| A | `simplex2(seed, x / 200, z / 200, { octaves })` and five more | Not taken. Its octaves flatten the hills, and whole tiles give dice when nobody divides. From it come the faster arithmetic and the shift after the skew. Without that shift, 3D noise at (0, 0, 0) spreads less than elsewhere |

No separate judge compared them. The settings list only judges from the vendor that also made the designs, and the arena does not allow that.

All three measured a hill by how often the noise passes 0. A picture showed that the tops are then only 0.52 to 0.75 sizes apart. So `size` now counts tops. For value noise that is exact: a corner is a top when it is above its 2, 4 or 6 neighbours, so a hill takes 3, √5 or ∛7 cells.

Also not taken:

- **`Noise.make({ seed, size })`**, as Godot and the npm package `simplex-noise` have it. It is a second owner of the seed, and a function does not fit in `Node.state`. In design A a table saved 7 ns of 42 for each sample, and took 31 µs to build.
- **Names for fields, `Noise.seed(world, "rain")`.** It is a second way to do what `seed + 1` does. It can be added later.
- **Options for `gain` and `lacunarity`, ridges, 4D and noise that tiles.** The issue does not ask for them. Each can be added without a change of the bits.

## What was checked

The script of the prototype ran on the built package, and every claim holds:

- **Same bits:** 300,000 samples have the fingerprints of the prototype in Node 22, Node 22 without its compilers, Bun 1.4 and Chromium 159, all on x64.
- **Range:** the largest of 7.8 million samples is 0.982. With five octaves, 98 of 100 are within 0.85 to 0.89.
- **Size:** hilltops are 0.99 to 1.00 sizes apart in all six cases.
- **Seeds:** 500 pairs of near seeds have at most 0.03 in common, where 1 is the same.
- **Cost in Node:** 77 to 111 ns for a sample with one octave, and 186 to 387 ns with five. A chunk of 64 by 64 heights with five octaves takes 1.1 ms.

What stays in the repository:

- `noise.test.ts` checks all of this but the cost, with fewer samples and in about 2 seconds. It also has a match that goes on the same from every checkpoint and after every rollback, and one that loads the checkpoint of another match.
- Eight sabotage rules break `Noise.ts` on purpose, and each is caught by the test that it names.

Not checked: Firefox, Safari and ARM. The browser tests of CI run in Chromium, so they do not settle that. Design B gave the same bits in SpiderMonkey, but its code is not this one.

## What is least sure

1. **`seed + 1` for a second map.** Two modules of a game can pick the same number.
2. **The ends are rare.** Ground "from 0 to 40 m" is from 3 to 37 m in 98 places of 100.
3. **No option for roughness.** Authors of terrain (U10) will probably ask for `gain` first.
