/**
 * Did a change make what playing on several machines costs slower? Runs the
 * variants of `bench/net.ts` for two checkouts of the repository, the base
 * and this one, turn and turn about, and says for each whether this one is
 * slower by more than the noise. It ends with a failure if any is, unless a
 * commit of the change says it meant to.
 *
 *   bun run --cwd packages/net bench:compare <base checkout> [options]
 *
 *   --runs <n>        runs of each variant by each build: 25 when left out
 *   --only <a,b,...>  these variants alone
 *   --shard <k>/<n>   the kth of n shards of them, every nth from the kth,
 *                     to compare a suite on n machines at once
 *   --since <commit>  where the change begins, to read its commits'
 *                     messages from: the base checkout's HEAD when left out
 *
 * The base is a second checkout of the repository with its dependencies
 * installed, at the commit to compare with:
 *
 *   git worktree add ../base origin/main
 *   (cd ../base && bun install --frozen-lockfile)
 *   bun run --cwd packages/net bench:compare "$PWD/../base"
 *
 * The `Benchmarks` workflow, `.github/workflows/bench.yml`, runs it on a
 * pull request that touches the source or the benchmarks of arcadekit or of
 * this package, against what the pull request would be merged into.
 *
 * It runs as `arcadekit`'s comparison does, by its `bench/checkouts.ts`,
 * and judges as it judges an app's stages, which these variants are as
 * short as: by `judgeAll` of its `bench/verdict.ts`, which reads every run,
 * 25 a build, and lets a variant go after six runs each when its medians
 * are within half the floor.
 */
import { ENOUGH, compare, report } from "../../arcadekit/bench/checkouts.ts";
import type { Suite } from "../../arcadekit/bench/checkouts.ts";
import { inUnit } from "../../arcadekit/bench/core.ts";
import {
  CHANCE,
  FLOOR,
  failures,
  judgeAll,
  settledAll,
  table,
} from "../../arcadekit/bench/verdict.ts";
import type { Line } from "../../arcadekit/bench/verdict.ts";
import { variants } from "./net.ts";

const { compared } = compare<number, Suite<number>>({
  command: "bun run --cwd packages/net bench:compare",
  folder: "packages/net",
  node: ["--import", "tsx", "--conditions=source"],
  suites: {
    net: {
      file: "net.ts",
      variants,
      runs: 25,
      read: Number,
      settled: settledAll,
    },
  },
});

const lines: Line[] = compared.map(({ base, head, label, meant, name }) => {
  const variant = variants[name]!;
  return {
    name,
    label,
    unit: inUnit(variant, 0).unit,
    verdict: judgeAll(
      base.map((ms) => inUnit(variant, ms).value),
      head.map((ms) => inUnit(variant, ms).value),
      meant
    ),
  };
});
const failed = failures(lines);
report(
  [
    failed.length === 0
      ? "### Playing on several machines is no slower"
      : `### Playing on several machines is slower: ${failed.join(", ")}`,
    "",
    table(lines, "Pairs of runs, one of each, that the faster won"),
    "",
    `Each build's time is the median of its runs. A variant is slower when its median run is more than ${FLOOR * 100}% slower than the base's and the base's runs beat its own in so many of the pairs of one run of each that two builds alike would look so once in ${1 / CHANCE} comparisons or less; one whose medians are within ${(FLOOR / 2) * 100}% after ${ENOUGH} runs each is not run again.`,
    ...(failed.length === 0
      ? []
      : [
          "",
          `If the change is meant to slow ${failed.length === 1 ? "it" : "them"}, a commit of it says so, with a line in its message: \`Bench-slower: ${failed.join(", ")}\`.`,
        ]),
  ].join("\n"),
  failed
);
