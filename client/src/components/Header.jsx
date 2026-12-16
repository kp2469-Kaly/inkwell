import { initials } from '../format.js';

export default function Header({ user, onLogout, children }) {
  return (
    <header className="topbar">
      <a href="#/" className="brand" aria-label="Inkwell home">
        <span className="brand-mark" aria-hidden="true" />
        Inkwell
      </a>
      <div className="topbar-slot">{children}</div>
      <div className="user-chip" title={user.email}>
        <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
        <span className="user-name">{user.name}</span>
        <button className="btn btn-ghost btn-sm" onClick={onLogout}>Sign out</button>
      </div>
    </header>
  );
}
