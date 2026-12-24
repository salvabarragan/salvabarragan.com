
const hero = document.querySelector('#inicio');
const mark = hero.querySelector('.orb img');
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
function moveLogo(x, y) {
  mark.style.setProperty('--x', x + 'px');
  mark.style.setProperty('--y', y + 'px');
}
hero.addEventListener('pointermove', event => {
  if (!motion.matches || event.pointerType !== 'mouse') return;
  const box = hero.getBoundingClientRect();
  moveLogo(((event.clientX - box.left) / box.width - .5) * 22,
           ((event.clientY - box.top) / box.height - .5) * 22);
});
hero.addEventListener('pointerleave', () => moveLogo(0, 0));
motion.addEventListener('change', () => moveLogo(0, 0));
