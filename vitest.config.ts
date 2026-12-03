import { configDefaults, defineConfig } from "vitest/config";

import { sourceCondition } from "./tooling/build/source-condition.ts";

// `bun run test`. The kit is tested from src/, with no build.
export default defineConfig({
  plugins: [sourceCondition()],
  test: {
    // A worktree an agent works in is a checkout of its own, with its own run.
    exclude: [...configDefaults.exclude, ".claude/worktrees/**"],
    // Files and the tests in each run in a random order, so a test that leans
    // on another's leftovers fails. The run prints its seed; pass it back with
    // `--sequence.seed <seed>` to run the same order again.
    sequence: { shuffle: true },
    // What every test file starts with: see the file.
    setupFiles: [
      new URL("./tooling/build/vitest-setup.ts", import.meta.url).pathname,
    ],
  },
});
