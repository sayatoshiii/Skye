import { reducesMotion } from "../settings/motion";

export type SortableOptions = {
  enabled: boolean;
  onstart: (id: string) => void;
  onpreview: (id: string, group: string, index: number) => void;
  onend: (committed: boolean) => void;
};

const MOUSE_SLOP = 4;
const TOUCH_SLOP = 8;
const HOLD = 260;
const EDGE = 56;
const SETTLE = "transform 320ms cubic-bezier(0.32, 0.72, 0, 1), box-shadow 320ms cubic-bezier(0.32, 0.72, 0, 1), scale 320ms cubic-bezier(0.32, 0.72, 0, 1)";

export const sortable = (root: HTMLElement, initial: SortableOptions) => {
  let options = initial;
  let pending: { id: string; item: HTMLElement; x: number; y: number; pointer: number; touch: boolean; timer?: ReturnType<typeof setTimeout> } | null = null;
  let drag: { id: string; ghost: HTMLElement; dx: number; dy: number; x: number; y: number; group: string; index: number; frame: number } | null = null;

  const itemOf = (target: EventTarget | null) => (target as HTMLElement | null)?.closest<HTMLElement>("[data-sort-id]");

  const slot = (id: string) => root.querySelector<HTMLElement>(`[data-sort-id="${CSS.escape(id)}"]`);

  const hit = (x: number, y: number) => {
    const lists = [...root.querySelectorAll<HTMLElement>("[data-sort-list]")];
    const inside = lists.find((list) => {
      const box = list.getBoundingClientRect();
      return y >= box.top - 6 && y <= box.bottom + 6 && x >= box.left - 24 && x <= box.right + 24;
    });
    const list =
      inside ??
      lists.reduce<HTMLElement | undefined>((best, list) => {
        const box = list.getBoundingClientRect();
        const distance = Math.min(Math.abs(y - box.top), Math.abs(y - box.bottom));
        return !best || distance < Math.min(Math.abs(y - best.getBoundingClientRect().top), Math.abs(y - best.getBoundingClientRect().bottom)) ? list : best;
      }, undefined);
    if (!list || !drag) return null;
    const others = [...list.querySelectorAll<HTMLElement>("[data-sort-id]")].filter((node) => node.dataset.sortId !== drag!.id);
    const index = others.filter((node) => {
      const box = node.getBoundingClientRect();
      return y > box.top + box.height / 2;
    }).length;
    return { group: list.dataset.sortList!, index };
  };

  const place = () => {
    if (!drag) return;
    drag.ghost.style.transform = `translate3d(${drag.x - drag.dx}px, ${drag.y - drag.dy}px, 0)`;
    const target = hit(drag.x, drag.y);
    target && (target.group !== drag.group || target.index !== drag.index) && ((drag.group = target.group), (drag.index = target.index), options.onpreview(drag.id, target.group, target.index));
  };

  const scroll = () => {
    if (!drag) return;
    const box = root.getBoundingClientRect();
    const speed = drag.y < box.top + EDGE ? -(box.top + EDGE - drag.y) / 3 : drag.y > box.bottom - EDGE ? (drag.y - (box.bottom - EDGE)) / 3 : 0;
    speed && ((root.scrollTop += speed), place());
    drag.frame = requestAnimationFrame(scroll);
  };

  const backdrop = (node: Element | null): string => {
    const colour = node ? getComputedStyle(node).backgroundColor : "";
    return !node || (colour && colour !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(colour)) ? colour : backdrop(node.parentElement);
  };

  const lift = () => {
    if (!pending) return;
    const { id, item, x, y, touch } = pending;
    const box = item.getBoundingClientRect();
    const ghost = item.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("data-sort-id");
    ghost.classList.add("sort-ghost");
    Object.assign(ghost.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: `${box.width}px`,
      height: `${box.height}px`,
      margin: "0",
      zIndex: "9999",
      pointerEvents: "none",
      transform: `translate3d(${box.left}px, ${box.top}px, 0)`,
      transition: reducesMotion() ? "none" : "scale 260ms cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 260ms cubic-bezier(0.32, 0.72, 0, 1)",
      willChange: "transform",
      backgroundColor: backdrop(document.elementFromPoint(x, y)?.closest("[data-sort-id] *") ?? item),
    });
    document.body.appendChild(ghost);
    requestAnimationFrame(() => ghost.classList.add("lifted"));
    drag = { id, ghost, dx: x - box.left, dy: y - box.top, x, y, group: item.closest<HTMLElement>("[data-sort-list]")?.dataset.sortList ?? "", index: -1, frame: 0 };
    pending = null;
    touch && navigator.vibrate?.(8);
    document.documentElement.classList.add("sorting");
    options.onstart(id);
    drag.frame = requestAnimationFrame(scroll);
  };

  const finish = (committed: boolean) => {
    if (pending?.timer) clearTimeout(pending.timer);
    pending = null;
    if (!drag) return;
    const { ghost, id, frame } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    document.documentElement.classList.remove("sorting");
    options.onend(committed);
    requestAnimationFrame(() => {
      const landing = slot(id);
      const target = landing?.getBoundingClientRect();
      let settled = false;
      const settle = () => settled || ((settled = true), ghost.remove(), landing && delete landing.dataset.landing);
      if (!landing || !target || reducesMotion()) return settle();
      landing.dataset.landing = "";
      ghost.style.transition = SETTLE;
      ghost.classList.remove("lifted");
      ghost.style.transform = `translate3d(${target.left}px, ${target.top}px, 0)`;
      ghost.addEventListener("transitionend", (event) => event.propertyName === "transform" && settle());
      setTimeout(settle, 420);
    });
  };

  const onpointerdown = (event: PointerEvent) => {
    if (!options.enabled || event.button !== 0 || drag) return;
    const item = itemOf(event.target);
    if (!item) return;
    const touch = event.pointerType !== "mouse";
    pending = { id: item.dataset.sortId!, item, x: event.clientX, y: event.clientY, pointer: event.pointerId, touch };
    touch && (pending.timer = setTimeout(lift, HOLD));
  };

  const onpointermove = (event: PointerEvent) => {
    if (pending && event.pointerId === pending.pointer) {
      const moved = Math.hypot(event.clientX - pending.x, event.clientY - pending.y);
      if (pending.touch) return void (moved > TOUCH_SLOP && (clearTimeout(pending.timer), (pending = null)));
      if (moved < MOUSE_SLOP) return;
      lift();
    }
    if (!drag) return;
    event.preventDefault();
    drag.x = event.clientX;
    drag.y = event.clientY;
    place();
  };

  const onpointerup = () => (drag && ((root.dataset.sorted = "1"), setTimeout(() => delete root.dataset.sorted, 0)), finish(true));
  const onpointercancel = () => finish(false);
  const onkeydown = (event: KeyboardEvent) => drag && event.key === "Escape" && (event.preventDefault(), finish(false));
  const onclick = (event: MouseEvent) => root.dataset.sorted === "1" && (event.preventDefault(), event.stopPropagation(), delete root.dataset.sorted);
  const ontouchmove = (event: TouchEvent) => drag && event.preventDefault();
  const oncontextmenu = (event: Event) => (drag || pending?.touch) && event.preventDefault();

  root.addEventListener("pointerdown", onpointerdown);
  root.addEventListener("click", onclick, true);
  root.addEventListener("contextmenu", oncontextmenu, true);
  window.addEventListener("pointermove", onpointermove, { passive: false });
  window.addEventListener("pointerup", onpointerup);
  window.addEventListener("pointercancel", onpointercancel);
  window.addEventListener("keydown", onkeydown, true);
  window.addEventListener("touchmove", ontouchmove, { passive: false });

  return {
    update: (next: SortableOptions) => ((options = next), !next.enabled && finish(false)),
    destroy: () => {
      finish(false);
      root.removeEventListener("pointerdown", onpointerdown);
      root.removeEventListener("click", onclick, true);
      root.removeEventListener("contextmenu", oncontextmenu, true);
      window.removeEventListener("pointermove", onpointermove);
      window.removeEventListener("pointerup", onpointerup);
      window.removeEventListener("pointercancel", onpointercancel);
      window.removeEventListener("keydown", onkeydown, true);
      window.removeEventListener("touchmove", ontouchmove);
    },
  };
};
