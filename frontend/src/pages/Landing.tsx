import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Button } from '@/components/Button';
import { RefreshCw } from 'lucide-react';

const NAV_LINKS: Array<{ href: string; label: string; external?: boolean }> = [
  { href: '/product', label: 'Product' },
  { href: '/docs', label: 'Docs' },
  { href: 'https://github.com/notifyx/notifyx', label: 'GitHub', external: true },
] as const;

type Stage = 'idle' | 'sending' | 'processing' | 'sent';

const EXAMPLE_ID = 'n_01HZ8K2F';
const EXAMPLE_PAYLOAD = { type: 'EMAIL', payload: { to: 'dev@example.com', subject: 'Welcome', body: '…' } };

export default function Landing() {
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>('idle');
  const [selectedId, setSelectedId] = useState<string | null>(EXAMPLE_ID);

  // Redirect already-authenticated visitors to the dashboard
  const hasToken =
    typeof window !== 'undefined' && !!localStorage.getItem('notifyx_access_token');

  // Perform navigation in an effect, not during render, to avoid
  // side effects during the render phase which can corrupt React Router state.
  useEffect(() => {
    if (hasToken) {
      navigate('/app', { replace: true });
    }
  }, [hasToken, navigate]);

  if (hasToken) return null;

  const handleSendExample = () => {
    setStage('sending');
    const timer = setTimeout(() => {
      setStage('processing');
      const timer2 = setTimeout(() => {
        setStage('sent');
        clearTimeout(timer2);
      }, 900);
      clearTimeout(timer);
    }, 700);
  };

  return (
    <div className="min-h-dvh bg-background text-foreground selection:bg-accent selection:text-white">
      {/* Navigation */}
      <header className="sticky top-0 z-20 border-b border-border bg-background">
        <div className="flex items-center justify-between px-6 md:px-8">
          <div className="flex items-center gap-2">
            <span className="font-condensed text-xl font-bold tracking-tighter">NotifyX</span>
          </div>
          <nav className="items-center gap-8 text-sm font-medium hidden md:flex">
            {NAV_LINKS.map((link) => (
              <span key={link.label} className="relative">
                {link.external ? (
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground hover:text-accent transition-colors"
                  >
                    {link.label}
                  </a>
                ) : (
                  <Link
                    to={link.href}
                    className="text-foreground hover:text-accent transition-colors"
                  >
                    {link.label}
                  </Link>
                )}
              </span>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <Link to="/login" className="text-sm font-medium text-foreground hover:text-accent transition-colors">
              Sign in
            </Link>
            <Button variant="primary" size="sm" href="/register">
              Get started
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="px-6 pt-24 md:pt-36 pb-20 md:pb-32 border-b border-border">
          <div className="container-record mx-auto">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-start">
              <div className="space-y-8">
                <h1 className="text-5xl md:text-6xl font-bold tracking-tighter leading-[1.05] mb-6">
                  Every notification, on the record.
                </h1>
                <p className="text-lg leading-relaxed max-w-[46ch] text-foreground">
                  One API for email, SMS, push and webhooks. NotifyX writes every notification
                  down before it sends it, so you always know what happened.
                </p>
                <div className="flex flex-col sm:flex-row gap-4">
                  <Button variant="primary" size="lg" href="/register">
                    Get an API key
                  </Button>
                  <Button variant="ghost" size="lg" href="/docs">
                    Docs <span aria-hidden="true"> → </span>
                  </Button>
                </div>
              </div>

              <div className="bg-[#f5f5f3] border border-border rounded-sm p-5">
                <div className="flex items-center justify-between mb-4">
                  <span className="font-condensed text-xs font-bold tracking-wider text-muted uppercase">REQUEST</span>
                  <span className="font-condensed text-xs font-bold tracking-wider text-muted uppercase">RECORD</span>
                </div>
                <div className="flex items-center justify-between gap-6">
                  <div className="flex-1">
                    <div className="font-mono-brand text-xs text-muted mb-2">POST /api/notifications</div>
                    <div className="bg-white border border-border rounded-sm p-3 font-mono-brand text-[11px] leading-relaxed mb-4">
                      {`{
  channel: 'EMAIL',
  recipient: 'dev@example.com',
}`}
</div>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleSendExample}
                      className="w-full"
                    >
                      {stage === 'sending' ? (
                        <>
                          <RefreshCw className="mr-2 h-3 w-3 animate-spin" /> Sending…
                        </>
                      ) : (
                        <>Send example</>
                      )}
                    </Button>
                  </div>
                  <div className="flex-1">
                    <div className="space-y-2">
                      {['PENDING', 'PROCESSING', 'SENT'].map((status, i) => {
                        const active = stage === 'sending' && i === 0;
                        const processing = stage === 'processing' && i === 1;
                        const sent = stage === 'sent' && i === 2;
                        const complete = stage === 'sent' && i < 2;
                        const current = active || processing || sent;
                        return (
                          <div
                            key={status}
                            className={`
                              flex items-center gap-2 py-1.5 font-mono-brand text-xs
                              ${current ? 'text-foreground font-bold' : 'text-muted'}
                              ${sent ? 'highlight-sent' : ''}
                            `}
                          >
                            <div
                              className={`w-1.5 h-1.5 rounded-full ${
                                complete || sent
                                  ? 'bg-sent'
                                  : current
                                    ? 'bg-processing'
                                    : 'bg-pending'
                              }`}
                            />
                            <span>{status}</span>
                            <span className="ml-auto text-[10px]">
                              {status === 'PENDING' && 'saved'}
                              {status === 'PROCESSING' && 'worker took it'}
                              {status === 'SENT' && 'handed off'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <p className="mt-3 text-[11px] text-muted">
                      Simulation only — no notification is actually sent.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* The problem */}
        <section className="px-6 py-24 border-b border-border">
          <div className="container-record mx-auto">
            <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-6">
              The problem
            </div>
            <h2 className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight mb-10">
              Sending is one line. Delivering it isn&apos;t.
            </h2>
            <div className="bg-white border border-border rounded-sm p-6">
              <div className="font-mono-brand text-[11px] text-muted mb-3">// Your application</div>
              <div className="bg-[#f5f5f3] border border-border rounded-sm p-4 font-mono-brand text-[11px] leading-relaxed mb-6">
                {`await sendEmail({
  to: 'dev@example.com',
  subject: 'Welcome',
  body: '…',
});`}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="flex items-start gap-3">
                  <span className="shrink-0 font-mono-brand text-accent font-bold">1</span>
                  <p className="text-[11px] text-foreground">
                    The provider is slow, so your request is slow.
                  </p>
                </div>
                <div className="flex items-start gap-3">
                  <span className="shrink-0 font-mono-brand text-accent font-bold">2</span>
                  <p className="text-[11px] text-foreground">
                    The app can crash after saving, before sending.
                  </p>
                </div>
                <div className="flex items-start gap-3 mt-4">
                  <span className="shrink-0 font-mono-brand text-accent font-bold">3</span>
                  <p className="text-[11px] text-foreground">
                    A temporary failure needs retry handling.
                  </p>
                </div>
                <div className="flex items-start gap-3 mt-4">
                  <span className="shrink-0 font-mono-brand text-accent font-bold">4</span>
                  <p className="text-[11px] text-foreground">
                    A timeout can leave the outcome uncertain.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* The answer */}
        <section className="px-6 py-24 border-b border-border">
          <div className="container-record mx-auto">
            <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-6">
              The answer
            </div>
            <h2 className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight mb-10">
              One transaction, every step accounted for
            </h2>

            {/* Architecture diagram */}
            <div className="bg-white border border-border rounded-sm p-6 mb-10 relative">
              <div className="flex items-center gap-3 text-xs font-mono-brand text-accent mb-6">
                <span>API</span>
                <span className="text-muted">→</span>
                <span>PostgreSQL</span>
                <span className="text-muted">→</span>
                <span>Outbox Relay</span>
                <span className="text-muted">→</span>
                <span>BullMQ</span>
                <span className="text-muted">→</span>
                <span>Worker</span>
                <span className="text-muted">→</span>
                <span>Provider</span>
              </div>
              <div className="grid grid-cols-12 gap-4">
                <div className="col-span-2 border-r border-border p-4">
                  <div className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase mb-2">
                    API
                  </div>
                  <div className="text-[11px] text-foreground">
                    Accepts the request, returns 202 immediately.
                  </div>
                  <div className="mt-2 font-mono-brand text-[10px] text-muted">
                    POST /api/notifications
                  </div>
                </div>
                <div className="col-span-5 border-r border-border p-4 relative">
                  <div className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase mb-2">
                    PostgreSQL transaction
                  </div>
                  <div className="text-[11px] text-foreground">
                    Notification and OutboxEvent rows written together.
                  </div>
                  <div className="mt-2 p-3 bg-[#f5f5f3] border border-border rounded-sm font-mono-brand text-[10px] leading-relaxed">
                    BEGIN;<br />
                    INSERT INTO Notification …;<br />
                    INSERT INTO OutboxEvent …;<br />
                    COMMIT;
                  </div>
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-background px-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-accent" />
                    <span className="text-[10px] font-mono-brand text-accent font-bold">One transaction</span>
                  </div>
                </div>
                <div className="col-span-5 p-4">
                  <div className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase mb-2">
                    Outbox Relay → BullMQ → Worker → Provider
                  </div>
                  <div className="text-[11px] text-foreground">
                    Relay claims the OutboxEvent, enqueues a BullMQ job, the
                    worker calls the provider and records the outcome.
                  </div>
                  <div className="mt-2 font-mono-brand text-[10px] text-muted">
                    OutboxEvent: PENDING → CLAIMED → PUBLISHED<br />
                    Notification: PENDING → PROCESSING → SENT / FAILED / DELIVERY_UNKNOWN
                  </div>
                </div>
              </div>
            </div>

            {/* Numbered answers */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="flex items-start gap-3">
                <span className="shrink-0 font-mono-brand text-accent font-bold">1</span>
                <p className="text-[11px] text-foreground">
                  API accepts immediately — provider slowness never blocks your request.
                </p>
              </div>
              <div className="flex items-start gap-3">
                <span className="shrink-0 font-mono-brand text-accent font-bold">2</span>
                <p className="text-[11px] text-foreground">
                  Notification is durably recorded before any crash can lose it.
                </p>
              </div>
              <div className="flex items-start gap-3 mt-4">
                <span className="shrink-0 font-mono-brand text-accent font-bold">3</span>
                <p className="text-[11px] text-foreground">
                  Worker retries on temporary failures, bounded by policy.
                </p>
              </div>
              <div className="flex items-start gap-3 mt-4">
                <span className="shrink-0 font-mono-brand text-accent font-bold">4</span>
                <p className="text-[11px] text-foreground">
                  Ambiguous outcomes become DELIVERY_UNKNOWN, never guesswork.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* The product */}
        <section className="px-6 py-24 border-b border-border">
          <div className="container-record mx-auto">
            <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-6">
              The product
            </div>
            <h2 className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight mb-10">
              What you actually get
            </h2>
            <div className="bg-white border border-border rounded-sm overflow-hidden">
              <div className="grid grid-cols-1 lg:grid-cols-3 border-r border-border">
                {/* History list */}
                <div className="p-4">
                  <div className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase mb-4">
                    Notification history
                  </div>
                  <div className="space-y-2">
                    {[
                      { id: EXAMPLE_ID, type: 'EMAIL', status: 'SENT', recipient: 'dev@example.com', subject: 'Welcome', time: '2 min ago' },
                      { id: 'n_01HZ8K2G', type: 'SMS', status: 'PENDING', recipient: '+1 555-0100', subject: 'Verification code', time: '15 min ago' },
                      { id: 'n_01HZ8K2H', type: 'PUSH', status: 'PROCESSING', recipient: 'mobile_android_99', subject: 'New message', time: '1 hour ago' },
                    ].map((n) => (
                      <div
                        key={n.id}
                        onClick={() => setSelectedId(n.id)}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-sm text-sm cursor-pointer transition-colors ${
                          selectedId === n.id
                            ? 'bg-accent-bg border-l-2 border-accent pl-3.5'
                            : 'hover:bg-[#f5f5f3]'
                        }`}
                      >
                        <div className={`w-2 h-2 rounded-full ${
                          n.status === 'SENT' ? 'bg-sent' :
                          n.status === 'PROCESSING' ? 'bg-processing' :
                          'bg-pending'
                        }`} />
                        <span className="font-mono-brand text-[10px] text-muted truncate">{n.id}</span>
                        <span className="font-mono-brand text-[10px] text-foreground truncate">{n.recipient}</span>
                        <span className="font-mono-brand text-[10px] text-foreground truncate">{n.subject}</span>
                        <span className="ml-auto text-[10px] text-muted">{n.time}</span>
                        <span className={`font-mono-brand text-[10px] font-bold ${
                          n.status === 'SENT' ? 'text-sent' :
                          n.status === 'PROCESSING' ? 'text-accent' :
                          'text-muted'
                        }`}>{n.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {/* Divider */}
                <div className="border-l border-border hidden lg:block" />
                {/* Selected record */}
                <div className="p-4 bg-[#f5f5f3]">
                  {selectedId ? (
                    <>
                      <div className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase mb-4">
                        Record · {selectedId}
                      </div>
                      <div className="bg-white border border-border rounded-sm p-3 font-mono-brand text-[10px] leading-relaxed mb-4">
                        {`id: ${selectedId}
type: EMAIL
status: SENT
recipient: dev@example.com
subject: Welcome
provider_outcome: DEFINITIVE_SUCCESS
attempts: 1`}
                      </div>
                      <div className="border-t border-border pt-4">
                        <div className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase mb-3">
                          Timeline
                        </div>
                        <div className="space-y-4">
                          {['Created', 'Processing', 'Sent'].map((event, i) => (
                            <div key={event} className="relative pl-8">
                              <div
                                className={`absolute left-0 top-2 w-1.5 h-1.5 rounded-full ${
                                  i === 2 ? 'bg-sent' : i < 2 ? 'bg-processing' : 'bg-pending'
                                }`}
                              />
                              <div className={`text-xs ${
                                i === 2 ? 'text-accent font-bold' : 'text-foreground'
                              }`}>{event}</div>
                              <div className="text-xs text-muted">—</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="h-32 flex items-center justify-center text-[11px] text-muted">
                      Select a notification to inspect its record.
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Channels */}
        <section className="px-6 py-24 border-b border-border">
          <div className="container-record mx-auto">
            <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-6">
              Channels
            </div>
            <h2 className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight mb-10">
              Four channels, one contract
            </h2>
            <div className="overflow-x-auto border border-border">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border">
                    <th className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase p-4">
                      Channel
                    </th>
                    <th className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase p-4">
                      What you provide
                    </th>
                    <th className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase p-4">
                      Where it goes
                    </th>
                    <th className="font-condensed text-[10px] font-bold tracking-wider text-muted uppercase p-4">
                      What SENT means
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border">
                    <td className="p-4 font-mono-brand text-[11px]">Email</td>
                    <td className="p-4 font-mono-brand text-[11px]">to, subject, body</td>
                    <td className="p-4 font-mono-brand text-[11px]">SMTP provider</td>
                    <td className="p-4 font-mono-brand text-[11px]">Provider accepted the message</td>
                  </tr>
                  <tr className="border-b border-border">
                    <td className="p-4 font-mono-brand text-[11px]">SMS</td>
                    <td className="p-4 font-mono-brand text-[11px]">to, message</td>
                    <td className="p-4 font-mono-brand text-[11px]">SMS gateway</td>
                    <td className="p-4 font-mono-brand text-[11px]">Provider accepted the message</td>
                  </tr>
                  <tr className="border-b border-border">
                    <td className="p-4 font-mono-brand text-[11px]">Push</td>
                    <td className="p-4 font-mono-brand text-[11px]">deviceId, message</td>
                    <td className="p-4 font-mono-brand text-[11px]">Push service</td>
                    <td className="p-4 font-mono-brand text-[11px]">Provider accepted the message</td>
                  </tr>
                  <tr className="border-b border-border">
                    <td className="p-4 font-mono-brand text-[11px]">Webhook</td>
                    <td className="p-4 font-mono-brand text-[11px]">url, event, data</td>
                    <td className="p-4 font-mono-brand text-[11px]">Your endpoint</td>
                    <td className="p-4 font-mono-brand text-[11px]">Your endpoint returned 2xx</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-6 text-[11px] text-muted">
              SENT means the provider accepted the request — not that the recipient read it.
              Ambiguous outcomes are recorded as DELIVERY_UNKNOWN.
            </p>
          </div>
        </section>

        {/* Getting started */}
        <section className="px-6 py-24 border-b border-border">
          <div className="container-record mx-auto">
            <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-6">
              Getting started
            </div>
            <h2 className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight mb-10">
              Send your first notification
            </h2>
            <div className="space-y-10">
              {[
                {
                  num: '1',
                  title: 'Create a project',
                  description:
                    'Sign up and create a project in the NotifyX dashboard.',
                  route: 'POST /api/projects',
                  body: JSON.stringify({ name: 'Production API' }, null, 2),
                },
                {
                  num: '2',
                  title: 'Generate an API key',
                  description:
                    'Generate a key scoped to your project from the dashboard.',
                  route: 'POST /api/projects/:projectId/apikeys',
                  body: '—',
                },
                {
                  num: '3',
                  title: 'Send a notification',
                  description: 'POST to the notifications API with your API key.',
                  route: 'POST /api/notifications',
                  body: JSON.stringify(EXAMPLE_PAYLOAD, null, 2),
                },
                {
                  num: '4',
                  title: 'Check its status',
                  description:
                    'Poll the notification record to watch it move through states.',
                  route: 'GET /api/notifications/:notificationId',
                  body: '—',
                },
              ].map((step) => (
                <div key={step.num} className="border-b border-border pb-10 last:border-none">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
                    <div className="md:col-span-3">
                      <div className="flex items-start gap-4">
                        <span className="shrink-0 w-8 h-8 rounded-full bg-accent text-white flex items-center justify-center font-mono-brand text-xs font-bold">
                          {step.num}
                        </span>
                        <div>
                          <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-1">
                            {step.title}
                          </div>
                          <p className="text-[11px] text-muted">{step.description}</p>
                        </div>
                      </div>
                    </div>
                    <div className="md:col-span-9">
                      <div className="bg-[#f5f5f3] border border-border rounded-sm p-4 font-mono-brand text-[10px] leading-relaxed">
                        <div className="font-condensed text-[9px] font-bold tracking-wider text-muted uppercase mb-2">
                          {step.route}
                        </div>
                        {step.body === '—' ? (
                          <span className="text-muted">—</span>
                        ) : (
                          step.body
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* What we don't promise */}
        <section className="px-6 py-24">
          <div className="container-record mx-auto">
            <div className="font-condensed text-xs font-bold tracking-wider text-muted uppercase mb-6">
              What we don&apos;t promise
            </div>
            <h2 className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight mb-10">
              Delivery is not the same as receipt
            </h2>
            <div className="space-y-6 bg-[#f5f5f3] border border-border rounded-sm p-6">
              <div className="flex gap-4">
                <span className="shrink-0 font-mono-brand text-[11px] text-accent font-bold">SENT</span>
                <p className="text-[11px] text-foreground">
                  The provider accepted the request. It does not mean the recipient read it,
                  opened it, or clicked it.
                </p>
              </div>
              <div className="flex gap-4">
                <span className="shrink-0 font-mono-brand text-[11px] text-accent font-bold">DELIVERY_UNKNOWN</span>
                <p className="text-[11px] text-foreground">
                  The outcome was ambiguous — the provider could not confirm success or failure.
                  NotifyX records this plainly rather than guessing.
                </p>
              </div>
              <div className="flex gap-4">
                <span className="shrink-0 font-mono-brand text-[11px] text-accent font-bold">Retries</span>
                <p className="text-[11px] text-foreground">
                  Retries are bounded and depend on the outcome classification and your
                  configured policy. They do not continue forever.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="px-6 py-24 border-t border-border">
          <div className="container-record mx-auto">
            <div className="border-b border-border pb-10">
              <p className="text-4xl md:text-5xl font-bold tracking-tighter leading-tight">
                Send one. Read its record.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-4">
              <Button variant="primary" size="lg" href="/register">
                Create a project
              </Button>
              <Button variant="ghost" size="lg" href="/docs">
                API reference <span aria-hidden="true"> → </span>
              </Button>
            </div>
            <footer className="mt-16 pt-8 border-t border-border">
              <p className="text-[10px] text-muted tracking-wider uppercase">
                NotifyX · Infrastructure for reliable notifications
              </p>
              <nav className="flex gap-6 mt-3">
                {NAV_LINKS.map((link) => (
                  <span key={link.label} className="relative">
                    {link.external ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-muted hover:text-accent transition-colors"
                      >
                        {link.label}
                      </a>
                    ) : (
                      <Link
                        to={link.href}
                        className="text-[11px] text-muted hover:text-accent transition-colors"
                      >
                        {link.label}
                      </Link>
                    )}
                  </span>
                ))}
              </nav>
            </footer>
          </div>
        </section>
      </main>
    </div>
  );
}
