import type { Meeting } from "../types";

export type AgentConfig = {
  endpoint: string;
  model: string;
  apiKey: string;
};

export type AgentProgress = (step: "thinking" | "tool" | "writing", detail?: string) => void;

export const DEFAULT_ANALYSIS_PROMPT = [
  "你是严谨的中文会议分析 agent。你的任务是基于会议转写，写一份清晰、克制的会议分析。",
  "",
  "你可以使用工具查看转写：先用 get_meeting_info 了解会议，再按需 search_transcript / read_transcript。不要凭空补充会议中未出现的事实、人名、数字或承诺。最终只输出纯文本（可以有小标题和列表），不要输出 JSON，不要解释你使用了哪些工具。",
  "",
  "分析至少包含：",
  "- 会议讨论了什么、得出了什么结论；",
  "- 明确的决定和仍然存在的分歧；",
  "- 后续动作、负责人和时间点（只有原文明确时才写）；",
  "- 风险和未解决问题。",
  "",
  "如果信息不足，直接写“转写中没有足够信息”。",
].join("\n");

function endpointUrl(endpoint: string): string {
  const base = endpoint.trim().replace(/\/+$/, "");
  if (!base) throw new Error("没有配置 Agent endpoint");
  if (base.endsWith("/chat/completions")) return base;
  if (base.endsWith("/v1")) return base + "/chat/completions";
  return base + "/v1/chat/completions";
}

function time(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}

function transcriptLines(meeting: Meeting, start: number, end: number): string {
  const names = new Map(meeting.speakers.map((s) => [s.id, s.name]));
  return meeting.turns
    .slice(start, end)
    .map((turn, i) => start + i + " [" + time(turn.start) + "] " + (names.get(turn.speakerId) || "未知") + "：" + turn.text)
    .join("\n");
}

function executeTool(name: string, args: any, meeting: Meeting): string {
  const names = new Map(meeting.speakers.map((s) => [s.id, s.name]));
  if (name === "get_meeting_info") {
    return JSON.stringify({
      title: meeting.title,
      startedAt: meeting.startedAt,
      durationSeconds: meeting.duration,
      speakers: meeting.speakers.map((s) => s.name),
      turnCount: meeting.turns.length,
    });
  }
  if (name === "list_speakers") {
    return JSON.stringify(meeting.speakers.map((s) => ({ name: s.name, turns: meeting.turns.filter((t) => t.speakerId === s.id).length })));
  }
  if (name === "search_transcript") {
    const query = String(args?.query || "").trim();
    if (!query) return JSON.stringify({ error: "query 不能为空" });
    const limit = Math.min(20, Math.max(1, Number(args?.limit) || 8));
    const hits = meeting.turns
      .map((turn, index) => ({ turn, index }))
      .filter(({ turn }) => turn.text.toLowerCase().includes(query.toLowerCase()))
      .slice(0, limit)
      .map(({ turn, index }) => ({ index, time: time(turn.start), speaker: names.get(turn.speakerId) || "未知", text: turn.text }));
    return JSON.stringify({ query, hits });
  }
  if (name === "read_transcript") {
    const start = Math.max(0, Math.min(meeting.turns.length - 1, Number(args?.start) || 0));
    const end = Math.min(meeting.turns.length, Math.max(start + 1, Number(args?.end) || start + 20));
    return transcriptLines(meeting, start, end);
  }
  return JSON.stringify({ error: "未知工具：" + name });
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_meeting_info",
      description: "获取会议标题、时间、时长、说话人和转写段数等元信息。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "list_speakers",
      description: "列出会议的说话人及各自转写段数。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "search_transcript",
      description: "在会议转写中搜索关键词，返回命中的转写段和全局序号。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "要搜索的中文或英文关键词" },
          limit: { type: "number", description: "最多返回几条，默认 8" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_transcript",
      description: "按全局转写段序号读取一段连续转写，用来完整了解会议。",
      parameters: {
        type: "object",
        properties: {
          start: { type: "number", description: "起始序号，从 0 开始" },
          end: { type: "number", description: "结束序号，不包含" },
        },
        required: ["start", "end"],
      },
    },
  },
] as const;

export async function runMeetingAgent(
  meeting: Meeting,
  prompt: string,
  config: AgentConfig,
  onProgress?: AgentProgress,
): Promise<string> {
  if (!config.endpoint.trim()) throw new Error("请先配置 Agent endpoint");
  if (!config.model.trim()) throw new Error("请先配置模型名称");
  const url = endpointUrl(config.endpoint);
  const names = new Map(meeting.speakers.map((s) => [s.id, s.name]));
  const outline = meeting.turns
    .map((turn, index) => index + " [" + time(turn.start) + "] " + (names.get(turn.speakerId) || "未知") + "：" + turn.text.slice(0, 80))
    .join("\n");
  const system = "你是一个可以调用工具的会议分析 agent。只依据工具返回的会议转写工作。不要编造事实。最终用纯文本回答，不要 JSON。";
  const user = [
    "用户的分析要求：",
    prompt.trim() || DEFAULT_ANALYSIS_PROMPT,
    "",
    "会议元信息：",
    "标题：" + meeting.title,
    "开始时间：" + meeting.startedAt,
    "时长（秒）：" + Math.round(meeting.duration),
    "说话人：" + meeting.speakers.map((s) => s.name).join("、"),
    "转写段数：" + meeting.turns.length,
    "",
    "转写索引（每行只显示开头 80 字，完整内容请调用工具读取）：",
    outline || "（没有转写）",
  ].join("\n");

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey.trim()) headers.Authorization = "Bearer " + config.apiKey.trim();
  const messages: any[] = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  const maxSteps = 8;
  for (let step = 0; step < maxSteps; step++) {
    onProgress?.(step === 0 ? "thinking" : "writing", step === 0 ? "Agent 正在阅读会议" : "Agent 正在整理分析");
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model.trim(),
        messages,
        tools: TOOLS,
        tool_choice: "auto",
        temperature: 0.3,
      }),
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error("Agent API " + response.status + ": " + errorText.slice(0, 300));
    }
    const data = await response.json();
    const choice = data?.choices?.[0]?.message;
    if (!choice) throw new Error("Agent API 没有返回消息");
    const calls = Array.isArray(choice.tool_calls) ? choice.tool_calls : [];
    if (!calls.length) {
      const content = typeof choice.content === "string" ? choice.content.trim() : "";
      if (content) return content;
      throw new Error("Agent API 没有返回文本");
    }
    messages.push(choice);
    for (const call of calls) {
      const name = call?.function?.name || "";
      let args: any = {};
      try { args = JSON.parse(call?.function?.arguments || "{}"); } catch { /* keep empty */ }
      onProgress?.("tool", "Agent 正在查看：" + (name === "read_transcript" ? "转写片段" : name === "search_transcript" ? "搜索结果" : "会议信息"));
      const result = executeTool(name, args, meeting);
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }
  throw new Error("Agent 超过最大工具轮次");
}
