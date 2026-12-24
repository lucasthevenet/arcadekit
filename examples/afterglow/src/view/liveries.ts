/** Who flies what, by craft number. The stage paints the craft and the page names them from the same list. */
export interface Livery {
  readonly name: string
  readonly paint: number
  readonly accent: number
}

export const liveries: readonly Livery[] = [
  { name: "Vesper", paint: 0xe9edf5, accent: 0xff5a1f },
  { name: "Kestrel", paint: 0x14202e, accent: 0x18d4ff },
  { name: "Mirage", paint: 0xd9b36a, accent: 0xfff0c9 },
  { name: "Tanager", paint: 0xb3122e, accent: 0xffd23f },
  { name: "Lumen", paint: 0x1a4a3a, accent: 0x5dffa8 },
  { name: "Orchid", paint: 0x53308f, accent: 0xff6fd8 },
  { name: "Halberd", paint: 0x39404b, accent: 0xff3131 },
  { name: "Cobalt", paint: 0x1f49c9, accent: 0xcfe2ff }
]
