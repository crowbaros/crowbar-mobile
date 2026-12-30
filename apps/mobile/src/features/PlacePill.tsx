import type { PlaceChoice, StartState } from "@crowbar/client-runtime";
import { MenuPill } from "../components/ui";
import { placeRows, type placeInEffect } from "./newPlace";

const ALL = "all";
const TITLE = "Where to work";

/** Where the next thread works, beside the project it belongs to. */
export function PlacePill({
  place,
  known,
  disabled,
  onChoose,
  onAll,
}: {
  readonly place: ReturnType<typeof placeInEffect>;
  readonly known: StartState | undefined;
  readonly disabled: boolean;
  readonly onChoose: (choice: PlaceChoice) => void;
  /** Opens every branch and the saved copies. */
  readonly onAll: () => void;
}) {
  const rows = placeRows(place, known);
  return (
    <MenuPill
      label={place.label}
      icon={place.icon}
      menuTitle={TITLE}
      // While nobody knows, the label is the title.
      accessibilityLabel={place.label === TITLE ? TITLE : undefined}
      tone={place.gone ? "warn" : "default"}
      disabled={disabled}
      items={[
        ...rows.map(({ id, title, subtitle, section, selected }) => ({
          id,
          title,
          subtitle,
          section,
          selected,
        })),
        { id: ALL, title: "All branches and saved copies…", section: "_divider" },
      ]}
      onSelect={(id) => {
        if (id === ALL) return onAll();
        const row = rows.find((item) => item.id === id);
        if (row) onChoose(row.choice);
      }}
    />
  );
}
