import type { Channel, NowNextEpg } from '../types';
import { ChannelLogo } from './ChannelLogo';

interface Props {
  digits: string;
  target: Channel | null;
  epg?: NowNextEpg;
  hasChannels: boolean;
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Direct channel-number entry popup matching Android TV's bottom-left NumberEntry card. */
export function NumberEntryCard({ digits, target, epg, hasChannels }: Props) {
  if (!digits) return null;
  const parsed = Number.parseInt(digits, 10);

  return (
    <div
      data-number-entry="true"
      style={{
        position: 'fixed',
        left: 28,
        bottom: 28,
        zIndex: 60,
        maxWidth: 340,
        minWidth: 160,
        borderRadius: 10,
        background: 'rgba(26, 25, 30, 0.94)',
        border: '1px solid var(--divider)',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.55)',
        padding: '12px 16px',
        pointerEvents: 'none',
      }}
    >
      <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.1, letterSpacing: '0.04em', color: 'var(--text)' }}>
        {digits}
      </div>

      {target ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
          <ChannelLogo name={target.name} logo={target.logo} size={34} radius={7} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--text)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {target.name}
            </div>
            {epg?.now && (
              <>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text2)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {epg.now.title}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text3)' }}>
                  {fmtTime(epg.now.startMs)} – {fmtTime(epg.now.stopMs)}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        Number.isFinite(parsed) &&
        hasChannels && (
          <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 6 }}>
            No channel {parsed} in this playlist
          </div>
        )
      )}
    </div>
  );
}
