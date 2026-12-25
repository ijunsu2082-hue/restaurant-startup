export function Logo({ size = 26, className }: { size?: number; className?: string }) {
  return (
    <span className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.36 }}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6" y="6" width="12" height="12" rx="2.2" fill="var(--free)" />
        <g fill="currentColor">
          <rect x="8" y="0.8" width="8" height="3" rx="1.5" />
          <rect x="8" y="20.2" width="8" height="3" rx="1.5" />
          <rect x="0.8" y="8" width="3" height="8" rx="1.5" />
          <rect x="20.2" y="8" width="3" height="8" rx="1.5" />
        </g>
      </svg>
      <span style={{ fontWeight: 720, fontStretch: '112%', letterSpacing: '-0.02em', fontSize: size * 0.78, lineHeight: 1 }}>
        Housecount
      </span>
    </span>
  );
}
