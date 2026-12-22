// Renders every animated SVG card (light + dark) into profile/cards/ and generates README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('profile/config.json', root), 'utf8'));

/* ---------- colours (Electric Cyan / Sky Blue default) ---------- */

const THEMES = {
  light: {
    card: '#F2F9FF',
    border: '#BAE6FD',
    text: '#082F49',
    sub: '#476E8A',
    sq: ['#E0F2FE', '#7DD3FC', '#38BDF8', '#0284C7', '#0369A1'],
  },
  dark: {
    card: '#0E1726',
    border: '#1E3A5F',
    text: '#F0F9FF',
    sub: '#93B4D4',
    sq: ['#16263D', '#0369A1', '#0EA5E9', '#38BDF8', '#7DD3FC'],
  },
};

function toHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}

function fromHsl(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

// Optional: set config.accent to any hex colour to shift the entire cyan palette.
if (config.accent) {
  const shift = toHsl(config.accent)[0] - toHsl('#0EA5E9')[0];
  const turn = (hex) => {
    const [h, s, l] = toHsl(hex);
    return fromHsl((h + shift + 360) % 360, s, l);
  };
  for (const t of Object.values(THEMES)) {
    for (const key of ['card', 'border', 'text', 'sub']) t[key] = turn(t[key]);
    t.sq = t.sq.map(turn);
  }
}

const mix = (a, b, t) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

/* ---------- data ---------- */

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleData() {
  const rnd = random(42);
  const weeks = [];
  const day = new Date('2025-12-21T00:00:00Z');
  let total = 0;
  for (let w = 0; w < 53; w++) {
    const week = [];
    for (let d = 0; d < 7; d++) {
      const run = w >= 32 && w <= 34;
      const count = run || rnd() > 0.48 ? 1 + Math.floor(rnd() * 9) : 0;
      total += count;
      week.push({
        date: day.toISOString().slice(0, 10),
        count,
        level: count ? Math.min(4, Math.ceil(count / 2.3)) : 0,
      });
      day.setUTCDate(day.getUTCDate() + 1);
    }
    weeks.push(week);
  }
  return {
    sample: true,
    stats: { commits: 842, pullRequests: 64, issues: 19, stars: 95, repos: 24, followers: 18 },
    languages: { TypeScript: 44, JavaScript: 25, Python: 14, CSS: 9, HTML: 5, Other: 3 },
    total,
    weeks,
  };
}

let data;
try {
  data = JSON.parse(await readFile(new URL('profile/data/github.json', root), 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  data = sampleData();
}

/* ---------- SVG helpers ---------- */

const fonts = Object.fromEntries(
  await Promise.all(
    [
      ['400', 'Regular'],
      ['700', 'Bold'],
    ].map(async ([weight, name]) => [
      weight,
      await readFile(new URL(`node_modules/jetbrains-mono/fonts/webfonts/JetBrainsMono-${name}.woff2`, root)),
    ]),
  ),
);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => Number(n.toFixed(2));
const fmt = (n) => n.toLocaleString('en-US');

function card(w, h, theme, cycle) {
  const used = { 400: new Set(), 700: new Set() };
  const c = {
    w,
    h,
    theme,
    cycle,
    body: [],
    defs: [],
    css: [],
    add: (s) => c.body.push(s),
    rect(x, y, width, height, fill, extra = '', r = 3) {
      return `<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" rx="${r}" fill="${fill}"${extra}/>`;
    },
    text(x, y, value, { size = 20, fill = theme.text, bold = false, anchor = 'start', extra = '' } = {}) {
      const weight = bold ? 700 : 400;
      for (const ch of String(value)) used[weight].add(ch);
      return `<text x="${num(x)}" y="${num(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${extra}>${esc(value)}</text>`;
    },
    anim: (name, delay, cls = '') => ` class="a ${name}${cls}" style="animation-delay:${num(delay)}s"`,
    async finish(label) {
      const faces = [];
      for (const weight of [400, 700]) {
        if (!used[weight].size) continue;
        const sub = await subsetFont(fonts[weight], [...used[weight]].join(''), { targetFormat: 'woff2' });
        faces.push(
          `@font-face{font-family:M;font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`,
        );
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<style>${faces.join('')}
text{font-family:M,monospace;white-space:pre;font-variant-ligatures:none}
.a{animation-duration:${cycle}s;animation-iteration-count:infinite;animation-fill-mode:backwards;transform-box:fill-box;transform-origin:center}
.pop{animation-name:pop}.fade{animation-name:fade}.drop{animation-name:drop}.flip{animation-name:flip}
@keyframes pop{0%{opacity:0;transform:scale(0)}4%{opacity:1;transform:scale(1.15)}6%,88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(0)}}
@keyframes fade{0%{opacity:0}5%,88%{opacity:1}93%,100%{opacity:0}}
@keyframes drop{0%{opacity:0;transform:translateY(-60px)}5%{opacity:1;transform:translateY(3px)}7%,88%{opacity:1;transform:none}93%,100%{opacity:0;transform:none}}
@keyframes flip{0%{opacity:0;transform:scaleY(0)}6%,88%{opacity:1;transform:scaleY(1)}93%,100%{opacity:0;transform:scaleY(0)}}
${c.css.join('\n')}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<defs>${c.defs.join('')}</defs>
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="18" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"/>
${c.body.join('\n')}
</svg>
`;
    },
  };
  return c;
}

function sampleLabel(c) {
  if (!data.sample) return;
  c.add(c.rect(c.w - 174, 14, 158, 28, c.theme.card, ` stroke="${c.theme.border}"`, 6));
  c.add(c.text(c.w - 95, 34, 'Sample data', { size: 17, fill: c.theme.sub, anchor: 'middle' }));
}

const title = (c, value) => c.add(c.text(28, 44, value, { size: 24, bold: true }));

const wrap = (value, max, lines) => {
  const out = [''];
  for (const word of value.split(/\s+/)) {
    const last = out[out.length - 1];
    if (!last) out[out.length - 1] = word;
    else if (last.length + 1 + word.length <= max) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  if (out.length > lines) out.splice(lines - 1, Infinity, `${out[lines - 1].slice(0, max - 1)}…`);
  return out;
};

/* ---------- logos ---------- */

const LINE_ICONS = {
  linkedin: '<rect x="2" y="2" width="20" height="20" rx="3"/><path d="M7 10v7M7 7v.01M11 17v-7M11 13c0-4 6-4 6 0v4"/>',
  email: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M3 7l9 7 9-7"/>',
  facebook: '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
  generic: '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16"/>',
};

const SLUGS = {
  'node.js': 'nodedotjs',
  'next.js': 'nextdotjs',
  java: 'openjdk',
  'vue.js': 'vuedotjs',
  'tailwind css': 'tailwindcss',
  'c#': 'sharp',
};

function logo(name, x, y, size, colour) {
  const key = name.toLowerCase();
  const slug = SLUGS[key] ?? key.replace(/\+/g, 'plus').replace(/\./g, 'dot').replace(/[^a-z0-9]/g, '');
  const icon = icons[`si${slug.charAt(0).toUpperCase()}${slug.slice(1)}`];
  const open = `<svg x="${num(x)}" y="${num(y)}" width="${size}" height="${size}" viewBox="0 0 24 24"`;
  if (icon) return `${open} fill="${colour}"><path d="${icon.path}"/></svg>`;
  return `${open} fill="none" stroke="${colour}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[key] ?? LINE_ICONS.generic}</svg>`;
}

/* ---------- 1. header ---------- */

const FACE_GRID = 100;

async function facePixels() {
  const { file, crop, mode = 'auto' } = config.photo;
  const size = 400;
  let pipeline = sharp(fileURLToPath(new URL(file, root)));
  if (crop && crop.size) {
    pipeline = pipeline.extract({ left: crop.x, top: crop.y, width: crop.size, height: crop.size });
  }
  const rgba = await pipeline
    .clone()
    .resize(size, size, { fit: 'cover', position: 'attention' })
    .ensureAlpha()
    .raw()
    .toBuffer();

  const bg = new Uint8Array(size * size);

  // Detect whether image has meaningful alpha transparency.
  let transparentCount = 0;
  for (let i = 0; i < size * size; i++) {
    if (rgba[i * 4 + 3] < 128) transparentCount++;
  }
  const hasAlpha = transparentCount > size * size * 0.05;

  if (hasAlpha && mode !== 'portrait-oval') {
    for (let i = 0; i < size * size; i++) {
      if (rgba[i * 4 + 3] < 128) bg[i] = 1;
    }
  } else if (mode === 'portrait-oval') {
    // Clean head-and-shoulders bust mask for outdoor/busy-background portraits.
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x - size * 0.49) / (size * 0.31);
        const ny = (y - size * 0.43) / (size * 0.39);
        const inHead = nx * nx + ny * ny <= 1.0;

        const sx = (x - size * 0.49) / (size * 0.44);
        const sy = (y - size * 1.04) / (size * 0.34);
        const inShoulders = y > size * 0.72 && sx * sx + sy * sy <= 1.0;

        if (!inHead && !inShoulders) bg[y * size + x] = 1;
      }
    }
  } else {
    // Flood-fill plain solid background inwards from the top and side edges.
    const stack = [];
    const ref = [0, 1, 2].map((k) => (rgba[(size * 4 + 4) * 4 + k] + rgba[(size * 5 - 5) * 4 + k]) / 2);
    const like = (i) => Math.hypot(...ref.map((v, k) => rgba[i * 4 + k] - v)) < 34;
    const visit = (i) => {
      if (!bg[i] && like(i)) {
        bg[i] = 1;
        stack.push(i);
      }
    };
    for (let i = 0; i < size; i++) [i, i * size, i * size + size - 1].forEach(visit);
    while (stack.length) {
      const i = stack.pop();
      const x = i % size;
      if (x > 0) visit(i - 1);
      if (x < size - 1) visit(i + 1);
      if (i >= size) visit(i - size);
      if (i < size * (size - 1)) visit(i + size);
    }
  }

  const grey = await pipeline
    .clone()
    .resize(size, size, { fit: 'cover', position: 'attention' })
    .removeAlpha()
    .greyscale()
    .sharpen({ sigma: 1.8, m1: 1.4, m2: 2.2 })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const step = size / FACE_GRID;
  const cells = [];
  for (let row = 0; row < FACE_GRID; row++) {
    for (let col = 0; col < FACE_GRID; col++) {
      let sum = 0;
      let n = 0;
      for (let y = Math.floor(row * step); y < Math.floor((row + 1) * step); y++) {
        for (let x = Math.floor(col * step); x < Math.floor((col + 1) * step); x++) {
          if (bg[y * size + x]) continue;
          sum += grey.data[(y * size + x) * grey.info.channels];
          n++;
        }
      }
      if (n > (step * step) / 2) cells.push({ col, row, lum: sum / n });
    }
  }

  // Gentle local contrast boost so eyes, glasses, and facial features stay crisp at 100x100.
  const lums = new Map(cells.map((c) => [c.row * FACE_GRID + c.col, c.lum]));
  const boosted = cells.map((c) => {
    const near = [];
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) {
        const v = lums.get((c.row + y) * FACE_GRID + c.col + x);
        if (v !== undefined) near.push(v);
      }
    }
    return { ...c, lum: c.lum + 0.65 * (c.lum - near.reduce((sum, v) => sum + v, 0) / near.length) };
  });

  const sorted = boosted.map((c) => c.lum).sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.02)] ?? 0;
  const high = sorted[Math.floor(sorted.length * 0.98)] ?? 255;
  const span = Math.max(1, high - low);
  return boosted.map((c) => ({ ...c, light: Math.min(1, Math.max(0, (c.lum - low) / span)) ** 1.15 }));
}

