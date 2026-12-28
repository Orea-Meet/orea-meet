(function() {
  try {
    var saved = localStorage.getItem('orea_theme');
    var theme = saved === 'dark' ? 'dark' : 'light';
    var root = document.documentElement;
    root.classList.remove('theme-liquid');
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#060A11' : '#F5F5F7');
  } catch(e) {}
})();
