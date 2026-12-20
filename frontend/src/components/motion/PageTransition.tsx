import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type MotionProps,
  type Transition,
} from 'motion/react';
import { useLocation } from 'react-router-dom';

interface PageTransitionProps {
  children: React.ReactElement;
}

/**
 * Route transition wrapper.
 * Coordinates enter/exit animations between routes using Framer Motion,
 * since CSS alone cannot coordinate route-based transitions.
 *
 * Respects prefers-reduced-motion by falling back to instant swaps.
 */
export function PageTransition({ children }: PageTransitionProps) {
  const location = useLocation();
  const reducedMotion = useReducedMotion();

  const variants: MotionProps['variants'] = {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -8 },
  };

  const transition: Transition = reducedMotion
    ? { duration: 0 }
    : ({ type: 'spring' as const, stiffness: 300, damping: 30 } as Transition);

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={false}
        variants={variants}
        animate="animate"
        exit="exit"
        transition={transition}
        className="flex flex-col h-full"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
