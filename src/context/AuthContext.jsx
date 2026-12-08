import React, { createContext, useContext, useState, useEffect } from 'react';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('learnspace_token') || '');
  const [loading, setLoading] = useState(true);

  // Verify stored session on application boot
  useEffect(() => {
    async function initAuth() {
      const savedToken = localStorage.getItem('learnspace_token');
      if (!savedToken) {
        setCurrentUser(null);
        setLoading(false);
        return;
      }

      try {
        const res = await fetch('/api/auth/me', {
          headers: { 
            'Authorization': `Bearer ${savedToken}` 
          }
        });

        if (res.ok) {
          const userData = await res.json();
          setCurrentUser(userData);
          setToken(savedToken);
        } else {
          // Token expired or invalid: clear session
          localStorage.removeItem('learnspace_token');
          localStorage.removeItem('learnspace_user_id');
          setCurrentUser(null);
          setToken('');
        }
      } catch (err) {
        console.error('Session verification error:', err);
        localStorage.removeItem('learnspace_token');
        localStorage.removeItem('learnspace_user_id');
        setCurrentUser(null);
        setToken('');
      } finally {
        setLoading(false);
      }
    }

    initAuth();
  }, []);

  // Real Database-driven Login
  const login = async (email, password) => {
    let res;
    try {
      res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
    } catch {
      throw new Error('Unable to reach the LearnSpace server. Ensure the backend API is running.');
    }

    const rawText = await res.text();
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      if (!data) {
        throw new Error(
          res.status >= 500
            ? `Backend API server is unavailable (HTTP ${res.status}). Make sure the Express server is running on port 5000.`
            : `Sign-in failed (HTTP ${res.status}). Please try again.`
        );
      }
      throw new Error(data.error || 'Invalid credentials');
    }

    if (!data?.token || !data?.user) {
      throw new Error('Received an unexpected empty response from the authentication server.');
    }

    // Persist session
    localStorage.setItem('learnspace_token', data.token);
    localStorage.setItem('learnspace_user_id', data.user.id);
    setToken(data.token);
    setCurrentUser(data.user);
    return data.user;
  };

  // Refresh current user session from MariaDB (e.g. after profile edit)
  const refreshUser = async () => {
    const savedToken = token || localStorage.getItem('learnspace_token');
    if (!savedToken) return null;
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${savedToken}` }
      });
      if (res.ok) {
        const userData = await res.json();
        setCurrentUser(userData);
        return userData;
      }
    } catch (err) {
      console.error('Failed to refresh user profile:', err);
    }
    return null;
  };

  // Terminate session and audit trail
  const logout = async () => {
    const activeToken = token || localStorage.getItem('learnspace_token');
    if (activeToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${activeToken}` }
        });
      } catch (e) {
        // Continue clearing client session even if network drops
      }
    }

    localStorage.removeItem('learnspace_token');
    localStorage.removeItem('learnspace_user_id');
    setCurrentUser(null);
    setToken('');
  };

  return (
    <AuthContext.Provider value={{ currentUser, token, login, logout, refreshUser, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}