// The progress of adding or updating a playlist: each part with what has come so far, and a bar for all of it.
import { Check, X } from 'lucide-react';
import { percent, useLoading } from './loading';

export function LoadingCard() {
  const loading = useLoading();
  if (!loading) return null;
  const done = percent(loading);
  return (
    <section className="loading-card" role="status" aria-live="off" aria-label={`Loading, ${done} percent`}>
      <header>
        <b>{loading.update ? `Updating ${loading.name}` : 'Adding your playlist'}</b>
        <span>{done}%</span>
      </header>
      <div className="loading-card__bar"><i style={{ width: `${done}%` }} /></div>
      <ul>
        {loading.parts.map((p) => (
          <li key={p.id} className={`is-${p.state}`}>
            <span className="loading-card__mark">{p.state === 'done' ? <Check size={15} /> : p.state === 'failed' ? <X size={15} /> : p.state === 'running' ? <i /> : null}</span>
            {p.label}
            <small>{p.state === 'failed' ? 'the server did not send them' : p.detail}</small>
          </li>
        ))}
      </ul>
      <p>A big playlist can take a minute. Keep this page open.</p>
    </section>
  );
}
