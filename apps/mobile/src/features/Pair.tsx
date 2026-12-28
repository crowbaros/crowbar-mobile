import { useEffect, useRef, useState } from "react";
import { Alert, Linking, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { OriginChangedError, parsePairing } from "@crowbar/client-runtime";
import { appearanceOptions } from "../design/tokens";
import { Action, Copy, Field, Notice, Page, styles } from "../components/ui";
import { defaultDeviceName } from "../layout/platform";
import { useAction, useSession } from "../layout/session";
import { openPair } from "../router/navigation";
import type { Screen } from "../router/routes";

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

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- lock modal swipe-dismiss gesture while pairing is in flight
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
  }, [navigation, busy]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- clear incoming pairing grant whenever Pair dismisses (including native swipe-dismiss)
  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", clearLink);
    return () => {
      unsubscribe();
      clearLink();
    };
  }, [navigation, clearLink]);

  const activeLink = incoming || link;
  const activeManual = !incoming && manual;
  const activeScan = !incoming && scan;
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
        <Copy>On your CrowbarOS machine, run</Copy>
        <Copy kind="code" selectable>
          crowbar remote pair
        </Copy>
        <Copy kind="note">Use the code within five minutes. Both devices need Tailscale.</Copy>
      </View>
      {activeScan && permission?.granted ? (
        <>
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
          <Action title="Stop scanning" onPress={() => setScan(false)} />
        </>
      ) : (
        <>
          <View style={styles.group}>
            {permission && !permission.canAskAgain && !permission.granted ? (
              <Action
                title="Allow camera in Settings"
                onPress={() => void Linking.openSettings()}
              />
            ) : (
              <Action
                title="Scan QR code"
                disabled={busy}
                primary={!filled}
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
                <Field
                  label="Pairing code"
                  value={code}
                  editable={!busy}
                  secureTextEntry
                  textContentType="none"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  onChangeText={setCode}
                />
              </>
            ) : (
              <Field
                label="Pairing link"
                placeholder="Paste link"
                value={activeLink}
                secureTextEntry
                textContentType="none"
                editable={!busy}
                autoCorrect={false}
                autoComplete="off"
                autoCapitalize="none"
                onChangeText={(value) => {
                  clearLink();
                  setManual(false);
                  setScan(false);
                  setLink(value);
                }}
              />
            )}
            <Action
              title={activeManual ? "Use a pairing link" : "Enter host and code"}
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
              <Copy>Check that this address matches your machine.</Copy>
              <Copy kind="code">{origin}</Copy>
              <Field
                label="Device name"
                value={deviceName}
                autoCorrect={false}
                editable={!busy}
                onChangeText={setDeviceName}
              />
              <Copy kind="note">Use a name you’ll recognize in the list of paired devices.</Copy>
              <Action
                primary
                title={busy ? "Pairing…" : "Pair"}
                disabled={busy || !deviceName.trim()}
                onPress={pair}
              />
            </View>
          ) : filled ? (
            <Notice text="Check the host and code, or scan the QR code again." />
          ) : null}
          {previous && (
            <View style={styles.group}>
              <Notice text="This machine has a different address. Check the change on your machine. Its previously trusted address is shown below." />
              <Copy kind="code">{previous.origin}</Copy>
              <Copy>
                To change the address, forget the machine here or in Settings. Then pair with a
                fresh code.
              </Copy>
              <Action title="Forget machine" disabled={busy} onPress={() => forget(previous)} />
            </View>
          )}
          <Notice text={error} />
        </>
      )}
      {machine && (
        <Action
          title="Cancel"
          disabled={busy}
          onPress={() => {
            clearLink();
            navigation.goBack();
          }}
        />
      )}
    </Page>
  );
}

export function Settings({ navigation }: Screen<"Settings">) {
  const { client, select, machine, appearance, setAppearance } = useSession();
  const machines = client.list();
  const current = machine?.getState().registration.id;
  const { run, busy, error } = useAction();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- lock modal swipe-dismiss gesture while forgetting a machine
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
  }, [navigation, busy]);

  const forget = useForget(run);
  return (
    <Page>
      <View style={styles.group}>
        <Copy kind="label">{machines.length > 1 ? "Switch machine" : "Machine"}</Copy>
        {machines.map((m) => (
          <View key={m.id}>
            <Action
              title={m.name}
              disabled={busy}
              selected={current === m.id}
              onPress={() => select(m.id)}
            >
              <Copy kind="note">{m.origin}</Copy>
            </Action>
            <Action title="Forget machine" disabled={busy} onPress={() => forget(m)} />
          </View>
        ))}
        <Notice text={error} />
        <Action title="Pair a machine" disabled={busy} onPress={() => openPair(navigation)} />
      </View>
      <View style={styles.group}>
        <Copy kind="label">Appearance</Copy>
        {appearanceOptions.map((name) => (
          <Action
            key={name}
            title={name}
            selected={appearance === name}
            onPress={() => setAppearance(name)}
          />
        ))}
      </View>
      <Action title="Done" disabled={busy} onPress={() => navigation.goBack()} />
    </Page>
  );
}
