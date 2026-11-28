import type { TransitionConfig } from "svelte/transition";
import { fluid, prefersReducedMotion, readDuration } from "../../components/auth/motion";

export type HazeOptions = { blur?: number; scale?: number; y?: number; delay?: number; duration?: number; easing?: (t: number) => number };

export const haze = (_node: Element, { blur = 12, scale = 0.98, y = 0, delay = 0, duration, easing = fluid }: HazeOptions = {}): TransitionConfig => ({
  delay,
  duration: prefersReducedMotion() ? 0 : (duration ?? readDuration("--azure-duration-glide", 520)),
  easing,
  css: (t, u) => `opacity: ${t}; filter: blur(${u * blur}px); translate: 0 ${u * y}px; scale: ${1 - u * (1 - scale)};`,
});

export const roll = (node: Element, { y = 16, ...options }: HazeOptions = {}): TransitionConfig => haze(node, { blur: 3, scale: 0.7, duration: 420, y, ...options });

export const drift = (node: HTMLElement, options: HazeOptions = {}): TransitionConfig => {
  const { top, left, width, height } = node.getBoundingClientRect();
  const parent = (node.offsetParent ?? node.parentElement)!.getBoundingClientRect();
  Object.assign(node.style, { position: "absolute", top: `${top - parent.top}px`, left: `${left - parent.left}px`, width: `${width}px`, height: `${height}px` });
  return haze(node, options);
};

export const pop = (_node: Element, { deflate = false, duration = 520 }: { deflate?: boolean; duration?: number } = {}) => ({
  duration,
  css: (t: number) => {
    const wave = Math.sin(t * Math.PI);
    return deflate
      ? `scale: ${1 - 0.35 * wave * (1 - t)}; rotate: ${Math.sin(t * Math.PI * 3) * 14 * (1 - t)}deg; opacity: ${0.5 + 0.5 * t}`
      : `scale: ${0.6 + 0.4 * t + 0.45 * wave}`;
  },
});

export const fold = (node: HTMLElement, { duration = 320 }: { duration?: number } = {}) => {
  const width = node.offsetWidth;
  const pad = parseFloat(getComputedStyle(node).paddingLeft);
  return {
    duration,
    easing: (t: number) => 1 - Math.pow(1 - t, 3),
    css: (t: number) => `max-width: ${t * width}px; padding-left: ${t * pad}px; opacity: ${t}; filter: blur(${(1 - t) * 4}px); overflow: clip`,
  };
};