const PIXEL_FONT = {
  A: '01110 10001 10001 11111 10001 10001 10001',
  B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111',
  F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111',
  H: '10001 10001 10001 11111 10001 10001 10001',
  I: '11111 00100 00100 00100 00100 00100 11111',
  J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001',
  L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001',
  N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101',
  R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010',
  X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100',
  Z: '11111 00001 00010 00100 01000 10000 11111',
  ' ': '000 000 000 000 000 000 000',
  '-': '00000 00000 00000 11111 00000 00000 00000',
  '.': '000 000 000 000 000 010 010',
};

const face = await facePixels();

function header(theme, mode) {
  const c = card(1280, 420, theme, 13);
  // 13-shade smooth tonal ramp for crisp 100x100 pixel portrait.
  const [, a, b, d, e] = theme.sq;
  const stops = [a, b, d, e];
  const ramp = [];
  for (let i = 0; i < stops.length - 1; i++) {
    for (let k = 0; k < 4; k++) ramp.push(mix(stops[i], stops[i + 1], k / 4));
  }
  ramp.push(e);

  const pitch = 360 / FACE_GRID; // 3.6px
  const sqSize = num(pitch * 0.84); // 3.02px

  // Background 100x100 empty square grid as a lightweight <pattern>.
  c.defs.push(
    `<pattern id="bgGrid" x="36" y="30" width="${num(pitch)}" height="${num(pitch)}" patternUnits="userSpaceOnUse"><rect width="${sqSize}" height="${sqSize}" rx="0.5" fill="${theme.sq[0]}"/></pattern>`,
  );
  c.add(`<rect x="36" y="30" width="360" height="360" fill="url(#bgGrid)"/>`);

  // Group portrait squares into 28 diagonal waves and merge each shade into one <path> for silky 60fps & tiny SVG size.
  const waves = 28;
  const maxDiag = (FACE_GRID - 1) * 2;
  const buckets = Array.from({ length: waves }, () => Array.from({ length: ramp.length }, () => []));

  for (const p of face) {
    const shadeIdx = Math.min(ramp.length - 1, Math.floor((mode === 'light' ? 1 - p.light : p.light) * ramp.length));
    const waveIdx = Math.min(waves - 1, Math.floor(((p.col + p.row) / maxDiag) * waves));
    const x = num(36 + p.col * pitch);
    const y = num(30 + p.row * pitch);
    buckets[waveIdx][shadeIdx].push(`M${x} ${y}h${sqSize}v${sqSize}h-${sqSize}z`);
  }

  buckets.forEach((shadePaths, w) => {
    const paths = [];
    shadePaths.forEach((segs, s) => {
      if (segs.length) paths.push(`<path fill="${ramp[s]}" d="${segs.join('')}"/>`);
    });
    if (paths.length) {
      c.add(`<g${c.anim('fade', w * 0.08)}>${paths.join('')}</g>`);
    }
  });

  const name = [...config.name.toUpperCase()].slice(0, 8);
  const lit = new Set();
  let width = 0;
  for (const ch of name) {
    const rows = (PIXEL_FONT[ch] ?? PIXEL_FONT[' ']).split(' ');
    rows.forEach((bits, row) => [...bits].forEach((bit, col) => bit === '1' && lit.add(`${width + col},${row}`)));
    width += rows[0].length + 1;
  }
  width -= 1;

  const cols = width + 4;
  const rows = 11;
  const step = Math.min(22, Math.floor(820 / cols));
  const gx = 424 + (820 - cols * step) / 2;
  const gy = 38 + (232 - rows * step) / 2;
  const size = step - 3;
  const rnd = random(name.join('').length * 97 + 11);

  c.css.push(
    '.noise{animation-name:noise}.lit{animation-name:lit}',
    '@keyframes noise{0%,14%{opacity:1}26%,92%{opacity:0}100%{opacity:1}}',
    '@keyframes lit{0%{opacity:0}4%,90%{opacity:1}96%,100%{opacity:0}}',
    '.sweep{animation:sweep 13s linear infinite}',
    `@keyframes sweep{0%,38%{transform:translateX(0);opacity:1}58%{transform:translateX(${cols * step + 240}px);opacity:1}59%,100%{opacity:0}}`,
  );

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = gx + col * step;
      const y = gy + row * step;
      c.add(c.rect(x, y, size, size, theme.sq[0]));
      const shade = theme.sq[Math.floor(rnd() * 4)];
      const isName = lit.has(`${col - 2},${row - 2}`);
      c.add(c.rect(x, y, size, size, shade, ` opacity="0" class="a noise" style="animation-delay:${num(rnd() * 0.3)}s"`));
      if (isName) {
        c.add(c.rect(x, y, size, size, theme.sq[mode === 'light' ? 4 : 3], c.anim('lit', 2 + (col / cols) * 2)));
      }
    }
  }

  c.defs.push(
    `<linearGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`,
    `<clipPath id="k">${[...lit]
      .map((key) => key.split(',').map(Number))
      .map(([col, row]) => `<rect x="${num(gx + (col + 2) * step)}" y="${num(gy + (row + 2) * step)}" width="${size}" height="${size}" rx="3"/>`)
      .join('')}</clipPath>`,
  );
  c.add(`<g clip-path="url(#k)"><rect class="sweep" x="${num(gx - 180)}" y="${num(gy)}" width="160" height="${rows * step}" fill="url(#g)" opacity="0"/></g>`);

  const role = wrap(config.role, 42, 2);
  role.forEach((line, i) => c.add(c.text(834, 312 + i * 34, line, { size: 25, bold: true, anchor: 'middle' })));
  c.add(c.text(834, 318 + role.length * 34, `⌖ ${config.location}`, { size: 22, fill: theme.sub, anchor: 'middle' }));
  return c.finish(`${config.name}, ${config.role}, ${config.location}`);
}

