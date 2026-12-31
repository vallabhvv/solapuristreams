import { lazy, Suspense, useRef, type ComponentType } from 'react';

const parts: (() => Promise<unknown>)[] = [];

/**
 * A page or window whose code is read when it is first shown, so the start only reads what the start shows.
 * `opened`: for windows that are always in the tree, whether these props show it. Its CSS stays in styles/order.ts.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>, opened: (props: P) => boolean = () => true): ComponentType<P> {
  parts.push(load);
  const Part = lazy(() => load().then((component) => ({ default: component as ComponentType<object> })));
  return function Later(props: P) {
    const wasOpened = useRef(false);
    wasOpened.current ||= opened(props);
    return wasOpened.current ? (
      <Suspense fallback={null}>
        <Part {...props} />
      </Suspense>
    ) : null;
  };
}

/** Reads the rest one by one while the app has nothing to do, so the first click on a page does not wait either. */
export async function loadLaterParts(): Promise<void> {
  for (const load of parts) {
    // Safari's engine (the Mac app) has no requestIdleCallback.
    await new Promise<unknown>((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(resolve, { timeout: 5000 }) : setTimeout(resolve, 200)));
    await load().catch(() => {});
  }
}
