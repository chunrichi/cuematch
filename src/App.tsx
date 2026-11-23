import { useCallback, useEffect, useRef, useState } from "react";
import { HelpCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import type { CaptionPhase, ClipCrop, EnvInfo, GlossaryEntry, LevelFrame, LiveCaption, LiveDraft, Meeting, Progress, RecordingResult, StageNote } from "./types";
import { formatTime } from "./lib/format";
import { Logo } from "./components/Logo";
import { SetupView } from "./components/SetupView";
import { RecordingView } from "./components/RecordingView";
import { ProcessingView } from "./components/ProcessingView";
import { MeetingView } from "./components/MeetingView";
import { AnalysisDialog, GlossaryDialog, HelpDialog, Toast } from "./components/Dialogs";
import { MeetingRecorder } from "./lib/recorder";
import { LiveCaptionSession } from "./lib/live-captions";
import { buildStageNote } from "./lib/stage";
import { decodeAudioFile, downsampleLevels, pcm16ToWav, waveformBins } from "./lib/pcm";
import { processRecording } from "./lib/pipeline";
import { applyTeamsNames } from "./lib/align";
import { correctTranscript } from "./lib/glossary";
import { makeLooseLookup, parseTeamsVtt } from "./lib/teams";
import { DEFAULT_ANALYSIS_PROMPT, runMeetingAgent, type AgentConfig } from "./lib/agent";
import { clearLiveDraft, loadLiveDraft, loadSavedSession, saveLiveDraft, saveSession, type SavedSession } from "./lib/db";
import { exportText } from "./lib/export";

type View = "setup" | "recording" | "processing" | "meeting";
type BusySource = "mic" | "screen" | null;

function defaultTitle(): string {
  const d = new Date();
  return d.getMonth() + 1 + "月" + d.getDate() + "日 · 会议";
}

function parseParticipants(value: string): string[] {
  return [...new Set(value.split(/[,，、;；\n]/).map((s) => s.trim()).filter(Boolean))].slice(0, 24);
}

function initialEnv(): EnvInfo {
  const ua = navigator.userAgent;
  return {
    webgpu: "gpu" in navigator,
    crossOriginIsolated: window.crossOriginIsolated,
    cores: navigator.hardwareConcurrency || 0,
    memoryGB: (navigator as any).deviceMemory || undefined,
    chrome: /Chrome|Chromium|Edg\//.test(ua) && !/OPR\//.test(ua),
    safari: /Safari/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua),
    secure: window.isSecureContext,
  };
}

function mediaError(error: any, what: "mic" | "screen"): string {
  const name = error?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError") return what === "screen" ? "没有获得屏幕共享权限。" : "没有获得麦克风权限。";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return what === "screen" ? "没有找到可共享的屏幕。" : "没有找到可用的麦克风。";
  if (name === "NotReadableError") return what === "screen" ? "屏幕正在被其他程序占用。" : "麦克风正在被其他程序占用。";
  if (name === "AbortError") return "已取消选择。";
  return error?.message || "设备连接失败，请重试。";
}

