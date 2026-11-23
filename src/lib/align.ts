import type { LevelFrame, Speaker, Turn, Word } from "../types";
import { normalizeSpacing, speakerColor, uid } from "./format";

const DIARIZE_SPEAKERS = 8;

export type WordAssignInput = {
  words: Word[];
  probs: Float32Array;
  numFrames: number;
  levels: LevelFrame[];
  mode: "remote" | "mixed";
  hasRemote: boolean;
};

function scoreSpeakers(probs: Float32Array, numFrames: number, start: number, end: number) {
  const fps = 100;
  const from = Math.max(0, Math.floor(start * fps));
  const to = Math.min(numFrames, Math.max(from + 1, Math.ceil(end * fps)));
  const scores = new Float64Array(DIARIZE_SPEAKERS);
  for (let f = from; f < to; f++) {
    for (let s = 0; s < DIARIZE_SPEAKERS; s++) scores[s] += probs[f * DIARIZE_SPEAKERS + s] || 0;
  }
  const frames = Math.max(1, to - from);
  let best = 0;
  for (let s = 1; s < DIARIZE_SPEAKERS; s++) if (scores[s] > scores[best]) best = s;
  const mass = scores[best] / frames;
  let total = 0;
  for (let s = 0; s < DIARIZE_SPEAKERS; s++) total += scores[s] / frames;
  return { best, mass, total };
}

function speakerKeyFromIndex(index: number): string {
  return "s" + (index + 1);
}

function localSpeakerKey(index: number): string {
  return "local:s" + (index + 1);
}

function remoteSpeakerKey(index: number): string {
  return "remote:s" + (index + 1);
}

/** Sample the recorder's level history at an absolute time (not a fixed frame rate). */
export function levelAtTime(frames: LevelFrame[], t: number, field: "mic" | "remote"): number {
  if (!frames.length) return 0;
  const window = 0.24;
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t < t - window) lo = mid + 1;
    else hi = mid;
  }
  let sum = 0;
  let count = 0;
  for (let i = lo; i < frames.length && frames[i].t <= t + window; i++) {
    sum += frames[i][field];
    count++;
  }
  return count ? sum / count : 0;
}

export function filterAndCleanWords(words: Word[]): Word[] {
  const cleaned: Word[] = [];
  for (const original of words) {
    let text = original.text ?? "";
    text = text.replace(/\u0000/g, "");
    // Whisper sometimes emits whole canned credit lines on silence.
    if (/(字幕由|请不吝点赞|订阅.*频道|amara\.org|thanks for watching)/i.test(text)) continue;
    text = normalizeSpacing(text);
    if (!text.trim()) continue;
    const start = Number.isFinite(original.start) ? Math.max(0, original.start) : 0;
    const end = Number.isFinite(original.end) && original.end > start ? original.end : start + 0.2;
    // Remove a duplicated word caused by a stitched audio window.
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.text.trim() === text.trim() && Math.abs(prev.start - start) < 1.2) {
      prev.end = Math.max(prev.end, end);
      continue;
    }
    if (prev && prev.text.trim().length > 3 && text.trim().startsWith(prev.text.trim()) && Math.abs(prev.start - start) < 2.2) {
      continue;
    }
    cleaned.push({ text, start, end });
  }
  return cleaned;
}

