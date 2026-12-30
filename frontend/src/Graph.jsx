import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Disclosure, EmptyState, JournalDate, SelectField } from './components';
import { Icon, IconButton } from './icons';
import { families, groupFeelings } from './Journal';

const CENTER = { x: 50, y: 50 };

function graphSlots(compact) {
  const columns = compact ? 3 : 4;
  const rows = compact ? 7 : 5;
  const points = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = (column + 0.5) * 100 / columns;
      const y = (row + 0.5) * 100 / rows;
      if (y === 50 && Math.abs(x - 50) < 20) continue;
      points.push({ x, y });
    }
  }
  const distance = ({ x, y }) => Math.hypot(x - 50, (y - 50) * 0.85);
  return points.sort((left, right) => distance(left) - distance(right));
}

function Diagram({ result, recenter, inspect, photos }) {
  const stage = useRef(null);
  const gesture = useRef(null);
  const [compact, setCompact] = useState(false);
  const [over, setOver] = useState(null);
  const [point, setPoint] = useState(null);
  const [moved, setMoved] = useState({});
  const [adjusted, setAdjusted] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [selected, setSelected] = useState(null);
  const photoMap = new Map(photos.map(photo => [photo.id, photo]));
  const featured = result.matches.find(match => match.id === selected) || result.seed;
  const featuredPhoto = photoMap.get(featured.id);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 550));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  const slots = graphSlots(compact);
  const order = Object.fromEntries(result.matches.map((match, index) => [match.id,
    moved[match.id]?.compact === compact ? moved[match.id].index : index]));
  const nodes = Object.fromEntries(Object.entries(order).map(([id, index]) => [id, slots[index]]));
  const focus = over || selected;
  const connections = [
    ...result.matches.map(match => ({ left: null, right: match.id, score: match.score })),
    ...result.edges.filter(edge => !compact || edge.left === focus || edge.right === focus),
  ].sort((left, right) => left.score - right.score);
  const getPosition = id => id === null ? CENTER : (point?.id === id ? point : nodes[id]);
  const selectedPosition = selected ? getPosition(selected) : null;
  const ring = id => photoMap.get(id)?.colors.reduce((best, color) => !best || color.share > best.share ? color : best, null)?.hex;

  function tile(id) {
    const photo = photoMap.get(id);
    return photo ? <img src={photo.thumbnail_url} alt="" draggable="false" /> : <Icon name="color" />;
  }

  function move(event, id) {
    const current = gesture.current;
    if (current?.id !== id || current.pointer !== event.pointerId) return;
    if (!current.dragging && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6) return;
    current.dragging = true;
    const rect = stage.current.getBoundingClientRect();
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const x = clamp(nodes[id].x + (event.clientX - current.x) * 100 / rect.width, compact ? 16 : 13, compact ? 84 : 87);
    const y = clamp(nodes[id].y + (event.clientY - current.y) * 100 / rect.height, 7, 93);
    current.drop = { id, x, y };
    setPoint(current.drop);
  }

  function finish(id) {
    const drop = gesture.current?.drop;
    if (!drop) return;
    const distance = ({ x, y }) => Math.hypot(drop.x - x, drop.y - y);
    const closest = slots.reduce((best, slot, index) => distance(slot) < distance(slots[best]) ? index : best, 0);
    moveTo(id, closest);
    setPoint(null);
  }

  function moveTo(id, closest) {
    const replaced = Object.keys(order).find(key => order[key] === closest);
    setMoved(previous => ({
      ...previous, [id]: { compact, index: closest },
      ...(replaced && replaced !== id ? { [replaced]: { compact, index: order[id] } } : {}),
    }));
  }

  function findSlot(axis, delta) {
    if (!adjusted) return null;
    const other = axis === 'x' ? 'y' : 'x';
    const origin = nodes[adjusted];
    const choices = slots.map((slot, index) => ({ slot, index })).filter(({ slot }) =>
      (slot[axis] - origin[axis]) * delta > 0 && slot[other] === origin[other]);
    choices.sort((left, right) => Math.abs(left.slot[axis] - origin[axis]) - Math.abs(right.slot[axis] - origin[axis]));
    return choices[0]?.index ?? null;
  }

  return <div className="diagram">
    <div className={'graph-stage' + (compact ? ' graph-compact' : '')} ref={stage}
    onPointerLeave={() => { setOver(null); if (!gesture.current?.dragging) gesture.current = null; }}>
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" role="presentation" aria-hidden="true">
      {connections.map((connection, index) => {
        const { left, right, score } = connection;
        const start = getPosition(left);
        const end = getPosition(right);
        const active = !focus || left === focus || right === focus;
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const bend = (index % 2 ? -1 : 1) * (left ? 1.8 : 1.15);
        const curveX = (start.x + end.x) * 5 - bend * dy;
        const curveY = (start.y + end.y) * 5 + bend * dx;
        return <path key={(left ?? 'seed') + right}
          d={`M ${start.x * 10} ${start.y * 10} Q ${curveX} ${curveY} ${end.x * 10} ${end.y * 10}`}
          fill="none" vectorEffect="non-scaling-stroke" stroke="currentColor"
          strokeWidth={0.8 + score * 2} opacity={active ? 0.3 + score * 0.65 : 0.12} />;
      })}
    </svg>
    <button type="button" className="graph-node graph-center" title={result.seed.title}
      aria-label={'Starting point: ' + result.seed.title} aria-pressed={selected === null}
      style={{ left: '50%', top: '50%', '--node-ring': ring(result.seed.id) }} onClick={() => setSelected(null)}>
      {tile(result.seed.id)}
    </button>
    {result.matches.map(match => {
      const position = getPosition(match.id);
      return <button type="button" key={match.id} className={'graph-node' + (point?.id === match.id ? ' dragging' : '')}
        title={match.title} style={{ left: position.x + '%', top: position.y + '%', '--node-ring': ring(match.id) }}
        aria-label={match.title} aria-pressed={selected === match.id}
        onPointerEnter={() => setOver(match.id)} onPointerLeave={() => setOver(null)}
        onFocus={() => setOver(match.id)} onBlur={() => setOver(null)}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          gesture.current = { id: match.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => move(event, match.id)}
        onPointerUp={() => finish(match.id)}
        onPointerCancel={() => { gesture.current = null; setPoint(null); }}
        onClick={event => {
          if (!event.detail || !gesture.current?.dragging) setSelected(match.id);
          gesture.current = null;
        }}>{tile(match.id)}</button>;
    })}
    {selectedPosition && <span aria-hidden="true"
      className={'graph-tap-title' + (selectedPosition.y > 27 ? ' above' : '')}
      style={{ top: selectedPosition.y + '%' }}>{featured.title}</span>}
    </div>
    <div className="graph-selection">
      <div aria-live="polite"><h2>{featured.title}</h2>
        {featuredPhoto && <p><JournalDate value={featuredPhoto.created_at} /></p>}
        {featured.reasons && <p>{featured.reasons.join(' · ')}</p>}
      </div>
      <div className="actions">
        {selected && <button type="button" onClick={() => recenter(featured.id)}>Recenter here</button>}
        {featuredPhoto && <button type="button" className="primary" onClick={() => inspect(featured.id)}>Open palette</button>}
      </div>
    </div>
    {result.matches.length > 0 && <Disclosure icon="adjust" title="Rearrange nodes without dragging">
      <div className="crop-adjust">
        <SelectField label="Palette label" value={adjusted} onChange={event => setAdjusted(event.target.value)}>
          <option value="">Choose a palette</option>
          {result.matches.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        </SelectField>
        <div className="actions" role="group" aria-label="Move graph label">
          {[['x', -1, 'prev', 'left'], ['y', -1, 'up', 'up'], ['y', 1, 'down', 'down'], ['x', 1, 'next', 'right']]
            .map(([axis, delta, icon, label]) => {
              const position = findSlot(axis, delta);
              return <IconButton key={label} icon={icon} label={'Move label ' + label} disabled={position === null}
                onClick={() => {
                  moveTo(adjusted, position);
                  const item = result.matches.find(match => match.id === adjusted);
                  setAnnouncement(`${item.title} moved ${label}. Position ${Math.round(slots[position].x)}% across, ${Math.round(slots[position].y)}% down.`);
                }} />;
            })}
        </div>
      </div>
      <span className="sr-only" role="status">{announcement}</span>
    </Disclosure>}
  </div>;
}

