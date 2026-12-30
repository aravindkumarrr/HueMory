import { useEffect, useRef, useState } from 'react';
import { PageHeader, PaletteStrip } from './components';
import { Icon, IconButton } from './icons';
import slides from './slides.json';

export function Intro({ onNew, onLogin, tint }) {
  return <section className="intro">
    <div className="intro-copy">
      <p className="eyebrow"><Icon name="journal" /> A private color journal</p>
      <PageHeader title="Remember the colors you notice." />
      <p className="lead">Photograph a scene, save its palette, and give it a feeling. Find it again by the mood it left behind or the color you remember.</p>
      <div className="actions">
        <button className="primary" onClick={onNew}>Create your journal <Icon name="next" /></button>
        <button className="link" onClick={onLogin}>Log in</button>
      </div>
    </div>
    <SampleCarousel tint={tint} />
  </section>;
}

export function SampleCarousel({ tint }) {
  const [{ index, previous, direction }, setSlide] = useState({ index: 0, previous: null, direction: 1 });
  const frame = useRef(null);
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const current = slides[index];
  useEffect(() => {
    tint?.(current.tint);
    for (const step of [-1, 1]) {
      const image = new Image();
      image.src = slides[(index + step + slides.length) % slides.length].src;
    }
  }, [index, current, tint]);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => move(1), 3000);
    return () => clearTimeout(timer);
  }, [playing, index]);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pause = event => { if (event.matches) setPlaying(false); };
    preference.addEventListener('change', pause);
    return () => preference.removeEventListener('change', pause);
  }, []);

  function move(step) {
    setSlide(last => ({ index: (last.index + step + slides.length) % slides.length, previous: last.index, direction: step }));
  }

  function tilt(event) {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    frame.current?.style.setProperty('--tilt-x', (2.5 - 5 * (event.clientY - bounds.top) / bounds.height) + 'deg');
    frame.current?.style.setProperty('--tilt-y', (5 * (event.clientX - bounds.left) / bounds.width - 2.5) + 'deg');
  }

  function resetTilt() {
    frame.current?.style.removeProperty('--tilt-x');
    frame.current?.style.removeProperty('--tilt-y');
  }

  return <div className="carousel-shell" onPointerMove={tilt} onPointerLeave={resetTilt}>
    <figure ref={frame} className="example carousel" aria-label="Sample color journal entries" aria-roledescription="carousel"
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
        <div className="carousel-photo" key={index} style={{ '--slide-direction': direction }}>
          {previous !== null && <SlideImage slide={slides[previous]} className="carousel-outgoing" hidden />}
          <SlideImage slide={current} className={previous === null ? '' : 'carousel-incoming'} />
        </div>
        <PaletteStrip colors={current.colors} className="example-strip" />
        <div className="sample-caption"><span>{current.title}</span><span className="muted">{current.feelings.join(' · ')}</span></div>
        <div className="example-values" aria-hidden="true">
          {current.colors.map(color => <span key={color.hex}>{color.hex}</span>)}
        </div>
      </div>
    </figure>
  </div>;
}

function SlideImage({ slide, className, hidden }) {
  return <div className={'carousel-frame ' + className} aria-hidden={hidden}>
    <img src={slide.src} alt={hidden ? '' : slide.alt} className={slide.row === null ? '' : 'photo-sheet'}
      style={slide.row === null ? undefined : { top: -100 * slide.row + '%' }} />
  </div>;
}
