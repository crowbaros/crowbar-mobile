import { useEffect, useState } from "react";
import { Appearance as NativeAppearance, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import {
  ThemeContext,
  palettes,
  radius,
  spacing,
  useTheme,
  type Appearance,
} from "../design/tokens";
import {
  ActionToast,
  Button,
  canReviewDiffs,
  ChangedFileRow,
  ComposerBar,
  ComposerMenu,
  ConnectionIndicator,
  Copy,
  CopyControl,
  diffDocuments,
  DisclosureList,
  DisclosureRow,
  DisclosureStack,
  Field,
  FileChip,
  FloatingCapsule,
  HarnessRail,
  HeaderMenuButton,
  IconButton,
  ImageThumbnail,
  ListChoiceRow,
  ListMenuRow,
  ListRow,
  ListRows,
  ListSection,
  ListSwitchRow,
  MenuPill,
  MessageBubble,
  Notice,
  OutputText,
  OutputWell,
  Page,
  PromptCard,
  PromptChip,
  PromptInset,
  ReviewDiff,
  SearchField,
  SegmentedControl,
  SFSymbol,
  StatusDot,
  StatusPill,
  Surface,
  SwipeableRow,
  styles,
  type MenuItem,
  type ReviewFile,
  type TrayItem,
} from "../components/ui";
import { ChangeKind, DesktopWait, QueuedState, State } from "@crowbar/contracts";
import { composerAction } from "../features/composerAction";
import type { QueueHold } from "../features/failure";
import { Markdown } from "../features/Markdown";
import { changeKinds, desktopWaits, stepState } from "../features/stateLabels";
import { QueuedMessage, TurnStatus } from "../features/TurnStatus";
import { ActionSpecimens } from "./ActionSpecimens";
import { DelegateSpecimens } from "./DelegateSpecimens";
import { DetailSpecimens } from "./DetailSpecimens";
import { sampleDiffs } from "./diffs";
import { FailureSpecimens } from "./FailureSpecimens";
import { turn as sampleTurn } from "./fixtures";
import { catalogMarkdown } from "./markdown";
import { SearchSpecimens } from "./SearchSpecimens";

const themeOptions = [
  { value: "Light" as const, label: "Light" },
  { value: "Dark" as const, label: "Dark" },
];

const filterOptions = [
  { value: "current" as const, label: "Current" },
  { value: "archived" as const, label: "Archived" },
];

const disabledSegmentOptions = [
  { value: "all" as const, label: "All" },
  { value: "unread" as const, label: "Unread" },
  { value: "drafts" as const, label: "Drafts" },
];

const commandRow = { id: "/review", title: "/review", detail: "Review the changes on a branch" };
const commandMenus = [
  {
    items: [
      { ...commandRow, hint: "branch" },
      { id: "$walks", title: "$walk-times", detail: "Work out walks between platforms" },
    ],
    note: "Looking for more commands…",
    busy: true,
    highlighted: "/review",
  },
  { items: [{ ...commandRow, hint: "branch" }], note: undefined, busy: false, tight: true },
  { items: [], note: "Loading commands…", busy: true },
  { items: [], note: "Could not load commands. Type / again to retry.", busy: false },
];

const imageStatuses = ["loading", "offline", "failed", "unsupported"] as const;

const connectionStates = [
  { status: undefined, tone: "live" as const, spoken: "Live" },
  { status: "Connecting…", tone: "muted" as const, spoken: "Connecting" },
  { status: "Offline", tone: "warn" as const, spoken: "Offline" },
  { status: "Update needed", tone: "danger" as const, spoken: "Update needed" },
];

const modelItems: readonly MenuItem[] = [
  { id: "gpt-6.3", title: "GPT-6.3", subtitle: "Default reasoning", icon: "sparkles" },
  { id: "gpt-6.3-mini", title: "GPT-6.3 Mini", subtitle: "Fast replies", icon: "bolt" },
];

const effortItems: readonly MenuItem[] = [
  { id: "default", title: "Default" },
  { id: "medium", title: "Medium" },
  { id: "high", title: "High" },
];

const modeItems: readonly MenuItem[] = [
  { id: "ask-first", title: "Ask first", icon: "hand.raised" },
  { id: "plan", title: "Plan", icon: "list.bullet.rectangle" },
];

const trayItems: readonly TrayItem[] = [
  {
    id: "quote",
    icon: "text.quote",
    title: "The next departure, its platform",
    detail: "Add a comment",
    accessibilityLabel: "Quote, The next departure, its platform, Add a comment",
    onPress: () => {},
  },
  { id: "image", icon: "photo", title: "Station.png", accessibilityLabel: "Image, Station.png" },
  {
    id: "document",
    icon: "doc",
    title: "timetable.pdf",
    detail: "184 KB",
    accessibilityLabel: "File, timetable.pdf, 184 KB",
  },
];
const plain = (text: string) => [{ quoted: false, text }];

const queuedSamples: readonly {
  readonly state: QueuedState;
  readonly turn?: State;
  readonly hold?: QueueHold;
}[] = [
  ...QueuedState.options.map((state) => ({ state })),
  { state: "queued", hold: "retry" },
  { state: "queued", hold: "send" },
  { state: "queued", hold: "unsure" },
  { state: "dropped", turn: "stopped" },
];

const sampleLog = Array.from(
  { length: 24 },
  (_, i) => `check ${i + 1}: short and long names fit`,
).join("\n");

function Swatches({
  colors,
  overContent = false,
}: {
  readonly colors: Readonly<Record<string, string>>;
  readonly overContent?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      {Object.entries(colors).map(([name, color]) => (
        <View key={name} style={{ gap: spacing.xs, minWidth: 88 }}>
          <View
            style={{
              height: 44,
              flexDirection: "row",
              overflow: "hidden",
              borderRadius: radius.md,
              borderCurve: "continuous",
              borderWidth: 1,
              borderColor: theme.border.strong,
            }}
          >
            {overContent ? (
              <>
                <View style={{ flex: 1, backgroundColor: theme.bg.canvas }} />
                <View style={{ flex: 1, backgroundColor: theme.agent }} />
                <View style={{ flex: 1, backgroundColor: theme.text.primary }} />
              </>
            ) : null}
            <View
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: color,
              }}
            />
          </View>
          <Copy kind="note">{name}</Copy>
        </View>
      ))}
    </View>
  );
}

