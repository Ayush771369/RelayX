import { type ReactNode } from 'react';

interface AuthLayoutProps {
  children: ReactNode;
}

/**
 * Standalone layout for authentication pages (/login, /register).
 *
 * Independent of MainLayout: no TopNav, no sidebar, no application chrome.
 * Centers a narrow card column on the warm cream background per Concept 3.
 */
export function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="min-h-dvh bg-background flex items-center justify-center px-4">
      <div className="w-full max-w-md">{children}</div>
    </div>
  );
}
