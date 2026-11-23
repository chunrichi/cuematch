import type { Meeting, Summary } from "../types";
import { formatTime } from "./format";
import { summaryToMarkdown } from "./summary";

function download(name: string, content: Blob | string, type = "text/plain;charset=utf-8") {
  const blob = typeof content === "string" ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function safeName(title: string) {
  return (title || "会议纪要").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);
}

function speakersById(meeting: Meeting) {
  return new Map(meeting.speakers.map((s) => [s.id, s.name]));
}

export function fullTranscript(meeting: Meeting): string {
  const names = speakersById(meeting);
  return meeting.turns
    .map((t) => {
      const name = names.get(t.speakerId) || "未知";
      return "[" + formatTime(t.start, true) + "] " + name + "\n" + t.text;
    })
    .join("\n\n");
}

export function exportMarkdown(meeting: Meeting) {
  const names = speakersById(meeting);
  const summary = summaryToMarkdown(meeting.title, meeting.summary, meeting.speakers, meeting.duration, meeting.startedAt, meeting.glossary);
  const lines = [summary, "", "## 完整转写", ""];
  for (const turn of meeting.turns) {
    lines.push("**" + (names.get(turn.speakerId) || "未知") + "**  " + formatTime(turn.start, true), "", turn.text, "");
  }
  download(safeName(meeting.title) + ".md", lines.join("\n"), "text/markdown;charset=utf-8");
}

export function exportText(meeting: Meeting) {
  download(safeName(meeting.title) + ".txt", fullTranscript(meeting));
}

export function exportJson(meeting: Meeting) {
  download(safeName(meeting.title) + ".json", JSON.stringify(meeting, null, 2), "application/json;charset=utf-8");
}

type Cue = { start: number; end: number; speaker: string; text: string };

function splitLongTurns(meeting: Meeting): Cue[] {
  const names = speakersById(meeting);
  const cues: Cue[] = [];
  for (const turn of meeting.turns) {
    const name = names.get(turn.speakerId) || "未知";
    const sentences = turn.text.match(/[^。！？!?]+[。！？!?]?/g) || [turn.text];
    const duration = Math.max(0.4, turn.end - turn.start);
    if (turn.text.length <= 42 && duration <= 9) {
      cues.push({ start: turn.start, end: Math.max(turn.start + 1, turn.end), speaker: name, text: turn.text });
      continue;
    }
    let cursor = turn.start;
    const totalChars = sentences.reduce((n, s) => n + s.length, 0) || 1;
    for (const sentence of sentences) {
      const weight = sentence.length / totalChars;
      const end = Math.min(turn.end, cursor + duration * weight);
      cues.push({ start: cursor, end: Math.max(cursor + 0.6, end), speaker: name, text: sentence.trim() });
      cursor = end;
    }
  }
  return cues;
}

function srtTime(seconds: number) {
  const ms = Math.round((seconds % 1) * 1000);
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "," + String(ms).padStart(3, "0");
}

function vttTime(seconds: number) {
  return srtTime(seconds).replace(",", ".");
}

export function exportSrt(meeting: Meeting) {
  const cues = splitLongTurns(meeting);
  const text = cues.map((cue, i) => String(i + 1) + "\n" + srtTime(cue.start) + " --> " + srtTime(cue.end) + "\n" + cue.speaker + "：" + cue.text).join("\n\n");
  download(safeName(meeting.title) + ".srt", text, "application/x-subrip;charset=utf-8");
}

export function exportVtt(meeting: Meeting) {
  const cues = splitLongTurns(meeting);
  const text = "WEBVTT\n\n" + cues.map((cue, i) => String(i + 1) + "\n" + vttTime(cue.start) + " --> " + vttTime(cue.end) + "\n<v " + cue.speaker + ">" + cue.text).join("\n\n");
  download(safeName(meeting.title) + ".vtt", text, "text/vtt;charset=utf-8");
}

export function summaryAsText(summary: Summary, speakers: string[]): string {
  const lines = [summary.overview, ""];
  if (summary.points.length) lines.push("要点", ...summary.points.map((p) => "• " + p), "");
  if (summary.decisions.length) lines.push("决定", ...summary.decisions.map((p) => "• " + p), "");
  if (summary.actions.length) {
    lines.push("待办");
    for (const a of summary.actions) lines.push("☐ " + a.task + (a.owner ? " · " + a.owner : "") + (a.due ? " · " + a.due : ""));
    lines.push("");
  }
  lines.push("说话人：" + speakers.join("、"));
  return lines.join("\n");
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
