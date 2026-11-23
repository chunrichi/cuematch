export function formatTime(seconds: number, withHours = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  if (withHours || h > 0) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  return d.getMonth() + 1 + "月" + d.getDate() + "日 · " + weekdays[d.getDay()] + " " + time;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDurationHuman(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 1) return "不到 1 分钟";
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} 小时 ${rest} 分钟` : `${h} 小时`;
}

export function uid(prefix = ""): string {
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export const SPEAKER_COLORS = [
  { bg: "#d9f7e9", ink: "#086b4f", solid: "#13a477" },
  { bg: "#e4ecff", ink: "#294ca8", solid: "#4b72e8" },
  { bg: "#ffe9df", ink: "#a7431e", solid: "#ef6b3e" },
  { bg: "#f5e8ff", ink: "#7337a0", solid: "#a15bc9" },
  { bg: "#fff3ce", ink: "#805c05", solid: "#d7a514" },
  { bg: "#e0f4f7", ink: "#176571", solid: "#2a9bae" },
  { bg: "#fde4ea", ink: "#96334b", solid: "#d95874" },
  { bg: "#ecebe5", ink: "#57574d", solid: "#87877a" },
];

export function speakerColor(index: number) {
  return SPEAKER_COLORS[index % SPEAKER_COLORS.length];
}

import type { Speaker } from "../types";

export function displaySpeakerName(speaker?: Speaker | null): string {
  return speaker?.name?.trim() || "未知说话人";
}

export function firstName(name: string): string {
  const n = name.trim();
  if (!n) return "?";
  if (/^[\u4e00-\u9fff]/.test(n)) return n.slice(-2);
  return n.slice(0, 2).toUpperCase();
}

export function isCJK(ch: string): boolean {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
}

export function normalizeSpacing(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, "$1")
    .replace(/([\u3400-\u9fff])\s+(?=[，。！？、；：])/g, "$1")
    .replace(/([，。！？、；：])\s+(?=[\u3400-\u9fff])/g, "$1")
    .trim();
}
