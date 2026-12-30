import { View } from "react-native";
import {
  Button,
  Copy,
  IconButton,
  MenuPill,
  MoreButton,
  Notice,
  ProjectHeading,
  styles,
  type MenuItem,
} from "../components/ui";

const messageItems: readonly MenuItem[] = [
  { id: "copy", title: "Copy message", icon: "doc.on.doc" },
  { id: "edit", title: "Edit in fork", icon: "pencil" },
  { id: "branch", title: "Branch from here", icon: "arrow.triangle.branch" },
];
const threadItems: readonly MenuItem[] = [
  { id: "archive", title: "Archive thread", icon: "archivebox", section: "_divider" },
  { id: "delete", title: "Delete", icon: "trash", destructive: true, section: "_divider" },
];
const ignore = () => {};
const heading = { items: messageItems, onSelect: ignore };
const plus = (
  <IconButton icon="plus" accessibilityLabel="New sample" variant="plain" onPress={ignore} />
);
const more = { items: messageItems, onSelect: ignore };

export function ActionSpecimens() {
  return (
    <View style={styles.group}>
      <Copy kind="label" accessibilityRole="header">
        Thread and message actions
      </Copy>
      <View style={styles.row}>
        <MoreButton {...more} label="More beside a message" place="beside" />
        <MoreButton {...more} label="More below a reply" place="below" />
        <MoreButton {...more} label="More, copied" place="beside" confirmed />
        <MoreButton {...more} label="More, loading" place="beside" loading />
        <MenuPill label="Thread" items={threadItems} onSelect={ignore} />
      </View>
      <Notice tone="info" text="Deleting…" />
      <Notice
        text="No answer came for the sample fork."
        action={
          <>
            <Button title="Try again" variant="ghost" size="compact" onPress={ignore} />
            <Button title="Dismiss" variant="ghost" size="compact" onPress={ignore} />
          </>
        }
      />
      <ProjectHeading {...heading} name="Wayfinder" icon="pencil" pinned trailing={plus} />
      <ProjectHeading {...heading} name="Field notes" icon="photo" busy trailing={plus} />
      <ProjectHeading
        {...heading}
        name="Printed guide for visitors who arrive by the night train"
        icon="doc"
        trailing={plus}
      />
      <ProjectHeading
        name="Winter guide"
        icon="folder"
        items={[]}
        onSelect={ignore}
        trailing={<Button title="Restore" variant="ghost" size="compact" onPress={ignore} />}
      />
    </View>
  );
}
