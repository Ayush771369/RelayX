import { Link, useLocation } from 'react-router-dom';
import { Bell, Menu as MenuIcon, LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/Button';

interface TopNavProps {
  onMenuClick?: () => void;
  user?: { name?: string | null; email?: string } | null;
  onLogout?: () => void;
}

const NAV_ITEMS = [
  { href: '/app', label: 'Overview' },
  { href: '/app/notifications', label: 'Notifications' },
  { href: '/app/projects', label: 'Projects' },
  { href: '/app/api-playground', label: 'API Playground' },
  { href: '/app/settings', label: 'Settings' },
];

export function TopNav({ onMenuClick, user, onLogout }: TopNavProps) {
  const location = useLocation();

  return (
    <header className="sticky top-0 z-20 h-top-nav border-b border-border bg-card/95 backdrop-blur supports-[backdrop-blur]:bg-card/80">
      <div className="flex items-center justify-between h-full px-6">
        <div className="flex items-center gap-8">
          {onMenuClick && (
            <button
              onClick={onMenuClick}
              className="p-2 text-muted hover:text-foreground hover:bg-muted-bg rounded-md transition-colors md:hidden"
              aria-label="Toggle navigation"
            >
              <MenuIcon className="h-5 w-5" />
            </button>
          )}

          <nav className="flex items-center gap-6 text-sm font-medium hidden md:flex">
            {NAV_ITEMS.map((item) => {
              const active = location.pathname === item.href;
              return (
                <Link
                  key={item.href}
                  to={item.href}
                  className={cn(
                    'flex items-center gap-1 px-3 py-2.5 rounded-md transition-colors',
                    active
                      ? 'bg-accent-bg text-accent border-b-2 border-accent pb-1.5'
                      : 'text-muted hover:text-foreground hover:bg-muted-bg'
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-4">
          <button
            className="relative p-2 text-muted hover:text-foreground hover:bg-muted-bg rounded-md transition-colors hidden md:flex"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-accent border-2 border-card"></span>
          </button>

          {user ? (
            <div className="flex items-center gap-2 pl-4 border-l border-border">
              <div className="text-right hidden md:block">
                <p className="text-sm font-medium text-foreground">
                  {user.name || user.email?.split('@')[0] || 'Developer'}
                </p>
                <p className="text-xs text-muted">{user.email}</p>
              </div>
              <div className="w-8 h-8 rounded-full bg-surface-2 flex items-center justify-center text-foreground border border-border">
                {(user.name || user.email?.split('@')[0] || 'D').charAt(0).toUpperCase()}
              </div>
              {onLogout && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onLogout}
                  className="text-xs"
                  aria-label="Sign out"
                >
                  <LogOut className="mr-1 h-3 w-3" /> Sign out
                </Button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 pl-4 border-l border-border">
              <div className="text-right hidden md:block">
                <p className="text-sm font-medium text-foreground">Developer</p>
                <p className="text-xs text-muted">notifyx@example.com</p>
              </div>
              <div className="w-8 h-8 rounded-full bg-surface-2 flex items-center justify-center text-foreground border border-border">
                D
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
