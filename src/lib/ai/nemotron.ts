/**
 * Browser implementation of the streaming Sortformer pipeline used by
 * NVIDIA Nemotron 3 Diarization.  The ONNX graphs are distributed by
 * NealCaren/Nemotron-3-Diarization-ONNX; this file implements the front end,
 * chunked inference and arrival-order speaker memory around them.
 *
 * The implementation follows the public model card and the reference
 * Nemotron3DiarizationForAudioFrameClassification behaviour.  It is
 * intentionally dependency-free apart from the caller-provided ONNX Runtime.
 */

const AUDIO_RATE = 16000;
const FFT_SIZE = 512;
const WINDOW_SIZE = 400;
const FRAME_HOP = 160;
const MEL_BINS = 128;
const PREEMPHASIS = 0.97;
const SUBFRAMES = 8;
const EMBED_DIM = 512;
const SPEAKER_SLOTS = 8;
const CHUNK_EMBEDS = 340;
const RIGHT_CONTEXT = 40;
const FIFO_LIMIT = 40;
const CACHE_FLUSH_PERIOD = 300;
const MEMORY_FRAMES = 264;
const SILENCE_FRAMES = 1;
const ACTIVE_THRESHOLD = 0.25;
const RECENT_BONUS = 0.05;
const MIN_POSITIVE_RATE = 0.5;
const STRONG_RATE = 0.75;
const WEAK_RATE = 1.5;
const LOG_HALF = Math.log(0.5);
const MEL_GUARD = 2 ** -24;

type Source = Float32Array | {
  length: number;
  read: (start: number, end: number) => Promise<Float32Array>;
};

type Ort = any;

/**
 * In-place iterative radix-2 FFT used for the 25 ms analysis windows.
 */
class FFT {
  private readonly reverse: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly n: number;

  constructor(n: number) {
    this.n = n;
    const bits = Math.round(Math.log2(n));
    this.reverse = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let value = 0;
      for (let bit = 0; bit < bits; bit++) value |= ((i >> bit) & 1) << (bits - 1 - bit);
      this.reverse[i] = value;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
  }

  transform(real: Float64Array, imag: Float64Array) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.reverse[i];
      if (j > i) {
        const tr = real[i]; real[i] = real[j]; real[j] = tr;
        const ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const stride = n / size;
      for (let base = 0; base < n; base += size) {
        for (let j = 0, k = 0; j < half; j++, k += stride) {
          const a = base + j;
          const b = a + half;
          const tr = real[b] * this.cos[k] + imag[b] * this.sin[k];
          const ti = -real[b] * this.sin[k] + imag[b] * this.cos[k];
          real[b] = real[a] - tr;
          imag[b] = imag[a] - ti;
          real[a] += tr;
          imag[a] += ti;
        }
      }
    }
  }
}

/**
 * Kaldi/librosa compatible 128-bin log-mel front end.
 */
class MelFrontend {
  private readonly window: Float64Array;
  private readonly fft: FFT;
  private readonly bandStart: Int32Array;
  private readonly bandEnd: Int32Array;
  private readonly filterBank: Float32Array;
  private readonly real = new Float64Array(FFT_SIZE);
  private readonly imag = new Float64Array(FFT_SIZE);
  private readonly power = new Float64Array(FFT_SIZE / 2 + 1);

