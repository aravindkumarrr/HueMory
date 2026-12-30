import { useState } from 'react';
import { Checks, PageHeader, SelectField } from './components';
import { PhotoGrid } from './Journal';

function top(values, count = 5) {
  const totals = new Map();
  values.forEach(value => totals.set(value, (totals.get(value) || 0) + 1));
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, count);
}

export function Recap({ photos, collections, open }) {
  const years = [...new Set(photos.filter(item => !item.private_memory)
    .map(item => new Date(item.entry_at || item.created_at).getFullYear()))].sort((a, b) => b - a);
  const [year, setYear] = useState(years[0] || new Date().getFullYear());
  const [month, setMonth] = useState('');
  const [include, setInclude] = useState({ feelings: true, collections: true, photos: true });
  const [removed, setRemoved] = useState([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const period = month ? new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(new Date(year, Number(month), 1)) : String(year);
  const recent = photos.filter(item => {
    const date = new Date(item.entry_at || item.created_at);
    return !item.private_memory && date.getFullYear() === year && (!month || date.getMonth() === Number(month));
  });
  const colors = top(recent.flatMap(item => [...new Set(item.colors.map(color => item.color_names?.[color.hex] || color.hex))]));
  const feelings = top(recent.flatMap(item => item.moods));
  const boards = top(recent.flatMap(item => item.collection_ids)).map(([id, count]) => [collections.find(row => row.id === id)?.name, count]).filter(([name]) => name);
  const representatives = new Map(recent.flatMap(item => item.colors.map(color => [item.color_names?.[color.hex] || color.hex, color.hex])));
  const moments = recent.filter(photo => !removed.includes(photo.id) && photo.thumbnail_url).slice(0, 6);
  const monthNames = new Intl.DateTimeFormat(undefined, { month: 'long' });
  const activity = top(recent.map(item => monthNames.format(new Date(item.entry_at || item.created_at))), 3);

  async function download() {
    setBusy(true); setNotice('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1000; canvas.height = include.photos && moments.length ? 1150 : 650;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#f8f6f2'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#1c1c1c'; ctx.font = '42px Georgia';
      ctx.fillText('HueMory · ' + period, 50, 85);
      ctx.font = '23px sans-serif'; ctx.fillText(recent.length + ' palettes', 50, 128);
      colors.forEach(([name, count], index) => {
        const at = 50 + index * 180;
        ctx.fillStyle = representatives.get(name); ctx.fillRect(at, 165, 166, 130);
        ctx.fillStyle = '#1c1c1c'; ctx.font = '18px sans-serif'; ctx.fillText(name + ' · ' + count, at, 325, 170);
      });
      let y = 385;
      for (const [enabled, label, rows] of [[include.feelings, 'Feelings', feelings], [include.collections, 'Collections', boards], [true, 'Activity', activity]]) {
        if (enabled && rows.length) {
          ctx.fillText(label + ' · ' + rows.map(([name, count]) => name + ' (' + count + ')').join('  /  '), 50, y, 900);
          y += 37;
        }
      }
      if (include.photos) for (const [index, item] of moments.entries()) {
        const response = await fetch(item.thumbnail_url);
        if (!response.ok) continue;
        const image = await createImageBitmap(await response.blob());
        const factor = Math.min(280 / image.width, 250 / image.height);
        ctx.drawImage(image, 50 + (index % 3) * 300, 540 + Math.floor(index / 3) * 275, image.width * factor, image.height * factor);
        image.close();
      }
      const link = document.createElement('a');
      link.href = canvas.toDataURL('image/png'); link.download = 'huemory-recap-' + year + '.png'; link.click();
    } catch (failure) { setNotice(failure.message || 'The recap could not be downloaded.'); }
    finally { setBusy(false); }
  }

  return <section><PageHeader title="Recaps" />
    <div className="recap-toolbar">
      <SelectField label="Year" value={year} onChange={event => setYear(Number(event.target.value))}>
        {(years.length ? years : [year]).map(value => <option key={value}>{value}</option>)}
      </SelectField>
      <SelectField label="Period" value={month} onChange={event => setMonth(event.target.value)}>
        <option value="">Full year</option>{Array.from({ length: 12 }, (_, index) => <option key={index} value={index}>{monthNames.format(new Date(year, index, 1))}</option>)}
      </SelectField>
      <button className="primary" type="button" disabled={!recent.length || busy} onClick={download}>Download recap</button>
    </div>
    <div className="recap-section"><h2>{period}</h2><p>{recent.length} palettes</p>
      <div className="recap-colors">{colors.map(([name, count]) => <div key={name}>
        <span style={{ backgroundColor: representatives.get(name) }} /><small>{name} · {count}</small>
      </div>)}</div>
      <Checks legend="Include in recap" values={['feelings', 'collections', 'photos'].map(value => ({ value, label: 'Show ' + value }))}
        selected={Object.keys(include).filter(key => include[key])}
        onChange={values => setInclude(Object.fromEntries(Object.keys(include).map(key => [key, values.includes(key)])))} />
      {include.feelings && !!feelings.length && <p>Feelings · {feelings.map(([name, count]) => name + ' (' + count + ')').join(', ')}</p>}
      {include.collections && !!boards.length && <p>Collections · {boards.map(([name, count]) => name + ' (' + count + ')').join(', ')}</p>}
      {!!activity.length && <p>Most active · {activity.map(([name, count]) => name + ' (' + count + ')').join(', ')}</p>}
      {include.photos && !!moments.length && <>
        <PhotoGrid items={moments} open={open} paged={false} />
        <div className="recap-toolbar">{moments.map(photo => <button type="button" key={photo.id}
          onClick={() => setRemoved([...removed, photo.id])}>Hide {photo.title}</button>)}</div>
        {!!removed.length && <button type="button" className="link" onClick={() => setRemoved([])}>Reset photo picks</button>}
      </>}
    </div>
    {notice && <p className="error" role="alert">{notice}</p>}
  </section>;
}
