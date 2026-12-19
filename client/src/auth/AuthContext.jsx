import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { api, TOKEN_KEY, USER_KEY } from '../api.js';

// Auth state for the whole app: current user + login/signup/logout.
//
// The JWT and user object are kept in localStorage so a page refresh
// does not log you out. Trade-off worth knowing for interviews:
// localStorage is readable by any JavaScript on the page, so an XSS
// bug could steal the token. The stricter option is an httpOnly
// cookie set by the server; localStorage is the common simple choice
// for a first full-stack project, with short token expiry (7 days
// here) limiting the damage.

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);

  const saveSession = useCallback(({ user: nextUser, token }) => {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, []);

  // On first load, if we have a stored token, confirm it is still
  // valid; an expired/invalid token (401) clears the session.
  useEffect(() => {
    if (!localStorage.getItem(TOKEN_KEY)) return;
    api
      .me()
      .then((freshUser) => {
        localStorage.setItem(USER_KEY, JSON.stringify(freshUser));
        setUser(freshUser);
      })
      .catch((err) => {
        if (err.status === 401) logout();
      });
  }, [logout]);

  const login = useCallback(
    async (email, password) => {
      const session = await api.login(email, password);
      saveSession(session);
      return session.user;
    },
    [saveSession]
  );

  const register = useCallback(
    async (name, email, password) => {
      const session = await api.register(name, email, password);
      saveSession(session);
      return session.user;
    },
    [saveSession]
  );

  return (
    <AuthContext.Provider value={{ user, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
