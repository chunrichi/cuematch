function writeString(view: DataView, offset: number, value: string) {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}

export function concatPcm(chunks: Int16Array[]): Int16Array {
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Int16Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function pcm16ToWav(samples: Int16Array, sampleRate = 16000): Blob {
  const buffer = new ArrayBuffer(44 + samples.byteLength);
  const view = new DataView(buffer);
  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.byteLength, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples.byteLength, true);
  new Int16Array(buffer, 44).set(samples);
  return new Blob([buffer], { type: "audio/wav" });
}

export function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const v = Math.max(-1, Math.min(1, input[i]));
    out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
  }
  return out;
}

export function int16ToFloat(input: Int16Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] / 32768;
  return out;
}

export function mixChannels(mic: Int16Array, remote: Int16Array | null): Int16Array {
  if (!remote || remote.length === 0) return mic.slice();
  const len = Math.max(mic.length, remote.length);
  const out = new Int16Array(len);
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const a = (i < mic.length ? mic[i] : 0) / 32768;
    const b = (i < remote.length ? remote[i] : 0) / 32768;
    const v = a + b;
    peak = Math.max(peak, Math.abs(v));
    out[i] = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
  }
  if (peak > 0.96) {
    const gain = 0.92 / peak;
    for (let i = 0; i < len; i++) out[i] = Math.round(out[i] * gain);
  }
  return out;
}

export function resampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) return floatToInt16(input);
  const ratio = inputRate / 16000;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const left = Math.floor(pos);
    const right = Math.min(input.length - 1, left + 1);
    const frac = pos - left;
    const v = input[left] * (1 - frac) + input[right] * frac;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  }
  return out;
}

export async function decodeAudioFile(file: File): Promise<Int16Array> {
  const arrayBuffer = await file.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    let mono: Float32Array;
    if (decoded.numberOfChannels === 1) {
      mono = decoded.getChannelData(0).slice();
    } else {
      mono = new Float32Array(decoded.length);
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < decoded.length; i++) mono[i] += ch[i] / decoded.numberOfChannels;
      }
    }
    return resampleTo16k(mono, decoded.sampleRate);
  } finally {
    await ctx.close();
  }
}

export function downsampleLevels(samples: Int16Array, sampleRate = 16000, perSecond = 20): number[] {
  const step = Math.max(1, Math.floor(sampleRate / perSecond));
  const out: number[] = [];
  for (let i = 0; i < samples.length; i += step) {
    let sum = 0;
    const end = Math.min(samples.length, i + step);
    for (let j = i; j < end; j++) {
      const v = samples[j] / 32768;
      sum += v * v;
    }
    out.push(Math.sqrt(sum / Math.max(1, end - i)));
  }
  return out;
}

export function waveformBins(samples: Int16Array, bins = 160): number[] {
  if (!samples.length) return [];
  const out: number[] = [];
  const size = Math.max(1, Math.floor(samples.length / bins));
  for (let i = 0; i < samples.length; i += size) {
    let sum = 0;
    let count = 0;
    const end = Math.min(samples.length, i + size);
    for (let j = i; j < end; j++) {
      const v = samples[j] / 32768;
      sum += v * v;
      count++;
    }
    out.push(Math.sqrt(sum / Math.max(1, count)));
    if (out.length >= bins) break;
  }
  return out;
}

export function rmsAt(levels: number[], seconds: number, window = 0.2): number {
  if (!levels.length) return 0;
  const index = Math.floor(seconds * 20);
  let sum = 0;
  let count = 0;
  for (let i = Math.max(0, index - 4); i < Math.min(levels.length, index + Math.max(1, Math.round(window * 20))); i++) {
    sum += levels[i] * levels[i];
    count++;
  }
  return count ? Math.sqrt(sum / count) : 0;
}