/** A turn whose machine went away while it was read, which no scene can hold still. */
function openSampleFiles(): ReviewFile[] {
  if (!canReviewDiffs) return [];
  const files = (sampleDiffs.changes ?? []).map(({ path, kind, diff }, index): ReviewFile => {
    const { icon, label, tone } = changeKinds[kind];
    const file = {
      key: String(index),
      path,
      icon,
      kind: label,
      tone,
      partial: false,
      folded: index > 3,
    };
    if (diff === "binary" || diff === "unavailable" || !diff)
      return { ...file, note: "Connect to load this diff." };
    const { document } = diffDocuments.open(path, diff);
    const { added, deleted } = document.content;
    return { ...file, document, counts: { added, deleted } };
  });
  return files;
}

function ReviewSpecimen() {
  const [opened] = useState(openSampleFiles);
  const [files, setFiles] = useState(opened);
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- let go of the documents that the native module holds for this specimen
  useEffect(
    () => () => {
      for (const { document } of opened) if (document) diffDocuments.release(document);
    },
    [opened],
  );
  return (
    <View style={{ height: 420 }}>
      <ReviewDiff
        files={files}
        start={null}
        jump={null}
        footnote="This compares the start and end of the turn."
        onVisible={() => {}}
        onPlace={() => {}}
        onToggle={(key) =>
          setFiles(
            files.map((file) => (file.key === key ? { ...file, folded: !file.folded } : file)),
          )
        }
        onRetry={() => {}}
      />
    </View>
  );
}

const countSamples = [{ added: 128, deleted: 34 }, { added: 0, deleted: 6 }, "Cut short"] as const;

const working = { label: "Working", live: true };
const stop = { id: "turn", onPress: () => {}, disabled: false, loading: false };