/* ---------- 2. about ---------- */

function about(theme) {
  const rows = config.about;
  const c = card(1280, 100 + rows.length * 58, theme, 12);
  title(c, '$ git log --graph');
  const length = (rows.length - 1) * 58;
  c.css.push(
    `.line{stroke-dasharray:${length};animation:line 12s linear infinite backwards}`,
    `@keyframes line{0%{stroke-dashoffset:${length}}${num((rows.length * 0.6 * 100) / 12)}%,88%{stroke-dashoffset:0}93%,100%{stroke-dashoffset:${length}}}`,
  );
  c.add(`<path class="line" d="M48 92v${length}" stroke="${theme.sq[2]}" stroke-width="4" fill="none"/>`);
  rows.forEach(({ message, date }, i) => {
    const y = 92 + i * 58;
    const hash = createHash('sha1').update(message).digest('hex').slice(0, 7);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    const room = 84 - head.length - date.length;
    const short = message.length > room ? `${message.slice(0, room - 1)}…` : message;
    c.add(`<g${c.anim('fade', i * 0.6)}>`);
    c.add(c.rect(39, y - 9, 18, 18, theme.sq[i === 0 ? 4 : 3]));
    c.add(c.text(80, y + 7, hash, { size: 21, fill: theme.sq[3], bold: true }));
    let x = 80 + 9 * 12.6;
    if (head) c.add(c.text(x, y + 7, head, { size: 21, bold: true, fill: theme.sq[3] }));
    x += head.length * 12.6;
    c.add(c.text(x, y + 7, short, { size: 21 }));
    c.add(c.text(1244, y + 7, date, { size: 19, fill: theme.sub, anchor: 'end' }));
    c.add('</g>');
  });
  return c.finish(`About: ${rows.map((r) => `${r.message} (${r.date})`).join('; ')}`);
}

