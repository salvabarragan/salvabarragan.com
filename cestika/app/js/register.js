// Registro del service worker (PWA). No afecta al resto de la app.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(err => console.warn('SW no registrado:', err));
  });
}
