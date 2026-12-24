import { defineConfig } from "vitest/config"

export default defineConfig({
  // Relative URLs, so the build runs from any folder of any site.
  base: "./",
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  test: { include: ["test/*.test.ts"], testTimeout: 20_000 }
})