export default function App() {
  const [view, setView] = useState<View>("setup");
  const [title, setTitle] = useState("");
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [displayStream, setDisplayStream] = useState<MediaStream | null>(null);
  const [micError, setMicError] = useState("");
  const [screenError, setScreenError] = useState("");
  const [busySource, setBusySource] = useState<BusySource>(null);
  const [enableVision, setEnableVision] = useState(false);
  const [roomMode, setRoomMode] = useState(() => {
    try { return localStorage.getItem("cuematch.roomMode") === "1"; } catch { return false; }
  });
  const [liveCaptionsEnabled, setLiveCaptionsEnabled] = useState(() => {
    try { return localStorage.getItem("cuematch.liveCaptions") !== "0"; } catch { return true; }
  });
  const [crop, setCrop] = useState<ClipCrop>({ x: 0.13, y: 0.66, w: 0.74, h: 0.27 });
  const [participants, setParticipants] = useState("");
  const [language, setLanguage] = useState("zh");
  const [glossary, setGlossary] = useState<GlossaryEntry[]>([]);
  const [starting, setStarting] = useState(false);
  const [env, setEnv] = useState<EnvInfo>(initialEnv);
  const [micLevel, setMicLevel] = useState(0);
  const [remoteLevel, setRemoteLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [frameCount, setFrameCount] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [liveCaptions, setLiveCaptions] = useState<LiveCaption[]>([]);
  const [captionPhase, setCaptionPhase] = useState<CaptionPhase>("off");
  const [captionDetail, setCaptionDetail] = useState("");
  const [captionQueued, setCaptionQueued] = useState(0);
  const [stageNotes, setStageNotes] = useState<StageNote[]>([]);
  const [lastDraft, setLastDraft] = useState<LiveDraft | null>(null);
  const [recording, setRecording] = useState<RecordingResult | null>(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progress>({ step: "load", progress: 0.02, detail: "准备中" });
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [lastSaved, setLastSaved] = useState<SavedSession | null>(null);
  const [saving, setSaving] = useState(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfig>(() => {
    try {
      const raw = sessionStorage.getItem("cuematch.agentConfig");
      if (raw) return { endpoint: "", model: "", apiKey: "", ...JSON.parse(raw) };
    } catch { /* private mode */ }
    return { endpoint: "", model: "", apiKey: "" };
  });
  const [analysisPrompt, setAnalysisPrompt] = useState(() => {
    try { return localStorage.getItem("cuematch.analysisPrompt") || DEFAULT_ANALYSIS_PROMPT; } catch { return DEFAULT_ANALYSIS_PROMPT; }
  });
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisRunning, setAnalysisRunning] = useState(false);
  const [analysisError, setAnalysisError] = useState("");

  const recorderRef = useRef<MeetingRecorder | null>(null);
  const liveSessionRef = useRef<LiveCaptionSession | null>(null);
  const recordingStartedAtRef = useRef("");
  const draftActiveRef = useRef(false);
  const lastStageBucketRef = useRef(0);
  const pipelineSignal = useRef<{ cancelled: boolean }>({ cancelled: false });
  const lastLevelAt = useRef(0);
  const stopHandlerRef = useRef<() => void>(() => {});
  const currentTitleRef = useRef(title);
  const interimTitleRef = useRef("");
  const stoppingRef = useRef(false);
  const cleanupRef = useRef<() => void>(() => {});
  const audioUrlRef = useRef("");

  useEffect(() => {
    currentTitleRef.current = title;
  }, [title]);
  useEffect(() => {
    try { localStorage.setItem("cuematch.roomMode", roomMode ? "1" : "0"); } catch { /* private mode */ }
  }, [roomMode]);
  useEffect(() => {
    try { localStorage.setItem("cuematch.liveCaptions", liveCaptionsEnabled ? "1" : "0"); } catch { /* private mode */ }
  }, [liveCaptionsEnabled]);
  useEffect(() => {
    audioUrlRef.current = audioUrl;
  }, [audioUrl]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const adapter = (navigator as any).gpu ? await (navigator as any).gpu.requestAdapter() : null;
        if (cancelled) return;
        setEnv((prev) => ({
          ...prev,
          webgpu: !!adapter,
          gpuName: adapter?.info?.description || adapter?.info?.architecture || undefined,
          crossOriginIsolated: window.crossOriginIsolated,
          cores: navigator.hardwareConcurrency || prev.cores,
        }));
      } catch {
        setEnv((prev) => ({ ...prev, webgpu: false }));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    loadSavedSession().then((session) => {
      if (!session) return;
      setLastSaved(session);
    });
    loadLiveDraft().then((draft) => {
      if (draft?.captions?.length) setLastDraft(draft);
    });
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      liveSessionRef.current?.stop();
      stopAllTracks();
      recorderRef.current?.stop().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (view !== "recording" && view !== "processing") return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [view]);

  useEffect(() => {
    if (!meeting || !audioBlob) return;
    setSaving(true);
    const timer = window.setTimeout(async () => {
      const session: SavedSession = { meeting, audio: audioBlob, savedAt: new Date().toISOString() };
      const ok = await saveSession(session);
      setLastSaved(session);
      setSaving(false);
      if (!ok) setToast("本地存储空间不足，当前会议不会被自动保存");
      if (ok) {
        draftActiveRef.current = false;
        setLastDraft(null);
        void clearLiveDraft();
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [meeting, audioBlob]);

  useEffect(() => {
    if (!draftActiveRef.current) return;
    if (!liveCaptions.length && !stageNotes.length) return;
    const timer = window.setTimeout(() => {
      const draft: LiveDraft = {
        title: interimTitleRef.current || title || defaultTitle(),
        startedAt: recordingStartedAtRef.current || new Date().toISOString(),
        captions: liveCaptions,
        stageNotes,
        updatedAt: new Date().toISOString(),
      };
      void saveLiveDraft(draft);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [liveCaptions, stageNotes, title]);

  useEffect(() => {
    if (view !== "recording" || !liveCaptions.length) return;
    const bucket = Math.floor(elapsed / 600);
    if (bucket <= lastStageBucketRef.current) return;
    const from = lastStageBucketRef.current * 600;
    const to = bucket * 600;
    lastStageBucketRef.current = bucket;
    const note = buildStageNote(liveCaptions, from, to);
    if (note) setStageNotes((prev) => [...prev, note].slice(-12));
  }, [elapsed, view, liveCaptions]);

  const showToast = useCallback((message: string) => setToast(message), []);

  function stopAllTracks() {
    micStream?.getTracks().forEach((t) => t.stop());
    displayStream?.getTracks().forEach((t) => t.stop());
  }

  function detachStreams() {
    setMicStream((prev) => {
      prev?.getTracks().forEach((t) => t.stop());
      return null;
    });
    setDisplayStream((prev) => {
      prev?.getTracks().forEach((t) => t.stop());
      return null;
    });
    setMicLevel(0);
    setRemoteLevel(0);
    setPaused(false);
    setElapsed(0);
    setFrameCount(0);
  }

  const connectMic = useCallback(async () => {
    setMicError("");
    setBusySource("mic");
    const previous = micStream;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
        video: false,
      });
      previous?.getTracks().forEach((t) => t.stop());
      setMicStream(stream);
      stream.getAudioTracks()[0]?.addEventListener("ended", () => {
        setMicStream((current) => (current === stream ? null : current));
        showToast("麦克风已断开");
      });
    } catch (error) {
      setMicError(mediaError(error, "mic"));
    } finally {
      setBusySource(null);
    }
  }, [micStream, showToast]);

  const connectScreen = useCallback(async () => {
    setScreenError("");
    setBusySource("screen");
    const previous = displayStream;
    try {
      const stream = await (navigator.mediaDevices as any).getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 10 } },
        audio: true,
        systemAudio: "include",
        windowAudio: "window",
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        monitorTypeSurfaces: "include",
      });
      const hasAudio = stream.getAudioTracks().length > 0;
      previous?.getTracks().forEach((t) => t.stop());
      setDisplayStream(stream);
      if (!hasAudio) {
        setScreenError("这个共享源没有声音；仍可只用麦克风开始。需要系统声音请重新选择带音频的共享源。");
      }
      const videoTrack = stream.getVideoTracks()[0];
      videoTrack?.addEventListener("ended", () => {
        stream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
        setDisplayStream((current) => (current === stream ? null : current));
        showToast("屏幕共享已结束");
      });
    } catch (error) {
      setScreenError(mediaError(error, "screen"));
    } finally {
      setBusySource(null);
    }
  }, [displayStream, showToast]);

  const disconnectMic = useCallback(() => {
    micStream?.getTracks().forEach((t) => t.stop());
    setMicStream(null);
  }, [micStream]);
  const disconnectScreen = useCallback(() => {
    displayStream?.getTracks().forEach((t) => t.stop());
    setDisplayStream(null);
  }, [displayStream]);

  const startRecording = useCallback(async () => {
    if (starting) return;
    const screenHasAudio = !!displayStream?.getAudioTracks().length;
    if (!micStream && !screenHasAudio) {
      setScreenError("先连接麦克风，或共享一个带音频的屏幕。");
      return;
    }
    if (!env.webgpu) {
      showToast("需要 Chrome 或 Edge 的 WebGPU 才能在本机转写。已打开使用说明。");
      setHelpOpen(true);
      return;
    }
    setStarting(true);
    const meetingTitle = (title || "").trim() || defaultTitle();
    interimTitleRef.current = meetingTitle;
    if (!title.trim()) setTitle(meetingTitle);
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    draftActiveRef.current = true;
    recordingStartedAtRef.current = new Date().toISOString();
    lastStageBucketRef.current = 0;
    setStageNotes([]);
    setLiveCaptions([]);
    setLastDraft(null);
    void clearLiveDraft();
    setCaptionQueued(0);
    setCaptionDetail("");
    setCaptionPhase(liveCaptionsEnabled ? "ready" : "off");
    const liveSession = liveCaptionsEnabled
      ? new LiveCaptionSession({
          language,
          onCaption: (caption) => setLiveCaptions((prev) => [...prev, caption].slice(-2000)),
          onStatus: (status) => {
            setCaptionPhase(status.phase);
            setCaptionDetail(status.detail || "");
            setCaptionQueued(status.queued || 0);
          },
        })
      : null;
    liveSessionRef.current = liveSession;
    try {
      const recorder = new MeetingRecorder({
        micStream,
        displayStream,
        captureFrames: enableVision,
        crop,
        frameIntervalMs: 2500,
        segmentSeconds: 60,
        segmentOverlapSeconds: 2.5,
        onSegment: liveSession ? (segment) => liveSession.push(segment) : undefined,
        onLevel: (mic, remote) => {
          const now = performance.now();
          if (now - lastLevelAt.current < 70) return;
          lastLevelAt.current = now;
          setMicLevel(mic);
          setRemoteLevel(remote);
        },
        onElapsed: (seconds) => setElapsed(seconds),
        onFrame: (count) => setFrameCount(count),
        onNotice: (reason) => showToast(reason),
        onInterrupted: (reason) => {
          showToast(reason + "，正在完成记录");
          window.setTimeout(() => stopHandlerRef.current(), 350);
        },
      });
      await recorder.start();
      recorderRef.current = recorder;
      setElapsed(0);
      setFrameCount(0);
      setPaused(false);
      setView("recording");
    } catch (error: any) {
      liveSession?.stop();
      liveSessionRef.current = null;
      console.error(error);
      showToast("无法开始记录：" + (error?.message || error));
    } finally {
      setStarting(false);
    }
  }, [starting, micStream, displayStream, title, enableVision, crop, showToast, env.webgpu, liveCaptionsEnabled, language]);

  const runPipeline = useCallback(async (result: RecordingResult, url: string, meetingTitle: string, blob: Blob) => {
    const signal = { cancelled: false };
    pipelineSignal.current = signal;
    setProcessingError(null);
    setView("processing");
    setProgress({ step: "load", progress: 0.02, detail: "准备本地模型" });
    try {
      const output = await processRecording({
        recording: result,
        title: meetingTitle,
        language,
        glossary,
        participantNames: parseParticipants(participants),
        useOcr: enableVision,
        roomMode,
        onUpdate: (update) => {
          if (signal.cancelled) return;
          setProgress({ step: update.step as any, progress: update.progress, detail: update.detail });
        },
        signal,
      });
      if (signal.cancelled) return;
      output.meeting.waveform = waveformBins(result.mixed);
      setMeeting(output.meeting);
      setWarnings(output.warnings);
      setAudioUrl(url);
      setAudioBlob(blob);
      setParticipants(output.meeting.speakers.map((s) => s.name).join("，"));
      setRecording(null);
      setView("meeting");
    } catch (error: any) {
      if (error?.name === "AbortError") {
        setProcessingError("处理已取消。原始录音还在本次会话里，可以再试一次。");
        return;
      }
      console.error(error);
      setProcessingError(String(error?.message || error));
    }
  }, [language, glossary, participants, enableVision, roomMode]);

  const finishRecording = useCallback(async () => {
    if (!recorderRef.current || stoppingRef.current) return;
    stoppingRef.current = true;
    setStopping(true);
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    setCaptionPhase("off");
    try {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      const result = await recorder.stop();
      micStream?.getTracks().forEach((t) => t.stop());
      displayStream?.getTracks().forEach((t) => t.stop());
      setMicStream(null);
      setDisplayStream(null);
      setPaused(false);
      const blob = pcm16ToWav(result.mixed, result.sampleRate);
      const url = URL.createObjectURL(blob);
      if (audioUrlRef.current && audioUrlRef.current !== url) URL.revokeObjectURL(audioUrlRef.current);
      setRecording(result);
      setAudioBlob(blob);
      setAudioUrl(url);
      const meetingTitle = interimTitleRef.current || currentTitleRef.current || defaultTitle();
      setView("processing");
      await runPipeline(result, url, meetingTitle, blob);
    } catch (error: any) {
      console.error(error);
      setProcessingError("收尾时出错：" + (error?.message || error));
      setView("processing");
    } finally {
      setStopping(false);
      stoppingRef.current = false;
    }
  }, [micStream, displayStream, runPipeline]);

  stopHandlerRef.current = () => { void finishRecording(); };
  cleanupRef.current = detachStreams;

  const togglePause = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.pausedState) {
      recorder.resume();
      setPaused(false);
    } else {
      recorder.pause();
      setPaused(true);
      setMicLevel(0);
      setRemoteLevel(0);
    }
  }, []);

  const importFile = useCallback(async (file: File) => {
    if (!env.webgpu) {
      showToast("需要 Chrome 或 Edge 的 WebGPU 才能在本机转写。已打开使用说明。");
      setHelpOpen(true);
      return;
    }
    setStarting(true);
    setView("processing");
    setProcessingError(null);
    setWarnings([]);
    setProgress({ step: "load", progress: 0.01, detail: "读取录音文件" });
    try {
      const samples = await decodeAudioFile(file);
      if (!samples.length) throw new Error("这个文件里没有可读取的音频。");
      const inferredTitle = title.trim() || file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || defaultTitle();
      setTitle(inferredTitle);
      interimTitleRef.current = inferredTitle;
      const blob = pcm16ToWav(samples, 16000);
      const url = URL.createObjectURL(blob);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      setAudioUrl(url);
      setAudioBlob(blob);
      const levels = downsampleLevels(samples).map((mic, i): LevelFrame => ({ t: i / 20, mic, remote: 0 }));
      const result: RecordingResult = {
        duration: samples.length / 16000,
        mic: samples,
        remote: null,
        mixed: samples,
        levels,
        sampleRate: 16000,
        hasRemote: false,
        frames: [],
        imported: true,
      };
      setRecording(result);
      await runPipeline(result, url, inferredTitle, blob);
    } catch (error: any) {
      console.error(error);
      setProcessingError(String(error?.message || error));
    } finally {
      setStarting(false);
    }
  }, [runPipeline, title, showToast, env.webgpu]);

  const retryProcessing = useCallback(async () => {
    if (!recording || !audioBlob) {
      setProcessingError("原始录音已不在内存中。请重新录制或导入。");
      return;
    }
    const blob = audioBlob;
    const url = audioUrl || URL.createObjectURL(blob);
    setAudioUrl(url);
    await runPipeline(recording, url, title || currentTitleRef.current || defaultTitle(), blob);
  }, [recording, audioBlob, audioUrl, title, runPipeline]);

  const cancelProcessing = useCallback(() => {
    if (view === "processing" && !processingError) {
      pipelineSignal.current.cancelled = true;
      setProcessingError("处理已取消。原始录音还在本次会话里，可以再试一次。");
      return;
    }
    discardAndReset();
  }, [view, processingError]);

  const discardAndReset = useCallback(() => {
    pipelineSignal.current.cancelled = true;
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    draftActiveRef.current = false;
    void clearLiveDraft();
    setLastDraft(null);
    setStageNotes([]);
    lastStageBucketRef.current = 0;
    setLiveCaptions([]);
    setCaptionPhase("off");
    stopAllTracks();
    if (recorderRef.current) {
      recorderRef.current.stop().catch(() => undefined);
      recorderRef.current = null;
    }
    detachStreams();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl("");
    setAudioBlob(null);
    setRecording(null);
    setMeeting(null);
    setWarnings([]);
    setProcessingError(null);
    setView("setup");
    setTitle("");
    interimTitleRef.current = "";
  }, [audioUrl, micStream, displayStream]);

  const updateMeeting = useCallback((next: Meeting) => {
    setMeeting(next);
  }, []);

  const importTeamsFile = useCallback(async (file: File) => {
    if (!meeting) return;
    try {
      const text = await file.text();
      const parsed = parseTeamsVtt(text);
      if (!parsed.cues.length) {
        showToast("没有从文件里读出「人名 + 时间轴」。请选择 Teams 导出的 .vtt 字幕。");
        return;
      }
      const lookup = makeLooseLookup(parsed.cues);
      const applied = applyTeamsNames(meeting.turns, meeting.speakers, lookup, "teams", (id) => id !== "me" && !id.startsWith("local:"));
      const next: Meeting = {
        ...meeting,
        turns: applied.turns,
        speakers: applied.speakers,
        teamsLayer: { source: "vtt", names: parsed.names, applied: applied.applied, cues: parsed.cues },
      };
      setMeeting(next);
      showToast("已应用 Teams 人名 " + applied.applied + " 段");
    } catch (error: any) {
      showToast("读取 Teams 字幕失败：" + (error?.message || error));
    }
  }, [meeting, showToast]);

  const runAnalysis = useCallback(async (config: AgentConfig, prompt: string) => {
    if (!meeting || analysisRunning) return;
    setAgentConfig(config);
    setAnalysisPrompt(prompt);
    try {
      sessionStorage.setItem("cuematch.agentConfig", JSON.stringify(config));
      localStorage.setItem("cuematch.analysisPrompt", prompt);
    } catch { /* private mode */ }
    setAnalysisRunning(true);
    setAnalysisError("");
    try {
      const text = await runMeetingAgent(meeting, prompt, config);
      const summary = {
        overview: text,
        points: [],
        decisions: [],
        actions: [],
        generatedBy: "api-agent" as const,
        generatedAt: new Date().toISOString(),
        model: config.model,
      };
      setMeeting({ ...meeting, summary });
      setAnalysisOpen(false);
      showToast("会议分析已生成");
    } catch (error: any) {
      setAnalysisError(error?.message || "Agent 分析失败");
    } finally {
      setAnalysisRunning(false);
    }
  }, [meeting, analysisRunning, showToast]);

  const saveGlossary = useCallback((entries: GlossaryEntry[]) => {
    setGlossary(entries);
    setGlossaryOpen(false);
    if (view === "meeting" && meeting) {
      const corrected = correctTranscript(meeting.turns, entries);
      const used = new Set(corrected.turns.map((t) => t.speakerId));
      setMeeting({
        ...meeting,
        glossary: entries,
        turns: corrected.turns,
        corrections: corrected.corrections,
        speakers: meeting.speakers.filter((s) => used.has(s.id)),
      });
      showToast(entries.length ? "术语表已应用" : "术语表已清空");
    } else {
      showToast(entries.length ? "术语表已保存" : "术语表已清空");
    }
  }, [view, meeting, showToast]);

  const restoreLast = useCallback(() => {
    if (!lastSaved) return;
    const url = URL.createObjectURL(lastSaved.audio);
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    setMeeting(lastSaved.meeting);
    setAudioBlob(lastSaved.audio);
    setAudioUrl(url);
    setTitle(lastSaved.meeting.title);
    setGlossary(lastSaved.meeting.glossary || []);
    setParticipants(lastSaved.meeting.speakers.map((s) => s.name).join("，"));
    setWarnings([]);
    setView("meeting");
    interimTitleRef.current = lastSaved.meeting.title;
  }, [lastSaved]);

  const downloadDraft = useCallback(() => {
    if (!lastDraft) return;
    const source = (value: string) => value === "local" ? "本机" : value === "remote" ? "远端" : "双方";
    const lines = ["# " + lastDraft.title + " · 阶段草稿", "", "开始时间：" + new Date(lastDraft.startedAt).toLocaleString("zh-CN"), ""];
    for (const caption of lastDraft.captions) {
      lines.push("- " + formatTime(caption.start, true) + " [" + source(caption.source) + "] " + caption.text);
    }
    if (lastDraft.stageNotes?.length) {
      lines.push("", "## 阶段整理");
      for (const note of lastDraft.stageNotes) {
        lines.push("", "### " + formatTime(note.from, true) + " – " + formatTime(note.to, true));
        for (const point of note.points) lines.push("- " + point);
        for (const action of note.actions) lines.push("- 待办：" + action.task + (action.owner ? "（" + action.owner + "）" : ""));
      }
    }
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = lastDraft.title.replace(/[\\/:*?"<>|]/g, "-") + "-阶段草稿.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("阶段草稿已下载");
  }, [lastDraft, showToast]);

  const newMeeting = useCallback(() => {
    if (view === "recording") {
      void finishRecording();
      return;
    }
    detachStreams();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    setAudioUrl("");
    setAudioBlob(null);
    setMeeting(null);
    setRecording(null);
    setWarnings([]);
    setProcessingError(null);
    setTitle("");
    interimTitleRef.current = "";
    setView("setup");
  }, [view, finishRecording, micStream, displayStream]);

  const lastSavedLabel = lastSaved
    ? lastSaved.meeting.title + " · " + new Date(lastSaved.savedAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })
    : null;
  const lastDraftLabel = lastDraft
    ? lastDraft.captions.length + " 段 · " + new Date(lastDraft.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;

  const isSetup = view === "setup";
  const participantCount = parseParticipants(participants).length;

  return (
    <div className={"app view-" + view}>
      <header className="app-header">
        <Logo />
        <div className="header-center">
          {view === "meeting" ? (
            <span className="header-note">转写与音频默认只在本机</span>
          ) : view === "recording" ? (
            <span className="header-note header-note--live"><span className="tiny-live" /> 本次记录不会上传</span>
          ) : null}
        </div>
        <div className="header-actions">
          <span className="privacy-pill"><LockKeyhole size={13} /> 本机处理</span>
          <button type="button" className="icon-button header-help" onClick={() => setHelpOpen(true)} aria-label="使用说明">
            <HelpCircle size={18} />
          </button>
        </div>
      </header>

      {warnings.length > 0 && view === "meeting" && (
        <div className="warning-strip">
          <ShieldCheck size={14} />
          <span>{warnings[0]}</span>
          <button type="button" onClick={() => setWarnings([])}>知道了</button>
        </div>
      )}

      {isSetup && (
        <SetupView
          title={title}
          onTitleChange={setTitle}
          micStream={micStream}
          displayStream={displayStream}
          micLevel={micLevel}
          busySource={busySource}
          screenError={screenError}
          micError={micError}
          onConnectMic={() => void connectMic()}
          onConnectScreen={() => void connectScreen()}
          onDisconnectMic={disconnectMic}
          onDisconnectScreen={disconnectScreen}
          enableVision={enableVision}
          onEnableVision={(value) => setEnableVision(value)}
          roomMode={roomMode}
          onRoomModeChange={setRoomMode}
          liveCaptionsEnabled={liveCaptionsEnabled}
          onLiveCaptionsChange={setLiveCaptionsEnabled}
          crop={crop}
          onCropChange={setCrop}
          participants={participants}
          onParticipantsChange={setParticipants}
          glossaryTerms={glossary.map((g) => g.term)}
          onOpenGlossary={() => setGlossaryOpen(true)}
          language={language}
          onLanguageChange={setLanguage}
          onStart={() => void startRecording()}
          starting={starting}
          env={env}
          lastSavedLabel={lastSavedLabel}
          onRestoreLast={restoreLast}
          lastDraftLabel={lastDraftLabel}
          onDownloadDraft={downloadDraft}
          onImportFile={(file) => void importFile(file)}
          onOpenHelp={() => setHelpOpen(true)}
        />
      )}

      {view === "recording" && (
        <RecordingView
          title={title || interimTitleRef.current}
          elapsed={elapsed}
          paused={paused}
          micLevel={micLevel}
          remoteLevel={remoteLevel}
          hasMic={!!micStream}
          hasRemote={!!displayStream?.getAudioTracks().length}
          displayStream={displayStream}
          visionEnabled={enableVision}
          frameCount={frameCount}
          participantCount={participantCount}
          roomMode={roomMode}
          liveCaptionsEnabled={liveCaptionsEnabled}
          liveCaptions={liveCaptions}
          stageNotes={stageNotes}
          captionPhase={captionPhase}
          captionDetail={captionDetail}
          captionQueued={captionQueued}
          stopping={stopping}
          onTogglePause={togglePause}
          onStop={() => void finishRecording()}
        />
      )}

      {view === "processing" && (
        <ProcessingView
          title={title || interimTitleRef.current}
          progress={progress}
          error={processingError}
          onRetry={() => void retryProcessing()}
          onCancel={cancelProcessing}
        />
      )}

      {view === "meeting" && meeting && audioUrl && (
        <MeetingView
          meeting={meeting}
          audioUrl={audioUrl}
          analysisRunning={analysisRunning}
          onUpdateMeeting={updateMeeting}
          onOpenAnalysis={() => { setAnalysisError(""); setAnalysisOpen(true); }}
          onImportTeamsFile={(file) => void importTeamsFile(file)}
          onNewMeeting={newMeeting}
          onOpenGlossary={() => setGlossaryOpen(true)}
          onToast={showToast}
          saving={saving}
        />
      )}

      {helpOpen && <HelpDialog env={env} onClose={() => setHelpOpen(false)} />}
      {glossaryOpen && (
        <GlossaryDialog
          glossary={glossary}
          corrections={meeting?.corrections}
          onSave={saveGlossary}
          onClose={() => setGlossaryOpen(false)}
        />
      )}
      {analysisOpen && meeting && (
        <AnalysisDialog
          config={agentConfig}
          prompt={analysisPrompt}
          running={analysisRunning}
          error={analysisError}
          onClose={() => { if (!analysisRunning) setAnalysisOpen(false); }}
          onConfirm={(config, prompt) => void runAnalysis(config, prompt)}
          onDownloadTranscript={() => exportText(meeting)}
        />
      )}
      {toast && <Toast message={toast} onDone={() => setToast("")} />}
    </div>
  );
}
