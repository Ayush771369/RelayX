import { Card, CardTitle, CardDescription } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/motion';
import { TrendingUp, Activity, Mail, Settings } from 'lucide-react';

export default function Overview() {
  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
          <p className="text-muted text-sm">Monitor your notification activity and project health.</p>
        </div>
        <Button variant="primary" href="#" size="sm">
          Create Notification
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card padding="none">
          <div className="p-4">
            <div className="flex items-center justify-between mb-2">
              <CardTitle className="text-sm font-medium text-muted">Notifications Sent</CardTitle>
              <Mail className="h-4 w-4 text-muted" />
            </div>
            <div className="text-2xl font-bold">—</div>
            <CardDescription className="mt-1 text-xs">No notifications sent yet</CardDescription>
            <div className="mt-3 flex items-center gap-1">
              <Badge variant="secondary" size="sm">All time</Badge>
            </div>
          </div>
        </Card>

        <Card padding="none">
          <div className="p-4">
            <div className="flex items-center justify-between mb-2">
              <CardTitle className="text-sm font-medium text-muted">Pending</CardTitle>
              <Activity className="h-4 w-4 text-muted" />
            </div>
            <div className="text-2xl font-bold">—</div>
            <CardDescription className="mt-1 text-xs">Waiting to be delivered</CardDescription>
            <div className="mt-3 flex items-center gap-1">
              <Badge variant="warning" size="sm">Pending</Badge>
            </div>
          </div>
        </Card>

        <Card padding="none">
          <div className="p-4">
            <div className="flex items-center justify-between mb-2">
              <CardTitle className="text-sm font-medium text-muted">Failed</CardTitle>
              <Settings className="h-4 w-4 text-muted" />
            </div>
            <div className="text-2xl font-bold">—</div>
            <CardDescription className="mt-1 text-xs">Delivery failures</CardDescription>
            <div className="mt-3 flex items-center gap-1">
              <Badge variant="destructive" size="sm">Failed</Badge>
            </div>
          </div>
        </Card>

        <Card padding="none">
          <div className="p-4">
            <div className="flex items-center justify-between mb-2">
              <CardTitle className="text-sm font-medium text-muted">Active Projects</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted" />
            </div>
            <div className="text-2xl font-bold">—</div>
            <CardDescription className="mt-1 text-xs">Configured projects</CardDescription>
            <div className="mt-3 flex items-center gap-1">
              <Badge variant="accent" size="sm">Active</Badge>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card padding="none">
          <div className="p-5">
            <CardTitle className="text-sm font-semibold">Recent Activity</CardTitle>
            <CardDescription className="mt-1 text-xs text-muted">
              Latest notification events across your projects.
            </CardDescription>
            <EmptyState
              className="mt-6 py-6"
              title="No recent activity"
              description="Notification events will appear here as they are delivered."
            />
          </div>
        </Card>

        <Card padding="none">
          <div className="p-5">
            <CardTitle className="text-sm font-semibold">Quick Actions</CardTitle>
            <CardDescription className="mt-1 text-xs text-muted">
              Common tasks to get started with NotifyX.
            </CardDescription>
            <div className="mt-4 space-y-2">
              <Button variant="secondary" className="w-full justify-start" size="sm" href="/notifications">
                Send a notification
              </Button>
              <Button variant="secondary" className="w-full justify-start" size="sm" href="/projects">
                Create a project
              </Button>
              <Button variant="secondary" className="w-full justify-start" size="sm" href="/api-playground">
                Open API Playground
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
