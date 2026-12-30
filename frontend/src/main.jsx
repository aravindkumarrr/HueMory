import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/wght.css';
import '@fontsource-variable/public-sans';
import { PageHeader } from './components';
import { api } from './api';
import { App } from './App';
import { SampleCarousel } from './Intro';
import { IconButton } from './icons';
import './style.css';

function Auth({ mode, setMode, signedIn }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';
  const email = useRef(null);
  const password = useRef(null);
  return <section className="auth">
    <div className="auth-content">
    <PageHeader title={signup ? 'Create your journal' : 'Log in'}
      back={<IconButton icon="back" label="Back to HueMory" onClick={() => setMode('welcome')} />} />
    <form className="form-fields" onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setError(null);
      setBusy(true);
      try {
        signedIn(await api(signup ? '/signup' : '/login', {
          method: 'POST', data: { email: form.get('email'), password: form.get('password') },
        }));
      } catch (failure) {
        const field = failure.status === 409 ? email : failure.status === 401 ? password : null;
        setError({ message: failure.message, field });
        field?.current?.focus();
      } finally {
        setBusy(false);
      }
    }}>
      <label>Email<input ref={email} name="email" type="email" autoComplete="email" maxLength={254}
        placeholder="you@example.com" required onChange={() => error && setError(null)}
        aria-invalid={error?.field === email || undefined} aria-describedby={error?.field === email ? 'auth-error' : undefined} /></label>
      <div>
        <label>Password<input ref={password} name="password" type="password" minLength={signup ? 12 : 1}
          maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} required
          onChange={() => error && setError(null)} aria-invalid={error?.field === password || undefined}
          aria-describedby={error?.field === password ? 'auth-error' : signup ? 'password-help' : undefined} /></label>
        {signup && <small id="password-help">Use at least 12 characters.</small>}
      </div>
      {error && <p className="error" id="auth-error" role="alert">{error.message}</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Working…' : signup ? 'Sign up' : 'Log in'}</button>
        <button type="button" className="link" disabled={busy} onClick={() => setMode(signup ? 'login' : 'signup')}>
          {signup ? 'Already have an account?' : 'Create an account'}</button>
      </div>
      {!signup && <button type="button" className="link left-align" onClick={() => setMode('forgot-password')}>Forgot password?</button>}
    </form>
    </div>
    <SampleCarousel />
  </section>;
}

createRoot(document.getElementById('root')).render(<App Auth={Auth} />);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
