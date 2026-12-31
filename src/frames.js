// What scripts draw continuously (the particles and the analog clock's second
// dot) is drawn from one timer and frame, so that it lands in the same frames:
// showing a frame costs more than what is drawn in it.

const drawers = new Set();
let timer = 0;
let frame = 0;

function rest() {
  window.clearTimeout(timer);
  if (frame) window.cancelAnimationFrame(frame);
  timer = 0;
  frame = 0;
}

// A timer and then a frame: frames asked for one after another would wake the
// page at the monitor's rate.
function requestFrame() {
  // Nothing is drawn in a hidden tab. Firefox would still give it a frame a
  // second.
  if (document.hidden) return;
  frame = window.requestAnimationFrame((time) => {
    frame = 0;
    for (const drawer of drawers) drawer.draw(time);
    if (!drawers.size) return;
    // As often as the most eager of them wants.
    const pause = Math.min(
      ...[...drawers].map((drawer) => drawer.every(time)),
    );
    timer = window.setTimeout(() => {
      timer = 0;
      requestFrame();
    }, pause - 5);
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) rest();
  else if (drawers.size && !frame && !timer) requestFrame();
});

// `drawer` has draw(time), and every(time): the most milliseconds it wants
// between two draws.
export function startDrawing(drawer) {
  if (drawers.has(drawer)) return;
  drawers.add(drawer);
  if (frame) return;
  window.clearTimeout(timer);
  timer = 0;
  requestFrame();
}

export function stopDrawing(drawer) {
  if (drawers.delete(drawer) && !drawers.size) rest();
}
// [src/frames.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
