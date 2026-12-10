/**
 * How long a kept handle is given to answer before it is taken as unreachable.
 *
 * A handle read back from IndexedDB can leave both `queryPermission` and `getFile` unanswered,
 * neither resolving nor rejecting: on 2026-12-10, every handle the Windows shell had kept under
 * Electron 44.5.0 did so under 44.12.2, which a local `npm install` had put in its place (hence
 * the exact version in `desktop/package.json`). A re-open that waits for it waits for ever and
 * says nothing; one that stops waiting can fall back on the file's path, or say the file could
 * not be reached.
 *
 * @web-only upstream re-opens by path, which answers or fails
 */
export const HANDLE_ANSWER_MS = 5000;

/** The name of the error a handle that did not answer in time is rejected with. */
export const HANDLE_TIMEOUT = "TimeoutError";

/** `promise`, or a `TimeoutError` once `ms` have passed without its answer. */
export function handleAnswer<T>(promise: Promise<T>, ms = HANDLE_ANSWER_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new DOMException("The file did not answer in time.", HANDLE_TIMEOUT)),
      ms
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** Whether `error` is a handle's silence, as `handleAnswer` reports it. */
export const isHandleTimeout = (error: unknown): boolean =>
  error instanceof DOMException && error.name === HANDLE_TIMEOUT;
