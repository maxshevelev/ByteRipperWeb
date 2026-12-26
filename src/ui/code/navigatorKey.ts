/**
 * A key's own text spelled so that it cannot be read as a path of two, nor as two ids: `/`, `#`
 * and white space written as `%` and their code. The text is often the server's or a module's
 * own, and any text is taken, half a surrogate pair too, where `encodeURIComponent` throws.
 *
 * @web-only a row is named by its key here, upstream's by its item's identity
 */
export const spelledKey = (text: string): string =>
  text.replace(/[%/#\s]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()};`);
