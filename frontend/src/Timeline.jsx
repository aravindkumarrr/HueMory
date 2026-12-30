import { useRef, useState } from 'react';
import { PageHeader, SelectField } from './components';
import { mainColors } from './palette';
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
  const [year, setYear] = useState('');
  const [focusDay, setFocusDay] = useState(today.getDate());
  const calendar = useRef(null);
  const days = new Map();
  for (const photo of photos) {
    const day = dayKey(new Date(photo.entry_at || photo.created_at));
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(photo);
  }
  const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const memories = photos.filter(photo => {
    const date = new Date(photo.entry_at || photo.created_at);
    return !photo.private_memory && date.getFullYear() < today.getFullYear() &&
      date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  });
  const years = [...new Set(memories.map(photo => String(new Date(photo.entry_at || photo.created_at).getFullYear())))];
  const selectedPhotos = selected ? days.get(dayKey(selected)) || [] : [];

  function move(delta) {
    setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
    setSelected(null);
    setFocusDay(1);
  }

  return <section>
    <PageHeader title="Timeline" />
    <div className="calendar-heading panel-heading">
      <h2 aria-live="polite">{monthLabel.format(month)}</h2>
      <div className="actions">
        <IconButton icon="prev" label="Previous month" onClick={() => move(-1)} />
        <IconButton icon="next" label="Next month" onClick={() => move(1)} />
      </div>
    </div>
    <div className="calendar-grid" ref={calendar} role="group" aria-label={monthLabel.format(month)}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <span className="calendar-weekday" key={day}>{day}</span>)}
      {Array.from({ length: month.getDay() }, (_, index) => <span aria-hidden="true" key={'blank-' + index} />)}
      {Array.from({ length: lastDay }, (_, index) => {
        const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
        const items = days.get(dayKey(date)) || [];
        const palettes = items.map(item => {
          const ordered = mainColors(item.colors).map(color => ({ ...color, name: item.color_names?.[color.hex] || color.hex }));
          const titleParts = item.title.toLowerCase().split(' · ');
          const named = ordered.find(color => titleParts.includes(color.name.toLowerCase()));
          return named ? [named, ...ordered.filter(color => color !== named)] : ordered;
        });
        const colors = [...new Map([...palettes.map(palette => palette[0]),
          ...mainColors(palettes.flatMap(palette => palette.slice(1)))].map(color => [color.hex, color])).values()];
        const visible = colors.slice(0, 5);
        return <div className="calendar-day" key={index}>
          <button type="button" data-day={index + 1} aria-current={dayKey(date) === dayKey(today) ? 'date' : undefined}
            tabIndex={focusDay === index + 1 ? 0 : -1}
            onKeyDown={event => {
              const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
              if (!delta) return;
              event.preventDefault();
              const target = new Date(month.getFullYear(), month.getMonth(), index + 1 + delta);
              setFocusDay(target.getDate());
              setMonth(new Date(target.getFullYear(), target.getMonth(), 1));
              requestAnimationFrame(() => calendar.current?.querySelector('[data-day="' + target.getDate() + '"]')?.focus());
            }} aria-pressed={selected && dayKey(selected) === dayKey(date) ? true : false}
            aria-label={`${fullDate.format(date)}, ${items.length} ${items.length === 1 ? 'palette' : 'palettes'}. ${visible.map(color => color.name).join(', ')}${colors.length > 5 ? ', and more colors' : ''}`}
            onClick={() => { setFocusDay(index + 1); setSelected(items.length ? date : null); }}>
            {index + 1}<span className="calendar-swatches" aria-hidden="true">
              {visible.map(color => <span key={color.hex} title={color.name} style={{ backgroundColor: color.hex }} />)}
              {colors.length > 5 && <b title="More colors">+</b>}
            </span>
          </button>
        </div>;
      })}
    </div>
    {selected && <section className="timeline-entries"><h2>{fullDate.format(selected)}</h2><PhotoGrid items={selectedPhotos} open={open} /></section>}
    {memories.length > 0 && <section className="timeline-entries">
      <div className="panel-heading"><h2>On this day</h2>
        {years.length > 1 && <SelectField label="Memory year" value={year} onChange={event => setYear(event.target.value)}>
          <option value="">All years</option>{years.map(value => <option key={value}>{value}</option>)}
        </SelectField>}
      </div>
      <PhotoGrid items={memories.filter(photo => !year || String(new Date(photo.entry_at || photo.created_at).getFullYear()) === year)} open={open} />
    </section>}
  </section>;
}
