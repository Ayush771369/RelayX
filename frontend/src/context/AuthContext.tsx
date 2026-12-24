import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import { api, setAuthFailureHandler } from '@/lib/api';
import { useNavigate } from 'react-router-dom';

export interface User {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

interface AuthContextType {
  user: User | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<void>;
  logout: () => Promise<void>;
  fetchUser: () => Promise<void>;
}

const AUTH_STORAGE_KEYS = {
  accessToken: 'notifyx_access_token',
  refreshToken: 'notifyx_refresh_token',
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const accessToken = localStorage.getItem(AUTH_STORAGE_KEYS.accessToken);
  const isAuthenticated = !!accessToken;

  const fetchUser = useCallback(async () => {
    const response = await api.get('/auth/me');
    setUser(response.data.data);
  }, []);

  useEffect(() => {
    const initAuth = async () => {
      const token = localStorage.getItem(AUTH_STORAGE_KEYS.accessToken);
      if (token) {
        try {
          await fetchUser();
        } catch {
          // Token may be expired or invalid; the response interceptor
          // handles refresh. If refresh fails, tokens are cleared below.
        }
      }
      setIsLoading(false);
    };
    initAuth();
  }, [fetchUser]);

  useEffect(() => {
    setAuthFailureHandler(() => {
      setUser(null);
      localStorage.removeItem(AUTH_STORAGE_KEYS.accessToken);
      localStorage.removeItem(AUTH_STORAGE_KEYS.refreshToken);
      navigate('/login', { replace: true });
    });
  }, [navigate]);

  const login = useCallback(async (email: string, password: string) => {
    const response = await api.post('/auth/login', { email, password });
    const { user: userData, accessToken, refreshToken } = response.data.data;
    localStorage.setItem(AUTH_STORAGE_KEYS.accessToken, accessToken);
    localStorage.setItem(AUTH_STORAGE_KEYS.refreshToken, refreshToken);
    setUser(userData);
  }, []);

  const register = useCallback(async (email: string, password: string, name?: string) => {
    const response = await api.post('/auth/register', { email, password, name });
    const { user: userData, accessToken, refreshToken } = response.data.data;
    localStorage.setItem(AUTH_STORAGE_KEYS.accessToken, accessToken);
    localStorage.setItem(AUTH_STORAGE_KEYS.refreshToken, refreshToken);
    setUser(userData);
  }, []);

  const logout = useCallback(async () => {
    const refreshToken = localStorage.getItem(AUTH_STORAGE_KEYS.refreshToken);
    if (refreshToken) {
      try {
        await api.post('/auth/logout', { refreshToken });
      } catch {
        // Ignore logout errors — clear tokens regardless
      }
    }
    localStorage.removeItem(AUTH_STORAGE_KEYS.accessToken);
    localStorage.removeItem(AUTH_STORAGE_KEYS.refreshToken);
    setUser(null);
    navigate('/login', { replace: true });
  }, [navigate]);

  const value: AuthContextType = {
    user,
    accessToken,
    isAuthenticated,
    isLoading,
    login,
    register,
    logout,
    fetchUser,
  };

  return (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
