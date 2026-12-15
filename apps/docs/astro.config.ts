import starlight from "@astrojs/starlight"
import { unified } from "@astrojs/markdown-remark"
import { defineConfig } from "astro/config"
import { guideLinks } from "./scripts/guide-links.ts"
import { repository, sections } from "./src/catalog.ts"
import modules from "./src/generated/modules.json"

const byEntry = Map.groupBy(modules, item => item.specifier)

export default defineConfig({
  site: process.env.DOCS_SITE || undefined,
  trailingSlash: "always",
  markdown: { processor: unified({ remarkPlugins: [guideLinks] }) },
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: "Arcadekit",
      description: "Build web games with TypeScript and Effect.",
      favicon: "/mark.svg",
      credits: false,
      expressiveCode: {
        styleOverrides: { borderRadius: "0.32rem", borderColor: "var(--edge)" }
      },
      social: [{ icon: "github", label: "GitHub", href: repository }],
      customCss: ["./src/styles/site.css"],
      components: {
        Head: "./src/components/Head.astro",
        Header: "./src/components/Header.astro",
        Hero: "./src/components/Home.astro",
        PageTitle: "./src/components/PageTitle.astro"
      },
      routeMiddleware: "./src/sidebar.ts",
      sidebar: [
        { label: "Start here", items: ["start", "examples", "api"] },
        ...Object.entries(sections).map(([label, list]) => ({
          label, collapsed: label !== "Game loop", items: list.map(id => "guides/" + id)
        })),
        ...Array.from(byEntry, ([label, items]) => ({
          label, collapsed: true, items: items.map(item => item.slug)
        }))
      ]
    })
  ]
})
