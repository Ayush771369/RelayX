import { Outlet, useNavigate } from 'react-router-dom';
import { Sidebar } from '@/components/Sidebar';
import { TopNav } from '@/components/TopNav';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export default function MainLayout() {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const navigate = useNavigate();

  return (
    <div className="flex h-screen bg-background">
      <Sidebar
        isCollapsed={isSidebarCollapsed}
        onToggle={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
      />

      <div className={cn('flex flex-col flex-1 overflow-hidden', isSidebarCollapsed ? 'ml-16' : 'ml-sidebar')}>
        <TopNav onMenuClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)} />

        <main className="flex-1 overflow-y-auto p-6 md:p-8">
          <Outlet context={{ navigate }} />
        </main>
      </div>
    </div>
  );
}
