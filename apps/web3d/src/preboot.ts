// Runs before the 2D game's main module. The 3D build has no offline worker of its own,
// and artifact frames refuse service workers, so never try to register one.
if ('serviceWorker' in navigator) {
  try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch { /* read-only in some browsers */ }
}
