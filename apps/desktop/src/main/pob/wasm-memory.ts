/**
 * Memory limit of the PoB Lua VM. Lua's memory is WebAssembly memory, which the V8 heap limits of
 * the worker do not cover, so the limit is written into the WASM binary itself.
 *
 * @module
 */

/** Most memory the Lua VM may use, in 64 KiB WebAssembly pages: 1 GB. */
export const LUA_MEMORY_MAX_PAGES = 16_384;

const MEMORY_SECTION_ID = 5;

/**
 * Sets the maximum size of a WASM module's memory, so that growing past it fails and Lua raises
 * `not enough memory`.
 *
 * @param wasm - Module whose memory section declares one memory without a maximum. Not modified.
 * @param maxPages - Maximum size in 64 KiB pages.
 * @returns A copy of the module with the maximum set.
 * @throws Error when the memory section is missing or has another form.
 */
export function capWasmMemory(wasm: Uint8Array, maxPages: number): Uint8Array {
  let pos = 8; // After the magic number and the version.
  while (pos < wasm.length) {
    const start = pos;
    const id = wasm[pos++];
    let size = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = wasm[pos++];
      size |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);
    if (id === MEMORY_SECTION_ID) {
      const [count, flags, minPages] = wasm.subarray(pos, pos + size);
      if (size !== 3 || count !== 1 || flags !== 0) break;
      const max = [(maxPages & 0x7f) | 0x80, ((maxPages >> 7) & 0x7f) | 0x80, maxPages >> 14];
      const section = [MEMORY_SECTION_ID, 6, 1, 1, minPages, ...max];
      return Buffer.concat([wasm.subarray(0, start), Uint8Array.from(section), wasm.subarray(pos + size)]);
    }
    pos += size;
  }
  throw new Error('The Lua WASM binary has no memory section in the expected form.');
}
