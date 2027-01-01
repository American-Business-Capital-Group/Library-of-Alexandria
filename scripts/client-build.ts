import type {BuildOptions} from 'vite'

// Use identical client bundles for the local server and embedded Sites Worker.
// Folding the shared runtime into the entry script makes PDF.js import that
// script. Even a change to the footer then retires the lazy reader URL for
// every tab that hasn't opened a book yet. Keep the runtime independent.
export const clientBuild={
  target:['es2022','safari16'],
  rolldownOptions:{
    experimental:{chunkOptimization:{avoidRedundantChunkLoads:false}},
  },
} satisfies BuildOptions
