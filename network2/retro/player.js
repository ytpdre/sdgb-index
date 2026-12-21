import { dos, fc, soundOutput } from './engines.js';

const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
const status = $('#status');
const held = new Set();
let current, session;

function input(key, down) {
  const engine = session?.engine;
  if (!engine || session.paused || !(key in engine.keys) || held.has(key) === down) return;
  if (down) held.add(key);
  else held.delete(key);
  engine.input(key, down);
  $(`[data-key="${key}"]`)?.classList.toggle('held', down);
}
function release() {
  for (const key of held) input(key, false);
}
for (const event of ['keydown', 'keyup']) {
  window.addEventListener(event, e => {
    if (!session?.engine || e.metaKey || !(e.code in session.engine.keys)) return;
    if (e.type === 'keydown' && e.target.closest('#cheats')) return;
    if (current.machine || current.keyboard) {
      if (e.type === 'keydown' && (!e.target.matches('canvas') || session.typing)) return;
    } else if (e.altKey || e.ctrlKey) return;
    if (e.type === 'keydown' && e.target.matches('button') && ['Enter', 'Space'].includes(e.code)) return;
    e.preventDefault();
    if (!e.repeat) input(e.code, e.type === 'keydown');
  });
}
window.addEventListener('blur', release);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && session?.engine && !session.paused) pause();
});

function controls(isDos, freedoom) {
  const groups = isDos && !freedoom ? [[['ArrowLeft', '←'], ['ArrowRight', '→']], [['Space', '空格']]] : [
    [['ArrowUp', '↑'], ['ArrowLeft', '←'], ['ArrowRight', '→'], ['ArrowDown', '↓']],
    freedoom ? [['Escape', 'Esc'], ['Enter', 'Enter']] : [['ShiftLeft', 'Select'], ['Enter', 'Start']],
    freedoom ? [['Space', '用'], ['ControlLeft', '攻']] : [['KeyZ', 'B'], ['KeyX', 'A']],
  ];
  $('#pad').replaceChildren(...groups.map((keys, index) => {
    const group = document.createElement('div');
    if (!isDos || freedoom) group.className = ['directions', 'system', 'actions'][index];
    for (const [key, label] of keys) {
      const button = document.createElement('button');
      button.dataset.key = key;
      button.textContent = label;
      button.onpointerdown = event => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        input(key, true);
      };
      button.onlostpointercapture = () => input(key, false);
      button.oncontextmenu = event => event.preventDefault();
      group.append(button);
    }
    return group;
  }));
}

function pause() {
  release();
  session.paused = !session.paused;
  session.engine.pause(session.paused);
  status.textContent = session.paused ? '已暂停' : '';
  $('#pause').textContent = session.paused ? '继续' : '暂停';
  $('canvas').focus();
}
function stop() {
  release();
  const run = session;
  session = null;
  if (!run) return;
  run.stopped = true;
  run.controller.abort();
  run.unmountCheats?.();
  run.engine?.stop();
  run.audio?.close();
}
async function download(game, signal) {
  const response = await fetch('games/' + game.file, { signal });
  if (!response.ok) throw new Error('游戏文件加载失败，请稍后重试。');
  const size = Number(response.headers.get('content-length'));
  if (!response.body || size < 1024 * 1024) return response.blob();
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (!signal.aborted) status.textContent = `下载中 ${Math.min(100, Math.floor(100 * received / size))}%`;
  }
  return new Blob(chunks);
}

// BOOM starts in DOS text mode. Wait for the first game frame before
// handing control to the player or closing the emulator during startup.
function freedoomReady(ci) {
  return new Promise(resolve => {
    let timeout = setTimeout(finish, 10000);
    function finish() {
      clearTimeout(timeout);
      timeout = null;
      resolve();
    }
    ci.events().onFrame(() => {
      if (timeout && ci.width() === 320 && ci.height() === 200) finish();
    });
    ci.events().onExit(finish);
  });
}

