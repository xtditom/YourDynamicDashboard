// YDD's only background script. The browser wakes it when YDD is installed or
// updated; it notes an update for the next new tab to show, and does nothing
// else: no timers and no requests.
import { noteUpdate, versionToAnnounce } from "./updateNotice.js";

const api = globalThis.browser ?? globalThis.chrome;

api.runtime.onInstalled.addListener(async (details) => {
  try {
    // Needs no permission.
    const { installType } = await api.management.getSelf();
    const version = versionToAnnounce(
      details,
      api.runtime.getManifest().version,
      installType,
    );
    if (version) await noteUpdate(version);
  } catch (error) {
    console.warn("[YDD] Update notice:", error);
  }
});
// [src/background.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
