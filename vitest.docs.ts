import * as Doctest from "@effect/doctest/Plugin";
import { defineConfig } from "vitest/config";

import { sourceCondition } from "./tooling/build/source-condition.ts";

// `bun run doctest`. Separate from vitest.config.ts, so the test shards still
// list only test files. includeSource collects doc examples, and a file
// without `import.meta.vitest` is not collected.
export default defineConfig({
  plugins: [Doctest.plugin(), sourceCondition()],
  test: {
    include: [],
    includeSource: ["packages/*/src/**/*.ts"],
  },
});
