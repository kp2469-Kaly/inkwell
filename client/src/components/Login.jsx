import { useState } from 'react';
import { api } from '../api.js';

const DEMO = [
  { email: 'alice@ajaia.test', name: 'Alice Chen', note: 'Owns the welcome doc' },
  { email: 'bob@ajaia.test', name: 'Bob Rivera', note: 'Editor on the welcome doc' },
  { email: 'carol@ajaia.test', name: 'Carol Okafor', note: 'No shared docs yet' },
];
const DEMO_PASSWORD = 'demo1234';

export default function Login({ onSignedIn }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const signIn = async (e, p) => {
    setBusy(true);
    setError('');
    try {
      const { token, user } = await api.login(e, p);
      onSignedIn(token, user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <div className="login-card">
        <div className="brand brand-lg"><span className="brand-mark" aria-hidden="true" />Inkwell</div>
        <p className="muted">Write, format and share documents with your team.</p>

        <form onSubmit={(ev) => { ev.preventDefault(); signIn(email, password); }} noValidate>
          <label>Email
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>Password
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-block" disabled={busy || !email || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="demo">
          <p className="demo-title">Demo accounts <span className="muted">(password {DEMO_PASSWORD})</span></p>
          {DEMO.map((u) => (
            <button key={u.email} className="demo-user" disabled={busy} onClick={() => signIn(u.email, DEMO_PASSWORD)}>
              <strong>{u.name}</strong>
              <span className="muted">{u.email} · {u.note}</span>
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
