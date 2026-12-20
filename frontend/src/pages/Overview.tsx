import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { TrendingUp, Activity, Mail, Settings } from 'lucide-react';

export default function Overview() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
          <p className="text-muted">Monitor your notification activity and project health.</p>
        </div>
        <Button variant="primary" href="#">
          Create Notification
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-4">
            <CardTitle className="text-sm">Notifications Sent</CardTitle>
            <Mail className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">—</div>
            <CardDescription className="mt-2">No notifications sent yet</CardDescription>
          </CardContent>
          <CardFooter>
            <Badge variant="secondary">All time</Badge>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-4">
            <CardTitle className="text-sm">Pending</CardTitle>
            <Activity className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">—</div>
            <CardDescription className="mt-2">Waiting to be delivered</CardDescription>
          </CardContent>
          <CardFooter>
            <Badge variant="warning">Pending</Badge>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-4">
            <CardTitle className="text-sm">Failed</CardTitle>
            <Settings className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">—</div>
            <CardDescription className="mt-2">Delivery failures</CardDescription>
          </CardContent>
          <CardFooter>
            <Badge variant="destructive">Failed</Badge>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-4">
            <CardTitle className="text-sm">Active Projects</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">—</div>
            <CardDescription className="mt-2">Configured projects</CardDescription>
          </CardContent>
          <CardFooter>
            <Badge variant="accent">Active</Badge>
          </CardFooter>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Recent Activity</CardTitle>
            <CardDescription>Latest notification events across your projects.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">No recent activity</span>
              <Badge variant="secondary">—</Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
            <CardDescription>Common tasks to get started with NotifyX.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button variant="secondary" className="w-full justify-start" href="/notifications">
              Send a notification
            </Button>
            <Button variant="secondary" className="w-full justify-start" href="/projects">
              Create a project
            </Button>
            <Button variant="secondary" className="w-full justify-start" href="/api-playground">
              Open API Playground
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
