import {
  execFileSync,
  spawn,
  spawnSync,
  type ChildProcess,
} from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { previewSpec, scenes } from "../apps/mobile/src/preview/scenes";

const { values, positionals } = parseArgs({
  options: {
    device: { type: "string" },
    port: { type: "string", default: "8081" },
    help: { type: "boolean", short: "h" },
  },
  allowPositionals: true,
});
const [command = "start", scene, theme = "light"] = positionals;
const port = Number(values.port);
const base = "http://127.0.0.1:" + port;
const mobile = resolve("apps/mobile");
const config = (key: string) =>
  spawnSync("git", ["config", "--get", "crowbar." + key], {
    encoding: "utf8",
  }).stdout?.trim();
const host = process.env.CROWBAR_IOS_HOST ?? config("iosHost");
const device =
  values.device ?? process.env.CROWBAR_IOS_DEVICE ?? config("iosDevice");
const ssh = [
  "-T",
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ControlPath=none",
];
const usage = `pnpm ios:preview [start|serve|open|url|show SCENE [light|dark|paper]] [--device NAME] [--port NUMBER]

start   Run Metro, forward it to the Mac, and open Crowbar Dev.
serve   Run Metro and the tunnel. Print the link for an agent to open.
open    Connect another simulator to this preview.
url     Print this worktree's active development link.
show    Reset the running sample to a scene and theme.

Scenes: ${scenes.join(", ")}`;

function simctl(...args: string[]) {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const cmd = ["simctl", ...args];
  const stdio = ["ignore", "ignore", "inherit"] as const;
  if (host)
    execFileSync(
      "ssh",
      [...ssh, "--", host, "xcrun " + cmd.map(quote).join(" ")],
      { stdio: [...stdio], timeout: 120000 },
    );
  else execFileSync("xcrun", cmd, { stdio: [...stdio], timeout: 120000 });
}

function open(url: string) {
  if (!device)
    throw new Error(
      "Choose an iPhone simulator with --device or git config crowbar.iosDevice.",
    );
  simctl("bootstatus", device, "-b");
  simctl("openurl", device, url);
  console.log("Sent preview link to " + device + ".");
}

async function devLink() {
  const status = await fetch(base + "/status", {
    signal: AbortSignal.timeout(2500),
  });
  if (
    status.headers.get("x-react-native-project-root") !== mobile ||
    (await status.text()) !== "packager-status:running"
  )
    throw new Error(
      "Metro on this port belongs to a different project or worktree.",
    );
  const [manifest, response] = await Promise.all([
    fetch(base, {
      headers: { "expo-platform": "ios", accept: "application/expo+json" },
      signal: AbortSignal.timeout(8000),
    }),
    fetch(base + "/_expo/open?platform=ios&runtime=custom", {
      signal: AbortSignal.timeout(5000),
    }),
  ]);
  if ((await manifest.json()).extra?.expoClient?.extra?.crowbarPreview !== true)
    throw new Error(
      "Metro is running without the sample desktop. Use pnpm ios:preview on a free --port.",
    );
  const link = new URL((await response.json()).url);
  if (
    link.protocol !== "crowbar-dev:" ||
    link.searchParams.get("__expo_url") !== base
  )
    throw new Error(
      "Expected a loopback Crowbar Dev server. Start pnpm ios:preview serve.",
    );
  link.searchParams.set("__expo_disable_fab", "1");
  link.searchParams.set("__expo_disable_auto_launch", "1");
  link.searchParams.set("__expo_disable_onboarding", "1");
  return link.toString();
}

async function runningLink() {
  try {
    return await devLink();
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError)
      throw new Error(
        `No Crowbar preview responded on port ${port}. Start pnpm ios:preview serve or check --port.`,
      );
    throw error;
  }
}

