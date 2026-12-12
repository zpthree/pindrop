import {defineConfig} from 'vite';
import {resolve} from 'node:path';
// Chrome injects content.js as a classic script, so shared UI helpers must be
// bundled into this entry rather than emitted as ES module imports.
export default defineConfig({
 publicDir:false,
 build:{outDir:resolve('extension/dist'),emptyOutDir:false,
  lib:{entry:resolve('extension/src/content.ts'),name:'FieldNotesContent',formats:['iife'],fileName:()=> 'content.js'},
  rolldownOptions:{output:{codeSplitting:false}}
 }
});
