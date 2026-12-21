(() => {
  const root = document.documentElement;
  const storageKey = "chuxue-theme";
  let saved;
  try {
    saved = localStorage.getItem(storageKey);
  } catch {
    // Keep the default palette when storage is unavailable.
  }

  let toggle;
  function apply(theme) {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    const color = document.querySelector('meta[name="theme-color"]');
    color.content = color.dataset[theme];
    if (toggle) {
      const label = theme === "dark" ? "切换到亮色模式" : "切换到暗色模式";
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
    }
  }

  apply(saved === "light" ? "light" : "dark");

  document.addEventListener("DOMContentLoaded", () => {
    toggle = document.getElementById("theme-toggle");
    apply(root.dataset.theme);
    toggle.addEventListener("click", () => {
      saved = root.dataset.theme === "dark" ? "light" : "dark";
      apply(saved);
      try {
        localStorage.setItem(storageKey, saved);
      } catch {
        // Keep the selected theme for this page.
      }
    });
    root.classList.add("has-js");
  });
})();
