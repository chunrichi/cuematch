type Props = { compact?: boolean };

export function Logo({ compact = false }: Props) {
  return (
    <div className={"logo" + (compact ? " logo--compact" : "")} aria-label="CueMatch">
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40" fill="none">
          <rect width="40" height="40" rx="12" fill="#0d3b2e" />
          <path d="M10 22.5v-5M16 27V13M22 29V11M28 25v-10M34 23v-6" stroke="#e8ff89" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="32" cy="9" r="3.4" fill="#ff7a50" />
        </svg>
      </span>
      {!compact && (
        <span className="logo-word">
          cue<span>match</span>
        </span>
      )}
    </div>
  );
}
