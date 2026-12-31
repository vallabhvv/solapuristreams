import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import i18n from '../i18n';
import { useModal } from './Modal';
import { formatDate, formatTime } from '../utils/dateTime';
import {
  CUSTOM, EMPTY_LINK, linkAddress, linkName, linkProblem, sortHistory, USER_AGENTS, withPlayed,
  type HistorySort, type StreamLink,
} from '../utils/streamLink';
import './CatchupPage.css';
import './SingleStreamPage.css';

const SAVE_KEY = 'single_stream_history';
type Problem = NonNullable<ReturnType<typeof linkProblem>>;

/**
 * Plays any stream by its address, without a playlist (a single stream is never saved as one). What was played is
 * listed beside it; the backend keeps that list encrypted, because an address or a cookie is often a login.
 */
export function SingleStreamPage({ onPlay }: { onPlay: (title: string, address: string) => void }) {
  const { t } = useTranslation('singleStream');
  const [link, setLink] = useState(EMPTY_LINK);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [history, setHistory] = useState<StreamLink[]>([]);
  const [sort, setSort] = useState<HistorySort>('newest');
  const [saves, setSaves] = useState(() => localStorage.getItem(SAVE_KEY) !== 'off');
  const urlRef = useRef<HTMLInputElement>(null);
  const { showConfirm, ModalComponent } = useModal();

  useEffect(() => {
    urlRef.current?.focus();
    invoke<string | null>('stream_history_read')
      .then((text) => setHistory(text ? (JSON.parse(text) as StreamLink[]).map((l) => ({ ...EMPTY_LINK, ...l })) : []))
      .catch((err) => console.error('[SingleStream] History could not be read:', err));
  }, []);

  const store = (next: StreamLink[]) => {
    setHistory(next);
    invoke('stream_history_write', { text: JSON.stringify(next) }).catch((err) => console.error('[SingleStream] History could not be saved:', err));
  };

  const edit = (change: Partial<StreamLink>) => {
    setProblem(null);
    setLink((prev) => ({ ...prev, ...change }));
  };

  const play = (what: StreamLink) => {
    const wrong = linkProblem(what);
    setProblem(wrong);
    if (wrong) return;
    if (saves) store(withPlayed(history, what, Date.now()));
    onPlay(linkName(what), linkAddress(what));
  };

  const field = (name: 'url' | 'cookie' | 'referer' | 'origin' | 'keys' | 'customAgent', label: string, error?: Problem | null) => (
    <label className="ss-field">
      <span>{label}</span>
      <input
        ref={name === 'url' ? urlRef : undefined}
        type="text"
        className="cu-field"
        value={link[name]}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={Boolean(error)}
        onChange={(e) => edit({ [name]: e.target.value })}
      />
      {error && <span className="ss-error" role="alert">{t(error)}</span>}
    </label>
  );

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
            play(link);
          }}
        >
          {field('url', t('url'), problem === 'errEmpty' || problem === 'errAddress' ? problem : null)}
          <p className="ss-hint">{t('hint')}</p>
          {field('cookie', 'Cookie')}
          {field('referer', 'Referer')}
          {field('origin', 'Origin')}
          {field('keys', t('keys'), problem === 'errKeys' ? problem : null)}
          <label className="ss-field">
            <span>User-Agent</span>
            <select className="cu-field" value={link.agent} onChange={(e) => edit({ agent: e.target.value })}>
              {Object.keys(USER_AGENTS).map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          {link.agent === CUSTOM && field('customAgent', t('ownAgent'), problem === 'errAgent' ? problem : null)}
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
              <select className="cu-field" value={sort} onChange={(e) => setSort(e.target.value as HistorySort)} aria-label={t('sortNewest')}>
                <option value="newest">{t('sortNewest')}</option>
                <option value="oldest">{t('sortOldest')}</option>
                <option value="name">{t('sortName')}</option>
              </select>
            )}
            {history.length > 0 && (
              <button type="button" className="ss-text-btn" onClick={() => showConfirm(t('deleteAll'), t('deleteAllAsk'), () => store([]))}>
                {t('deleteAll')}
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div className="cu-note" role="status">{t('noHistory')}</div>
          ) : (
            <ul className="ss-list">
              {sortHistory(history, sort).map((item) => (
                <li key={linkAddress(item)}>
                  <button type="button" className="ss-item" onClick={() => play(item)}>
                    <span className="ss-item-name">{linkName(item)}</span>
                    <span className="ss-item-when">
                      {formatDate(new Date(item.playedAt), { day: 'numeric', month: 'short', year: 'numeric' })}{' '}
                      {formatTime(new Date(item.playedAt), { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                  <button type="button" className="ss-text-btn" onClick={() => { setProblem(null); setLink(item); }}>
                    {i18n.t('common:edit')}
                  </button>
                  <button type="button" className="ss-text-btn" onClick={() => store(history.filter((h) => h !== item))}>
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
