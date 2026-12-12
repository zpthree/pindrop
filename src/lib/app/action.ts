import { writable } from 'svelte/store';

// Each independent form owns its pending state and messages.
export function createFormAction() {
 const initial = { busy: false, error: '', notice: '' };
 const { subscribe, set } = writable(initial);

 let running = false;
 async function run(task: () => Promise<void | string>) {
  if (running) return;
  running = true;
  set({ ...initial, busy: true });
  try {
   const notice = await task();
   set({ ...initial, notice: notice || '' });
  } catch (cause) {
   set({ ...initial, error: cause instanceof Error ? cause.message : 'Request failed' });
  } finally {
   running = false;
  }
 }

 function copy(value: string, message: string) {
  return run(async () => {
   await navigator.clipboard.writeText(value);
   return message;
  });
 }

 return { subscribe, run, copy, clear: () => { if (!running) set(initial); } };
}
