import { View } from "react-native";
import type { Turn } from "@crowbar/contracts";
import { ImageThumbnail, styles } from "../components/ui";
import { useTurnImage } from "../layout/images";
import { useWorkspaceLayout } from "../layout/workspace";
import { agentImages } from "./content";

export function TurnImage({
  thread,
  turn,
  image,
  ...props
}: {
  readonly thread: string;
  readonly turn: string;
  readonly image: string;
  readonly label: string;
  readonly size: "preview" | "strip";
  readonly source: string;
  readonly onOpen: () => void;
}) {
  const { state, retry } = useTurnImage(thread, turn, image);
  return (
    <ImageThumbnail
      {...props}
      status={state.status}
      image={state.status === "ready" ? state.image : undefined}
      onRetry={retry}
    />
  );
}

/** The host doesn't say whether the Agent made or viewed one, or how large it is, so only their number sets a size. */
export function TurnImages({ turn }: { readonly turn: Turn }) {
  const { openImages } = useWorkspaceLayout();
  const { thread } = turn;
  const images = agentImages(turn);
  if (images.length === 0) return null;
  const sources = images.map((image) => JSON.stringify([thread, turn.turn, image]));
  return (
    <View style={styles.row}>
      {images.map((image, index) => (
        <TurnImage
          key={image}
          thread={thread}
          turn={turn.turn}
          image={image}
          label={images.length > 1 ? `Image ${index + 1} of ${images.length}` : "Image"}
          size={images.length > 1 ? "strip" : "preview"}
          source={sources[index]}
          onOpen={() => openImages({ thread, images, index, sources })}
        />
      ))}
    </View>
  );
}
