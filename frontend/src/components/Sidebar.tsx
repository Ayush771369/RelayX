import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Mail,
  Settings as SettingsIcon,
  Code2,
  ChevronLeft,
  LayoutList,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
}

const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/notifications', label: 'Notifications', icon: Mail },
  { href: '/projects', label: 'Projects', icon: LayoutList },
  { href: '/api-playground', label: 'API Playground', icon: Code2 },
  { href: '/settings', label: 'Settings', icon: SettingsIcon },
];

export interface SidebarProps {
  isCollapsed?: boolean;
  onToggle?: () => void;
}

export function Sidebar({ isCollapsed = false, onToggle }: SidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const isActive = (href: string) => location.pathname === href;

  return (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-20 flex flex-col border-r border-border bg-card',
        isCollapsed ? 'w-16' : 'w-sidebar'
      )}
    >
      <div className="flex items-center justify-between h-top-nav px-4 py-4 border-b border-border">
        {!isCollapsed && (
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-md bg-accent flex items-center justify-center">
              <span className="text-white font-bold text-xs">N</span>
            </div>
            <span className="font-bold text-xl tracking-tight text-foreground">NotifyX</span>
          </div>
        )}
        {isCollapsed && onToggle && (
          <button
            onClick={onToggle}
            className="p-2 text-muted hover:text-foreground hover:bg-muted-bg rounded-md transition-colors"
            aria-label="Expand navigation"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              to={item.href}
              onClick={() => navigate(item.href)}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                active
                  ? 'bg-accent-bg text-accent border-r-2 border-accent'
                  : 'text-muted hover:text-foreground hover:bg-muted-bg'
              )}
            >
              <Icon className="h-5 w-5" />
              {!isCollapsed && item.label}
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-border">
        <button
          onClick={() => navigate('/api-playground')}
          className={cn(
            'flex items-center gap-3 w-full rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
            isActive('/api-playground')
              ? 'bg-accent-bg text-accent border-r-2 border-accent'
              : 'text-muted hover:text-foreground hover:bg-muted-bg'
          )}
        >
          <Code2 className="h-5 w-5" />
          {!isCollapsed && 'API Playground'}
        </button>
      </div>
    </aside>
  );
}
