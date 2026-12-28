import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { parsePairing } from "@crowbar/client-runtime";
import {
  Action,
  Copy,
  Field,
  Notice,
  Page,
  palettes,
  styles,
  type Appearance,
} from "../design/theme";
import { useAction, useSession } from "../layout/session";
import type { Screen } from "../router/routes";

export function Pair({ navigation }: Screen<"Pair">) {
  const { client, incoming, clearLink, select, machine } = useSession();
  const [permission, requestPermission] = useCameraPermissions();
  const [scan, setScan] = useState(false);
  const scanned = useRef(false);
  const [manual, setManual] = useState(false);
  const [link, setLink] = useState("");
  const [host, setHost] = useState("");
  const [code, setCode] = useState("");
  const { run, busy, error } = useAction();
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
  }, [navigation, busy]);
  useEffect(() => {
    if (incoming) {
      setScan(false);
      setManual(false);
      setLink(incoming);
      clearLink();
    }
  }, [incoming, clearLink]);
  const input = manual ? { host, code } : link;
  let origin = "";
  try {
    origin = parsePairing(input).origin;
  } catch {}
  const filled = manual ? host && code : link;
  function pair() {
    void run(async () => {
      const registration = await client.pair(input);
      setCode("");
      setLink("");
      select(registration.id);
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});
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
        <Copy kind="note">
          Use the code within five minutes. Both devices need Tailscale.
        </Copy>
      </View>
      {scan && permission?.granted ? (
        <>
          <CameraView
            style={{ width: "100%", aspectRatio: 1 }}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => {
              if (scanned.current) return;
              scanned.current = true;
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
                  scanned.current = false;
                  if (permission?.granted) setScan(true);
                  else
                    void requestPermission().then((result) =>
                      setScan(result.granted),
                    );
                }}
              />
            )}
            {manual ? (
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
                value={link}
                secureTextEntry
                textContentType="none"
                editable={!busy}
                autoCorrect={false}
                autoComplete="off"
                autoCapitalize="none"
                onChangeText={setLink}
              />
            )}
            <Action
              title={manual ? "Use a pairing link" : "Enter host and code"}
              disabled={busy}
              onPress={() => setManual(!manual)}
            />
          </View>
          {origin ? (
            <View style={styles.group}>
              <Copy>Check that this address matches your machine.</Copy>
              <Copy kind="code">{origin}</Copy>
              <Action
                primary
                title={busy ? "Pairing…" : "Pair"}
                disabled={busy}
                onPress={pair}
              />
            </View>
          ) : filled ? (
            <Notice text="Check the host and code, or scan the QR code again." />
          ) : null}
          <Notice text={error} />
        </>
      )}
      {machine && (
        <Action
          title="Cancel"
          disabled={busy}
          onPress={() => navigation.goBack()}
        />
      )}
    </Page>
  );
}

export function Settings({ navigation }: Screen<"Settings">) {
  const { client, select, machine, appearance, setAppearance } = useSession();
  const machines = client.list();
  return (
    <Page>
      <View style={styles.group}>
        <Copy kind="label">
          {machines.length > 1 ? "Switch machine" : "Machine"}
        </Copy>
        {machines.map((m) => (
          <Action
            key={m.id}
            title={m.name}
            selected={machine?.getState().registration.id === m.id}
            onPress={() => select(m.id)}
          >
            <Copy kind="note">{m.origin}</Copy>
          </Action>
        ))}
        <Action
          title="Pair a machine"
          onPress={() => navigation.navigate("Pair")}
        />
      </View>
      <View style={styles.group}>
        <Copy kind="label">Appearance</Copy>
        {(Object.keys(palettes) as Appearance[]).map((name) => (
          <Action
            key={name}
            title={name}
            selected={appearance === name}
            onPress={() => setAppearance(name)}
          />
        ))}
      </View>
      <Action title="Done" onPress={() => navigation.goBack()} />
    </Page>
  );
}
