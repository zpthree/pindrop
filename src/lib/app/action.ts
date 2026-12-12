import { writable } from 'svelte/store';

// Each independent form owns its pending state and messages.
export function createFormAction() {
 const initial = { busy: false, error: '', notice: '' };
 const { subscribe, set } = writable(initial);

 async function run(task: () => Promise<void | string>) {
  set({ ...initial, busy: true });
  try {
   const notice = await task();
   set({ ...initial, notice: notice || '' });
  } catch (cause) {
   set({ ...initial, error: cause instanceof Error ? cause.message : 'Request failed' });
  }
 }

 function copy(value: string, message: string) {
  return run(async () => {
   await navigator.clipboard.writeText(value);
   return message;
  });
 }

 return { subscribe, run, copy, clear: () => set(initial) };
}
