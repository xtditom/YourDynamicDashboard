// Runs the suite and tells expected failures (known application bugs, tests
// named [BUG-nn]) apart from everything else. Exit code 0 means: every other
// test passed, and every [BUG-nn] test failed on its assertion.

import { readdirSync } from "node:fs";
import { run } from "node:test";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL(".", import.meta.url));
const files = readdirSync(directory)
  .filter((name) => name.endsWith(".test.js"))
  .map((name) => directory + name);

const passed = [];
const expected = [];
const problems = [];

for await (const { type, data } of run({ files })) {
  if (type !== "test:pass" && type !== "test:fail") continue;
  if (data.details?.type === "suite") continue;
  const { name } = data;
  const isBug = /^\[BUG-\d+\]/.test(name);

  if (data.skip !== undefined || data.todo !== undefined) {
    problems.push(`${name}\n      skipped or marked todo`);
  } else if (type === "test:pass") {
    if (isBug) {
      problems.push(`${name}\n      now passes: remove its [BUG-nn] prefix`);
    } else {
      passed.push(name);
    }
  } else {
    const error = data.details.error?.cause ?? data.details.error;
    if (isBug && error?.code === "ERR_ASSERTION") {
      expected.push(name);
    } else {
      problems.push(`${name}\n      ${error?.stack ?? error?.message ?? error}`);
    }
  }
}

const list = (title, items) => {
  console.log(`\n${title}: ${items.length}`);
  items.forEach((item) => console.log(`  - ${item}`));
};

list("Passed", passed);
list("Expected failures (known application bugs, not fixed)", expected.sort());
list("Unexpected results (test infrastructure or regression)", problems);

process.exitCode = problems.length || passed.length + expected.length === 0
  ? 1
  : 0;
// [tests/check.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