function RunCapsules({ since }: { readonly since: number }) {
  const [running, setRunning] = useState(true);
  const [away, setAway] = useState(false);
  return (
    <View style={styles.group}>
      <Copy kind="label" accessibilityRole="header">
        Run capsule
      </Copy>
      <Copy kind="note">Try it: start a run and scroll away</Copy>
      <View style={styles.row}>
        <Button title="Start" size="compact" disabled={running} onPress={() => setRunning(true)} />
        <Button title="Scroll away" size="compact" disabled={away} onPress={() => setAway(true)} />
      </View>
      {/* The gap and the empty view stand in for the dock and its composer. */}
      <View style={{ height: 60, justifyContent: "flex-end" }}>
        <View style={{ gap: spacing.sm }}>
          <FloatingCapsule
            status={
              running
                ? { ...working, since, stop: { ...stop, onPress: () => setRunning(false) } }
                : undefined
            }
            onLatest={away ? () => setAway(false) : undefined}
          />
          <View />
        </View>
      </View>
      <Copy kind="note">
        Unknown start, queued, sending Stop, busy, after the turn, waits, not connected
      </Copy>
      <FloatingCapsule status={{ ...working, stop }} />
      <FloatingCapsule
        status={{
          ...working,
          since,
          activity: { waiting: 2, running: 1, waits: 0, onPress: () => {} },
          stop,
        }}
        onLatest={() => {}}
      />
      <FloatingCapsule
        status={{ ...working, since, stop: { ...stop, disabled: true, loading: true } }}
      />
      <FloatingCapsule status={{ ...working, since, stop: { ...stop, disabled: true } }} />
      <FloatingCapsule
        status={{
          label: "In the background",
          live: true,
          activity: { waiting: 0, running: 1, waits: 0, onPress: () => {} },
          stop: { ...stop, accessibilityLabel: "Stop all work" },
        }}
      />
      <FloatingCapsule
        status={{
          label: "Waiting to send",
          live: false,
          activity: { waiting: 2, running: 0, waits: 0, onPress: () => {} },
        }}
      />
      <FloatingCapsule
        status={{
          label: "Waiting · 3 waits (1 held)",
          live: false,
          activity: { waiting: 0, running: 0, waits: 3, onPress: () => {} },
        }}
      />
      <FloatingCapsule status={{ label: "Last seen working", live: false }} />
    </View>
  );
}

