import { pinyin } from "pinyin-pro";
import type { Correction, GlossaryEntry, Turn } from "../types";
import { normalizeSpacing } from "./format";

const CJK = /[\u3400-\u9fff]/;
const LATIN = /[A-Za-z]/;

export function parseGlossaryInput(input: string): { entries: GlossaryEntry[]; error?: string } {
  const entries: GlossaryEntry[] = [];
  const seen = new Set<string>();
  for (const raw of input.split(/[\n,，;；]+/)) {
    const item = raw.trim();
    if (!item) continue;
    const [termPart, aliasesPart] = item.split(/[=|]/);
    const term = termPart.trim();
    if (!term) continue;
    if (seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    const aliases = (aliasesPart || "")
      .split(/[/／]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    entries.push({ term, aliases: aliases.length ? aliases : undefined });
  }
  return { entries: entries.slice(0, 60) };
}

function escapeRegExp(value: string): string {
  let out = value;
  for (const ch of "\\^$.*+?()[]{}|") out = out.split(ch).join("\\" + ch);
  return out;
}

function replaceLatinTerm(text: string, term: string, variants: string[]): { text: string; found: { from: string; to: string }[] } {
  let out = text;
  const found: { from: string; to: string }[] = [];
  const all = [term, ...variants].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const variant of all) {
    const escaped = escapeRegExp(variant);
    const regex = new RegExp("(?<![A-Za-z0-9])" + escaped + "(?![A-Za-z0-9])", "gi");
    out = out.replace(regex, (match) => {
      if (match !== term) found.push({ from: match, to: term });
      return term;
    });
  }
  return { text: out, found };
}

function pinyinKey(value: string): string {
  return pinyin(value, { toneType: "none", type: "array", nonZh: "consecutive" }).join("");
}

function replaceHomophones(
  text: string,
  term: string,
  auto: boolean,
): { text: string; found: { from: string; to: string }[] } {
  if (!auto) return { text, found: [] };
  const chars = Array.from(text);
  const termArray = Array.from(term);
  const termChars = termArray.filter((c) => CJK.test(c));
  const n = termChars.length;
  if (n < 3) return { text, found: [] };
  const target = pinyinKey(term);
  const found: { from: string; to: string }[] = [];
  for (let i = 0; i <= chars.length - n; i++) {
    let candidate = "";
    let ok = true;
    for (let j = 0; j < n; j++) {
      const ch = chars[i + j];
      if (!ch || !CJK.test(ch)) {
        ok = false;
        break;
      }
      candidate += ch;
    }
    if (!ok || candidate === term) continue;
    if (pinyinKey(candidate) !== target) continue;
    const start = i;
    let replacementIndex = 0;
    for (let j = 0; j < n; j++) {
      while (replacementIndex < termArray.length && !CJK.test(termArray[replacementIndex])) replacementIndex++;
      chars[i + j] = termArray[replacementIndex] ?? chars[i + j];
      replacementIndex++;
    }
    found.push({ from: candidate, to: term });
    i += n - 1;
    void start;
  }
  return { text: chars.join(""), found };
}

export function correctTranscript(
  turns: Turn[],
  glossary: GlossaryEntry[],
): { turns: Turn[]; corrections: Correction[] } {
  if (!glossary.length) return { turns, corrections: [] };
  const totals = new Map<string, Correction>();
  const add = (from: string, to: string) => {
    if (!from || from === to) return;
    const entry = totals.get(to + "\u0000" + from) || { from, to, count: 0 };
    entry.count++;
    totals.set(to + "\u0000" + from, entry);
  };
  const next = turns.map((turn) => {
    let text = turn.text;
    for (const entry of glossary) {
      const term = entry.term.trim();
      if (!term) continue;
      if (!LATIN.test(term)) {
        for (const alias of entry.aliases || []) {
          if (!alias) continue;
          const pieces = text.split(alias);
          for (let i = 1; i < pieces.length; i++) add(alias, term);
          text = pieces.join(term);
        }
        const auto = Array.from(term).filter((c) => CJK.test(c)).length >= 3;
        const result = replaceHomophones(text, term, auto);
        for (const pair of result.found) add(pair.from, pair.to);
        text = result.text;
      } else {
        const result = replaceLatinTerm(text, term, entry.aliases || []);
        for (const pair of result.found) add(pair.from, pair.to);
        text = result.text;
      }
    }
    return { ...turn, text: normalizeSpacing(text) };
  });
  return { turns: next, corrections: [...totals.values()].filter((c) => c.count > 0) };
}

export function glossaryTermsText(glossary: GlossaryEntry[]): string {
  return glossary.map((e) => e.term).join("、");
}
