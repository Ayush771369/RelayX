import { useState } from 'react';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/Card';
import { Button } from '@/components/Button';
import { Mail, Lock, User, AlertCircle, ChevronLeft } from 'lucide-react';

const registerSchema = z.object({
  name: z.string().max(100, 'Name must be at most 100 characters').optional(),
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
});

type RegisterFormData = z.infer<typeof registerSchema>;

export default function Register() {
  const navigate = useNavigate();
  const { register, isLoading: authLoading } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<RegisterFormData>({
    defaultValues: { name: '', email: '', password: '', confirmPassword: '' },
  });

  const onSubmit = async (data: RegisterFormData) => {
    setServerError(null);

    // Zod validation (frontend field-level validation)
    const result = registerSchema.safeParse(data);
    if (!result.success) {
      result.error.issues.forEach((issue) => {
        const path = issue.path[0];
        if (path !== undefined) {
          form.setError(path as keyof RegisterFormData, { message: issue.message });
        }
      });
      return;
    }

    try {
      await register(data.email, data.password, data.name || undefined);
      navigate('/', { replace: true });
    } catch (err) {
      const backendError = err as { response?: { data?: { message?: string; error?: string } } };
      setServerError(
        backendError.response?.data?.message ||
        backendError.response?.data?.error ||
        'Registration failed. Please try again.'
      );
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <Card variant="surface" className="w-full max-w-md p-8">
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2 mb-2">
            <ChevronLeft className="h-4 w-4 text-surface-muted" />
            <a href="/" className="text-xs text-surface-muted hover:text-accent transition-colors">
              Back to home
            </a>
          </div>
          <CardTitle className="text-2xl font-bold tracking-tight">Create an account</CardTitle>
          <CardDescription className="text-surface-muted">
            Join NotifyX and start sending notifications.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {serverError && (
            <div className="flex items-center gap-2 p-3 rounded-md bg-destructive-bg text-destructive-text text-sm border border-destructive">
              <AlertCircle className="h-4 w-4" />
              {serverError}
            </div>
          )}
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-2">
              <label className="text-sm font-medium text-surface-foreground">
                Full name
              </label>
              <div className="relative">
                <User className="absolute left-3 top-3 h-4 w-4 text-surface-muted" />
                <input
                  type="text"
                  placeholder="Ada Lovelace"
                  autoComplete="name"
                  {...form.register('name')}
                  className="px-3 py-2 pl-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
                />
                {form.formState.errors.name && (
                  <p className="text-xs text-destructive mt-1">
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-surface-foreground">
                Email address
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-surface-muted" />
                <input
                  type="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  {...form.register('email')}
                  className="px-3 py-2 pl-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
                />
                {form.formState.errors.email && (
                  <p className="text-xs text-destructive mt-1">
                    {form.formState.errors.email.message}
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-surface-foreground">
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-surface-muted" />
                <input
                  type="password"
                  placeholder="••••••••"
                  autoComplete="new-password"
                  {...form.register('password')}
                  className="px-3 py-2 pl-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
                />
                {form.formState.errors.password && (
                  <p className="text-xs text-destructive mt-1">
                    {form.formState.errors.password.message}
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-surface-foreground">
                Confirm password
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-surface-muted" />
                <input
                  type="password"
                  placeholder="••••••••"
                  autoComplete="new-password"
                  {...form.register('confirmPassword')}
                  className="px-3 py-2 pl-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
                />
                {form.formState.errors.confirmPassword && (
                  <p className="text-xs text-destructive mt-1">
                    {form.formState.errors.confirmPassword.message}
                  </p>
                )}
              </div>
            </div>
            <Button
              variant="primary"
              className="w-full"
              onClick={(e) => {
                if (authLoading || form.formState.isSubmitting) {
                  e.preventDefault();
                  return;
                }
                form.handleSubmit(onSubmit)(e as unknown as React.SyntheticEvent);
              }}
              isLoading={authLoading || form.formState.isSubmitting}
            >
              Create account
            </Button>
          </form>
          <p className="text-center text-xs text-surface-muted">
            Already have an account?{' '}
            <a href="/login" className="text-accent hover:underline">
              Sign in
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
