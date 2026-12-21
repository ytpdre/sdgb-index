(() => {
  const status = document.querySelector('.copy-status');
  if (navigator.clipboard?.writeText) {
    for (const button of document.querySelectorAll('.copy-image')) {
      const card = button.closest('figure');
      const name = card.querySelector('.image-card-name').textContent;
      button.hidden = false;
      button.setAttribute('aria-label', `复制 ${name} 的链接`);
      let timer;
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(card.querySelector('a').href);
          status.textContent = `已复制 ${name} 的链接`;
          button.classList.add('copied');
          clearTimeout(timer);
          timer = setTimeout(() => button.classList.remove('copied'), 1800);
        } catch {
          const path = card.querySelector('.image-card-path');
          path.textContent = card.querySelector('a').href;
          window.getSelection().selectAllChildren(path);
          status.textContent = '请手动复制选中的链接';
        }
      });
    }
  }
  const load = image => {
    image.src = image.dataset.src;
    delete image.dataset.src;
  };
  const previews = document.querySelectorAll('.image-card-preview');
  if (!('IntersectionObserver' in window)) {
    previews.forEach(preview => load(preview.querySelector('img')));
    return;
  }
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      load(target.querySelector('img'));
    }
  }, { rootMargin: '120px' });
  previews.forEach(preview => observer.observe(preview));
})();
