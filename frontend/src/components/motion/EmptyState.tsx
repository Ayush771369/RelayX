import { type HTMLAttributes, forwardRef } from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  action?: React.ReactNode;
}

export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ className, title, description, action, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'flex flex-col items-center justify-center py-12 text-center',
        className
      )}
      {...props}
    >
      <div className="flex flex-col items-center text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-accent-bg flex items-center justify-center">
          <span className="text-accent font-bold text-2xl">—</span>
        </div>
        {title && (
          <h3 className="text-lg font-semibold text-foreground">{title}</h3>
        )}
        {description && (
          <p className="text-sm text-muted max-w-xs leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {action && (
        <div className="mt-6 flex justify-center">
          {action}
        </div>
      )}
    </div>
  )
);

EmptyState.displayName = 'EmptyState';
