import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { initials } from '../format.js';
import { useToast } from './Toast.jsx';

export default function ShareDialog({ doc, currentUser, onClose, onChange }) {
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('editor');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef(null);
  const toast = useToast();

  useEffect(() => {
    dialog.current.showModal();
    api.users().then(({ users }) => setUsers(users)).catch(() => {});
  }, []);

  const sharedIds = new Set(doc.shares.map((s) => s.user_id));
  const candidates = users.filter((u) => u.id !== currentUser.id && !sharedIds.has(u.id));

  const grant = async (targetEmail, targetRole) => {
    setBusy(true);
    setError('');
    try {
      const { shares } = await api.share(doc.id, targetEmail, targetRole);
      onChange(shares);
      setEmail('');
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (share) => {
    try {
      const { shares } = await api.unshare(doc.id, share.user_id);
      onChange(shares);
      toast(`Removed access for ${share.name}`);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="dialog-body">
        <h2>Share "{doc.title}"</h2>
        <form
          className="share-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await grant(email, role)) toast(`Shared with ${email}`, 'success');
          }}
        >
          <input
            type="email"
            list="share-candidates"
            placeholder="Add people by email"
            aria-label="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
          <datalist id="share-candidates">
            {candidates.map((u) => <option key={u.id} value={u.email}>{u.name}</option>)}
          </datalist>
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Access level">
            <option value="editor">Can edit</option>
            <option value="viewer">Can view</option>
          </select>
          <button className="btn btn-primary" disabled={busy || !email.trim()}>Share</button>
        </form>
        {candidates.length > 0 && (
          <p className="muted small">
            Demo users: {candidates.map((u, i) => (
              <span key={u.id}>{i > 0 && ', '}<button type="button" className="link" onClick={() => setEmail(u.email)}>{u.email}</button></span>
            ))}
          </p>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}

        <h3>People with access</h3>
        <ul className="people">
          <li>
            <span className="avatar">{initials(currentUser.name)}</span>
            <span className="person"><strong>{currentUser.name} (you)</strong><span className="muted small">{currentUser.email}</span></span>
            <span className="muted">Owner</span>
          </li>
          {doc.shares.map((s) => (
            <li key={s.user_id}>
              <span className="avatar avatar-alt">{initials(s.name)}</span>
              <span className="person"><strong>{s.name}</strong><span className="muted small">{s.email}</span></span>
              <select value={s.role} aria-label={`Access for ${s.name}`} onChange={(e) => grant(s.email, e.target.value)}>
                <option value="editor">Can edit</option>
                <option value="viewer">Can view</option>
              </select>
              <button className="btn btn-ghost btn-sm danger" onClick={() => revoke(s)} aria-label={`Remove ${s.name}`}>Remove</button>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <button className="btn" onClick={() => dialog.current.close()}>Done</button>
        </div>
      </div>
    </dialog>
  );
}
