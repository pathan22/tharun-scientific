import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useStore } from './StoreContext';
import type { ThemeMode } from '../types/store';

const THEME_STORAGE_KEY = 'tharun_scientific_theme_v1';

interface ThemeContextValue {
  themeMode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  hasCustomerOverride: boolean;
  setThemeMode: (mode: ThemeMode) => void;
  resetToStoreDefault: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredTheme(): ThemeMode | null {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
    return null;
  } catch {
    return null;
  }
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { websiteContent } = useStore();
  const [storedOverride, setStoredOverride] = useState<ThemeMode | null>(() => readStoredTheme());
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemPrefersDark());

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const serverDefault: ThemeMode =
    websiteContent?.defaultTheme === 'light' ||
    websiteContent?.defaultTheme === 'dark' ||
    websiteContent?.defaultTheme === 'system'
      ? websiteContent.defaultTheme
      : 'system';

  const themeMode: ThemeMode = storedOverride ?? serverDefault;
  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'dark' ? 'dark' : themeMode === 'light' ? 'light' : systemDark ? 'dark' : 'light';

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setStoredOverride(mode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const resetToStoreDefault = useCallback(() => {
    setStoredOverride(null);
    try {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        themeMode,
        resolvedTheme,
        hasCustomerOverride: storedOverride !== null,
        setThemeMode,
        resetToStoreDefault,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
