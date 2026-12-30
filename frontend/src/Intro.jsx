import { useEffect, useState } from 'react';
import { PaletteStrip } from './components';
import { Icon, IconButton } from './icons';
import slides from './slides.json';

export function Intro({ onNew, onLogin, tint }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [hovered, setHovered] = useState(false);
  const current = slides[index];
  useEffect(() => {
    tint(current.tint);
    const next = new Image();
    next.src = slides[(index + 1) % slides.length].src;
  }, [index, current, tint]);
  useEffect(() => {
    if (!playing || hovered) return;
    const timer = setTimeout(() => setIndex((index + 1) % slides.length), 8000);
    return () => clearTimeout(timer);
  }, [playing, hovered, index]);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pause = event => { if (event.matches) setPlaying(false); };
    preference.addEventListener('change', pause);
    return () => preference.removeEventListener('change', pause);
  }, []);

  function move(step) {
    setIndex((index + step + slides.length) % slides.length);
  }

  return <section className="intro">
    <div className="intro-copy">
      <p className="eyebrow"><Icon name="journal" /> A private color journal</p>
      <h1>Remember the colors you notice.</h1>
      <p className="lead">Photograph a scene, save its palette, and give it a feeling. Find it again by the mood it left behind or the color you remember.</p>
      <div className="actions">
        <button className="primary" onClick={onNew}>Create your journal <Icon name="next" /></button>
        <button className="link" onClick={onLogin}>Log in</button>
      </div>
    </div>
    <figure className="example carousel" aria-label="Sample color journal entries" aria-roledescription="carousel"
      onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget) && event.target.matches(':focus-visible')) setPlaying(false);
      }}>
      <div className="example-index">
        <span>Sample journal</span>
        <div className="carousel-controls">
          <span>{index + 1} / {slides.length}</span>
          <IconButton icon="prev" label="Previous sample" onClick={() => move(-1)} />
          <IconButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause samples' : 'Play samples'}
            onClick={() => setPlaying(!playing)} />
          <IconButton icon="next" label="Next sample" onClick={() => move(1)} />
        </div>
      </div>
      <div aria-live={playing ? 'off' : 'polite'}>
        <div className={'carousel-photo' + (index ? ' reveal' : '')} key={index}>
          <img src={current.src} alt={current.alt} className={current.row === null ? '' : 'photo-sheet'}
            style={current.row === null ? undefined : { top: -100 * current.row + '%' }} />
        </div>
        <PaletteStrip colors={current.colors} className="example-strip" />
        <div className="sample-caption"><span>{current.title}</span><span className="muted">{current.feelings.join(' · ')}</span></div>
        <div className="example-values" aria-hidden="true">
          {current.colors.map(color => <span key={color.hex}>{color.hex}</span>)}
        </div>
      </div>
    </figure>
  </section>;
}
