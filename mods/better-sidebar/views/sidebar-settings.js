// Defaults both sidebar views merge against, so a key in mod.json is never "not a setting"
// in one view and accepted in the other. Herdr reloads the mod when mod.json is saved.
import { checking } from "herdr";
import { duration, loadSettings } from "../settings.js";
import { DEFAULT_SLEEP_AFTER, DEFAULT_SLEEP_AFTER_MS } from "./agent-sleep.js";

export const DEFAULT_SETTINGS = {
  git: { retry_after: "15s" },
  pull_request_status: true,
  live_ports: false,
  agents: { sleep_after: DEFAULT_SLEEP_AFTER },
};

let reported = false;

// One warning for the whole mod. `herdr-app check` loads init for real; stay quiet there.
export async function loadSidebarSettings() {
  const result = await loadSettings("better-sidebar", DEFAULT_SETTINGS);
  if (!reported && !checking()) {
    reported = true;
    for (const problem of result.problems) console.warn(`better-sidebar mod.json settings: ${problem}`);
  }
  return result;
}

export function sleepAfterFrom(settings) {
  return duration(settings?.agents?.sleep_after, DEFAULT_SLEEP_AFTER_MS);
}
