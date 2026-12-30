import { parseArgs } from "node:util";
import {
  createAgentDeviceDriver,
  NotThePreviewError,
  scenarios,
} from "./ios-scenarios/scenarios.ts";

const usage = `pnpm ios:scenarios [--list] [--case <id>] [--agent-device <bin>] -- <agent-device target args...>

Runs deterministic multi-step iOS Simulator scenarios against the in-memory sample desktop.`;

function splitDashDash(argv: string[]): { own: string[]; forwarded: string[] } {
  const sep = argv.indexOf("--");
  if (sep === -1) return { own: argv, forwarded: [] };
  return { own: argv.slice(0, sep), forwarded: argv.slice(sep + 1) };
}

function main() {
  const { own, forwarded } = splitDashDash(process.argv.slice(2));
  const { values } = parseArgs({
    args: own,
    options: {
      list: { type: "boolean", default: false },
      case: { type: "string" },
      "agent-device": { type: "string", default: "agent-device" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(usage);
    return;
  }

  if (values.list) {
    for (const s of scenarios) {
      console.log(`${s.id}\t${s.summary}`);
    }
    return;
  }

  const selected = values.case ? scenarios.filter((s) => s.id === values.case) : [...scenarios];

  if (selected.length === 0) {
    throw new Error(
      `Unknown scenario "${values.case}". Available: ${scenarios.map((s) => s.id).join(", ")}`,
    );
  }

  const driver = createAgentDeviceDriver(values["agent-device"]!, forwarded);
  let failures = 0;
  // What ran before this is not known.
  let afterFailure = true;

  for (const scenario of selected) {
    try {
      const unclean = afterFailure;
      afterFailure = true;
      driver.startClean(unclean);
      scenario.run(driver);
      afterFailure = false;
      console.log(`PASS ${scenario.id} — ${scenario.summary}`);
    } catch (error) {
      if (error instanceof NotThePreviewError) throw error;
      failures++;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`FAIL ${scenario.id} — ${message}`);
    }
  }

  if (failures > 0) {
    console.error(`${failures}/${selected.length} scenario(s) failed.`);
    process.exit(1);
  }
  console.log(`All ${selected.length} scenario(s) passed.`);
}

main();
