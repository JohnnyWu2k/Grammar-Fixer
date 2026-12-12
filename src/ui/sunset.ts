// Draw in landscape coordinates so smaller surfaces retain the entire skyline.
const palettes = {
  amber: ["#665572", "#db958e", "#f7c6a2", "#fff0cf", "#b18a96", "#826b83", "#504760"],
  lilac: ["#514b71", "#b58fb5", "#ecc0bf", "#ffead7", "#a087aa", "#746688", "#47465f"],
  teal: ["#425f74", "#92b4ab", "#edc9ab", "#fff1d4", "#8da0a1", "#627e86", "#3e5765"],
};
type Palette = keyof typeof palettes;

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  for (let row = -radius; row <= radius; row++) {
    const half = Math.floor(Math.sqrt(radius * radius - row * row));
    ctx.fillRect(x - half, y + row, 2 * half + 1, 1);
  }
}

function paint(canvas: HTMLCanvasElement, colors: string[], time: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  const [dusk, sunset, horizon, sunlight, far, middle, near] = colors;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, dusk!);
  sky.addColorStop(.40, sunset!);
  sky.addColorStop(.69, horizon!);
  sky.addColorStop(.82, far!);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const x = Math.round(w * .75);
  const y = Math.round(h * .45);
  const radius = Math.max(1, Math.round(Math.min(h * .17, w * .14)));
  const pulse = (1 + Math.sin(time * .65)) / 2;
  const glow = ctx.createRadialGradient(x, y, radius * .45, x, y, radius * 3.8);
  glow.addColorStop(0, sunlight! + "dd");
  glow.addColorStop(.38, horizon! + "76");
  glow.addColorStop(1, horizon! + "00");
  ctx.globalAlpha = .80 + .16 * pulse;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const sun = ctx.createLinearGradient(0, y - radius, 0, y + radius);
  sun.addColorStop(0, sunlight!);
  sun.addColorStop(.64, sunlight!);
  sun.addColorStop(1, horizon!);
  ctx.globalAlpha = 1;
  ctx.fillStyle = sun;
  disc(ctx, x, y, radius);

  // Thin cloud banks have warmer edges where they cross the halo.
  for (let i = 0; i < 19; i++) {
    const width = Math.max(4, Math.round(w * (.04 + (i % 5) * .026)));
    const drift = Math.sin(time * .11 + i) * 2;
    const left = Math.round(w * ((i * .618034 + .20) % 1) - width / 2 + drift);
    const top = Math.round(h * (.16 + ((i * .381966) % 1) * .45));
    ctx.globalAlpha = .12 + (i % 4) * .028;
    ctx.fillStyle = i % 3 === 0 ? dusk! : far!;
    ctx.fillRect(left + 3, top - 1, Math.round(width * .62), 1);
    ctx.fillRect(left, top, width, 1);
    ctx.fillStyle = sunlight!;
    ctx.fillRect(left + Math.round(width * .22), top + 1, Math.round(width * .70), 1);
  }

  ctx.globalAlpha = 1;
  const shore = Math.round(h * .80);
  const ridges = [far!, middle!, near!];
  for (const [layer, color] of ridges.entries()) {
    const haze = ctx.createLinearGradient(0, h * (.50 + layer * .06), 0, shore);
    haze.addColorStop(0, color);
    haze.addColorStop(1, (layer === 0 ? horizon : ridges[layer - 1])!);
    const phase = layer * 2;
    for (let column = 0; column < w; column++) {
      const u = column / w;
      const ridge = Math.sin(u * 8 + phase) * .054 + Math.sin(u * 21 + phase) * .021
        + Math.cos(u * 59 + phase) * .009 + Math.sin(u * 112) * .003;
      const top = Math.round(h * (.57 + layer * .081 + ridge));
      ctx.fillStyle = haze;
      ctx.fillRect(column, top, 1, shore - top);
      ctx.fillStyle = layer === 0 ? horizon! + "50" : far! + "45";
      ctx.fillRect(column, top, 1, 1);
    }
  }

  const water = ctx.createLinearGradient(0, shore, 0, h);
  water.addColorStop(0, middle!);
  water.addColorStop(.4, near!);
  water.addColorStop(1, dusk!);
  ctx.fillStyle = water;
  ctx.fillRect(0, shore, w, h - shore);

  // Quiet ripples give the whole lake texture. Brighter flecks sit under the sun.
  for (let i = 1; i <= 90; i++) {
    const depth = (i * .618034) % 1;
    const left = Math.round(w * ((i * .414214) % 1));
    ctx.fillStyle = i % 3 === 0 ? far! : near!;
    ctx.globalAlpha = .16 + depth * .12;
    ctx.fillRect(left, Math.round(shore + depth * (h - shore)), Math.max(2, Math.round(w * (.012 + depth * .05))), 1);
  }
  for (let i = 1; i <= 150; i++) {
    const depth = (i * .618034) % 1;
    const spread = Math.sin(i * 79.4) * (.026 + depth * .155);
    const glint = (1 + Math.sin(time * (.76 + depth * .4) + i * 2.3)) / 2;
    const left = Math.round(x + w * spread + Math.sin(time * .55 + i) * 1.25);
    const top = Math.round(shore + (.07 + depth * .92) * (h - shore));
    const width = Math.max(1, Math.round(w * (.003 + depth * .017) * (.8 + glint * .4)));
    ctx.globalAlpha = (.06 + glint ** 2 * .43) * (1 - Math.abs(spread) * 3);
    ctx.fillStyle = i % 4 === 0 ? horizon! : sunlight!;
    ctx.fillRect(left, top, width, 1);
  }
  ctx.globalAlpha = 1;
}

export function mountSunset() {
  const canvas = document.querySelector<HTMLCanvasElement>(".sunset-scene")!;
  const controls = document.querySelectorAll<HTMLInputElement>('input[name="sunset-palette"]');
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let visible = false;
  let palette: Palette = "amber";
  let timer = 0;
  try {
    const saved = localStorage.getItem("sunset-palette");
    if (saved && Object.hasOwn(palettes, saved)) palette = saved as Palette;
  } catch { /* Browser storage is optional. */ }
  for (const control of controls) control.checked = control.value === palette;
  function render() {
    clearTimeout(timer);
    if (document.hidden || !visible) return;
    const w = Math.ceil(canvas.clientWidth / 2);
    const h = Math.ceil(canvas.clientHeight / 2);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    paint(canvas, palettes[palette], motion.matches ? 0 : performance.now() / 1000);
    if (!motion.matches) timer = window.setTimeout(render, 65);
  }
  new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    render();
  }).observe(canvas);
  new ResizeObserver(render).observe(canvas);
  for (const control of controls) control.addEventListener("change", () => {
    if (!control.checked || !Object.hasOwn(palettes, control.value)) return;
    palette = control.value as Palette;
    try { localStorage.setItem("sunset-palette", palette); } catch { /* Optional. */ }
    render();
  });
  motion.addEventListener("change", render);
  document.addEventListener("visibilitychange", render);
}
