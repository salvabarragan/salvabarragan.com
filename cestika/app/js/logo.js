// Los trazados originales se sirven directamente desde el kit.
export function mark(name = 'logo') {
  return `<span class="cv ${name}"><img src="logos/${name}.svg" alt="Cestika"><img src="logos/${name}-dark.svg" alt="Cestika"></span>`;
}
