import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { openDatabaseSync } from "expo-sqlite";
import { Workspace } from "../router/App";
import { cacheFor } from "../native/cache";
import { Catalog } from "./Catalog";
import { sampleClient } from "./host";
import { previewRoutes, previewSpec, type PreviewSpec } from "./scenes";

export function Preview() {
  const [selection, select] = useState<{ spec: PreviewSpec; revision: number }>({
    spec: { scene: "threads", appearance: "Light" },
    revision: 0,
  });
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe to simulator preview deep links from OS Linking
  useEffect(() => {
    let current = true;
    function open(url: string) {
      const spec = previewSpec(url);
      if (spec) select((old) => ({ spec, revision: old.revision + 1 }));
    }
    const listener = Linking.addEventListener("url", ({ url }) => {
      current = false;
      open(url);
    });
    void Linking.getInitialURL().then((url) => {
      if (url && current) open(url);
    });
    return () => {
      current = false;
      listener.remove();
    };
  }, []);
  const marker = `crowbar-preview:${selection.spec.scene}:${selection.spec.appearance.toLowerCase()}`;
  return (
    <View style={{ flex: 1 }} testID={marker}>
      {selection.spec.scene === "catalog" ? (
        <Catalog key={selection.revision} initialAppearance={selection.spec.appearance} />
      ) : (
        <Sample key={selection.revision} {...selection.spec} />
      )}
    </View>
  );
}

function Sample({ scene, appearance }: PreviewSpec) {
  const [session] = useState(() => {
    const db = openDatabaseSync(":memory:", { useNewConnection: true });
    return { db, client: sampleClient(cacheFor(db), scene) };
  });
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- stop sample machines and close in-memory SQLite handle on unmount
  useEffect(() => {
    return () => {
      for (const item of session.client.list()) {
        session.client.machine(item.id).stop();
      }
      session.db.closeSync();
    };
  }, [session]);
  return (
    <Workspace
      client={session.client}
      initialAppearance={appearance}
      initialState={{ routes: previewRoutes(scene) }}
    />
  );
}
