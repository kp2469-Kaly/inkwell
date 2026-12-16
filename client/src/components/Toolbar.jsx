import { useEditorState } from '@tiptap/react';

const BLOCKS = [
  { value: 'p', label: 'Normal text' },
  { value: '1', label: 'Heading 1' },
  { value: '2', label: 'Heading 2' },
  { value: '3', label: 'Heading 3' },
];

export default function Toolbar({ editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: [1, 2, 3].find((level) => e.isActive('heading', { level }))?.toString() ?? 'p',
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      code: e.isActive('codeBlock'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });

  const run = (fn) => () => fn(editor.chain().focus()).run();
  const setBlock = (value) => {
    const chain = editor.chain().focus();
    (value === 'p' ? chain.setParagraph() : chain.setHeading({ level: Number(value) })).run();
  };

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Btn label="Undo" disabled={!s.canUndo} onClick={run((c) => c.undo())}>↶</Btn>
      <Btn label="Redo" disabled={!s.canRedo} onClick={run((c) => c.redo())}>↷</Btn>
      <span className="sep" />
      <select aria-label="Text style" value={s.block} onChange={(e) => setBlock(e.target.value)}>
        {BLOCKS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
      </select>
      <span className="sep" />
      <Btn label="Bold (Ctrl+B)" active={s.bold} onClick={run((c) => c.toggleBold())}><b>B</b></Btn>
      <Btn label="Italic (Ctrl+I)" active={s.italic} onClick={run((c) => c.toggleItalic())}><i>I</i></Btn>
      <Btn label="Underline (Ctrl+U)" active={s.underline} onClick={run((c) => c.toggleUnderline())}><u>U</u></Btn>
      <Btn label="Strikethrough" active={s.strike} onClick={run((c) => c.toggleStrike())}><s>S</s></Btn>
      <span className="sep" />
      <Btn label="Bulleted list" active={s.bullet} onClick={run((c) => c.toggleBulletList())}>• List</Btn>
      <Btn label="Numbered list" active={s.ordered} onClick={run((c) => c.toggleOrderedList())}>1. List</Btn>
      <Btn label="Quote" active={s.quote} onClick={run((c) => c.toggleBlockquote())}>❝</Btn>
      <Btn label="Code block" active={s.code} onClick={run((c) => c.toggleCodeBlock())}>{'</>'}</Btn>
      <Btn label="Divider" onClick={run((c) => c.setHorizontalRule())}>HR</Btn>
    </div>
  );
}

function Btn({ label, active, disabled, onClick, children }) {
  return (
    <button
      type="button"
      className={`tool ${active ? 'is-active' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={active ?? undefined}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
