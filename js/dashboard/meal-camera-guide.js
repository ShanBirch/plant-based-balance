(function () {
    const notice = document.getElementById('meal-camera-notice');
    const setup = document.getElementById('meal-camera-setup');
    const guide = document.getElementById('meal-camera-guide');
    const seenKey = 'balance_meal_camera_notice_seen_v1';

    function available() {
        const capacitor = window.Capacitor;
        return capacitor?.getPlatform?.() === 'android' && typeof guide.showModal === 'function';
    }

    function dismissNotice() {
        notice.hidden = true;
        try { localStorage.setItem(seenKey, '1'); } catch {}
    }

    function closeGuide() {
        if (history.state?.viewId === guide.id && typeof syncAndroidHistoryAfterSwipe === 'function') {
            syncAndroidHistoryAfterSwipe(guide.id);
        }
        guide.close();
    }

    window.BalanceMealCameraGuide = { available };
    if (!available()) return;

    setup.hidden = false;
    try {
        notice.hidden = localStorage.getItem(seenKey) === '1';
    } catch {
        notice.hidden = false;
    }

    document.querySelectorAll('[data-meal-camera-open]').forEach(button => {
        button.addEventListener('click', () => {
            if (guide.open) return;
            guide.showModal();
            guide.querySelector('.meal-camera-guide-content').scrollTop = 0;
            if (typeof pushNavigationState === 'function') {
                pushNavigationState(guide.id, () => guide.close());
            }
            if (notice.contains(button)) dismissNotice();
        });
    });
    notice.querySelector('[data-meal-camera-dismiss]').addEventListener('click', dismissNotice);
    guide.querySelectorAll('[data-meal-camera-close]').forEach(button => {
        button.addEventListener('click', closeGuide);
    });
    guide.addEventListener('cancel', event => {
        event.preventDefault();
        closeGuide();
    });
})();
