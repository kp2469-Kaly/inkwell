import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Placeholder from '@tiptap/extension-placeholder';
import { api } from '../api.js';
import { timeAgo } from '../format.js';
import { navigate } from '../useHashRoute.js';
import Toolbar from './Toolbar.jsx';
import ShareDialog from './ShareDialog.jsx';
import { useToast } from './Toast.jsx';
import { useAutosave } from './useAutosave.js';

const REFRESH_MS = 8000;

export default function EditorPage({ id, user }) {
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const ctrl = new AbortController();
    api.getDocument(id, ctrl.signal).then(setDoc).catch((e) => e.name !== 'AbortError' && setError(e));
    return () => ctrl.abort();
  }, [id]);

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
  return <DocumentEditor initial={doc} user={user} />;
}

const STATUS_TEXT = { saved: 'All changes saved', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Save failed', conflict: 'Out of date' };

function DocumentEditor({ initial, user }) {
  const [doc, setDoc] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [conflict, setConflict] = useState(null);
  const [sharing, setSharing] = useState(false);
  const toast = useToast();
  const editable = initial.role !== 'viewer';
  const editorRef = useRef(null);

  const saver = useAutosave(initial.id, initial.version, {
    onSaved: (saved) => setDoc((d) => ({ ...d, ...saved, shares: d.shares })),
    onConflict: setConflict,
  });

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
    onUpdate: ({ editor: e }) => saver.queue({ content: e.getHTML() }),
  });
  editorRef.current = editor;

  const applyRemote = useCallback((latest) => {
    editorRef.current?.commands.setContent(latest.content, false);
    setTitle(latest.title);
    setDoc((d) => ({ ...d, ...latest, shares: latest.shares ?? d.shares }));
    saver.reset(latest.version);
  }, [saver]);

  // Pick up changes from other collaborators while this tab is idle.
  useEffect(() => {
    const tick = async () => {
      if (document.hidden || !saver.isIdle() || conflict) return;
      try {
        const latest = await api.getDocument(initial.id);
        if (latest.version > saver.version.current && saver.isIdle()) applyRemote(latest);
      } catch { /* transient; next tick retries */ }
    };
    const handle = setInterval(tick, REFRESH_MS);
    return () => clearInterval(handle);
  }, [initial.id, saver, conflict, applyRemote]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saver.flush(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saver]);

  const commitTitle = () => {
    const next = title.trim();
    if (!next) { setTitle(doc.title); toast('Title cannot be empty', 'error'); return; }
    if (next !== doc.title) { setDoc((d) => ({ ...d, title: next })); saver.queue({ title: next }); }
  };

  const exportMarkdown = async () => {
    const { default: TurndownService } = await import('turndown');
    const md = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' }).turndown(editor.getHTML());
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${doc.title.replace(/[^\w\s.-]/g, '').trim() || 'document'}.md` });
    a.click();
    URL.revokeObjectURL(url);
  };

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
        <span className={`save-status status-${saver.status}`} title={saver.error || `Last edited ${timeAgo(doc.updatedAt)}`}>
          {editable ? STATUS_TEXT[saver.status] : 'View only'}
        </span>
        {saver.status === 'error' && <button className="btn btn-sm" onClick={saver.flush}>Retry</button>}
        <div className="doc-bar-actions">
          <button className="btn btn-sm" onClick={exportMarkdown}>Export .md</button>
          {doc.role === 'owner' ? (
            <button className="btn btn-primary btn-sm" onClick={() => setSharing(true)}>
              Share{doc.shares?.length ? ` · ${doc.shares.length}` : ''}
            </button>
          ) : (
            <span className="badge badge-shared">Shared by {doc.owner.name} · {doc.role === 'editor' ? 'Can edit' : 'View only'}</span>
          )}
        </div>
      </div>

      {conflict && (
        <div className="banner banner-warn" role="alert">
          Someone else saved a newer version of this document. Your latest unsaved edits could not be applied.
          <button className="btn btn-sm" onClick={() => { applyRemote(conflict); setConflict(null); }}>Load latest version</button>
        </div>
      )}

      {editable && editor && <Toolbar editor={editor} />}
      <div className="paper-wrap">
        <article className="paper"><EditorContent editor={editor} /></article>
      </div>

      {sharing && (
        <ShareDialog
          doc={doc}
          currentUser={user}
          onClose={() => setSharing(false)}
          onChange={(shares) => setDoc((d) => ({ ...d, shares }))}
        />
      )}
    </main>
  );
}
