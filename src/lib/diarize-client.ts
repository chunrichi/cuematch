type StatusFn = (progress: number, text?: string) => void;

export class DiarizationClient {
  private worker: Worker;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; progress?: StatusFn }>();
  private nextId = 1;
  private ready: Promise<void>;

  constructor(private onStatus?: (p: { phase: string; progress: number; text?: string }) => void) {
    this.worker = new Worker(new URL("../workers/diarize.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event) => this.handle(event.data);
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "声纹处理线程异常");
      for (const p of this.pending.values()) p.reject(error);
      this.pending.clear();
    };
    this.ready = new Promise<void>((resolve, reject) => {
      const handler = (event: MessageEvent) => {
        if (event.data?.type === "ready") {
          this.worker.removeEventListener("message", handler);
          resolve();
        } else if (event.data?.type === "error") {
          this.worker.removeEventListener("message", handler);
          reject(new Error(event.data.message));
        }
      };
      this.worker.addEventListener("message", handler);
      this.worker.postMessage({ type: "load" });
    });
  }

  private handle(data: any) {
    if (!data) return;
    if (data.type === "status") {
      this.onStatus?.({ phase: data.phase, progress: data.progress ?? 0, text: data.text });
      return;
    }
    if (data.type === "need") {
      const job = this.currentAudio;
      if (!job) return;
      const start = Math.max(0, Math.min(job.length, data.start));
      const end = Math.max(start, Math.min(job.length, data.end));
      const audio = new Float32Array(end - start);
      for (let i = start; i < end; i++) audio[i - start] = job[i] / 32768;
      this.worker.postMessage({ type: "audio", id: data.id, audio: audio.buffer }, [audio.buffer]);
      return;
    }
    if (data.type === "ready") return;
    if (data.type === "result" || data.type === "error") {
      const pending = this.pending.get(data.id);
      if (!pending) return;
      this.pending.delete(data.id);
      if (data.type === "error") pending.reject(new Error(data.message));
      else pending.resolve(data);
    }
  }

  private currentAudio: Int16Array | null = null;

  async run(audio: Int16Array, onProgress?: StatusFn): Promise<{ probs: Float32Array; numFrames: number; ms: number }> {
    await this.ready;
    this.currentAudio = audio;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, progress: onProgress });
      this.worker.postMessage({ type: "run", id, length: audio.length });
    }).finally(() => {
      this.currentAudio = null;
    }) as Promise<any>;
  }

  destroy() {
    this.worker.terminate();
  }
}