async function serve() {
  const available = await new Promise<boolean>((resolve, reject) => {
    const check = createServer();
    check.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    check.listen(port, "127.0.0.1", () => check.close(() => resolve(true)));
  });
  if (!available) {
    if (command === "start") {
      const link = await runningLink();
      console.log("Using the active preview for this worktree.");
      return open(link);
    }
    throw new Error(
      `Port ${port} is busy. Use url for a running preview or --port for a separate worktree.`,
    );
  }
  const children = new Set<ChildProcess>();
  const controller = new AbortController();
  const { signal } = controller;
  function stop(reason?: Error) {
    if (signal.aborted) return;
    controller.abort(reason);
    for (const child of children) child.kill();
  }
  function watch(child: ChildProcess, tool: string) {
    children.add(child);
    child.once("error", stop);
    child.once("exit", () => {
      children.delete(child);
      stop(
        new Error(
          tool + " stopped. Check the output above and try a free --port.",
        ),
      );
    });
  }
  for (const name of ["SIGINT", "SIGHUP", "SIGTERM"])
    process.once(name, () => stop());

  try {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      APP_VARIANT: "development",
      EXPO_PUBLIC_CROWBAR_PREVIEW: "1",
      EXPO_NO_TELEMETRY: "1",
      EXPO_OFFLINE: "1",
    };
    delete env.CI;
    delete env.NO_COLOR;
    const expo = createRequire(resolve(mobile, "package.json")).resolve(
      "expo/bin/cli",
    );
    watch(
      spawn(
        process.execPath,
        [
          expo,
          "start",
          "--dev-client",
          "--localhost",
          "--port",
          String(port),
          "--scheme",
          "crowbar-dev",
        ],
        { cwd: mobile, env, stdio: ["ignore", "inherit", "inherit"] },
      ),
      "Metro",
    );
    const deadline = Date.now() + 45000;
    let link;
    while (!link) {
      signal.throwIfAborted();
      try {
        link = await devLink();
      } catch (error) {
        if (!(error instanceof TypeError) || Date.now() >= deadline)
          throw error;
        await delay(150, undefined, { signal });
      }
    }
    if (host) {
      const forward = spawn(
        "ssh",
        [
          ...ssh,
          "-o",
          "ExitOnForwardFailure=yes",
          "-o",
          "ServerAliveInterval=15",
          "-R",
          `127.0.0.1:${port}:127.0.0.1:${port}`,
          "--",
          host,
          `curl -fsS --max-time 8 '${base}/status' | grep -qx packager-status:running && echo ready && cat >/dev/null`,
        ],
        { stdio: ["pipe", "pipe", "inherit"] },
      );
      watch(forward, "SSH forward");
      let ready = false;
      for await (const line of forward.stdout) {
        if (line.toString().trim() === "ready") {
          ready = true;
          break;
        }
      }
      if (!ready || forward.exitCode !== null)
        throw new Error("Could not reach Metro from the Mac.");
    }
    signal.throwIfAborted();
    console.log("\nCrowbar Dev is ready. Stop with Ctrl+C.\n" + link);
    if (command === "start") open(link);
    if (!signal.aborted)
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    signal.throwIfAborted();
  } catch (error) {
    if (!signal.aborted) throw error;
    if (signal.reason.name !== "AbortError") throw signal.reason;
  } finally {
    stop();
  }
}

async function main() {
  if (values.help) return console.log(usage);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("Use a port between 1024 and 65535.");
  if (command !== "url" && !host && process.platform !== "darwin")
    throw new Error(
      "Set git config crowbar.iosHost to the SSH alias of a Mac with Xcode.",
    );
  if (command === "show") {
    const link = "crowbar-dev://preview/" + scene + "/" + theme.toLowerCase();
    if (positionals.length > 3 || !previewSpec(link)) throw new Error(usage);
    await runningLink();
    return open(link);
  }
  if (scene !== undefined) throw new Error(usage);
  if (command === "url") return console.log(await runningLink());
  if (command === "open") return open(await runningLink());
  if (command === "serve" || command === "start") return serve();
  throw new Error(usage);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
