import { useMemo, useState } from 'react';
import { JournalDate, PageHeader, PaletteStrip } from './components';
import { Icon } from './icons';
import { GraphFeelings } from './GraphFeelings';
import { groupFeelings } from './Journal';
import { chartNodes, polar, sectorAngle, sectors, wheelRadius, wheelSize } from './wheelLayout';

function sharedColor(left, right) {
  let closest = null;
  for (const a of left.swatches) {
    for (const b of right.swatches) {
      const distance = Math.hypot(...a.lab.map((value, index) => value - b.lab[index]));
      if (distance <= .055 && (!closest || distance < closest.distance)) closest = { hex: a.hex, distance };
    }
  }
  return closest;
}

function connectionPath(source, target, index, count) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.hypot(dx, dy) || 1;
  const spread = index - (count - 1) / 2;
  const bend = Math.min(37, length * .38) * Math.tanh(spread / 2);
  const x = (source.x + target.x) / 2 - dy / length * bend;
  const y = (source.y + target.y) / 2 + dx / length * bend;
  return `M ${source.x} ${source.y} Q ${x} ${y} ${target.x} ${target.y}`;
}

function WheelGuides() {
  const center = wheelSize / 2;
  return <>
    {[1 / 3, 2 / 3, 1].map(ring => <circle className="map-guide" key={ring}
      cx={center} cy={center} r={ring * wheelRadius} />)}
    {sectors.map((label, index) => {
      const [x, y] = polar(sectorAngle(index + .5), wheelRadius);
      const [lx, ly] = polar(sectorAngle(index), wheelRadius + 22);
      return <g key={label}>
        <line className="map-guide map-sector" x1={center} y1={center} x2={x} y2={y} />
        <text x={lx} y={ly} textAnchor="middle" dominantBaseline="middle">{label}</text>
      </g>;
    })}
  </>;
}

