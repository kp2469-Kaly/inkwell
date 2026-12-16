import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Placeholder from '@tiptap/extension-placeholder';
import { api } from '../api.js';
import { initials, timeAgo } from '../format.js';
import { navigate } from '../useHashRoute.js';
import Toolbar from './Toolbar.jsx';
import ShareDialog from './ShareDialog.jsx';
import HistoryDialog from './HistoryDialog.jsx';
import { useToast } from './Toast.jsx';
import { useAutosave } from './useAutosave.js';

export default function EditorPage({ id, user }) {
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);
  const [generation, setGeneration] = useState(0);
  const reloadDocument = useCallback(() => { setDoc(null); setGeneration((g) => g + 1); }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    api.getDocument(id, ctrl.signal).then(setDoc).catch((e) => e.name !== 'AbortError' && setError(e));
    return () => ctrl.abort();
  }, [id, generation]);

  if (error) {
    return (
      <main className="page center">
        <h1>{error.status === 404 ? 'Document not found' : 'Could not open document'}</h1>
        <p className="muted">{error.status === 404 ? 'It may have been deleted, or it has not been shared with you.' : error.message}</p>
        <a className="btn" href="#/">Back to documents</a>
      </main>
    );
  }
  if (!doc) return <main className="page"><p className="muted">Opening document…</p></main>;
  return (
    <DocumentEditor
      key={`${doc.id}:${doc.role}`}
      initial={doc}
      user={user}
      onAccessChanged={reloadDocument}
    />
  );
}

const STATUS_TEXT = {
  saved: 'All changes saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  error: 'Save failed',
  conflict: 'Not saved: conflict',
};

