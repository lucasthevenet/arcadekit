import { readFileSync, writeFileSync } from "node:fs"

// The panel lives in its own iframe, including in single-file, offline games, so it carries the docs mark and fonts.
const mark = readFileSync("../../apps/docs/public/mark.svg", "utf8").trim()
const fonts = [
  ["Jersey 10", "400", "@fontsource/jersey-10", "jersey-10-latin-400-normal.woff2"],
  ["Geist Variable", "100 900", "@fontsource-variable/geist", "geist-latin-wght-normal.woff2"],
  ["JetBrains Mono Variable", "100 800", "@fontsource-variable/jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2"]
]
const asset = path => readFileSync(new URL(import.meta.resolve(path)))
const faces = fonts.map(([family, weight, pkg, file]) => {
  const data = asset(`${pkg}/files/${file}`).toString("base64")
  return `@font-face {
    font-family: "${family}";
    font-weight: ${weight};
    font-display: swap;
    src: url(data:font/woff2;base64,${data}) format("woff2");
  }`
})
const licenses = fonts.map(([, , pkg]) => `/*! ${pkg}\n${asset(pkg + "/LICENSE")} */`)
writeFileSync("dist/assets.js", `${licenses.join("\n")}
export const logo = ${JSON.stringify(mark)}
export const fontFaces = ${JSON.stringify(faces.join("\n"))}
`)
