import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewProps,
} from "react-native";
import { requireNativeView } from "expo";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { hasNativeUI, SFSymbol } from "./NativeControls";

export type ImageStatus = "loading" | "ready" | "offline" | "failed" | "unsupported";

const NativeThumbnail = hasNativeUI
  ? requireNativeView<
      ViewProps & {
        imageId: string | null;
        source: string;
        maxCrop: number;
        cornerRadius: number;
      }
    >("CrowbarNativeUI", "ImageThumbnail")
  : null;

/** `maxCrop` is how much of an image may be cut off to fill the frame before it is shown whole. */
const sizes = {
  preview: { width: 240, height: 180, maxCrop: 0.12 },
  strip: { width: 96, height: 68, maxCrop: 0.7 },
} as const;

const states = {
  loading: { icon: "photo", message: "", word: "", spoken: "loading" },
  offline: {
    icon: "wifi.slash",
    message: "Connect to load this image",
    word: "Offline",
    spoken: "not loaded. Connect to load it",
  },
  failed: {
    icon: "arrow.clockwise",
    message: "Could not load. Tap to try again",
    word: "Try again",
    spoken: "could not load",
  },
  unsupported: {
    icon: "photo.badge.exclamationmark",
    message: "This image can’t be displayed",
    word: "No preview",
    spoken: "can’t be displayed",
  },
} as const;

/** The frame never grows, so larger text leaves room for fewer words and then only the icon. */
function wording(size: "preview" | "strip", fontScale: number) {
  if (size === "strip") return fontScale > 1.2 ? undefined : "word";
  return fontScale > 1.8 ? "word" : "message";
}

/** One image of a turn. Its space is the same in every state, so loading never moves what follows. */
export function ImageThumbnail({
  label,
  size,
  status,
  image,
  source,
  onOpen,
  onRetry,
}: {
  readonly label: string;
  readonly size: "preview" | "strip";
  readonly status: ImageStatus;
  readonly image?: string;
  readonly source: string;
  readonly onOpen: () => void;
  readonly onRetry: () => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { width, height, maxCrop } = sizes[size];
  const kind = wording(size, fontScale);
  const state = status === "ready" ? undefined : states[status];
  const interactive = status === "ready" || status === "loading" || status === "failed";
  return (
    <Pressable
      accessibilityRole={interactive ? "imagebutton" : "image"}
      accessibilityLabel={state ? `${label}, ${state.spoken}` : label}
      accessibilityHint={status === "failed" ? "Tries again" : interactive ? "Opens it" : undefined}
      disabled={!interactive}
      onPress={status === "failed" ? onRetry : onOpen}
      style={({ pressed }) => [
        thumbnailStyles.frame,
        {
          width,
          height,
          backgroundColor: theme.bg.surface,
          borderColor: theme.border.subtle,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      {NativeThumbnail && (
        <NativeThumbnail
          imageId={image ?? null}
          source={source}
          maxCrop={maxCrop}
          cornerRadius={radius.md}
          style={StyleSheet.absoluteFill}
        />
      )}
      {state && (
        <View style={thumbnailStyles.state}>
          <SFSymbol name={state.icon} size={size === "preview" || !kind ? 24 : 17} tone="muted" />
          {kind && state[kind] !== "" && (
            <Text
              style={[
                size === "preview" ? thumbnailStyles.message : thumbnailStyles.word,
                { color: theme.text.muted },
              ]}
            >
              {state[kind]}
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
}

const thumbnailStyles = StyleSheet.create({
  frame: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  state: {
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
  },
  message: { ...typography.body, fontSize: 14, lineHeight: 20, textAlign: "center" },
  word: { ...typography.label, fontSize: 12, lineHeight: 16, textAlign: "center" },
});
