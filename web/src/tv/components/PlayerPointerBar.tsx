// Buttons for what the arrow keys and Back do while a channel plays. Only there while the TV is used with a pointer.
import { ArrowLeft, ChevronDown, ChevronUp, Expand, List, MoreVertical, Shrink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { canFillScreen, fillScreen, fillsScreen, onFillChange } from '../services/pointer';

interface Props {
  onBack: () => void;
  onChannels: () => void;
  onZap: (by: 1 | -1) => void;
  onOptions: () => void;
}

export function PlayerPointerBar({ onBack, onChannels, onZap, onOptions }: Props) {
  const [filled, setFilled] = useState(fillsScreen);
  useEffect(() => onFillChange(() => setFilled(fillsScreen())), []);
  const button = (label: string, Icon: typeof List, run: () => void) => (
    <button key={label} type="button" aria-label={label} title={label} onClick={run} className="tv-focusable tv-pill-focus" style={{ height: 42, minWidth: 42, padding: '0 14px', marginRight: 8, borderRadius: 999, border: 'none', background: 'rgba(0,0,0,0.6)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <Icon size={20} />
      {(label === 'Channels' || label === 'Options') && <span style={{ marginLeft: 8 }}>{label}</span>}
    </button>
  );
  return (
    <div style={{ position: 'fixed', top: 18, left: 32, zIndex: 45, display: 'flex' }}>
      {button('Back', ArrowLeft, onBack)}
      {button('Channels', List, onChannels)}
      {button('Next channel', ChevronUp, () => onZap(1))}
      {button('Previous channel', ChevronDown, () => onZap(-1))}
      {button('Options', MoreVertical, onOptions)}
      {canFillScreen() && button(filled ? 'Show the browser' : 'Full screen', filled ? Shrink : Expand, () => fillScreen(!filled))}
    </div>
  );
}
