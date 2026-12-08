// Drives the hero phone animation and the scroll reveals.
(() => {
  const demo = document.getElementById("demo");
  const caption = document.getElementById("caption");
  const dots = document.getElementById("dots");
  const tap = demo && demo.querySelector(".tap");
  const pct = demo && demo.querySelector(".dl-pct");

  // [caption, duration ms, tap target selector or null]
  const steps = [
    ["Open any page in Safari", 1600, null],
    ["Tap the page menu", 1200, ".page-menu"],
    ["Choose Downly", 1400, ".mi.downly"],
    ["Downly finds the media", 1500, null],
    ["Pick format and quality", 1400, ".quality"],
    ["It downloads in the background", 2500, null],
    ["You get a notification", 1700, null],
    ["Saved to your Library", 2400, null],
  ];

  if (demo) {
    steps.forEach(() => dots.appendChild(document.createElement("i")));
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let i = 0, pctTimer;

    const moveTap = (sel) => {
      if (!sel) { tap.style.opacity = 0; return; }
      const target = demo.querySelector(sel);
      const screen = demo.querySelector(".screen").getBoundingClientRect();
      const r = target.getBoundingClientRect();
      tap.style.left = (r.left - screen.left + r.width / 2 - 17) + "px";
      tap.style.top = (r.top - screen.top + r.height / 2 - 17) + "px";
      tap.style.opacity = 1;
      tap.style.transform = "scale(1)";
      setTimeout(() => { tap.classList.remove("press"); void tap.offsetWidth; tap.classList.add("press"); }, 450);
    };

    const show = (n) => {
      const [text, , target] = steps[n];
      demo.dataset.step = n;
      caption.style.opacity = 0;
      setTimeout(() => { caption.textContent = text; caption.style.opacity = 1; }, 180);
      [...dots.children].forEach((d, k) => d.classList.toggle("on", k === n));
      // target positions are only correct once the element is visible
      setTimeout(() => moveTap(target), 250);
      clearInterval(pctTimer);
      if (n === 5) {
        let p = 0;
        pct.textContent = "0%";
        pctTimer = setInterval(() => { p = Math.min(100, p + 4); pct.textContent = p + "%"; if (p >= 100) clearInterval(pctTimer); }, 85);
      }
    };

    const loop = () => {
      show(i);
      setTimeout(() => { i = (i + 1) % steps.length; loop(); }, steps[i][1]);
    };
    if (reduce) show(3); else loop();
  }

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }, { threshold: 0.15 });
  document.querySelectorAll(".reveal").forEach((el, k) => {
    el.style.transitionDelay = (k % 3) * 90 + "ms";
    io.observe(el);
  });
})();
