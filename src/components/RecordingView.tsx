import { useEffect, useRef } from "react";
import { Captions, Download, Mic, MonitorSpeaker, Pause, Play, Radio, ShieldCheck, Sparkles, Square } from "lucide-react";
import type { CaptionPhase, LiveCaption, StageNote } from "../types";
import { formatTime } from "../lib/format";
import { WaveBars } from "./Waves";

type Props = {
  title: string;
  elapsed: number;
  paused: boolean;
  micLevel: number;
  remoteLevel: number;
  hasMic: boolean;
  hasRemote: boolean;
  displayStream: MediaStream | null;
  visionEnabled: boolean;
  frameCount: number;
  participantCount: number;
  roomMode: boolean;
  liveCaptionsEnabled: boolean;
  liveCaptions: LiveCaption[];
  stageNotes: StageNote[];
  captionPhase: CaptionPhase;
  captionDetail: string;
  captionQueued: number;
  stopping: boolean;
  onTogglePause: () => void;
  onStop: () => void;
};

export function RecordingView(props: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const captionListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = captionListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [props.liveCaptions.length]);

  const exportCaptions = () => {
    if (!props.liveCaptions.length) return;
    const header = "# " + (props.title || "未命名会议") + " · 阶段字幕草稿\n\n";
    const body = props.liveCaptions.map((caption) => {
      const source = caption.source === "local" ? "本机" : caption.source === "remote" ? "远端" : "双方";
      return "- " + formatTime(caption.start, true) + " [" + source + "] " + caption.text;
    }).join("\n");
    const blob = new Blob([header + body + "\n"], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = (props.title || "meeting").replace(/[\\/:*?"<>|]/g, "-") + "-阶段字幕.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = props.displayStream;
    if (props.displayStream) video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [props.displayStream]);

  return (
    <main className="recording-page">
      <div className={"recording-shell" + (props.paused ? " is-paused" : "")}>
        <div className="recording-head">
          <div className="recording-title-wrap">
            <span className="rec-pill">
              <span className="rec-dot" />
              {props.paused ? "已暂停" : "REC"}
            </span>
            <div>
              <div className="eyebrow eyebrow--small">IN SESSION</div>
              <h1>{props.title || "未命名会议"}</h1>
            </div>
          </div>
          <div className="recording-timer" aria-live="polite">
            <span>{formatTime(props.elapsed, true)}</span>
            <small>{props.paused ? "计时已暂停" : "正在记录"}</small>
          </div>
        </div>

        <div className="recording-body">
          <section className="recording-sound">
            <div className="recording-label">
              <span>声音</span>
              <span className="recording-guard"><ShieldCheck size={13} /> 只在本机</span>
            </div>
            <div className={"channel-card" + (props.hasRemote ? "" : " is-muted")}>
              <div className="channel-top">
                <span className="channel-icon"><MonitorSpeaker size={18} /></span>
                <div className="channel-name">
                  <strong>电脑声音</strong>
                  <small>{props.hasRemote ? "对方 · 系统音频" : "未检测到系统声音"}</small>
                </div>
                <span className="channel-status">{props.hasRemote ? "LIVE" : "OFF"}</span>
              </div>
              <WaveBars level={props.hasRemote ? props.remoteLevel : 0.03} bars={44} color="var(--orange)" active={props.hasRemote && !props.paused} />
              <div className="channel-meter"><i style={{ width: Math.min(100, 10 + props.remoteLevel * 600) + "%" }} /></div>
            </div>
            <div className={"channel-card channel-card--mic" + (props.hasMic ? "" : " is-muted")}>
              <div className="channel-top">
                <span className="channel-icon"><Mic size={18} /></span>
                <div className="channel-name">
                  <strong>你的麦克风</strong>
                  <small>{props.hasMic ? (props.roomMode ? "本机 · 可能有多人" : "本机 · 你的声音") : "本次未启用麦克风"}</small>
                </div>
                <span className="channel-status">{props.hasMic ? "LIVE" : "OFF"}</span>
              </div>
              <WaveBars level={props.hasMic ? props.micLevel : 0.03} bars={44} color="var(--green)" active={props.hasMic && !props.paused} />
              <div className="channel-meter"><i style={{ width: props.hasMic ? Math.min(100, 10 + props.micLevel * 600) + "%" : "0%" }} /></div>
            </div>
            <div className="recording-note">
              <Radio size={14} />
              <span>{props.paused ? "已暂停采集。继续后，两路声音会接回同一条时间轴。" : "共享声音停止后，只要还有一路声音，录音就会继续。准备好后点右下角结束记录。"}</span>
            </div>
          </section>

          <aside className="recording-side">
            <div className="screen-preview">
              {props.displayStream ? (
                <video ref={videoRef} muted playsInline autoPlay />
              ) : (
                <div className="screen-placeholder"><MonitorSpeaker size={30} /><span>未共享画面</span></div>
              )}
              <span className="preview-badge">{props.visionEnabled ? "画面采样中" : "画面预览"}</span>
              {props.visionEnabled && (
                <span className="frame-count">{props.frameCount} 帧 · {props.participantCount || 0} 位参会人</span>
              )}
            </div>
            {props.stageNotes.length > 0 && (() => {
              const note = props.stageNotes[props.stageNotes.length - 1];
              return (
                <div className="stage-note-card">
                  <div className="stage-note-head">
                    <span><Sparkles size={13} /> 阶段整理</span>
                    <small>{formatTime(note.from, true)}–{formatTime(note.to, true)}</small>
                  </div>
                  <ul>
                    {(note.points.length ? note.points : note.decisions).slice(0, 2).map((point, i) => <li key={i}>{point}</li>)}
                  </ul>
                  {note.actions.length > 0 && <div className="stage-note-foot">{note.actions.length} 项待办 · 停止后可生成会议分析</div>}
                </div>
              );
            })()}
            <div className="recording-tip">
              <span className="tip-number">01</span>
              <p>
                {props.visionEnabled
                  ? "正在定期截取字幕区域。停止后只提取人名与时间轴，不用它生成文字。"
                  : "不开启画面辅助时，停止后会用声纹区分远端说话人。"}
              </p>
            </div>
            <div className="recording-tip">
              <span className="tip-number">02</span>
              <p>录音不会上传。处理在本机进行；会后分析需你确认。</p>
            </div>
          </aside>
        </div>

        {props.liveCaptionsEnabled && (
          <section className="live-captions" aria-live="polite" aria-label="本机阶段字幕">
            <div className="live-captions-head">
              <div className="live-captions-title">
                <Captions size={15} />
                <strong>阶段字幕</strong>
                <span>本机 · 每 60 秒</span>
              </div>
              <div className="live-captions-actions">
                {props.liveCaptions.length > 0 && (
                  <button type="button" className="live-export" onClick={exportCaptions} title="导出当前阶段字幕">
                    <Download size={12} /> 导出草稿
                  </button>
                )}
                <span className={"live-status live-status--" + props.captionPhase}>
                  {props.captionPhase === "loading" && "载入模型"}
                  {props.captionPhase === "transcribing" && "转写中"}
                  {props.captionPhase === "ready" && (props.captionDetail || "等待第一段")}
                  {props.captionPhase === "error" && "暂不可用"}
                  {(props.captionPhase === "off" || !props.captionPhase) && "已关闭"}
                  {props.captionQueued > 0 && props.captionPhase !== "loading" ? " · " + props.captionQueued + " 段排队" : ""}
                </span>
              </div>
            </div>
            <div className="live-caption-list" ref={captionListRef}>
              {props.liveCaptions.length === 0 ? (
                <div className="live-captions-empty">
                  <span>{props.paused ? "已暂停。继续后，阶段字幕会接着出现。" : "第一段会在约 1 分钟后出现。"}</span>
                  <small>阶段字幕只用本机转写，停止后仍会完整重转并区分说话人。</small>
                </div>
              ) : (
                props.liveCaptions.slice(-60).map((caption) => (
                  <div className="live-caption-line" key={caption.id}>
                    <span className="live-caption-time">{formatTime(caption.start, true)}</span>
                    <span className={"live-caption-source live-caption-source--" + caption.source}>
                      {caption.source === "local" ? "本机" : caption.source === "remote" ? "远端" : "双方"}
                    </span>
                    <p>{caption.text}</p>
                  </div>
                ))
              )}
            </div>
            {props.captionPhase === "error" && props.captionDetail && (
              <p className="live-captions-error">{props.captionDetail}</p>
            )}
          </section>
        )}

        <div className="recording-controls">
          <div className="controls-left">
            <span className="live-dot"><span /></span>
            <span>{props.paused ? "已暂停" : props.hasMic && props.hasRemote ? "双轨录制中" : "单路录制中"}</span>
            <span className="controls-sep">·</span>
            <span>{props.hasMic && props.hasRemote ? "系统声音 + 麦克风" : props.hasRemote ? "仅系统声音" : "仅麦克风"}</span>
          </div>
          <div className="controls-actions">
            <button type="button" className="control-button" onClick={props.onTogglePause}>
              {props.paused ? <Play size={18} /> : <Pause size={18} />}
              {props.paused ? "继续" : "暂停"}
            </button>
            <button type="button" className="stop-button" onClick={props.onStop} disabled={props.stopping}>
              <Square size={16} fill="currentColor" />
              {props.stopping ? "正在收尾…" : "结束记录"}
            </button>
          </div>
        </div>
      </div>
      <div className="recording-footnote">
        <ShieldCheck size={14} />
        <span>会议内容始终保存在这台设备上</span>
        <span className="footnote-mid">停止后会自动转写并整理说话人</span>
      </div>
    </main>
  );
}
