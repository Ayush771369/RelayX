import { Outlet } from 'react-router-dom';
import { TopNav } from '@/components/TopNav';
import { PageTransition } from '@/components/motion';
import { useState } from 'react';

export default function MainLayout() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  return (
    <div className="flex flex-col h-screen bg-background">
      <TopNav onMenuClick={() => setIsMenuOpen(!isMenuOpen)} />

      <main className="flex-1 overflow-y-auto p-6 md:p-8">
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>
    </div>
  );
}
