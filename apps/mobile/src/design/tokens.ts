import { createContext, useContext } from "react";

export type Appearance = "Light" | "Dark";
export type AppearancePreference = "System" | Appearance;

export type ThemeTokens = {
  readonly mode: Appearance;
  readonly bg: {
    readonly canvas: string;
    readonly surface: string;
    readonly elevated: string;
    readonly pressed: string;
    readonly accentSurface: string;
    readonly agentSurface: string;
    readonly warnSurface: string;
    readonly dangerSurface: string;
  };
  readonly text: {
    readonly primary: string;
    readonly muted: string;
    readonly onAccent: string;
    readonly onDanger: string;
  };
  readonly border: {
    readonly subtle: string;
    readonly strong: string;
  };
  readonly accent: string;
  readonly accentPressed: string;
  readonly focus: string;
  readonly agent: string;
  readonly status: {
    readonly live: string;
    readonly warn: string;
    readonly danger: string;
  };
};

export const palettes: Record<Appearance, ThemeTokens> = {
  Dark: {
    mode: "Dark",
    bg: {
      canvas: "#080D12",
      surface: "#17212B",
      elevated: "#1E2B37",
      pressed: "#223140",
      accentSurface: "#102B33",
      agentSurface: "#291A28",
      warnSurface: "#2A2112",
      dangerSurface: "#2E1619",
    },
    text: {
      primary: "#D8E5EC",
      muted: "#A8BAC7",
      onAccent: "#080D12",
      onDanger: "#080D12",
    },
    border: {
      subtle: "#263442",
      strong: "#667781",
    },
    accent: "#49D7E8",
    accentPressed: "#33B9CA",
    focus: "#79EAFA",
    agent: "#E781D2",
    status: {
      live: "#49D7E8",
      warn: "#E8B849",
      danger: "#F06E6E",
    },
  },
  Light: {
    mode: "Light",
    bg: {
      canvas: "#F4F7F9",
      surface: "#EAF0F3",
      elevated: "#FFFFFF",
      pressed: "#E0E9EE",
      accentSurface: "#E3F2F5",
      agentSurface: "#F6E9F4",
      warnSurface: "#FCF4E1",
      dangerSurface: "#FCECEB",
    },
    text: {
      primary: "#080D12",
      muted: "#3E515D",
      onAccent: "#FFFFFF",
      onDanger: "#FFFFFF",
    },
    border: {
      subtle: "#D2DCE2",
      strong: "#748695",
    },
    accent: "#086A78",
    accentPressed: "#065460",
    focus: "#003C48",
    agent: "#981E87",
    status: {
      live: "#086A78",
      warn: "#7A5100",
      danger: "#B42318",
    },
  },
};

export const appearanceOptions: readonly AppearancePreference[] = ["System", "Light", "Dark"];

export const fonts = {
  body: "Manrope_400Regular",
  label: "Manrope_600SemiBold",
  bold: "Manrope_700Bold",
  mono: "IBMPlexMono_400Regular",
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999,
} as const;

export const ThemeContext = createContext<ThemeTokens>(palettes.Dark);

export function useTheme(): ThemeTokens {
  return useContext(ThemeContext);
}
