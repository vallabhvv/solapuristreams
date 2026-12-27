// TV browsers up to about 2021 know `gap` only in grids, not in flex rows, where the TV screens use it everywhere.
// Containers with an inline gap are marked, and a style rule spaces their children instead.

function supportsFlexGap(): boolean {
  const box = document.createElement('div');
  box.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden';
  box.append(document.createElement('div'), document.createElement('div'));
  document.body.append(box);
  const ok = box.scrollHeight === 1;
  box.remove();
  return ok;
}

function mark(el: Element): void {
  const style = (el as HTMLElement).style;
  if (!style || !style.display.includes('flex')) return;
  const [row, column] = (style.gap || '').split(' ');
  if (!row) return;
  const down = style.flexDirection.startsWith('column');
  const size = down ? row : (column ?? row);
  if (style.getPropertyValue('--flex-gap') !== size) style.setProperty('--flex-gap', size);
  const name = down ? 'data-gap-down' : 'data-gap-across';
  if (!el.hasAttribute(name)) {
    el.removeAttribute(down ? 'data-gap-across' : 'data-gap-down');
    el.setAttribute(name, '');
  }
}

export function installOldBrowserFixes(): void {
  if (supportsFlexGap()) return;
  const css = document.createElement('style');
  css.textContent =
    '[data-gap-across]>*+*{margin-left:var(--flex-gap)}[data-gap-down]>*+*{margin-top:var(--flex-gap)}';
  document.head.append(css);
  const markAll = (node: Node) => {
    if (!(node instanceof Element)) return;
    mark(node);
    node.querySelectorAll('[style*="gap"]').forEach(mark);
  };
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === 'attributes') mark(c.target as Element);
      else c.addedNodes.forEach(markAll);
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
}
