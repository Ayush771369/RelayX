import { Card, CardTitle, CardDescription, CardContent } from '@/components/Card';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/motion';
import { cn } from '@/lib/utils';
import { Mail, Activity, Settings, TrendingUp } from 'lucide-react';

const CHANNELS = [
  { label: 'Email', icon: Mail, key: 'email', marker: '■' },
  { label: 'SMS', icon: Activity, key: 'sms', marker: '●' },
  { label: 'Push', icon: Settings, key: 'push', marker: '▲' },
  { label: 'Webhook', icon: TrendingUp, key: 'webhook', marker: '◆' },
];

export default function Overview() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
          <p className="text-muted">Monitor your notification activity and project health.</p>
        </div>
        <Button variant="primary" href="#" size="sm">
          Create Notification
        </Button>
      </div>

      {/* Headline metric — Concept 3 opens with the big number */}
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-medium text-foreground">Notifications sent today</span>
        <span className="text-4xl font-bold text-accent font-mono tracking-tight">—</span>
      </div>

      {/* Channel summary cards with Concept 3 markers */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {CHANNELS.map((channel, index) => (
          <Card
            key={channel.key}
            padding="none"
            hoverable
            className={cn(
              index === 0 ? 'border-l-4 border-accent' : ''
            )}
          >
            <div className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-accent">{channel.marker}</span>
                  <CardTitle className="text-sm font-medium text-muted">{channel.label}</CardTitle>
                </div>
                <channel.icon className="h-4 w-4 text-muted" />
              </div>
              <div className="text-3xl font-bold font-mono text-foreground">—</div>
              <CardDescription className="mt-1 text-xs text-muted">No activity yet</CardDescription>
            </div>
          </Card>
        ))}
      </div>

      {/* Delivery progress indicators — dark surface with coloured segments */}
      <Card variant="surface" padding="none" className="mt-2">
        <CardContent className="p-4">
          <CardTitle className="text-sm font-semibold text-surface-foreground mb-3">
            Delivery progress
          </CardTitle>
          <div className="space-y-3">
            {CHANNELS.map((channel) => (
              <div key={channel.key} className="flex items-center gap-3">
                <span className="w-16 text-xs font-mono text-surface-muted">{channel.label}</span>
                <div className="flex-1 h-1.5 rounded-full bg-surface-2 overflow-hidden">
                  <div className="h-full bg-accent w-1/3" />
                  <div className="h-full bg-destructive w-1/12" />
                  <div className="h-full bg-unknown w-1/12" />
                </div>
                <span className="w-8 text-xs font-mono text-surface-foreground">—</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Latest dispatches — white panel */}
        <Card padding="none">
          <CardContent className="p-5">
            <CardTitle className="text-sm font-semibold text-foreground">Latest dispatches</CardTitle>
            <CardDescription className="mt-1 text-xs text-muted">
              Most recent notification deliveries across your projects.
            </CardDescription>
            <EmptyState
              className="mt-6 py-6"
              title="No recent dispatches"
              description="Deliveries will appear here as notifications are sent."
            />
          </CardContent>
        </Card>

        {/* Needs a look — near-black panel with lime heading and CTA */}
        <Card variant="surface" padding="none">
          <CardContent className="p-5">
            <div className="flex items-center gap-2 mb-2">
              <span className="h-1 w-3 bg-accent rounded" />
              <CardTitle className="text-sm font-bold text-accent">Needs a look</CardTitle>
            </div>
            <CardDescription className="mt-1 text-xs text-surface-muted">
              Review the deliveries below that require attention.
            </CardDescription>
            <div className="mt-6">
              <Button variant="primary" size="sm" href="/app/notifications">
                Review deliveries
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
