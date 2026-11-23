import { useEffect, useRef, useState } from "react";
import type { ClipCrop } from "../types";
import { clamp } from "../lib/format";
import { RotateCcw } from "lucide-react";

type Props = {
  stream: MediaStream | null;
  crop: ClipCrop;
  onChange: (crop: ClipCrop) => void;
};

type DragMode = "move" | "nw" | "ne" | "sw" | "se" | null;

export function CropEditor({ stream, crop, onChange }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragMode>(null);
  const dragRef = useRef<{ mode: DragMode; startX: number; startY: number; crop: ClipCrop } | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  const onPointerDown = (event: React.PointerEvent, mode: DragMode) => {
    if (!wrapRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    dragRef.current = { mode, startX: event.clientX, startY: event.clientY, crop };
    setDrag(mode);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const current = dragRef.current;
    if (!current || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const dx = (event.clientX - current.startX) / rect.width;
    const dy = (event.clientY - current.startY) / rect.height;
    const c = current.crop;
    let next = { ...c };
    if (current.mode === "move") {
      next.x = clamp(c.x + dx, 0, 1 - c.w);
      next.y = clamp(c.y + dy, 0, 1 - c.h);
    } else if (current.mode === "nw") {
      const nx = clamp(c.x + dx, 0, c.x + c.w - 0.16);
      const ny = clamp(c.y + dy, 0, c.y + c.h - 0.1);
      next = { x: nx, y: ny, w: c.x + c.w - nx, h: c.y + c.h - ny };
    } else if (current.mode === "ne") {
      const ny = clamp(c.y + dy, 0, c.y + c.h - 0.1);
      next = { x: c.x, y: ny, w: clamp(c.w + dx, 0.16, 1 - c.x), h: c.y + c.h - ny };
    } else if (current.mode === "sw") {
      const nx = clamp(c.x + dx, 0, c.x + c.w - 0.16);
      next = { x: nx, y: c.y, w: c.x + c.w - nx, h: clamp(c.h + dy, 0.1, 1 - c.y) };
    } else if (current.mode === "se") {
      next = { x: c.x, y: c.y, w: clamp(c.w + dx, 0.16, 1 - c.x), h: clamp(c.h + dy, 0.1, 1 - c.y) };
    }
    onChange(next);
  };

  const finish = () => {
    dragRef.current = null;
    setDrag(null);
  };

  const reset = () => onChange({ x: 0.13, y: 0.66, w: 0.74, h: 0.27 });

  return (
    <div className="crop-editor">
      <div className="crop-head">
        <span>框住 Teams 字幕区域</span>
        <button type="button" className="text-button" onClick={reset}>
          <RotateCcw size={13} /> 重置
        </button>
      </div>
      <div
        ref={wrapRef}
        className={"crop-stage" + (drag ? " is-dragging" : "")}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        <video ref={videoRef} muted playsInline autoPlay />
        {!stream && <div className="crop-empty">共享屏幕后可框选字幕</div>}
        <div className="crop-shade crop-shade--top" style={{ height: crop.y * 100 + "%" }} />
        <div className="crop-shade crop-shade--left" style={{ top: crop.y * 100 + "%", width: crop.x * 100 + "%", height: crop.h * 100 + "%" }} />
        <div className="crop-shade crop-shade--right" style={{ top: crop.y * 100 + "%", left: (crop.x + crop.w) * 100 + "%", width: (1 - crop.x - crop.w) * 100 + "%", height: crop.h * 100 + "%" }} />
        <div className="crop-shade crop-shade--bottom" style={{ top: (crop.y + crop.h) * 100 + "%" }} />
        <div
          className="crop-window"
          style={{ left: crop.x * 100 + "%", top: crop.y * 100 + "%", width: crop.w * 100 + "%", height: crop.h * 100 + "%" }}
          onPointerDown={(e) => onPointerDown(e, "move")}
        >
          <span className="crop-tag">字幕</span>
          {(["nw", "ne", "sw", "se"] as const).map((corner) => (
            <button
              key={corner}
              type="button"
              aria-label={"调整字幕框 " + corner}
              className={"crop-handle crop-handle--" + corner}
              onPointerDown={(e) => onPointerDown(e, corner)}
            />
          ))}
        </div>
      </div>
      <div className="crop-foot">只读取姓名出现的时间，不用字幕里的文字</div>
    </div>
  );
}
