import React from 'react';
import { motion, HTMLMotionProps } from 'motion/react';

interface IconButtonProps extends HTMLMotionProps<"button"> {
  icon: React.ReactNode;
  isActive?: boolean;
  activeColor?: string;
}

export function IconButton({ icon, isActive, activeColor, className = '', ...props }: IconButtonProps) {
  return (
    <motion.button
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.95 }}
      transition={{ duration: 0.12, ease: [0.16, 1, 0.3, 1] }}
      className={`p-3 rounded-2xl flex items-center justify-center border border-transparent hover:bg-black/5 dark:hover:bg-white/5 transition-colors gpu-layer select-none cursor-pointer ${
        isActive ? 'bg-black/10 dark:bg-white/10' : ''
      } ${className}`}
      {...props}
    >
      {icon}
    </motion.button>
  );
}
