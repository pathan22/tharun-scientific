import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import type { ThemeMode } from '../types/store';

interface ThemeToggleProps {
  variant?: 'compact' | 'full';
  value?: ThemeMode;
  onChange?: (mode: ThemeMode) => void;
}

const OPTIONS: Array<{ mode: ThemeMode; label: string; Icon: typeof Sun }> = [
  { mode: 'light', label: 'Light', Icon: Sun },
  { mode: 'dark', label: 'Dark', Icon: Moon },
  { mode: 'system', label: 'System', Icon: Monitor },
];

export function ThemeToggle({ variant = 'compact', value, onChange }: ThemeToggleProps) {
  const { themeMode, setThemeMode } = useTheme();
  const activeMode = value ?? themeMode;

  const handleSelect = (mode: ThemeMode) => {
    if (onChange) onChange(mode);
    else setThemeMode(mode);
  };

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
    >
      {OPTIONS.map(({ mode, label, Icon }) => {
        const active = activeMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => handleSelect(mode)}
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            className={`inline-flex items-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer ${
              variant === 'compact' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
            } ${
              active
                ? 'bg-white dark:bg-slate-950 text-[#0F2547] dark:text-cyan-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            {variant === 'full' ? <span>{label}</span> : <span className="hidden xl:inline">{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
