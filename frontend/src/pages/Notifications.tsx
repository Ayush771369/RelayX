import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { cn } from '@/lib/utils';
import { Mail, Phone, Smartphone, Link, Copy } from 'lucide-react';
import { api } from '@/lib/api';
import { AlertCircle } from 'lucide-react';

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

const extractRecipient = (n: any): string => {
  const p = n.payload || {};
  if (n.type === 'PUSH') return p.deviceId || '';
  if (n.type === 'WEBHOOK') return p.url || '';
  return p.to || '';
};

const extractSubject = (n: any): string => {
  const p = n.payload || {};
  if (n.type === 'EMAIL') return p.subject || '';
  if (n.type === 'WEBHOOK') return p.event || '';
  return p.message || '';
};

export default function Notifications() {
  const [notifications, setNotifications] = useState<Array<{ id: string; type: string; status: string; recipient: string; subject: string; createdAt: string }>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Fetch notifications from backend
  useEffect(() => {
    const fetchNotifications = async () => {
      setLoading(true);
      setServerError(null);
      try {
        const params: Record<string, string> = {};
        if (filter !== 'all') {
          const isStatusFilter = filter === 'failed' || filter === 'unknown';
          if (isStatusFilter) {
            params.status = filter === 'unknown' ? 'DELIVERY_UNKNOWN' : 'FAILED';
          } else {
            params.type = filter.toUpperCase();
          }
        }
        const response = await api.get('/notifications', { params });
        const raw = response.data.data;
        setNotifications(
          raw.map((n: any) => ({
            id: n.id,
            type: n.type,
            status: n.status,
            recipient: extractRecipient(n),
            subject: extractSubject(n),
            createdAt: n.createdAt,
          }))
        );
      } catch (err) {
        const backendError = err as { response?: { data?: { message?: string } } };
        setServerError(
          backendError.response?.data?.message || 'Failed to fetch notifications'
        );
      } finally {
        setLoading(false);
      }
    };
    fetchNotifications();
  }, [filter]);

  const selectedNotification = notifications.find((n) => n.id === selectedId);

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === 'all') return true;
      if (filter === 'failed') return n.status === 'FAILED';
      if (filter === 'unknown') return n.status === 'DELIVERY_UNKNOWN';
      return n.type === filter;
    });
  }, [notifications, filter]);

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

      {/* Status & channel filters */}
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
              <span className={`w-1.5 h-1.5 rounded-full ${STATUS_MARKER[f.key.toUpperCase()]}`} />
              {f.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        {/* Dispatch list */}
        <div className="flex-1 min-w-0">
          <Card>
            <CardContent className="p-0">
              <div className="divide-y divide-border">
                {serverError && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-md bg-destructive-bg text-destructive-text text-sm border border-destructive"
          >
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            <p>{serverError}</p>
          </div>
        )}

        {loading ? (
          <div className="text-center py-8">
            <span className="animate-spin h-8 w-8 mx-auto text-accent" />
            <p className="mt-2 text-muted">Loading notifications...</p>
          </div>
        ) : filtered.length === 0 ? (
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

        {/* Notification inspector */}
        <div className="w-[320px] flex-shrink-0">
          <Card variant="surface" padding="none" className="h-full flex flex-col">
            {selectedNotification ? (
              <>
                <CardContent className="p-4 flex-shrink-0">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="h-1 w-3 bg-accent rounded" />
                    <h2 className="text-sm font-bold text-accent">Notification details</h2>
                  </div>
                  <div className="flex items-center gap-2 mb-3">
                    <Badge variant="default" className="text-[10px] px-2 py-0.5">
                      {TYPE_LABEL[selectedNotification.type]}
                    </Badge>
                    <Badge variant="default" className={STATUS_BADGE[selectedNotification.status]}>
                      {selectedNotification.status}
                    </Badge>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">ID</div>
                      <div className="flex items-center gap-2">
                        <div className="text-xs font-mono text-surface-foreground truncate">{selectedNotification.id}</div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            navigator.clipboard.writeText(selectedNotification.id);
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
                      <div className="text-xs font-mono text-surface-foreground">{selectedNotification.type}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Status</div>
                      <span className={`text-xs font-mono font-bold ${STATUS_TEXT[selectedNotification.status]}`}>
                        {selectedNotification.status}
                      </span>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Recipient</div>
                      <div className="text-xs text-surface-foreground truncate">{selectedNotification.recipient}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Subject</div>
                      <div className="text-xs text-surface-foreground truncate">{selectedNotification.subject}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Created</div>
                      <div className="text-xs text-surface-foreground">{selectedNotification.createdAt}</div>
                    </div>
                  </div>

                  <div className="mt-4">
                    <h3 className="text-xs font-bold text-surface-muted tracking-wider mb-3">Timeline</h3>
                    <div className="space-y-4">
                      {['Created', 'Processing', selectedNotification.status].map((event, i) => {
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
                            <div className="text-xs text-surface-muted">—</div>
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