export function assignSpeakers(input: WordAssignInput): { words: Word[]; usedLocal: boolean } {
  const { words, probs, numFrames, levels, mode, hasRemote } = input;
  if (!words.length) return { words: [], usedLocal: false };
  const out: Word[] = [];
  let previous = "";
  let usedLocal = false;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const { best, mass } = scoreSpeakers(probs, numFrames, word.start, word.end);
    const mid = (word.start + word.end) / 2;
    const micLevel = levelAtTime(levels, mid, "mic");
    const remoteLevel = levelAtTime(levels, mid, "remote");
    const micActive = micLevel > 0.0045;
    const remoteActive = remoteLevel > 0.0035 || mass > 0.42;
    const ratio = micLevel / (micLevel + remoteLevel + 1e-7);
    let key: string;
    if (mode === "remote" && hasRemote) {
      if (mass > 0.34) {
        key = speakerKeyFromIndex(best);
      } else if (micActive && (!remoteActive || ratio > 0.62)) {
        key = "me";
        usedLocal = true;
      } else if (remoteActive) {
        key = speakerKeyFromIndex(best);
      } else if (micActive) {
        key = "me";
        usedLocal = true;
      } else {
        key = previous || speakerKeyFromIndex(best);
      }
      // A local speaker who is loud but whose voice leaked into the system channel
      // should still win when the remote stream has only a trace of energy.
      if (micActive && micLevel > remoteLevel * 2.2 && mass < 0.62) {
        key = "me";
        usedLocal = true;
      }
    } else {
      key = speakerKeyFromIndex(best);
    }
    out.push({ ...word, speakerId: key });
    previous = key;
  }
  return { words: out, usedLocal };
}

export type RoomAssignInput = {
  words: Word[];
  remoteProbs: Float32Array;
  remoteFrames: number;
  localProbs: Float32Array;
  localFrames: number;
  levels: LevelFrame[];
};

/**
 * Room mode is deliberately channel-aware:
 * - the system track produces remote speakers;
 * - the microphone track produces local speakers;
 * - short-time channel energy decides which side a word belongs to.
 * Speaker IDs are namespaced so a local and a remote speaker can both be "1".
 */
export function assignRoomSpeakers(input: RoomAssignInput): { words: Word[]; usedLocal: boolean } {
  const { words, remoteProbs, remoteFrames, localProbs, localFrames, levels } = input;
  if (!words.length) return { words: [], usedLocal: false };
  const out: Word[] = [];
  let previousSource: "local" | "remote" | null = null;
  let previousKey = "";

  for (const word of words) {
    const mid = (word.start + word.end) / 2;
    const remote = scoreSpeakers(remoteProbs, remoteFrames, word.start, word.end);
    const local = scoreSpeakers(localProbs, localFrames, word.start, word.end);
    const micLevel = levelAtTime(levels, mid, "mic");
    const remoteLevel = levelAtTime(levels, mid, "remote");
    const localVoice = local.mass > 0.32 || micLevel > 0.0045;
    const remoteVoice = remote.mass > 0.32 || remoteLevel > 0.0035;

    let source: "local" | "remote" | null = null;
    if (localVoice && remoteVoice) {
      if (micLevel > remoteLevel * 1.45 && local.mass > 0.25) source = "local";
      else if (remoteLevel > micLevel * 1.22) source = "remote";
      else if (local.mass > remote.mass + 0.14) source = "local";
      else if (remote.mass > local.mass + 0.14) source = "remote";
      else source = previousSource;
    } else if (localVoice) {
      source = "local";
    } else if (remoteVoice) {
      source = "remote";
    } else {
      source = previousSource;
    }

    // A quiet local word in a remote sentence is probably bleed-through. Keep the
    // previous source instead of inventing a new local speaker every few words.
    if (source === "local" && micLevel < 0.0022 && local.mass < 0.3) source = previousSource || "remote";
    if (source === "remote" && remoteLevel < 0.0015 && remote.mass < 0.25 && micLevel > remoteLevel * 1.8) source = "local";

    let key: string;
    if (source === "local") {
      key = localSpeakerKey(local.best);
    } else if (source === "remote") {
      key = remoteSpeakerKey(remote.best);
    } else {
      key = previousKey || remoteSpeakerKey(remote.best);
      source = previousSource || "remote";
    }
    if (key === previousKey && previousSource) source = previousSource;
    out.push({ ...word, speakerId: key });
    previousKey = key;
    previousSource = source;
  }
  return { words: out, usedLocal: out.some((w) => !!w.speakerId?.startsWith("local:")) };
}

export type SpeakerBuild = {
  speakers: Speaker[];
  turns: Turn[];
};

