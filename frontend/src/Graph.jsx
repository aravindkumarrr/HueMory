import { useEffect, useState } from 'react';
import { api } from './api';
import { JournalDate, PaletteStrip } from './components';

export function Graph({ photos, seed, inspect }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const fallback = photos.find(photo => !photo.private_memory);
  const activeSeed = seed || (fallback ? { kind: 'photo', id: fallback.id } : null);
  const { kind, id } = activeSeed || {};

  useEffect(() => {
    if (!kind) return;
    const controller = new AbortController();
    api('/graph?' + new URLSearchParams({ [kind]: id }), { signal: controller.signal })
      .then(data => setResult({ kind, id, data }))
      .catch(failure => { if (failure.name !== 'AbortError') setError(failure.message); });
    return () => controller.abort();
  }, [kind, id, photos]);

  const data = result?.id === id && result?.kind === kind ? result.data : null;
  const lookup = new Map(photos.map(photo => [photo.id, photo]));
  return <section>
    <div className="title-row"><h1>More like this</h1></div>
    {data && <h2>{data.seed.title}</h2>}
    {error ? <p role="alert" className="error">{error}</p>
      : !activeSeed || (data && !data.matches.length) ? <p className="muted">No related palettes.</p>
        : !data ? <p className="status" role="status">Finding related palettes…</p>
          : <ul className="related-entries">{data.matches.map(match => {
            const item = lookup.get(match.id);
            if (!item || item.private_memory) return null;
            return <li key={item.id}>
              {item.thumbnail_url ? <img src={item.thumbnail_url} alt="" loading="lazy" />
                : <span className="related-color" aria-hidden="true" style={{ backgroundColor: item.colors[0].hex }} />}
              <div><button type="button" className="link" onClick={() => inspect(item.id)}>{item.title}</button>
                <JournalDate value={item.entry_at || item.created_at} />
                <PaletteStrip colors={item.colors} />
                <p>{match.reasons.join(' · ')}</p>
              </div>
            </li>;
          })}</ul>}
  </section>;
}