export async function start(game) {
  stop();
  current = game;
  const run = session = { controller: new AbortController() };
  const freedoom = game.file === 'freedoom.jsdos';
  if (freedoom) game.keyboard = {
    ArrowUp: 265, ArrowDown: 264, ArrowLeft: 263, ArrowRight: 262,
    Enter: 257, Escape: 256, ControlLeft: 341, ControlRight: 345, Space: 32,
    ShiftLeft: 340, ShiftRight: 344, AltLeft: 342, Tab: 258, KeyY: 89, KeyN: 78,
    Digit1: 49, Digit2: 50, Digit3: 51, Digit4: 52, Digit5: 53, Digit6: 54, Digit7: 55,
  };
  const isDos = game.machine || game.file?.endsWith('.jsdos');
  const canvas = $('canvas').cloneNode();
  $('canvas').replaceWith(canvas);
  $('#title').textContent = game.title;
  dialog.classList.toggle('machine', !!game.machine);
  $('#console-tools').hidden = true;
  $('#reset').textContent = game.machine ? '重启' : '重来';
  if (game.machine) {
    $('#guide').textContent = '点击画面使用键盘和鼠标。重启或关闭前请导出文件，修改不会自动保存。';
    canvas.setAttribute('aria-label', 'DOSBox 命令行');
    $('#pad').replaceChildren();
  } else {
    canvas.setAttribute('aria-label', '游戏画面');
    $('#guide').textContent = isDos ? '← → 移动 · 空格开始或发球' : '方向键移动 · X / Z 对应 A / B · 回车 Start · Shift Select';
    if (freedoom) $('#guide').textContent = 'Esc 菜单 · 回车确认 · 方向键移动 · Ctrl 攻击 · 空格互动 · Shift 奔跑';
    controls(isDos, freedoom);
  }
  $('#pause').textContent = '暂停';
  $('#pause').disabled = $('#reset').disabled = true;
  status.classList.add('loading');
  status.textContent = '载入中…';
  if (!dialog.open) dialog.showModal();
  canvas.focus();
  function fail(message) {
    if (session !== run) return;
    if (game.cheats && [...game.cheats.values()].some(entry => entry.enabled)) {
      for (const entry of game.cheats.values()) entry.enabled = false;
      message = '卡带运行出错，已停用金手指。请点击重来。';
    }
    stop();
    $('#console-tools').hidden = true;
    status.classList.remove('loading');
    status.textContent = message;
    $('#pause').disabled = true;
    $('#reset').disabled = false;
  }
  function showPlayer(engine) {
    if (session !== run) return engine.stop();
    run.engine = engine;
    if (engine.mountCheats) run.unmountCheats = engine.mountCheats($('#cheats'), game);
    if (game.machine) {
      game.connect(run, canvas, dialog, game.machine);
      $('#console-tools').hidden = false;
    }
    status.classList.remove('loading');
    status.textContent = '';
    $('#pause').disabled = $('#reset').disabled = false;
  }
  try {
    run.audio = soundOutput();
    let source = game.rom;
    if (source && (source.size > 8 * 1024 * 1024 || !/\.nes$/i.test(source.name))) {
      return fail('请选择不超过 8 MB 的 .nes 文件。');
    }
    if (!source && !game.machine) {
      game.bundle ??= await download(game, run.controller.signal);
      source = game.bundle;
      if (session !== run) return;
      if (freedoom) status.textContent = '正在启动 Freedoom…';
    }
    const bytes = game.machine ? await game.machine.load() : new Uint8Array(await source.arrayBuffer());
    if (session !== run) return;
    const engine = await (isDos ? dos : fc)(bytes, canvas.getContext('2d'), run.audio, fail, game.keyboard);
    if (freedoom) {
      // Closing the dialog during startup should allow another game to launch immediately.
      freedoomReady(engine.ci).then(() => showPlayer(engine));
    } else {
      showPlayer(engine);
    }
  } catch (error) {
    if (run.stopped) return;
    console.error(error);
    fail(/[\u4e00-\u9fff]/.test(error.message) ? error.message : '启动失败，请刷新页面后重试。');
  }
}

dialog.oncancel = event => { if (current?.keyboard) event.preventDefault(); };
$('#pause').onclick = pause;
$('#reset').onclick = () => start(current);
$('#close').onclick = () => dialog.close();
dialog.onclose = () => {
  // A queued close event can arrive after another game has already opened.
  if (dialog.open) return;
  stop();
  current = null;
};
