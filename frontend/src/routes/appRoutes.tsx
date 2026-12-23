import { createBrowserRouter, Outlet } from 'react-router-dom';
import MainLayout from '@/layouts/MainLayout';
import Overview from '@/pages/Overview';
import Notifications from '@/pages/Notifications';
import Projects from '@/pages/Projects';
import ApiPlayground from '@/pages/ApiPlayground';
import Settings from '@/pages/Settings';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import NotFound from '@/pages/NotFound';
import { ProtectedRoute, GuestRoute } from '@/components/auth/RouteGuard';
import { AuthProvider } from '@/context/AuthContext';
import { ApiKeyProvider } from '@/context/ApiKeyContext';
import { AuthLayout } from '@/components/auth/AuthLayout';

export const appRouter = createBrowserRouter([
  {
    path: '/',
    element: (
      <AuthProvider>
        <ApiKeyProvider>
          <Outlet />
        </ApiKeyProvider>
      </AuthProvider>
    ),
    children: [
      // Protected routes — wrapped in MainLayout, require authentication
      {
        element: <ProtectedRoute><MainLayout /></ProtectedRoute>,
        children: [
          { index: true, element: <Overview /> },
          { path: 'notifications', element: <Notifications /> },
          { path: 'projects', element: <Projects /> },
          { path: 'api-playground', element: <ApiPlayground /> },
          { path: 'settings', element: <Settings /> },
        ],
      },
      // Auth routes — independent layout, guest-only
      {
        element: <AuthLayout />,
        children: [
          { path: 'login', element: <GuestRoute><Login /></GuestRoute> },
          { path: 'register', element: <GuestRoute><Register /></GuestRoute> },
        ],
      },
      // Not found — no auth requirement
      { path: '*', element: <NotFound /> },
    ],
  },
]);