function Results({ matches, inspect, recenter }) {
  if (!matches.length) return <p className="muted">No related palettes here yet.</p>;
  return <ol className="graph-results">{matches.map(match => <li key={match.id}>
    <div><button className="link" onClick={() => recenter(match.id)}>{match.title}</button>
      <p className="muted">{match.reasons.join(' · ')}</p></div>
    <IconButton icon="journal" label={'Open ' + match.title} onClick={() => inspect(match.id)} />
  </li>)}</ol>;
}

export function Graph({ photos, seed, setSeed, inspect, add }) {
  const [result, setResult] = useState(null);
  const [dictionary, setDictionary] = useState(null);
  const [family, setFamily] = useState('');
  const [error, setError] = useState('');
  const [showList, setShowList] = useState(false);
  const [dictionaryError, setDictionaryError] = useState('');
  const activeSeed = seed || (photos.length ? { kind: 'photo', id: photos[0].id } : null);
  const feelings = groupFeelings(photos).filter(item => item.id);

  useEffect(() => {
    const controller = new AbortController();
    api('/graph/dictionary', { signal: controller.signal }).then(setDictionary).catch(failure => {
      if (failure.name !== 'AbortError') setDictionaryError(failure.message);
    });
    return () => controller.abort();
  }, [photos]);

  useEffect(() => {
    if (!activeSeed) return;
    const controller = new AbortController();
    setError('');
    setResult(null);
    const params = new URLSearchParams({ [activeSeed.kind]: activeSeed.id });
    if (family) params.set('family', family);
    api('/graph?' + params, { signal: controller.signal }).then(setResult).catch(failure => {
      if (failure.name !== 'AbortError') setError(failure.message);
    });
    return () => controller.abort();
  }, [activeSeed?.kind, activeSeed?.id, family, photos]);

  function recenter(id) { setSeed({ kind: 'photo', id }); }

  if (!photos.length) return <section>
    <div className="title-row"><h1>Color graph</h1></div>
    <EmptyState icon="graph" title="Your colors will connect here" action="Add a palette" onAction={add}>
      Add a palette to start exploring the colors and feelings in your journal.
    </EmptyState>
  </section>;

  return <section>
    <div className="title-row"><h1>Color graph</h1>
      <div className="heading-actions graph-view-toggle" role="group" aria-label="Graph display">
        <button type="button" aria-label="Show graph" aria-pressed={!showList} onClick={() => setShowList(false)}><Icon name="graph" /> Graph</button>
        <button type="button" aria-label="Show results as a list" aria-pressed={showList} onClick={() => setShowList(true)}><Icon name="list" /> List</button>
      </div>
    </div>
    <div className="graph-filters">
      <SelectField label="Start from a palette" value={activeSeed?.kind === 'photo' ? activeSeed.id : ''}
        onChange={event => { if (event.target.value) recenter(event.target.value); }}>
        <option value="">Choose a palette</option>{photos.map(photo => <option key={photo.id} value={photo.id}>{photo.title}</option>)}
      </SelectField>
      <SelectField label="Search by feeling" value={activeSeed?.kind === 'mood' ? activeSeed.id.toLowerCase() : ''}
        onChange={event => { if (event.target.value) setSeed({ kind: 'mood', id: event.target.value }); }}>
        <option value="">Choose a feeling</option>{feelings.map(feeling => <option key={feeling.id} value={feeling.id}>{feeling.name}</option>)}
      </SelectField>
      <SelectField label="Color family" value={family} onChange={event => setFamily(event.target.value)}>
        <option value="">Any family</option>{families.map(name => <option key={name}>{name}</option>)}
      </SelectField>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : !result ? <p className="muted" role="status">Finding connections…</p> :
      <>
        <p className="muted graph-caption" role="status">{result.mode === 'direct' ? 'Direct color and feeling matches' : 'Matches across your color graph'}
          {' · '}{result.matches.length} {result.matches.length === 1 ? 'result' : 'results'}</p>
        {!showList && <>
          <p className="muted graph-help">Tap or select a photo to see its full title and connections. Drag a photo to rearrange the graph.</p>
          <Diagram key={result.seed.kind + result.seed.id + family} result={result} recenter={recenter} inspect={inspect} photos={photos} />
        </>}
        {showList ? <Results matches={result.matches} inspect={inspect} recenter={recenter} /> :
          <Disclosure icon="info" title="Why these palettes?">
            <Results matches={result.matches} inspect={inspect} recenter={recenter} />
          </Disclosure>}
      </>}
    <section className="dictionary">
      <h2>Your color dictionary</h2>
      {dictionaryError && <p className="error" role="alert">{dictionaryError}</p>}
      {dictionary && (dictionary.length ? <div className="dictionary-grid">{dictionary.map(entry =>
        <section key={entry.mood}>
          <button className="link" onClick={() => setSeed({ kind: 'mood', id: entry.mood })}>{entry.mood}</button>
          <ul>{entry.colors.map(group => <li key={group.id} title={group.photos + ' palettes'}>
            <span style={{ backgroundColor: group.hex }} aria-hidden="true" /> <code>{group.hex}</code>
            <small>{group.family}</small>
          </li>)}</ul>
        </section>)}</div> : <p className="muted">Add a feeling to a palette to start your dictionary.</p>)}
    </section>
  </section>;
}
