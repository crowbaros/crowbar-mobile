import { type NativeSyntheticEvent, type ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { hasNativeUI } from "./NativeControls";

type ImageViewerPage = {
  /** The `source` of the thumbnail this page opens from and closes into. */
  readonly source: string;
  readonly label: string;
  readonly image?: string;
  /** Shown in place of the image, or below it. With neither, the page shows progress. */
  readonly message?: string;
  readonly retry?: string;
};

type Paged = NativeSyntheticEvent<{ index: number }>;

const NativeImageViewer = hasNativeUI
  ? requireNativeView<
      ViewProps & {
        pages: readonly ImageViewerPage[];
        startIndex: number;
        open: boolean;
        onPageChange: (event: Paged) => void;
        onRetry: (event: Paged) => void;
        onDismiss: () => void;
      }
    >("CrowbarNativeUI", "ImageViewer")
  : null;

/** Covers the window with a zoomable, swipeable viewer. Unmount it once `onDismiss` has fired. */
export function ImageViewer({
  onPageChange,
  onRetry,
  ...props
}: {
  readonly pages: readonly ImageViewerPage[];
  readonly startIndex: number;
  readonly open: boolean;
  readonly onPageChange: (index: number) => void;
  readonly onRetry: (index: number) => void;
  readonly onDismiss: () => void;
}) {
  if (!NativeImageViewer) return null;
  return (
    <NativeImageViewer
      {...props}
      pointerEvents="none"
      style={{ position: "absolute", width: 0, height: 0 }}
      onPageChange={({ nativeEvent }) => onPageChange(nativeEvent.index)}
      onRetry={({ nativeEvent }) => onRetry(nativeEvent.index)}
    />
  );
}
