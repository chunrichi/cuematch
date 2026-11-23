import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check, CheckCircle2, ChevronDown, ChevronRight, Copy,
  Download, FileJson, FileText, FileVideo, ListChecks,
  Pause, Play, Plus, RotateCcw, Search, SkipBack, SkipForward, Sparkles,
  Upload, Users, Wand2, X,
} from "lucide-react";
import type { Meeting, Turn } from "../types";
import { formatDate, formatDurationHuman, formatTime, speakerColor } from "../lib/format";
import { copyText, exportJson, exportMarkdown, exportSrt, exportText, exportVtt } from "../lib/export";
import { StaticWave } from "./Waves";

type Props = {
  meeting: Meeting;
  audioUrl: string;
  analysisRunning: boolean;
  onUpdateMeeting: (meeting: Meeting) => void;
  onOpenAnalysis: () => void;
  onImportTeamsFile: (file: File) => void;
  onNewMeeting: () => void;
  onOpenGlossary: () => void;
  onToast: (message: string) => void;
  saving: boolean;
};

type ExportState = boolean;

function useAudioPlayer(url: string) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setTime(audio.currentTime);
    const onMeta = () => setDuration(audio.duration || 0);
    const onEnd = () => setPlaying(false);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("ended", onEnd);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("ended", onEnd);
    };
  }, [url]);
  const play = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.play().then(() => setPlaying(true)).catch(() => undefined);
  };
  const pause = () => {
    audioRef.current?.pause();
    setPlaying(false);
  };
  const toggle = () => (playing ? pause() : play());
  const seek = (t: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration || 0, t));
    setTime(audio.currentTime);
  };
  const changeSpeed = (value: number) => {
    setSpeed(value);
    if (audioRef.current) audioRef.current.playbackRate = value;
  };
  return { audioRef, playing, time, duration, speed, play, pause, toggle, seek, changeSpeed };
}

