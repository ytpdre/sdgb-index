// Queue short PCM blocks on the audio clock, limiting latency after a slow frame.
export function soundOutput() {
  if (!window.AudioContext) return null;
  const context = new AudioContext();
  let next = 0;
  return {
    rate: context.sampleRate,
    close: () => context.close(),
    play(samples, rate) {
      const now = context.currentTime;
      if (!rate || !samples.length || context.state !== 'running' || next > now + .15) return;
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      if (next < now) next = now + .04;
      source.start(next);
      next += samples.length / rate;
    },
  };
}

export async function dos(bytes, ctx, audio, fail, keyboard) {
  await import('./vendor/emulators.js');
  window.emulators.pathPrefix = '/retro/vendor/';
  const ci = await window.emulators.dosboxWorker(bytes, { audioWorklet: false });
  const keys = keyboard ?? { ArrowLeft: 263, ArrowRight: 262, Space: 32, KeyP: 80 };
  let image;
  ci.events().onFrame((rgb, rgba) => {
    if (!image || image.width !== ci.width() || image.height !== ci.height()) {
      ctx.canvas.width = ci.width();
      ctx.canvas.height = ci.height();
      image = ctx.createImageData(ci.width(), ci.height());
    }
    if (rgba) image.data.set(rgba);
    else if (rgb) {
      for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
        image.data[j] = rgb[i];
        image.data[j + 1] = rgb[i + 1];
        image.data[j + 2] = rgb[i + 2];
        image.data[j + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  ci.events().onSoundPush(samples => audio?.play(samples, ci.soundFrequency()));
  ci.events().onExit(() => fail('DOSBox 已退出。'));
  return {
    ci, keys, input: (key, down) => ci.sendKeyEvent(keys[key], down),
    pause: paused => paused ? ci.pause() : ci.resume(),
    stop: () => ci.exit(),
  };
}

export async function fc(bytes, ctx, audio, fail) {
  const size = 16 + (bytes[6] & 4 ? 512 : 0) + bytes[4] * 16384 + bytes[5] * 8192;
  if (bytes.length < 16 || bytes[0] !== 78 || bytes[1] !== 69 || bytes[2] !== 83 || bytes[3] !== 26 || !bytes[4] || bytes.length < size) {
    throw new Error('无法读取卡带，请选择完整、未压缩的 .nes 文件。');
  }
  const { default: { NES } } = await import('./vendor/jsnes.js');
  const { createCheats, mountCheats } = await import('./cheats.js');
  const keys = { KeyX: 0, KeyZ: 1, ShiftRight: 2, ShiftLeft: 2, Enter: 3, ArrowUp: 4, ArrowDown: 5, ArrowLeft: 6, ArrowRight: 7 };
  ctx.canvas.width = 256;
  ctx.canvas.height = 240;
  const image = ctx.createImageData(256, 240);
  const pixels = new Uint32Array(image.data.buffer);
  const block = new Float32Array(1024);
  let cursor = 0;
  const nes = new NES({
    sampleRate: audio?.rate || 44100,
    emulateSound: !!audio,
    onAudioSample(left, right) {
      block[cursor++] = (left + right) / 2;
      if (cursor === block.length) {
        audio?.play(block, audio.rate);
        cursor = 0;
      }
    },
    onFrame(frame) {
      for (let i = 0; i < frame.length; i++) pixels[i] = frame[i] | 0xff000000;
      ctx.putImageData(image, 0, 0);
    },
  });
  try { nes.loadROM(bytes); }
  catch { throw new Error('无法载入此卡带，请检查 ROM 格式或芯片兼容性。'); }
  const cheats = createCheats(nes);
  // A short tap can start and finish between two frames. Let the console
  // sample every press at least once before releasing it.
  const pressed = new Set();
  const releases = new Set();
  let id, next;
  function tick(now) {
    next = Math.max(next ?? now, now - 50);
    try {
      while (now >= next) {
        cheats.beforeFrame();
        nes.frame();
        for (const button of releases) nes.buttonUp(1, button);
        releases.clear();
        pressed.clear();
        next += 1000 / 60;
      }
      id = requestAnimationFrame(tick);
    } catch { fail('卡带运行出错，请尝试其他 ROM。'); }
  }
  id = requestAnimationFrame(tick);
  return {
    keys,
    mountCheats: (panel, game) => mountCheats(panel, game, cheats),
    input(key, down) {
      const button = keys[key];
      if (down) {
        pressed.add(button);
        releases.delete(button);
        nes.buttonDown(1, button);
      } else if (pressed.has(button)) releases.add(button);
      else nes.buttonUp(1, button);
    },
    pause(paused) {
      cancelAnimationFrame(id);
      next = undefined;
      if (!paused) id = requestAnimationFrame(tick);
    },
    stop: () => cancelAnimationFrame(id),
  };
}
