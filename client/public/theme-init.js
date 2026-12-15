// Picks light or dark before the first paint (no flash). A file instead of an inline <script>, so the
// Content-Security-Policy can allow only Camp's own scripts (nginx.conf).
try {
  var p = localStorage.getItem('camp-theme');
  var dark = p === 'dark' || ((p === null || p === 'system') && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch (e) {}
