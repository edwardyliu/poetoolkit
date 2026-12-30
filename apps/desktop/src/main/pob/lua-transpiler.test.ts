import { describe, expect, it } from 'vitest';
import { transpilePobLua } from './lua-transpiler.js';

describe('transpilePobLua', () => {
  it('desugars compound assignment operators while preserving line count', () => {
    const src = ['local x = 1', 'x += 5', 'tbl.val -= 2', 'arr[i] *= 3', 's ..= "!"'].join('\n');
    const out = transpilePobLua(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out).toMatch(/x = x \+ \(\s*5\)/);
    expect(out).toMatch(/tbl\.val = tbl\.val - \(\s*2\)/);
    expect(out).toMatch(/arr\[i\] = arr\[i\] \* \(\s*3\)/);
    expect(out).toMatch(/s = s \.\. \(\s*"!"\)/);
  });

  it('desugars standalone continue statements inside loops into goto labels', () => {
    const src = [
      'for i = 1, 10 do',
      '  if i == 3 then',
      '    continue',
      '  end',
      '  sum = sum + i',
      'end',
    ].join('\n');
    const out = transpilePobLua(src);
    expect(out).toContain('goto __pob_c1__');
    expect(out).toContain('::__pob_c1__::');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
  });

  it('desugars optional chaining (?.) safely without corrupting strings or comments', () => {
    const src = [
      'local a = obj?.foo?.bar',
      'local b = arr?.[1]',
      'local s = "keep ?. inside string"',
      '-- keep ?. inside comment',
    ].join('\n');
    const out = transpilePobLua(src);
    expect(out).toContain('__pob_opt');
    expect(out).toContain('"keep ?. inside string"');
    expect(out).toContain('-- keep ?. inside comment');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
  });

  it('desugars optional method calls (?.:) with and without arguments', () => {
    const src = [
      'name = (name:match("^(.-)%s+%d+$") or name)?.:lower()',
      'local x = a.b?.:find(c?.d, 1)',
      'local y = a',
      '  ?.:run()',
    ].join('\n');
    const out = transpilePobLua(src).split('\n');
    expect(out[0]).toBe('name = __pob_optcall((name:match("^(.-)%s+%d+$") or name), "lower")');
    expect(out[1]).toBe('local x = __pob_optcall(a.b, "find", __pob_optget(c, "d"), 1)');
    expect(out).toHaveLength(4);
  });

  it('treats const as local only where it declares a name', () => {
    const src = ['const inc, more = f()', 'local const = 1', 'x = const y = 2', 't.const = const', '-- const a'].join('\n');
    expect(transpilePobLua(src)).toBe(src.replace('const inc', 'local inc'));
  });

  it('desugars Pluto arrow lambdas (|a, b| -> expr) into standard Lua functions', () => {
    const src = 'local fn = |a, b| -> a + b\nlocal zero = || -> 42';
    const out = transpilePobLua(src);
    expect(out).toContain('function(a, b) return a + b end');
    expect(out).toContain('function() return 42 end');
    expect(out.split('\n')).toHaveLength(2);
  });
});