/* ---------- 3. stack ---------- */

function stack(theme) {
  const tools = config.stack.slice(0, 16);
  const c = card(1280, 76 + Math.ceil(tools.length / 8) * 154, theme, 12);
  title(c, '$ ls stack/');
  tools.forEach((name, i) => {
    const x = 30 + (i % 8) * 154;
    const y = 68 + Math.floor(i / 8) * 154;
    c.add(`<g${c.anim('flip', i * 0.14)}>`);
    c.add(c.rect(x, y, 142, 142, theme.sq[0], '', 14));
    c.add(logo(name, x + 43, y + 28, 56, theme.text));
    c.add(c.text(x + 71, y + 119, name, { size: name.length > 11 ? 16 : 19, anchor: 'middle' }));
    c.add('</g>');
  });
  return c.finish(`Stack: ${tools.join(', ')}`);
}

/* ---------- 4. stats ---------- */

function stats(theme) {
  const c = card(630, 360, theme, 11);
  title(c, '$ git stats');
  const items = [
    ['commits', 'commits'],
    ['pullRequests', 'PRs'],
    ['issues', 'issues'],
    ['stars', 'stars'],
    ['repos', 'repos'],
  ];
  const max = Math.max(1, ...items.map(([key]) => data.stats[key]));
  items.forEach(([key, label], i) => {
    const value = data.stats[key];
    const blocks = value ? Math.max(1, Math.round((Math.log10(value + 1) / Math.log10(max + 1)) * 10)) : 0;
    const x = 40 + i * 114;
    for (let b = 0; b < blocks; b++) {
      for (let k = 0; k < 3; k++) {
        c.add(
          c.rect(
            x + 8 + k * 26,
            290 - b * 19,
            23,
            16,
            theme.sq[1 + Math.min(3, Math.floor((b / 10) * 4))],
            c.anim('drop', i * 0.3 + b * 0.12),
          ),
        );
      }
    }
    c.add(
      c.text(x + 46, 290 - blocks * 19 + 6, fmt(value), {
        size: 24,
        bold: true,
        anchor: 'middle',
        extra: c.anim('fade', i * 0.3 + blocks * 0.12),
      }),
    );
    c.add(c.text(x + 46, 336, label, { size: 20, fill: theme.sub, anchor: 'middle' }));
  });
  sampleLabel(c);
  return c.finish(
    `Stats${data.sample ? ' (sample data)' : ''}: ${items.map(([key, label]) => `${fmt(data.stats[key])} ${label}`).join(', ')}`,
  );
}

