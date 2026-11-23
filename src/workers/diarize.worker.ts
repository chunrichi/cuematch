import * as ort from "onnxruntime-web";
import { Diarizer } from "../lib/ai/nemotron";

const MODEL_BASE = "/models/nemotron/";
let diarizer: Diarizer | null = null;
let loading: Promise<Diarizer> | null = null;
let needId = 0;
const waiting = new Map<number, (audio: Float32Array) => void>();

function post(message: any, transfer?: Transferable[]) {
  self.postMessage(message, transfer ?? []);
}

async function fetchWithProgress(url: string, onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("无法载入声纹模型文件：" + url);
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  let buffer = new Uint8Array(total || 1 << 20);
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.length > buffer.length) {
      const next = new Uint8Array(Math.max(buffer.length * 2, loaded + value.length));
      next.set(buffer.subarray(0, loaded));
      buffer = next;
    }
    buffer.set(value, loaded);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  return loaded === buffer.length ? buffer : buffer.slice(0, loaded);
}

async function loadDiarizer() {
  if (diarizer) return diarizer;
  if (loading) return loading;
  loading = (async () => {
    post({ type: "status", phase: "diarize", progress: 0, text: "载入声纹模型" });
    (ort.env.wasm as any).numThreads = 1;
    (ort.env.wasm as any).simd = true;
    let last = 0;
    const [embed, step, mel, silence] = await Promise.all([
      fetchWithProgress(MODEL_BASE + "embed.onnx"),
      fetchWithProgress(MODEL_BASE + "step_int8.onnx", (loaded, total) => {
        if (!total) return;
        const progress = loaded / total;
        if (progress - last > 0.04 || progress === 1) {
          last = progress;
          post({ type: "status", phase: "diarize", progress, text: "载入声纹模型" });
        }
      }),
      fetch(MODEL_BASE + "mel_filters.bin").then((response) => {
        if (!response.ok) throw new Error("无法载入声纹滤波器");
        return response.arrayBuffer();
      }),
      fetch(MODEL_BASE + "silence_embeds.bin").then((response) => {
        if (!response.ok) throw new Error("无法载入声纹静音参数");
        return response.arrayBuffer();
      }),
    ]);
    post({ type: "status", phase: "diarize", progress: 0.6, text: "启动声纹引擎" });
    diarizer = new Diarizer(
      ort,
      await ort.InferenceSession.create(embed, { executionProviders: ["wasm"] }),
      await ort.InferenceSession.create(step, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }),
      new Float32Array(mel),
      new Float32Array(silence),
    );
    return diarizer;
  })();
  try {
    return await loading;
  } catch (error) {
    loading = null;
    diarizer = null;
    throw error;
  }
}

self.onmessage = async (event: MessageEvent) => {
  const data = event.data;
  try {
    if (data?.type === "audio") {
      const resolve = waiting.get(data.id);
      if (resolve) {
        waiting.delete(data.id);
        resolve(new Float32Array(data.audio));
      }
      return;
    }
    if (data?.type === "load") {
      await loadDiarizer();
      post({ type: "ready" });
      return;
    }
    if (data?.type === "run") {
      const model = await loadDiarizer();
      const started = performance.now();
      post({ type: "status", phase: "diarize", progress: 0, text: "正在分辨说话人" });
      const source = {
        length: data.length,
        read: (start: number, end: number) => new Promise<Float32Array>((resolve) => {
          const id = ++needId;
          waiting.set(id, resolve);
          post({ type: "need", id, start, end });
        }),
      };
      let last = 0;
      const result = await model.run(source, (progress) => {
        if (progress - last > 0.02 || progress === 1) {
          last = progress;
          post({ type: "status", phase: "diarize", progress, text: "正在分辨说话人" });
        }
      });
      post({ type: "result", id: data.id, probs: result.probs, numFrames: result.numFrames, ms: performance.now() - started }, [result.probs.buffer]);
    }
  } catch (error: any) {
    console.error(error);
    post({ type: "error", id: data?.id, message: String(error?.message || error) });
  }
};

post({ type: "boot" });
