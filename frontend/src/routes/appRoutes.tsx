import { createBrowserRouter } from 'react-router-dom';
import MainLayout from '@/layouts/MainLayout';
import Overview from '@/pages/Overview';
import Notifications from '@/pages/Notifications';
import Projects from '@/pages/Projects';
import ApiPlayground from '@/pages/ApiPlayground';
import Settings from '@/pages/Settings';
import NotFound from '@/pages/NotFound';

export const appRouter = createBrowserRouter([
  {
    path: '/',
    Component: MainLayout,
    children: [
      { index: true, Component: Overview },
      { path: 'notifications', Component: Notifications },
      { path: 'projects', Component: Projects },
      { path: 'api-playground', Component: ApiPlayground },
      { path: 'settings', Component: Settings },
      { path: '*', Component: NotFound },
    ],
  },
]);
