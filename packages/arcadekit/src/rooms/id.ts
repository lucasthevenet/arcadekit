/** Web Crypto is available to local previews even when randomUUID is absent. */
export function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("")
}
