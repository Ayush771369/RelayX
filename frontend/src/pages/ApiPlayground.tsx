import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Button } from '@/components/Button';
import { cn } from '@/lib/utils';
import { Code2, Send, ExternalLink } from 'lucide-react';

const CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'WEBHOOK'] as const;
const STATUS_STEPS = ['Created', 'Queued', 'Sending', 'Delivered'] as const;

export default function ApiPlayground() {
  const [selectedChannel, setSelectedChannel] = useState<typeof CHANNELS[number]>('EMAIL');
  const [sent, setSent] = useState(false);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">API Playground</h1>
        <p className="text-muted">Test the NotifyX API directly from your browser.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* White composition panel */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Code2 className="h-5 w-5" /> Request Builder
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground">Channel</label>
              <div className="grid grid-cols-4 gap-2">
                {CHANNELS.map((channel) => {
                  const active = selectedChannel === channel;
                  return (
                    <button
                      key={channel}
                      onClick={() => setSelectedChannel(channel)}
                      className={cn(
                        'px-3 py-2 text-xs font-mono rounded-md transition-colors',
                        active
                          ? 'bg-accent-bg text-accent'
                          : 'bg-muted-bg text-muted hover:text-foreground hover:bg-muted-bg/80'
                      )}
                    >
                      {channel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground">Endpoint</label>
              <div className="flex gap-2">
                <select
                  defaultValue="POST /api/notifications"
                  className="flex-1 px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  <option>POST /api/notifications</option>
                  <option>GET /api/notifications</option>
                  <option>GET /api/notifications/:id</option>
                </select>
                <Button variant="secondary" size="sm" onClick={() => setSent(true)}>
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground">Headers</label>
              <div className="grid grid-cols-2 gap-4">
                <input
                  type="text"
                  placeholder="x-api-key"
                  className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <input
                  type="text"
                  placeholder="sk_live_..."
                  className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
            </div>

            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground">Body</label>
              <textarea
                rows={6}
                defaultValue='{
  "type": "EMAIL",
  "payload": {
    "to": "user@example.com",
    "subject": "Hello",
    "body": "Test message"
  }
}'
                className="w-full px-3 py-2 bg-muted-bg border border-border rounded-md text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
          </CardContent>
        </Card>

        {/* Near-black response panel */}
        <Card variant="surface" padding="none" className="h-full flex flex-col">
          <CardContent className="p-4 flex-shrink-0">
            <div className="flex items-center gap-2 mb-3">
              <span className="h-1 w-3 bg-accent rounded" />
              <CardTitle className="text-sm font-bold text-accent">Response</CardTitle>
            </div>

            <div className="mb-3">
              <h3 className="text-xs font-bold text-surface-muted tracking-wider mb-2">Status</h3>
              <div className="flex items-center gap-1">
                {STATUS_STEPS.map((step, i) => {
                  const active = i === STATUS_STEPS.length - 1;
                  const complete = i < STATUS_STEPS.length - 1;
                  return (
                    <div key={step} className="flex items-center gap-1">
                      <div className={cn('w-1.5 h-1.5 rounded-full', complete ? 'bg-success' : active ? 'bg-accent' : 'bg-surface-2')} />
                      {i < STATUS_STEPS.length - 1 && (
                        <div className={cn('w-2 h-0.5', complete ? 'bg-success' : active ? 'bg-accent' : 'bg-surface-2')} />
                      )}
                      <span className={cn('text-xs font-mono', active ? 'text-accent font-bold' : complete ? 'text-success' : 'text-surface-muted')}>{step}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 bg-surface-2 border border-border rounded-md p-3 overflow-auto">
              <code className="font-mono text-xs text-surface-foreground">{sent ? JSON.stringify({ success: true, messageId: 'msg_12345', channel: selectedChannel, status: 'queued' }, null, 2) : '// Response will appear here'}</code>
            </div>
          </CardContent>

          <div className="p-4 border-t border-surface-2 flex-shrink-0">
            <Button variant="primary" size="sm" onClick={() => setSent(true)}>
              {sent ? 'Sent' : 'Send request'}
            </Button>
            <Button variant="secondary" size="sm" href="#" target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" /> View API docs
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
