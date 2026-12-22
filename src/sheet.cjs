'use strict';

/*
 * The preview sheet: every picture the run made, on a light and a dark page,
 * and the maskable icon under the three crops a phone may apply. One HTML file
 * with the pictures inside it as data, so it can be moved, mailed or opened
 * from anywhere and still show everything. No script in it.
 */

const plan = require('./plan.js');

const CROPS = [
  { id: 'circle', label: 'Circle', radius: '50%' },
  { id: 'squircle', label: 'Squircle', radius: '32%' },
  { id: 'rounded', label: 'Rounded square', radius: '14%' },
];

function dataUri(item) {
  if (item.format === 'svg') return `data:image/svg+xml;base64,${Buffer.from(item.svg, 'utf8').toString('base64')}`;
  return `data:image/png;base64,${item.png.toString('base64')}`;
}

/**
 * items: [{ id, file, format, width, height, sizes, purpose, group, png | svg }]
 * (for an ICO, `png` is its biggest picture). Returns the HTML text.
 */
function sheet(items, { title = 'Icons', site = null } = {}) {
  const esc = plan.escapeHtml;
  const show = (item, bg) => {
    const px = Math.min(item.width, 160);
    return `<figure class="cell ${bg}"><img src="${dataUri(item)}" width="${px}" height="${px}"${item.ios ? ' style="border-radius:22.37%"' : ''} alt="${esc(item.file)}"><figcaption>${esc(item.file)}<br>${item.sizes.map((s) => `${s}`).join(', ')} px</figcaption></figure>`;
  };
  const rows = items.map((item) => `<section><h3>${esc(item.file)} <small>${esc(item.group || '')}</small></h3>
<div class="pair">${show(item, 'light')}${show(item, 'dark')}</div></section>`).join('\n');
  const masks = items.filter((i) => i.purpose === 'maskable').map((item) => `<section><h3>${esc(item.file)}: how it is cropped</h3>
<div class="crops">${CROPS.map((c) => `<figure class="cell light"><div class="crop" style="border-radius:${c.radius}"><img src="${dataUri(item)}" width="120" height="120" alt=""></div><figcaption>${c.label}</figcaption></figure>`).join('')}
${CROPS.map((c) => `<figure class="cell dark"><div class="crop" style="border-radius:${c.radius}"><img src="${dataUri(item)}" width="120" height="120" alt=""></div><figcaption>${c.label}</figcaption></figure>`).join('')}</div></section>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}: preview</title>
<style>
body{margin:0;padding:24px;font:14px/1.4 system-ui,sans-serif;background:#f4f4f5;color:#18181b}
h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 20px;color:#52525b}
h3{font-size:13px;margin:18px 0 6px}h3 small{color:#71717a;font-weight:400}
.pair,.crops{display:flex;flex-wrap:wrap;gap:0}
.cell{margin:0;padding:16px;display:flex;flex-direction:column;align-items:center;gap:8px;min-width:140px}
.light{background:#fff;color:#18181b}.dark{background:#18181b;color:#e4e4e7}
figcaption{font-size:11px;text-align:center}
img{image-rendering:auto;display:block}
.crop{overflow:hidden;width:120px;height:120px;background:#888}
</style></head><body>
<h1>${esc(title)}</h1><p class="sub">${esc(site || 'Every icon, on a light and a dark page.')}</p>
${rows}
${masks}
</body></html>
`;
}

module.exports = { sheet, CROPS };
