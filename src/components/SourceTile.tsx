import type { ReactNode } from "react";
import { Check, ChevronRight, Mic, Monitor, Radio, TriangleAlert } from "lucide-react";
import { MiniWave } from "./Waves";

type Props = {
  kind: "screen" | "mic";
  title: string;
  subtitle: string;
  connected: boolean;
  hasAudio?: boolean;
  busy?: boolean;
  level?: number;
  onClick: () => void;
  onDisconnect?: () => void;
  icon?: ReactNode;
};

export function SourceTile({ kind, title, subtitle, connected, hasAudio = true, busy, level = 0, onClick, onDisconnect }: Props) {
  const Icon = kind === "screen" ? Monitor : Mic;
  return (
    <div className={"source-tile" + (connected ? " is-connected" : "") + (connected && !hasAudio ? " is-silent" : "")}>
      <button type="button" className="source-main" onClick={onClick} disabled={busy}>
        <span className="source-icon">
          <Icon size={21} strokeWidth={1.8} />
        </span>
        <span className="source-copy">
          <span className="source-title">{title}</span>
          <span className="source-subtitle">{subtitle}</span>
        </span>
        <span className="source-action">
          {busy ? (
            <span className="inline-spinner" />
          ) : connected ? (
            hasAudio ? (
              <span className="connected-badge"><Check size={13} /> 已连接</span>
            ) : (
              <span className="warning-badge"><TriangleAlert size={13} /> 无声音</span>
            )
          ) : (
            <span className="connect-action">连接 <ChevronRight size={14} /></span>
          )}
        </span>
      </button>
      {connected && (
        <div className="source-bottom">
          <span className="source-live">
            {kind === "screen" ? <Radio size={13} /> : <MiniWave level={level} color={hasAudio ? "var(--green)" : "var(--muted)"} />}
            {hasAudio ? "实时捕捉中" : "这个共享源没有音频"}
          </span>
          <span className="source-links">
            {onDisconnect && <button type="button" onClick={onDisconnect}>断开</button>}
            <button type="button" onClick={onClick}>{kind === "screen" ? "重新选择" : "切换麦克风"}</button>
          </span>
        </div>
      )}
    </div>
  );
}
