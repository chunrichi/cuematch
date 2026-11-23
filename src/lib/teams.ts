import type { CapturedFrame, TeamsLayer } from "../types";

export type TeamsCue = { start: number; end: number; name: string };

function parseTimestamp(value: string): number {
  const clean = value.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
  return Number(clean) || 0;
}

function cleanName(name: string): string {
  return name
    .replace(/<[^>]+>/g, "")
    .replace(/^[\s\-–—]+|[\s\-–—]+$/g, "")
    .replace(/[：:]$/, "")
    .trim()
    .slice(0, 40);
}

export function parseTeamsVtt(text: string): { cues: TeamsCue[]; names: string[] } {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const blocks = normalized.split(/\n{2,}/);
  const cues: TeamsCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    if (!lines.length) continue;
    if (/^WEBVTT|^NOTE|^STYLE|^REGION/i.test(lines[0])) {
      if (lines.length === 1) continue;
    }
    let timeIndex = -1;
    let start = 0;
    let end = 0;
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*((\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3})/);
      if (match) {
        const parts = lines[i].split("-->");
        start = parseTimestamp(parts[0]);
        end = parseTimestamp(parts[1].trim().split(/\s/)[0]);
        timeIndex = i;
        break;
      }
    }
    if (timeIndex < 0) continue;
    if (end <= start) end = start + 2;
    const content = lines.slice(timeIndex + 1).join(" ").trim();
    if (!content) continue;
    let name = "";
    const voice = content.match(/<v(?:\.[^ >]+)?\s+([^>]+)>/i);
    if (voice) name = voice[1];
    if (!name) {
      const beforeColon = content.match(/^([^：:]{1,32})[：:]\s*/);
      if (beforeColon) {
        const candidate = cleanName(beforeColon[1]);
        if (candidate && !/[。！？.!?]/.test(candidate) && candidate.split(/\s+/).length <= 4) name = candidate;
      }
    }
    name = cleanName(name);
    if (!name) continue;
    cues.push({ start, end, name });
  }
  const names = [...new Set(cues.map((c) => c.name))];
  return { cues, names };
}

export function makeCueLookup(cues: TeamsCue[]): (time: number) => string | null {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  return (time: number) => {
    for (let i = sorted.length - 1; i >= 0; i--) {
      const cue = sorted[i];
      if (time >= cue.start && time <= cue.end) return cue.name;
      if (cue.start <= time) break;
    }
    return null;
  };
}

export function makeLooseLookup(cues: TeamsCue[]): (time: number) => string | null {
  const sorted = [...cues].filter((c) => c.end > c.start).sort((a, b) => a.start - b.start);
  return (time: number) => {
    for (let i = sorted.length - 1; i >= 0; i--) {
      const cue = sorted[i];
      if (time >= cue.start - 0.8 && time <= cue.end + 0.8) return cue.name;
      if (cue.start < time - 8) break;
    }
    return null;
  };
}

function normalizeNameForCompare(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .replace(/[〇零]/g, "0");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(prev[j] + 1, next[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = next;
  }
  return prev[b.length];
}

export function findKnownName(text: string, names: string[]): string | null {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const normalizedNames = names
    .map((n) => ({ original: n, normalized: normalizeNameForCompare(n) }))
    .filter((n) => n.normalized.length >= 2)
    .sort((a, b) => b.normalized.length - a.normalized.length);
  for (let i = lines.length - 1; i >= 0; i--) {
    const normalizedLine = normalizeNameForCompare(lines[i]);
    for (const candidate of normalizedNames) {
      if (!normalizedLine) continue;
      if (normalizedLine.includes(candidate.normalized)) return candidate.original;
      // Mandarin OCR often drops or adds a character. Allow one edit for names of 3+ chars.
      if (candidate.normalized.length >= 3) {
        const window = normalizedLine.slice(Math.max(0, normalizedLine.length - candidate.normalized.length - 2));
        const distance = levenshtein(window, candidate.normalized);
        if (distance <= 1) return candidate.original;
      }
    }
  }
  return null;
}

export type OcrObservation = { t: number; name: string; confidence: number };

export function observationsToCues(observations: OcrObservation[], duration: number, lagSeconds = 1.5): TeamsCue[] {
  const sorted = observations.filter((o) => o.name).sort((a, b) => a.t - b.t);
  const cues: TeamsCue[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    const start = Math.max(0, current.t - lagSeconds);
    const end = Math.min(duration, (next ? next.t : duration) - lagSeconds);
    if (end <= start + 0.2) continue;
    const last = cues[cues.length - 1];
    if (last && last.name === current.name && start <= last.end + 1.5) {
      last.end = Math.max(last.end, end);
    } else {
      cues.push({ start, end, name: current.name });
    }
  }
  return cues;
}

export async function extractSpeakerTimeline(
  frames: CapturedFrame[],
  names: string[],
  duration: number,
  onProgress: (done: number, total: number) => void,
  signal?: { cancelled: boolean },
): Promise<{ cues: TeamsCue[]; observations: OcrObservation[]; layer: TeamsLayer }> {
  if (!frames.length) throw new Error("没有可用的画面截图");
  if (!names.length) throw new Error("请先填写参会人姓名");
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker(["chi_sim", "eng"], 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/core",
    langPath: "/tesseract/lang",
    gzip: true,
    cacheMethod: "none",
    logger: () => undefined,
  });
  const observations: OcrObservation[] = [];
  let lastBlobKey = "";
  try {
    for (let i = 0; i < frames.length; i++) {
      if (signal?.cancelled) break;
      const frame = frames[i];
      const canvas = await prepareImage(frame.blob);
      const result = await worker.recognize(canvas);
      const text = result.data.text || "";
      const name = findKnownName(text, names);
      if (name) observations.push({ t: frame.t, name, confidence: Number(result.data.confidence) || 0 });
      lastBlobKey = String(frame.blob.size);
      onProgress(i + 1, frames.length);
    }
  } finally {
    await worker.terminate();
    void lastBlobKey;
  }
  const cues = observationsToCues(observations, duration);
  const layer: TeamsLayer = {
    source: "ocr",
    names: [...new Set(observations.map((o) => o.name))],
    applied: cues.length,
    cues,
  };
  return { cues, observations, layer };
}

async function prepareImage(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(2.2, Math.max(1, 1100 / Math.max(1, bitmap.width)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建 OCR 画布");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let sum = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    sum += image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114;
  }
  const avg = sum / Math.max(1, image.data.length / 4);
  const invert = avg < 118;
  for (let i = 0; i < image.data.length; i += 4) {
    let gray = image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114;
    if (invert) gray = 255 - gray;
    const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.45 + 128));
    image.data[i] = boosted;
    image.data[i + 1] = boosted;
    image.data[i + 2] = boosted;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
