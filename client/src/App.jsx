import { useCallback, useEffect, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';
import { navigate, useHashRoute } from './useHashRoute.js';
import Login from './components/Login.jsx';
import DocumentList from './components/DocumentList.jsx';
import EditorPage from './components/EditorPage.jsx';
import Header from './components/Header.jsx';
import { ToastProvider } from './components/Toast.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(Boolean(getToken()));
  const route = useHashRoute();

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    navigate('/');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    if (!getToken()) return;
    api.me().then(({ user }) => setUser(user)).catch(() => setToken(null)).finally(() => setBooting(false));
  }, [signOut]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    signOut();
  };

  if (booting) return <div className="splash" aria-busy="true">Loading…</div>;

  return (
    <ToastProvider>
      {!user ? (
        <Login onSignedIn={(token, u) => { setToken(token); setUser(u); }} />
      ) : (
        <div className="app">
          <Header user={user} onLogout={handleLogout} />
          {route.name === 'doc'
            ? <EditorPage key={route.id} id={route.id} user={user} />
            : <DocumentList user={user} />}
        </div>
      )}
    </ToastProvider>
  );
}
