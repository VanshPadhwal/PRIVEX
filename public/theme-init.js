// Apply the saved theme mode before first paint (hybrid by default). Mirrors readMode() in UiContext.
// Kept as a static file (not inline) so the Content-Security-Policy can forbid inline scripts.
(function () {
  var m = 'hybrid';
  try {
    var s = localStorage.getItem('privex.themeMode');
    if (s === 'hybrid' || s === 'light' || s === 'dark') m = s;
    else if (localStorage.getItem('privex.theme') === 'dark') m = 'dark';
  } catch (e) {
    // storage unavailable (private mode, blocked site data): keep the default
  }
  document.documentElement.dataset.theme = m;
  if (m === 'dark') document.documentElement.classList.add('dark');
})();
