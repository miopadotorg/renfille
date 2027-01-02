// Starts the worker threads. Their code is built into the page, so that it also
// runs from a file on disk.
import { Planner, THREADS } from '../sim/planner.js';

export function startPlanner() {
  const ports = [];
  try {
    // __WORKER__ is the bundled worker, put in by the build.
    const url = URL.createObjectURL(new Blob([__WORKER__], { type: 'text/javascript' }));
    for (let i = 0; i < THREADS; i++) ports.push(new Worker(url));
  } catch (err) {
    console.warn('Worker threads are unavailable:', err);
    for (const w of ports.splice(0)) w.terminate();
  }
  return new Planner(ports);
}
