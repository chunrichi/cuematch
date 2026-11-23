import type { Correction, GlossaryEntry, Meeting, RecordingResult, Speaker, TeamsLayer, Turn } from "../types";
import { AsrClient, planSpeechWindows } from "./asr-client";
import { DiarizationClient } from "./diarize-client";
import { applyTeamsNames, assignRoomSpeakers, assignSpeakers, buildTurns, filterAndCleanWords } from "./align";
import { correctTranscript } from "./glossary";
import { extractSpeakerTimeline, makeLooseLookup } from "./teams";
import { downsampleLevels } from "./pcm";
import { uid } from "./format";

export type PipelineUpdate = {
  step: "load" | "transcribe" | "diarize" | "teams" | "align" | "summary" | "save";
  progress: number;
  detail?: string;
  asrProgress?: number;
  diarProgress?: number;
};

export type PipelineInput = {
  recording: RecordingResult;
  title: string;
  language: string;
  glossary: GlossaryEntry[];
  participantNames: string[];
  useOcr: boolean;
  roomMode: boolean;
  onUpdate: (update: PipelineUpdate) => void;
  signal: { cancelled: boolean };
};

export type PipelineOutput = {
  meeting: Meeting;
  warnings: string[];
  diarizationUsed: boolean;
};

function abortIfNeeded(signal: { cancelled: boolean }) {
  if (signal.cancelled) throw new DOMException("处理已取消", "AbortError");
}