/* ---------- 5. languages ---------- */

function languageShares() {
  const sorted = Object.entries(data.languages).sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((sum, [, v]) => sum + v, 0);
  if (rest) top.push(['Other', rest]);
  const total = top.reduce((sum, [, v]) => sum + v, 0);
  if (!total) return [];
  const shares = top.map(([name, v]) => ({ name, exact: (v / total) * 100, squares: Math.floor((v / total) * 100) }));
  const left = 100 - shares.reduce((sum, s) => sum + s.squares, 0);
  [...shares]
    .sort((a, b) => (b.exact % 1) - (a.exact % 1))
    .slice(0, left)
    .forEach((s) => s.squares++);
  return shares;
}

function languages(theme) {
  const c = card(630, 360, theme, 12);
  title(c, '$ cloc --languages');
  const shares = languageShares();
  const colours = [theme.sq[4], theme.sq[3], theme.sq[2], theme.sq[1], mix(theme.sub, theme.card, 0.1), mix(theme.sub, theme.card, 0.55)];
  const squares = shares.flatMap((s, i) => Array(s.squares).fill(colours[i]));
  for (let i = 0; i < 100; i++) {
    const x = 28 + (i % 10) * 28;
    const y = 66 + Math.floor(i / 10) * 28;
    c.add(c.rect(x, y, 24, 24, theme.sq[0], '', 4));
    if (squares[i]) c.add(c.rect(x, y, 24, 24, squares[i], c.anim('pop', i * 0.035), 4));
  }
  shares.forEach((s, i) => {
    const y = 92 + i * 46;
    c.add(c.rect(330, y - 16, 18, 18, colours[i]));
    c.add(c.text(360, y, s.name.length > 13 ? `${s.name.slice(0, 12)}…` : s.name, { size: 21 }));
    c.add(c.text(602, y, s.exact < 1 ? '<1%' : `${Math.round(s.exact)}%`, { size: 21, fill: theme.sub, anchor: 'end' }));
  });
  if (!shares.length) c.add(c.text(330, 190, 'No languages yet', { size: 21, fill: theme.sub }));
  sampleLabel(c);
  return c.finish(`Languages${data.sample ? ' (sample data)' : ''}: ${shares.map((s) => `${s.name} ${Math.round(s.exact)}%`).join(', ')}`);
}

