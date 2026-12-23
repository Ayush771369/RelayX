import { useState } from 'react';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/Card';
import { Button } from '@/components/Button';
import { Mail, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { AuthLayout } from '@/components/auth/AuthLayout';

const loginSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;

export default function Login() {
  const navigate = useNavigate();
  const { login, isLoading: authLoading } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const form = useForm<LoginFormData>({
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (data: LoginFormData) => {
    setServerError(null);

    const result = loginSchema.safeParse(data);
    if (!result.success) {
      result.error.issues.forEach((issue) => {
        const path = issue.path[0];
        if (path !== undefined) {
          form.setError(path as keyof LoginFormData, { message: issue.message });
        }
      });
      return;
    }

    try {
      await login(data.email, data.password);
      navigate('/', { replace: true });
    } catch (err) {
      const backendError = err as { response?: { data?: { message?: string; error?: string } } };
      setServerError(
        backendError.response?.data?.message ||
        backendError.response?.data?.error ||
        'Login failed. Please try again.'
      );
    }
  };

  return (
    <AuthLayout>
      <Card variant="surface" className="p-8 md:p-10">
        <CardHeader className="pb-6 mb-4">
          <CardTitle className="text-2xl font-bold tracking-tight">Sign in</CardTitle>
          <CardDescription className="text-surface-muted">
            Access your notification projects and API keys.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {serverError && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-md bg-destructive-bg text-destructive-text text-sm border border-destructive"
            >
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <p>{serverError}</p>
            </div>
          )}
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium text-surface-foreground">
                Email address
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-surface-muted" />
                <input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  {...form.register('email')}
                  className="px-3 py-3 pl-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
                />
                {form.formState.errors.email && (
                  <p
                    id="email-error"
                    className="text-xs text-destructive mt-1"
                    role="alert"
                  >
                    {form.formState.errors.email.message}
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="password"
                  className="text-sm font-medium text-surface-foreground"
                >
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="p-1.5 text-surface-muted hover:text-accent transition-colors focus:outline-none focus:ring-2 focus:ring-accent rounded-md"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                autoComplete="current-password"
                {...form.register('password')}
                className="px-3 py-3 pr-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
              />
              {form.formState.errors.password && (
                <p
                  id="password-error"
                  className="text-xs text-destructive mt-1"
                  role="alert"
                >
                  {form.formState.errors.password.message}
                </p>
              )}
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
              Sign in
            </Button>
          </form>
          <p className="text-center text-xs text-surface-muted">
            Don't have an account?{' '}
            <a href="/register" className="text-accent hover:underline">
              Create an account
            </a>
          </p>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
