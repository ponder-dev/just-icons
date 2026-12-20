// The drawing the final icon (build/icon.svg) was made from. It needs the icon helper (house.mjs)
// that is not in this repo, so it is kept for reference and is not part of the build.
import { icon } from '../../kit/house.mjs';
import fs from 'fs';
// Round 8, the last touch on E14 (it reads a bit like a sky or landscape logo): a stripe of the
// object green along the bottom of the blue mark, like ground under sky. E14 is redrawn here unchanged, for the side by side.
const S = { white: ['#ffffff', '#eef0f6'], blue: ['#55b3fc', '#2eacea'], green: ['#5be6b3', '#3bce89'], accent: ['#ffd166', '#f0a93c'] };
let n = 0, d;
function grad(st, x, y, w, h) {
  const id = 'g' + (n++);
  d.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x}" y1="${y}" x2="${x + 0.35 * w}" y2="${y + h}"><stop offset="0" stop-color="${st[0]}"/><stop offset="1" stop-color="${st[1]}"/></linearGradient>`);
  return `url(#${id})`;
}
// the stripe's ramp runs corner to corner across the stripe itself, so it never clamps to one flat stop (round 8)
function gradAcross(st, x, y, w, h) {
  const id = 'g' + (n++);
  d.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}"><stop offset="0" stop-color="${st[0]}"/><stop offset="1" stop-color="${st[1]}"/></linearGradient>`);
  return `url(#${id})`;
}
const rect = (st, x, y, w, h, r) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${grad(st, x, y, w, h)}"/>`;
// our mark (as E10 to E14): a rounded square with a round bite out of the top-right corner, a dot in the bite.
// stripe: share of the mark's height, from the bottom, painted green inside the mark's own outline.
function mark(st, cx, cy, s, dot, stripe) {
  const h = s * 0.7, x = cx - h / 2, y = cy - h / 2, r = h * 0.22, b = h * 0.46, f = grad(st, x, y, h, h);
  const X = x + h, Y = y + h;
  const p = `M${x + r} ${y} H${X - b} A${b} ${b} 0 0 0 ${X} ${y + b} V${Y - r} Q${X} ${Y} ${X - r} ${Y} H${x + r} Q${x} ${Y} ${x} ${Y - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`;
  const dr = h * 0.17, dx = X - b * 0.4, dy = y + b * 0.4;
  let band = '';
  if (stripe) {
    const id = 'c' + (n++), sh = h * stripe;
    d.push(`<clipPath id="${id}"><path d="${p}"/></clipPath>`);
    band = `<rect x="${x}" y="${Y - sh}" width="${h}" height="${sh}" fill="${gradAcross(S.green, x, Y - sh, h, sh)}" clip-path="url(#${id})"/>`;
  }
  return `<path d="${p}" fill="${f}"/>${band}<circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="${dr.toFixed(1)}" fill="${grad(dot, dx - dr, dy - dr, 2 * dr, 2 * dr)}"/>`;
}
const app = (x, y, s, stripe) => rect(S.white, x, y, s, s, s * 0.23) + mark(S.blue, x + s / 2, y + s / 2 + s * 0.01, s, S.accent, stripe);
const wrap = (a, tx = 0, ty = 0, sc = 1) => `<g transform="translate(${tx} ${ty}) translate(512 512) scale(${sc}) translate(-512 -512)">${a}</g>`;
const mk = (stripe) => { d = []; n = 0;
  const a = app(190, 230, 400, stripe) + app(630, 410, 220, stripe) + app(630, 250, 130, stripe);
  return icon(d.join(''), wrap(a, 19, 61, 0.85)); };
const o = { e14: 0, e16: 0.24, e17: 0.16 };  // E14 as locked; E16 the stripe; E17 a thinner stripe
for (const k in o) fs.writeFileSync(`justicons-${k}.svg`, mk(o[k]));
