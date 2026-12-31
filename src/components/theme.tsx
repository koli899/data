"use client";
import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { THEME_KEY as KEY } from "@/lib/theme-script";
import { Button } from "./ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./ui/menu";

export type Theme = "light" | "dark" | "system";
const listeners = new Set<() => void>();

const read = (): Theme => {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
};
const systemDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
const resolve = (theme: Theme) => (theme === "system" ? (systemDark() ? "dark" : "light") : theme);

/** Puts the chosen theme on the page. */
export function applyTheme() {
  document.documentElement.classList.toggle("dark", resolve(read()) === "dark");
  listeners.forEach((l) => l());
}

export function setTheme(theme: Theme) {
  try {
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* private mode: the choice lasts for this page */ }
  // Swap every colour at once instead of letting transitions run at different speeds.
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.append(style);
  applyTheme();
  requestAnimationFrame(() => requestAnimationFrame(() => style.remove()));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", applyTheme);
  addEventListener("storage", applyTheme);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", applyTheme);
    removeEventListener("storage", applyTheme);
  };
}

export const useTheme = () => useSyncExternalStore(subscribe, read, () => "system" as Theme);
export const useResolvedTheme = () => useSyncExternalStore(subscribe, () => resolve(read()), () => "light" as const);

export const THEMES = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

export function ThemeMenu() {
  const theme = useTheme();
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Theme">
          <Sun className="dark:hidden" />
          <Moon className="hidden dark:block" />
        </Button>
      </MenuTrigger>
      <MenuContent align="end" className="min-w-36">
        {THEMES.map(({ value, label, icon: Icon }) => (
          <MenuItem key={value} onSelect={() => setTheme(value)} aria-current={theme === value || undefined}>
            <Icon /> {label}
            {theme === value && <span className="ml-auto size-1.5 rounded-full bg-verdigris" />}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