function isCJKChar(ch: string): boolean {
  return /[\u3400-\u9fff]/.test(ch);
}

function isPunctuation(ch: string): boolean {
  return /[，。！？；：、,.!?;:]/.test(ch);
}

export function joinWordTexts(words: Word[]): string {
  let text = "";
  for (const word of words) {
    const next = word.text;
    if (!next) continue;
    const trimmed = next.trim();
    if (!trimmed) continue;
    if (!text) {
      text = trimmed;
      continue;
    }
    const last = text[text.length - 1];
    const first = trimmed[0];
    if (isPunctuation(first)) {
      text += trimmed;
      continue;
    }
    if (isCJKChar(last)) {
      text += (isCJKChar(first) ? "" : " ") + trimmed;
    } else if (isPunctuation(last)) {
      text += (isCJKChar(first) || first === "\"" || first === "'" ? "" : " ") + trimmed;
    } else {
      text += " " + trimmed;
    }
  }
  return normalizeSpacing(text);
}

export function buildTurns(
  words: Word[],
  opts: {
    usedLocal: boolean;
    teamsCueAt?: (t: number) => string | null;
    source?: "teams" | "ocr";
    teamsNames?: string[];
    remoteOnly?: boolean;
  } = { usedLocal: false },
): SpeakerBuild {
  const withTeams = words.map((word) => {
    if (!opts.teamsCueAt) return word;
    const mid = (word.start + word.end) / 2;
    const name = opts.teamsCueAt(mid);
    if (!name) return word;
    return { ...word, speakerId: "name:" + name };
  });

  const speakerOrder: string[] = [];
  const seen = new Set<string>();
  for (const word of withTeams) {
    if (!word.speakerId || seen.has(word.speakerId)) continue;
    seen.add(word.speakerId);
    speakerOrder.push(word.speakerId);
  }
  if (!speakerOrder.length) speakerOrder.push(opts.usedLocal ? "me" : "s1");

  const remoteIndex = new Map<string, number>();
  const localIndex = new Map<string, number>();
  let remoteCounter = 0;
  let localCounter = 0;
  for (const key of speakerOrder) {
    if (key === "me" || key.startsWith("name:")) continue;
    if (key.startsWith("local:")) {
      localCounter++;
      localIndex.set(key, localCounter);
    } else {
      remoteCounter++;
      remoteIndex.set(key, remoteCounter);
    }
  }

  const speakers: Speaker[] = speakerOrder.map((key, index) => {
    const color = speakerColor(index);
    if (key === "me") return { id: "me", name: "我", color: color.solid, isLocal: true, source: "voice" };
    if (key.startsWith("local:")) {
      return { id: key, name: "本机 " + (localIndex.get(key) || localCounter || 1), color: color.solid, isLocal: true, source: "voice" };
    }
    if (key.startsWith("remote:")) {
      return { id: key, name: "远端 " + (remoteIndex.get(key) || remoteCounter || 1), color: color.solid, source: "voice" };
    }
    if (key.startsWith("name:")) {
      const name = key.slice(5);
      return { id: key, name, color: color.solid, source: opts.source || "teams" };
    }
    return {
      id: key,
      name: (opts.remoteOnly === false ? "说话人 " : "远端 ") + (remoteIndex.get(key) || remoteCounter || 1),
      color: color.solid,
      source: "voice",
    };
  });

  const turns: Turn[] = [];
  let current: { speakerId: string; words: Word[]; start: number; end: number; chars: number } | null = null;
  const flush = () => {
    if (!current) return;
    const text = joinWordTexts(current.words);
    if (text) {
      turns.push({
        id: uid("t_"),
        speakerId: current.speakerId,
        start: current.start,
        end: current.end,
        text,
        words: current.words,
      });
    }
    current = null;
  };

  for (const word of withTeams) {
    if (!word.speakerId) continue;
    if (!current) {
      current = { speakerId: word.speakerId, words: [word], start: word.start, end: word.end, chars: word.text.length };
      continue;
    }
    const gap = word.start - current.end;
    const sameSpeaker = current.speakerId === word.speakerId;
    const previous = current.words[current.words.length - 1];
    const sentenceEnded = /[。！？!?；;]$/.test((previous?.text || "").trim());
    const shouldBreak =
      !sameSpeaker ||
      gap > 2.2 ||
      (sameSpeaker && (current.chars >= 190 || (current.chars >= 105 && sentenceEnded && gap > 0.28)));
    if (shouldBreak) {
      flush();
      current = { speakerId: word.speakerId, words: [word], start: word.start, end: word.end, chars: word.text.length };
    } else {
      current.words.push(word);
      current.end = Math.max(current.end, word.end);
      current.chars += word.text.length;
    }
  }
  flush();

  if (!turns.length) {
    const text = joinWordTexts(withTeams);
    if (text) {
      turns.push({
        id: uid("t_"),
        speakerId: speakers[0].id,
        start: withTeams[0]?.start || 0,
        end: withTeams[withTeams.length - 1]?.end || 0,
        text,
      });
    }
  }

  const used = new Set(turns.map((t) => t.speakerId));
  return {
    speakers: speakers.filter((s) => used.has(s.id)),
    turns,
  };
}

