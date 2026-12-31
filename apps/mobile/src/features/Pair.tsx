import {
  type ComponentProps,
  type ComponentRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Alert, Linking, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { usePreventRemove } from "@react-navigation/native";
import { OriginChangedError, parsePairing } from "@crowbar/client-runtime";
import { appearanceOptions } from "../design/tokens";
import {
  Button,
  CodeBlock,
  Copy,
  Field,
  ListRow,
  ListSection,
  ListSwitchRow,
  Notice,
  Page,
  SectionHeader,
  SegmentedControl,
  SFSymbol,
  Surface,
  SwipeableRow,
  styles,
} from "../components/ui";
import { defaultDeviceName } from "../layout/platform";
import { useAction, useSession } from "../layout/session";
import { openPair } from "../router/navigation";
import type { Screen } from "../router/routes";

const APPEARANCE_SEGMENTS = appearanceOptions.map((option) => ({
  value: option,
  label: option,
}));

function useForget(run: ReturnType<typeof useAction>["run"]) {
  const { client, machine, select } = useSession();
  const current = machine?.getState().registration.id;
  return function forget(m: { id: string; origin: string; name?: string }) {
    Alert.alert(
      "Forget " + (m.name ?? "this machine") + "?",
      m.origin +
        "\n\nThis removes its saved threads, unsent drafts and sign-in credential from this device. To revoke access, also remove this device on the CrowbarOS machine.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Forget machine",
          style: "destructive",
          onPress: () =>
            void run(async () => {
              await client.forget(m.id);
              select(current === m.id ? client.list()[0]?.id : current);
            }, "Could not finish removing this machine. Try again."),
        },
      ],
    );
  };
}

/**
 * Holds a one-time secret. iOS takes a filled secure field that goes away beside a filled text field
 * for a sign-in, whatever their content types, and asks to save the secret as a password.
 */
function GrantField(props: Omit<ComponentProps<typeof Field>, "ref">) {
  const input = useRef<ComponentRef<typeof Field>>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- empty the native field before it goes, so that iOS finds no password to save
  useLayoutEffect(() => {
    const field = input.current;
    return () => field?.clear();
  }, []);

  return (
    <Field
      {...props}
      ref={input}
      secureTextEntry
      textContentType="none"
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="off"
    />
  );
}

export function Pair({ navigation }: Screen<"Pair">) {
  const { client, incoming, clearLink, select, machine } = useSession();
  const [permission, requestPermission] = useCameraPermissions();
  const [scan, setScan] = useState(false);
  const scanned = useRef(false);
  const [manual, setManual] = useState(false);
  const [link, setLink] = useState("");
  const [host, setHost] = useState("");
  const [code, setCode] = useState("");
  const [previous, setPrevious] = useState<{ id: string; origin: string }>();
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const { run, busy, error } = useAction();
  const forget = useForget(run);

  const activeLink = incoming || link;
  const activeManual = !incoming && manual;
  const activeScan = !incoming && scan;
  const grant = activeManual ? code : activeLink;

  // A swipe would take the sheet away before React can empty the field, so it closes as Cancel does.
  usePreventRemove(!busy && grant !== "", ({ data }) => navigation.dispatch(data.action));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync Cancel header action and lock swipe-dismiss while pairing is in flight
  useLayoutEffect(() => {
    navigation.setOptions({
      gestureEnabled: !busy,
      headerLeft: machine
        ? () => (
            <Button
              title="Cancel"
              variant="ghost"
              size="compact"
              disabled={busy}
              onPress={() => {
                clearLink();
                navigation.goBack();
              }}
            />
          )
        : undefined,
    });
  }, [navigation, busy, machine, clearLink]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- clear incoming pairing grant whenever Pair dismisses (including native swipe-dismiss)
  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", clearLink);
    return () => {
      unsubscribe();
      clearLink();
    };
  }, [navigation, clearLink]);

  const input = activeManual ? { host, code } : activeLink;
  let origin = "";
  try {
    origin = parsePairing(input).origin;
  } catch {}
  const filled = activeManual ? host && code : activeLink;

  function pair() {
    void run(async () => {
      setPrevious(undefined);
      const registration = await client.pair(input, deviceName.trim()).catch((reason) => {
        if (!(reason instanceof OriginChangedError)) throw reason;
        setPrevious({ id: reason.id, origin: reason.origin });
        return undefined;
      });
      setCode("");
      setLink("");
      clearLink();
      if (!registration) return;
      select(registration.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }, "Could not pair. Check Tailscale and try a fresh code from this machine.");
  }

  return (
    <Page>
      <View style={styles.group}>
        <Copy kind="title" accessibilityRole="header">
          Connect to Lever
        </Copy>
        <Surface>
          <Copy>On your CrowbarOS machine, run:</Copy>
          <CodeBlock inset>crowbar remote pair</CodeBlock>
          <Copy kind="note">Use the code within five minutes. Both devices need Tailscale.</Copy>
        </Surface>
      </View>
      {activeScan && permission?.granted ? (
        <View style={styles.group}>
          <CameraView
            style={{ width: "100%", aspectRatio: 1 }}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => {
              if (scanned.current) return;
              scanned.current = true;
              clearLink();
              setLink(data);
              setManual(false);
              setScan(false);
            }}
          />
          <Button title="Stop scanning" variant="secondary" onPress={() => setScan(false)} />
        </View>
      ) : (
        <>
          <View style={styles.group}>
            {permission && !permission.canAskAgain && !permission.granted ? (
              <Button
                title="Allow camera in Settings"
                variant="secondary"
                icon="camera"
                onPress={() => void Linking.openSettings()}
              />
            ) : (
              <Button
                title="Scan QR code"
                icon="qrcode.viewfinder"
                disabled={busy}
                variant={filled ? "secondary" : "primary"}
                fullWidth
                onPress={() => {
                  clearLink();
                  scanned.current = false;
                  if (permission?.granted) setScan(true);
                  else {
                    void requestPermission().then((result) => setScan(result.granted));
                  }
                }}
              />
            )}
            {activeManual ? (
              <>
                <Field
                  label="Host"
                  value={host}
                  editable={!busy}
                  autoCorrect={false}
                  autoCapitalize="none"
                  onChangeText={setHost}
                />
                <GrantField
                  label="Pairing code"
                  value={code}
                  editable={!busy}
                  onChangeText={setCode}
                />
              </>
            ) : (
              <GrantField
                label="Pairing link"
                placeholder="Paste link"
                value={activeLink}
                editable={!busy}
                onChangeText={(value) => {
                  clearLink();
                  setManual(false);
                  setScan(false);
                  setLink(value);
                }}
              />
            )}
            <Button
              title={activeManual ? "Use a pairing link" : "Enter host and code"}
              variant="ghost"
              disabled={busy}
              onPress={() => {
                clearLink();
                setScan(false);
                setManual(!activeManual);
              }}
            />
          </View>
          {origin ? (
            <View style={styles.group}>
              <Surface>
                <Copy>Check that this address matches your machine.</Copy>
                <CodeBlock inset>{origin}</CodeBlock>
              </Surface>
              <Field
                label="Device name"
                value={deviceName}
                autoCorrect={false}
                editable={!busy}
                onChangeText={setDeviceName}
              />
              <Copy kind="note">Use a name you’ll recognize in the list of paired devices.</Copy>
              <Button
                variant="primary"
                title={busy ? "Pairing…" : "Pair"}
                loading={busy}
                disabled={!deviceName.trim()}
                fullWidth
                onPress={pair}
              />
            </View>
          ) : filled ? (
            <Notice text="Check the host and code, or scan the QR code again." />
          ) : null}
          {previous && (
            <View style={styles.group}>
              <Notice text="This machine has a different address. Check the change on your machine. Its previously trusted address is shown below." />
              <CodeBlock>{previous.origin}</CodeBlock>
              <Copy>
                To change the address, forget the machine here or in Settings. Then pair with a
                fresh code.
              </Copy>
              <Button
                title="Forget machine"
                variant="destructive"
                icon="trash"
                disabled={busy}
                onPress={() => forget(previous)}
              />
            </View>
          )}
          <Notice text={error} />
        </>
      )}
    </Page>
  );
}

