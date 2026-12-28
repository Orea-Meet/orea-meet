import React from 'react';
import { motion, HTMLMotionProps } from 'motion/react';

interface GlassPanelProps extends HTMLMotionProps<'div'> {
  children: React.ReactNode;
  className?: string;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
}

export function GlassPanel({ children, className = '', ...props }: GlassPanelProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className={`bg-glass border-subtle rounded-2xl shadow-sm ${className}`}
      {...props}
    >
      {children}
    </motion.div>
  );
}