/* ---------- 6. streak ---------- */

function streaks() {
  const days = data.weeks.flat();
  let longest = [];
  let run = [];
  for (const d of days) {
    run = d.count ? [...run, d] : [];
    if (run.length > longest.length) longest = run;
  }
  const past = days.at(-1)?.count ? days : days.slice(0, -1);
  let start = past.length;
  while (start && past[start - 1].count) start--;
  return { longest, current: past.slice(start) };
}

const day = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const range = (run) => (!run.length ? 'no active days' : run.length === 1 ? day(run[0].date) : `${day(run[0].date)} – ${day(run.at(-1).date)}`);

function streak(theme) {
  const c = card(1280, 330, theme, 14);
  title(c, '$ git log --since="1 year ago"');
  const { longest, current } = streaks();
  const inLongest = new Map(longest.map((d, i) => [d.date, i]));
  const step = Math.min(0.14, 4 / Math.max(1, longest.length));
  c.css.push(
    '.day{animation-name:day}',
    '@keyframes day{0%{opacity:0;transform:scale(0)}3%{opacity:1;transform:scale(1.5)}6%,70%{opacity:1;transform:scale(1)}76%,100%{opacity:0;transform:scale(1)}}',
  );
  data.weeks.forEach((week, w) => {
    const first = new Date(`${week[0].date}T00:00:00Z`);
    if (w && first.getUTCDate() <= 7 && w < data.weeks.length - 2) {
      c.add(c.text(28 + w * 16, 100, first.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 17, fill: theme.sub }));
    }
    for (const d of week) {
      const x = 28 + w * 16;
      const y = 114 + new Date(`${d.date}T00:00:00Z`).getUTCDay() * 16;
      c.add(c.rect(x, y, 13, 13, theme.sq[d.level], c.anim('pop', w * 0.035 + (y - 114) / 400)));
      if (inLongest.has(d.date)) {
        c.add(c.rect(x, y, 13, 13, theme.sq[4], ` stroke="${theme.text}" stroke-width="1.5"${c.anim('day', 3 + inLongest.get(d.date) * step)}`));
      }
    }
  });
  c.add(c.text(28, 264, 'outlined squares = longest streak', { size: 17, fill: theme.sub }));
  const blocks = [
    ['total contributions', fmt(data.total), data.weeks.length ? range([data.weeks[0][0], data.weeks.at(-1).at(-1)]) : ''],
    ['current streak', `${current.length} ${current.length === 1 ? 'day' : 'days'}`, range(current)],
    ['longest streak', `${longest.length} ${longest.length === 1 ? 'day' : 'days'}`, range(longest)],
  ];
  blocks.forEach(([label, value, dates], i) => {
    const y = 78 + i * 82;
    c.add(`<g${c.anim('fade', 0.6 + i * 0.5)}>`);
    c.add(c.text(908, y, label, { size: 17, fill: theme.sub }));
    c.add(c.text(908, y + 32, value, { size: 30, bold: true, fill: theme.sq[3] }));
    c.add(c.text(908, y + 54, dates, { size: 16, fill: theme.sub }));
    c.add('</g>');
  });
  sampleLabel(c);
  return c.finish(
    `${fmt(data.total)} contributions, current streak ${current.length} days, longest streak ${longest.length} days${data.sample ? ' (sample data)' : ''}`,
  );
}