export function ColorGraph({ photos, inspect }) {
  const [selectedFeelings, setSelectedFeelings] = useState([]);
  const [id, setId] = useState(null);
  const [previewId, setPreviewId] = useState(null);
  const [layout, setLayout] = useState(() => matchMedia('(max-width: 670px)').matches ? 'list' : 'wheel');
  const nodes = useMemo(() => chartNodes(photos), [photos]);
  const feelings = useMemo(() => groupFeelings(photos).filter(item => item.id), [photos]);
  const matched = node => !selectedFeelings.length || node.photo.moods.some(mood => selectedFeelings.includes(mood.toLowerCase()));
  const available = nodes.filter(matched);
  const availableIds = new Set(available.map(node => node.photo.id));
  const active = available.find(node => node.photo.id === id);
  const preview = available.find(node => node.photo.id === previewId) || active;
  const photo = preview?.photo;
  const links = active && !active.photo.private_memory ? available.flatMap(node => {
    if (node === active || node.photo.private_memory) return [];
    const shared = sharedColor(active, node);
    return shared ? [{ node, ...shared }] : [];
  }).sort((left, right) => left.distance - right.distance).slice(0, 12)
    .sort((a, b) => Math.atan2(a.node.y - active.y, a.node.x - active.x)
      - Math.atan2(b.node.y - active.y, b.node.x - active.x)) : [];

  function select(node) {
    setId(current => node && current !== node.photo.id ? node.photo.id : null);
    setPreviewId(null);
  }

  function nearest(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const scale = wheelSize / bounds.width;
    const x = (event.clientX - bounds.left) * scale;
    const y = (event.clientY - bounds.top) * scale;
    let best = null;
    let distance = 20 * scale;
    for (const node of available) {
      const separation = Math.hypot(x - node.x, y - node.y);
      const mouseReach = node.dotSize / 2 + 5 * scale;
      if (separation < distance && (event.pointerType === 'touch' || separation <= mouseReach)) {
        distance = separation;
        best = node;
      }
    }
    return best;
  }

  return <section className="color-graph">
    <PageHeader title="Color graph" />
    {nodes.length === 0 ? <p className="status">Drop a photo or color to start your map.</p> : <>
      <div className="graph-toolbar">
        <div className="graph-view-switch" role="group" aria-label="Palette view">
          <button type="button" aria-pressed={layout === 'wheel'} onClick={() => setLayout('wheel')}>
            <Icon name="graph" /> Wheel
          </button>
          <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>
            <Icon name="list" /> Palette list
          </button>
        </div>
        {!!feelings.length && <GraphFeelings feelings={feelings} selected={selectedFeelings} change={setSelectedFeelings} />}
      </div>
      {layout === 'wheel' ? <>
        <p id="color-graph-guide">Hue sets the angle. Greys and soft colors gather at the center, and vivid colors sit farther out.</p>
        <div className="color-map-layout">
          <div className="color-map" role="group" aria-label="Palette nodes" aria-describedby="color-graph-guide"
            onPointerMove={event => {
              if (event.pointerType === 'touch') return;
              const node = nearest(event);
              setPreviewId(node?.photo.id || null);
            }}
            onPointerLeave={() => setPreviewId(null)}
            onClick={event => { if (event.detail) select(nearest(event)); }}
            onKeyDown={event => { if (event.key === 'Escape') select(null); }}>
            <svg viewBox={'0 0 ' + wheelSize + ' ' + wheelSize} aria-hidden="true">
              <WheelGuides />
              {links.map(({ node, hex }, index) => {
                const path = connectionPath(active, node, index, links.length);
                return <g key={node.photo.id}>
                  <path className="map-line-outline" d={path} />
                  <path className="map-line" stroke={hex} d={path} />
                </g>;
              })}
            </svg>
            {nodes.map(node => <button type="button" className="map-node" key={node.photo.id}
              aria-label={node.photo.title} aria-pressed={active === node}
              disabled={!availableIds.has(node.photo.id)} data-preview={preview === node}
              style={{ left: 100 * node.x / wheelSize + '%', top: 100 * node.y / wheelSize + '%',
                '--map-size': 100 * node.dotSize / wheelSize + 'cqi',
                '--map-fill': node.swatches[0].hex, '--map-ring': (node.swatches[1] || node.swatches[0]).hex }}
              onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreviewId(node.photo.id); }}
              onBlur={() => setPreviewId(null)}
              onClick={event => { if (!event.detail) select(node); }}><span /></button>)}
          </div>
          <aside className="map-selection" aria-label="Palette preview">
            {photo ? <>
              <div className="map-preview-art">
                {photo.thumbnail_url ? <img src={photo.thumbnail_url} alt={photo.title} /> : <PaletteStrip names={photo.color_names} colors={photo.colors} />}
              </div>
              {photo.thumbnail_url && <PaletteStrip names={photo.color_names} colors={photo.colors} />}
              <div className="map-preview-info">
                <h2>{photo.title}</h2>
                <p><JournalDate value={photo.entry_at || photo.created_at} />{photo.moods.length ? ' · ' + photo.moods.join(' · ') : ''}</p>
                <button className="primary" type="button" onClick={() => inspect(photo.id)}>Open palette <Icon name="next" /></button>
              </div>
              {!!links.length && <div className="map-connections">
                <h3>Shared colors with {active.photo.title}</h3>
                <ul>{links.map(({ node, hex }) => <li key={node.photo.id}>
                  <span className="map-shared-color" aria-hidden="true" style={{ backgroundColor: hex }} />
                  <button className="link" type="button" onClick={() => select(node)}>{node.photo.title}</button>
                </li>)}</ul>
              </div>}
            </> : <div className="map-preview-placeholder">
              <Icon name="image" />
              <p>Hover to preview a palette. Select a dot to see shared colors.</p>
            </div>}
          </aside>
        </div>
      </> : <ul className="map-palette-list" aria-label="Palettes">
        {available.map(({ photo }) => <li key={photo.id}>
          <button type="button" className="map-palette-row" onClick={() => inspect(photo.id)}>
            <span className="map-list-photo">{photo.thumbnail_url
              ? <img src={photo.thumbnail_url} alt="" loading="lazy" /> : <PaletteStrip names={photo.color_names} colors={photo.colors} />}</span>
            <span className="map-list-label"><strong>{photo.title}</strong>
              <small><JournalDate value={photo.entry_at || photo.created_at} />{photo.moods.length ? ' · ' + photo.moods.join(' · ') : ''}</small>
            </span>
            <span className="map-list-swatches"><PaletteStrip names={photo.color_names} colors={photo.colors} /></span>
            <Icon name="next" />
          </button>
        </li>)}
      </ul>}
      {!available.length && <p className="status" role="status">No palettes match those feelings.</p>}
    </>}
  </section>;
}
