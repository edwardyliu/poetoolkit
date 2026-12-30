import fs from 'node:fs';
import { LuaEngine } from 'rainsi-lua';
import { expect, it } from 'vitest';
import { resolveLua52WasmPath } from './pob-engine.js';
import { capWasmMemory, LUA_MEMORY_MAX_PAGES } from './wasm-memory.js';

const wasm = fs.readFileSync(resolveLua52WasmPath());

it('makes Lua fail with an error once it reaches the memory limit', async () => {
  const lua = await LuaEngine.create({ version: '5.2.4', wasmSource: capWasmMemory(wasm, 512) }); // 32 MB
  const fill = 'local t = {} for i = 1, 64 do t[i] = string.rep("x", 1024 * 1024) .. i end';
  expect(() => lua.doString(fill)).toThrow('not enough memory');
  expect(lua.doString('return 1 + 1')).toBe(2);
});

it('writes the 1 GB limit of the app into a valid module', async () => {
  const capped = capWasmMemory(wasm, LUA_MEMORY_MAX_PAGES);
  expect(capped.length).toBe(wasm.length + 3);
  expect(WebAssembly.validate(new Uint8Array(capped))).toBe(true);
});

it('refuses a binary whose memory section it does not know', () => {
  const header = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
  const withMaximum = [5, 4, 1, 1, 2, 4];
  for (const sections of [[], [5], withMaximum]) {
    expect(() => capWasmMemory(Uint8Array.from([...header, ...sections]), 512)).toThrow('Lua WASM binary');
  }
});
