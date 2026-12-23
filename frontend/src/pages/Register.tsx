import { useState } from 'react';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/Card';
import { Button } from '@/components/Button';
import { Mail, User, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { AuthLayout } from '@/components/auth/AuthLayout';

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
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const form = useForm<RegisterFormData>({
    defaultValues: { name: '', email: '', password: '', confirmPassword: '' },
  });

  const onSubmit = async (data: RegisterFormData) => {
    setServerError(null);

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
    <AuthLayout>
      <Card variant="surface" className="p-8 md:p-10">
        <CardHeader className="pb-6 mb-4">
          <CardTitle className="text-2xl font-bold tracking-tight">Create an account</CardTitle>
          <CardDescription className="text-surface-muted">
            Join NotifyX and start sending notifications.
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
              <label htmlFor="name" className="text-sm font-medium text-surface-foreground">
                Full name
              </label>
              <div className="relative">
                <User className="absolute left-3 top-3 h-4 w-4 text-surface-muted" />
                <input
                  id="name"
                  type="text"
                  placeholder="Ada Lovelace"
                  autoComplete="name"
                  {...form.register('name')}
                  className="px-3 py-3 pl-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
                />
                {form.formState.errors.name && (
                  <p
                    id="name-error"
                    className="text-xs text-destructive mt-1"
                    role="alert"
                  >
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>
            </div>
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
                <label htmlFor="password" className="text-sm font-medium text-surface-foreground">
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
                autoComplete="new-password"
                {...form.register('password')}
                className="px-3 py-3 pr-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
              />
              <p className="text-xs text-surface-muted mt-1">
                Must be at least 8 characters.
              </p>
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
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="confirmPassword" className="text-sm font-medium text-surface-foreground">
                  Confirm password
                </label>
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  className="p-1.5 text-surface-muted hover:text-accent transition-colors focus:outline-none focus:ring-2 focus:ring-accent rounded-md"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <input
                id="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                placeholder="••••••••"
                autoComplete="new-password"
                {...form.register('confirmPassword')}
                className="px-3 py-3 pr-9 bg-surface-2 border border-surface-2 rounded-md text-surface-foreground focus:outline-none focus:ring-2 focus:ring-accent text-sm"
              />
              {form.formState.errors.confirmPassword && (
                <p
                  id="confirm-password-error"
                  className="text-xs text-destructive mt-1"
                  role="alert"
                >
                  {form.formState.errors.confirmPassword.message}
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
    </AuthLayout>
  );
}