/* ---------- 7. projects ---------- */

function projectsHeading(theme) {
  const c = card(1280, 90, theme, 11);
  c.add(c.text(28, 54, '$ ls projects/', { size: 26, bold: true }));
  for (let i = 0; i < 24; i++) {
    c.add(c.rect(820 + i * 18, 38, 14, 14, theme.sq[1 + (i % 4)], c.anim('pop', i * 0.08)));
  }
  return c.finish('Projects');
}

const LANGUAGE_COLOURS = {
  TypeScript: '#3178C6',
  JavaScript: '#F1E05A',
  Python: '#3572A5',
  Java: '#B07219',
  HTML: '#E34C26',
  CSS: '#663399',
  Dart: '#00B4AB',
  Go: '#00ADD8',
  Rust: '#DEA584',
  Solidity: '#AA6746',
  Vue: '#41B883',
  'C#': '#178600',
  'Jupyter Notebook': '#DA5B0B',
};

function project(theme, p) {
  const c = card(630, 250, theme, 11);
  const size = Math.min(26, Math.floor(540 / (p.name.length * 0.6)));
  c.add(c.rect(28, 30, 16, 16, theme.sq[3], c.anim('pop', 0)));
  c.add(c.text(56, 46, p.name, { size, bold: true, extra: c.anim('fade', 0.2) }));
  wrap(p.description, 47, 3).forEach((line, i) =>
    c.add(c.text(28, 92 + i * 30, line, { size: 20, fill: theme.sub, extra: c.anim('fade', 0.5 + i * 0.25) })),
  );
  let x = 28;
  p.tags.slice(0, 3).forEach((tag, i) => {
    const width = tag.length * 10.2 + 22;
    c.add(
      `<g${c.anim('pop', 1.3 + i * 0.2)}>${c.rect(x, 172, width, 30, theme.sq[0], '', 6)}${c.text(x + width / 2, 193, tag, { size: 17, anchor: 'middle' })}</g>`,
    );
    x += width + 10;
  });
  c.add(c.rect(28, 218, 14, 14, LANGUAGE_COLOURS[p.language] ?? theme.sq[3], c.anim('pop', 1.9)));
  c.add(c.text(52, 231, p.language, { size: 18, extra: c.anim('fade', 2) }));
  return c.finish(`${p.name}: ${p.description}`);
}

