/** Long builds are written as generators: every `yield` is a place where the page may take its turn. */
export type Work<T> = Generator<void, T, void>;
export type Built<F extends (...a: never[]) => Work<unknown>> = ReturnType<F> extends Work<infer T> ? T : never;

type Scheduler = { yield?: () => Promise<void> };

/** Lets the browser handle input and draw. */
export const breathe = (): Promise<void> => {
  const s = (globalThis as { scheduler?: Scheduler }).scheduler;
  return s?.yield ? s.yield() : new Promise((done) => setTimeout(done, 0));
};

/** Runs a build in slices of a few milliseconds. */
export async function inSlices<T>(work: Work<T>, budget = 10): Promise<T> {
  let from = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - from < budget) continue;
    await breathe();
    from = performance.now();
  }
}

/** Waits until the graphics card has caught up, so that its queue never makes a later call wait. */
export async function settled(gl: WebGL2RenderingContext) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (!sync) return breathe();
  const start = performance.now();
  do await new Promise((done) => setTimeout(done, 4));
  while (!gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - start < 1500);
  gl.deleteSync(sync);
}
