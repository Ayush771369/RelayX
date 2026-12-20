import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { cn } from '@/lib/utils';
import { Plus } from 'lucide-react';

const MOCK_NOTIFICATIONS = [
  { id: 'n_001', type: 'EMAIL', status: 'SENT', recipient: 'alice@example.com', subject: 'Welcome to NotifyX', createdAt: '2 min ago' },
  { id: 'n_002', type: 'SMS', status: 'SENT', recipient: '+1 555-0100', subject: 'Verification code', createdAt: '15 min ago' },
  { id: 'n_003', type: 'PUSH', status: 'PENDING', recipient: 'mobile_android_99', subject: 'New message', createdAt: '1 hour ago' },
  { id: 'n_004', type: 'EMAIL', status: 'FAILED', recipient: 'bob@example.com', subject: 'Invoice #2024', createdAt: '3 hours ago' },
  { id: 'n_005', type: 'WEBHOOK', status: 'SENT', recipient: 'https://api.example.com/hooks', subject: 'Order confirmed', createdAt: '5 hours ago' },
];

const statusStyles: Record<string, string> = {
  SENT: 'bg-success-bg text-success-text border border-success',
  PENDING: 'bg-warning-bg text-warning-text border border-warning',
  FAILED: 'bg-destructive-bg text-destructive-text border border-destructive',
};

const typeStyles: Record<string, string> = {
  EMAIL: 'bg-transparent text-muted border border-border',
  SMS: 'bg-transparent text-muted border border-border',
  PUSH: 'bg-transparent text-muted border border-border',
  WEBHOOK: 'bg-transparent text-muted border border-border',
};


export default function Notifications() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const notification = MOCK_NOTIFICATIONS.find((n) => n.id === selectedId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="text-muted">View and manage all notification deliveries.</p>
        </div>
        <Button variant="primary" href="#">
          <Plus className="mr-2 h-4 w-4" /> Create Notification
        </Button>
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        {/* White main notification list */}
        <div className="flex-1 min-w-0">
          <Card>
            <CardHeader>
              <CardTitle>All notifications</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="pb-3 text-muted font-medium">ID</th>
                      <th className="pb-3 text-muted font-medium">Type</th>
                      <th className="pb-3 text-muted font-medium">Recipient</th>
                      <th className="pb-3 text-muted font-medium">Subject</th>
                      <th className="pb-3 text-muted font-medium">Status</th>
                      <th className="pb-3 text-muted font-medium">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {MOCK_NOTIFICATIONS.map((n) => {
                      const selected = n.id === selectedId;
                      return (
                        <tr
                          key={n.id}
                          onClick={() => setSelectedId(n.id)}
                          className={cn(
                            'cursor-pointer py-4 text-foreground transition-colors',
                            selected
                              ? 'bg-accent-bg border-l-2 border-accent pl-4'
                              : 'hover:bg-muted-bg/50'
                          )}
                        >
                          <td className="font-mono text-xs">{n.id}</td>
                          <td>
                            <Badge variant="default" className={typeStyles[n.type]}>
                              {n.type}
                            </Badge>
                          </td>
                          <td className="text-foreground">{n.recipient}</td>
                          <td className="text-muted">{n.subject}</td>
                          <td>
                            <Badge variant="default" className={statusStyles[n.status]}>
                              {n.status}
                            </Badge>
                          </td>
                          <td className="text-muted">{n.createdAt}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Near-black detail inspector */}
        <div className="w-[320px] flex-shrink-0">
          <Card variant="surface" padding="none" className="h-full flex flex-col">
            {notification ? (
              <>
                <CardContent className="p-4 flex-shrink-0">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="h-1 w-3 bg-accent rounded" />
                    <h2 className="text-sm font-bold text-accent">Notification details</h2>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">ID</div>
                      <div className="text-xs font-mono text-surface-foreground truncate">{notification.id}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Type</div>
                      <div className="text-xs font-mono text-surface-foreground">{notification.type}</div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-20 text-xs font-mono text-surface-muted">Status</div>
                      <span className={`text-xs font-mono text-accent font-bold`}>{notification.status}</span>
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
                </CardContent>

                <CardContent className="flex-1 p-4 overflow-y-auto">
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
