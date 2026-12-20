export function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
export const input = (id: string) => byId<HTMLInputElement>(id);
export const button = (id: string) => byId<HTMLButtonElement>(id);
export const select = (id: string) => byId<HTMLSelectElement>(id);
export const onClick = (id: string, fn: (event: MouseEvent) => void) => button(id).addEventListener('click', fn);
export function pressed(element: Element, on: boolean) { element.setAttribute('aria-pressed', String(on)); }
export function isTextTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
