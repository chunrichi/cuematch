import { AlertCircle, Check, CircleStop, LoaderCircle, LockKeyhole, RotateCcw, ShieldCheck } from "lucide-react";
import type { Progress } from "../types";

type Props = {
  title: string;
  progress: Progress;
  error: string | null;
  onRetry: () => void;
  onCancel: () => void;
};

const steps = [
  { key: "models", label: "本地模型", detail: "载入中文语音与声纹" },
  { key: "transcribe", label: "语音转写", detail: "Whisper large-v3-turbo" },
  { key: "diarize", label: "分辨说话人", detail: "最多 8 位，10 毫秒级" },
  { key: "teams", label: "对齐画面人名", detail: "只读取姓名和时间" },
  { key: "align", label: "校正与成稿", detail: "术语、句子、时间轴" },
  { key: "summary", label: "保存会议", detail: "分析等你确认" },
];

const ranges: Record<string, [number, number]> = {
  models: [0, 0.2],
  transcribe: [0.2, 0.68],
  diarize: [0.2, 0.68],
  teams: [0.68, 0.86],
  align: [0.86, 0.9],
  summary: [0.9, 1],
};

function stepState(step: string, _current: string, progress: number): "done" | "active" | "waiting" {
  const range = ranges[step] || [0, 1];
  if (progress >= range[1] || progress >= 0.999) return "done";
  if (progress >= range[0]) return "active";
  return "waiting";
}

export function ProcessingView({ title, progress, error, onRetry, onCancel }: Props) {
  const percent = Math.round(Math.max(0, Math.min(1, progress.progress)) * 100);
  return (
    <main className="processing-page">
      <div className="processing-shell">
        <div className="processing-visual">
          <div className="orbit orbit--one" />
          <div className="orbit orbit--two" />
          <div className="processing-logo">
            {error ? <AlertCircle size={30} /> : <LoaderCircle size={36} className="spin" />}
          </div>
          <span className="processing-local"><ShieldCheck size={13} /> LOCAL</span>
        </div>
        <div className="processing-copy">
          <div className="eyebrow eyebrow--small">{error ? "PAUSED" : "PROCESSING LOCALLY"}</div>
          <h1>{error ? "这次处理被打断了" : "把声音，整理成记录。"}</h1>
          <p className="processing-title">{title || "未命名会议"}</p>
          {error ? (
            <div className="processing-error">
              <p>{error}</p>
              <div className="processing-error-actions">
                <button type="button" className="primary-button" onClick={onRetry}><RotateCcw size={16} /> 再试一次</button>
                <button type="button" className="text-button" onClick={onCancel}>返回准备页</button>
              </div>
            </div>
          ) : (
            <>
              <div className="progress-track"><i style={{ width: percent + "%" }} /></div>
              <div className="progress-meta">
                <span>{progress.detail || "正在准备"}</span>
                <b>{percent}%</b>
              </div>
            </>
          )}
          <div className="processing-steps">
            {steps.map((step, i) => {
              const state = error ? "waiting" : stepState(step.key, progress.step, progress.progress);
              const active = state === "active";
              return (
                <div key={step.key} className={"processing-step is-" + state}>
                  <span className="step-bullet">
                    {state === "done" ? <Check size={14} /> : state === "active" ? <span className="step-pulse" /> : String(i + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <strong>{step.label}</strong>
                    <small>{step.detail}</small>
                  </div>
                  {active && <span className="step-badge">进行中</span>}
                </div>
              );
            })}
          </div>
          <div className="processing-footer">
            <span><LockKeyhole size={13} /> 音频不会离开浏览器</span>
            {!error && <button type="button" className="text-button text-button--muted" onClick={onCancel}><CircleStop size={14} /> 取消处理</button>}
          </div>
        </div>
      </div>
    </main>
  );
}
