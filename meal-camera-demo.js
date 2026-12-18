(() => {
    const demo = document.getElementById('meal-camera-demo');
    const replay = demo?.querySelector('[data-meal-camera-replay]');
    if (!demo || !replay || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    function play() {
        demo.classList.remove('is-playing');
        requestAnimationFrame(() => requestAnimationFrame(() => demo.classList.add('is-playing')));
    }

    replay.hidden = false;
    replay.addEventListener('click', play);
    if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) {
                observer.disconnect();
                play();
            }
        }, { threshold: 0.35 });
        observer.observe(demo);
    } else {
        play();
    }
})();
