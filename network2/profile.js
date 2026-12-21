const profile = document.querySelector('.profile');
const links = [...profile.querySelectorAll('.chapters a')];
const sections = links.map(link => document.querySelector(link.hash));
const character = profile.querySelector('.character');
const animal = character.querySelector('.animal');
const horizon = character.querySelector('.horizon');
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const characters = [
  ['frog', '91DFFF'],
  ['spider', 'FFC184'],
  ['fish', '75F4D6'],
  ['owl', 'D1B9FF'],
  ['rabbit', 'FFCEEA'],
];
let chapter = 0;
let current = 0;

function showCharacter(index) {
  if (current === index) return;
  current = index;
  const [name, color] = characters[index];
  profile.dataset.animal = name;
  profile.style.setProperty('--ink', '#' + color);
  animal.setAttribute('href', `/art/characters.svg#${name}`);
  character.querySelector('.animal-name').textContent = name;
  character.querySelector('.animal-color').textContent = color;
  if (motion.matches) {
    animal.animate([
      { transform: 'translateY(26px) scale(.82)', opacity: 0 },
      { transform: 'translateY(-4px) scale(1.04)', opacity: 1, offset: .68 },
      { transform: 'none' },
    ], { duration: 500, easing: 'cubic-bezier(.25,.7,.35,1)' });
    horizon.animate([
      { transform: 'scale(.88) translateY(8%)', opacity: .35 },
      { transform: 'scale(1.05)', opacity: 1, offset: .55 },
      { transform: 'none' },
    ], {
      duration: 830, easing: 'cubic-bezier(.2,.8,.25,1)',
    });
  }
}

function followReading() {
  const atEnd = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  const next = atEnd ? sections.length - 1 :
    sections.findLastIndex(section => section.getBoundingClientRect().top <= Math.max(110, innerHeight * .35));
  if (next < 0 || chapter === next) return;
  links[chapter].removeAttribute('aria-current');
  links[next].setAttribute('aria-current', 'location');
  chapter = next;
  showCharacter(chapter);
}

character.disabled = false;
character.addEventListener('click', () => showCharacter((current + 1) % characters.length));
window.addEventListener('scroll', followReading, { passive: true });
window.addEventListener('resize', followReading);
followReading();
