import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Database } from 'lucide-react';

const MOCK_PROJECTS = [
  { id: 'proj_001', name: 'Production API', status: 'ACTIVE', rateLimit: 1000, dailyQuota: 10000, notifications: 245 },
  { id: 'proj_002', name: 'Staging Environment', status: 'ACTIVE', rateLimit: 100, dailyQuota: 1000, notifications: 12 },
  { id: 'proj_003', name: 'Mobile App Backend', status: 'ACTIVE', rateLimit: 500, dailyQuota: 5000, notifications: 89 },
];

export default function Projects() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Projects</h1>
          <p className="text-muted">Manage your NotifyX projects and API keys.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {MOCK_PROJECTS.map((project) => (
          <Card key={project.id}>
            <CardHeader className="flex-row items-start justify-between pb-4">
              <div>
                <CardTitle>{project.name}</CardTitle>
                <CardDescription className="text-xs">{project.id}</CardDescription>
              </div>
              <Badge variant="accent">{project.status}</Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-muted">Rate Limit</p>
                  <p className="text-sm font-medium">{project.rateLimit}/min</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Daily Quota</p>
                  <p className="text-sm font-medium">{project.dailyQuota}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Notifications</p>
                  <p className="text-sm font-medium">{project.notifications}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Last 24h</p>
                  <p className="text-sm font-medium">—</p>
                </div>
              </div>
            </CardContent>
            <CardFooter className="pt-4">
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-muted-bg flex items-center justify-center text-sm text-muted">
                  <Database className="h-4 w-4" />
                </span>
                <span className="text-xs text-muted">PostgreSQL</span>
              </div>
            </CardFooter>
          </Card>
        ))}
      </div>
    </div>
  );
}
