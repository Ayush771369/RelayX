import { useState, useMemo } from 'react';
import { Card, CardContent } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { cn } from '@/lib/utils';
import { Mail, Phone, Smartphone, Link, Copy } from 'lucide-react';

const MOCK_NOTIFICATIONS = [
  { id: 'n_001', type: 'EMAIL', status: 'SENT', recipient: 'alice@example.com', subject: 'Welcome to NotifyX', createdAt: '2 min ago' },
  { id: 'n_002', type: 'SMS', status: 'SENT', recipient: '+1 555-0100', subject: 'Verification code', createdAt: '15 min ago' },
  { id: 'n_003', type: 'PUSH', status: 'PENDING', recipient: 'mobile_android_99', subject: 'New message', createdAt: '1 hour ago' },
  { id: 'n_004', type: 'EMAIL', status: 'FAILED', recipient: 'bob@example.com', subject: 'Invoice #2024', createdAt: '3 hours ago' },
  { id: 'n_005', type: 'WEBHOOK', status: 'SENT', recipient: 'https://api.example.com/hooks', subject: 'Order confirmed', createdAt: '5 hours ago' },
];

const FILTERS = [
  { label: 'All', key: 'all' },
  { label: 'Failed', key: 'failed' },
  { label: 'Unknown', key: 'unknown' },
  { label: 'Email', key: 'email' },
  { label: 'SMS', key: 'sms' },
  { label: 'Push', key: 'push' },
  { label: 'Webhook', key: 'webhook' },
];

const TYPE_ICONS: Record<string, React.ElementType> = {
  EMAIL: Mail,
  SMS: Phone,
  PUSH: Smartphone,
  WEBHOOK: Link,
};

const TYPE_LABEL: Record<string, string> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  PUSH: 'Push',
  WEBHOOK: 'Webhook',
};

const STATUS_MARKER: Record<string, string> = {
  SENT: 'bg-success',
  FAILED: 'bg-destructive',
  PENDING: 'bg-muted',
  PROCESSING: 'bg-accent',
  UNKNOWN: 'bg-muted',
};

const STATUS_BADGE: Record<string, string> = {
  SENT: 'bg-success-bg text-success-text border border-success',
  FAILED: 'bg-destructive-bg text-destructive-text border border-destructive',
  PENDING: 'bg-warning-bg text-warning-text border border-warning',
  UNKNOWN: 'bg-unknown-bg text-unknown-text border border-unknown',
  PROCESSING: 'bg-accent-bg text-accent border border-accent',
};

const STATUS_TEXT: Record<string, string> = {
  SENT: 'text-success',
  FAILED: 'text-destructive',
  PENDING: 'text-warning',
  UNKNOWN: 'text-unknown',
  PROCESSING: 'text-accent',
};