  constructor(filters: Float32Array) {
    this.filterBank = filters;
    this.fft = new FFT(FFT_SIZE);
    this.window = new Float64Array(FFT_SIZE);
    const offset = (FFT_SIZE - WINDOW_SIZE) / 2;
    for (let i = 0; i < WINDOW_SIZE; i++) {
      this.window[offset + i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW_SIZE - 1));
    }
    const bins = FFT_SIZE / 2 + 1;
    this.bandStart = new Int32Array(MEL_BINS);
    this.bandEnd = new Int32Array(MEL_BINS);
    for (let m = 0; m < MEL_BINS; m++) {
      this.bandStart[m] = bins;
      this.bandEnd[m] = 0;
      for (let k = 0; k < bins; k++) {
        if (filters[m * bins + k] !== 0) {
          if (this.bandStart[m] > k) this.bandStart[m] = k;
          this.bandEnd[m] = k + 1;
        }
      }
    }
  }

  range(audio: Float32Array, baseSample: number, totalSamples: number, firstFrame: number, lastFrame: number): Float32Array {
    const frameCount = lastFrame - firstFrame;
    const out = new Float32Array(frameCount * MEL_BINS);
    const bins = FFT_SIZE / 2 + 1;
    const at = (sample: number) => {
      if (sample < 0 || sample >= totalSamples) return 0;
      const idx = sample - baseSample;
      return idx >= 0 && idx < audio.length ? audio[idx] : 0;
    };
    for (let f = firstFrame; f < lastFrame; f++) {
      const sampleStart = f * FRAME_HOP - FFT_SIZE / 2;
      for (let i = 0; i < FFT_SIZE; i++) {
        const j = sampleStart + i;
        let sample = 0;
        if (j >= 0 && j < totalSamples) {
          const raw = at(j);
          sample = j === 0 ? raw : Math.fround(raw - PREEMPHASIS * at(j - 1));
        }
        this.real[i] = sample * this.window[i];
        this.imag[i] = 0;
      }
      this.fft.transform(this.real, this.imag);
      for (let k = 0; k < bins; k++) this.power[k] = this.real[k] * this.real[k] + this.imag[k] * this.imag[k];
      const base = (f - firstFrame) * MEL_BINS;
      for (let m = 0; m < MEL_BINS; m++) {
        let sum = 0;
        const filterOffset = m * bins;
        for (let k = this.bandStart[m]; k < this.bandEnd[m]; k++) sum += this.filterBank[filterOffset + k] * this.power[k];
        out[base + m] = Math.log(sum + MEL_GUARD);
      }
    }
    return out;
  }
}

function sampleWindow(frameStart: number, frameEnd: number, totalSamples: number): [number, number] {
  return [
    Math.max(0, frameStart * FRAME_HOP - FFT_SIZE / 2 - 1),
    Math.min(totalSamples, (frameEnd - 1) * FRAME_HOP + FFT_SIZE / 2),
  ];
}

/**
 * Arrival-order speaker cache used by Sortformer.  It keeps a compact set of
 * historical embeddings and drops low-information frames when it overflows.
 */
class SpeakerMemory {
  private cacheEmbeddings: Float32Array[] = [];
  private cacheProbabilities: Float32Array[] = [];
  private fifo: Float32Array[] = [];
  private compacted = false;
  private readonly silence: Float32Array;

  constructor(silence: Float32Array) {
    this.silence = silence;
  }

  active(): Float32Array[] {
    return this.cacheEmbeddings.concat(this.fifo);
  }

  update(allEmbeddings: Float32Array[], frameProbabilities: Float32Array[], newFrames: number) {
    const cacheSize = this.cacheEmbeddings.length;
    const fifoSize = this.fifo.length;
    const chunkStart = cacheSize + fifoSize;
    let waiting = this.fifo.concat(allEmbeddings.slice(chunkStart, chunkStart + newFrames));
    if (!waiting.length) return;

    let moved = 0;
    if (waiting.length > FIFO_LIMIT) {
      moved = Math.min(Math.max(CACHE_FLUSH_PERIOD, waiting.length - FIFO_LIMIT), waiting.length);
    }
    if (!moved) {
      this.fifo = waiting;
      return;
    }

    const movedEmbeddings = waiting.slice(0, moved);
    const movedProbabilities = frameProbabilities.slice(cacheSize, cacheSize + moved);
    const oldProbabilities = this.compacted ? this.cacheProbabilities : frameProbabilities.slice(0, cacheSize);
    let embeddings = this.cacheEmbeddings.concat(movedEmbeddings);
    let probabilities = oldProbabilities.concat(movedProbabilities);
    waiting = waiting.slice(moved);

    if (embeddings.length > MEMORY_FRAMES) {
      const compacted = this.compact(embeddings, probabilities);
      embeddings = compacted.embeddings;
      probabilities = compacted.probabilities;
      this.compacted = true;
    }
    this.cacheEmbeddings = embeddings;
    this.cacheProbabilities = probabilities;
    this.fifo = waiting;
  }

