import { useEffect, useState } from 'react';

interface Props {
  name: string;
  logo?: string;
  size?: number;
  radius?: number;
}

function getInitials(name: string): string {
  const words = name
    .split(/[\s\-|.:]+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
    .filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || 'TV';
}

/** Logos that loaded: shown at once the next time. */
const seen = new Set<string>();

export function ChannelLogo({ name, logo, size = 38, radius = 8 }: Props) {
  const [failed, setFailed] = useState(false);
  // While a list runs by, no pictures are asked for: a logo is loaded once its row has been there for a moment.
  const [wanted, setWanted] = useState(() => !logo || seen.has(logo));

  useEffect(() => {
    setFailed(false);
    if (!logo || seen.has(logo)) {
      setWanted(true);
      return;
    }
    setWanted(false);
    const t = window.setTimeout(() => setWanted(true), 140);
    return () => window.clearTimeout(t);
  }, [logo]);

  return (
    <div
      style={{
        width: size,
        height: size,
        minWidth: size,
        borderRadius: radius,
        background: 'rgba(255, 255, 255, 0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        padding: Math.round(size * 0.12),
      }}
    >
      {logo && wanted && !failed ? (
        <img
          src={logo}
          alt=""
          decoding="async"
          onLoad={() => seen.add(logo)}
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : (
        <span
          style={{
            fontSize: Math.max(10, Math.round(size * 0.34)),
            fontWeight: 700,
            color: 'var(--text3)',
          }}
        >
          {getInitials(name)}
        </span>
      )}
    </div>
  );
}
