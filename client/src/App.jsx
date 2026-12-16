import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import { navigate, useHashRoute } from './useHashRoute.js';
import Login from './components/Login.jsx';
import DocumentList from './components/DocumentList.jsx';
import EditorPage from './components/EditorPage.jsx';
import Header from './components/Header.jsx';
import { ToastProvider } from './components/Toast.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const route = useHashRoute();

  const signOut = useCallback(() => {
    setUser(null);
    navigate('/');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    api.me().then(({ user }) => setUser(user)).catch(() => {}).finally(() => setBooting(false));
  }, [signOut]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    signOut();
  };

  if (booting) return <div className="splash" aria-busy="true">Loading…</div>;

  return (
    <ToastProvider>
      {!user ? (
        <Login onSignedIn={setUser} />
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
