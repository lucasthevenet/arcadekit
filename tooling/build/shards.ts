// Splits the test files between the shards of CI's test job by how long each
// took, so the shards end together, and proves that the shards together run
// every file once.
//
//   node tooling/build/shards.ts <k>/<n>             the files of shard k of n, one a line
//   node tooling/build/shards.ts --check <n>         fails unless the n shards hold every file once
//   node tooling/build/shards.ts --record <json>...  writes the times of Vitest's JSON reports
//
// With `--changed <ref>`, the first two take only the test files that a change
// since `ref` can reach, as tooling/build/select.ts chooses them, and say why
// on stderr.
//
// The times are tooling/build/test-times.json, in the repository, so that every
// shard of a run splits the same list by the same times. A file with no time
// yet counts as the slowest that has one: a new file can make a shard late,
// never missed.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { changedSince, select, vitestList } from "./select.ts";

const root = path.resolve(import.meta.dirname, "../..");
const timesFile = path.join(root, "tooling/build/test-times.json");

const fail = (problem: string): never => {
  console.error(problem);
  process.exit(1);
};

const args = process.argv.slice(2);
const changedAt = args.indexOf("--changed");
const since = changedAt === -1 ? undefined : args[changedAt + 1];
if (changedAt !== -1 && (since === undefined || since.startsWith("--"))) {
  fail("--changed takes the ref to compare with: --changed <ref>.");
}
if (changedAt !== -1) {
  args.splice(changedAt, 2);
}

/**
 * The test files Vitest's config takes in, from the root, sorted: every one,
 * or with `--changed`, those a change since its ref can reach.
 */
const testFiles = (): string[] => {
  const all = vitestList(root, []);
  if (since === undefined) {
    return all;
  }
  const { files, reason } = select(
    changedSince(root, since),
    all,
    vitestList(root, ["--changed", since])
  );
  console.error(`${reason}: ${files.length} of ${all.length}.`);
  return files;
};

const readTimes = (): Record<string, number> =>
  JSON.parse(readFileSync(timesFile, "utf8")) as Record<string, number>;

/**
 * The files of each of `count` shards: the slowest first, each to the shard
 * with the least time so far, the first such shard on a tie.
 */
export const split = (
  files: readonly string[],
  times: Readonly<Record<string, number>>,
  count: number
): string[][] => {
  const known = Object.values(times);
  const unknown = known.length === 0 ? 1 : Math.max(...known);
  const timeOf = (file: string): number => times[file] ?? unknown;
  const shards = Array.from({ length: count }, () => ({
    files: [] as string[],
    time: 0,
  }));
  const bySlowest = files.toSorted(
    (a, b) => timeOf(b) - timeOf(a) || a.localeCompare(b)
  );
  for (const file of bySlowest) {
    const least = shards.reduce((best, shard) =>
      shard.time < best.time ? shard : best
    );
    least.files.push(file);
    least.time += timeOf(file);
  }
  return shards.map((shard) => shard.files.toSorted());
};

const countOf = (text: string | undefined): number => {
  const count = Number(text);
  return Number.isInteger(count) && count >= 1
    ? count
    : fail(`A count of shards is a whole number, 1 or more: not "${text}".`);
};

const [first, ...rest] = args;

if (first === "--record") {
  const times: Record<string, number> = {};
  for (const report of rest) {
    const { testResults } = JSON.parse(readFileSync(report, "utf8")) as {
      testResults: { name: string; startTime: number; endTime: number }[];
    };
    for (const { name, startTime, endTime } of testResults) {
      times[path.relative(root, name)] =
        Math.round((endTime - startTime) / 10) / 100;
    }
  }
  const sorted = Object.fromEntries(
    Object.entries(times).toSorted(([a], [b]) => a.localeCompare(b))
  );
  writeFileSync(timesFile, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`Wrote the times of ${Object.keys(sorted).length} files.`);
} else if (first === "--check") {
  const count = countOf(rest[0]);
  const files = testFiles();
  const shards = split(files, readTimes(), count);
  const seen = shards.flat();
  const twice = seen.filter((file, at) => seen.indexOf(file) !== at);
  const missed = files.filter((file) => !seen.includes(file));
  if (twice.length > 0 || missed.length > 0 || seen.length !== files.length) {
    fail(
      `The ${count} shards do not run every test file once. Missed: ${missed.join(", ") || "none"}. Twice: ${twice.join(", ") || "none"}.`
    );
  }
  const times = readTimes();
  for (const [at, shard] of shards.entries()) {
    const total = shard.reduce((sum, file) => sum + (times[file] ?? 0), 0);
    console.log(
      `shard ${at + 1}/${count}: ${shard.length} files, ${total.toFixed(1)}s`
    );
  }
  console.log(`The ${count} shards run all ${files.length} test files once.`);
} else {
  const [index, count] = (first ?? "").split("/");
  const n = countOf(count);
  const k = Number(index);
  if (!Number.isInteger(k) || k < 1 || k > n) {
    fail(
      `Usage: node tooling/build/shards.ts <k>/<n>, with k from 1 to n: not "${first}".`
    );
  }
  console.log(split(testFiles(), readTimes(), n)[k - 1]!.join("\n"));
}
