import { useState } from 'react';
import { PaletteStrip } from './components';
import { IconButton } from './icons';
import { PhotoGrid } from './Journal';

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

function dayKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
}

export function Timeline({ photos, open }) {
  const today = new Date();
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState(null);
  const days = new Map();
  for (const photo of photos) {
    const day = dayKey(new Date(photo.entry_at || photo.created_at));
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(photo);
  }
  const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const lastYear = today.getFullYear() - 1;
  const sameMonthLastYear = new Date(lastYear, today.getMonth() + 1, 0).getDate();
  const anniversary = new Date(lastYear, today.getMonth(), Math.min(today.getDate(), sameMonthLastYear));
  const memories = (days.get(dayKey(anniversary)) || []).filter(photo => !photo.private_memory);
  const selectedPhotos = selected ? days.get(dayKey(selected)) || [] : [];

  function move(delta) {
    setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
    setSelected(null);
  }

  return <section>
    <div className="title-row"><h1>Timeline</h1></div>
    <div className="calendar-heading panel-heading">
      <h2>{monthLabel.format(month)}</h2>
      <div className="actions">
        <IconButton icon="prev" label="Previous month" onClick={() => move(-1)} />
        <IconButton icon="next" label="Next month" onClick={() => move(1)} />
      </div>
    </div>
    <div className="calendar-grid" aria-label={monthLabel.format(month)}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <span className="calendar-weekday" key={day}>{day}</span>)}
      {Array.from({ length: month.getDay() }, (_, index) => <span aria-hidden="true" key={'blank-' + index} />)}
      {Array.from({ length: lastDay }, (_, index) => {
        const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
        const items = days.get(dayKey(date)) || [];
        return <div className="calendar-day" key={index}>
          {items.length ? <button type="button" aria-pressed={selected && dayKey(selected) === dayKey(date) ? true : false}
            aria-label={`${fullDate.format(date)}, ${items.length} ${items.length === 1 ? 'palette' : 'palettes'}`}
            onClick={() => setSelected(date)}>
            {index + 1}<PaletteStrip colors={items.flatMap(item => item.colors)} />
          </button> : <span>{index + 1}</span>}
        </div>;
      })}
    </div>
    {selected && <section className="timeline-entries"><h2>{fullDate.format(selected)}</h2><PhotoGrid items={selectedPhotos} open={open} /></section>}
    {memories.length > 0 && <section className="timeline-entries">
      <h2>A year ago today</h2>
      <PhotoGrid items={memories} open={open} />
    </section>}
  </section>;
}
