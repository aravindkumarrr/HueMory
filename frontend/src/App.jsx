import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { ConfirmDialog } from './components';
import { Editor } from './Editor';
import { Graph } from './Graph';
import { IconButton } from './icons';
import { Intro } from './Intro';
import { Collections, Detail, groupFeelings, Journal } from './Journal';
import { Profile } from './Profile';
import { Recovery } from './Recovery';
import { useRoutes } from './routing';
import { Timeline } from './Timeline';
import { QuickDrop, SaySheet } from './QuickDrop';

const publicViews = new Set(['welcome', 'login', 'signup', 'forgot-password', 'reset-password']);

export function App({ Auth }) {
  const [account, setAccount] = useState(undefined);
  const [collections, setCollections] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sheet, setSheet] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [search, setSearch] = useState({ q: '', color: '', family: '', showColor: false, all: true });
  const [tint, setTint] = useState('#D3B796');
  const [theme, setTheme] = useState(() => localStorage.getItem('huemory-theme') ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const dirty = useRef(false);
  const { route, go, back, from } = useRoutes(dirty);
  const main = useRef(null);
  const requested = useRef(null);
  const previous = useRef(route.path);
  const pendingFocus = useRef(false);
  const authenticated = Boolean(account);
  const view = route.section === 'palette' ? (route.action === 'edit' ? 'edit' : 'detail') : route.section;
  const landing = account === null && view === 'welcome';
  const activePhoto = photo?.id === route.id ? photo : null;
  const suggestions = groupFeelings(photos).filter(item => item.id).map(item => item.name);

  useEffect(() => {
    api('/me', { quiet: true }).then(setAccount).catch(failure => {
      if (failure.status !== 401) setError(failure.message);
      setAccount(null);
    });
  }, []);

  useEffect(() => {
    if (account === undefined) return;
    if (!authenticated && !publicViews.has(view)) {
      requested.current = route.path;
      go('/login', { replace: true, force: true });
    } else if (authenticated && publicViews.has(view) && view !== 'reset-password') {
      go('/journal', { replace: true });
    }
  }, [account, route.path]);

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
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated || route.section !== 'palette' || !route.id) return;
    const controller = new AbortController();
    api('/photos/' + encodeURIComponent(route.id), { signal: controller.signal }).then(setPhoto).catch(failure => {
      if (failure.name !== 'AbortError' && failure.status !== 401) setError(failure.message);
    });
    return () => controller.abort();
  }, [authenticated, route.section, route.id]);

  useEffect(() => {
    if (route.path !== previous.current) {
      previous.current = route.path;
      pendingFocus.current = true;
      window.scrollTo(0, 0);
      setSheet(null);
    }
    if (!pendingFocus.current || account === undefined || (authenticated && loading)) return;
    const heading = main.current?.querySelector('h1');
    if (!heading) return;
    pendingFocus.current = false;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }, [route.path, account, loading, activePhoto]);

  function navigate(path, options) {
    if (go(path, options)) { setError(''); setSheet(null); }
  }

  function switchTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('huemory-theme', next);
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

  function openPhoto(item) {
    navigate('/palette/' + item.id);
  }

  function explore(seed) {
    navigate('/graph' + (seed ? '?' + new URLSearchParams({ [seed.kind]: seed.id }) : ''));
  }

  function signedIn(user) {
    const destination = requested.current || '/journal';
    requested.current = null;
    setAccount(user);
    setNotice('');
    setLoading(true);
    navigate(destination, { replace: true, force: true });
  }

  function clearAccount() {
    setAccount(null);
    setPhoto(null);
    setCollections([]);
    setPhotos([]);
    setSheet(null);
    setHidden(false);
    setSearch({ q: '', color: '', family: '', showColor: false, all: true });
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
  return <div className={'app-shell' + (landing ? ' landing' : '') + (hidden ? ' journal-hidden' : '')} data-theme={theme}
    style={{ '--accent': account?.accent?.hex || '#B03020', '--landing-tint': tint }}>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      main.current?.focus();
    }}>Skip to content</a>
    <header><div className={'shell header-inner' + (account ? ' account-header' : '')}>
      <button className="wordmark" onClick={() => navigate(account ? '/journal' : '/')}>HueMory</button>
      <nav className="icon-nav" aria-label="Main navigation">
        {account ? <>
          <IconButton icon="journal" label="Journal" text aria-current={view === 'journal' ? 'page' : undefined} onClick={() => navigate('/journal')} />
          <IconButton icon="boards" label="Collections" text aria-current={view === 'collections' ? 'page' : undefined} onClick={() => navigate('/collections')} />
          <IconButton icon="user" label="Profile" text aria-current={view === 'profile' ? 'page' : undefined} onClick={() => navigate('/profile')} />
          <IconButton icon="plus" className="primary" label="New palette" text aria-current={view === 'new' ? 'page' : undefined} onClick={() => navigate('/new')} />
          <IconButton icon="lock" label="Hide journal" onClick={() => setHidden(true)} />
        </> : account === null && <>
          <IconButton icon="login" label="Log in" text onClick={() => navigate('/login')} />
          <IconButton icon="addUser" label="Sign up" text className="primary" onClick={() => navigate('/signup')} />
        </>}
        <IconButton className="theme-toggle" icon={theme === 'dark' ? 'sun' : 'moon'}
          label={theme === 'dark' ? 'Use light mode' : 'Use dark mode'} onClick={switchTheme} />
      </nav>
    </div></header>
    <main id="main-content" className="shell" ref={main} tabIndex={-1}>
      {notice && <p className="status" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {account === undefined || (account && loading) ? <p className="muted" role="status">Opening HueMory…</p>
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
            open={openPhoto} explore={explore} timeline={() => navigate('/timeline')}
            searchState={search} setSearchState={setSearch}
            quick={<QuickDrop photos={photos} added={dropped} say={say} />} />}
          {view === 'timeline' && <Timeline photos={photos} open={openPhoto} />}
          {view === 'collections' && <Collections key={route.id || 'all'} collections={collections} photos={photos} selected={route.id || null}
            choose={id => navigate(id ? '/collections/' + id : '/collections')} open={openPhoto} save={saveCollection}
            remove={removeCollection} addToCollection={addToCollection} />}
          {view === 'graph' && <Graph photos={photos} seed={seed} setSeed={explore} add={() => navigate('/new')}
            inspect={id => openPhoto({ id })} />}
          {view === 'profile' && <Profile account={account} update={setAccount} signedOut={signedOut} />}
          {(view === 'new' || (view === 'edit' && activePhoto)) && <Editor key={route.path} photo={activePhoto}
            collections={collections} addCollection={saveCollection} suggestions={suggestions} done={saved}
            draftKey={account.email + ':' + (activePhoto?.id || 'new')}
            onDirty={(value = true) => { dirty.current = value; }}
            cancel={() => back(view === 'edit' ? '/palette/' + route.id : '/journal')} />}
          {view === 'detail' && activePhoto && <Detail key={route.id} photo={activePhoto} collections={collections}
            say={focus => say(activePhoto, focus)} updated={updateEntry}
            back={() => back('/journal')} edit={() => navigate('/palette/' + route.id + '/edit')} removed={removed} explore={explore} />}
          {(view === 'detail' || view === 'edit') && !activePhoto && !error &&
            (route.id ? <p role="status">Opening palette…</p> : <h1>Palette not found</h1>)}
          {!['journal', 'timeline', 'collections', 'graph', 'profile', 'new', 'edit', 'detail'].includes(view)
            && !publicViews.has(view) && <h1>Page not found</h1>}
        </>}
    </main>
    {sheet && !hidden && <SaySheet key={sheet.item.id} entry={sheet.item} pinned={account?.journal?.pinned || []}
      focus={sheet.focus} collections={collections} updated={updateEntry}
      undo={sheet.undo ? undoDrop : null} dismiss={() => setSheet(null)}
      more={() => navigate('/palette/' + sheet.item.id + '/edit')} />}
    {hidden && <ConfirmDialog title="Journal hidden" description="Your journal is covered on this screen."
      cancel={() => setHidden(false)}>
      <button type="button" className="primary" data-dialog-focus onClick={() => setHidden(false)}>Show journal</button>
    </ConfirmDialog>}
  </div>;
}
