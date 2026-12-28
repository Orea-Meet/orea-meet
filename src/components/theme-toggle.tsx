import { Sun, Moon } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useThemeState } from '../utils/theme';

export function ThemeToggle() {
  const [theme, toggleTheme] = useThemeState();

  return (
    <motion.button
      id="btn-theme-toggle"
      type="button"
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.94 }}
      onClick={(e) => toggleTheme(e)}
      className="relative overflow-hidden w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center transition-colors text-primary cursor-pointer border border-transparent select-none shrink-0"
      title={`Switch to ${theme === 'dark' ? 'White' : 'Black'} theme`}
      aria-label={`Switch to ${theme === 'dark' ? 'White' : 'Black'} theme`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {theme === 'dark' ? (
          <motion.span
            key="moon"
            initial={{ opacity: 0, rotate: -65, scale: 0.7 }}
            animate={{ opacity: 1, rotate: 0, scale: 1 }}
            exit={{ opacity: 0, rotate: 65, scale: 0.7 }}
            transition={{ duration: 0.45, ease: [0.25, 0.85, 0.3, 1] }}
            className="flex items-center justify-center"
          >
            <Moon className="w-4 h-4 text-sky-200/95 shrink-0" />
          </motion.span>
        ) : (
          <motion.span
            key="sun"
            initial={{ opacity: 0, rotate: -65, scale: 0.7 }}
            animate={{ opacity: 1, rotate: 0, scale: 1 }}
            exit={{ opacity: 0, rotate: 65, scale: 0.7 }}
            transition={{ duration: 0.45, ease: [0.25, 0.85, 0.3, 1] }}
            className="flex items-center justify-center"
          >
            <Sun className="w-4 h-4 text-black/85 shrink-0" />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}
