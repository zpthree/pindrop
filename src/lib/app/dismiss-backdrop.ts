// Native dialogs retarget clicks on ::backdrop to the dialog itself.
export function dismissBackdrop(node: HTMLElement, dismiss: () => void) {
 function onBackdrop(event: MouseEvent) {
  if (event.target !== node) return false;
  if (!(node instanceof HTMLDialogElement)) return true;
  const { left, right, top, bottom } = node.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
 }

 // A drag from inside the modal can also produce a click on its backdrop.
 let startedOutside = false;
 function press(event: PointerEvent) {
  startedOutside = !event.defaultPrevented && onBackdrop(event);
 }
 function click(event: MouseEvent) {
  const shouldDismiss = startedOutside && onBackdrop(event);
  startedOutside = false;
  if (shouldDismiss) dismiss();
 }

 node.addEventListener('pointerdown', press, true);
 node.addEventListener('click', click);
 return {
  update(next: () => void) { dismiss = next; },
  destroy() {
   node.removeEventListener('pointerdown', press, true);
   node.removeEventListener('click', click);
  }
 };
}
