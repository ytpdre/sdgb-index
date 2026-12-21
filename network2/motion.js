const sheet = document.body;
const reticle = document.querySelector('.reticle');
const motion = matchMedia('(any-pointer: fine) and (prefers-reduced-motion: no-preference)');
let x = 0, y = 0, targetX = 0, targetY = 0;
let frame;

function draw() {
  x += (targetX - x) * .16;
  y += (targetY - y) * .16;
  reticle.style.transform = `translate(${x}px, ${y}px)`;
  sheet.style.setProperty('--x', `${(x / innerWidth - .5) * 18}px`);
  sheet.style.setProperty('--y', `${(y / innerHeight - .5) * 12}px`);
  frame = Math.hypot(targetX - x, targetY - y) > .1 ? requestAnimationFrame(draw) : null;
}

function follow(event) {
  if (!motion.matches || event.pointerType !== 'mouse') return;
  if (event.clientX <= 0 || event.clientY <= 0) return reset();
  targetX = event.clientX;
  targetY = event.clientY;
  if (reticle.hidden) {
    x = targetX;
    y = targetY;
    reticle.hidden = false;
  }
  if (!frame) frame = requestAnimationFrame(draw);
}

function reset() {
  cancelAnimationFrame(frame);
  frame = null;
  reticle.hidden = true;
  sheet.style.removeProperty('--x');
  sheet.style.removeProperty('--y');
}

document.addEventListener('pointermove', follow);
document.documentElement.addEventListener('pointerleave', reset);
window.addEventListener('blur', reset);
motion.addEventListener('change', reset);
