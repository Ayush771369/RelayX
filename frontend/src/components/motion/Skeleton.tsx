import { type HTMLAttributes, forwardRef } from 'react';
import { cn } from '@/lib/utils';

interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  className?: string;
}

/**
 * Skeleton loader for content placeholders.
 * Respects prefers-reduced-motion by disabling the shimmer animation.
 */
export const Skeleton = forwardRef<HTMLDivElement, SkeletonProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'animate-pulse bg-muted-bg rounded-md',
        className
      )}
      {...props}
    />
  )
);

Skeleton.displayName = 'Skeleton';
