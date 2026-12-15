const encoder = new TextEncoder()

export function counters() {
  let sentPackets = 0, receivedPackets = 0, sentBytes = 0, receivedBytes = 0, backpressure = 0
  return {
    packet(direction: "sent" | "received", packet: string) {
      const bytes = encoder.encode(packet).byteLength
      if (direction === "sent") {
        sentPackets++
        sentBytes += bytes
      } else {
        receivedPackets++
        receivedBytes += bytes
      }
    },
    pressure() { backpressure++ },
    read: () => ({ sentPackets, receivedPackets, sentBytes, receivedBytes, backpressure }),
    reset() { sentPackets = receivedPackets = sentBytes = receivedBytes = backpressure = 0 }
  }
}
