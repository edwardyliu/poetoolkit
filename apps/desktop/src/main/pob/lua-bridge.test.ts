import fs from 'node:fs';
import { LuaEngine } from 'rainsi-lua';
import { expect, it } from 'vitest';
import { POB_LUA_BRIDGE_SCRIPT } from './lua-transpiler.js';
import { resolveLua52WasmPath } from './pob-engine.js';

/**
 * Stand-in for the parts of PoB that load a build. As in PoB, a build that fails stays half loaded,
 * closing it fails as well, and a build with an unknown tree is refused with only a message.
 */
const FAKE_POB = `
  function GetTime() return 0 end
  function LoadModule()
    local build = {}
    function build:Shutdown() if self.halfLoaded then error("cannot close a half-loaded build") end end
    function build:Init(xml)
      if xml == "refused" then table.insert(__mainObject__.main.popups, "Unknown tree") return end
      self.halfLoaded = true
      if xml == "broken" then __mainObject__.promptMsg = "root element missing" return end
      self.calcsTab = { mainOutput = { TotalDPS = tonumber(xml) } }
      self.halfLoaded = false
    end
    return build
  end
  local main = { modes = { BUILD = LoadModule() }, popups = {} }
  function main:SetMode(mode, _, _, xml) self.newMode, self.xml = mode, xml end
  __mainObject__ = { main = main }
  function __mainObject__:OnFrame()
    local ok, err = pcall(function()
      if main.mode then main.modes[main.mode]:Shutdown() end
      main.mode, main.newMode = main.newMode, nil
      main.modes[main.mode]:Init(main.xml)
    end)
    if not ok then self.promptMsg = err end
  end
`;

it('calculates the next build after one that failed, and never reports the numbers of an earlier one', async () => {
  const lua = await LuaEngine.create({ version: '5.2.4', wasmSource: fs.readFileSync(resolveLua52WasmPath()) });
  lua.doString(FAKE_POB);
  lua.doString(POB_LUA_BRIDGE_SCRIPT);
  const calculate = (xml: string) => JSON.parse(lua.call('__poetoolkit_calculate', xml, '1') as string);
  expect(calculate('10')).toMatchObject({ runtimeVersion: '1' });
  expect(() => calculate('broken')).toThrow('root element missing');
  expect(calculate('20')).toMatchObject({ runtimeVersion: '1' });
  expect(() => calculate('refused')).toThrow('cannot load the build');
  expect(calculate('30')).toMatchObject({ runtimeVersion: '1' });
});
