import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { openDatabaseSync } from "expo-sqlite";
import { Workspace } from "../router/App";
import { cacheFor } from "../native/cache";
import { sampleClient } from "./host";
import { previewRoutes, previewSpec, type PreviewSpec } from "./scenes";

export function Preview() {
  const [selection, select] = useState<{ spec: PreviewSpec; revision: number }>(
    {
      spec: { scene: "threads", appearance: "Light" },
      revision: 0,
    },
  );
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
  return <Sample key={selection.revision} {...selection.spec} />;
}

function Sample({ scene, appearance }: PreviewSpec) {
  const [client, setClient] = useState<ReturnType<typeof sampleClient>>();
  useEffect(() => {
    const db = openDatabaseSync(":memory:", { useNewConnection: true });
    const sample = sampleClient(cacheFor(db), scene);
    setClient(sample);
    return () => {
      for (const item of sample.list()) sample.machine(item.id).stop();
      db.closeSync();
    };
  }, [scene]);
  if (!client) return null;
  return (
    <Workspace
      client={client}
      initialAppearance={appearance}
      initialState={{ routes: previewRoutes(scene) }}
    />
  );
}
