// A failed precondition means the test itself is broken. It throws a plain Error,
// so `npm run check` never mistakes it for the application bug being tested.
export function precondition(condition, message) {
  if (!condition) throw new Error(`Test precondition failed: ${message}`);
}
