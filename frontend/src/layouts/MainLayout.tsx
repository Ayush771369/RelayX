import { Outlet } from 'react-router-dom';
import { TopNav } from '@/components/TopNav';
import { PageTransition } from '@/components/motion';
import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';

export default function MainLayout() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { user, logout } = useAuth();

  const handleLogout = async () => {
    await logout();
  };

  return (
    <div className="flex flex-col h-screen bg-background">
      <TopNav
        user={user}
        onLogout={handleLogout}
        onMenuClick={() => setIsMenuOpen(!isMenuOpen)}
      />

      <main className="flex-1 overflow-y-auto p-6 md:p-8">
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>
    </div>
  );
}
