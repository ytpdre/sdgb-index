// JSNES masks the high address bit on cartridge reads. Keep RAM freezes
// separate so that a code targeting $0012 never patches ROM at $8012.
export function parseCode(text) {
  const code = text.trim().toUpperCase();
  if (/^[APZLGITYEOXUKSVN]{6}([APZLGITYEOXUKSVN]{2})?$/.test(code)) return { code };
  const match = /^([\dA-F]{4})(?::|-01-)([\dA-F]{2})(?:\?([\dA-F]{2}))?$/.exec(code);
  if (!match) throw new Error('请输入 6 或 8 位 Game Genie 码，或十六进制地址码。');
  const [, address, data, compare] = match;
  const addr = parseInt(address, 16);
  if (addr > 0x07ff && addr < 0x8000) throw new Error('地址范围为 RAM 0000–07FF 或 ROM 8000–FFFF。');
  return {
    code: `${address}:${data}${compare ? '?' + compare : ''}`,
    addr, value: parseInt(data, 16), key: compare ? parseInt(compare, 16) : undefined,
  };
}

export function createCheats(nes) {
  const freezes = [];
  return {
    update(entries) {
      freezes.length = 0;
      nes.gameGenie.removeAllCodes();
      for (const entry of entries) {
        if (!entry.enabled) continue;
        const { code, addr, value, key } = entry;
        if (addr === undefined) nes.gameGenie.addCode(code);
        else if (addr < 0x8000) freezes.push(entry);
        else nes.gameGenie.addPatch(addr & 0x7fff, value, key);
      }
    },
    beforeFrame() {
      for (const { addr, value, key } of freezes) {
        if (key === undefined || nes.cpu.mem[addr] === key) nes.cpu.mem[addr] = value;
      }
    },
  };
}

export function mountCheats(panel, game, cheats) {
  const entries = game.cheats ??= new Map();
  const form = panel.querySelector('form');
  const input = form.querySelector('input');
  const list = panel.querySelector('ul');
  const error = panel.querySelector('[role=alert]');
  const example = panel.querySelector('.example');
  const preset = {
    'starfall.nes': ['锁定三颗心', '0012:03'],
    'orchard.nes': ['慢速移动', '0014:18'],
  }[game.file];
  example.textContent = preset ? `添加示例 · ${preset.join(' ')}` : '';
  example.hidden = !preset;
  example.onclick = () => {
    input.value = preset[1];
    form.requestSubmit();
  };
  function sync() {
    cheats.update(entries.values());
    const count = [...entries.values()].filter(entry => entry.enabled).length;
    panel.querySelector('summary').textContent = count ? `金手指 · 已启用 ${count} 条` : '金手指';
    error.textContent = '';
  }
  function row(entry) {
    const item = document.createElement('li');
    const label = document.createElement('label');
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = entry.enabled;
    toggle.onchange = () => { entry.enabled = toggle.checked; sync(); };
    label.append(toggle, ' ' + entry.code);
    const remove = document.createElement('button');
    remove.textContent = '删除';
    remove.setAttribute('aria-label', `删除 ${entry.code}`);
    remove.onclick = () => { entries.delete(entry.code); item.remove(); sync(); };
    item.append(label, remove);
    list.append(item);
  }
  form.onsubmit = event => {
    event.preventDefault();
    try {
      const entry = parseCode(input.value);
      if (entries.has(entry.code)) throw new Error('这条金手指已在列表中。');
      entry.enabled = true;
      entries.set(entry.code, entry);
      row(entry);
      sync();
      input.value = '';
      document.querySelector('dialog canvas').focus({ preventScroll: true });
    } catch (err) { error.textContent = err.message; }
  };
  input.value = '';
  list.replaceChildren();
  entries.forEach(row);
  sync();
  panel.hidden = false;
  return () => {
    form.onsubmit = example.onclick = null;
    list.replaceChildren();
    panel.hidden = true;
    panel.open = false;
  };
}
