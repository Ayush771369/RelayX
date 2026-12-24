import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';

/**
 * Renders children when the user is authenticated.
 * Shows a brief loading state then renders the dashboard once auth state is settled.
 * Redirects to /login if not authenticated.
 */
export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const navigate = useNavigate();
  const [hasCheckedAuth, setHasCheckedAuth] = useState(false);

  // Wait for initial auth state to settle, then check permissions
  useEffect(() => {
    setHasCheckedAuth(true);
  }, [isAuthenticated, isLoading]);

  // After initial check, redirect if not authenticated
  useEffect(() => {
    if (hasCheckedAuth && !isAuthenticated) {
      navigate('/login', { replace: true });
    }
  }, [hasCheckedAuth, isAuthenticated, navigate]);

  // Render children once auth state is settled, or show loading state initially
  if (!hasCheckedAuth) return null;
  if (isLoading) return <div className="min-h-dvh flex items-center justify-center">Signing in...</div>;
  if (!isAuthenticated) return null;
  return <>{children}</>;
}

/**
 * Renders children only when the user is NOT authenticated.
 * Redirects to / if already authenticated.
 */
export function GuestRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (isLoading) return;
    if (isAuthenticated) {
      navigate('/', { replace: true });
    }
  }, [isAuthenticated, isLoading, navigate]);

  if (isLoading || isAuthenticated) return null;
  return <>{children}</>;
}
