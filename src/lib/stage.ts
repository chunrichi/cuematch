import type { LiveCaption, Speaker, StageNote, Turn } from "../types";
import { extractiveSummary } from "./summary";
import { uid } from "./format";

/**
 * Build a local, rule-based checkpoint from the currently visible stage captions.
 * It is deliberately not an "AI summary": long meetings should have cheap,
 * predictable checkpoints even when no summary model is loaded.
 */
export function buildStageNote(captions: LiveCaption[], from: number, to: number): StageNote | null {
  const local = captions.filter((caption) => caption.end > from && caption.start < to && caption.text.trim());
  if (!local.length) return null;
  const names: Record<string, string> = { local: "本机", remote: "远端", mixed: "双方" };
  const speakers: Speaker[] = [...new Set(local.map((c) => c.source))].map((source, i) => ({
    id: source,
    name: names[source] || "说话人",
    color: ["#13a477", "#4b72e8", "#a15bc9"][i % 3],
    isLocal: source === "local",
  }));
  const turns: Turn[] = local.map((caption) => ({
    id: uid("stage_t_"),
    speakerId: caption.source,
    start: caption.start,
    end: caption.end,
    text: caption.text,
  }));
  const base = extractiveSummary(turns, speakers, "阶段整理", []);
  const usable = (value: string) => value && !value.startsWith("转写内容较短");
  const points = base.points.filter(usable).slice(0, 3);
  const decisions = base.decisions.filter(usable).slice(0, 3);
  const actions = base.actions.filter((action) => !action.task.startsWith("转写内容较短")).slice(0, 3);
  if (!points.length && !decisions.length && !actions.length) return null;
  return {
    id: uid("stage_"),
    from,
    to,
    points,
    decisions,
    actions,
  };
}