export async function processRecording(input: PipelineInput): Promise<PipelineOutput> {
  const { recording, title, language, glossary, participantNames, useOcr, roomMode, onUpdate, signal } = input;
  const warnings: string[] = [];
  const hasRemote = !!recording.hasRemote && !!recording.remote;
  let diarProgress = 0;
  let asrProgress = 0;
  const report = (step: PipelineUpdate["step"], progress: number, detail?: string) => {
    onUpdate({ step, progress, detail, asrProgress, diarProgress });
  };

  report("load", 0.02, "载入本地模型");
  const diarClient = new DiarizationClient();
  const asrClient = new AsrClient((status) => {
    if (status.phase === "load") {
      asrProgress = status.progress;
      report("load", Math.min(0.2, 0.02 + asrProgress * 0.18), "载入中文语音模型");
    }
  });

  const diarizePromise = (async () => {
    const primarySource = hasRemote ? recording.remote! : recording.mixed;
    const primary = await diarClient.run(primarySource, (p) => {
      diarProgress = p;
      report("diarize", 0.2 + p * 0.26, hasRemote ? "分辨远端说话人" : "正在分辨说话人");
    });
    let local: { probs: Float32Array; numFrames: number; ms: number } | null = null;
    if (roomMode && hasRemote && recording.mic.length) {
      report("diarize", 0.47, "分辨本机说话人");
      try {
        local = await diarClient.run(recording.mic, (p) => {
          diarProgress = p;
          report("diarize", 0.47 + p * 0.2, "分辨本机说话人");
        });
      } catch (error) {
        console.error("Local room diarization failed", error);
        warnings.push("本机多人声纹没有完成，麦克风内容暂按「我」处理，可在会后手动改名。");
      }
    }
    return { primary, local };
  })().catch((error: any) => {
    if (signal.cancelled) return null;
    console.error("Diarization failed", error);
    warnings.push("声纹模型没有完成说话人区分，已保留可用转写，可在会后手动整理说话人。");
    return null;
  });

  const windows = planSpeechWindows(recording.mixed, recording.sampleRate || 16000);
  if (!windows.length) {
    diarClient.destroy();
    asrClient.destroy();
    throw new Error("没有检测到清晰的人声。请检查麦克风和系统声音是否录入。");
  }

  const allWords: any[] = [];
  try {
    for (let i = 0; i < windows.length; i++) {
      abortIfNeeded(signal);
      const win = windows[i];
      const samples = new Float32Array(win.end - win.start);
      for (let j = win.start; j < win.end; j++) samples[j - win.start] = (recording.mixed[j] || 0) / 32768;
      report("transcribe", 0.22 + (i / windows.length) * 0.44, "识别第 " + (i + 1) + " / " + windows.length + " 段");
      const result = await asrClient.transcribe(samples, win.start / (recording.sampleRate || 16000), language, (p) => {
        asrProgress = p;
      });
      allWords.push(...result.words);
      report("transcribe", 0.22 + ((i + 1) / windows.length) * 0.44, "识别第 " + (i + 1) + " / " + windows.length + " 段");
    }
  } catch (error) {
    diarClient.destroy();
    throw error;
  } finally {
    asrClient.destroy();
  }

  const diarGroup = await diarizePromise;
  const diarResult = diarGroup?.primary ?? null;
  const localDiarResult = diarGroup?.local ?? null;
  abortIfNeeded(signal);
  const words = filterAndCleanWords(allWords);
  if (!words.length) {
    diarClient.destroy();
    throw new Error("语音识别没有返回文字。可以重试，或导入会议录音后再处理。");
  }

  let speakers: Speaker[] = [];
  let turns: Turn[] = [];
  let teamsLayer: TeamsLayer | undefined;
  const diarizationUsed = !!diarResult;
  const levels = recording.levels.length
    ? recording.levels
    : downsampleLevels(recording.mixed).map((mic, i) => ({ t: i / 20, mic, remote: 0 }));

  if (diarResult) {
    report("diarize", 0.68, roomMode && hasRemote ? "对齐本机与远端说话人" : "正在对齐名字与时间轴");
    if (roomMode && !hasRemote && !recording.imported) {
      const assigned = assignSpeakers({
        words,
        probs: diarResult.probs,
        numFrames: diarResult.numFrames,
        levels,
        mode: "mixed",
        hasRemote: false,
      });
      const localWords = assigned.words.map((word) => ({ ...word, speakerId: word.speakerId ? "local:" + word.speakerId : word.speakerId }));
      const built = buildTurns(localWords, { usedLocal: true, remoteOnly: false });
      speakers = built.speakers;
      turns = built.turns;
    } else if (roomMode && hasRemote && localDiarResult) {
      const assigned = assignRoomSpeakers({
        words,
        remoteProbs: diarResult.probs,
        remoteFrames: diarResult.numFrames,
        localProbs: localDiarResult.probs,
        localFrames: localDiarResult.numFrames,
        levels,
      });
      const built = buildTurns(assigned.words, { usedLocal: true, remoteOnly: false });
      speakers = built.speakers;
      turns = built.turns;
    } else {
      const assigned = assignSpeakers({
        words,
        probs: diarResult.probs,
        numFrames: diarResult.numFrames,
        levels,
        mode: hasRemote ? "remote" : "mixed",
        hasRemote,
      });
      const unique = new Set(assigned.words.map((word) => word.speakerId));
      const micOnlySelf = !hasRemote && !recording.imported && !roomMode && unique.size <= 1;
      const built = buildTurns(
        micOnlySelf ? assigned.words.map((word) => ({ ...word, speakerId: "me" })) : assigned.words,
        { usedLocal: micOnlySelf || assigned.usedLocal, remoteOnly: hasRemote },
      );
      speakers = built.speakers;
      turns = built.turns;
    }
  } else {
    const fallbackWords = words.map((w) => ({ ...w, speakerId: hasRemote ? "s1" : recording.imported ? "s1" : "me" }));
    const built = buildTurns(fallbackWords, { usedLocal: !hasRemote && !recording.imported, remoteOnly: hasRemote });
    turns = built.turns;
    speakers = built.speakers;
    if (turns.length) {
      const only = speakers[0];
      if (only) speakers = [{ ...only, name: recording.imported ? "说话人 1" : hasRemote ? "远端 1" : "我", isLocal: !hasRemote && !recording.imported }];
    }
  }

  if (!turns.length) {
    diarClient.destroy();
    throw new Error("转写内容为空，请重试。");
  }

  if (useOcr && recording.frames.length && !participantNames.length) {
    warnings.push("没有填写参会人姓名，画面姓名辅助已跳过。可导入 Teams 字幕补上。");
  }
  if (useOcr && recording.frames.length && participantNames.length) {
    abortIfNeeded(signal);
    report("teams", 0.7, "读取画面中的 Teams 人名");
    try {
      const ocr = await extractSpeakerTimeline(recording.frames, participantNames, recording.duration, (done, total) => {
        report("teams", 0.7 + (done / Math.max(1, total)) * 0.16, "读取画面字幕 " + done + " / " + total);
      }, signal);
      if (ocr.cues.length) {
        const applied = applyTeamsNames(turns, speakers, makeLooseLookup(ocr.cues), "ocr", (id) => id !== "me" && !id.startsWith("local:"));
        turns = applied.turns;
        speakers = applied.speakers;
        teamsLayer = { ...ocr.layer, applied: applied.applied };
      } else {
        warnings.push("画面里没有认出参会人姓名；说话人仍使用本地声纹结果。");
      }
    } catch (error: any) {
      console.error(error);
      warnings.push("Teams 画面人名读取失败：" + (error?.message || error) + "。可导入 Teams 字幕文件补上。");
    }
  }

  abortIfNeeded(signal);
  report("align", 0.86, "整理句子并校正术语");
  let corrections: Correction[] = [];
  if (glossary.length) {
    const corrected = correctTranscript(turns, glossary);
    turns = corrected.turns;
    corrections = corrected.corrections;
  }

  report("save", 0.94, "整理完成，等待会议分析");
  const summary = {
    overview: "",
    points: [],
    decisions: [],
    actions: [],
    generatedBy: "manual" as const,
  };

  diarClient.destroy();
  abortIfNeeded(signal);
  const meeting: Meeting = {
    id: uid("m_"),
    title: title.trim() || "未命名会议",
    startedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    duration: recording.duration,
    speakers,
    turns,
    summary,
    teamsLayer,
    corrections,
    glossary,
    model: "Whisper large-v3-turbo · 本地 WebGPU",
    imported: recording.imported,
  };
  report("save", 1, "已整理完成");
  return { meeting, warnings, diarizationUsed };
}
