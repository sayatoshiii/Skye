import { MENU_ICONS } from "./icons";

type Piece = { node: HTMLElement; x: number; y: number; vx: number; vy: number; spin: number; angle: number; born: number };

const GRAVITY = 1400;
const BOUNCE = 0.55;
const DRAG = 0.992;
const LIFE = 3200;
const FADE = 500;

const pieces = new Set<Piece>();
let layer: HTMLElement | null = null;
let frame = 0;
let last = 0;

const random = (min: number, max: number) => min + Math.random() * (max - min);

const heart = (size: number) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="color:oklch(0.72 0.19 ${random(0, 360)})"><path fill="currentColor" d="${MENU_ICONS.heart}"/></svg>`;

const mount = () =>
  layer ??= document.body.appendChild(Object.assign(document.createElement("div"), { style: "position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;contain:strict" }));

const step = (now: number) => {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  const width = innerWidth;
  pieces.forEach((piece) => {
    const age = now - piece.born;
    piece.vy += GRAVITY * dt;
    piece.vx *= DRAG;
    piece.x += piece.vx * dt;
    piece.y += piece.vy * dt;
    piece.angle += piece.spin * dt;
    piece.x < 0 && ((piece.x = 0), (piece.vx = Math.abs(piece.vx) * BOUNCE), (piece.spin *= -1));
    piece.x > width && ((piece.x = width), (piece.vx = -Math.abs(piece.vx) * BOUNCE), (piece.spin *= -1));
    piece.y < 0 && ((piece.y = 0), (piece.vy = Math.abs(piece.vy) * BOUNCE));
    piece.node.style.transform = `translate(${piece.x}px, ${piece.y}px) translate(-50%, -50%) rotate(${piece.angle}deg)`;
    piece.node.style.opacity = String(Math.min(1, (LIFE - age) / FADE));
    (piece.y > innerHeight + 40 || age > LIFE) && (piece.node.remove(), pieces.delete(piece));
  });
  frame = pieces.size ? requestAnimationFrame(step) : 0;
};

export const confetti = (origin: Element, { glyphs = [], count = 14 }: { glyphs?: string[]; count?: number } = {}) => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = origin.getBoundingClientRect();
  const host = mount();
  const now = performance.now();
  Array.from({ length: count }).forEach(() => {
    const size = random(14, 24);
    const node = document.createElement("span");
    node.style.cssText = `position:absolute;left:0;top:0;font-size:${size}px;line-height:1;will-change:transform,opacity`;
    glyphs.length ? (node.textContent = glyphs[Math.floor(Math.random() * glyphs.length)]) : (node.innerHTML = heart(size));
    const angle = random(-Math.PI * 0.85, -Math.PI * 0.15);
    const speed = random(380, 820);
    pieces.add({ node, x: box.left + box.width / 2, y: box.top + box.height / 2, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, spin: random(-360, 360), angle: random(-30, 30), born: now });
    host.appendChild(node);
  });
  frame ||= ((last = now), requestAnimationFrame(step));
};

export const glyphsOf = (key: string) => (key.startsWith("mxc://") || key === "❤️" ? [] : [key]);
