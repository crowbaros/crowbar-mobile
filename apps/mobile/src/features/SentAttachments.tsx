import { View } from "react-native";
import type { Attachment } from "@crowbar/contracts";
import { FileChip, styles } from "../components/ui";
import { useWorkspaceLayout } from "../layout/workspace";
import { fileSize } from "./content";
import type { TurnRef } from "./disclosures";
import { TurnImage } from "./TurnImages";

/** What went with a message, on its side of the thread and above its text. */
export function SentAttachments({
  turn,
  attachments,
}: {
  readonly turn: TurnRef;
  readonly attachments: readonly Attachment[];
}) {
  const { openImages } = useWorkspaceLayout();
  const { thread } = turn;
  const sent = attachments.flatMap((item) => (item.type === "image" ? [item] : []));
  const documents = attachments.flatMap((item) => (item.type === "document" ? [item] : []));
  const images = sent.map(({ image }) => image);
  const sources = images.map((image) => JSON.stringify([thread, turn.turn, image]));
  const row = [styles.row, { justifyContent: "flex-end", alignSelf: "flex-end" }] as const;
  return (
    <>
      {sent.length > 0 && (
        <View style={row}>
          {sent.map(({ image, name }, index) => (
            <TurnImage
              key={image}
              thread={thread}
              turn={turn.turn}
              image={image}
              label={
                name ??
                (sent.length > 1 ? `Sent image ${index + 1} of ${sent.length}` : "Sent image")
              }
              size={sent.length > 1 ? "strip" : "preview"}
              source={sources[index]!}
              onOpen={() => openImages({ thread, images, index, sources })}
            />
          ))}
        </View>
      )}
      {documents.length > 0 && (
        <View style={row}>
          {documents.map(({ name, bytes }, index) => (
            <FileChip key={index} name={name} detail={fileSize(bytes)} />
          ))}
        </View>
      )}
    </>
  );
}
