(() => {
    const link = document.getElementById('balance-app-download');
    if (!link) return;

    const userAgent = navigator.userAgent || '';
    const platform = navigator.userAgentData?.platform || navigator.platform || '';
    if (/Android/i.test(userAgent) || /Android/i.test(platform)) {
        link.href = 'https://play.google.com/store/apps/details?id=com.fitgotchi.app';
    } else if (/iPhone|iPad|iPod/i.test(userAgent) || /iOS/i.test(platform)
        || (platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
        link.href = 'https://apps.apple.com/app/balance-fitness-gamified/id6761238161';
    }
})();
