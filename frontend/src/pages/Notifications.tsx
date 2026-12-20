import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Plus } from 'lucide-react';

const MOCK_NOTIFICATIONS = [
  { id: 'n_001', type: 'EMAIL', status: 'SENT', recipient: 'alice@example.com', subject: 'Welcome to NotifyX', createdAt: '2 min ago' },
  { id: 'n_002', type: 'SMS', status: 'SENT', recipient: '+1 555-0100', subject: 'Verification code', createdAt: '15 min ago' },
  { id: 'n_003', type: 'PUSH', status: 'PENDING', recipient: 'mobile_android_99', subject: 'New message', createdAt: '1 hour ago' },
  { id: 'n_004', type: 'EMAIL', status: 'FAILED', recipient: 'bob@example.com', subject: 'Invoice #2024', createdAt: '3 hours ago' },
  { id: 'n_005', type: 'WEBHOOK', status: 'SENT', recipient: 'https://api.example.com/hooks', subject: 'Order confirmed', createdAt: '5 hours ago' },
];

const statusStyles: Record<string, string> = {
  SENT: 'bg-green-50 text-green-700 border border-green-100',
  PENDING: 'bg-amber-50 text-amber-700 border border-amber-100',
  FAILED: 'bg-red-50 text-red-700 border border-red-100',
};

const typeStyles: Record<string, string> = {
  EMAIL: 'bg-blue-50 text-blue-700 border border-blue-100',
  SMS: 'bg-purple-50 text-purple-700 border border-purple-100',
  PUSH: 'bg-indigo-50 text-indigo-700 border border-indigo-100',
  WEBHOOK: 'bg-orange-50 text-orange-700 border border-orange-100',
};

export default function Notifications() {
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
                {MOCK_NOTIFICATIONS.map((n) => (
                  <tr key={n.id} className="hover:bg-muted-bg/50 transition-colors group">
                    <td className="py-4 text-foreground font-mono text-xs">{n.id}</td>
                    <td className="py-4">
                      <Badge variant="default" className={typeStyles[n.type]}>
                        {n.type}
                      </Badge>
                    </td>
                    <td className="py-4 text-foreground">{n.recipient}</td>
                    <td className="py-4 text-muted">{n.subject}</td>
                    <td className="py-4">
                      <Badge variant="default" className={statusStyles[n.status]}>
                        {n.status}
                      </Badge>
                    </td>
                    <td className="py-4 text-muted">{n.createdAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
