// Reads and answers the dialogs that showCustomModal() adds to the fake DOM.

export function modals(document) {
  const dialogs = document.body.children.filter((element) =>
    element.classList.contains("ydd-custom-modal-overlay")
  );
  return dialogs.map((overlay) => {
    const [box] = overlay.children;
    const [, text] = box.children;
    const buttons = box.children.at(-1).children;
    return {
      message: text.textContent,
      buttons: buttons.map((button) => button.textContent),
      click(label = "OK") {
        const button = buttons.find((item) => item.textContent === label);
        if (!button) throw new Error(`No "${label}" button in the dialog.`);
        if (button.onclick) button.onclick();
        else button.click();
      },
    };
  });
}

// Waits until a dialog whose message matches has appeared.
export async function waitForModal(document, pattern) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = modals(document).find((modal) => pattern.test(modal.message));
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const shown = modals(document).map((modal) => modal.message).join(" | ");
  throw new Error(`No dialog matched ${pattern}. Shown: ${shown || "none"}`);
}

// The dialog's answer arrives after its closing animation.
export const closed = () => new Promise((resolve) => setTimeout(resolve, 350));
// [tests/helpers/modals.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
