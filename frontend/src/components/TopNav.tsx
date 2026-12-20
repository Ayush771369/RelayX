import { Link, useLocation } from 'react-router-dom';
import { Bell, Menu as MenuIcon } from 'lucide-react';

interface TopNavProps {
  onMenuClick?: () => void;
}

export function TopNav({ onMenuClick }: TopNavProps) {
  const location = useLocation();

  const pageTitles: Record<string, string> = {
    '/': 'Overview',
    '/notifications': 'Notifications',
    '/projects': 'Projects',
    '/api-playground': 'API Playground',
    '/settings': 'Settings',
  };

  const title = pageTitles[location.pathname] || 'Overview';

  return (
    <header className="fixed top-0 left-0 right-0 h-top-nav z-10 border-b border-border bg-card/95 backdrop-blur supports-[backdrop-blur]:bg-card/80">
      <div className="flex items-center justify-between h-full px-6">
        <div className="flex items-center gap-4">
          {onMenuClick && (
            <button
              onClick={onMenuClick}
              className="p-2 text-muted hover:text-foreground hover:bg-muted-bg rounded-md transition-colors md:hidden"
              aria-label="Toggle navigation"
            >
              <MenuIcon className="h-5 w-5" />
            </button>
          )}
          <Link
            to="/"
            className="text-sm font-semibold text-foreground"
            onClick={() => {}}
          >
            {title}
          </Link>
        </div>

        <div className="flex items-center gap-4">
          <button
            className="relative p-2 text-muted hover:text-foreground hover:bg-muted-bg rounded-md transition-colors hidden md:flex"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-accent border-2 border-card"></span>
          </button>

          <div className="flex items-center gap-2 pl-4 border-l border-border">
            <div className="text-right hidden md:block">
              <p className="text-sm font-medium text-foreground">Developer</p>
              <p className="text-xs text-muted">notifyx@example.com</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-muted-bg flex items-center justify-center text-muted">
              D
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