export function MeetingView(props: Props) {
  const { meeting, audioUrl } = props;
  const [query, setQuery] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState<string>("all");
  const [mobileTab, setMobileTab] = useState<"transcript" | "summary">("transcript");
  const [exportOpen, setExportOpen] = useState<ExportState>(false);
  const [speakerOpen, setSpeakerOpen] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [activeTurn, setActiveTurn] = useState<string | null>(null);
  const teamsFileRef = useRef<HTMLInputElement>(null);
  const turnRefs = useRef<Map<string, HTMLElement>>(new Map());
  const player = useAudioPlayer(audioUrl);
  const names = useMemo(() => new Map(meeting.speakers.map((s) => [s.id, s])), [meeting.speakers]);

  useEffect(() => {
    if (!player.playing) return;
    const t = player.time;
    const turn = meeting.turns.find((t2) => t >= t2.start && t < t2.end);
    if (turn && turn.id !== activeTurn) {
      setActiveTurn(turn.id);
      const el = turnRefs.current.get(turn.id);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [player.time, player.playing, meeting.turns, activeTurn]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".export-wrap")) setExportOpen(false);
    };
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, []);

  useEffect(() => {
    document.body.classList.add("has-player");
    return () => document.body.classList.remove("has-player");
  }, []);

  const filteredTurns = meeting.turns.filter((turn) => {
    if (speakerFilter !== "all" && turn.speakerId !== speakerFilter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      const speaker = (names.get(turn.speakerId)?.name || "").toLowerCase();
      if (!turn.text.toLowerCase().includes(q) && !speaker.includes(q)) return false;
    }
    return true;
  });

  const updateTurnText = (id: string, text: string) => {
    const turns = meeting.turns.map((turn) => (turn.id === id ? { ...turn, text, edited: true } : turn));
    props.onUpdateMeeting({ ...meeting, turns });
  };

  const updateTurnSpeaker = (id: string, speakerId: string) => {
    const turns = meeting.turns.map((turn) => (turn.id === id ? { ...turn, speakerId } : turn));
    const used = new Set(turns.map((t) => t.speakerId));
    props.onUpdateMeeting({ ...meeting, turns, speakers: meeting.speakers.filter((s) => used.has(s.id)) });
  };

  const seekTurn = (turn: Turn) => {
    player.seek(Math.max(0, turn.start - 0.1));
    player.play();
  };

  const playAll = () => player.toggle();

  const copySummary = async () => {
    const ok = await copyText(meeting.summary.overview);
    setSummaryCopied(ok);
    props.onToast(ok ? "分析已复制" : "复制失败，请检查浏览器权限");
    window.setTimeout(() => setSummaryCopied(false), 1800);
  };

  return (
    <main className="meeting-page">
      <div className="meeting-head">
        <div className="meeting-heading">
          <div className="meeting-title-row">
            <input
              className="meeting-title-input"
              value={meeting.title}
              onChange={(e) => props.onUpdateMeeting({ ...meeting, title: e.target.value })}
              aria-label="会议标题"
            />
            <span className="save-dot">{props.saving ? "保存中" : "已存本机"}</span>
          </div>
          <div className="meeting-meta">
            <span>{formatDate(meeting.startedAt)}</span>
            <span className="dot-sep">·</span>
            <span>{formatDurationHuman(meeting.duration)}</span>
            <span className="dot-sep">·</span>
            <span>{meeting.speakers.length} 位说话人</span>
            {meeting.imported && <><span className="dot-sep">·</span><span>导入录音</span></>}
          </div>
        </div>
        <div className="meeting-actions">
          {meeting.teamsLayer && (
            <span className="layer-chip" title={"基于 Teams 姓名与时间轴校正了 " + meeting.teamsLayer.applied + " 段"}>
              <Check size={13} /> Teams 姓名层
            </span>
          )}
          <div className="export-wrap">
            <button type="button" className="secondary-button" onClick={() => setExportOpen((v) => !v)}>
              <Download size={16} /> 导出 <ChevronDown size={14} />
            </button>
            {exportOpen && (
              <div className="export-menu">
                <button type="button" onClick={() => { exportMarkdown(meeting); setExportOpen(false); }}><FileText size={16} /><span><b>Markdown</b><small>分析 + 完整转写</small></span></button>
                <button type="button" onClick={() => { exportText(meeting); setExportOpen(false); }}><FileText size={16} /><span><b>纯文本</b><small>适合粘贴到群里</small></span></button>
                <button type="button" onClick={() => { exportVtt(meeting); setExportOpen(false); }}><FileVideo size={16} /><span><b>WebVTT</b><small>带说话人字幕</small></span></button>
                <button type="button" onClick={() => { exportSrt(meeting); setExportOpen(false); }}><FileVideo size={16} /><span><b>SRT</b><small>视频字幕</small></span></button>
                <button type="button" onClick={() => { exportJson(meeting); setExportOpen(false); }}><FileJson size={16} /><span><b>JSON</b><small>原始结构化数据</small></span></button>
              </div>
            )}
          </div>
          <button type="button" className="primary-button primary-button--small" onClick={props.onNewMeeting}><Plus size={16} /> 新会议</button>
        </div>
      </div>

      <div className="mobile-tabs">
        <button type="button" className={mobileTab === "transcript" ? "is-active" : ""} onClick={() => setMobileTab("transcript")}><ListChecks size={15} /> 转写</button>
        <button type="button" className={mobileTab === "summary" ? "is-active" : ""} onClick={() => setMobileTab("summary")}><Sparkles size={15} /> 分析</button>
      </div>

      <div className="meeting-grid">
        <section className={"transcript-panel" + (mobileTab === "transcript" ? " mobile-visible" : "")}>
          <div className="panel-toolbar">
            <div className="toolbar-title">
              <h2>对话</h2>
              <span>{meeting.turns.length} 段</span>
              {meeting.corrections.length > 0 && (
                <button type="button" className="correction-chip" onClick={props.onOpenGlossary} title={meeting.corrections.map((c) => c.from + " → " + c.to).join("\n")}>
                  <Wand2 size={13} /> 术语已校正 {meeting.corrections.reduce((n, c) => n + c.count, 0)} 处
                </button>
              )}
            </div>
            <div className="toolbar-actions">
              <label className="search-box">
                <Search size={15} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索对话" />
                {query && <button type="button" onClick={() => setQuery("")} aria-label="清除搜索"><X size={13} /></button>}
              </label>
              <button type="button" className="tool-button" onClick={() => teamsFileRef.current?.click()}>
                <Upload size={15} /> {meeting.teamsLayer ? "更新 Teams 字幕" : "导入 Teams 字幕"}
              </button>
              <button type="button" className="tool-button" onClick={() => setSpeakerOpen(true)}>
                <Users size={15} /> 说话人
              </button>
              <input
                ref={teamsFileRef}
                hidden
                type="file"
                accept=".vtt,.txt,text/vtt,text/plain"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) props.onImportTeamsFile(file);
                  e.currentTarget.value = "";
                }}
              />
            </div>
          </div>

          <div className="speaker-filter">
            <button type="button" className={speakerFilter === "all" ? "is-active" : ""} onClick={() => setSpeakerFilter("all")}>全部</button>
            {meeting.speakers.map((speaker) => (
              <button
                type="button"
                key={speaker.id}
                className={speakerFilter === speaker.id ? "is-active" : ""}
                onClick={() => setSpeakerFilter(speaker.id)}
                style={{ ["--chip-color" as any]: speaker.color }}
              >
                <i style={{ background: speaker.color }} />
                {speaker.name}
              </button>
            ))}
          </div>

          {meeting.teamsLayer && (
            <div className="teams-layer-note">
              <CheckCircle2 size={14} />
              <span>
                {(meeting.teamsLayer.source === "ocr" ? "画面人名层" : "Teams 姓名层") + "已应用 " + meeting.teamsLayer.applied + " 段，姓名与时间来自 Teams，文字来自本机识别。"}
              </span>
              <button type="button" className="inline-link" onClick={() => teamsFileRef.current?.click()}>核对或替换</button>
            </div>
          )}

          <div className="turns">
            {filteredTurns.map((turn) => {
              const speaker = names.get(turn.speakerId);
              const color = speaker ? speakerColor(meeting.speakers.findIndex((s) => s.id === speaker.id)).bg : "#eee";
              const active = activeTurn === turn.id;
              return (
                <article
                  key={turn.id}
                  ref={(el) => { if (el) turnRefs.current.set(turn.id, el); else turnRefs.current.delete(turn.id); }}
                  className={"turn" + (active ? " is-active" : "")}
                >
                  <div className="turn-avatar" style={{ background: color, color: speaker?.color || "var(--ink)" }}>
                    {initials(speaker?.name || "?")}
                  </div>
                  <div className="turn-main">
                    <div className="turn-meta">
                      <button type="button" className="turn-speaker" onClick={() => setSpeakerOpen(true)}>
                        {speaker?.name || "未知说话人"}
                      </button>
                      <button type="button" className="turn-time" onClick={() => seekTurn(turn)} title="从这句开始播放">
                        <Play size={10} fill="currentColor" /> {formatTime(turn.start)}
                      </button>
                      {turn.edited && <span className="edited-marker">已改</span>}
                      <div className="turn-quick-actions">
                        <select
                          className="turn-speaker-select"
                          value={turn.speakerId}
                          aria-label="修改这句的说话人"
                          onChange={(e) => updateTurnSpeaker(turn.id, e.target.value)}
                        >
                          {meeting.speakers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                        <button type="button" onClick={() => seekTurn(turn)} aria-label="播放这一句"><Play size={13} /></button>
                      </div>
                    </div>
                    <textarea
                      className="turn-text"
                      value={turn.text}
                      rows={1}
                      onChange={(e) => updateTurnText(turn.id, e.target.value)}
                      onFocus={() => setActiveTurn(turn.id)}
                    />
                  </div>
                </article>
              );
            })}
            {!filteredTurns.length && (
              <div className="empty-transcript">
                <Search size={22} />
                <p>没有找到匹配的句子</p>
                <button type="button" className="text-button" onClick={() => { setQuery(""); setSpeakerFilter("all"); }}>清除筛选</button>
              </div>
            )}
          </div>

          <div className="player-dock">
            <audio ref={player.audioRef} src={audioUrl} preload="metadata" />
            <button type="button" className="player-play" onClick={playAll} aria-label={player.playing ? "暂停" : "播放"}>
              {player.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <button type="button" className="player-skip" onClick={() => player.seek(player.time - 5)} aria-label="后退五秒"><SkipBack size={15} /></button>
            <span className="player-time">{formatTime(player.time)}</span>
            <button type="button" className="player-wave-button" onClick={(e) => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / rect.width;
              player.seek(ratio * (player.duration || meeting.duration));
            }}>
              <StaticWave values={meeting.waveform || []} progress={player.duration ? player.time / player.duration : 0} bars={96} />
            </button>
            <span className="player-time player-time--muted">{formatTime(player.duration || meeting.duration)}</span>
            <button type="button" className="player-skip" onClick={() => player.seek(player.time + 5)} aria-label="前进五秒"><SkipForward size={15} /></button>
            <select className="speed-select" value={player.speed} onChange={(e) => player.changeSpeed(Number(e.target.value))} aria-label="播放速度">
              <option value="0.8">0.8×</option>
              <option value="1">1×</option>
              <option value="1.2">1.2×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </select>
          </div>
        </section>

        <aside className={"summary-panel" + (mobileTab === "summary" ? " mobile-visible" : "")}>
          <div className="summary-card">
            <div className="summary-head">
              <div className="summary-heading">
                <span className="summary-icon"><Sparkles size={18} /></span>
                <div>
                  <h2>会议分析</h2>
                  <span className="summary-badge">{meeting.summary.generatedBy === "api-agent" ? "API · Agent" : "未生成"}</span>
                </div>
              </div>
              <div className="summary-actions">
                {meeting.summary.overview && (
                  <button type="button" className={"icon-button" + (summaryCopied ? " is-success" : "")} onClick={copySummary} aria-label="复制分析">
                    {summaryCopied ? <Check size={16} /> : <Copy size={16} />}
                  </button>
                )}
                <button type="button" className="icon-button" onClick={props.onOpenAnalysis} disabled={props.analysisRunning} aria-label="配置 Agent 分析">
                  {props.analysisRunning ? <span className="inline-spinner" /> : <RotateCcw size={16} />}
                </button>
              </div>
            </div>

            {meeting.summary.overview ? (
              <div className="analysis-text">{meeting.summary.overview}</div>
            ) : (
              <div className="analysis-empty">
                <p>默认不自动生成会议分析。</p>
                <p>可以下载完整转写，交给其他工具总结；也可以配置 Agent API 后手动生成。</p>
              </div>
            )}

            <div className="analysis-cta">
              <button type="button" className="regen-button" onClick={props.onOpenAnalysis} disabled={props.analysisRunning}>
                {props.analysisRunning ? <span className="inline-spinner" /> : <Sparkles size={15} />}
                {props.analysisRunning ? "Agent 正在分析…" : meeting.summary.overview ? "重新分析" : "配置并生成分析"}
              </button>
              <button type="button" className="secondary-button analysis-download" onClick={() => exportText(meeting)}>
                <Download size={14} /> 下载转写
              </button>
            </div>

            {meeting.corrections.length > 0 && (
              <button type="button" className="correction-summary" onClick={props.onOpenGlossary}>
                <Wand2 size={13} /> 已自动校正 {meeting.corrections.reduce((n, c) => n + c.count, 0)} 处术语
                <ChevronRight size={13} />
              </button>
            )}

            <div className="summary-foot">
              <span>{meeting.summary.generatedBy === "api-agent" ? "API Agent" : "默认本机"}</span>
              <span>·</span>
              <span>{meeting.summary.generatedBy === "api-agent" ? "转写已发送到配置的 endpoint" : "音频与转写不会发送"}</span>
            </div>
          </div>


          <div className="speaker-list-card">
            <div className="speaker-list-head">
              <h3>说话人</h3>
              <button type="button" className="text-button" onClick={() => setSpeakerOpen(true)}>管理</button>
            </div>
            <div className="speaker-list">
              {meeting.speakers.map((speaker) => (
                <div className="speaker-row" key={speaker.id}>
                  <span className="speaker-dot" style={{ background: speaker.color }} />
                  <span className="speaker-name">{speaker.name}</span>
                  <span className="speaker-count">{meeting.turns.filter((t) => t.speakerId === speaker.id).length} 段</span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {speakerOpen && (
        <SpeakerManager meeting={meeting} onClose={() => setSpeakerOpen(false)} onUpdate={props.onUpdateMeeting} onToast={props.onToast} />
      )}
    </main>
  );
}

function initials(name: string) {
  const n = name.trim();
  if (!n) return "?";
  if (/^[\u4e00-\u9fff]/.test(n)) return n.slice(-1);
  return n.slice(0, 2).toUpperCase();
}



function SpeakerManager({ meeting, onClose, onUpdate, onToast }: { meeting: Meeting; onClose: () => void; onUpdate: (m: Meeting) => void; onToast: (s: string) => void }) {
  const [names, setNames] = useState<Record<string, string>>(Object.fromEntries(meeting.speakers.map((s) => [s.id, s.name])));
  const [mergeFrom, setMergeFrom] = useState<string>("");
  const [mergeTo, setMergeTo] = useState<string>("");

  const save = () => {
    const newNameById = new Map(meeting.speakers.map((s) => [s.id, (names[s.id] || "").trim() || s.name]));
    let speakers = meeting.speakers.map((s) => ({ ...s, name: newNameById.get(s.id) || s.name }));
    let turns = meeting.turns;
    const renameMap = new Map(meeting.speakers.map((s) => [s.name, newNameById.get(s.id) || s.name]));
    if (mergeFrom && mergeTo && mergeFrom !== mergeTo) {
      turns = turns.map((t) => (t.speakerId === mergeFrom ? { ...t, speakerId: mergeTo } : t));
      const sourceName = meeting.speakers.find((s) => s.id === mergeFrom)?.name;
      const targetName = newNameById.get(mergeTo);
      if (sourceName && targetName) renameMap.set(sourceName, targetName);
      speakers = speakers.filter((s) => s.id !== mergeFrom);
      onToast("说话人已合并");
    } else {
      onToast("说话人已更新");
    }
    const used = new Set(turns.map((t) => t.speakerId));
    const finalSpeakers = speakers.filter((s) => used.has(s.id));
    const validNames = new Set(finalSpeakers.map((s) => s.name));
    const summary = {
      ...meeting.summary,
      actions: meeting.summary.actions.map((action) => {
        if (!action.owner) return action;
        const mapped = renameMap.get(action.owner) || action.owner;
        return { ...action, owner: validNames.has(mapped) ? mapped : undefined };
      }),
    };
    onUpdate({ ...meeting, speakers: finalSpeakers, turns, summary });
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal speaker-modal" role="dialog" aria-modal="true" aria-label="管理说话人">
        <div className="modal-head">
          <div><div className="eyebrow eyebrow--small">VOICE & NAME</div><h2>管理说话人</h2></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={17} /></button>
        </div>
        <p className="modal-lede">声音只是线索，最后的名字由你确认。</p>
        <div className="speaker-edit-list">
          {meeting.speakers.map((speaker) => (
            <div className="speaker-edit-row" key={speaker.id}>
              <span className="speaker-dot speaker-dot--large" style={{ background: speaker.color }} />
              <input value={names[speaker.id] || ""} onChange={(e) => setNames({ ...names, [speaker.id]: e.target.value })} />
              <span className="speaker-edit-count">{meeting.turns.filter((t) => t.speakerId === speaker.id).length} 段</span>
            </div>
          ))}
        </div>
        <div className="merge-box">
          <span>合并说话人</span>
          <div>
            <select value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)}>
              <option value="">不合并</option>
              {meeting.speakers.map((s) => <option key={s.id} value={s.id}>{names[s.id] || s.name}</option>)}
            </select>
            <span className="merge-arrow">→</span>
            <select value={mergeTo} onChange={(e) => setMergeTo(e.target.value)} disabled={!mergeFrom}>
              <option value="">选择目标</option>
              {meeting.speakers.filter((s) => s.id !== mergeFrom).map((s) => <option key={s.id} value={s.id}>{names[s.id] || s.name}</option>)}
            </select>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>取消</button>
          <button type="button" className="primary-button" onClick={save}>保存</button>
        </div>
      </div>
    </div>
  );
}