import { alpha, createTheme, CssBaseline, PaletteMode, ThemeProvider, useMediaQuery } from "@mui/material";
import { createContext, ReactNode, useContext, useMemo, useState } from "react";
import { store } from "./api";

type Mode = { mode: PaletteMode; toggle: () => void };
const ModeCtx = createContext<Mode>({ mode: "light", toggle: () => {} });
export const useColorMode = () => useContext(ModeCtx);

// Categorical chart colors: fixed order, separate steps for light and dark surfaces
// (validated reference palette from the data-viz guide).
const SERIES = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};
export const seriesColors = (mode: PaletteMode) => SERIES[mode];

function makeTheme(mode: PaletteMode) {
  const dark = mode === "dark";
  const primary = dark ? "#8b8cf8" : "#4f46e5";
  return createTheme({
    palette: {
      mode,
      primary: { main: primary, contrastText: dark ? "#0b0d17" : "#ffffff" },
      secondary: { main: dark ? "#2dd4bf" : "#0d9488" },
      success: { main: dark ? "#4ade80" : "#16a34a" },
      warning: { main: dark ? "#fbbf24" : "#d97706" },
      error: { main: dark ? "#f87171" : "#dc2626" },
      background: { default: dark ? "#0b0f19" : "#f4f6fb", paper: dark ? "#121826" : "#ffffff" },
      divider: dark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.08)",
      text: { primary: dark ? "#e5e7eb" : "#0f172a", secondary: dark ? "#94a3b8" : "#64748b" },
    },
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: '"Inter", "SF Pro Text", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      h4: { fontWeight: 700, letterSpacing: "-0.02em" },
      h5: { fontWeight: 700, letterSpacing: "-0.01em" },
      h6: { fontWeight: 650 },
      subtitle1: { fontWeight: 600 },
      subtitle2: { fontWeight: 600 },
      button: { textTransform: "none", fontWeight: 600 },
      overline: { fontWeight: 600, letterSpacing: "0.08em" },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: { fontFeatureSettings: '"cv11", "ss01"', WebkitFontSmoothing: "antialiased" },
          "*::-webkit-scrollbar": { width: 10, height: 10 },
          "*::-webkit-scrollbar-thumb": { background: dark ? "#273043" : "#d5dae4", borderRadius: 8 },
        },
      },
      MuiPaper: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: { backgroundImage: "none" },
          outlined: { borderColor: dark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.08)" },
        },
      },
      MuiCard: {
        defaultProps: { variant: "outlined" },
        styleOverrides: { root: { borderRadius: 16 } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { borderRadius: 10, paddingInline: 16 }, sizeLarge: { paddingBlock: 12, fontSize: 16 } },
      },
      MuiTextField: { defaultProps: { size: "small" } },
      MuiSelect: { defaultProps: { size: "small" } },
      MuiOutlinedInput: {
        styleOverrides: { root: { borderRadius: 10, backgroundColor: dark ? alpha("#fff", 0.02) : "#fff" } },
      },
      MuiTableCell: {
        styleOverrides: {
          head: {
            fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: "0.04em",
            color: dark ? "#94a3b8" : "#64748b", backgroundColor: dark ? "#161d2d" : "#f8fafc",
          },
          root: { borderColor: dark ? "rgba(148,163,184,0.12)" : "rgba(15,23,42,0.06)" },
        },
      },
      MuiChip: { styleOverrides: { root: { fontWeight: 600 } } },
      MuiTab: { styleOverrides: { root: { textTransform: "none", fontWeight: 600, minHeight: 44 } } },
      MuiTabs: { styleOverrides: { root: { minHeight: 44 } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 18 } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 12 } } },
      MuiListItemButton: { styleOverrides: { root: { borderRadius: 10 } } },
    },
  });
}

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const [choice, setChoice] = useState<PaletteMode | null>(() => (store.get("color_mode") as PaletteMode) || null);
  const mode: PaletteMode = choice || (prefersDark ? "dark" : "light");
  const theme = useMemo(() => makeTheme(mode), [mode]);
  const value = useMemo(
    () => ({
      mode,
      toggle: () => {
        const next = mode === "dark" ? "light" : "dark";
        store.set("color_mode", next);
        setChoice(next);
      },
    }),
    [mode],
  );
  return (
    <ModeCtx.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ModeCtx.Provider>
  );
}
