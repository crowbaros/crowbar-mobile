import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** For ages in minutes. Moves on once a minute while the app is in front, and as it comes back. */
export function useNow() {
  const [nowMs, setNowMs] = useState(() => Date.now());

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- refresh relative activity clock periodically while active and on foreground return
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    function start() {
      if (timer !== null) return;
      timer = setInterval(() => setNowMs(Date.now()), 60_000);
    }
    function stop() {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    }
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setNowMs(Date.now());
        start();
      } else {
        stop();
      }
    });
    return () => {
      stop();
      sub.remove();
    };
  }, []);
  return nowMs;
}
