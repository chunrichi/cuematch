import { useRef } from "react";
import {
  ArrowRight, AudioLines, Captions, CircleCheck, FileAudio, FileText, HelpCircle, LockKeyhole,
  MonitorSpeaker, ShieldCheck, Sparkles, Upload, Users, Wand2,
} from "lucide-react";
import type { ClipCrop, EnvInfo } from "../types";
import { CropEditor } from "./CropEditor";
import { SourceTile } from "./SourceTile";
import { Logo } from "./Logo";

type Props = {
  title: string;
  onTitleChange: (title: string) => void;
  micStream: MediaStream | null;
  displayStream: MediaStream | null;
  micLevel: number;
  busySource: "mic" | "screen" | null;
  screenError: string;
  micError: string;
  onConnectMic: () => void;
  onConnectScreen: () => void;
  onDisconnectMic: () => void;
  onDisconnectScreen: () => void;
  enableVision: boolean;
  onEnableVision: (value: boolean) => void;
  roomMode: boolean;
  onRoomModeChange: (value: boolean) => void;
  liveCaptionsEnabled: boolean;
  onLiveCaptionsChange: (value: boolean) => void;
  crop: ClipCrop;
  onCropChange: (crop: ClipCrop) => void;
  participants: string;
  onParticipantsChange: (value: string) => void;
  glossaryTerms: string[];
  onOpenGlossary: () => void;
  language: string;
  onLanguageChange: (value: string) => void;
  onStart: () => void;
  starting: boolean;
  env: EnvInfo;
  lastSavedLabel: string | null;
  onRestoreLast: () => void;
  lastDraftLabel: string | null;
  onDownloadDraft: () => void;
  onImportFile: (file: File) => void;
  onOpenHelp: () => void;
};

