// CueMatch recorder: two-channel PCM capture at the AudioContext rate.
// Input 0 = microphone, input 1 = system/remote audio.
class CueRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSamples = Math.max(1024, Math.round(sampleRate * 0.5));
    this.mic = new Float32Array(this.chunkSamples);
    this.remote = new Float32Array(this.chunkSamples);
    this.offset = 0;
    this.paused = false;
    this.levelBlocks = 0;
    this.micSq = 0;
    this.remoteSq = 0;
    this.levelSamples = 0;
    this.total = 0;
    this.port.onmessage = (event) => {
      if (event.data?.type === "pause") this.paused = !!event.data.value;
      if (event.data?.type === "flush") {
        this.flush();
        this.emitLevel();
      }
    };
  }

  flush() {
    if (this.offset === 0) return;
    const mic = new Int16Array(this.offset);
    const remote = new Int16Array(this.offset);
    for (let i = 0; i < this.offset; i++) {
      const a = Math.max(-1, Math.min(1, this.mic[i]));
      const b = Math.max(-1, Math.min(1, this.remote[i]));
      mic[i] = a < 0 ? Math.round(a * 32768) : Math.round(a * 32767);
      remote[i] = b < 0 ? Math.round(b * 32768) : Math.round(b * 32767);
    }
    this.total += this.offset;
    this.port.postMessage({ type: "data", mic, remote, total: this.total, sampleRate }, [mic.buffer, remote.buffer]);
    this.offset = 0;
  }

  emitLevel() {
    const mic = this.levelSamples ? Math.sqrt(this.micSq / this.levelSamples) : 0;
    const remote = this.levelSamples ? Math.sqrt(this.remoteSq / this.levelSamples) : 0;
    this.port.postMessage({ type: "level", mic, remote, total: this.total, paused: this.paused });
    this.micSq = 0;
    this.remoteSq = 0;
    this.levelSamples = 0;
  }

  process(inputs) {
    const mic = inputs[0] && inputs[0][0];
    const remote = inputs[1] && inputs[1][0];
    const frames = (mic && mic.length) || (remote && remote.length) || 128;
    if (!this.paused) {
      for (let i = 0; i < frames; i++) {
        const m = mic ? mic[i] : 0;
        const r = remote ? remote[i] : 0;
        this.micSq += m * m;
        this.remoteSq += r * r;
        this.levelSamples++;
        if (this.offset < this.chunkSamples) {
          this.mic[this.offset] = m;
          this.remote[this.offset] = r;
          this.offset++;
        }
        if (this.offset >= this.chunkSamples) this.flush();
      }
    }
    this.levelBlocks++;
    if (this.levelBlocks >= 4) {
      this.levelBlocks = 0;
      this.emitLevel();
    }
    return true;
  }
}
registerProcessor("cue-recorder", CueRecorderProcessor);
