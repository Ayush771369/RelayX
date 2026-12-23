import { createBrowserRouter } from 'react-router-dom';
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
          <MainLayout />
        </ApiKeyProvider>
      </AuthProvider>
    ),
    children: [
      { index: true, element: <ProtectedRoute><Overview /></ProtectedRoute> },
      { path: 'notifications', element: <ProtectedRoute><Notifications /></ProtectedRoute> },
      { path: 'projects', element: <ProtectedRoute><Projects /></ProtectedRoute> },
      { path: 'api-playground', element: <ProtectedRoute><ApiPlayground /></ProtectedRoute> },
      { path: 'settings', element: <ProtectedRoute><Settings /></ProtectedRoute> },
    ],
  },
  { path: '/login', element: <AuthLayout><GuestRoute><Login /></GuestRoute></AuthLayout> },
  { path: '/register', element: <AuthLayout><GuestRoute><Register /></GuestRoute></AuthLayout> },
  { path: '*', Component: NotFound },
]);
