import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { flushSync } from 'react-dom';
import { Commands } from './Commands';
import { Recap } from './Recap';
import { Favorites, Trash } from './JournalTools';
import { PageHeader } from './components';
import { ColorGraph } from './ColorGraph';
import { UnlockJournal } from './JournalLock';
import { accentColors } from './palette';
import { Editor } from './Editor';
import { Related } from './Graph';
import { Icon } from './icons';
import { Intro } from './Intro';
import { Collections, Detail, groupFeelings, Journal } from './Journal';
import { Profile } from './Profile';
import { Recovery } from './Recovery';
import { useRoutes } from './routing';
import { Timeline } from './Timeline';
import { QuickDrop, SaySheet } from './QuickDrop';

const publicViews = new Set(['welcome', 'login', 'signup', 'forgot-password', 'reset-password']);

function NavAction({ icon, label, className = '', children, ...props }) {
  return <span className="nav-action">
    <button type="button" className={'icon-button ' + className} aria-label={label} {...props}>
      {children || <Icon name={icon} />}
    </button>
    <span className="nav-reveal" aria-hidden="true">{label}</span>
  </span>;
}

export function App({ Auth }) {
  const [offline, setOffline] = useState(false);
  const [account, setAccount] = useState(undefined);
  const [collections, setCollections] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sheet, setSheet] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [moreNav, setMoreNav] = useState(false);
  const [commands, setCommands] = useState(false);
  const lockChannel = useRef(null);
  const [search, setSearch] = useState({ q: '', color: '', family: '', showColor: false, all: true });
  const [tint, setTint] = useState('#D3B796');
  const [theme, setTheme] = useState(() => localStorage.getItem('huemory-theme') ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const themeTransition = useRef(null);
  const dirty = useRef(false);
  const { route, go, back, from } = useRoutes(dirty);
  const main = useRef(null);
  const searchCache = useRef(null);
  const listLimits = useRef({});
  const collectionView = useRef({});
  const pageScroll = useRef({});
  const restoreScroll = useRef(null);
  const requested = useRef(null);
  const previous = useRef(route.path);
  const pendingFocus = useRef(false);
  const authenticated = Boolean(account);
  const view = route.section === 'palette' ? (route.action === 'edit' ? 'edit' : 'detail') : route.section;
  const landing = account === null && view === 'welcome';
  const activePhoto = photo?.id === route.id ? photo : null;
  const suggestions = groupFeelings(photos).filter(item => item.id).map(item => item.name);

  useEffect(() => {
    function loadSession() {
      api('/me', { quiet: true }).then(user => {
        setOffline(false); setHidden(user.controls?.journal_locked); setAccount(user);
      }).catch(failure => {
        if (!navigator.onLine && localStorage.getItem('huemory-offline-owner')) setOffline(true);
        else if (failure.status !== 401) setError(failure.message);
        setAccount(null);
      });
    }
    loadSession();
    window.addEventListener('online', loadSession);
    return () => window.removeEventListener('online', loadSession);
  }, []);

  useEffect(() => {
    if (account?.id) {
      if (account.controls?.pin_set) localStorage.removeItem('huemory-offline-owner');
      else localStorage.setItem('huemory-offline-owner', account.id);
    }
  }, [account?.id, account?.controls?.pin_set]);

  useEffect(() => {
    if (account === undefined || offline) return;
    if (!authenticated && !publicViews.has(view)) {
      requested.current = route.path;
      go('/login', { replace: true, force: true });
    } else if (authenticated && publicViews.has(view) && view !== 'reset-password') {
      go('/journal', { replace: true });
    }
  }, [account, route.path, offline]);

  useEffect(() => {
    if (!authenticated) return;
    function expired() {
      requested.current = route.path;
      setNotice('Your session expired. Sign in again to continue.');
      clearAccount();
      go('/login', { replace: true, force: true });
    }
    window.addEventListener('huemory:session-expired', expired);
    return () => window.removeEventListener('huemory:session-expired', expired);
  }, [authenticated, route.path]);

  useEffect(() => {
    if (!authenticated) return;
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('huemory-journal-gate') : null;
    lockChannel.current = channel;
    const locked = () => { setHidden(true); setPhoto(null); setPhotos([]); setCollections([]); setSheet(null); setCommands(false); searchCache.current = null; };
    const sync = () => api('/me').then(user => { if (user.controls?.journal_locked) locked(); else setHidden(false); }).catch(() => {});
    window.addEventListener('huemory:journal-locked', locked);
    window.addEventListener('focus', sync);
    if (channel) channel.onmessage = sync;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 5000);
    return () => {
      channel?.close();
      lockChannel.current = null;
      clearInterval(timer);
      window.removeEventListener('huemory:journal-locked', locked);
      window.removeEventListener('focus', sync);
    };
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated || hidden || !account.controls?.idle_minutes) return;
    let last = 0;
    const activity = () => {
      if (Date.now() - last < 10000) return;
      last = Date.now();
      api('/profile/pin/activity', { method: 'POST' }).catch(() => {});
    };
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    return () => {
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
    };
  }, [authenticated, hidden, account?.controls?.idle_minutes]);

  useEffect(() => {
    if (!authenticated || hidden) return;
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      api('/collections', { signal: controller.signal }),
      api('/photos/index', { signal: controller.signal }),
    ]).then(([boards, entries]) => {
      setCollections(boards);
      setPhotos(entries);
    }).catch(failure => {
      if (failure.name !== 'AbortError' && failure.status !== 401) setError(failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [authenticated, hidden]);

  useEffect(() => {
    if (!authenticated || hidden || route.section !== 'palette' || !route.id) return;
    const controller = new AbortController();
    api('/photos/' + encodeURIComponent(route.id), { signal: controller.signal }).then(setPhoto).catch(failure => {
      if (failure.name !== 'AbortError' && failure.status !== 401) setError(failure.message);
    });
    return () => controller.abort();
  }, [authenticated, hidden, route.section, route.id]);

  useEffect(() => {
    if (route.path !== previous.current) {
      previous.current = route.path;
      setMoreNav(false);
      pendingFocus.current = true;
      restoreScroll.current = pageScroll.current[route.path] || 0;
      setSheet(null);
    }
    if (!pendingFocus.current || account === undefined || (authenticated && loading)) return;
    const heading = main.current?.querySelector('h1');
    if (!heading) return;
    pendingFocus.current = false;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (restoreScroll.current !== null) {
      window.scrollTo(0, restoreScroll.current);
      restoreScroll.current = null;
    }
  }, [route.path, account, loading, activePhoto]);

  useEffect(() => {
    if (!authenticated || hidden) return;
    const shortcut = event => {
      if (event.altKey && event.shiftKey && event.code === 'KeyK' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        setCommands(true);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [authenticated, hidden]);

  function navigate(path, options) {
    if (go(path, options)) { setError(''); setSheet(null); }
  }

  function switchTheme(event) {
    if (themeTransition.current) return;
    const next = theme === 'dark' ? 'light' : 'dark';
    const apply = () => {
      setTheme(next);
      localStorage.setItem('huemory-theme', next);
    };
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply();
      return;
    }
    const button = event.currentTarget.getBoundingClientRect();
    const x = button.left + button.width / 2;
    const y = button.top + button.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const transition = document.startViewTransition(() => flushSync(apply));
    themeTransition.current = transition;
    transition.ready.then(() => document.documentElement.animate({
      clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
    }, { duration: 620, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
    transition.finished.catch(() => {}).finally(() => { themeTransition.current = null; });
  }

  async function lock() {
    if (!account.controls?.pin_set) {
      navigate('/profile?lock=setup');
      return;
    }
    try {
      await api('/profile/pin/lock', { method: 'POST' });
      window.dispatchEvent(new Event('huemory:journal-locked'));
      lockChannel.current?.postMessage('locked');
    } catch (failure) { if (failure.status !== 423) setError(failure.message); }
  }

  function unlock() {
    setHidden(false);
    if (account) api('/me').then(setAccount).catch(() => {});
    lockChannel.current?.postMessage('unlocked');
  }

  async function saveCollection(name, id = null) {
    const item = await api(id ? '/collections/' + id : '/collections', {
      method: id ? 'PATCH' : 'POST', data: { name },
    });
    setCollections(current => [...current.filter(collection => collection.id !== item.id), item]
      .sort((left, right) => left.name.localeCompare(right.name)));
    return item;
  }

  async function removeCollection(id) {
    await api('/collections/' + id, { method: 'DELETE' });
    setCollections(current => current.filter(item => item.id !== id));
    setPhotos(current => current.map(item => ({ ...item, collection_ids: item.collection_ids.filter(key => key !== id) })));
  }

  async function addToCollection(id, photoIds) {
    await api(`/collections/${id}/photos`, { method: 'POST', data: { photo_ids: photoIds } });
    const selected = new Set(photoIds);
    setPhotos(current => current.map(item => selected.has(item.id) && !item.collection_ids.includes(id)
      ? { ...item, collection_ids: [...item.collection_ids, id] } : item));
  }

  function reloadJournal() {
    searchCache.current = null;
    Promise.all([api('/collections'), api('/photos/index')])
      .then(([boards, entries]) => { setCollections(boards); setPhotos(entries); })
      .catch(failure => { if (![401, 423].includes(failure.status)) setError(failure.message); });
    updateAccent();
  }

  function openPhoto(item) {
    pageScroll.current[route.path] = window.scrollY;
    navigate('/palette/' + item.id);
    api('/photos/' + item.id + '/viewed', { method: 'POST' }).catch(() => {});
  }

  function explore(seed) {
    navigate('/related' + (seed ? '?' + new URLSearchParams({ [seed.kind]: seed.id }) : ''));
  }

  function signedIn(user) {
    const destination = requested.current || '/journal';
    requested.current = null;
    setAccount(user);
    setHidden(Boolean(user.controls?.journal_locked));
    setNotice('');
    setLoading(true);
    navigate(destination, { replace: true, force: true });
  }

  function clearAccount() {
    setAccount(null);
    localStorage.removeItem('huemory-offline-owner');
    setPhoto(null);
    setCollections([]);
    setPhotos([]);
    setSheet(null);
    setHidden(false);
    setSearch({ q: '', color: '', family: '', showColor: false, all: true });
    searchCache.current = null;
    listLimits.current = {};
    collectionView.current = {};
    pageScroll.current = {};
    setError('');
  }

  function signedOut() {
    requested.current = null;
    clearAccount();
    setNotice('');
    navigate('/', { replace: true, force: true });
  }

  function updateAccent() {
    api('/me').then(next => setAccount(current => current?.email === next.email ? next : current))
      .catch(failure => { if (failure.status !== 401) setError(failure.message); });
  }

  function saved(item) {
    dirty.current = false;
    updateEntry(item);
    setPhoto(item);
    const detail = '/palette/' + item.id;
    if (view === 'edit' && from === detail) back(detail);
    else navigate(detail, { replace: true, force: true });
    updateAccent();
  }

  function updateEntry(item) {
    setPhotos(items => [...items.filter(old => old.id !== item.id), item].sort((a, b) =>
      new Date(b.entry_at || b.created_at) - new Date(a.entry_at || a.created_at)));
    setPhoto(current => current?.id === item.id ? item : current);
  }

  function dropped(item, prompt, colorOnly = false, finished = false) {
    updateEntry(item);
    if (!prompt) { if (finished) updateAccent(); return; }
    updateAccent();
    const preference = account.journal?.after_photo || 'ask';
    if (preference === 'editor' && !colorOnly) navigate('/palette/' + item.id + '/edit');
    else if (preference !== 'save') setSheet({ item, undo: true });
  }

  async function say(item, focus) {
    setError('');
    try {
      const full = await api('/photos/' + item.id);
      setSheet({ item: full, focus });
    } catch (failure) { if (failure.status !== 401) setError(failure.message); }
  }

  async function undoDrop(id) {
    await api('/photos/' + id, { method: 'DELETE' });
    setPhotos(items => items.filter(item => item.id !== id));
    setSheet(null);
    setNotice('Drop undone.');
    updateAccent();
  }

  function removed() {
    setPhotos(items => items.filter(item => item.id !== route.id));
    setPhoto(null);
    navigate(from && !from.startsWith('/palette/') ? from : '/journal', { replace: true, force: true });
    updateAccent();
  }

  const seed = route.params.has('photo') ? { kind: 'photo', id: route.params.get('photo') }
    : route.params.has('mood') ? { kind: 'mood', id: route.params.get('mood') } : null;
  const accent = accentColors(account?.accent?.hex || '#B03020', theme === 'dark');
  const covered = hidden && authenticated;
  useEffect(() => {
    document.documentElement.style.setProperty('--accent', accent.color);
  }, [accent.color]);
  return <div className={'app-shell' + (landing ? ' landing' : '') + (covered ? ' journal-hidden' : '')} data-theme={theme}
    style={{ '--accent': accent.color, '--accent-hover': accent.hover, '--accent-ink': accent.foreground, '--landing-tint': tint }}>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      main.current?.focus();
    }}>Skip to content</a>
    <header><div className={'shell header-inner' + (account ? ' account-header' : '')}>
      <button className="wordmark" onClick={() => navigate(account ? '/journal' : '/')}>HueMory</button>
      <nav className="icon-nav" aria-label="Main navigation">
        {account ? <>
          <NavAction icon="journal" label="Journal" aria-current={view === 'journal' ? 'page' : undefined} onClick={() => navigate('/journal')} />
          <NavAction icon="boards" label="Collections" aria-current={view === 'collections' ? 'page' : undefined} onClick={() => navigate('/collections')} />
          <NavAction icon="graph" label="Color graph" aria-current={view === 'graph' && !seed ? 'page' : undefined} onClick={() => navigate('/graph')} />
          <NavAction icon="calendar" label="Timeline" aria-current={view === 'timeline' ? 'page' : undefined} onClick={() => navigate('/timeline')} />
          <NavAction icon="user" label="Profile" aria-current={view === 'profile' ? 'page' : undefined} onClick={() => navigate('/profile')} />
          <NavAction icon="plus" className="primary" label="New palette" aria-current={view === 'new' ? 'page' : undefined} onClick={() => navigate('/new')} />
          <NavAction icon="lock" label="Lock journal" onClick={lock} />
        </> : account === null && <>
          <NavAction icon="login" label="Log in" onClick={() => navigate('/login')} />
          <NavAction icon="addUser" label="Sign up" className="primary" onClick={() => navigate('/signup')} />
        </>}
        <NavAction className="theme-toggle" onClick={switchTheme}
          label={theme === 'dark' ? 'Use light mode' : 'Use dark mode'}>
          <span className="theme-current"><Icon name={theme === 'dark' ? 'moon' : 'sun'} /></span>
          <span className="theme-next"><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></span>
        </NavAction>
      </nav>
    </div></header>
    <main id="main-content" className="shell" ref={main} tabIndex={-1}>
      {notice && <p className="status" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {covered ? null : offline ? <section><PageHeader title="Offline quick drop" />
        <QuickDrop photos={[]} owner={localStorage.getItem('huemory-offline-owner')} offlineOnly added={() => {}} />
      </section> : account === undefined || (account && loading) ? <p className="muted" role="status">Opening HueMory…</p>
        : view === 'forgot-password' || view === 'reset-password' ? <Recovery key={view} token={route.params.get('token')}
          resetting={view === 'reset-password'} onBack={() => navigate('/login')} onReset={() => {
            clearAccount();
            setNotice('Password reset. Log in with your new password.');
            navigate('/login', { replace: true, force: true });
          }} />
        : account === null ? (landing ? <Intro tint={setTint} onNew={() => navigate('/signup')} onLogin={() => navigate('/login')} />
          : (view === 'login' || view === 'signup') && <Auth key={view} mode={view}
            setMode={mode => navigate(mode === 'welcome' ? '/' : '/' + mode)} signedIn={signedIn} />) : <>
          {view === 'journal' && <Journal photos={photos} selected={route.params.get('feeling')}
            choose={feeling => navigate(feeling === null ? '/journal' : '/journal?' + new URLSearchParams({ feeling }))}
            open={openPhoto} explore={explore} accent={accent.color}
            searchState={search} setSearchState={setSearch} searchCache={searchCache} collections={collections} limits={listLimits} navigate={navigate} changed={reloadJournal}
            quick={<QuickDrop photos={photos} added={dropped} say={say} owner={account.id} />} />}
          {view === 'recaps' && <Recap photos={photos} collections={collections} open={openPhoto} />}
          {view === 'favorites' && <Favorites photos={photos} open={openPhoto} />}
          {view === 'trash' && <Trash restored={reloadJournal} back={() => back('/journal')} />}
          {view === 'timeline' && <Timeline photos={photos} open={openPhoto} />}
          {view === 'collections' && <Collections key={route.id || 'all'} collections={collections} photos={photos} selected={route.id || null}
            choose={id => navigate(id ? '/collections/' + id : '/collections')} open={openPhoto} save={saveCollection}
            remove={removeCollection} addToCollection={addToCollection} limits={listLimits} collectionView={collectionView}
            customize={async (id, data) => {
              const result = await api('/collections/' + id + '/customize', { method: 'PATCH', data });
              setCollections(items => items.map(item => item.id === id ? result : item));
            }} />}
          {view === 'graph' && !seed && <ColorGraph photos={photos} inspect={id => openPhoto({ id })} />}
          {(view === 'related' || (view === 'graph' && seed)) && <Related photos={photos} seed={seed}
            inspect={id => openPhoto({ id })} />}
          {view === 'profile' && <Profile account={account} update={setAccount} signedOut={signedOut}
            lockRequested={route.params.get('lock') === 'setup'} restored={() => {
              listLimits.current = {};
              pageScroll.current = {};
              reloadJournal();
            }} />}
          {(view === 'new' || (view === 'edit' && activePhoto)) && <Editor key={route.path} photo={activePhoto}
            collections={collections} addCollection={saveCollection} suggestions={suggestions} done={saved}
            draftKey={account.email + ':' + (activePhoto?.id || 'new')}
            onDirty={(value = true) => { dirty.current = value; }}
            cancel={() => back(view === 'edit' ? '/palette/' + route.id : '/journal')} />}
          {view === 'detail' && activePhoto && <Detail key={route.id} photo={activePhoto} collections={collections}
            say={focus => say(activePhoto, focus)} updated={updateEntry}
            back={() => back('/journal')} edit={() => navigate('/palette/' + route.id + '/edit')} removed={removed} explore={explore} />}
          {(view === 'detail' || view === 'edit') && !activePhoto && !error &&
            (route.id ? <p role="status">Opening palette…</p> : <PageHeader title="Palette not found" />)}
          {!['journal', 'timeline', 'collections', 'favorites', 'trash', 'recaps', 'graph', 'related', 'profile', 'new', 'edit', 'detail'].includes(view)
            && !publicViews.has(view) && <PageHeader title="Page not found" />}
        </>}
    </main>
    {account && !covered && <nav className="mobile-nav" aria-label="Mobile journal navigation">
      <button type="button" aria-current={view === 'journal' ? 'page' : undefined} onClick={() => navigate('/journal')}><Icon name="journal" />Journal</button>
      <button type="button" aria-current={view === 'collections' ? 'page' : undefined} onClick={() => navigate('/collections')}><Icon name="boards" />Collections</button>
      <button type="button" className="primary" onClick={() => navigate('/new')}><Icon name="plus" />Add</button>
      <button type="button" aria-current={view === 'timeline' ? 'page' : undefined} onClick={() => navigate('/timeline')}><Icon name="calendar" />Timeline</button>
      <button type="button" aria-expanded={moreNav} onClick={() => setMoreNav(!moreNav)}><Icon name="list" />More</button>
      {moreNav && <div className="mobile-more">
        <button type="button" onClick={() => navigate('/graph')}><Icon name="graph" />Color graph</button>
        <button type="button" onClick={() => navigate('/profile')}><Icon name="user" />Profile</button>
        <button type="button" onClick={lock}><Icon name="lock" />Lock journal</button>
        <button type="button" onClick={switchTheme}><Icon name={theme === 'dark' ? 'sun' : 'moon'} />Change theme</button>
      </div>}
    </nav>}
    {commands && !covered && <Commands close={() => setCommands(false)} navigate={navigate} collections={collections}
      search={() => { navigate('/journal'); setSearch(current => ({ ...current, active: true })); }}
      download={() => { const link = document.createElement('a'); link.href = '/api/journal/export'; link.download = 'huemory-journal.zip'; link.click(); }} />}
    {sheet && !covered && <SaySheet key={sheet.item.id} entry={sheet.item} pinned={account?.journal?.pinned || []}
      focus={sheet.focus} collections={collections} updated={updateEntry}
      controls={account?.controls} updateControls={next => setAccount(current => current ? { ...current, controls: next.controls } : current)}
      undo={sheet.undo ? undoDrop : null} dismiss={() => setSheet(null)}
      more={() => navigate('/palette/' + sheet.item.id + '/edit')} />}
    {covered && <UnlockJournal unlock={unlock} signOut={signedOut} />}
  </div>;
}
