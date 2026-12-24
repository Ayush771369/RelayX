import { Outlet } from 'react-router-dom';

/**
 * Standalone layout for authentication pages (/login, /register).
 *
 * Independent of MainLayout: no TopNav, no sidebar, no application chrome.
 * Centers a narrow card column on the warm cream background per Concept 3.
 */
export function AuthLayout() {
  return (
    <div className="min-h-dvh bg-background flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <Outlet />
      </div>
    </div>
  );
}
