import { useState } from "react";
import { View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { ThemeContext, palettes, type Appearance } from "../design/tokens";
import {
  Action,
  CodeBlock,
  Copy,
  Field,
  InlineText,
  Notice,
  Page,
  Surface,
  styles,
} from "../components/ui";

export function Catalog({ initialAppearance }: { initialAppearance: Appearance }) {
  const [appearance, setAppearance] = useState<Appearance>(initialAppearance);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("Sample multiline draft");
  const [secret, setSecret] = useState("");
  const tokens = palettes[appearance];
  const dark = appearance === "Dark";

  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={tokens}>
        <StatusBar style={dark ? "light" : "dark"} />
        <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: tokens.bg.canvas }}>
          <Page>
            <View style={styles.group}>
              <Copy kind="title" accessibilityRole="header">
                Component catalog
              </Copy>
              <Copy kind="note">
                Preview every design-system primitive across states and Light / Dark themes.
              </Copy>
              <View style={styles.row}>
                <Action
                  title="Light"
                  selected={appearance === "Light"}
                  onPress={() => setAppearance("Light")}
                />
                <Action
                  title="Dark"
                  selected={appearance === "Dark"}
                  onPress={() => setAppearance("Dark")}
                />
              </View>
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Typography
              </Copy>
              <Copy kind="body">
                Body prose with <InlineText bold>bold</InlineText>,{" "}
                <InlineText italic>italic</InlineText>, and{" "}
                <InlineText code>inline_code()</InlineText>.
              </Copy>
              <Copy kind="label" tone="agent">
                Agent label
              </Copy>
              <Copy kind="note">Secondary note copy</Copy>
              <CodeBlock>{"const cursor = { epoch: 'a'.repeat(32), sequence: '42' };"}</CodeBlock>
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Surface and actions
              </Copy>
              <Surface>
                <Copy kind="label">Quiet surface</Copy>
                <Copy>Grouped content sits on a calm surface without nested borders.</Copy>
              </Surface>
              <View style={styles.row}>
                <Action title="Primary action" primary onPress={() => {}} />
                <Action title="Secondary" onPress={() => {}} />
                <Action title="Selected" selected onPress={() => {}} />
                <Action title="Disabled" disabled onPress={() => {}} />
              </View>
              <Action
                title="Disclosure row"
                expanded={expanded}
                onPress={() => setExpanded(!expanded)}
              />
              {expanded && (
                <Copy kind="code">Expanded detail payload visible for visual inspection.</Copy>
              )}
            </View>

            <View style={styles.group}>
              <Copy kind="label" accessibilityRole="header">
                Inputs and notices
              </Copy>
              <Field label="Reply" multiline value={draft} onChangeText={setDraft} />
              <Field
                label="Masked input"
                secureTextEntry
                value={secret}
                placeholder="Dummy token only"
                onChangeText={setSecret}
              />
              <Notice text="Sample alert notice explaining what happened and how to recover." />
            </View>
          </Page>
        </SafeAreaView>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}