export function Settings({ navigation }: Screen<"Settings">) {
  const {
    client,
    select,
    machine,
    appearance,
    setAppearance,
    streamHaptics,
    setStreamHaptics,
    returnSends,
    setReturnSends,
  } = useSession();
  const machines = client.list();
  const current = machine?.getState().registration.id;
  const { run, busy, error } = useAction();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync Done header button and lock modal swipe-dismiss while forgetting a machine
  useLayoutEffect(() => {
    navigation.setOptions({
      gestureEnabled: !busy,
      headerRight: () => (
        <Button
          title="Done"
          variant="ghost"
          size="compact"
          disabled={busy}
          onPress={() => navigation.goBack()}
        />
      ),
    });
  }, [navigation, busy]);

  const forget = useForget(run);
  return (
    <Page>
      <ListSection title={machines.length > 1 ? "Switch machine" : "Machine"}>
        {machines.map((m) => (
          <SwipeableRow
            key={m.id}
            disabled={busy}
            actions={[
              {
                id: "forget",
                label: "Forget",
                icon: "trash",
                tone: "danger",
                onPress: () => forget(m),
              },
            ]}
          >
            <ListRow
              title={m.name}
              subtitle={m.origin}
              disabled={busy}
              selected={current === m.id}
              onPress={() => select(m.id)}
            />
          </SwipeableRow>
        ))}
        <ListRow
          key="pair-machine"
          title="Pair a machine"
          leading={<SFSymbol name="plus.circle" size={18} tone="accent" />}
          chevron
          disabled={busy}
          onPress={() => openPair(navigation)}
        />
      </ListSection>
      <Notice text={error} />

      <View style={styles.group}>
        <SectionHeader title="Appearance" />
        <SegmentedControl
          options={APPEARANCE_SEGMENTS}
          value={appearance}
          onChange={setAppearance}
        />
      </View>

      <ListSection title="Haptics">
        <ListSwitchRow
          title="Streaming replies"
          subtitle="Feel light taps as a reply arrives."
          value={streamHaptics}
          onChange={setStreamHaptics}
        />
      </ListSection>

      <ListSection
        title="Hardware keyboard"
        footer="Command-Return always sends. Shift-Return always starts a new line."
      >
        <ListSwitchRow
          title="Return sends"
          subtitle="Otherwise Return starts a new line."
          value={returnSends}
          onChange={setReturnSends}
        />
      </ListSection>

      {machines.length > 0 && (
        <ListSection
          title="Remove access on this device"
          footer="To revoke access completely, also remove this device on the CrowbarOS machine."
        >
          {machines.map((m) => (
            <ListRow
              key={`forget-${m.id}`}
              title={machines.length > 1 ? `Forget ${m.name}` : "Forget machine"}
              leading={<SFSymbol name="trash" size={16} tone="danger" />}
              tone="destructive"
              disabled={busy}
              onPress={() => forget(m)}
            />
          ))}
        </ListSection>
      )}
    </Page>
  );
}