/* ---------- 8. links ---------- */

const LINKS = [
  ['facebook', 'Facebook'],
  ['github', 'GitHub'],
  ['linkedin', 'LinkedIn'],
  ['email', 'Email'],
];

function link(theme, key, label, index) {
  const c = card(300, 88, theme, 10);
  const width = 40 + label.length * 15.6;
  const x = (300 - width) / 2;
  c.add(`<g${c.anim('pop', index * 0.25)}>${logo(key, x, 29, 30, theme.sq[3])}</g>`);
  c.add(c.text(x + 40, 53, label, { size: 26, bold: true, extra: c.anim('fade', 0.3 + index * 0.25) }));
  return c.finish(label);
}

/* ---------- 9. footer ---------- */

function footer(theme) {
  const c = card(1280, 160, theme, 10);
  c.add(c.text(28, 46, '$ git push origin main', { size: 24, bold: true, extra: c.anim('fade', 0) }));
  for (let i = 0; i < 60; i++) {
    const x = 28 + i * 20.5;
    c.add(c.rect(x, 68, 16, 30, theme.sq[0]));
    c.add(c.rect(x, 68, 16, 30, theme.sq[1 + Math.floor(i / 15)], c.anim('pop', 0.6 + i * 0.05)));
  }
  c.add(c.text(28, 134, 'Everything up-to-date', { size: 22, fill: theme.sub, extra: c.anim('fade', 4) }));
  return c.finish('git push origin main: Everything up-to-date');
}

/* ---------- write everything ---------- */

const cards = [
  ['header', header],
  ['about', about],
  ['stack', stack],
  ['stats', stats],
  ['languages', languages],
  ['streak', streak],
  ['projects', projectsHeading],
  ...config.projects.slice(0, 4).map((p, i) => [`project-${i + 1}`, (t) => project(t, p)]),
  ...LINKS.map(([key, label], i) => [`link-${key}`, (t) => link(t, key, label, i)]),
  ['footer', footer],
];

const outDir = new URL('profile/cards/', root);
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const labels = {};
const files = {};
for (const [name, draw] of cards) {
  files[name] = {};
  for (const [mode, theme] of Object.entries(THEMES)) {
    const svg = await draw(theme, mode);
    const hash = createHash('sha1').update(svg).digest('hex').slice(0, 8);
    const filename = `${name}-${mode}.${hash}.svg`;
    labels[name] = svg.match(/aria-label="([^"]*)"/)[1];
    files[name][mode] = filename;
    await writeFile(new URL(filename, outDir), svg);
  }
}

const picture = (name, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${files[name].dark}"><img src="profile/cards/${files[name].light}" width="${width}" alt="${labels[name]}"></picture>`;
const linked = (name, width, url) => (url ? `<a href="${esc(url)}">${picture(name, width)}</a>` : picture(name, width));
const row = (...items) => `<p align="center">\n${items.join('\n')}\n</p>`;
const projects = config.projects.slice(0, 4).map((p, i) => linked(`project-${i + 1}`, '49%', p.url));
const projectRows = [];
for (let i = 0; i < projects.length; i += 2) projectRows.push(row(...projects.slice(i, i + 2)));
const href = (key) => {
  const value = config.links[key];
  return key === 'email' && value ? `mailto:${value}` : value;
};

const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->',
  row(picture('header', '100%')),
  row(picture('about', '100%')),
  row(picture('stack', '100%')),
  row(picture('stats', '49%'), picture('languages', '49%')),
  row(picture('streak', '100%')),
  row(picture('projects', '100%')),
  ...projectRows,
  row(...LINKS.map(([key]) => linked(`link-${key}`, '23%', href(key)))),
  row(picture('footer', '100%')),
].join('\n\n');

await writeFile(new URL('README.md', root), `${readme}\n`);
console.log(`Rendered ${cards.length * 2} cards${data.sample ? ' with sample data' : ''} and README.md.`);
