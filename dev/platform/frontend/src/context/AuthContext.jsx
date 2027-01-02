import React, { createContext, useContext, useState, useEffect } from 'react';
import { setApiReadOnly } from '../utils/api';
import { loadScale, forgetScale } from '../utils/typeScale';

const AuthContext = createContext(null);

// Session lives in an httpOnly cookie the browser sends automatically, so the
// token isn't readable here. The source of truth for "am I logged in" is
// whether /auth/me succeeds (the cookie authenticates it).
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Keep the api-layer read-only guard in sync with the role, so a client
  // login can't fire any write from anywhere in the app.
  useEffect(() => { setApiReadOnly(user?.role === 'client'); }, [user]);

  useEffect(() => {
    // Tidy up the pre-migration localStorage token — the session now lives in
    // an httpOnly cookie, so this key is dead weight in every existing browser.
    try { localStorage.removeItem('token'); } catch { /* ignore */ }
    // Raw fetch (not the api helper) so a 401 here doesn't trigger the global
    // redirect-to-login — on the login page that would loop.
    fetch('/api/auth/me', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(u => { setUser(u); loadScale(); })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  // Called by LoginPage after a successful POST /auth/login (which set the
  // cookie server-side and returned the user).
  function login(u) {
    setUser(u);
    // Their own scale, not whatever the last person on this browser had.
    loadScale();
    // The login response carries identity only; /me also carries the tenant's
    // feature switches. Without this, a session stays feature-less until the
    // next reload, and every gated section reads as off for that whole visit.
    fetch('/api/auth/me', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(full => { if (full) setUser(full); })
      .catch(() => { /* keep the login payload; gated sections stay hidden */ });
  }

  function logout() {
    // Clear the cookie server-side; ignore failures (we still drop local state).
    fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    setUser(null);
    // Otherwise the next login boots with the previous user's font sizes until
    // the fetch comes back.
    forgetScale();
  }

  return (
    <AuthContext.Provider value={{ user, login, logout, loading, isAuthenticated: !!user, readOnly: user?.role === 'client' }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
