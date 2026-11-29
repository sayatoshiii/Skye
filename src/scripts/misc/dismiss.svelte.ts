const DISMISS_FALLBACK = 600;

const flatten = (node: HTMLElement) => Object.assign(node.style, { backdropFilter: "none", webkitBackdropFilter: "none", filter: "none", willChange: "auto" });

const release = () =>
  document.querySelectorAll<HTMLElement>(".closing").forEach((layer) => {
    layer.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    [layer, ...layer.querySelectorAll<HTMLElement>("*")].forEach(flatten);
  });

const repaint = () =>
  requestAnimationFrame(() => {
    const root = document.body;
    root.style.transform = "translateZ(0)";
    void root.offsetHeight;
    requestAnimationFrame(() => requestAnimationFrame(() => root.style.removeProperty("transform")));
  });

export const dismissible = (finish: () => void) => {
  let closing = $state(false);
  let settled = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const done = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    release();
    finish();
    closing = false;
    repaint();
  };

  $effect(() => () => {
    settled = true;
    clearTimeout(timer);
  });

  return {
    get closing() {
      return closing;
    },
    close: () => {
      if (closing) return;
      closing = true;
      settled = false;
      timer = setTimeout(done, DISMISS_FALLBACK);
    },
    onanimationend: (event: AnimationEvent) => {
      if (closing && event.target === event.currentTarget) done();
    },
  };
};
