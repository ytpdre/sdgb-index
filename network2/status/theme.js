// Apply the saved palette before the first paint, even on a slow connection.
try {
  const saved = localStorage.getItem('mai.theme');
  if (saved === 'dark' || saved === 'light') document.documentElement.dataset.theme = saved;
} catch { /* Storage is optional. */ }
