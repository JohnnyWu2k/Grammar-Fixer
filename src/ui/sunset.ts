// Draw in landscape coordinates so smaller surfaces retain the entire skyline.
const palettes = {
  amber: ["#504565", "#ef9474", "#ffdaa0", "#fff2b6", "#986779", "#654d69", "#3d3d54"],
  lilac: ["#343658", "#ab81b6", "#f2c3b6", "#ffe6ce", "#80749b", "#585476", "#393950"],
  teal: ["#304e65", "#80aba1", "#f3d0a1", "#fff1bf", "#738f91", "#4b7376", "#324e59"],
};
type Palette = keyof typeof palettes;

function paint(canvas: HTMLCanvasElement, colors: string[], time: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, colors[0]!);
  sky.addColorStop(.58, colors[1]!);
  sky.addColorStop(.78, colors[2]!);
  sky.addColorStop(1, colors[5]!);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const x = w * .76, y = h * (.48 + .13 * Math.sin(time / 42)), r = Math.min(h * .24, w * .15);
  const glow = ctx.createRadialGradient(x, y, r * .6, x, y, r * 2.6);
  glow.addColorStop(0, colors[3]! + "aa");
  glow.addColorStop(1, colors[3]! + "00");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = colors[3]!;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  for (let layer = 0; layer < 3; layer++) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= 180; i++) {
      const u = i / 180, phase = layer * 2;
      const ridge = Math.sin(u * 9 + phase) * .07 + Math.sin(u * 22 + phase) * .026 + Math.cos(u * 60 + phase) * .009;
      ctx.lineTo(u * w, h * (.56 + layer * .095 + ridge));
    }
    ctx.lineTo(w, h);
    ctx.fillStyle = colors[layer + 4]!;
    ctx.fill();
  }
  // Short pen strokes catch the light on the water.
  for (let i = 1; i <= 88; i++) {
    const depth = (i * .618034) % 1;
    const spread = Math.sin(i * 79.4) * (.045 + depth * .22);
    ctx.globalAlpha = (.17 + .30 * (1 + Math.sin(time * .85 + i))) * (1 - Math.abs(spread));
    ctx.fillStyle = colors[3]!;
    ctx.fillRect(x + w * spread + Math.sin(time * .35 + i) * w * .004,
      (.82 + depth * .18) * h, Math.max(2, w * (.002 + depth * .016)), Math.max(1, h * .003));
  }
  ctx.globalAlpha = 1;
}

export function mountSunset() {
  const canvases = [...document.querySelectorAll<HTMLCanvasElement>(".sunset-scene")];
  const select = document.querySelector<HTMLSelectElement>("#sunset-palette")!;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const visible = new Set<HTMLCanvasElement>();
  let palette: Palette = "amber";
  let timer = 0;
  try {
    const saved = localStorage.getItem("sunset-palette");
    if (saved && Object.hasOwn(palettes, saved)) palette = saved as Palette;
  } catch { /* Browser storage is optional. */ }
  select.value = palette;
  function render() {
    clearTimeout(timer);
    if (document.hidden || !visible.size) return;
    for (const canvas of visible) {
      const scale = Math.min(devicePixelRatio, 1.5);
      const w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
      if (!w || !h) continue;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      paint(canvas, palettes[palette], motion.matches ? 0 : performance.now() / 1000);
    }
    if (!motion.matches) timer = window.setTimeout(render, 80);
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const canvas = entry.target as HTMLCanvasElement;
      if (entry.isIntersecting) visible.add(canvas); else visible.delete(canvas);
    }
    render();
  });
  const resize = new ResizeObserver(render);
  for (const canvas of canvases) { observer.observe(canvas); resize.observe(canvas); }
  select.onchange = () => {
    palette = select.value as Palette;
    try { localStorage.setItem("sunset-palette", palette); } catch { /* Optional. */ }
    render();
  };
  motion.addEventListener("change", render);
  document.addEventListener("visibilitychange", render);
}