export function applyTeamsNames(
  turns: Turn[],
  speakers: Speaker[],
  cueAt: (t: number) => string | null,
  source: "teams" | "ocr",
  eligible: (speakerId: string) => boolean = () => true,
): { turns: Turn[]; speakers: Speaker[]; applied: number } {
  const nextSpeakers = [...speakers];
  const nameToId = new Map<string, string>();
  for (const speaker of nextSpeakers) nameToId.set(speaker.name, speaker.id);

  const idForName = (name: string) => {
    let id = nameToId.get(name);
    if (!id) {
      id = "name:" + name;
      nameToId.set(name, id);
      nextSpeakers.push({
        id,
        name,
        color: speakerColor(nextSpeakers.length).solid,
        source,
      });
    }
    return id;
  };

  const nextTurns: Turn[] = [];
  for (const turn of turns) {
    if (!eligible(turn.speakerId)) {
      nextTurns.push(turn);
      continue;
    }
    const words = turn.words;
    if (!words?.length || turn.edited) {
      const name = cueAt((turn.start + turn.end) / 2);
      nextTurns.push(name ? { ...turn, speakerId: idForName(name) } : turn);
      continue;
    }
    let group: { speakerId: string; words: Word[] } | null = null;
    const flushGroup = () => {
      if (!group) return;
      const text = joinWordTexts(group.words);
      if (text) {
        nextTurns.push({
          id: uid("t_"),
          speakerId: group.speakerId,
          start: group.words[0].start,
          end: group.words[group.words.length - 1].end,
          text,
          words: group.words,
        });
      }
      group = null;
    };
    for (const word of words) {
      const name = cueAt((word.start + word.end) / 2);
      const speakerId = name ? idForName(name) : turn.speakerId;
      if (!group || group.speakerId !== speakerId) {
        flushGroup();
        group = { speakerId, words: [word] };
      } else {
        group.words.push(word);
      }
    }
    flushGroup();
  }

  const merged: Turn[] = [];
  for (const turn of nextTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.speakerId === turn.speakerId && turn.start - prev.end < 2.2) {
      prev.end = turn.end;
      prev.text = normalizeSpacing(prev.text + (/[。！？!?]$/.test(prev.text) ? "" : " ") + turn.text);
      prev.words = prev.words && turn.words ? [...prev.words, ...turn.words] : prev.words;
    } else merged.push({ ...turn });
  }
  const used = new Set(merged.map((t) => t.speakerId));
  const applied = merged.filter((t) => t.speakerId.startsWith("name:")).length;
  return { turns: merged, speakers: nextSpeakers.filter((s) => used.has(s.id)), applied };
}

export function makeSpeakerLookup(speakers: Speaker[]): Map<string, Speaker> {
  return new Map(speakers.map((s) => [s.id, s]));
}
