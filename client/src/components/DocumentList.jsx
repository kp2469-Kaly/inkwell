import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { timeAgo } from '../format.js';
import { navigate } from '../useHashRoute.js';
import { useToast } from './Toast.jsx';

const ACCEPT = '.txt,.md,.markdown,.docx';

export default function DocumentList() {
  const [data, setData] = useState(null);
  const [trash, setTrash] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef(null);
  const toast = useToast();

  const load = useCallback(() => {
    api.listDocuments().then(setData).catch((e) => setError(e.message));
    api.listTrash().then(setTrash).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const doc = await api.createDocument();
      navigate(`/doc/${doc.id}`);
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };

  const importFile = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const doc = await api.importFile(file);
      toast(`Imported "${doc.title}"`, 'success');
      navigate(`/doc/${doc.id}`);
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    } finally {
      fileInput.current.value = '';
    }
  };

  const moveToTrash = async (doc) => {
    const n = doc.share_count;
    const people = n ? ` The ${n === 1 ? 'person' : `${n} people`} you shared it with will lose access until you restore it.` : '';
    if (!window.confirm(`Move "${doc.title}" to the trash? You can restore it for ${trash?.retentionDays ?? 30} days.${people}`)) return;
    try {
      await api.deleteDocument(doc.id);
      toast('Moved to trash');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const restore = async (doc) => {
    try {
      await api.restoreDocument(doc.id);
      toast(`Restored "${doc.title}"`, 'success');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const deleteForever = async (doc) => {
    if (!window.confirm(`Permanently delete "${doc.title}"? This cannot be undone.`)) return;
    try {
      await api.deleteForever(doc.id);
      setTrash((t) => ({ ...t, documents: t.documents.filter((x) => x.id !== doc.id) }));
      toast('Deleted permanently');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <main
      className="page"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); importFile(e.dataTransfer.files[0]); }}
    >
      <section className="page-head">
        <div>
          <h1>Documents</h1>
          <p className="muted">Create a blank document, or import a .txt, .md or .docx file (up to 2 MB). You can also drop a file here.</p>
        </div>
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => fileInput.current.click()}>Import file</button>
          <button className="btn btn-primary" disabled={busy} onClick={create}>New document</button>
          <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => importFile(e.target.files[0])} />
        </div>
      </section>

      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <p className="muted">Loading documents…</p>}

      {data && (
        <>
          <DocSection title="My documents" empty="You have not created any documents yet.">
            {data.owned.map((d) => (
              <DocRow key={d.id} doc={d} badge={d.share_count ? `Shared with ${d.share_count}` : 'Private'}>
                <button className="btn btn-ghost btn-sm danger" onClick={() => moveToTrash(d)} aria-label={`Move ${d.title} to trash`}>Delete</button>
              </DocRow>
            ))}
          </DocSection>
          <DocSection title="Shared with me" empty="Nothing has been shared with you yet.">
            {data.shared.map((d) => (
              <DocRow key={d.id} doc={d} badge={d.role === 'editor' ? 'Can edit' : 'View only'} owner={d.owner_name} shared />
            ))}
          </DocSection>
          {trash?.documents.length > 0 && (
            <details className="trash">
              <summary>Trash ({trash.documents.length})</summary>
              <p className="muted small">Items are permanently deleted {trash.retentionDays} days after they are moved here.</p>
              <ul className="doc-list">
                {trash.documents.map((d) => (
                  <DocRow key={d.id} doc={d} trashed badge={`Deleted ${timeAgo(d.deleted_at)}`}>
                    <button className="btn btn-sm" onClick={() => restore(d)}>Restore</button>
                    <button className="btn btn-ghost btn-sm danger" onClick={() => deleteForever(d)}>Delete forever</button>
                  </DocRow>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </main>
  );
}

function DocSection({ title, empty, children }) {
  const has = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <section className="doc-section">
      <h2>{title}</h2>
      {has ? <ul className="doc-list">{children}</ul> : <p className="empty">{empty}</p>}
    </section>
  );
}

function DocRow({ doc, badge, owner, shared, trashed, children }) {
  const body = (
    <>
      <span className={`doc-icon ${shared ? 'doc-icon-shared' : ''}`} aria-hidden="true" />
      <span className="doc-meta">
        <span className="doc-title">{doc.title}</span>
        <span className="muted small">
          {owner ? `Owned by ${owner} · ` : ''}Edited {timeAgo(doc.updated_at)}
        </span>
      </span>
      <span className={`badge ${shared ? 'badge-shared' : ''}`}>{badge}</span>
    </>
  );
  return (
    <li className={`doc-row ${trashed ? 'doc-row-trashed' : ''}`}>
      {trashed ? <span className="doc-link">{body}</span> : <a href={`#/doc/${doc.id}`} className="doc-link">{body}</a>}
      {children && <span className="row-actions">{children}</span>}
    </li>
  );
}
