import { env, pipeline } from "@huggingface/transformers";

// All weights are local; nothing is downloaded from the model hub at runtime.
(env as any).allowRemoteModels = false;
(env as any).allowLocalModels = true;
(env as any).localModelPath = "/models/";
(env as any).useBrowserCache = false;
(env as any).backends.onnx.wasm.wasmPaths = "/ort/ort-1.31/";

let transcriber: any = null;
let loading: Promise<any> | null = null;
let lastProgress = -1;
let lastProgressAt = 0;

function post(message: any, transfer?: Transferable[]) {
  self.postMessage(message, transfer ?? []);
}

async function loadTranscriber() {
  if (transcriber) return transcriber;
  if (loading) return loading;
  post({ type: "status", phase: "load", progress: 0, text: "载入中文语音模型" });
  loading = (async () => {
    transcriber = await pipeline(
      "automatic-speech-recognition",
      "whisper-large-v3-turbo_timestamped",
      {
        device: "webgpu" as any,
        dtype: { encoder_model: "q4f16", decoder_model_merged: "q4f16" } as any,
        progress_callback: (event: any) => {
          if (event.status !== "progress" || !event.total) return;
          const progress = event.loaded / event.total;
          const now = performance.now();
          if (progress - lastProgress >= 0.01 || now - lastProgressAt > 400 || progress === 1) {
            lastProgress = progress;
            lastProgressAt = now;
            post({ type: "status", phase: "load", progress, file: event.file });
          }
        },
      },
    );
    post({ type: "status", phase: "load", progress: 1, text: "语音模型已就绪" });
    return transcriber;
  })();
  try {
    return await loading;
  } catch (error) {
    loading = null;
    transcriber = null;
    throw error;
  }
}

self.onmessage = async (event: MessageEvent) => {
  const data = event.data;
  try {
    if (data?.type !== "transcribe") return;
    const model = await loadTranscriber();
    const audio = new Float32Array(data.audio);
    const started = performance.now();
    post({ type: "status", phase: "transcribe", progress: 0, id: data.id });
    const result: any = await model(audio, {
      language: data.language && data.language !== "auto" ? data.language : undefined,
      task: "transcribe",
      return_timestamps: "word",
      force_full_sequences: false,
    });
    const words = (result.chunks || [])
      .map((chunk: any) => ({
        text: typeof chunk.text === "string" ? chunk.text : "",
        start: data.offset + (Number(chunk.timestamp?.[0]) || 0),
        end: data.offset + (Number(chunk.timestamp?.[1]) || Number(chunk.timestamp?.[0]) || 0),
      }))
      .filter((word: any) => word.text.trim().length > 0);
    if (!words.length && result.text) {
      words.push({ text: String(result.text), start: data.offset, end: data.offset + audio.length / 16000 });
    }
    post({
      type: "result",
      id: data.id,
      words,
      text: result.text || "",
      ms: performance.now() - started,
    });
  } catch (error: any) {
    console.error(error);
    post({ type: "error", id: data?.id, message: String(error?.message || error) });
  }
};
