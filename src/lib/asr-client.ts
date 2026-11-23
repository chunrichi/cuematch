export class AsrClient {
  private worker: Worker;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private onStatus?: (s: { phase: string; progress: number; file?: string; text?: string }) => void;

  constructor(onStatus?: (s: { phase: string; progress: number; file?: string; text?: string }) => void) {
    this.onStatus = onStatus;
    this.worker = new Worker(new URL("../workers/asr.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event) => this.handle(event.data);
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "语音识别线程异常");
      for (const p of this.pending.values()) p.reject(error);
      this.pending.clear();
    };
  }

  private handle(data: any) {
    if (!data) return;
    if (data.type === "status") {
      this.onStatus?.(data);
      return;
    }
    if (data.type === "result" || data.type === "error") {
      const pending = this.pending.get(data.id);
      if (!pending) return;
      this.pending.delete(data.id);
      if (data.type === "error") pending.reject(new Error(data.message));
      else pending.resolve(data);
    }
  }

  async transcribe(audio: Float32Array, offset: number, language: string, onProgress?: (progress: number) => void): Promise<{ words: { text: string; start: number; end: number }[]; text: string; ms: number }> {
    const id = this.nextId++;
    const progressTimer = window.setInterval(() => onProgress?.(0.5), 800);
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker.postMessage({ type: "transcribe", id, audio: audio.buffer, offset, language }, [audio.buffer]);
      });
    } finally {
      window.clearInterval(progressTimer);
      onProgress?.(1);
    }
  }

  destroy() {
    this.worker.terminate();
    for (const job of this.pending.values()) job.reject(new Error("语音识别线程已关闭"));
    this.pending.clear();
  }
}

export function planSpeechWindows(audio: Int16Array, sampleRate = 16000): { start: number; end: number }[] {
  const hop = Math.round(sampleRate * 0.02);
  const rms: number[] = [];
  for (let i = 0; i < audio.length; i += hop) {
    let sum = 0;
    const end = Math.min(audio.length, i + hop);
    for (let j = i; j < end; j++) {
      const v = audio[j] / 32768;
      sum += v * v;
    }
    rms.push(Math.sqrt(sum / Math.max(1, end - i)));
  }
  if (!rms.length) return [];
  const sorted = [...rms].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.2)] || 0.0005;
  const threshold = Math.max(0.0035, noise * 4.5);
  const silent = rms.map((v) => v < threshold);
  const total = audio.length;
  const minWindow = Math.round(19 * sampleRate);
  const targetWindow = Math.round(27 * sampleRate);
  const maxWindow = Math.round(30 * sampleRate);
  const searchFrom = Math.round(18 * sampleRate);
  const searchTo = Math.round(29 * sampleRate);
  const windows: { start: number; end: number }[] = [];
  let start = 0;
  while (start < total) {
    let end = Math.min(total, start + targetWindow);
    if (total - start <= maxWindow) {
      end = total;
    } else {
      let chosen = -1;
      const fromFrame = Math.floor((start + searchFrom) / hop);
      const toFrame = Math.min(silent.length - 1, Math.ceil((start + searchTo) / hop));
      for (let f = fromFrame; f <= toFrame; f++) {
        if (!silent[f]) continue;
        let run = 0;
        while (f + run < silent.length && silent[f + run]) run++;
        if (run * 0.02 >= 0.24) {
          chosen = (f + Math.floor(run / 2)) * hop;
          break;
        }
        f += run;
      }
      if (chosen > start + minWindow) end = chosen;
      else end = Math.min(total, start + maxWindow);
    }
    if (end <= start) break;
    const hasSpeech = silent.slice(Math.floor(start / hop), Math.ceil(end / hop)).some((s) => !s);
    if (hasSpeech) windows.push({ start, end });
    if (end >= total) break;
    start = end;
  }
  return windows;
}
