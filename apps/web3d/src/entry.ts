import './preboot.js';

// ?gallery=unit_ shows models on a table for review; everything else is the full game.
if (new URLSearchParams(location.search).has('gallery')) {
  document.body.replaceChildren();
  void import('./gallery.js');
} else {
  void import('../../web/src/main.js');
}
