const $ = selector => document.querySelector(selector);
let launching = false;

async function launch(game) {
  if (launching) return;
  launching = true;
  const error = $('#setup-error');
  error.textContent = '';
  try {
    if (game.form) {
      const consoleModule = await import('./dosbox.js');
      game.machine = consoleModule.settings(game.form);
      game.keyboard = consoleModule.dosKeys;
      game.connect = consoleModule.connectConsole;
    }
    const { start } = await import('./player.js');
    await start(game);
  } catch (cause) {
    error.textContent = cause.message || '播放器加载失败，请刷新后重试。';
  } finally {
    launching = false;
  }
}

$('#machine').onsubmit = event => {
  event.preventDefault();
  launch({ title: 'DOSBox', form: event.target });
};
$('#machine').onreset = () => { $('#setup-error').textContent = ''; };
for (const button of document.querySelectorAll('.game')) {
  button.onclick = () => launch({ file: button.dataset.file, title: button.querySelector('strong').textContent });
}
function openRom(rom) {
  if (rom) launch({ rom, title: rom.name });
}
$('#choose').onclick = () => $('#rom').click();
$('#rom').onchange = event => {
  openRom(event.target.files[0]);
  event.target.value = '';
};
const drop = $('#drop');
drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = event => {
  event.preventDefault();
  drop.classList.remove('over');
  openRom(event.dataTransfer.files[0]);
};
