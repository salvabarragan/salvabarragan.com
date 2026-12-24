const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const device = appleMobile ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';
  document.getElementById(device).open = true;
