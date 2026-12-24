import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Button } from '@/components/Button';
import { cn } from '@/lib/utils';
import { Code2, Send, ExternalLink, Mail, Phone, Smartphone, Link } from 'lucide-react';
import { api, setAuthFailureHandler } from '@/lib/api';
import { useApiKey } from '@/context/ApiKeyContext';

const CHANNELS = [
  { value: 'EMAIL', label: 'Email', icon: Mail, marker: '■' },
  { value: 'SMS', label: 'SMS', icon: Phone, marker: '●' },
  { value: 'PUSH', label: 'Push', icon: Smartphone, marker: '▲' },
  { value: 'WEBHOOK', label: 'Webhook', icon: Link, marker: '◆' },
];

const TEMPLATES = [
  { value: 'password_reset', label: 'Password reset' },
  { value: 'welcome', label: 'Welcome' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'otp_login', label: 'OTP login' },
];

const TEMPLATE_SUBJECT: Record<string, string> = {
  password_reset: 'Reset your Acme password',
  welcome: 'Welcome to Acme',
  invoice: 'Invoice #2024',
  otp_login: 'Your login code',
};

const DEFAULT_BODY = JSON.stringify({ ttl: '15m', name: 'Maya' }, null, 2);

type Stage = 'idle' | 'sending' | 'sent' | 'failed';

interface NotificationResult {
  id: string;
  type: string;
  status: string;
  payload: {
    recipient: string;
    subject?: string;
    body?: string;
    ttl?: string;
    message?: string;
    title?: string;
    url?: string;
    event?: string;
  };
  ms: number;
  json: string;
}

export default function ApiPlayground() {
  const [selectedChannel, setSelectedChannel] = useState<string>('EMAIL');
  const [recipient, setRecipient] = useState('maya@acme.dev');
  const [template, setTemplate] = useState('password_reset');
  const [body, setBody] = useState(DEFAULT_BODY);
  const { apiKey, setApiKey } = useApiKey();
  const [stage, setStage] = useState<Stage>('idle');
  const [result, setResult] = useState<NotificationResult | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem('notifyx_access_token');
    if (stored) {
      setAuthFailureHandler(() => {
        localStorage.removeItem('notifyx_access_token');
        localStorage.removeItem('notifyx_refresh_token');
      });
    }
  }, []);

  type Payload = {
  to: string;
  subject?: string;
  body?: string;
  ttl?: string;
  message?: string;
  title?: string;
  url?: string;
  event?: string;
  deviceId?: string;
  data?: any;
};

