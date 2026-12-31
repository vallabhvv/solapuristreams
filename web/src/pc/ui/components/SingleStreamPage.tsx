import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addStream, clearStreams, linkName, linkProblem, removeStream, useStreamHistory } from '../../../streamHistory';
import i18n from '../i18n';
import { useModal } from './Modal';
import { formatDate, formatTime } from '../utils/dateTime';
import './SingleStreamPage.css';

const SAVE_KEY = 'single_stream_history';
type Sort = 'newest' | 'oldest' | 'name';

/**
 * Plays any stream by its address, without a playlist (a single stream is never saved as one). What was played is
 * listed beside it. Web: only the address, because a browser cannot send a cookie, referer, origin or User-Agent.
 */
export function SingleStreamPage({ onPlay }: { onPlay: (title: string, address: string) => void }) {
  const { t } = useTranslation('singleStream');
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const history = useStreamHistory();
  const [sort, setSort] = useState<Sort>('newest');
  const [saves, setSaves] = useState(() => localStorage.getItem(SAVE_KEY) !== 'off');
  const urlRef = useRef<HTMLInputElement>(null);
  const { showConfirm, ModalComponent } = useModal();

  useEffect(() => urlRef.current?.focus(), []);

  const play = (address: string) => {
    const wrong = linkProblem(address);
    setProblem(wrong);
    if (wrong) return;
    if (saves) void addStream(address.trim());
    onPlay(linkName(address), address.trim());
  };
  const sorted = [...history].sort((a, b) => (sort === 'name' ? linkName(a.url).localeCompare(linkName(b.url)) : sort === 'newest' ? b.playedAt - a.playedAt : a.playedAt - b.playedAt));

  return (
    <div className="dl-dashboard cu-page">
      <header className="cu-toolbar">
        <h2 className="cu-title">{i18n.t('nav:items.stream')}</h2>
      </header>
      <div className="ss-body">
        <form
          className="ss-form"
          onSubmit={(e) => {
            e.preventDefault();
            play(url);
          }}
        >
          <label className="ss-field">
            <span>{t('url')}</span>
            <input
              ref={urlRef}
              type="text"
              className="cu-field"
              value={url}
              placeholder="https://…"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(problem)}
              onChange={(e) => {
                setProblem(null);
                setUrl(e.target.value);
              }}
            />
            {problem && <span className="ss-error" role="alert">{url.trim() ? problem : t('errEmpty')}</span>}
          </label>
          <p className="ss-hint">{t('hint')}</p>
          <button type="submit" className="ss-play">{i18n.t('player:play')}</button>
        </form>

        <section className="ss-history" aria-label={t('history')}>
          <div className="ss-history-head">
            <h3>{t('history')}</h3>
            <label className="ss-save">
              <input
                type="checkbox"
                checked={saves}
                onChange={(e) => {
                  setSaves(e.target.checked);
                  localStorage.setItem(SAVE_KEY, e.target.checked ? 'on' : 'off');
                }}
              />
              {t('saveHistory')}
            </label>
            {history.length > 1 && (
              <select className="cu-field" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('sortNewest')}>
                <option value="newest">{t('sortNewest')}</option>
                <option value="oldest">{t('sortOldest')}</option>
                <option value="name">{t('sortName')}</option>
              </select>
            )}
            {history.length > 0 && (
              <button type="button" className="ss-text-btn" onClick={() => showConfirm(t('deleteAll'), t('deleteAllAsk'), () => void clearStreams())}>
                {t('deleteAll')}
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div className="cu-note" role="status">{t('noHistory')}</div>
          ) : (
            <ul className="ss-list">
              {sorted.map((item) => (
                <li key={item.url}>
                  <button type="button" className="ss-item" onClick={() => play(item.url)}>
                    <span className="ss-item-name">{linkName(item.url)}</span>
                    <span className="ss-item-when">
                      {formatDate(new Date(item.playedAt), { day: 'numeric', month: 'short', year: 'numeric' })}{' '}
                      {formatTime(new Date(item.playedAt), { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                  <button type="button" className="ss-text-btn" onClick={() => { setProblem(null); setUrl(item.url); urlRef.current?.focus(); }}>
                    {i18n.t('common:edit')}
                  </button>
                  <button type="button" className="ss-text-btn" onClick={() => void removeStream(item.url)}>
                    {i18n.t('common:delete')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <ModalComponent />
    </div>
  );
}
