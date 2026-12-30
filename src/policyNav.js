// Marks, in the privacy policy's contents list, the section being read. The page
// works without this script; only the mark is missing. A classic script, not a
// module, so that a copy of the page opened from a folder runs it too.
(() => {
  const root = document.documentElement;
  const list = document.querySelector(".contents");
  const links = [...list.querySelectorAll('a[href^="#"]')];
  const sections = links.map((link) =>
    document.getElementById(link.hash.slice(1))
  );
  // Where a link or the address last pointed, until the reader moves on.
  let jumpedTo = null;
  let arrived = false;
  let current = null;
  let queued = false;

  const maxScroll = () => root.scrollHeight - root.clientHeight;

  // Where the browser stops after a jump to `element`.
  const stopFor = (element) => {
    const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    const top = element.getBoundingClientRect().top + window.scrollY - margin;
    return Math.min(Math.max(top, 0), maxScroll());
  };

  // The last section to have passed the reading line. Near the end of the page
  // the line moves down, so that the short sections there each get their turn.
  const atLine = () => {
    const height = root.clientHeight;
    const line = Math.max(
      Math.min(height / 4, 160),
      height - (maxScroll() - window.scrollY),
    );
    return sections.findLast((section) =>
      section.getBoundingClientRect().top <= line
    ) ?? sections[0];
  };

  // A section near the end cannot reach the top of the window, so what was
  // asked for wins while the page is still where the jump left it.
  const reading = () => {
    if (jumpedTo) {
      if (Math.abs(window.scrollY - stopFor(jumpedTo)) <= 4) {
        arrived = true;
        return jumpedTo.closest("section");
      }
      if (arrived) jumpedTo = null;
    }
    return atLine();
  };

  // In a short window the list scrolls by itself; keep the mark in sight.
  const reveal = (link) => {
    const box = list.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.top < box.top) list.scrollTop -= box.top - item.top;
    else if (item.bottom > box.bottom) {
      list.scrollTop += item.bottom - box.bottom;
    }
  };

  const mark = () => {
    queued = false;
    const section = reading();
    if (section === current) return;
    current = section;
    links.forEach((link, index) => {
      if (sections[index] === section) {
        link.setAttribute("aria-current", "location");
        reveal(link);
      } else {
        link.removeAttribute("aria-current");
      }
    });
  };

  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(mark);
  };

  const jump = (hash) => {
    const target = document.getElementById(hash.slice(1));
    jumpedTo = target?.closest("section") ? target : null;
    arrived = false;
    schedule();
  };

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("load", schedule);
  window.addEventListener("hashchange", () => jump(location.hash));
  // A link to the address already shown changes no hash.
  document.addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (link) jump(link.hash);
  });
  jump(location.hash);
})();

// [src/policyNav.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
