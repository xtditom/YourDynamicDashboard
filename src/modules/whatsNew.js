// The card that says YDD was updated. It stays until it is closed or its
// release notes are opened, never returns for that version, and only one tab
// shows it at a time.
import {
  dismissNotice,
  isNoticePending,
  releaseNotesUrl,
} from "../updateNotice.js";
import { openLink } from "../utils.js";

const LOCK = "ydd-whats-new";

const warn = (error) => console.warn("[YDD] Update notice:", error);

function button(label, className, onClick) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = label;
  element.addEventListener("click", onClick);
  return element;
}

function createCard(version, { openNotes, close }) {
  const card = document.createElement("div");
  card.className = "mini-settings-hint ydd-whats-new";
  card.setAttribute("role", "status");

  const closeButton = button("×", "ydd-notice-close", close);
  closeButton.setAttribute("aria-label", "Dismiss");
  const title = document.createElement("strong");
  title.textContent = `You're on YDD v${version}!`;
  const text = document.createElement("p");
  text.textContent =
    "Enjoy new features, better performance and improved privacy.";
  const notes = button(
    "See what's new",
    "ydd-button ydd-button--compact",
    openNotes,
  );

  card.append(closeButton, title, text, notes);
  return card;
}

// Shows the card in this tab if it is still pending and no other tab has it.
export function watchForUpdateNotice() {
  const version = (globalThis.browser ?? globalThis.chrome)?.runtime
    ?.getManifest?.().version;
  if (!version || !navigator.locks) return;

  // Set while this tab shows the card: takes it away, still pending, so that
  // another tab can have it.
  let release = null;

  // Resolves when this tab has let the card go.
  const show = () =>
    new Promise((resolve) => {
      const close = () => {
        release = null;
        card.remove();
        // The other tabs may look only once this is stored.
        void dismissNotice(version).catch(warn).finally(resolve);
      };
      const card = createCard(version, {
        close,
        openNotes: () => {
          openLink(releaseNotesUrl(version));
          close();
        },
      });
      release = () => {
        release = null;
        card.remove();
        resolve();
      };
      document.body.appendChild(card);
      window.requestAnimationFrame(() => card.classList.add("visible"));
    });

  // Set while this tab is in the queue for the card.
  let waiting = null;

  // One tab holds the lock and shows the card. Another one being looked at
  // waits in the queue: the card is its turn when the first lets go.
  const offer = () => {
    if (release || waiting || document.hidden) return;
    waiting = new AbortController();
    navigator.locks.request(LOCK, { signal: waiting.signal }, async () => {
      waiting = null;
      if (!(await isNoticePending(version))) return;
      if (!document.hidden) await show();
    }).catch((error) => {
      if (error.name !== "AbortError") warn(error);
    });
  };

  // A tab that is put away gives up the card, and its place in the queue.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return offer();
    waiting?.abort();
    waiting = null;
    release?.();
  });
  offer();
}
// [src/modules/whatsNew.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
