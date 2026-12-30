import { useState } from "react";
import { ActivityIndicator, FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { readPlace, readSelection } from "@crowbar/client-runtime";
import {
  Button,
  Copy,
  GroupedItemFrame,
  ListRow,
  Notice,
  SearchField,
  SectionHeader,
} from "../components/ui";
import { spacing, useTheme } from "../design/tokens";
import { useAccess, useMachineValue } from "../layout/session";
import type { Screen } from "../router/routes";
import { openProjects } from "./firstMessage";
import { useAccessProblem } from "./ModelSheet";
import { copyNote, placeInEffect, placeRows, savedCopyRows, type PlaceRow } from "./newPlace";
import { useProjectCopies, useProjectStart } from "./places";

/** A list this short is quicker to read than to search. */
const SEARCHED_LENGTH = 6;

/** Every place where the next new thread can work. */
export function PlaceSheet({ navigation }: Screen<"Place">) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { machine } = useAccess();
  const drafts = useMachineValue((state) => state.drafts);
  const sending = useMachineValue((state) => state.newThread === "sending");
  const projects = openProjects(useMachineValue((state) => state.snapshot.projects));
  const project = projects.find(({ id }) => id === readSelection(drafts).project)?.id ?? null;
  const { known, look } = useProjectStart(project);
  const { copies, load } = useProjectCopies(project);
  const locked = useAccessProblem();
  const [query, setQuery] = useState("");

  if (project === null)
    return (
      <View style={{ padding: spacing.lg }}>
        <Notice tone="info" text="This project is no longer open, so there is nothing to choose." />
      </View>
    );

  const place = placeInEffect(project, readPlace(drafts), known);
  const branches = known?.start?.branches;
  const searchable = (branches?.names.length ?? 0) > SEARCHED_LENGTH;
  const wanted = searchable ? query.trim().toLowerCase() : "";
  const matches = ({ title, subtitle = "" }: PlaceRow) =>
    `${title} ${subtitle}`.toLowerCase().includes(wanted);
  const saved = savedCopyRows(place, copies);
  const rows = [...placeRows(place, known, true), ...saved].filter(matches);
  const failed = known?.status === "failed" || copies?.status === "failed";
  const loading = known?.status === "loading" || copies?.status === "loading";
  const footer = [copyNote(branches), copies?.more && "Only the newest 16 copies are listed."]
    .filter(Boolean)
    .join(" ");

  // Inside the list, because a sheet moves its list up over anything that comes in above it later.
  const above = (
    <View style={{ gap: spacing.sm, paddingBottom: spacing.xs }}>
      {locked || failed ? (
        <View style={{ gap: spacing.sm }}>
          {locked ? <Notice tone="info" text={locked} /> : null}
          {failed && !locked ? (
            <Notice
              tone="warn"
              text={
                known?.problem ?? copies?.problem ?? "Lever could not list every place to work."
              }
              action={
                <Button
                  title="Try again"
                  variant="secondary"
                  size="compact"
                  loading={loading}
                  onPress={() => {
                    if (known?.status === "failed") look();
                    if (copies?.status === "failed") load();
                  }}
                />
              }
            />
          ) : null}
        </View>
      ) : null}
      {searchable ? (
        <SearchField value={query} onChangeText={setQuery} placeholder="Search branches" />
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}>
      <FlatList
        data={rows}
        keyExtractor={({ id }) => id}
        extraData={[theme, locked, sending]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.xs,
          paddingBottom: Math.max(insets.bottom, spacing.lg),
        }}
        ListHeaderComponent={above}
        ListEmptyComponent={
          <Copy kind="note" style={{ padding: spacing.sm }}>
            {`No branches or copies match “${query.trim()}”.`}
          </Copy>
        }
        ListFooterComponent={
          <View style={{ paddingTop: spacing.md, gap: spacing.md }}>
            {loading ? <ActivityIndicator color={theme.text.muted} /> : null}
            {footer && !wanted ? <Copy kind="note">{footer}</Copy> : null}
          </View>
        }
        renderItem={({ item, index }) => {
          const first = rows[index - 1]?.section !== item.section;
          return (
            <>
              {first ? (
                <SectionHeader
                  title={item.section}
                  topSpacing={index > 0 || searchable || failed || locked !== undefined}
                />
              ) : null}
              <GroupedItemFrame first={first} last={rows[index + 1]?.section !== item.section}>
                <ListRow
                  title={item.title}
                  subtitle={item.subtitle}
                  selected={item.selected}
                  disabled={item.disabled || locked !== undefined || sending}
                  onPress={() => {
                    machine.chooseNewPlace(project, item.choice);
                    navigation.goBack();
                  }}
                />
              </GroupedItemFrame>
            </>
          );
        }}
      />
    </View>
  );
}
