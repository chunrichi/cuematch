import { useEffect, useState } from "react";
import { AlertTriangle, Captions, Check, Cpu, Download, Globe2, Headphones, LockKeyhole, ShieldCheck, Users, Wand2, X } from "lucide-react";
import type { EnvInfo, GlossaryEntry } from "../types";
import { parseGlossaryInput } from "../lib/glossary";
import { DEFAULT_ANALYSIS_PROMPT } from "../lib/agent";

export function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 3200);
    return () => window.clearTimeout(t);
  }, [message, onDone]);
  return (
    <div className="toast" role="status">
      <Check size={15} />
      <span>{message}</span>
    </div>
  );
}

export function ModalShell({ children, onClose, className = "" }: { children: React.ReactNode; onClose: () => void; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={"modal " + className} role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

export function HelpDialog({ env, onClose }: { env: EnvInfo; onClose: () => void }) {
  return (
    <ModalShell onClose={onClose} className="help-modal">
      <div className="modal-head">
        <div>
          <div className="eyebrow eyebrow--small">QUICK GUIDE</div>
          <h2>怎么用它开一场会</h2>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button>
      </div>
      <div className="help-sections">
        <section>
          <div className="help-icon"><Globe2 size={17} /></div>
          <div>
            <h3>电脑声音</h3>
            <p>点「电脑里的声音」后，在浏览器的共享弹窗里选择<strong>整个屏幕</strong>或正在开会的<strong>标签页</strong>，并勾选「分享音频」。至少开麦克风或电脑声音中的一路就可以开始。</p>
            <p className="help-muted">如果选择器里没有声音选项，说明当前共享源不支持系统音频。可以试试共享整个屏幕、在 Chrome 标签页里开 Teams，或导入会后录音。</p>
          </div>
        </section>
        <section>
          <div className="help-icon"><Users size={17} /></div>
          <div>
            <h3>同一房间有多人</h3>
            <p>打开「同一房间还有其他人」后，麦克风不再整路当作你：本机同事会单独做声纹，和远端说话人分开显示。需要在开始前打开。</p>
            <p className="help-muted">一支麦克风对同时说话的分离能力有限；轮流说话效果最好。戴耳机可以减少远端声音从扬声器绕回麦克风。</p>
          </div>
        </section>
        <section>
          <div className="help-icon"><Captions size={17} /></div>
          <div>
            <h3>阶段字幕</h3>
            <p>录音时每 60 秒用本机 Whisper 转写一段，显示在录制页。它只用于过程中查看，停止后仍会用完整音频重新转写并区分说话人。</p>
            <p className="help-muted">阶段字幕会晚几秒到十几秒出现，第一段还要等模型载入；每 10 分钟会整理一份本机阶段要点，并自动写入阶段草稿。需要中途留存时可导出草稿。</p>
          </div>
        </section>
        <section>
          <div className="help-icon"><Headphones size={17} /></div>
          <div>
            <h3>画面姓名辅助</h3>
            <p>在 Teams 里打开实时字幕，然后打开这里的「画面姓名辅助」，框住字幕区域。我们只会截取姓名出现的时刻和区域位置，不用字幕里的文字。</p>
            <p className="help-muted">会后也可以导入 Teams 的 .vtt 字幕，只取姓名与时间轴，把转写交给本地 Whisper。Teams 姓名只会应用到远端说话人。</p>
          </div>
        </section>
        <section>
          <div className="help-icon"><Cpu size={17} /></div>
          <div>
            <h3>本机引擎</h3>
            <div className="env-grid">
              <span>语言模型<strong>Whisper large-v3-turbo</strong></span>
              <span>声纹模型<strong>Nemotron 3 · 最多 8 人</strong></span>
              <span>会议分析<strong>Agent API · 需确认</strong></span>
              <span>声纹实测<strong>52 秒音频 ≈ 1.3 秒</strong></span>
              <span>运行方式<strong>{env.webgpu ? "WebGPU + WASM" : "WASM 降级"}</strong></span>
              <span>跨域隔离<strong>{env.crossOriginIsolated ? "已隔离" : "未启用"}</strong></span>
            </div>
          </div>
        </section>
        <section>
          <div className="help-icon"><ShieldCheck size={17} /></div>
          <div>
            <h3>隐私边界</h3>
            <p>音频、截图和转写只保存在浏览器里。会议分析默认不生成；配置 Agent API 后，只有你确认的那一次会把转写文本发到 endpoint，音频始终不发送。</p>
            <p className="help-muted">录音和转写在本机完成；API Key 只保存在当前标签页。刷新页面会丢失录音，但阶段字幕草稿会保存在本机，可在准备页下载。处理完成后会保存最近一次会议和音频到 IndexedDB。</p>
          </div>
        </section>
        <section>
          <div className="help-icon help-icon--warm"><AlertTriangle size={17} /></div>
          <div>
            <h3>需要保持现实感</h3>
            <p>声纹最多区分 8 位说话人，相似声音可能被合并；同一麦克风里两人同时说话、回声和远场都会降低准确率。自动转写对姓名、数字、重叠发言仍会出错，请在导出前快速核对。</p>
          </div>
        </section>
      </div>
      <div className="modal-actions">
        <button type="button" className="primary-button" onClick={onClose}>知道了</button>
      </div>
    </ModalShell>
  );
}

export function GlossaryDialog({ glossary, corrections, onSave, onClose }: {
  glossary: GlossaryEntry[];
  corrections?: { from: string; to: string; count: number }[];
  onSave: (entries: GlossaryEntry[]) => void;
  onClose: () => void;
}) {
  const initial = glossary.map((g) => g.term + (g.aliases?.length ? " = " + g.aliases.join("/") : "")).join("\n");
  const [text, setText] = useState(initial);
  const parsed = parseGlossaryInput(text);
  return (
    <ModalShell onClose={onClose} className="glossary-modal">
      <div className="modal-head">
        <div>
          <div className="eyebrow eyebrow--small">VOCABULARY</div>
          <h2>术语表</h2>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={17} /></button>
      </div>
      <p className="modal-lede">让「星链计划」不被写成「星联计划」。</p>
      <label className="field-label" htmlFor="glossary-text">正确写法</label>
      <textarea
        id="glossary-text"
        className="glossary-textarea"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={"星链计划 = 星联计划 / 星链计画\nAurora Engine = 极光引擎 / aurora engine\nOKR"}
        rows={5}
      />
      <p className="field-hint">一行一个。用 <code>=</code> 写常见的错法，用 <code>/</code> 分隔多个；中文术语也会自动匹配同音字。</p>
      {parsed.entries.length > 0 && (
        <div className="glossary-preview">
          {parsed.entries.map((entry) => <span key={entry.term}>{entry.term}</span>)}
        </div>
      )}
      {corrections && corrections.length > 0 && (
        <div className="correction-list">
          <div className="correction-list-title"><Wand2 size={14} /> 本场已自动修正</div>
          {corrections.map((c, i) => (
            <div key={i} className="correction-row">
              <span>{c.from === c.to + "?" ? "同音词" : c.from}</span>
              <span className="correction-arrow">→</span>
              <strong>{c.to}</strong>
              <em>{c.count} 次</em>
            </div>
          ))}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>取消</button>
        <button type="button" className="primary-button" onClick={() => onSave(parsed.entries)} disabled={!!parsed.error}>保存术语</button>
      </div>
    </ModalShell>
  );
}

export function AnalysisDialog({
  config,
  prompt,
  running,
  error,
  onClose,
  onConfirm,
  onDownloadTranscript,
}: {
  config: { endpoint: string; model: string; apiKey: string };
  prompt: string;
  running: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (config: { endpoint: string; model: string; apiKey: string }, prompt: string) => void;
  onDownloadTranscript: () => void;
}) {
  const [endpoint, setEndpoint] = useState(config.endpoint);
  const [model, setModel] = useState(config.model);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [value, setValue] = useState(prompt);
  const [confirmed, setConfirmed] = useState(false);
  const canRun = !!(endpoint.trim() && model.trim() && value.trim() && confirmed && !running);
  return (
    <ModalShell onClose={onClose} className="analysis-modal">
      <div className="modal-head">
        <div>
          <div className="eyebrow eyebrow--small">AGENT ANALYSIS</div>
          <h2>会议分析</h2>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={17} /></button>
      </div>
      <div className="analysis-modal-body">
      <p className="modal-lede">分析由浏览器里的 Agent 循环完成。它只会读取本次会议转写，并调用你自己配置的模型 endpoint。</p>
      <div className="analysis-warning">
        <LockKeyhole size={14} />
        <span>音频不会发送。生成时会把当前会议的转写文本发送到下面的 endpoint；每次都需要你确认。API Key 只保存在当前标签页的 sessionStorage。</span>
      </div>
      <div className="analysis-fields">
        <label>
          <span>Agent endpoint</span>
          <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="http://127.0.0.1:11434/v1 或 https://…/v1" />
        </label>
        <label>
          <span>模型</span>
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="例如 qwen2.5:7b / deepseek-chat" />
        </label>
        <label>
          <span>API Key（可选）</span>
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="只保存在本标签页" autoComplete="off" />
        </label>
      </div>
      <div className="analysis-prompt-head">
        <label className="field-label" htmlFor="analysis-prompt">提示词</label>
        <button type="button" className="text-button text-button--muted" onClick={() => setValue(DEFAULT_ANALYSIS_PROMPT)}>恢复默认</button>
      </div>
      <textarea id="analysis-prompt" className="glossary-textarea analysis-prompt" rows={10} value={value} onChange={(e) => setValue(e.target.value)} />
      <p className="field-hint">Agent 会先读取会议索引，再按需调用转写搜索/读取工具；endpoint 需允许浏览器 CORS。最终输出纯文本，不解析 JSON。</p>
      <label className="analysis-confirm">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>我确认将当前会议的转写文本发送到上述 endpoint 生成分析。</span>
      </label>
      {error && <p className="analysis-error">{error}</p>}
      </div>
      <div className="modal-actions analysis-actions">
        <button type="button" className="text-button text-button--muted" onClick={onDownloadTranscript}><Download size={14} /> 先下载转写</button>
        <span className="modal-action-spacer" />
        <button type="button" className="secondary-button" onClick={onClose}>取消</button>
        <button type="button" className="primary-button" disabled={!canRun} onClick={() => onConfirm({ endpoint: endpoint.trim(), model: model.trim(), apiKey: apiKey.trim() }, value.trim())}>
          {running ? <span className="inline-spinner" /> : null}
          {running ? "Agent 分析中…" : "确认发送并生成"}
        </button>
      </div>
    </ModalShell>
  );
}