export default function Notifications() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const notification = MOCK_NOTIFICATIONS.find((n) => n.id === selectedId);

  const filtered = useMemo(() => {
    return MOCK_NOTIFICATIONS.filter((n) => {
      if (filter === 'all') return true;
      if (filter === 'failed') return n.status === 'FAILED';
      if (filter === 'unknown') return n.status === 'PENDING' || n.status === 'UNKNOWN';
      return n.type === filter.toUpperCase();
    });
  }, [filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="text-muted">View and manage all notification deliveries.</p>
        </div>
        <Button variant="primary" href="#">
          <Copy className="mr-2 h-4 w-4" /> Create Notification
        </Button>
      </div>

      {/* Status & channel filters — Concept 3 p.8 */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-accent-bg text-accent border border-accent/50'
                  : 'border-border text-muted hover:text-foreground hover:bg-muted-bg'
              )}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${STATUS_MARKER[f.key.toUpperCase()] || 'bg-muted'}`} />
              {f.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        {/* Dispatch list — marker based, Concept 3 p.8 */}
        <div className="flex-1 min-w-0">
          <Card>
            <CardContent className="p-0">
              <div className="divide-y divide-border">
                {filtered.length === 0 ? (
                  <div className="p-8 text-center">
                    <p className="text-sm text-muted">No notifications match the current filter.</p>
                  </div>
                ) : (
                  filtered.map((n) => {
                    const selected = n.id === selectedId;
                    const Icon = TYPE_ICONS[n.type];
                    return (
                      <div
                        key={n.id}
                        onClick={() => setSelectedId(n.id)}
                        className={cn(
                          'group flex items-center gap-3 px-4 py-3.5 text-sm cursor-pointer transition-colors',
                          selected
                            ? 'bg-accent-bg border-l-2 border-accent pl-[calc(1rem-2px)]'
                            : 'hover:bg-muted-bg/50'
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <div className={`w-2 h-2 rounded-full ${STATUS_MARKER[n.status]}`} />
                          <span className="font-mono text-xs text-muted">{n.id}</span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-mono text-foreground truncate">{n.recipient}</span>
                            <span className="text-xs text-muted">{n.createdAt}</span>
                          </div>
                          <div className="text-sm text-muted truncate">{n.subject}</div>
                          <div className="flex items-center gap-2 mt-1.5">
                            <Icon className="h-3 w-3 text-muted" />
                            <span className="text-xs font-medium text-muted uppercase tracking-wider">{TYPE_LABEL[n.type]}</span>
                          </div>
                        </div>
                        <Badge variant="default" className={STATUS_BADGE[n.status]}>
                          {n.status}
                        </Badge>
                      </div>
                    );
                  })
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Notification inspector — dark surface */}
        <div className="w-[320px] flex-shrink-0">
          <Card variant="surface" padding="none" className="h-full flex flex-col">
            {notification ? (
              <>
                <CardContent className="p-4 flex-shrink-0">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="h-1 w-3 bg-accent rounded" />
                    <h2 className="text-sm font-bold text-accent">Notification details</h2>
                  </div>
                  <div className="flex items-center gap-2 mb-3">
                    <Badge variant="default" className="text-[10px] px-2 py-0.5">
                      {TYPE_LABEL[notification.type]}
                    </Badge>
                    <Badge variant="default" className={STATUS_BADGE[notification.status]}>
                      {notification.status}
                    </Badge>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">ID</div>
                      <div className="flex items-center gap-2">
                        <div className="text-xs font-mono text-surface-foreground truncate">{notification.id}</div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            navigator.clipboard.writeText(notification.id);
                          }}
                          className="text-muted hover:text-accent transition-colors"
                          aria-label="Copy ID"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Type</div>
                      <div className="text-xs font-mono text-surface-foreground">{notification.type}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Status</div>
                      <span className={`text-xs font-mono font-bold ${STATUS_TEXT[notification.status]}`}>
                        {notification.status}
                      </span>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Recipient</div>
                      <div className="text-xs text-surface-foreground truncate">{notification.recipient}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Subject</div>
                      <div className="text-xs text-surface-foreground truncate">{notification.subject}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Created</div>
                      <div className="text-xs text-surface-foreground">{notification.createdAt}</div>
                    </div>
                  </div>

                  <div className="mt-4">
                    <h3 className="text-xs font-bold text-surface-muted tracking-wider mb-3">Timeline</h3>
                    <div className="space-y-4">
                      {['Created', 'Processing', notification.status].map((event, i) => {
                        const isCurrent = i === 2;
                        const isComplete = i < 2;
                        return (
                          <div key={event} className="relative pl-8">
                            {!isComplete && (
                              <div className="absolute left-0 top-2 w-1.5 h-1.5 rounded-full bg-surface-2" />
                            )}
                            {isComplete && (
                              <div className="absolute left-0 top-2 w-1.5 h-1.5 rounded-full bg-success" />
                            )}
                            {isCurrent && (
                              <div className="absolute left-0 top-1 w-3 h-3 rounded-full border-2 border-accent bg-surface" />
                            )}
                            <div className={`text-xs ${isCurrent ? 'text-accent font-bold' : 'text-surface-foreground'}`}>
                              {event}
                            </div>
                            <div className="text-xs text-surface-muted">{'—'}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </CardContent>

                <div className="p-4 border-t border-surface-2 flex gap-2 flex-shrink-0">
                  <Button variant="ghost" size="sm" className="flex-1">
                    Retry
                  </Button>
                  <Button variant="primary" size="sm">
                    View
                  </Button>
                </div>
              </>
            ) : (
              <CardContent className="p-8 flex flex-col items-center justify-center text-center">
                <span className="text-surface-muted text-sm">Select a notification</span>
                <p className="mt-1 text-xs text-surface-muted">to view its details and timeline.</p>
              </CardContent>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
