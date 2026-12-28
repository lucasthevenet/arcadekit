/** The line icons of the inspector. Each one is static markup. */
const paths = {
  pause: "M8 5v14M16 5v14",
  play: "M6 4l13 8-13 8z",
  previous: "M5 5v14M18 5l-9 7 9 7z",
  next: "M19 5v14M6 5l9 7-9 7z",
  latest: "M4 6l6 6-6 6M11 6l6 6-6 6M21 5v14",
  close: "M6 6l12 12M6 18L18 6",
  clear: "M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M6.5 17.5l11-11",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  stack: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  activity: "M2 12h5l3-8 4 16 3-8h5",
  profile: "M4 20V9m5 11V4m6 16v-7m5 7V6",
  world: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10",
  chevron: "M9 5l7 7-7 7"
}

export function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="${paths[name]}"/></svg>`
}
