import { useEffect, useRef, useState } from 'react';
import { initials } from '../format.js';

export default function Header({ user, onLogout }) {
  return (
    <header className="topbar">
      <a href="#/" className="brand" aria-label="Inkwell home">
        <span className="brand-mark" aria-hidden="true" />
        Inkwell
      </a>
      <ProfileMenu user={user} onLogout={onLogout} />
    </header>
  );
}

function ProfileMenu({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => { if (!root.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); trigger.current.focus(); }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="profile" ref={root}>
      <button
        ref={trigger}
        className="avatar avatar-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${user.name}`}
        title={user.name}
        onClick={() => setOpen((o) => !o)}
      >
        {initials(user.name)}
      </button>
      {open && (
        <div className="profile-menu" role="menu">
          <div className="profile-id">
            <strong>{user.name}</strong>
            <span className="muted small">{user.email}</span>
          </div>
          <button role="menuitem" className="profile-item" autoFocus onClick={() => { setOpen(false); onLogout(); }}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
