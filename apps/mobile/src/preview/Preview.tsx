import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { openDatabaseSync } from "expo-sqlite";
import { Workspace } from "../router/App";
import { cacheFor } from "../native/cache";
import { Catalog } from "./Catalog";
import { sampleClient } from "./host";
import { previewQuery, previewRoutes, previewSpec, type PreviewSpec } from "./scenes";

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
  const { scene, appearance, held } = selection.spec;
  const marker = `crowbar-preview:${scene}:${appearance.toLowerCase()}${held ? ":held" : ""}`;
  return (
    <View style={{ flex: 1 }} testID={marker}>
      {scene === "catalog" ? (
        <Catalog key={selection.revision} initialAppearance={appearance} />
      ) : (
        <Sample key={selection.revision} {...selection.spec} />
      )}
    </View>
  );
}

function Sample({ scene, appearance, held }: PreviewSpec) {
  const [session] = useState(() => {
    const db = openDatabaseSync(":memory:", { useNewConnection: true });
    const client = sampleClient(cacheFor(db), scene, held);
    const [registration] = client.list();
    if (registration) client.machine(registration.id).search.ask(previewQuery(scene), null);
    return { db, client };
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
      initialQuery={previewQuery(scene)}
    />
  );
}
