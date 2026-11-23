import type { CapturedFrame, ClipCrop, LevelFrame, LiveSegment, RecordingResult } from "../types";
import { concatPcm, mixChannels, pcm16ToWav } from "./pcm";

type RecorderArgs = {
  micStream: MediaStream | null;
  displayStream: MediaStream | null;
  captureFrames?: boolean;
  crop?: ClipCrop;
  frameIntervalMs?: number;
  segmentSeconds?: number;
  segmentOverlapSeconds?: number;
  onSegment?: (segment: LiveSegment) => void;
  onLevel?: (mic: number, remote: number) => void;
  onElapsed?: (seconds: number) => void;
  onFrame?: (count: number) => void;
  onInterrupted?: (reason: string) => void;
  onNotice?: (reason: string) => void;
};

export class MeetingRecorder {
  private args: RecorderArgs;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private sources: MediaStreamAudioSourceNode[] = [];
  private micChunks: Int16Array[] = [];
  private remoteChunks: Int16Array[] = [];
  private levels: LevelFrame[] = [];
  private frames: CapturedFrame[] = [];
  private frameTimer = 0;
  private video: HTMLVideoElement | null = null;
  private captureCanvas: HTMLCanvasElement | null = null;
  private captureBusy = false;
  private sampleRate = 16000;
  private elapsed = 0;
  private paused = false;
  private stopped = false;
  private hasRemoteAudio = false;
  private totalSamples = 0;
  private lastSegmentEnd = 0;
  private audioTrackEnded: (() => void) | null = null;
  private videoTrackEnded: (() => void) | null = null;

  constructor(args: RecorderArgs) {
    this.args = args;
  }

  get duration(): number {
    return this.elapsed;
  }

