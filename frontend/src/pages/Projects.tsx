import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/Card';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Database } from 'lucide-react';
import { AlertCircle } from 'lucide-react';
import { api } from '@/lib/api';

const createProjectSchema = z.object({ name: z.string().min(1, 'Project name is required') });

type CreateProjectFormData = z.infer<typeof createProjectSchema>;

export default function Projects() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Array<{ id: string; name: string; status: string; rateLimit: number; dailyQuota: number; notifications: number }>>([]);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Fetch projects from backend
  useEffect(() => {
    const fetchProjects = async () => {
      setLoading(true);
      try {
        const response = await api.get('/projects');
        setProjects(response.data.data);
      } catch (err) {
        const backendError = err as { response?: { data?: { message?: string } } };
        setServerError(
          backendError.response?.data?.message || 'Failed to fetch projects'
        );
      } finally {
        setLoading(false);
      }
    };
    fetchProjects();
  }, []);

  const onSubmit = async (data: CreateProjectFormData) => {
    setServerError(null);
    setCreating(true);
    try {
      const response = await api.post('/projects', { name: data.name });
      setProjects([response.data.data, ...projects]);
      setCreating(false);
      navigate('/', { replace: true });
    } catch (err) {
      const backendError = err as { response?: { data?: { message?: string } } };
      setServerError(
        backendError.response?.data?.message || 'Failed to create project'
      );
    } finally {
      setCreating(false);
    }
  };

  const form = useForm<CreateProjectFormData>({
    defaultValues: { name: '' },
    resolver: {
      validate: async (values: CreateProjectFormData) => {
        const result = schema.safeParse(values);
        if (!result.success) return result.error.issues;
        return [];
      },
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Projects</h1>
          <p className="text-muted">Manage your NotifyX projects and API keys.</p>
        </div>
        <div>
          <Button
            variant="primary"
            onClick={() => {
              const result = form.trigger('submit');
              if (result) form.handleSubmit(onSubmit)();
            }}
            disabled={creating}
            isLoading={creating}
            className="gap-2">
            <span>Create project</span>
          </Button>
        </div>
      </div>

      {serverError && (
        <div
          role="alert"
          className="flex items-start gap-2 p-3 rounded-md bg-destructive-bg text-destructive-text text-sm border border-destructive"
        >
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          <p>{serverError}</p>
        </div>
      )}

      {loading ? (
        <div className="text-center py-8">
          <span className="animate-spin h-8 w-8 mx-auto text-accent" />
          <p className="mt-2 text-muted">Loading projects...</p>
        </div>
      ) : projects.length === 0 ? (
        <div className="text-center py-8">
          <p className="text-muted">No projects found.</p>
          <p className="mt-1 text-xs text-muted">
            Create your first project to get started.
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {projects.map((project) => (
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
