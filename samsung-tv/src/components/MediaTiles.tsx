import { forwardRef, useState } from 'react';
import { heldOkHandlers, type HeldOkState } from '../services/heldOk';
import { mapRemoteKey } from '../services/tizen';
import { Artwork } from './Artwork';
import { ChannelLogo } from './ChannelLogo';
import { MarqueeText } from './MarqueeText';

interface TileProps {
  title: string;
  heldState: HeldOkState;
  /** OK / pointer click. */
  onOpen: () => void;
  /** Held OK or the Menu key: the item's options. */
  onOptions: () => void;
}

function useTileKeys({ heldState, onOpen, onOptions }: TileProps) {
  return heldOkHandlers(heldState, onOpen, onOptions, (e) => {
    if (mapRemoteKey(e.nativeEvent) === 'MENU') {
      e.preventDefault();
      e.stopPropagation();
      onOptions();
    }
  });
}

/** 2:3 poster (Search, My list): the highlighted poster's name scrolls when it does not fit. */
export const PosterTile = forwardRef<HTMLButtonElement, TileProps & { image?: string; rating?: string }>(
  function PosterTile(props, ref) {
    const { title, image, rating } = props;
    const [focused, setFocused] = useState(false);
    const keys = useTileKeys(props);
    return (
      <button
        ref={ref}
        type="button"
        {...keys}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          keys.onBlur(e);
        }}
        className="tv-focusable tv-poster-focus"
        style={{
          width: 104,
          minWidth: 104,
          background: 'transparent',
          border: 'none',
          borderRadius: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          textAlign: 'left',
          padding: 0,
          flexShrink: 0,
        }}
      >
        <div
          className="tv-poster-box"
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '2 / 3',
            borderRadius: 8,
            overflow: 'hidden',
            background: 'var(--raised)',
          }}
        >
          <Artwork url={image} title={title} />
          {rating && (
            <div
              style={{
                position: 'absolute',
                left: 6,
                bottom: 6,
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                borderRadius: 5,
                padding: '2px 5px',
                fontSize: 10,
                fontWeight: 700,
              }}
            >
              {rating}
            </div>
          )}
        </div>
        <MarqueeText text={title} active={focused} style={{ fontSize: 12, fontWeight: 500 }} />
      </button>
    );
  },
);

/** Channel card (Search, My list). */
export const ChannelTile = forwardRef<HTMLButtonElement, TileProps & { logo?: string }>(function ChannelTile(props, ref) {
  const { title, logo } = props;
  const [focused, setFocused] = useState(false);
  const keys = useTileKeys(props);
  return (
    <button
      ref={ref}
      type="button"
      {...keys}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        setFocused(false);
        keys.onBlur(e);
      }}
      className="tv-focusable tv-row-focus"
      style={{
        width: 136,
        minWidth: 136,
        height: 82,
        padding: 10,
        borderRadius: 12,
        border: '1px solid var(--divider)',
        background: 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        textAlign: 'left',
        flexShrink: 0,
      }}
    >
      <ChannelLogo name={title} logo={logo} size={32} radius={7} />
      <MarqueeText text={title} active={focused} style={{ width: '100%', fontSize: 12, fontWeight: 600 }} />
    </button>
  );
});
