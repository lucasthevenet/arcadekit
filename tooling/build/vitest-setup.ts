import { registerHooks } from "node:module";

import { expect } from "vitest";

// `bun run test` runs this before every test file.
//
// Vitest hands Node the conditions that tooling/build/source-condition.ts puts
// first, so Node too resolves a package's "source" export, for the packages
// it loads itself, those in node_modules. Only the workspace's packages are
// meant: @alchemy.run/sigil, which Alchemy loads, publishes one too, whose
// TypeScript Node won't run from node_modules. So a package in node_modules
// resolves what it imports without "source".
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    context.parentURL?.includes("/node_modules/") === true
      ? nextResolve(specifier, {
          ...context,
          conditions: context.conditions.filter(
            (condition) => condition !== "source"
          ),
        })
      : nextResolve(specifier, context),
});
//
// To `toEqual`, two errors made with `Data.TaggedError` that differ only in
// their `message` are equal: it is the one field of an error that is not an
// enumerable property. A test that compared a failure that way checked
// everything but the reason. Here the message is compared first, and the
// rest is left to what `toEqual` does anyway.
expect.addEqualityTesters([
  (a: unknown, b: unknown): boolean | undefined =>
    a instanceof Error && b instanceof Error && a.message !== b.message
      ? false
      : undefined,
]);
