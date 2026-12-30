import { useState } from 'react';
import { PageHeader } from './components';
import { api } from './api';

export function Recovery({ token, resetting, onBack, onReset }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  return <section className="auth">
    <div className="auth-content">
      <PageHeader title={resetting ? 'Choose a new password' : 'Forgot your password?'} />
      {resetting && !token ? <p className="error">Open the reset link from your email.</p> : <form className="form-fields"
        onSubmit={async event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          setMessage('');
          setError('');
          if (resetting && fields.get('password') !== fields.get('confirm')) {
            setError('The passwords must match.');
            return;
          }
          setBusy(true);
          try {
            if (resetting) {
              await api('/reset-password', { method: 'POST', data: { token, password: fields.get('password') } });
              onReset();
            } else {
              const result = await api('/forgot-password', { method: 'POST', data: { email: fields.get('email') } });
              setMessage(result.message);
            }
          } catch (failure) {
            setError(failure.message);
          } finally {
            setBusy(false);
          }
        }}>
        {resetting ? <>
          <label>New password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
          <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
        </> : <label>Account email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="status" role="status">{message}</p>}
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Working…' : resetting ? 'Reset password' : 'Send reset link'}</button>
      </form>}
      <button type="button" className="link" onClick={onBack}>Back to log in</button>
    </div>
    <img className="auth-image" src="/late-light.jpg" alt="" width="1200" height="800" />
  </section>;
}
