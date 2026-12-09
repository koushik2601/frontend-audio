class AudioChunkCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(2048)
    this.offset = 0
    this.paused = false
    this.port.onmessage = (event) => {
      this.paused = event.data?.type === 'pause'
      if (!this.paused) this.offset = 0
    }
  }

  process(inputs) {
    const channels = inputs[0]
    if (!channels?.length || this.paused) return true
    for (let index = 0; index < channels[0].length; index += 1) {
      let sample = 0
      for (const channel of channels) sample += channel[index] || 0
      this.chunk[this.offset++] = sample / channels.length
      if (this.offset === this.chunk.length) {
        const output = this.chunk
        this.port.postMessage(output, [output.buffer])
        this.chunk = new Float32Array(2048)
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('audio-chunk-capture', AudioChunkCapture)
