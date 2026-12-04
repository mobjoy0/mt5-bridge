import { useTheme } from '../lib/theme';
import { Moon, Sun } from 'lucide-react';

interface ThemeToggleProps {
  variant?: 'row' | 'compact';
}

export function ThemeToggle({ variant = 'row' }: ThemeToggleProps) {
  const { theme, toggle } = useTheme();
  const isDark = theme === 'dark';

  if (variant === 'compact') {
    return (
      <button
        onClick={toggle}
        role="switch"
        aria-checked={isDark}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDark ? 'Light mode' : 'Dark mode'}
        className="rounded-md p-2 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
      >
        {isDark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
      </button>
    );
  }

  return (
    <button
      onClick={toggle}
      role="switch"
      aria-checked={isDark}
      className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
    >
      <span className="flex items-center gap-2">
        {isDark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        <span>{isDark ? 'Dark mode' : 'Light mode'}</span>
      </span>
      <span
        className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
          isDark ? 'bg-emerald-500' : 'bg-gray-300'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
            isDark ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}
