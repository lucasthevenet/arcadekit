# Playable examples

Each directory here is a private pnpm package. Run `pnpm install --frozen-lockfile` from the repository root with Node 24 and pnpm 11, then `pnpm example` to play [Ion Rush](ion-rush/README.md). It builds the core and Three.js adapter before starting Vite.

## Add a game

1. Create `examples/<id>/package.json` with a unique name, `private: true`, and explicit dependencies. Use `workspace:*` for Arcadekit and its adapters. Run `pnpm install` to update the common lockfile.
2. Give the package `dev`, `typecheck`, `test` and `build` scripts. Run any of them with `pnpm --filter ./examples/<id> run <script>` after building the library. Root tests discover `test/*.test.ts` in every example.
3. Keep the game self-contained. Rules and Story tests should run without the browser. Use public APIs so someone can copy the example and switch to published package versions.
4. To feature it in the [gallery](../apps/docs/src/games.ts), add one entry with the folder ID, name, description and guide slug. Include a README and build a static `dist/` with a 16:9 `cover.webp`, an index page and relative asset URLs. Check the published layout with `pnpm run docs:build`.

Small scenarios that isolate one library feature for tests and benchmarks live in [test/fixtures](../test/fixtures/).
