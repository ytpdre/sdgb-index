// js-dos uses GLFW key codes. DOSBox interprets these as physical US keys.
export const dosKeys = {
  Space: 32, Quote: 39, Comma: 44, Minus: 45, Period: 46, Slash: 47, Semicolon: 59,
  Equal: 61, BracketLeft: 91, Backslash: 92, BracketRight: 93, Backquote: 96,
  Escape: 256, Enter: 257, Tab: 258, Backspace: 259, Insert: 260, Delete: 261,
  ArrowRight: 262, ArrowLeft: 263, ArrowDown: 264, ArrowUp: 265, PageUp: 266,
  PageDown: 267, Home: 268, End: 269, CapsLock: 280, ScrollLock: 281, NumLock: 282,
  PrintScreen: 283, Pause: 284, NumpadDecimal: 330, NumpadDivide: 331,
  NumpadMultiply: 332, NumpadSubtract: 333, NumpadAdd: 334, NumpadEnter: 335,
  ShiftLeft: 340, ControlLeft: 341, AltLeft: 342, ShiftRight: 344, ControlRight: 345, AltRight: 346,
};
for (let i = 0; i < 26; i++) dosKeys['Key' + String.fromCharCode(65 + i)] = 65 + i;
for (let i = 0; i < 10; i++) {
  dosKeys['Digit' + i] = 48 + i;
  dosKeys['Numpad' + i] = 320 + i;
}
for (let i = 1; i <= 12; i++) dosKeys['F' + i] = 289 + i;

// A DOS FAT12 volume: two 9-sector FATs, 224 root entries and 18 sectors/track.
export function blankFloppy() {
  const bytes = new Uint8Array(1440 * 1024);
  bytes.set([0xeb, 0x3c, 0x90]);
  bytes.set(new TextEncoder().encode('MSDOS5.0'), 3);
  bytes.set([0, 2, 1, 1, 0, 2, 224, 0, 64, 11, 240, 9, 0, 18, 0, 2, 0], 11);
  bytes.set([0x29, 1, 0, 0, 0], 38);
  bytes.set(new TextEncoder().encode('NO NAME    FAT12   '), 43);
  bytes.set([0xcd, 0x18], 62);
  bytes.set([0x55, 0xaa], 510);
  for (const offset of [512, 5120]) bytes.set([0xf0, 0xff, 0xff], offset);
  return bytes;
}

function checkFloppy(file, letter) {
  if (![160, 180, 320, 360, 720, 1200, 1440, 2880].includes(file.size / 1024)) {
    throw new Error(`${letter}: 请选择标准大小的原始软盘镜像，例如 720 KB 或 1.44 MB。`);
  }
}

export function settings(form) {
  const controls = form.elements;
  const boot = controls.boot.value === 'floppy';
  const a = controls.floppyA.files[0];
  const b = controls.floppyB.files[0];
  const iso = controls.iso.files[0];
  if (boot && !a) throw new Error('请为 A: 选择可引导的软盘镜像。');
  const blank = !a && controls.blank.checked;
  const media = new Map();
  for (const [letter, file] of [['A', a], ['B', b]]) {
    if (!file) continue;
    checkFloppy(file, letter);
    media.set(`DISK${letter}.IMG`, file);
  }
  if (iso) media.set('CDROM.ISO', iso);
  for (const file of [...controls.files.files, ...controls.folder.files]) {
    const path = (file.webkitRelativePath || file.name).toUpperCase();
    if (path.split('/').some(part => !part || /^\.+$/.test(part) || part === '.JSDOS' || /[:\\\x00-\x1f]/.test(part))) {
      throw new Error('请检查目录和文件名。');
    }
    if (media.has(path) || ['DISKA.IMG', 'DISKB.IMG', 'CDROM.ISO'].includes(path)) {
      throw new Error(`C: 文件名重复或已保留，请重命名 ${path}。`);
    }
    media.set(path, file);
  }
  if ([...media.values()].reduce((size, file) => size + file.size, 0) > 256 * 1024 ** 2) {
    throw new Error('所选文件总计超过 256 MB，请减少文件。');
  }
  const commands = ['@echo off', 'mount c .', 'c:', 'cls'];
  if (boot) commands.push('boot c:\\diska.img' + (b ? ' c:\\diskb.img' : ''));
  else {
    if (a || blank) commands.push('imgmount a c:\\diska.img -t floppy');
    if (b) commands.push('imgmount b c:\\diskb.img -t floppy');
    if (iso) commands.push('imgmount d c:\\cdrom.iso -t iso');
    commands.push('echo DOSBox ready. Type HELP for commands.');
  }
  const config = `[dosbox]
machine=svga_s3
memsize=${controls.memory.value}
[cpu]
core=normal
cycles=${controls.cycles.value}
[mixer]
rate=44100
[autoexec]
${commands.join('\n')}
`;
  return { boot, async load() {
    const entries = [config];
    if (blank) entries.push({ path: 'DISKA.IMG', contents: blankFloppy() });
    for (const [path, file] of media) entries.push({ path, contents: new Uint8Array(await file.arrayBuffer()) });
    return entries;
  } };
}

