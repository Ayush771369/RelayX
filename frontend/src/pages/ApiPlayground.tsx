import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Code2, Send, Terminal, ExternalLink } from 'lucide-react';

export default function ApiPlayground() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">API Playground</h1>
        <p className="text-muted">Test the NotifyX API directly from your browser.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Code2 className="h-5 w-5" /> Request Builder
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground">Endpoint</label>
              <div className="flex gap-2">
                <select className="flex-1 px-3 py-2 bg-input-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent">
                  <option>POST /api/notifications</option>
                  <option>GET /api/notifications</option>
                  <option>GET /api/notifications/:id</option>
                </select>
                <Button variant="secondary" size="sm" href="#">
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
                  className="px-3 py-2 bg-input-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <input
                  type="text"
                  placeholder="sk_live_..."
                  className="px-3 py-2 bg-input-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
            </div>
            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground">Body</label>
              <textarea
                rows={6}
                placeholder='{
  "type": "EMAIL",
  "payload": {
    "to": "user@example.com",
    "subject": "Hello",
    "body": "Test message"
  }
}'
                className="w-full px-3 py-2 bg-input-bg border border-border rounded-md text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Terminal className="h-5 w-5" /> Response
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between items-center mb-2">
              <span className="text-xs font-mono text-muted">Status</span>
              <Badge variant="secondary">—</Badge>
            </div>
            <div className="bg-[#0f172a] rounded-md p-4 font-mono text-xs overflow-x-auto">
              <code className="text-green-400">{'// Response will appear here'}</code>
            </div>
            <Button variant="secondary" size="sm" href="#" target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" /> View API docs
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