  private compact(embeddings: Float32Array[], probabilities: Float32Array[]) {
    const scores = this.scoreFrames(probabilities);
    const total = probabilities.length;
    const budget = Math.floor(MEMORY_FRAMES / SPEAKER_SLOTS) - SILENCE_FRAMES;
    const strong = Math.floor(budget * STRONG_RATE);
    const weak = Math.floor(budget * WEAK_RATE);

    for (let t = MEMORY_FRAMES; t < total; t++) {
      for (let s = 0; s < SPEAKER_SLOTS; s++) scores[t][s] += RECENT_BONUS;
    }

    for (let s = 0; s < SPEAKER_SLOTS; s++) {
      const order = Array.from({ length: total }, (_, t) => t);
      order.sort((a, b) => scores[b][s] - scores[a][s] || a - b);
      for (let i = 0; i < Math.min(strong, total); i++) scores[order[i]][s] -= 2 * LOG_HALF;
      for (let i = 0; i < Math.min(weak, total); i++) scores[order[i]][s] -= LOG_HALF;
    }

    const entries: { flat: number; value: number }[] = [];
    for (let s = 0; s < SPEAKER_SLOTS; s++) {
      for (let t = 0; t <= total; t++) {
        entries.push({ flat: s * (total + 1) + t, value: t < total ? scores[t][s] : Infinity });
      }
    }
    entries.sort((a, b) => b.value - a.value || a.flat - b.flat);
    const sentinel = (total + 1) * SPEAKER_SLOTS;
    const chosen = entries.slice(0, MEMORY_FRAMES).map((entry) => (entry.value === -Infinity ? sentinel : entry.flat)).sort((a, b) => a - b);
    const zero = new Float32Array(SPEAKER_SLOTS);
    const outEmbeddings: Float32Array[] = [];
    const outProbabilities: Float32Array[] = [];
    for (const flat of chosen) {
      const time = flat === sentinel ? total : Math.min(flat % (total + 1), total);
      if (time === total) {
        outEmbeddings.push(this.silence);
        outProbabilities.push(zero);
      } else {
        outEmbeddings.push(embeddings[time]);
        outProbabilities.push(probabilities[time]);
      }
    }
    return { embeddings: outEmbeddings, probabilities: outProbabilities };
  }

  private scoreFrames(probabilities: Float32Array[]): Float64Array[] {
    const count = probabilities.length;
    const scores = probabilities.map(() => new Float64Array(SPEAKER_SLOTS));
    const positives = new Int32Array(SPEAKER_SLOTS);
    const budget = Math.floor(MEMORY_FRAMES / SPEAKER_SLOTS) - SILENCE_FRAMES;
    const minPositive = Math.floor(budget * MIN_POSITIVE_RATE);
    for (let t = 0; t < count; t++) {
      const p = probabilities[t];
      const logChoice = new Float64Array(SPEAKER_SLOTS);
      let sumLogChoice = 0;
      for (let s = 0; s < SPEAKER_SLOTS; s++) {
        logChoice[s] = Math.log(Math.max(1 - p[s], ACTIVE_THRESHOLD));
        sumLogChoice += logChoice[s];
      }
      for (let s = 0; s < SPEAKER_SLOTS; s++) {
        let scoreValue = Math.log(Math.max(p[s], ACTIVE_THRESHOLD)) - logChoice[s] + sumLogChoice - LOG_HALF;
        if (p[s] <= 0.5) scoreValue = -Infinity;
        scores[t][s] = scoreValue;
        if (scoreValue > 0) positives[s]++;
      }
    }
    for (let t = 0; t < count; t++) {
      for (let s = 0; s < SPEAKER_SLOTS; s++) {
        if (!(scores[t][s] > 0) && probabilities[t][s] > 0.5 && positives[s] >= minPositive) scores[t][s] = -Infinity;
      }
    }
    return scores;
  }
}

export class Diarizer {
  private mel: MelFrontend;
  private readonly source: Ort;
  private readonly embedSession: any;
  private readonly stepSession: any;
  private readonly silence: Float32Array;

  constructor(ort: Ort, embedSession: any, stepSession: any, melFilters: Float32Array, silence: Float32Array) {
    this.source = ort;
    this.embedSession = embedSession;
    this.stepSession = stepSession;
    this.mel = new MelFrontend(melFilters);
    this.silence = silence;
  }

  private async readSlice(source: Source, start: number, end: number): Promise<Float32Array> {
    if (source instanceof Float32Array) return source.subarray(start, end);
    return source.read(start, end);
  }

  private async embedRange(source: Source, fromEmbed: number, toEmbed: number, totalFrames: number): Promise<Float32Array[]> {
    const firstFrame = fromEmbed * SUBFRAMES;
    const lastFrame = Math.min(toEmbed * SUBFRAMES, totalFrames);
    if (lastFrame <= firstFrame) return [];
    const [sampleStart, sampleEnd] = sampleWindow(firstFrame, lastFrame, source.length);
    const audio = await this.readSlice(source, sampleStart, sampleEnd);
    const features = this.mel.range(audio, sampleStart, source.length, firstFrame, lastFrame);
    const input = new this.source.Tensor("float32", features, [1, lastFrame - firstFrame, MEL_BINS]);
    const output = await this.embedSession.run({ features: input });
    const data = output.embeds.data as Float32Array;
    const groups = output.embeds.dims[1] as number;
    const frames: Float32Array[] = [];
    for (let i = 0; i < groups; i++) frames.push(data.slice(i * EMBED_DIM, (i + 1) * EMBED_DIM));
    return frames;
  }

