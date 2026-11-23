import { useMemo } from "react";

type Props = {
  level: number;
  bars?: number;
  color?: string;
  active?: boolean;
  className?: string;
};

export function WaveBars({ level, bars = 32, color = "var(--green)", active = true, className = "" }: Props) {
  const heights = useMemo(() => {
    return Array.from({ length: bars }, (_, i) => {
      const curve = Math.sin((i + 1) * 0.78) * 0.32 + Math.sin((i + 3) * 0.21) * 0.26 + 0.62;
      return Math.max(0.12, Math.min(1, curve));
    });
  }, [bars]);
  return (
    <div className={"wave-bars " + className + (active ? " is-active" : "")} style={{ ["--wave-color" as any]: color }} aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          style={{
            height: Math.max(8, Math.min(100, (0.16 + level * 1.6) * h * 100)) + "%",
            animationDelay: (i % 7) * -0.16 + "s",
            opacity: active ? 0.38 + level * 1.7 : 0.3,
          }}
        />
      ))}
    </div>
  );
}

export function StaticWave({ values, progress = 0, bars = 120 }: { values: number[]; progress?: number; bars?: number }) {
  const display = useMemo(() => {
    if (!values.length) return Array.from({ length: bars }, (_, i) => 0.2 + Math.abs(Math.sin(i * 0.7)) * 0.3);
    const out: number[] = [];
    for (let i = 0; i < bars; i++) {
      const from = Math.floor((i / bars) * values.length);
      const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * values.length));
      let max = 0;
      for (let j = from; j < to; j++) max = Math.max(max, values[j] || 0);
      out.push(max);
    }
    const peak = Math.max(...out, 0.0001);
    return out.map((v) => Math.max(0.08, Math.min(1, v / peak)));
  }, [values, bars]);
  return (
    <div className="static-wave" aria-hidden="true">
      {display.map((h, i) => (
        <span
          key={i}
          style={{
            height: Math.max(6, h * 100) + "%",
            opacity: i / display.length < progress ? 1 : 0.28,
          }}
        />
      ))}
    </div>
  );
}

export function MiniWave({ level = 0.4, color = "var(--green)" }: { level?: number; color?: string }) {
  return (
    <span className="mini-wave" style={{ color }} aria-hidden="true">
      {[0.45, 0.8, 0.55, 1, 0.68, 0.42, 0.85].map((h, i) => (
        <i key={i} style={{ height: Math.max(18, (level + 0.18) * h * 100) + "%" }} />
      ))}
    </span>
  );
}