export function Catalog({ initialAppearance }: { initialAppearance: Appearance }) {
  const [appearance, setAppearance] = useState<Appearance>(initialAppearance);
  const [filter, setFilter] = useState<"current" | "archived">("current");
  const [selectedModel, setSelectedModel] = useState("gpt-6.3");
  const [selectedEffort, setSelectedEffort] = useState("high");
  const [selectedMode, setSelectedMode] = useState("ask-first");
  const [selectedAccess, setSelectedAccess] = useState<string | null>(null);
  const [selectedChoice, setSelectedChoice] = useState("street");
  const [multiChoice, setMultiChoice] = useState<string[]>(["offline"]);
  const [workOpen, setWorkOpen] = useState(true);
  const [changesOpen, setChangesOpen] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [streamingComposer, setStreamingComposer] = useState(false);
  const [fullAccess, setFullAccess] = useState(false);
  const [query, setQuery] = useState("");
  const [shownHarness, setShownHarness] = useState("local");
  const [messageOpen, setMessageOpen] = useState(false);
  const [retried, setRetried] = useState(false);
  const [draft, setDraft] = useState("Keep station names on a single line.");
  const [secret, setSecret] = useState("");
  const [openedAt] = useState(() => Date.now());
  const [lastMenuAction, setLastMenuAction] = useState("None yet");
  const [switched, setSwitched] = useState(false);
  const tokens = palettes[appearance];
  const dark = appearance === "Dark";

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- give UIKit's glass and chrome the catalog's appearance
  useEffect(() => {
    NativeAppearance.setColorScheme(dark ? "dark" : "light");
  }, [dark]);

  const modelMenu = modelItems.map((item) => ({
    ...item,
    selected: item.id === selectedModel,
  }));
  const effortMenu = effortItems.map((item) => ({
    ...item,
    selected: item.id === selectedEffort,
  }));
  const modeMenu = modeItems.map((item) => ({
    ...item,
    selected: item.id === selectedMode,
  }));
  const accessMenu = modeItems.map((item) => ({
    ...item,
    selected: item.id === selectedAccess,
  }));
  const overflowMenu: readonly MenuItem[] = [
    { id: "rename", title: "Rename thread", icon: "pencil" },
    { id: "unread", title: "Mark unread", icon: "envelope.badge" },
    { id: "archive", title: "Archive thread", icon: "archivebox", section: "_divider" },
    {
      id: "forget",
      title: "Forget machine",
      icon: "trash",
      destructive: true,
      section: "_divider",
    },
  ];

  const activeModelLabel =
    modelItems.find((item) => item.id === selectedModel)?.title ?? selectedModel;
  const activeEffortLabel =
    effortItems.find((item) => item.id === selectedEffort)?.title ?? selectedEffort;
  const activeModeLabel = modeItems.find((item) => item.id === selectedMode)?.title ?? selectedMode;

  function toggleMulti(id: string) {
    setMultiChoice((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={tokens}>
        <StatusBar style={dark ? "light" : "dark"} />
        <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: tokens.bg.canvas }}>
          <Page>
            <View style={styles.group}>
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <Copy kind="title" accessibilityRole="header">
                  Component catalog
                </Copy>
                <HeaderMenuButton
                  accessibilityLabel="Sample thread actions"
                  menuTitle="Thread actions"
                  items={overflowMenu}
                  onSelect={setLastMenuAction}
                />
              </View>
              <Copy kind="note">
                Native UIKit controls and Crowbar surfaces across states in Light and Dark.
              </Copy>
              <SegmentedControl
                options={themeOptions}
                value={appearance}
                onChange={setAppearance}
              />
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Status & segmented controls
              </Copy>
              <View style={styles.row}>
                <StatusPill label="Live" tone="live" dot="live" />
                <StatusPill label="Working" tone="working" dot="working" />
                <StatusPill label="Needs you" tone="warn" dot="warn" />
                <StatusPill label="Revoked" tone="danger" dot="danger" />
                <StatusPill label="Draft" tone="neutral" icon="pencil" />
              </View>
              <SegmentedControl options={filterOptions} value={filter} onChange={setFilter} />
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Connection in navigation bars
              </Copy>
              {connectionStates.map(({ status, tone, spoken }) => (
                <ConnectionIndicator
                  key={spoken}
                  title="Threads"
                  machine="Sample desktop"
                  status={status}
                  tone={tone}
                  accessibilityLabel={`Threads, Sample desktop, ${spoken}`}
                  menuTitle={`Sample desktop\n${spoken}`}
                  items={[{ id: "settings", title: "Settings", icon: "gearshape" }]}
                  onSelect={() => setLastMenuAction("Connection settings")}
                />
              ))}
            </View>

            <ListSection
              title="Inset grouped rows"
              footer={`Last overflow menu action: ${lastMenuAction}`}
            >
              <SwipeableRow
                key="unread"
                menuItems={overflowMenu}
                onMenuSelect={setLastMenuAction}
                actions={[
                  {
                    id: "unread",
                    label: "Unread",
                    icon: "envelope.badge",
                    tone: "accent",
                    onPress: () => setLastMenuAction("Swipe unread"),
                  },
                  {
                    id: "archive",
                    label: "Archive",
                    icon: "archivebox",
                    tone: "neutral",
                    onPress: () => setLastMenuAction("Swipe archive"),
                  },
                ]}
              >
                <ListRow
                  title="Next departure on the route card"
                  subtitle="GPT-6.3 · Draft"
                  statusLabel="Unread"
                  detail="2m"
                  leading={<StatusDot tone="unread" />}
                  chevron
                  onPress={() => {}}
                />
              </SwipeableRow>
              <ListRow
                key="working"
                title="Compare two walking routes"
                subtitle="GPT-6.3"
                statusLabel="Working"
                emphasis="quiet"
                leading={<StatusDot tone="working" />}
                trailing={<StatusPill label="Working" tone="working" since={openedAt} />}
                chevron
                onPress={() => {}}
              />
              <ListRow
                key="failed"
                title="Translate the station signs"
                subtitle="GPT-6.3"
                statusLabel="Failed · Unread"
                emphasis="strong"
                leading={<StatusDot tone="danger" />}
                trailing={<StatusPill label="Failed" tone="danger" />}
                chevron
                onPress={() => {}}
              />
              <ListRow
                key="selected"
                title="Selected row state"
                subtitle="Active machine or picked option"
                selected
                onPress={() => {}}
              />
              <ListRow
                key="disabled"
                title="Disabled row state"
                subtitle="Unavailable while offline"
                disabled
                onPress={() => {}}
              />
              <ListRow
                key="destructive"
                title="Forget machine"
                leading={<SFSymbol name="trash" size={16} tone="danger" />}
                tone="destructive"
                onPress={() => {}}
              />
              <ListSwitchRow
                key="switch"
                title="Switch row"
                subtitle="A setting kept on this device"
                value={switched}
                onChange={setSwitched}
              />
              <ListSwitchRow
                key="switch-disabled"
                title="Disabled switch row"
                value
                disabled
                onChange={() => {}}
              />
            </ListSection>
            <DetailSpecimens since={openedAt} />
            <ActionToast
              message="Archived “Next departure on the route card”"
              actionLabel="Undo"
              onAction={() => setLastMenuAction("Undo")}
            />
            <ActionToast
              message="Could not confirm the undo of “Route card”."
              tone="error"
              actionLabel="Try again"
              onAction={() => setLastMenuAction("Try again")}
            />

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Buttons & native menus
              </Copy>
              <View style={styles.row}>
                <Button title="Primary" variant="primary" onPress={() => {}} />
                <Button title="Secondary" variant="secondary" onPress={() => {}} />
                <Button title="Ghost" variant="ghost" onPress={() => {}} />
                <Button title="Destructive" variant="destructive" icon="trash" onPress={() => {}} />
              </View>
              <View style={styles.row}>
                <Button title="Disabled" variant="primary" disabled onPress={() => {}} />
                <Button
                  title={loadingDemo ? "Reset loading" : "Simulate loading"}
                  variant="secondary"
                  onPress={() => setLoadingDemo(!loadingDemo)}
                />
                <Button title="Saving" variant="primary" loading onPress={() => {}} />
              </View>
              <View style={styles.row}>
                <IconButton
                  icon="gearshape"
                  accessibilityLabel="Settings icon"
                  variant="plain"
                  onPress={() => {}}
                />
                <IconButton
                  icon="square.and.pencil"
                  accessibilityLabel="New thread icon"
                  variant="tonal"
                  onPress={() => {}}
                />
                <IconButton
                  icon="arrow.up"
                  accessibilityLabel="Send icon"
                  variant="primary"
                  loading={loadingDemo}
                  onPress={() => {}}
                />
                <IconButton
                  icon="arrow.up"
                  accessibilityLabel="Loading send icon"
                  variant="primary"
                  loading
                  onPress={() => {}}
                />
                <IconButton
                  icon="arrow.up"
                  accessibilityLabel="Disabled send icon"
                  variant="primary"
                  disabled
                  onPress={() => {}}
                />
                <IconButton
                  icon="stop.fill"
                  accessibilityLabel="Stop icon"
                  variant="danger"
                  loading={loadingDemo}
                  onPress={() => {}}
                />
              </View>
              <View style={styles.row}>
                <MenuPill
                  label={activeModelLabel}
                  icon="sparkles"
                  menuTitle="Model"
                  items={modelMenu}
                  onSelect={setSelectedModel}
                />
                <MenuPill
                  label={activeEffortLabel}
                  menuTitle="Effort"
                  items={effortMenu}
                  onSelect={setSelectedEffort}
                />
                <MenuPill
                  label={activeModeLabel}
                  tone="accent"
                  menuTitle="Mode"
                  items={modeMenu}
                  onSelect={setSelectedMode}
                />
                <MenuPill
                  label={
                    modeItems.find((item) => item.id === selectedAccess)?.title ?? "Needs choice"
                  }
                  tone={selectedAccess ? "accent" : "warn"}
                  menuTitle="Access"
                  items={accessMenu}
                  onSelect={setSelectedAccess}
                />
                <MenuPill
                  label="Disabled menu"
                  disabled
                  items={modeMenu}
                  onSelect={setSelectedMode}
                />
              </View>
            </View>

            <ActionSpecimens />
            <DelegateSpecimens />

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Disclosure rows
              </Copy>
              <DisclosureStack>
                <DisclosureRow
                  title="Checked the route card"
                  summary="6 checks passed"
                  status="done"
                  expanded={workOpen}
                  onPress={() => setWorkOpen(!workOpen)}
                  onInspect={() => {}}
                >
                  <OutputWell>
                    <OutputText>{sampleLog}</OutputText>
                  </OutputWell>
                </DisclosureRow>
                <DisclosureRow
                  title="Running timetable suite"
                  summary="12 steps"
                  alert="1 failed"
                  icon="list.bullet"
                  status="running"
                  onPress={() => {}}
                />
                <DisclosureRow
                  title="Serving the guide"
                  summary="GET /guide 200"
                  status="running"
                  stop={{ label: "Stop command, Serving", stopping: false, onPress: () => {} }}
                  onPress={() => {}}
                />
                <DisclosureRow
                  title="Watching for broken links"
                  summary="41 of 96 checked"
                  status="running"
                  stop={{ label: "Stop command, Watching", stopping: true, onPress: () => {} }}
                  onPress={() => {}}
                />
                <DisclosureRow
                  title="2 changed files"
                  summary="RouteCard.tsx, RouteCard.test.ts"
                  icon="doc.text"
                  expanded={changesOpen}
                  onPress={() => setChangesOpen(!changesOpen)}
                >
                  <DisclosureList>
                    <DisclosureRow title="A row inside a row" status="done" onPress={() => {}} />
                  </DisclosureList>
                </DisclosureRow>
                <DisclosureRow
                  title="Partial file count"
                  alert="Partial"
                  status="warn"
                  onPress={() => {}}
                />
                <DisclosureRow
                  title="Ran the type checker"
                  alert="Failed"
                  summary="2 errors in RouteCard.tsx"
                  status="error"
                  onPress={() => {}}
                />
                <DisclosureRow
                  title="Full message"
                  icon="text.alignleft"
                  opensElsewhere
                  onPress={() => {}}
                />
                <DisclosureRow
                  title="Unavailable row"
                  summary="Reconnect to load"
                  disabled
                  onPress={() => {}}
                />
              </DisclosureStack>
            </View>

            <SearchSpecimens />

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Prompts above the composer
              </Copy>
              <PromptCard
                kind="permission"
                label="Permission"
                position={{ at: 1, of: 3, onNext: () => {} }}
                onCollapse={() => {}}
                title="Run the timetable tests?"
                notes={["Always allow: The Agent may do this again without asking."]}
                detail="pnpm test timetable"
                actions={[
                  <Button key="no" title="Refuse" onPress={() => {}} />,
                  <Button key="always" title="Always allow" onPress={() => {}} />,
                  <Button key="once" title="Allow once" variant="primary" onPress={() => {}} />,
                ]}
              />
              <PromptCard
                kind="question"
                label="Question"
                onCollapse={() => {}}
                title="Which map should open first?"
                error="Sample validation notice on a prompt card."
                actions={[
                  <Button
                    key="submit"
                    title="Submit answer"
                    variant="primary"
                    onPress={() => {}}
                  />,
                ]}
              >
                <ListRows>
                  <ListChoiceRow
                    key="street"
                    title="Street map"
                    subtitle="Default neighborhood view"
                    selected={selectedChoice === "street"}
                    onPress={() => setSelectedChoice("street")}
                  />
                  <ListChoiceRow
                    key="transit"
                    title="Transit lines"
                    selected={selectedChoice === "transit"}
                    onPress={() => setSelectedChoice("transit")}
                  />
                </ListRows>
                <PromptInset>
                  <Copy kind="note">Choose all that apply.</Copy>
                </PromptInset>
                <ListRows>
                  <ListChoiceRow
                    key="offline"
                    title="Keep saved timetables offline"
                    multiSelect
                    selected={multiChoice.includes("offline")}
                    onPress={() => toggleMulti("offline")}
                  />
                  <ListChoiceRow
                    key="walk"
                    title="Show walking times"
                    multiSelect
                    selected={multiChoice.includes("walk")}
                    onPress={() => toggleMulti("walk")}
                  />
                </ListRows>
              </PromptCard>
              <PromptChip
                kind="question"
                label="2 questions"
                waiting={3}
                arrived={0}
                onExpand={() => {}}
              />
              <PromptChip
                kind="permission"
                label="Permission: Run the timetable tests?"
                waiting={2}
                arrived={1}
                onExpand={() => {}}
              />
              <PromptCard
                kind="secret"
                label="Private request"
                title="Provide a sample token"
                subtitle="Never enter your CrowbarOS login or administrator password."
                status="Reconnect to answer."
                actions={[
                  <Button key="decline" title="Decline" onPress={() => {}} />,
                  <Button
                    key="provide"
                    title="Send privately"
                    variant="primary"
                    disabled={!secret}
                    onPress={() => setSecret("")}
                  />,
                ]}
              >
                <PromptInset>
                  <Field
                    label="Sample token"
                    secureTextEntry
                    autoCorrect={false}
                    autoCapitalize="none"
                    spellCheck={false}
                    autoComplete="off"
                    textContentType="none"
                    value={secret}
                    placeholder="Dummy token only"
                    onChangeText={setSecret}
                  />
                </PromptInset>
              </PromptCard>
              {DesktopWait.options.map((wait) => (
                <PromptCard
                  key={wait}
                  kind="desktop-wait"
                  label="Waiting on desktop"
                  title={desktopWaits[wait]}
                  subtitle="Approve or cancel this request on your CrowbarOS machine."
                />
              ))}
            </View>

            <RunCapsules since={openedAt - 72_000} />

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Docked inline composer
              </Copy>
              <ComposerBar
                value={draft}
                onChangeText={setDraft}
                inputLabel="Catalog reply"
                placeholder="Reply…"
                chip={{
                  model: activeModelLabel,
                  settings: activeEffortLabel,
                  accessibilityLabel: "Sample model and access",
                  disabled: false,
                  onPress: () => setFullAccess(!fullAccess),
                  warning: fullAccess ? "Full access" : undefined,
                }}
                action={composerAction({
                  thread: "catalog",
                  draft,
                  attached: false,
                  cancels: null,
                  stopTurn: streamingComposer ? "1" : undefined,
                  live: true,
                  pending: loadingDemo ? "send" : null,
                  busy: loadingDemo,
                  changing: false,
                  blocked: false,
                })}
                onAction={() => setStreamingComposer(!streamingComposer)}
                onSubmit={() => setDraft("")}
              />
              <ComposerBar
                value="A saved draft that needs the whole width of the composer"
                onChangeText={() => {}}
                editable={false}
                inputLabel="Read-only draft"
                placeholder="Reply…"
                statusHint="Draft saved on this device"
                error="Could not confirm this message. Try again when connected."
                chip={{
                  model: activeModelLabel,
                  warning: "Full access",
                  accessibilityLabel: "Offline model and access",
                  disabled: true,
                  onPress: () => {},
                }}
                action={composerAction({
                  thread: "catalog",
                  draft: "",
                  attached: false,
                  cancels: null,
                  stopTurn: undefined,
                  live: false,
                  pending: null,
                  busy: false,
                  changing: false,
                  blocked: false,
                })}
                onAction={() => {}}
                onSubmit={() => {}}
              />
              {(["ready", "failed", "uploading"] as const).map((state) => (
                <ComposerBar
                  key={state}
                  value={state === "ready" ? "" : "Do these match?"}
                  onChangeText={() => {}}
                  editable={false}
                  inputLabel={`Catalog attachments ${state}`}
                  placeholder="Reply…"
                  statusHint={state === "uploading" ? "Uploading… 40%" : undefined}
                  error={
                    state === "failed"
                      ? "“recording.mov” is larger than 25 MB, the most Lever takes."
                      : undefined
                  }
                  attach={{
                    items: [{ id: "files", title: "Choose file", icon: "doc" }],
                    disabled: state === "uploading",
                    onSelect: () => {},
                  }}
                  tray={{ items: trayItems, locked: state === "uploading", onRemove: () => {} }}
                  chip={{
                    model: activeModelLabel,
                    accessibilityLabel: `Sample model, ${state}`,
                    disabled: false,
                    onPress: () => {},
                  }}
                  action={composerAction({
                    thread: "catalog",
                    draft: "",
                    attached: true,
                    cancels: state === "uploading" ? "sending" : null,
                    stopTurn: undefined,
                    live: true,
                    pending: null,
                    busy: false,
                    changing: false,
                    blocked: false,
                  })}
                  onAction={() => {}}
                  onSubmit={() => {}}
                />
              ))}
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Command menu
              </Copy>
              {commandMenus.map((menu) => (
                <View
                  key={menu.note ?? "tight"}
                  style={{ height: menu.highlighted ? 180 : 60, justifyContent: "flex-end" }}
                >
                  <View>
                    <ComposerMenu
                      menu={{ ...menu, word: "", keys: [] }}
                      height={180}
                      gap={0}
                      tight={menu.tight ?? false}
                      onPick={() => {}}
                    />
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Model sheet parts
              </Copy>
              <SearchField value={query} onChangeText={setQuery} placeholder="Search samples" />
              <View style={{ flexDirection: "row" }}>
                <HarnessRail
                  items={[
                    { id: "codex", name: "Codex", active: true },
                    { id: "local", name: "Local agent", active: false },
                  ]}
                  shown={shownHarness}
                  onShow={setShownHarness}
                />
              </View>
              <ListSection>
                <ListMenuRow
                  title="Effort"
                  value={activeEffortLabel}
                  items={effortMenu}
                  loading={loadingDemo}
                  onSelect={setSelectedEffort}
                />
                <ListMenuRow
                  title="Mode"
                  value="Full access"
                  warn
                  items={modeMenu}
                  onSelect={setSelectedMode}
                />
              </ListSection>
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Typography, media, & notices
              </Copy>
              <Copy kind="title">Title in SF Pro</Copy>
              <Copy kind="label">Label in SF Pro</Copy>
              <Copy kind="note">Note in SF Pro</Copy>
              <Copy kind="code">{"SF Mono 0O 1lI {} => 0123456789"}</Copy>
              <Copy kind="label" tone="agent">
                Agent label
              </Copy>
              <Surface>
                <Copy kind="label">Quiet surface</Copy>
                <Copy>User turns sit on a calm surface without nested borders.</Copy>
              </Surface>
              <Notice
                text="Sample error notice explaining what happened and how to recover."
                action={
                  <Button title="Retry" variant="secondary" size="compact" onPress={() => {}} />
                }
              />
              <Notice
                tone="warn"
                text="Sample warning notice for degraded connectivity or storage."
              />
              <Notice tone="info" text="Sample info notice explaining a neutral device state." />
              <Copy kind="note">Disabled segmented control state</Copy>
              <SegmentedControl
                options={disabledSegmentOptions}
                value="all"
                disabled
                onChange={() => {}}
              />
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Conversation text
              </Copy>
              <MessageBubble
                parts={plain("Show the next train first.")}
                onExpandedChange={() => {}}
                onInspect={() => {}}
              />
              <MessageBubble
                parts={[
                  { quoted: true, text: "The next train sits at the top." },
                  { quoted: false, text: "Does this hold on the small screen?" },
                  { quoted: true, text: "Its platform is on the right." },
                ]}
                onExpandedChange={() => {}}
                onInspect={() => {}}
              />
              <FileChip name="timetable.pdf" detail="184 KB" />
              <MessageBubble
                parts={plain(
                  "A long message is shortened until you ask for the rest.\n".repeat(17).trim(),
                )}
                expanded={messageOpen}
                onExpandedChange={setMessageOpen}
                onInspect={() => {}}
              />
              <Markdown text={catalogMarkdown} />
              <Copy kind="note">Copy control: ready, loading and copied</Copy>
              <View style={styles.row}>
                {(["below", "beside", "header"] as const).map((place) => (
                  <View key={place} style={styles.row}>
                    <CopyControl
                      label={`Copy, ${place}`}
                      copied={false}
                      place={place}
                      onPress={() => {}}
                    />
                    <CopyControl
                      label={`Loading, ${place}`}
                      copied={false}
                      loading
                      place={place}
                      onPress={() => {}}
                    />
                    <CopyControl label="Copied" copied place={place} onPress={() => {}} />
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                What became of a turn
              </Copy>
              {State.options.map((state) => (
                <TurnStatus key={state} turn={{ state, error: null }} />
              ))}
              {queuedSamples.map(({ state, turn = "running", hold }) => (
                <QueuedMessage
                  key={`${state}:${turn}:${hold}`}
                  turn={sampleTurn("catalog", 1, "", "", { state: turn })}
                  item={{ id: state, text: "Then check the spelling.", state }}
                  hold={hold}
                  onInspect={() => {}}
                />
              ))}
              <DisclosureStack>
                {State.options.map((state) => (
                  <DisclosureRow
                    key={state}
                    title="Replayed one week"
                    alert={stepState(state).label}
                    status={stepState(state).status}
                    onPress={() => {}}
                  />
                ))}
              </DisclosureStack>
              <ListSection title="Changed files">
                {ChangeKind.options.map((kind) => {
                  const { icon, label, tone } = changeKinds[kind];
                  return (
                    <ListRow
                      key={kind}
                      title="src/RouteCard.tsx"
                      detail={label}
                      leading={<SFSymbol name={icon} size={12} weight="semibold" tone={tone} />}
                    />
                  );
                })}
              </ListSection>
              {ChangeKind.options.map((kind, i) => {
                const { icon, label, tone } = changeKinds[kind];
                return (
                  <ChangedFileRow
                    key={kind}
                    path="src/departures/RouteCard.tsx"
                    icon={icon}
                    kind={label}
                    tone={tone}
                    counts={countSamples[i]}
                    onPress={() => {}}
                  />
                );
              })}
              <ReviewSpecimen />
            </View>

            <FailureSpecimens />

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Turn images
              </Copy>
              <Copy kind="note">{retried ? "Asked for the image again." : "Every state"}</Copy>
              <View style={styles.row}>
                {imageStatuses.map((status) => (
                  <ImageThumbnail
                    key={status}
                    label="Sample strip image"
                    size="strip"
                    status={status}
                    source={`strip-${status}`}
                    onOpen={() => {}}
                    onRetry={() => setRetried(!retried)}
                  />
                ))}
              </View>
              <View style={styles.row}>
                {imageStatuses.map((status) => (
                  <ImageThumbnail
                    key={status}
                    label="Sample preview image"
                    size="preview"
                    status={status}
                    source={`preview-${status}`}
                    onOpen={() => {}}
                    onRetry={() => setRetried(!retried)}
                  />
                ))}
              </View>
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Color tokens
              </Copy>
              <Copy kind="note">Surfaces</Copy>
              <Swatches colors={tokens.bg} />
              <Copy kind="note">Glass tints over sample content</Copy>
              <Swatches colors={tokens.glass} overContent />
              <Copy kind="note">Ink and borders</Copy>
              <Swatches colors={{ ...tokens.text, ...tokens.border }} />
              <Copy kind="note">Signals</Copy>
              <Swatches
                colors={{
                  accent: tokens.accent,
                  accentPressed: tokens.accentPressed,
                  focus: tokens.focus,
                  agent: tokens.agent,
                  ...tokens.status,
                }}
              />
              <Copy kind="note">Code</Copy>
              <Swatches colors={tokens.syntax} />
              <Copy kind="note">Diffs</Copy>
              <Swatches colors={tokens.diff} />
            </View>
          </Page>
        </SafeAreaView>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}
