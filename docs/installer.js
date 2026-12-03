for (const card of document.querySelectorAll('#install article')) {
  const [release, processor] = card.querySelectorAll('select');
  const link = card.querySelector('.get');
  const sync = () => {
    const version = release.value.trim();
    link.href = `https://github.com/NamanGarg2075/appset/releases/download/v${version}/AppSet-${version}-${processor.value}`;
  };
  card.addEventListener('change', sync);
  window.addEventListener('pageshow', sync);
  sync();
}

if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: 0.25 });
  document.querySelectorAll('.story').forEach(section => observer.observe(section));
}
