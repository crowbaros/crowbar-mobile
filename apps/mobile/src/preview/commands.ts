import type { Command, CommandKind } from "@crowbar/contracts";

function command(
  kind: CommandKind,
  name: string,
  description: string,
  hint: string | null = null,
): Command {
  return { kind, name, description, hint };
}

const longDescription =
  "Compares every departure in a timetable with the one before it and lists the trips that moved, the platforms that changed and the walks that no longer leave enough time, first by station and then by hour of the day, for all lines but the ferry.";

/** What each sample harness offers, by the harness's ID. */
export const sampleCommands: Record<string, readonly Command[]> = {
  codex: [
    command("compact", "compact", "Summarize the conversation to free up context"),
    command("context", "context", "150 of 500 tokens used"),
    command("limits", "limits", "60% of the 5-hour limit left"),
    command("speed", "fast", "Answer faster and use more of the limits", "on | off"),
    command("planning", "plan", "Plan the work before any change", "on | off"),
    command("skill", "release-notes", "Write notes for riders from the latest changes"),
    command("skill", "timetable-check", longDescription),
    command("skill", "walk-times", "Work out walks between platforms"),
  ],
  "claude-code": [
    command("compact", "compact", "Summarize the conversation to free up context"),
    command("slash", "agents", "Manage the agents this project defines"),
    command("slash", "clear", "Start over with an empty context"),
    command("slash", "cost", "Show what this conversation has used"),
    command("slash", "init", "Write a guide to this project"),
    command("slash", "memory", "Edit what is remembered between threads"),
    command("slash", "pr-comments", "Read the comments on a pull request", "[number]"),
    command("slash", "review", "Review the changes on a branch", "branch"),
    command("slash", "security-review", "Look for security problems in the pending changes"),
    command("slash", "status", "Show the account, model and tools"),
    command("slash", "timetable:import", "Import a timetable file", "<file> [season]"),
    command(
      "slash",
      "wayfinder-station-tools:check-every-platform-sign",
      "Check the signs against the station plan",
      "<station> [platform]",
    ),
    command("skill", "release-notes", "Write notes for riders from the latest changes"),
    command("skill", "station-photos", "Pick the clearest photo of a station"),
  ],
  opencode: [
    command("slash", "init", "Write a guide to this project"),
    command("slash", "review", "Review the changes on a branch", "branch"),
  ],
};
