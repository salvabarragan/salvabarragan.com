(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    let choice;
    try { choice = localStorage.getItem('cestika:theme'); } catch {}
    document.documentElement.dataset.theme = choice || (system.matches ? 'dark' : 'light');
  }
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', apply);
})();