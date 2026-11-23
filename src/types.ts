export type Speaker = {
  id: string;
  name: string;
  color: string;
  isLocal?: boolean;
  source?: "voice" | "teams" | "ocr" | "manual";
};

export type Word = {
  text: string;
  start: number;
  end: number;
  speakerId?: string;
};

export type Turn = {
  id: string;
  speakerId: string;
  start: number;
  end: number;
  text: string;
  words?: Word[];
  edited?: boolean;
};

export type Summary = {
  overview: string;
  points: string[];
  decisions: string[];
  actions: { task: string; owner?: string; due?: string }[];
  generatedBy: "api-agent" | "extractive" | "manual";
  generatedAt?: string;
  model?: string;
};

export type GlossaryEntry = {
  term: string;
  aliases?: string[];
};

export type Correction = {
  from: string;
  to: string;
  count: number;
};

export type TeamsLayer = {
  source: "vtt" | "ocr";
  names: string[];
  applied: number;
  cues: { start: number; end: number; name: string }[];
};

export type Meeting = {
  id: string;
  title: string;
  startedAt: string;
  createdAt: string;
  duration: number;
  speakers: Speaker[];
  turns: Turn[];
  summary: Summary;
  teamsLayer?: TeamsLayer;
  corrections: Correction[];
  glossary: GlossaryEntry[];
  model: string;
  imported?: boolean;
  waveform?: number[];
};

export type LevelFrame = {
  t: number;
  mic: number;
  remote: number;
};

export type CaptionSource = "local" | "remote" | "mixed";

export type LiveCaption = {
  id: string;
  start: number;
  end: number;
  text: string;
  source: CaptionSource;
};

export type CaptionPhase = "off" | "loading" | "transcribing" | "ready" | "error";

export type LiveSegment = {
  start: number;
  end: number;
  pcm: Int16Array;
  micLevel: number;
  remoteLevel: number;
};

export type StageNote = {
  id: string;
  from: number;
  to: number;
  points: string[];
  decisions: string[];
  actions: { task: string; owner?: string; due?: string }[];
};

export type LiveDraft = {
  title: string;
  startedAt: string;
  captions: LiveCaption[];
  stageNotes: StageNote[];
  updatedAt: string;
};

export type CapturedFrame = {
  t: number;
  blob: Blob;
};

export type RecordingResult = {
  duration: number;
  mic: Int16Array;
  remote: Int16Array | null;
  mixed: Int16Array;
  levels: LevelFrame[];
  sampleRate: number;
  hasRemote: boolean;
  frames: CapturedFrame[];
  imported?: boolean;
};

export type ClipCrop = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type EnvInfo = {
  webgpu: boolean;
  gpuName?: string;
  crossOriginIsolated: boolean;
  cores: number;
  memoryGB?: number;
  chrome: boolean;
  safari: boolean;
  secure: boolean;
};

export type Progress = {
  step: "load" | "transcribe" | "diarize" | "align" | "teams" | "summary" | "save";
  progress: number;
  detail?: string;
};
