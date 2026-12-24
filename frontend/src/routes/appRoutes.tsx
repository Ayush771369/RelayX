import { createBrowserRouter } from 'react-router-dom';
import MainLayout from '@/layouts/MainLayout';
import Overview from '@/pages/Overview';
import Notifications from '@/pages/Notifications';
import Projects from '@/pages/Projects';
import ApiPlayground from '@/pages/ApiPlayground';
import Settings from '@/pages/Settings';
import Landing from '@/pages/Landing';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import NotFound from '@/pages/NotFound';
import { ProtectedRoute, GuestRoute } from '@/components/auth/RouteGuard';
import { AuthProvider } from '@/context/AuthContext';
import { ApiKeyProvider } from '@/context/ApiKeyContext';
import { AuthLayout } from '@/components/auth/AuthLayout';

export const appRouter = createBrowserRouter([
  // Public landing page — no authentication required
  { path: '/', element: <Landing /> },

  // Authentication pages — standalone layout, guest-only.
  // AuthProvider wraps AuthLayout so GuestRoute (which calls useAuth())
  // has access to auth context. Previously AuthProvider only wrapped /app/*,
  // so navigating to /register threw "useAuth must be used within an AuthProvider".
  {
    path: '/login',
    element: (
      <AuthProvider>
        <AuthLayout />
      </AuthProvider>
    ),
    children: [
      { index: true, element: <GuestRoute><Login /></GuestRoute> },
    ],
  },
  {
    path: '/register',
    element: (
      <AuthProvider>
        <AuthLayout />
      </AuthProvider>
    ),
    children: [
      { index: true, element: <GuestRoute><Register /></GuestRoute> },
    ],
  },

  // Authenticated application routes — protected, require valid session
  {
    path: '/app',
    element: (
      <AuthProvider>
        <ApiKeyProvider>
          <ProtectedRoute>
            <MainLayout />
          </ProtectedRoute>
        </ApiKeyProvider>
      </AuthProvider>
    ),
    children: [
      { index: true, element: <Overview /> },
      { path: 'notifications', element: <Notifications /> },
      { path: 'projects', element: <Projects /> },
      { path: 'api-playground', element: <ApiPlayground /> },
      { path: 'settings', element: <Settings /> },
    ],
  },

  // Not found
  { path: '*', element: <NotFound /> },
]);