const buildPayload = (): Payload => {
  const parsed = JSON.parse(body || '{}');
  const base: Payload = { to: recipient };
  if (selectedChannel === 'EMAIL') {
    base.subject = TEMPLATE_SUBJECT[template];
    base.body = parsed.body || parsed.name || 'Notification';
  } else if (selectedChannel === 'SMS') {
    base.message = parsed.body || 'Your NotifyX code';
  } else if (selectedChannel === 'PUSH') {
    base.deviceId = recipient;
    base.message = parsed.body || 'You have a new notification';
    base.title = parsed.name || 'NotifyX';
  } else if (selectedChannel === 'WEBHOOK') {
    base.url = parsed.url || 'https://example.com/webhook';
    base.event = parsed.event || 'notification_sent';
    base.data = parsed;
  }
  return base;
};

  const handleSend = async () => {
    if (stage === 'sending' || stage === 'failed') return;
    if (!apiKey) {
      setStage('failed' as const);
      setResult({
        id: '',
        type: selectedChannel,
        status: 'FAILED' as const,
        payload: { recipient } as const,
        json: 'No API key configured. Generate one in Settings first.',
        ms: 0,
      } as NotificationResult);
      return;
    }
    setStage('sending');
    setResult(null);
    try {
      const start = Date.now();
      const response = await api.post('/notifications', {
        type: selectedChannel,
        payload: buildPayload(),
      }, {
        headers: {
          'x-api-key': apiKey,
        },
      });
      const duration = Date.now() - start;
      const notification = response.data.data;
      setStage('sent');
      setResult({
        id: notification.id,
        type: notification.type,
        status: notification.status,
        payload: notification.payload,
        ms: duration,
        json: JSON.stringify(notification, null, 2),
      } as NotificationResult);
    } catch (err) {
      setStage('failed' as const);
      const apiErr = err as { response?: { data?: { message?: string } } };
      setResult({
        id: '',
        type: selectedChannel,
        status: 'FAILED' as const,
        payload: { recipient } as const,
        json: apiErr.response?.data?.message || 'Send failed',
        ms: 0,
      } as NotificationResult);
    }
  };

  let previewBody = 'Hi Maya, use the link below within 15 minutes.';
  try {
    const parsed = JSON.parse(body || '{}');
    if (parsed.to || parsed.subject || parsed.body || parsed.name || parsed.ttl) {
      previewBody = `Hi ${parsed.name ?? 'there'}, use the link below within ${parsed.ttl ?? '15'} minutes.`;
    }
  } catch {
    // keep default preview
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">API Playground</h1>
        <p className="text-muted">Test the NotifyX API directly from your browser.</p>
      </div>

      {/* 3-step compose flow — Concept 3 p.9 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Step 1 + 2: channel + compose */}
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Code2 className="h-5 w-5" /> Request Builder
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">

              {/* Step 1 — Pick a channel */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent" /> 1 · Pick a channel
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {CHANNELS.map((channel) => {
                    const active = selectedChannel === channel.value;
                    const Icon = channel.icon;
                    return (
                      <button
                        key={channel.value}
                        onClick={() => setSelectedChannel(channel.value)}
                        className={cn(
                          'flex flex-col items-center gap-1.5 px-3 py-3 rounded-md border transition-colors cursor-pointer text-xs',
                          active
                            ? 'bg-accent-bg text-accent border border-accent/50'
                            : 'border-border text-muted hover:text-foreground hover:bg-muted-bg/80'
                        )}
                      >
                        <Icon className="h-4 w-4" />
                        <span className="text-[10px] font-mono font-bold">{channel.marker}</span>
                        <span className="leading-none">{channel.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2 — Compose */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent" /> 2 · Compose
                </div>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium text-foreground">Recipient</label>
                    <input
                      type={selectedChannel === 'EMAIL' ? 'email' : 'text'}
                      placeholder="maya@acme.dev"
                      value={recipient}
                      onChange={(e) => setRecipient(e.target.value)}
                      className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium text-foreground">Template</label>
                    <select
                      value={template}
                      onChange={(e) => setTemplate(e.target.value)}
                      className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                    >
                      {TEMPLATES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium text-foreground">Body</label>
                    <textarea
                      rows={6}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      className="w-full px-3 py-2 bg-muted-bg border border-border rounded-md text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                  </div>
                </div>
              </div>

              {/* Step 3 — Send with */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent" /> 3 · Send with
                </div>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium text-foreground">API key</label>
                    <input
                      type="text"
                      placeholder="sk_live_..."
                      value={apiKey || ''}
                      onChange={(e) => setApiKey(e.target.value)}
                      className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleSend}
                                      >
                    {stage === 'sending' ? (
                      <>
                        <svg className="animate-spin mr-2 h-3 w-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        Sending…
                      </>
                    ) : (
                      <>
                        <Send className="mr-2 h-3 w-3" /> Send test notification
                      </>
                    )}
                  </Button>
                </div>
              </div>

            </CardContent>
          </Card>

          {/* Preview */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Code2 className="h-5 w-5" /> Preview
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-full bg-muted-bg flex items-center justify-center text-sm text-muted">
                  <Mail className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-medium text-foreground">{recipient}</div>
                  <div className="text-xs text-muted">{TEMPLATE_SUBJECT[template]}</div>
                </div>
              </div>
              <div className="rounded-md bg-muted-bg/50 p-3 border border-border">
                <p className="text-sm text-foreground">{previewBody}</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Result / response panel — dark surface */}
        <Card variant="surface" padding="none" className="h-full flex flex-col">
          {stage === 'sent' && result ? (
            <>
              <CardContent className="p-4 shrink-0">
                <div className="flex items-center gap-2 mb-3">
                  <span className="h-1 w-3 bg-accent rounded" />
                  <CardTitle className="text-sm font-bold text-accent">Result</CardTitle>
                </div>
                <div className="flex items-center gap-2 mb-3">
                  <span className={`text-xs font-bold ${Number(result.status) >= 200 && Number(result.status) < 300 ? 'text-success' : 'text-destructive'}`}>
                    {result.status}
                  </span>
                  <span className="text-xs font-mono text-surface-muted">· {Number(result.status) >= 200 && Number(result.status) < 300 ? 'Accepted' : 'Error'}</span>
                  <span className="w-px h-3 bg-surface-2 mx-2" />
                  <span className="text-xs font-mono text-surface-muted">{result.ms} ms</span>
                </div>
                <div className="rounded-md bg-surface-2 border border-surface-2 p-3 overflow-auto mb-3">
                  <code className="font-mono text-xs text-surface-foreground">{result.json}</code>
                </div>
                <div className="flex items-center gap-3 text-xs text-surface-muted">
                  <span className="font-mono text-accent">Pending → Processing → Sent…</span>
                  <div className="flex-1 h-0.5 bg-surface-2" />
                  <div className="flex items-center gap-1">
                    <button onClick={() => navigator.clipboard.writeText(result.json)} className="text-accent hover:underline text-sm">Copy as cURL</button>
                    <span className="text-surface-muted">·</span>
                    <button onClick={() => navigator.clipboard.writeText(result.json)} className="text-accent hover:underline text-sm">Node</button>
                    <span className="text-surface-muted">·</span>
                    <button onClick={() => navigator.clipboard.writeText(result.json)} className="text-accent hover:underline text-sm">Python</button>
                  </div>
                </div>
              </CardContent>
              <div className="p-4 border-t border-surface-2 shrink-0">
                <Button variant="secondary" size="sm" className="bg-surface-2 text-surface-foreground border border-surface-2 hover:bg-surface" onClick={() => { setStage('idle'); setResult(null); }}>
                  Send another
                </Button>
              </div>
            </>
          ) : (
            <>
              <CardContent className="p-4 shrink-0">
                <div className="flex items-center gap-2 mb-3">
                  <span className="h-1 w-3 bg-accent rounded" />
                  <CardTitle className="text-sm font-bold text-accent">Response</CardTitle>
                </div>
                <div className="mb-3">
                  <h3 className="text-xs font-bold text-surface-muted tracking-wider mb-2">Status</h3>
                  <div className="flex items-center gap-1">
                    {['Created', 'Queued', 'Sending', 'Delivered'].map((step, i) => {
                      const active = i === 3 && stage === 'sent';
                      const complete = i < 3 && stage === 'sent';
                      return (
                        <div key={step} className="flex items-center gap-1">
                          <div className={cn('w-1.5 h-1.5 rounded-full', complete ? 'bg-success' : active ? 'bg-accent' : 'bg-surface-2')} />
                          {i < 3 && (
                            <div className={cn('w-2 h-0.5', complete ? 'bg-success' : active ? 'bg-accent' : 'bg-surface-2')} />
                          )}
                          <span className={cn('text-xs font-mono', active ? 'text-accent font-bold' : complete ? 'text-success' : 'text-surface-muted')}>{step}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="flex-1 bg-surface-2 border border-surface-2 rounded-md p-3 overflow-auto">
                  <code className="font-mono text-xs text-surface-foreground">// Result will appear here</code>
                </div>
              </CardContent>
              <div className="p-4 border-t border-surface-2 shrink-0">
                <Button variant="primary" size="sm" onClick={handleSend}>
                  {stage === 'sending' ? 'Sending…' : 'Send test notification →'}
                </Button>
                <Button variant="secondary" size="sm" className="bg-surface-2 text-surface-foreground border border-surface-2 hover:bg-surface" href="#" target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-3 w-3" /> View API docs
                </Button>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
