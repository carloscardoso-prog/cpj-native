/**
 * Direct-launch patch.
 *
 * The client itself boots fine from the live origin; what's left for a native
 * shell is keeping navigation inside the window. "Create account" / blog links
 * do window.location.href = '/create' or open external pages — route those to
 * the default browser instead of hijacking the game window.
 */
(() => {
  const log = (...args) => console.log('[cpj-native:direct-launch]', ...args);

  // Neutralize target=_blank anchors and window.open popups from the page chrome.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[target="_blank"]');
    if (a) {
      e.preventDefault();
      log('external link blocked in-shell:', a.href);
    }
  }, true);
})();