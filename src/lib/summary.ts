import type { GlossaryEntry, Speaker, Summary, Turn } from "../types";

export function speakerNameMap(speakers: Speaker[]): Map<string, string> {
  return new Map(speakers.map((s) => [s.id, s.name]));
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\n+/g, " ")
    .split(/(?<=[。！？!?])\s*/g)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

function meaningful(sentence: string): boolean {
  return !/^(嗯|呃|好的|谢谢|对对对|是的|OK|okay)[。！？!?]?$/.test(sentence.trim());
}

function keywordScore(sentence: string, frequency: Map<string, number>): number {
  let score = 0;
  for (const [word, count] of frequency) {
    if (sentence.includes(word)) score += Math.min(count, 5) * Math.min(3, word.length);
  }
  return score / Math.sqrt(Math.max(8, sentence.length));
}

function wordFrequency(text: string): Map<string, number> {
  const freq = new Map<string, number>();
  const chunks = text.match(/[\u3400-\u9fff]{2,8}|[A-Za-z][A-Za-z0-9.+#-]{2,}/g) || [];
  const stop = new Set(["我们", "你们", "他们", "这个", "那个", "就是", "然后", "因为", "所以", "可以", "需要", "一个", "现在", "今天", "这边", "的话", "什么", "怎么", "还是", "已经", "没有", "不是", "如果", "但是", "而且", "其实"]);
  for (const chunk of chunks) {
    if (stop.has(chunk)) continue;
    for (let n = 2; n <= Math.min(4, chunk.length); n++) {
      for (let i = 0; i + n <= chunk.length; i++) {
        const token = chunk.slice(i, i + n);
        if (stop.has(token)) continue;
        freq.set(token, (freq.get(token) || 0) + 1);
      }
    }
  }
  return freq;
}

function extractDue(sentence: string): string | undefined {
  const patterns = [
    /(下周[一二三四五六日天]?|本周[一二三四五六日天]?|周[一二三四五六日天]|明天|后天|今天|月底|下个月|这周|周末)/,
    /(\d{1,2}月\d{1,2}[日号])/,
    /(\d{1,2}[:：]\d{2})/,
    /(在[^，。；]{1,8}之前)/,
  ];
  for (const re of patterns) {
    const m = sentence.match(re);
    if (m) return m[1];
  }
  return undefined;
}

export function extractiveSummary(turns: Turn[], speakers: Speaker[], title: string, _glossary: GlossaryEntry[] = []): Summary {
  const names = speakerNameMap(speakers);
  const sentences: { text: string; speakerId: string; start: number }[] = [];
  for (const turn of turns) {
    for (const sentence of splitSentences(turn.text)) {
      if (meaningful(sentence) && !/^(大家好|各位好|我们开始|今天由我)/.test(sentence.trim())) {
        sentences.push({ text: sentence, speakerId: turn.speakerId, start: turn.start });
      }
    }
  }
  const full = sentences.map((s) => s.text).join("");
  const freq = wordFrequency(full);
  const scored = sentences
    .map((s, index) => ({ ...s, index, score: keywordScore(s.text, freq) + (index < 3 ? 2 : 0) }))
    .sort((a, b) => b.score - a.score);

  const points: string[] = [];
  for (const item of scored) {
    if (points.length >= 6) break;
    if (points.some((p) => p.includes(item.text) || item.text.includes(p))) continue;
    points.push(item.text);
  }

  const decisionSentences = sentences.filter((s) =>
    /(决定|确定|拍板|结论|同意|敲定|就按|最后定|选择|采用|通过|只支持|先按|范围先|先收到|先定|就这么)/.test(s.text) &&
    !/(如果|假如|要是|可能|待定|再确认|看情况|不一定)/.test(s.text),
  );
  const decisions = [...new Set(decisionSentences.map((s) => s.text))].slice(0, 4);

  const actionSentences = sentences.filter((s) =>
    /(负责|跟进|完成|提交|上线|安排|确认|同步|整理|推进|检查|回到|发给|反馈|准备|更新|落地|验证|测试|回归|跑|做|补|修复|发|改)/.test(s.text) &&
    /(前|之前|下周|本周|周五|周一|明天|后天|月底|请|需要|会|要|尽快|下班前|上午|下午)/.test(s.text) &&
    !/(如果|假如|要是|可能|待定|看情况)/.test(s.text) &&
    !/^(大家好|各位|今天我们从|本次会议|如果|假如)/.test(s.text.trim()),
  );
  const actions = actionSentences.slice(0, 8).map((s) => {
    const explicit = s.text.match(/(?:请|由|让)\s*([\u4e00-\u9fffA-Za-z·]{2,8})\s*(?:负责|来|帮忙|跟进)/);
    let owner = explicit ? explicit[1] : names.get(s.speakerId);
    if (/^我/.test(s.text)) owner = names.get(s.speakerId);
    return {
      task: s.text.replace(/^[，,。\s]+/, "").slice(0, 120),
      owner,
      due: extractDue(s.text),
    };
  });

  const cleanTitle = title.replace(/\s+/g, " ").trim();
  const overview = sentences.length
    ? "本次会议围绕「" + (cleanTitle || "当前议题") + "」展开。" +
      (points[0] ? points[0].replace(/[。！？!?]$/, "") + "。" : "")
    : "本次会议没有产生可用的转写内容。";
  return {
    overview: overview.slice(0, 300),
    points: points.length ? points : ["转写内容较短，暂未提炼出更多要点。"],
    decisions,
    actions,
    generatedBy: "extractive",
  };
}

export function summaryToMarkdown(meetingTitle: string, summary: Summary, speakers: Speaker[], duration: number, date: string, glossary: GlossaryEntry[] = []): string {
  if (!summary.overview) {
    return "# " + meetingTitle + "\n\n> " + date + " · " + Math.max(1, Math.round(duration / 60)) + " 分钟";
  }
  if (summary.generatedBy === "api-agent") {
    return "# " + meetingTitle + "\n\n> " + date + " · " + Math.max(1, Math.round(duration / 60)) + " 分钟 · API Agent" + (summary.model ? " · " + summary.model : "") + "\n\n## 会议分析\n\n" + summary.overview;
  }
  const lines = [
    "# " + meetingTitle,
    "",
    "> " + date + " · " + Math.max(1, Math.round(duration / 60)) + " 分钟 · 本机生成",
    "",
    "## 概述",
    summary.overview || "—",
    "",
    "## 要点",
    ...(summary.points.length ? summary.points.map((p) => "- " + p) : ["- —"]),
    "",
    "## 决定",
    ...(summary.decisions.length ? summary.decisions.map((p) => "- " + p) : ["- 暂无明确决定"]),
    "",
    "## 待办",
  ];
  if (summary.actions.length) {
    for (const a of summary.actions) {
      lines.push("- [ ] " + a.task + (a.owner ? " · " + a.owner : "") + (a.due ? " · " + a.due : ""));
    }
  } else lines.push("- 暂无明确待办");
  if (glossary.length) {
    lines.push("", "## 术语", glossary.map((g) => "「" + g.term + "」").join(" · "));
  }
  lines.push("", "---", "说话人：" + speakers.map((s) => s.name).join("、"));
  return lines.join("\n");
}