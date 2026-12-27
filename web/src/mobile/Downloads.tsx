// Downloads and recordings (Android DownloadsScreen). The files themselves are in the browser's download folder.
import { CircleStop, Clock, Download, RotateCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { canSave, removeSaved, saveAgain, stopSaving, useDownloads, type Saved } from '../downloads';
import { SAVED_PARTS as PARTS, savedText } from '../shared';
import { useLibrary } from './library';
import { Empty, IconButton, Sheet, TopBar } from './ui';

export function DownloadsScreen({ onBack }: { onBack: () => void }) {
  const all = useDownloads();
  const { notify } = useLibrary();
  const [part, setPart] = useState(0);
  const [asked, setAsked] = useState<Saved | null>(null);
  const list = all.filter(PARTS[part][1]);
  const live = (s: Saved) => s.state === 'saving' || s.state === 'waiting';
  return (
    <div className="m-page">
      <TopBar title="Downloads" subtitle="In the download folder of your browser" onBack={onBack} />
      {!canSave() && <p className="m-hint">On this http page the browser saves films itself, so they are not listed here.</p>}
      <div className="m-chiprow">
        {PARTS.map(([name, mine], i) => {
          const n = all.filter(mine).length;
          return <button key={name} type="button" className={`m-chip${i === part ? ' is-on' : ''}`} onClick={() => setPart(i)}>{name}{n ? ` · ${n}` : ''}</button>;
        })}
      </div>
      {list.length === 0 ? <Empty title="Nothing saved yet" body={PARTS[part][2]} /> : (
        <div className="m-scroll">
          {list.map((s) => (
            <div key={s.id} className="m-saved">
              <span className={`m-saved__icon is-${s.state}`}>{s.state === 'waiting' ? <Clock size={20} /> : <Download size={20} />}</span>
              <div className="m-saved__text">
                <b>{s.title}</b>
                <small>{savedText(s)}</small>
                {s.state === 'saving' && s.size > 0 && <span className="m-progress"><i style={{ width: `${(s.done / s.size) * 100}%` }} /></span>}
              </div>
              {live(s)
                ? <IconButton icon={CircleStop} label={s.kind === 'recording' ? 'Stop recording' : 'Cancel download'} onClick={() => (s.kind === 'recording' && s.state === 'saving' ? stopSaving(s.id) : setAsked(s))} />
                : (
                  <>
                    {s.kind !== 'recording' && s.url && <IconButton icon={RotateCw} label="Download again" onClick={() => notify(saveAgain(s.id) ?? '')} />}
                    <IconButton icon={Trash2} label="Remove from the list" onClick={() => removeSaved(s.id)} />
                  </>
                )}
            </div>
          ))}
          <p className="m-small m-saved__note">Removing an entry only clears it from this list. The file stays in your download folder.</p>
        </div>
      )}
      {asked && (
        <Sheet
          title={asked.kind === 'recording' ? 'Remove this recording from the plan?' : 'Cancel download?'}
          subtitle={asked.title}
          items={[{ label: asked.kind === 'recording' ? 'Remove' : 'Cancel download', icon: CircleStop, onClick: () => (asked.kind === 'recording' ? removeSaved(asked.id) : stopSaving(asked.id)) }, { label: asked.kind === 'recording' ? 'Keep' : 'Keep downloading', onClick: () => {} }]}
          onClose={() => setAsked(null)}
        />
      )}
    </div>
  );
}
