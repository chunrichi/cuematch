import type { CaptionPhase, CaptionSource, LiveCaption, LiveSegment } from "../types";
import { AsrClient } from "./asr-client";
import { filterAndCleanWords, joinWordTexts } from "./align";
import { uid } from "./format";

export type LiveCaptionStatus = {
  phase: CaptionPhase;
  detail?: string;
  progress?: number;
  queued?: number;
};

type Options = {
  language: string;
  onCaption: (caption: LiveCaption) => void;
  onStatus: (status: LiveCaptionStatus) => void;
};

function sourceOf(segment: LiveSegment): CaptionSource {
  const mic = segment.micLevel;
  const remote = segment.remoteLevel;
  if (remote > 0.0035 && remote > mic * 1.35) return "remote";
  if (mic > 0.0045 && mic > remote * 1.35) return "local";
  if (mic > 0.003 || remote > 0.003) return "mixed";
  return "mixed";
}

/**
 * Local, periodic preview subtitles. It intentionally runs independently from the
 * final transcription pipeline: every block is provisional and the final pass
 * still builds the authoritative transcript and speaker labels.
 */
export class LiveCaptionSession {
  private client: AsrClient | null = null;
  private queue: LiveSegment[] = [];
  private running = false;
  private stopped = false;
  private lastEnd = 0;
  private count = 0;
  private readonly language: string;
  private readonly onCaption: (caption: LiveCaption) => void;
  private readonly onStatus: (status: LiveCaptionStatus) => void;

  constructor(options: Options) {
    this.language = options.language;
    this.onCaption = options.onCaption;
    this.onStatus = options.onStatus;
    this.client = new AsrClient((status) => {
      if (this.stopped) return;
      if (status.phase === "load") {
        this.onStatus({
          phase: "loading",
          progress: status.progress,
          detail: "载入阶段字幕模型",
          queued: this.queue.length,
        });
      }
    });
    this.onStatus({ phase: "ready", detail: "每 60 秒更新一段", queued: 0 });
  }

  push(segment: LiveSegment) {
    if (this.stopped) return;
    if (segment.micLevel < 0.0018 && segment.remoteLevel < 0.0015) {
      this.onStatus({ phase: "ready", detail: "等待声音", queued: this.queue.length });
      return;
    }
    this.queue.push(segment);
    // Never let preview work build an unbounded backlog. The final pass is complete
    // regardless, so dropping the oldest preview block is safer than stalling.
    if (this.queue.length > 5) {
      this.queue.shift();
      this.onStatus({ phase: "transcribing", detail: "阶段字幕略有落后", queued: this.queue.length });
    }
    void this.drain();
  }

  private async drain() {
    if (this.running || this.stopped || !this.client) return;
    this.running = true;
    try {
      while (this.queue.length && !this.stopped) {
        const segment = this.queue.shift()!;
        this.onStatus({ phase: "transcribing", detail: "本机阶段转写中", queued: this.queue.length });
        const samples = new Float32Array(segment.pcm.length);
        for (let i = 0; i < segment.pcm.length; i++) samples[i] = segment.pcm[i] / 32768;
        const result = await this.client.transcribe(samples, segment.start, this.language);
        if (this.stopped) break;
        const words = filterAndCleanWords(result.words);
        const cutoff = Math.max(0, this.lastEnd - 0.25);
        const fresh = words.filter((word) => word.start >= cutoff && word.end > this.lastEnd + 0.04);
        if (fresh.length) {
          const source = sourceOf(segment);
          let group: typeof fresh = [];
          let chars = 0;
          const flushGroup = () => {
            if (!group.length) return;
            const text = joinWordTexts(group);
            if (text.trim()) {
              this.count++;
              this.onCaption({
                id: uid("cap_"),
                start: group[0].start,
                end: group[group.length - 1].end,
                text: text.trim(),
                source,
              });
            }
            this.lastEnd = Math.max(this.lastEnd, group[group.length - 1]?.end || 0);
            group = [];
            chars = 0;
          };
          for (const word of fresh) {
            group.push(word);
            chars += word.text.length;
            const previous = group[group.length - 2];
            const gap = previous ? word.start - previous.end : 0;
            if (chars >= 110 || (/[。！？!?；;]$/.test(word.text.trim()) && chars >= 28) || gap > 1.4) {
              flushGroup();
            }
          }
          flushGroup();
        }
        this.onStatus({ phase: "ready", detail: this.count ? "已更新 " + this.count + " 段" : "等待下一段", queued: this.queue.length });
      }
    } catch (error: any) {
      if (!this.stopped) {
        console.warn("Live captions failed", error);
        this.onStatus({ phase: "error", detail: "阶段字幕暂时不可用；最终仍会完整转写", queued: this.queue.length });
      }
    } finally {
      this.running = false;
      if (this.queue.length && !this.stopped) void this.drain();
    }
  }

  stop() {
    this.stopped = true;
    this.queue = [];
    this.client?.destroy();
    this.client = null;
    this.onStatus({ phase: "off", detail: "" });
  }
}
