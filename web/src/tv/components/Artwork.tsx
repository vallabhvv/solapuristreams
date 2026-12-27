import { useEffect, useState } from 'react';

interface Props {
  url?: string;
  fallbackUrl?: string;
  title: string;
  backdrop?: boolean;
  fit?: 'cover' | 'contain';
  style?: React.CSSProperties;
}

function initialsOf(title: string): string {
  const words = title
    .split(/[\s\-|.:()]+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
    .filter(Boolean);
  return (
    words
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || 'ST'
  );
}

/**
 * TV artwork loader: shows cached fallbackUrl immediately underneath while primary loads,
 * unmounting fallback on primary success and showing crisp initials if both fail.
 */
export function Artwork({ url, fallbackUrl, title, backdrop = false, fit = 'cover', style }: Props) {
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [loadedPrimary, setLoadedPrimary] = useState(false);
  const [failedFallback, setFailedFallback] = useState(false);

  useEffect(() => {
    setFailedPrimary(false);
    setLoadedPrimary(false);
  }, [url]);

  useEffect(() => {
    setFailedFallback(false);
  }, [fallbackUrl]);

  const primary = url?.trim() && !failedPrimary ? url.trim() : null;
  const fallback =
    fallbackUrl?.trim() && fallbackUrl.trim() !== primary && !failedFallback && (!primary || !loadedPrimary)
      ? fallbackUrl.trim()
      : null;

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: backdrop ? 'transparent' : 'var(--raised)',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...style,
      }}
    >
      {!backdrop && !primary && !fallback && (
        <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--text3)' }}>{initialsOf(title)}</span>
      )}

      {fallback && (
        <img
          src={fallback}
          alt=""
          loading="lazy"
          onError={() => setFailedFallback(true)}
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
            width: '100%',
            height: '100%',
            objectFit: fit,
          }}
        />
      )}

      {primary && (
        <img
          src={primary}
          alt=""
          loading="lazy"
          onLoad={() => setLoadedPrimary(true)}
          onError={() => setFailedPrimary(true)}
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
            width: '100%',
            height: '100%',
            objectFit: fit,
          }}
        />
      )}
    </div>
  );
}
