import {
  getStoredValue,
  setStoredValue,
} from "@/services/auth/session-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import { Appearance } from "react-native";

export type ThemePreference = "system" | "light" | "dark";
const THEME_STORAGE_KEY = "callink.theme.preference.v1";

type ThemePreferenceContextValue = {
  preference: ThemePreference;
  resolvedScheme: "light" | "dark";
  setPreference: (next: ThemePreference) => void;
  toggleTheme: () => void;
};

const ThemePreferenceContext =
  createContext<ThemePreferenceContextValue | null>(null);

export function ThemePreferenceProvider({ children }: PropsWithChildren) {
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [systemScheme, setSystemScheme] = useState<"light" | "dark">(() =>
    Appearance.getColorScheme() === "dark" ? "dark" : "light",
  );

  useEffect(() => {
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      setSystemScheme(colorScheme === "dark" ? "dark" : "light");
    });
    void getStoredValue(THEME_STORAGE_KEY)
      .then((raw) => {
        if (raw === "light" || raw === "dark" || raw === "system") {
          setPreferenceState(raw);
        }
      })
      .catch(() => {});
    return () => sub.remove();
  }, []);

  const resolvedScheme: "light" | "dark" =
    preference === "system"
      ? systemScheme === "dark"
        ? "dark"
        : "light"
      : preference;

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    void setStoredValue(THEME_STORAGE_KEY, next).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemePreference = resolvedScheme === "dark" ? "light" : "dark";
    setPreference(next);
  }, [resolvedScheme, setPreference]);

  const value = useMemo(
    () => ({ preference, resolvedScheme, setPreference, toggleTheme }),
    [preference, resolvedScheme, setPreference, toggleTheme],
  );

  return (
    <ThemePreferenceContext.Provider value={value}>
      {children}
    </ThemePreferenceContext.Provider>
  );
}

export function useThemePreference() {
  return useContext(ThemePreferenceContext);
}
