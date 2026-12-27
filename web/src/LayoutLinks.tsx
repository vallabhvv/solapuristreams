import { chooseLayout, currentLayout } from './device';

/** On the first screen, for a device that was recognised wrongly (later: Settings > General). */
export function LayoutLinks() {
  const others = ([['tv', 'TV'], ['pc', 'computer'], ['mobile', 'phone']] as const).filter(([id]) => id !== currentLayout());
  return (
    <p style={{ fontSize: 13, color: 'var(--text2)', textAlign: 'center' }}>
      Not the right layout for this screen? Use the{' '}
      {others.map(([id, name], i) => (
        <span key={id}>
          {i > 0 && ' or '}
          <button type="button" className="tv-focusable" style={{ background: 'none', border: 0, padding: '4px 6px', borderRadius: 6, color: 'var(--accent-text)', textDecoration: 'underline' }} onClick={() => chooseLayout(id)}>
            {name}
          </button>
        </span>
      ))}{' '}
      layout.
    </p>
  );
}