export function SetupView(props: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const screenAudio = !!props.displayStream?.getAudioTracks().length;
  const canStart = (!!props.micStream || screenAudio) && !props.starting;
  const participantCount = props.participants.split(/[,，、;；\n]/).map((p) => p.trim()).filter(Boolean).length;

  return (
    <main className="setup-page">
      <div className="hero-grid">
        <section className="hero-copy rise-in">
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            本地优先的会议记录
          </div>
          <h1>
            把会议，
            <br />
            留在<span className="hero-em">本机。</span>
          </h1>
          <p className="hero-lede">
            两路声音一起录，或只开麦克风 / 系统声音。
            转写和说话人在本机；会议分析按需交给你的 Agent。
          </p>
          <div className="hero-traits">
            <span><AudioLines size={15} /> 双轨录音</span>
            <span><Users size={15} /> 多人说话</span>
            <span><Wand2 size={15} /> 本机拆解</span>
          </div>
          <ol className="hero-steps">
            <li>
              <span>01</span>
              <div>
                <strong>连接声音</strong>
                <p>至少开一路：麦克风或电脑声音。</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>停止后自动整理</strong>
                <p>本地转写，按声音分出说话人。</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>带回一份可用的记录</strong>
                <p>校对术语，改名，导出。</p>
              </div>
            </li>
          </ol>
          <div className="hero-privacy">
            <ShieldCheck size={17} />
            <span>默认不上传；分析需你确认</span>
            {props.env.webgpu ? <span className="local-ready"><CircleCheck size={13} /> 本机推理就绪</span> : <span className="local-warn">WebGPU 不可用</span>}
          </div>
        </section>

        <section className="setup-card rise-in rise-in--delay">
          <div className="card-topline">
            <div>
              <div className="eyebrow eyebrow--small">NEW SESSION</div>
              <h2>准备开会</h2>
            </div>
            <button type="button" className="icon-button quiet" onClick={props.onOpenHelp} aria-label="使用说明">
              <HelpCircle size={19} />
            </button>
          </div>

          <label className="field-label" htmlFor="meeting-title">会议名称</label>
          <input
            id="meeting-title"
            className="title-input"
            value={props.title}
            onChange={(e) => props.onTitleChange(e.target.value)}
            placeholder="例如：星链计划 · 周三评审"
            autoComplete="off"
            maxLength={80}
          />

          <div className="section-label">
            <span>声音来源</span>
          </div>
          <div className="source-stack">
            <SourceTile
              kind="screen"
              title="电脑里的声音"
              subtitle="共享屏幕或标签页，带上对方的声音"
              connected={!!props.displayStream}
              hasAudio={screenAudio}
              busy={props.busySource === "screen"}
              onClick={props.onConnectScreen}
              onDisconnect={props.onDisconnectScreen}
            />
            <SourceTile
              kind="mic"
              title="你的麦克风"
              subtitle={props.roomMode ? "本机声音；多人会分别识别" : "录下你的声音，用于区分「我」"}
              connected={!!props.micStream}
              level={props.micLevel}
              busy={props.busySource === "mic"}
              onClick={props.onConnectMic}
              onDisconnect={props.onDisconnectMic}
            />
          </div>
          {props.screenError && <div className="inline-alert"><MonitorSpeaker size={15} /> {props.screenError}</div>}
          {props.micError && <div className="inline-alert"><MonitorSpeaker size={15} /> {props.micError}</div>}
          {props.displayStream && !screenAudio && (
            <div className="inline-alert inline-alert--warm">
              <MonitorSpeaker size={15} />
              <span>这个共享源没有声音。请选择整个屏幕或标签页，并勾选「分享音频」。<button type="button" className="inline-link" onClick={props.onOpenHelp}>查看办法</button></span>
            </div>
          )}

          <div className="vision-toggle-row">
            <div className="vision-copy">
              <span className="vision-icon vision-icon--local"><Users size={17} /></span>
              <div>
                <strong>同一房间还有其他人</strong>
                <p>麦克风里的同事会单独区分，不再都算作「我」</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="同一房间还有其他人"
              aria-checked={props.roomMode}
              className={"switch" + (props.roomMode ? " is-on" : "")}
              onClick={() => props.onRoomModeChange(!props.roomMode)}
              disabled={!props.micStream}
            >
              <span />
            </button>
          </div>

          <div className="vision-toggle-row">
            <div className="vision-copy">
              <span className="vision-icon vision-icon--captions"><Captions size={17} /></span>
              <div>
                <strong>阶段字幕</strong>
                <p>每 60 秒在本机转写一段，先看见会议内容</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="阶段字幕"
              aria-checked={props.liveCaptionsEnabled}
              className={"switch" + (props.liveCaptionsEnabled ? " is-on" : "")}
              onClick={() => props.onLiveCaptionsChange(!props.liveCaptionsEnabled)}
              disabled={!props.env.webgpu}
            >
              <span />
            </button>
          </div>

          <div className="vision-toggle-row">
            <div className="vision-copy">
              <span className="vision-icon"><Sparkles size={17} /></span>
              <div>
                <strong>画面姓名辅助</strong>
                <p>从 Teams 字幕里只取人名和时间轴</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="画面姓名辅助"
              aria-checked={props.enableVision}
              className={"switch" + (props.enableVision ? " is-on" : "")}
              onClick={() => props.onEnableVision(!props.enableVision)}
              disabled={!props.displayStream}
            >
              <span />
            </button>
          </div>
          {props.enableVision && (
            <div className="vision-panel">
              <CropEditor stream={props.displayStream} crop={props.crop} onChange={props.onCropChange} />
              <label className="field-label field-label--compact" htmlFor="participants">参会人姓名</label>
              <div className="input-with-icon">
                <Users size={15} />
                <input
                  id="participants"
                  value={props.participants}
                  onChange={(e) => props.onParticipantsChange(e.target.value)}
                  placeholder="我，张三，李四"
                />
                {participantCount > 0 && <span className="input-count">{participantCount} 人</span>}
              </div>
              <p className="field-hint">名字越准确，画面识别越可靠。文字仍由本地模型重新转写。</p>
            </div>
          )}

          <div className="setup-meta-row">
            <button type="button" className="meta-action" onClick={props.onOpenGlossary}>
              <Wand2 size={15} />
              {props.glossaryTerms.length ? <span>术语表 <b>{props.glossaryTerms.length}</b></span> : <span>添加术语表</span>}
              <ArrowRight size={13} />
            </button>
            <label className="select-wrap">
              <span>语言</span>
              <select value={props.language} onChange={(e) => props.onLanguageChange(e.target.value)}>
                <option value="zh">中文</option>
                <option value="auto">自动</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <button type="button" className="start-button" onClick={props.onStart} disabled={!canStart}>
            {props.starting ? <span className="inline-spinner inline-spinner--dark" /> : <span className="start-dot" />}
            <span>{props.starting ? "正在准备…" : "开始记录"}</span>
            {!props.starting && <ArrowRight size={18} />}
          </button>
          <div className="start-foot">
            <span><LockKeyhole size={12} /> 数据只留在这台电脑</span>
            {!props.micStream && !screenAudio && <span className="start-hint">先连接至少一路声音</span>}
            {props.displayStream && !screenAudio && props.micStream && <span className="start-hint">将只录麦克风</span>}
          </div>

          <div className="import-row">
            <button type="button" className="text-button" onClick={() => fileRef.current?.click()}>
              <Upload size={14} /> 已有录音？导入处理
            </button>
            {props.lastSavedLabel && (
              <button type="button" className="text-button" onClick={props.onRestoreLast}>
                <FileAudio size={14} /> 打开上次会议
              </button>
            )}
            {props.lastDraftLabel && (
              <button type="button" className="text-button" onClick={props.onDownloadDraft} title="下载上次未完成的阶段字幕草稿">
                <FileText size={14} /> 阶段草稿 · {props.lastDraftLabel}
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,video/mp4,video/webm"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) props.onImportFile(file);
                e.currentTarget.value = "";
              }}
            />
          </div>
        </section>
      </div>

      <footer className="setup-footer">
        <span>Chrome / Edge 桌面版效果最佳</span>
        <span className="footer-mid"><Logo compact /> 本地模型约 700 MB，首次处理时载入</span>
        <span>屏幕录制需你主动授权</span>
      </footer>
    </main>
  );
}
