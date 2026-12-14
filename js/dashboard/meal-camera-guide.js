(function () {
    const notice = document.getElementById('meal-camera-notice');
    const setup = document.getElementById('meal-camera-setup');
    const guide = document.getElementById('meal-camera-guide');
    const platform = window.Capacitor?.getPlatform?.();
    const seenKey = platform === 'ios' ? 'balance_ios_meal_camera_notice_seen_v1' : 'balance_meal_camera_notice_seen_v1';

    function available(requestedPlatform = platform) {
        return requestedPlatform === platform && typeof guide?.showModal === 'function' &&
            (platform === 'android' || (platform === 'ios' && window._balanceNativeMealCamera === true));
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

    guide.dataset.platform = platform;
    document.querySelectorAll('[data-meal-camera-platform]').forEach(copy => {
        copy.hidden = copy.dataset.mealCameraPlatform !== platform;
    });
    const steps = Array.from(guide.querySelectorAll('[data-meal-camera-step]'));
    const platformSteps = steps.filter(step => step.dataset.mealCameraStep === platform);
    const progress = document.getElementById('meal-camera-guide-progress');
    const back = guide.querySelector('[data-meal-camera-back]');
    const next = guide.querySelector('[data-meal-camera-next]');
    const content = guide.querySelector('.meal-camera-guide-content');
    const lastStep = platformSteps.length - 1;
    let stepIndex = 0;

    function showStep(index) {
        stepIndex = index;
        const activeStep = platformSteps[index];
        steps.forEach(step => { step.hidden = step !== activeStep; });
        progress.textContent = `Step ${index + 1} of ${platformSteps.length}`;
        back.hidden = index === 0;
        next.textContent = index === lastStep ? 'Done' : 'Next';
        if (guide.open) activeStep.querySelector('h3').focus({ preventScroll: true });
        content.scrollTop = 0;
    }

    setup.hidden = false;
    try {
        notice.hidden = localStorage.getItem(seenKey) === '1';
    } catch {
        notice.hidden = false;
    }
    if (!notice.hidden) {
        const noticeButton = notice.querySelector('[data-meal-camera-open]');
        if (typeof IntersectionObserver === 'function') {
            const observer = new IntersectionObserver(([entry]) => {
                if (entry.intersectionRatio < .65) return;
                noticeButton.classList.add('meal-camera-pulse');
                observer.disconnect();
            }, { threshold: .65 });
            observer.observe(noticeButton);
        } else {
            noticeButton.classList.add('meal-camera-pulse');
        }
    }

    document.querySelectorAll('[data-meal-camera-open]').forEach(button => {
        button.addEventListener('click', () => {
            if (guide.open) return;
            guide.showModal();
            showStep(0);
            if (typeof pushNavigationState === 'function') {
                pushNavigationState(guide.id, () => guide.close());
            }
            if (notice.contains(button)) dismissNotice();
        });
    });
    back.addEventListener('click', () => {
        if (stepIndex > 0) showStep(stepIndex - 1);
    });
    next.addEventListener('click', () => {
        if (stepIndex === lastStep) closeGuide();
        else showStep(stepIndex + 1);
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