  async run(audio: Source, onProgress: (value: number) => void = () => {}) {
    const source = audio;
    const numFrames = Math.floor(source.length / FRAME_HOP);
    const totalEmbeds = Math.ceil(numFrames / SUBFRAMES);
    const probs = new Float32Array(totalEmbeds * SUBFRAMES * SPEAKER_SLOTS);
    const memory = new SpeakerMemory(this.silence);
    let outputCursor = 0;

    for (let chunkStart = 0; chunkStart < totalEmbeds; chunkStart += CHUNK_EMBEDS) {
      const chunkEnd = Math.min(chunkStart + CHUNK_EMBEDS, totalEmbeds);
      const chunkFrames = chunkEnd - chunkStart;
      const chunk = await this.embedRange(source, chunkStart, Math.min(chunkEnd + RIGHT_CONTEXT, totalEmbeds), numFrames);
      const history = memory.active();
      const inputFrames = history.concat(chunk);
      const flat = new Float32Array(inputFrames.length * EMBED_DIM);
      inputFrames.forEach((frame, index) => flat.set(frame, index * EMBED_DIM));
      const result = await this.stepSession.run({ embeds: new this.source.Tensor("float32", flat, [1, inputFrames.length, EMBED_DIM]) });
      const logits = result.logits.data as Float32Array;
      const inputCount = inputFrames.length;
      const sigmoid = new Float32Array(inputCount * SUBFRAMES * SPEAKER_SLOTS);
      for (let i = 0; i < sigmoid.length; i++) sigmoid[i] = 1 / (1 + Math.exp(-logits[i]));

      const frameProbabilities: Float32Array[] = [];
      for (let t = 0; t < inputCount; t++) {
        const pooled = new Float32Array(SPEAKER_SLOTS);
        for (let sub = 0; sub < SUBFRAMES; sub++) {
          const base = (t * SUBFRAMES + sub) * SPEAKER_SLOTS;
          for (let s = 0; s < SPEAKER_SLOTS; s++) pooled[s] += sigmoid[base + s];
        }
        for (let s = 0; s < SPEAKER_SLOTS; s++) pooled[s] /= SUBFRAMES;
        frameProbabilities.push(pooled);
      }

      memory.update(inputFrames, frameProbabilities, chunkFrames);

      const historyFrames = history.length;
      const start = historyFrames * SUBFRAMES * SPEAKER_SLOTS;
      const end = (historyFrames + chunkFrames) * SUBFRAMES * SPEAKER_SLOTS;
      for (let i = start; i < end && outputCursor < probs.length; i++) probs[outputCursor++] = sigmoid[i];
      onProgress(chunkEnd / totalEmbeds);
    }
    return { probs: probs.subarray(0, numFrames * SPEAKER_SLOTS), numFrames };
  }
}

export function toSegments(probs: Float32Array, numFrames: number, threshold = 0.55, minDuration = 0.15) {
  const secondsPerFrame = FRAME_HOP / AUDIO_RATE;
  const segments: { start: number; end: number; speaker: number }[] = [];
  for (let speaker = 0; speaker < SPEAKER_SLOTS; speaker++) {
    let start = -1;
    for (let frame = 0; frame <= numFrames; frame++) {
      const active = frame < numFrames && probs[frame * SPEAKER_SLOTS + speaker] > threshold;
      if (active && start < 0) start = frame;
      if (!active && start >= 0) {
        if ((frame - start) * secondsPerFrame >= minDuration) {
          segments.push({ start: +(start * secondsPerFrame).toFixed(2), end: +(frame * secondsPerFrame).toFixed(2), speaker });
        }
        start = -1;
      }
    }
  }
  return segments.sort((a, b) => a.start - b.start || a.speaker - b.speaker);
}

export const DIARIZATION_CONFIG = {
  sampleRate: AUDIO_RATE,
  melBins: MEL_BINS,
  speakers: SPEAKER_SLOTS,
  frameSeconds: FRAME_HOP / AUDIO_RATE,
};
