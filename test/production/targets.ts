/** Shared by the browser launcher and the Actions summary, including when a target failed to launch. */
export const targets = [
  { id: "chromium", engine: "chromium", device: null },
  { id: "firefox", engine: "firefox", device: null },
  { id: "webkit", engine: "webkit", device: null },
  { id: "android-emulated", engine: "chromium", device: "Pixel 5" },
  { id: "ios-emulated", engine: "webkit", device: "iPhone 13" }
] as const