  get pausedState(): boolean {
    return this.paused;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  async start() {
    const { micStream, displayStream } = this.args;
    const micTracks = micStream?.getAudioTracks() || [];
    const audioTracks = displayStream?.getAudioTracks() || [];
    this.hasRemoteAudio = audioTracks.length > 0;
    this.ctx = new AudioContext({ sampleRate: 16000, latencyHint: "interactive" });
    this.sampleRate = this.ctx.sampleRate;
    await this.ctx.audioWorklet.addModule("/worklet/cue-recorder.js");
    if (this.ctx.state === "suspended") await this.ctx.resume();

    let micGain: GainNode | null = null;
    if (micTracks.length) {
      const micSource = this.ctx.createMediaStreamSource(micStream!);
      micGain = this.ctx.createGain();
      micGain.gain.value = 1;
      micSource.connect(micGain);
      this.sources.push(micSource);
    }

    let remoteGain: GainNode | null = null;
    if (displayStream && audioTracks.length) {
      const remoteStream = new MediaStream(audioTracks);
      const remoteSource = this.ctx.createMediaStreamSource(remoteStream);
      remoteGain = this.ctx.createGain();
      remoteGain.gain.value = 1;
      remoteSource.connect(remoteGain);
      this.sources.push(remoteSource);
      const track = audioTracks[0];
      this.audioTrackEnded = () => {
        if (this.args.micStream?.getAudioTracks().length) {
          this.args.onNotice?.("系统声音已停止，继续录麦克风");
        } else {
          this.args.onInterrupted?.("系统声音已停止共享");
        }
      };
      track.addEventListener("ended", this.audioTrackEnded);
    }

    this.node = new AudioWorkletNode(this.ctx, "cue-recorder", {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.node.port.onmessage = (event) => this.handleMessage(event.data);
    if (micGain) micGain.connect(this.node, 0, 0);
    if (remoteGain) remoteGain.connect(this.node, 0, 1);
    const silent = this.ctx.createGain();
    silent.gain.value = 0;
    this.node.connect(silent).connect(this.ctx.destination);

    if (displayStream && displayStream.getVideoTracks().length) {
      const video = document.createElement("video");
      video.srcObject = displayStream;
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.style.position = "fixed";
      video.style.left = "-10000px";
      video.style.width = "2px";
      document.body.appendChild(video);
      this.video = video;
      try { await video.play(); } catch { /* a poster frame is enough if playback is blocked */ }
      const track = displayStream.getVideoTracks()[0];
      this.videoTrackEnded = () => {
        const mic = !!this.args.micStream?.getAudioTracks().length;
        const audio = !!displayStream.getAudioTracks().length;
        if (mic || audio) this.args.onNotice?.("屏幕共享已停止，录音继续");
        else this.args.onInterrupted?.("屏幕共享已停止");
      };
      track.addEventListener("ended", this.videoTrackEnded);
    }

    this.elapsed = 0;
    if (this.args.captureFrames && displayStream?.getVideoTracks().length) {
      const interval = this.args.frameIntervalMs ?? 2500;
      this.frameTimer = window.setInterval(() => void this.captureFrame(), interval);
    }
  }

  private handleMessage(data: any) {
    if (!data) return;
    if (data.type === "data") {
      this.micChunks.push(new Int16Array(data.mic));
      this.remoteChunks.push(new Int16Array(data.remote));
      if (data.sampleRate && data.sampleRate !== this.sampleRate) this.sampleRate = data.sampleRate;
      this.totalSamples = data.total ?? this.totalSamples + this.micChunks[this.micChunks.length - 1].length;
      this.elapsed = this.totalSamples / this.sampleRate;
      this.args.onElapsed?.(this.elapsed);
      this.maybeEmitSegment();
    } else if (data.type === "level") {
      if (!data.paused) {
        this.levels.push({ t: data.total / this.sampleRate, mic: data.mic, remote: data.remote });
        this.args.onLevel?.(data.mic, data.remote);
      }
    }
  }

  private maybeEmitSegment() {
    const seconds = this.args.segmentSeconds ?? 60;
    if (!this.args.onSegment || seconds <= 0 || this.stopped) return;
    const rate = this.sampleRate;
    const target = Math.round(seconds * rate);
    if (this.totalSamples - this.lastSegmentEnd < target) return;
    const end = this.totalSamples;
    const overlap = Math.round((this.args.segmentOverlapSeconds ?? 2.5) * rate);
    const start = this.lastSegmentEnd === 0 ? 0 : Math.max(0, this.lastSegmentEnd - overlap);
    this.lastSegmentEnd = end;
    const mic = extractRange(this.micChunks, start, end);
    const remote = this.hasRemoteAudio ? extractRange(this.remoteChunks, start, end) : null;
    const micLevel = rms16(mic);
    const remoteLevel = remote ? rms16(remote) : 0;
    const resampledMic = rate === 16000 ? mic : resampleInt16(mic, rate, 16000);
    const resampledRemote = remote ? (rate === 16000 ? remote : resampleInt16(remote, rate, 16000)) : null;
    const mixed = mixChannels(resampledMic, resampledRemote);
    try {
      this.args.onSegment({
        start: start / rate,
        end: end / rate,
        pcm: mixed,
        micLevel,
        remoteLevel,
      });
    } catch (error) {
      console.warn("Live segment callback failed", error);
    }
  }

  pause() {
    if (this.paused || this.stopped) return;
    this.paused = true;
    this.node?.port.postMessage({ type: "pause", value: true });
  }

  resume() {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.node?.port.postMessage({ type: "pause", value: false });
  }

  private async captureFrame() {
    if (this.paused || this.captureBusy || !this.video || this.video.readyState < 2) return;
    if (this.frames.length >= 2400) return;
    const captureAt = this.elapsed;
    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
    if (!w || !h) return;
    const crop = this.args.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const sx = Math.max(0, Math.round(crop.x * w));
    const sy = Math.max(0, Math.round(crop.y * h));
    const sw = Math.max(16, Math.round(Math.min(1 - crop.x, crop.w) * w));
    const sh = Math.max(16, Math.round(Math.min(1 - crop.y, crop.h) * h));
    const scale = Math.min(1, 1100 / sw);
    const canvas = this.captureCanvas ?? document.createElement("canvas");
    this.captureCanvas = canvas;
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    this.captureBusy = true;
    try {
      ctx.drawImage(this.video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.76));
      if (blob) {
        this.frames.push({ t: captureAt, blob });
        this.args.onFrame?.(this.frames.length);
      }
    } finally {
      this.captureBusy = false;
    }
  }

  async stop(): Promise<RecordingResult> {
    if (this.stopped) throw new Error("Recording already stopped");
    this.stopped = true;
    window.clearInterval(this.frameTimer);
    try { this.node?.port.postMessage({ type: "flush" }); } catch { /* noop */ }
    await new Promise((r) => setTimeout(r, 90));
    this.node?.port.postMessage({ type: "pause", value: true });
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video.remove();
    }
    if (this.audioTrackEnded) this.args.displayStream?.getAudioTracks()[0]?.removeEventListener("ended", this.audioTrackEnded);
    if (this.videoTrackEnded) this.args.displayStream?.getVideoTracks()[0]?.removeEventListener("ended", this.videoTrackEnded);
    for (const source of this.sources) {
      try { source.disconnect(); } catch { /* noop */ }
    }
    try { this.node?.disconnect(); } catch { /* noop */ }
    try { await this.ctx?.close(); } catch { /* noop */ }
    let mic = concatPcm(this.micChunks);
    let remote = concatPcm(this.remoteChunks);
    if (this.sampleRate !== 16000) {
      mic = resampleInt16(mic, this.sampleRate, 16000);
      remote = resampleInt16(remote, this.sampleRate, 16000);
    }
    const hasRemote = this.hasRemoteAudio && remote.some((v) => v !== 0);
    const mixed = mixChannels(mic, hasRemote ? remote : null);
    return {
      duration: this.elapsed || mixed.length / 16000,
      mic,
      remote: hasRemote ? remote : null,
      mixed,
      levels: this.levels,
      sampleRate: 16000,
      hasRemote,
      frames: this.frames,
    };
  }
}

function extractRange(chunks: Int16Array[], start: number, end: number): Int16Array {
  const out = new Int16Array(Math.max(0, end - start));
  let offset = 0;
  for (const chunk of chunks) {
    const chunkEnd = offset + chunk.length;
    if (chunkEnd <= start) {
      offset = chunkEnd;
      continue;
    }
    if (offset >= end) break;
    const from = Math.max(0, start - offset);
    const to = Math.min(chunk.length, end - offset);
    if (to > from) out.set(chunk.subarray(from, to), Math.max(0, offset - start));
    offset = chunkEnd;
  }
  return out;
}

function rms16(samples: Int16Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(samples.length / 4000));
  for (let i = 0; i < samples.length; i += step) {
    const value = samples[i] / 32768;
    sum += value * value;
    count++;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

function resampleInt16(input: Int16Array, from: number, to: number): Int16Array {
  if (from === to) return input;
  const ratio = from / to;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const left = Math.floor(pos);
    const right = Math.min(input.length - 1, left + 1);
    const frac = pos - left;
    out[i] = Math.round(input[left] * (1 - frac) + input[right] * frac);
  }
  return out;
}

export function makeRecordingAudioUrl(result: RecordingResult): string {
  return URL.createObjectURL(pcm16ToWav(result.mixed, result.sampleRate));
}
