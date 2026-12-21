(() => {
  const search = document.querySelector('.search');
  const items = Array.from(document.querySelectorAll('.post-card, .image-card, .game'));
  if (!items.length) return;

  const input = search.querySelector('input');
  const clear = search.querySelector('button');
  const shortcut = search.querySelector('kbd');
  const count = document.querySelector('.result-count');
  const categories = document.querySelector('.category-filter');
  const platforms = document.querySelectorAll('.arcade > section');
  const entries = items.map(item => {
    const platform = item.closest('section')?.querySelector('h2')?.textContent ?? '';
    const name = item.querySelector('.image-card-name') ?? item;
    const category = item.querySelector('.post-category')?.textContent.trim();
    return { item, category, text: `${platform} ${name.textContent}`.toLowerCase() };
  });

  function filter() {
    const query = input.value.trim().toLowerCase();
    const selected = categories?.querySelector(':checked')?.value;
    let matches = 0;
    for (const { item, category, text } of entries) {
      item.hidden = (selected && category !== selected) || !text.includes(query);
      if (!item.hidden) matches++;
    }
    for (const platform of platforms) {
      platform.hidden = !platform.querySelector('.game:not([hidden])');
    }
    count.hidden = platforms.length > 0 && !query;
    count.textContent = matches
      ? `${query ? '找到' : '共'} ${matches} ${count.dataset.unit}`
      : '没有匹配的结果';
    clear.hidden = !input.value;
    shortcut.hidden = !clear.hidden;
  }

  if (categories) {
    categories.hidden = false;
    categories.addEventListener('change', filter);
  }
  clear.addEventListener('click', () => {
    input.value = '';
    filter();
    input.focus();
  });
  input.addEventListener('input', filter);
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.target.closest('dialog, input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    input.focus();
  });
  search.hidden = false;
  filter();
})();
