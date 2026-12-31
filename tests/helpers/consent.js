// The browser suites test features, not consent: their copy of the extension
// starts with every consent category allowed and the voice notice accepted, so
// that no card covers the dashboard and requests are made as the checks expect.
// Consent itself is tested without this (tests/consent.test.js).

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const ANSWERS = JSON.stringify({
  location: true,
  icons: true,
  suggestions: true,
  voice: true,
});

// Call before the manifest of the copy is written, and pass it in.
export async function allowAll(directory, manifest) {
  // Firefox keeps the three answers itself: the copy requires the permissions,
  // which a temporary add-on is given when it is installed.
  const data = manifest.browser_specific_settings?.gecko
    ?.data_collection_permissions;
  if (data?.optional) {
    data.required = data.optional;
    delete data.optional;
  }
  // The other answers are in storage, which the checks clear as they go. This
  // puts them back, before the page's modules run, and never replaces one.
  await writeFile(
    join(directory, "test-consent.js"),
    `if (!localStorage.getItem("dataConsent")) {
       localStorage.setItem("dataConsent", ${JSON.stringify(ANSWERS)});
     }`,
  );
  const page = join(directory, "index.html");
  const html = await readFile(page, "utf8");
  await writeFile(
    page,
    html.replace("<head>", '<head><script src="test-consent.js"></script>'),
  );
}
// [tests/helpers/consent.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
