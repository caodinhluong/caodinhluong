// Local preview of README.md in light and dark at GitHub's README width: http://localhost:4173
// Add ?static to view every card in its resting/finished state.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const root = new URL('./', import.meta.url);
const port = Number(process.env.PORT ?? 4173);

async function page(still) {
  const readme = await readFile(new URL('README.md', root), 'utf8');
  const column = (mode) => {
    const html = readme.replace(
      /<picture><source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)"><img src="([^"]+)"([^>]*)><\/picture>/g,
      (_, darkSrc, lightSrc, rest) => `<img src="${mode === 'dark' ? darkSrc : lightSrc}${still ? '?static' : ''}"${rest}>`,
    );
    return `<section class="${mode}"><h2>${mode.toUpperCase()} MODE</h2><article>${html}</article></section>`;
  };
  return `<!doctype html><meta charset="utf-8"><title>caodinhluong — GitHub Profile README Preview</title>
<style>
body{margin:0;display:flex;flex-wrap:wrap;justify-content:center;font:14px system-ui,-apple-system,sans-serif;background:#161b22}
section{padding:20px;width:900px;box-sizing:border-box}
article{width:846px;margin:auto}
h2{text-align:center;font-size:13px;letter-spacing:.12em;opacity:.7;margin:0 0 16px}
p{margin:0 0 14px}
img{max-width:100%;vertical-align:top}
.light{background:#ffffff;color:#1f2328}
.dark{background:#0d1117;color:#e6edf3}
</style>${column('dark')}${column('light')}`;
}

createServer(async (req, res) => {
  const { pathname: path, searchParams } = new URL(req.url, 'http://localhost');
  const still = searchParams.has('static');
  try {
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await page(still));
    const match = path.match(/^\/profile\/cards\/([\w.-]+\.svg)$/);
    if (!match) return res.writeHead(404).end();
    let svg = await readFile(new URL(`profile/cards/${match[1]}`, root), 'utf8');
    if (still) svg = svg.replace('</svg>', '<style>*{animation:none!important}</style></svg>');
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }).end(svg);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`Preview running at http://127.0.0.1:${port}`));
