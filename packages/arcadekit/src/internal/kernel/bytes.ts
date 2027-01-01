/** Numbers, texts and stretches of bytes, one behind the other in a packet. Both ends go through them in the same order. */

const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })

export class Writer {
  private bytes = new Uint8Array(512)
  private at = 0

  private room(count: number) {
    if (this.at + count <= this.bytes.length) return
    const more = new Uint8Array(Math.max(this.bytes.length * 2, this.at + count))
    more.set(this.bytes)
    this.bytes = more
  }
  byte(value: number) {
    this.room(1)
    this.bytes[this.at++] = value
  }
  /** A whole number from 0 on. Small ones take one byte. */
  whole(value: number) {
    this.room(8)
    let left = value
    while (left >= 128) {
      this.bytes[this.at++] = left % 128 + 128
      left = Math.floor(left / 128)
    }
    this.bytes[this.at++] = left
  }
  text(value: string) {
    this.raw(encoder.encode(value))
  }
  /** Bytes as they are, with how many there are in front. */
  raw(bytes: Uint8Array) {
    this.whole(bytes.length)
    this.room(bytes.length)
    this.bytes.set(bytes, this.at)
    this.at += bytes.length
  }
  /** How many there are, and each of them. */
  list<A>(all: readonly A[], write: (one: A, i: number) => void) {
    this.whole(all.length)
    all.forEach(write)
  }
  done(): Uint8Array {
    return this.bytes.slice(0, this.at)
  }
}

const damaged = () => new TypeError("This packet is damaged")

export class Reader {
  private at = 0
  constructor(private readonly bytes: Uint8Array) {}
  /** Go on behind this many bytes, and say where they begin. */
  private take(count: number) {
    const { at } = this
    if (at + count > this.bytes.length) throw damaged()
    this.at += count
    return at
  }
  byte() {
    return this.bytes[this.take(1)]!
  }
  whole() {
    let value = 0
    for (let by = 1; by < 2 ** 56; by *= 128) {
      const byte = this.byte()
      value += byte % 128 * by
      if (byte < 128) return value
    }
    throw damaged()
  }
  text() {
    return decoder.decode(this.raw())
  }
  raw() {
    const size = this.whole(), from = this.take(size)
    return this.bytes.subarray(from, from + size)
  }
  /** So many things. Each takes a byte at least, so a damaged number of them ends here and not in a full memory. */
  many<A>(read: (i: number) => A): A[] {
    const count = this.whole()
    if (count > this.bytes.length - this.at) throw damaged()
    return Array.from({ length: count }, (_, i) => read(i))
  }
  /** Nothing is left over in a packet that was read as it was written. */
  end() {
    if (this.at !== this.bytes.length) throw damaged()
  }
}
