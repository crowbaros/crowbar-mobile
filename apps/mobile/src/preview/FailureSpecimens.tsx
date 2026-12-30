import { View } from "react-native";
import { Button, Copy, FailureCard, OutputText, OutputWell, styles } from "../components/ui";

const nothing = () => {};
const summary = "Not answered. Codex needs you to sign in.";
const signIn = "On your desktop, open this thread in Lever and choose Sign in.";

export function FailureSpecimens() {
  return (
    <View style={styles.group}>
      <Copy kind="label" accessibilityRole="header">
        Failure cards
      </Copy>
      <FailureCard
        tone="error"
        summary={summary}
        notes={[`${signIn} Then retry here.`, "Not sent. The disk is full."]}
        actions={
          <>
            <Button title="Retry" size="compact" onPress={nothing} />
            <Button title="Choose model" size="compact" onPress={nothing} />
          </>
        }
        details={{
          open: true,
          onToggle: nothing,
          content: (
            <OutputWell>
              <OutputText>{"401 Unauthorized\n    at request (client.js:214:11)"}</OutputText>
            </OutputWell>
          ),
        }}
      />
      <FailureCard
        tone="warn"
        summary="Not finished. It was interrupted."
        notes={[]}
        actions={
          <>
            <Button title="Retrying…" size="compact" loading onPress={nothing} />
            <Button title="Choose model" size="compact" onPress={nothing} />
          </>
        }
      />
      <FailureCard
        tone="error"
        summary="The Agent could not complete this turn."
        notes={["Choose access before retrying."]}
        actions={
          <>
            <Button title="Retry" size="compact" disabled onPress={nothing} />
            <Button title="Choose model" size="compact" disabled onPress={nothing} />
          </>
        }
      />
      <FailureCard tone="error" summary={summary} notes={[signIn]} />
    </View>
  );
}