const shifted = '~!@#$%^&*()_+{}|:"<>?';
const plain = "`1234567890-=[]\\;',./";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function typeLine(run, text) {
  if (/[^ -~]/.test(text)) throw new Error('命令只支持英文、数字和半角符号。');
  const ci = run.engine.ci;
  for (const char of text + '\n') {
    if (run.stopped || run.paused) return;
    const index = shifted.indexOf(char);
    const shift = index >= 0 || /[A-Z]/.test(char);
    const key = char === '\n' ? 257 : (index >= 0 ? plain[index] : char.toUpperCase()).charCodeAt(0);
    if (shift) ci.sendKeyEvent(340, true);
    ci.sendKeyEvent(key, true);
    await delay(22);
    if (run.stopped) return;
    ci.sendKeyEvent(key, false);
    if (shift) ci.sendKeyEvent(340, false);
    await delay(15);
  }
}

function* paths(node, prefix = '') {
  for (const child of node.nodes) {
    if (child.name === '.jsdos') continue;
    if (child.nodes) yield* paths(child, prefix + child.name + '/');
    else yield prefix + child.name;
  }
}

export function connectConsole(run, canvas, dialog, machine) {
  const ci = run.engine.ci;
  const $ = selector => dialog.querySelector(selector);
  const command = $('#command input');
  const picker = $('#export select');
  const note = $('#console-note');
  const focus = () => canvas.focus({ preventScroll: true });
  command.value = note.textContent = '';
  $('#export').hidden = true;
  $('#command button').disabled = false;
  $('#command').onsubmit = async event => {
    event.preventDefault();
    if (run.paused || run.typing) return;
    run.typing = true;
    $('#command button').disabled = true;
    note.textContent = '';
    try {
      await typeLine(run, command.value);
      if (!run.stopped) command.value = '';
    } catch (error) { note.textContent = error.message; }
    finally {
      run.typing = false;
      if (!run.stopped) $('#command button').disabled = false;
    }
  };
  $('#esc').onclick = () => { if (!run.paused) ci.simulateKeyPress(256); focus(); };
  const swap = $('#swap-form');
  let diskNumber = 0;
  swap.reset();
  swap.hidden = true;
  $('#swap').hidden = machine.boot;
  $('#swap').onclick = () => { swap.hidden = !swap.hidden; };
  swap.onsubmit = async event => {
    event.preventDefault();
    if (run.paused || run.typing) return;
    run.typing = true;
    const letter = $('#swap-form select').value;
    const file = $('#swap-form input').files[0];
    try {
      checkFloppy(file, letter);
      const tree = await ci.fsTree();
      const names = new Set([...paths(tree)].map(name => name.toUpperCase()));
      let path;
      do { path = `FD${letter}${++diskNumber}.IMG`; } while (names.has(path));
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (run.stopped) return;
      await ci.fsWriteFile(path, bytes);
      note.textContent = '正在换盘…';
      for (const line of [`mount -u ${letter}`, 'rescan', `imgmount ${letter} c:\\${path} -t floppy`]) {
        if (run.stopped || run.paused) return;
        await typeLine(run, line.toLowerCase());
        await delay(120);
      }
      if (run.stopped) return;
      note.textContent = `${letter}: 新镜像为 ${path}，请查看 DOS 挂载结果。`;
      swap.hidden = true;
      focus();
    } catch (error) { note.textContent = error.message; }
    finally { run.typing = false; }
  };
  $('#browse').onclick = async () => {
    $('#export').hidden = true;
    try {
      const tree = await ci.fsTree();
      if (run.stopped) return;
      const names = [...paths(tree)];
      picker.replaceChildren(...names.map(path => new Option(path, path)));
      $('#export').hidden = names.length === 0;
      note.textContent = names.length ? '先在 DOS 中保存并关闭文件，再下载副本。' : '当前没有可导出的文件。';
    } catch { note.textContent = '读取目录失败，请重试。'; }
  };
  $('#export').onsubmit = async event => {
    event.preventDefault();
    const path = picker.value;
    try {
      const data = await ci.fsReadFile(path);
      if (run.stopped) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
      link.download = path.split('/').pop();
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch { note.textContent = '下载失败，请刷新文件清单。'; }
  };
  $('#full').hidden = !document.fullscreenEnabled;
  $('#full').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await canvas.requestFullscreen();
    focus();
  };
  canvas.oncontextmenu = event => event.preventDefault();
  canvas.onpointermove = event => {
    if (run.paused) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    const coord = (pos, size, pixels) => Math.min(1, Math.max(0, .5 + (pos - size / 2) / (pixels * scale)));
    ci.sendMouseMotion(coord(event.clientX - rect.left, rect.width, canvas.width), coord(event.clientY - rect.top, rect.height, canvas.height));
  };
  canvas.onpointerdown = event => {
    focus();
    if (run.paused) return;
    canvas.setPointerCapture(event.pointerId);
    ci.sendMouseButton(event.button === 2 ? 1 : event.button === 1 ? 2 : 0, true);
  };
  canvas.onlostpointercapture = () => { for (const button of [0, 1, 2]) ci.sendMouseButton(button, false); };
}
