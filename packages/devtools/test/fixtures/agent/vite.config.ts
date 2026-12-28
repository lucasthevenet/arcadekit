import { defineConfig } from "vite"
import { DevToolsVite } from "@arcadekit/devtools/node"

export default defineConfig({
  base: "/play/",
  cacheDir: process.env.CACHE_DIR!,
  clearScreen: false,
  server: { port: Number(process.env.PORT), strictPort: true, host: "127.0.0.1" },
  plugins: [DevToolsVite.plugin({ port: Number(process.env.TOOLS_PORT), panel: process.env.PANEL !== "off", input: process.env.INPUT === "on" })]
})
