for (const card of document.querySelectorAll('.os')) {
  const select = card.querySelector('select');
  const download = card.querySelector('.button');
  const sync = () => { download.href = select.value; };
  select.addEventListener('change', sync);
  window.addEventListener('pageshow', sync);
  sync();
}
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('arrive');
        observer.unobserve(entry.target);
      }
    }
  });
  document.querySelectorAll('.tiles article,.monitor,.os').forEach(el => observer.observe(el));
}
