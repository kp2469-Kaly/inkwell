import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { timeAgo } from '../format.js';

export default function HistoryDialog({ doc, editable, canRestore, onRestore, onClose }) {
  const [versions, setVersions] = useState(null);
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef(null);

  useEffect(() => {
    dialog.current.showModal();
    api.versions(doc.id).then(({ versions }) => setVersions(versions)).catch((e) => setError(e.message));
  }, [doc.id]);

  useEffect(() => {
    if (!selected) return undefined;
    const ctrl = { cancelled: false };
    setPreview(null);
    api.version(doc.id, selected).then((v) => !ctrl.cancelled && setPreview(v)).catch((e) => setError(e.message));
    return () => { ctrl.cancelled = true; };
  }, [doc.id, selected]);

  const restore = async () => {
    setBusy(true);
    setError('');
    try {
      await onRestore(preview);
      dialog.current.close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="dialog dialog-wide" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="dialog-body">
        <h2>Version history</h2>
        <p className="muted small">A snapshot is kept at most every 5 minutes while editing, and before every restore. The latest 50 are kept.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="history">
          <ul className="history-list">
            <li>
              <button className={`history-item ${selected === null ? 'is-active' : ''}`} onClick={() => setSelected(null)}>
                <strong>Current version</strong>
                <span className="muted small">{doc.updatedBy ? `${doc.updatedBy}, ` : ''}{timeAgo(doc.updatedAt)}</span>
              </button>
            </li>
            {versions?.map((v) => (
              <li key={v.id}>
                <button className={`history-item ${selected === v.id ? 'is-active' : ''}`} onClick={() => setSelected(v.id)}>
                  <strong>{new Date(v.created_at).toLocaleString()}</strong>
                  <span className="muted small">{v.author_name ?? 'Unknown'} · {v.title}</span>
                </button>
              </li>
            ))}
            {versions?.length === 0 && <li className="muted small history-empty">No earlier versions yet.</li>}
          </ul>
          <div className="history-preview">
            {selected === null ? (
              <p className="muted">Select an earlier version to preview it.</p>
            ) : preview ? (
              // Content is sanitized on the server before it is ever stored.
              <div className="prose" dangerouslySetInnerHTML={{ __html: preview.content }} />
            ) : (
              <p className="muted">Loading…</p>
            )}
          </div>
        </div>
        <div className="dialog-actions">
          {editable && preview && (
            <button className="btn btn-primary" disabled={busy || !canRestore()} onClick={restore}
              title={canRestore() ? undefined : 'Wait for your changes to finish saving'}>
              {busy ? 'Restoring…' : 'Restore this version'}
            </button>
          )}
          <button className="btn" onClick={() => dialog.current.close()}>Close</button>
        </div>
      </div>
    </dialog>
  );
}