function DocumentEditor({ initial, user, onAccessChanged }) {
  const [doc, setDoc] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [conflict, setConflict] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [viewers, setViewers] = useState([]);
  const toast = useToast();
  const editable = initial.role !== 'viewer';
  const editorRef = useRef(null);

  const save = useCallback((changes, version) => api.updateDocument(initial.id, { ...changes, version }), [initial.id]);
  const saver = useAutosave(save, initial.version, {
    onSaved: (saved) => setDoc((d) => ({ ...d, ...saved, shares: d.shares })),
    onConflict: setConflict,
  });
  const saverRef = useRef(saver);
  saverRef.current = saver;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Underline,
      Placeholder.configure({ placeholder: editable ? 'Start writing…' : 'This document is empty.' }),
    ],
    content: initial.content,
    editable,
    immediatelyRender: true,
    editorProps: { attributes: { class: 'prose', 'aria-label': 'Document content', spellcheck: 'true' } },
    onUpdate: ({ editor: e }) => saverRef.current.queue({ content: e.getHTML() }),
  });
  editorRef.current = editor;

  const applyRemote = useCallback((latest) => {
    editorRef.current?.commands.setContent(latest.content, false);
    setTitle(latest.title);
    setDoc((d) => ({ ...d, ...latest, shares: latest.shares ?? d.shares }));
    saverRef.current.reset(latest.version);
  }, []);

  const syncLatest = useCallback(async () => {
    if (!saverRef.current.isIdle()) return;
    try {
      const latest = await api.getDocument(initial.id);
      if (latest.version > saverRef.current.version.current && saverRef.current.isIdle()) applyRemote(latest);
    } catch { /* the stream reconnects and resyncs on its own */ }
  }, [initial.id, applyRemote]);

  // Live updates and presence from the server.
  useEffect(() => {
    const events = new EventSource(api.eventsUrl(initial.id));
    events.onopen = syncLatest;
    events.addEventListener('presence', (e) => setViewers(JSON.parse(e.data).users));
    events.addEventListener('update', (e) => {
      const { version, by } = JSON.parse(e.data);
      if (version <= saverRef.current.version.current) return;
      if (saverRef.current.isIdle()) syncLatest().then(() => by.id !== user.id && toast(`${by.name} updated this document`));
    });
    events.addEventListener('deleted', () => {
      toast('The owner moved this document to the trash', 'error');
      navigate('/');
    });
    events.addEventListener('access', (e) => {
      const { role } = JSON.parse(e.data);
      events.close();
      if (!role) { toast('Your access to this document was removed', 'error'); navigate('/'); return; }
      toast(`Your access changed to ${role === 'editor' ? 'Can edit' : 'View only'}`);
      onAccessChanged();
    });
    return () => events.close();
  }, [initial.id, user.id, syncLatest, toast, onAccessChanged]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saverRef.current.flush(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commitTitle = () => {
    const next = title.trim();
    if (!next) { setTitle(doc.title); toast('Title cannot be empty', 'error'); return; }
    if (next !== doc.title) { setDoc((d) => ({ ...d, title: next })); saver.queue({ title: next }); }
  };

  const keepMine = async () => {
    const serverVersion = conflict.version;
    setConflict(null);
    await saver.overwrite(serverVersion);
  };

  const useTheirs = () => {
    applyRemote(conflict);
    setConflict(null);
  };

  const restoreVersion = async (snapshot) => {
    const restored = await api.restore(initial.id, snapshot.id, saver.version.current);
    applyRemote(restored);
    toast('Version restored', 'success');
  };

  const exportMarkdown = async () => {
    const { default: TurndownService } = await import('turndown');
    const md = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' }).turndown(editor.getHTML());
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${doc.title.replace(/[^\w\s.-]/g, '').trim() || 'document'}.md` });
    a.click();
    URL.revokeObjectURL(url);
  };

  const others = viewers.filter((v) => v.id !== user.id);

  return (
    <main className="editor-page">
      <div className="doc-bar">
        <button className="btn btn-ghost btn-sm" onClick={() => navigate('/')} aria-label="Back to documents">← Documents</button>
        <input
          className="title-input"
          value={title}
          maxLength={200}
          readOnly={!editable}
          aria-label="Document title"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span className={`save-status status-${saver.status}`} title={saver.error || `Last edited ${timeAgo(doc.updatedAt)}`} aria-live="polite">
          {editable ? STATUS_TEXT[saver.status] : 'View only'}
        </span>
        {saver.status === 'error' && <button className="btn btn-sm" onClick={saver.flush}>Retry</button>}
        {others.length > 0 && (
          <div className="presence" aria-label={`Also here: ${others.map((v) => v.name).join(', ')}`}>
            {others.slice(0, 4).map((v) => (
              <span key={v.id} className="avatar avatar-alt avatar-live" title={`${v.name} is viewing`}>{initials(v.name)}</span>
            ))}
          </div>
        )}
        <div className="doc-bar-actions">
          <button className="btn btn-sm" onClick={() => setDialog('history')}>History</button>
          <button className="btn btn-sm" onClick={exportMarkdown}>Export .md</button>
          {doc.role === 'owner' ? (
            <button className="btn btn-primary btn-sm" onClick={() => setDialog('share')}>
              Share{doc.shares?.length ? ` · ${doc.shares.length}` : ''}
            </button>
          ) : (
            <span className="badge badge-shared">Shared by {doc.owner.name} · {doc.role === 'editor' ? 'Can edit' : 'View only'}</span>
          )}
        </div>
      </div>

      {conflict && (
        <div className="banner banner-warn" role="alert">
          <span>
            <strong>{conflict.updatedBy ?? 'Someone'}</strong> saved changes while you were editing. Your edits are still here and have not been saved.
          </span>
          <button className="btn btn-sm btn-primary" onClick={keepMine}>Keep my version</button>
          <button className="btn btn-sm" onClick={useTheirs}>Discard mine, load theirs</button>
        </div>
      )}

      {editable && editor && <Toolbar editor={editor} />}
      <div className="paper-wrap">
        <article className="paper"><EditorContent editor={editor} /></article>
      </div>

      {dialog === 'share' && (
        <ShareDialog
          doc={doc}
          currentUser={user}
          onClose={() => setDialog(null)}
          onChange={(shares) => setDoc((d) => ({ ...d, shares }))}
        />
      )}
      {dialog === 'history' && (
        <HistoryDialog
          doc={doc}
          editable={editable}
          canRestore={saver.isIdle}
          onRestore={restoreVersion}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}
