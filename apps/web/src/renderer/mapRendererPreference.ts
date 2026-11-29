const preferenceKey = 'meridian-canvas-renderer';

export function prefersCanvasMap() {
  const override = new URL(location.href).searchParams.get('renderer');
  if (override === 'canvas' || override === 'auto') return override === 'canvas';
  try { return localStorage.getItem(preferenceKey) === 'true'; }
  catch { return false; }
}

export function setCanvasMapPreference(enabled: boolean) {
  const url = new URL(location.href);
  try {
    localStorage.setItem(preferenceKey, String(enabled));
    url.searchParams.delete('renderer');
  } catch {
    url.searchParams.set('renderer', enabled ? 'canvas' : 'auto');
  }
  history.replaceState(history.state, '', url);
}
