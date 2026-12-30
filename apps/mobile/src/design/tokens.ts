import { createContext, useContext } from "react";

export type Appearance = "Light" | "Dark";
export type AppearancePreference = "System" | Appearance;

export type ThemeTokens = {
  readonly mode: Appearance;
  readonly bg: {
    readonly canvas: string;
    readonly surface: string;
    readonly card: string;
    readonly elevated: string;
    readonly pressed: string;
    readonly accentSurface: string;
    readonly agentSurface: string;
    readonly warnSurface: string;
    readonly dangerSurface: string;
  };
  readonly glass: {
    readonly chrome: string;
    readonly control: string;
    readonly prominent: string;
    readonly edge: string;
    readonly solid: string;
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
  /** Code only. Every color is at least 4.5:1 on `bg.surface`, and none reuses Ice or Orchid. */
  readonly syntax: {
    readonly keyword: string;
    readonly string: string;
    readonly number: string;
    readonly comment: string;
    readonly function: string;
    readonly type: string;
  };
  /**
   * Diffs only. `added` and `deleted` are inks. Syntax colors reach 4.5:1 on the line fills, and only
   * `text.primary` goes on the word fills.
   */
  readonly diff: {
    readonly added: string;
    readonly deleted: string;
    readonly addedLine: string;
    readonly deletedLine: string;
    readonly addedWord: string;
    readonly deletedWord: string;
  };
};

export const palettes: Record<Appearance, ThemeTokens> = {
  Dark: {
    mode: "Dark",
    bg: {
      canvas: "#080D12",
      surface: "#17212B",
      card: "#17212B",
      elevated: "#1E2B37",
      pressed: "#223140",
      accentSurface: "#102B33",
      agentSurface: "#291A28",
      warnSurface: "#2A2112",
      dangerSurface: "#2E1619",
    },
    glass: {
      chrome: "rgba(23, 33, 43, 0.72)",
      control: "rgba(30, 43, 55, 0.76)",
      prominent: "rgba(73, 215, 232, 0.88)",
      edge: "rgba(216, 229, 236, 0.16)",
      solid: "#1E2B37",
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
    syntax: {
      keyword: "#A8B4FF",
      string: "#98D39B",
      number: "#F0BE72",
      comment: "#8FA5B3",
      function: "#82C4F8",
      type: "#F2A58C",
    },
    diff: {
      added: "#98D39B",
      deleted: "#F06E6E",
      addedLine: "#192522",
      deletedLine: "#2D1D21",
      addedWord: "#33483B",
      deletedWord: "#603235",
    },
  },
  Light: {
    mode: "Light",
    bg: {
      canvas: "#F4F7F9",
      surface: "#EAF0F3",
      card: "#FFFFFF",
      elevated: "#FFFFFF",
      pressed: "#E0E9EE",
      accentSurface: "#E3F2F5",
      agentSurface: "#F6E9F4",
      warnSurface: "#FCF4E1",
      dangerSurface: "#FCECEB",
    },
    glass: {
      chrome: "rgba(244, 247, 249, 0.72)",
      control: "rgba(255, 255, 255, 0.76)",
      prominent: "rgba(8, 106, 120, 0.88)",
      edge: "rgba(8, 13, 18, 0.12)",
      solid: "#FFFFFF",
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
    syntax: {
      keyword: "#4A3FB0",
      string: "#1B6437",
      number: "#854600",
      comment: "#526571",
      function: "#0A5794",
      type: "#983A1C",
    },
    diff: {
      added: "#1B6437",
      deleted: "#B42318",
      addedLine: "#DAE5E2",
      deletedLine: "#ECDEDE",
      addedWord: "#B7CEC3",
      deletedWord: "#E2BCBA",
    },
  },
};

export const appearanceOptions: readonly AppearancePreference[] = ["System", "Light", "Dark"];

export const typography = {
  body: { fontFamily: "System", fontWeight: "400" },
  label: { fontFamily: "System", fontWeight: "600" },
  bold: { fontFamily: "System", fontWeight: "700" },
  mono: { fontFamily: "ui-monospace", fontWeight: "400" },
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
