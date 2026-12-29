import type { ReactNode } from "react";
import { View } from "react-native";
import { spacing } from "../../design/tokens";

/**
 * What stays above the keyboard on a thread, from top to bottom: what the Agent waits for, what it is
 * doing, and the composer.
 */
export function ComposerDock({ children }: { readonly children: ReactNode }) {
  return <View style={{ gap: spacing.sm }}>{children}</View>;
}
