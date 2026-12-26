// Logic cài đặt PWA & đăng ký Service Worker cho Shenhe Translate
(() => {
    let deferredPrompt = null;
    const installAppBtn = document.getElementById('installAppBtn');

    function hideInstallButton() {
        if (!installAppBtn) return;
        installAppBtn.hidden = true;
    }

    function showInstallButton() {
        if (!installAppBtn) return;
        installAppBtn.hidden = false;
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        showInstallButton();
    });

    if (installAppBtn) {
        installAppBtn.addEventListener('click', async () => {
            if (!deferredPrompt) return;

            try {
                deferredPrompt.prompt();
                await deferredPrompt.userChoice;
            } catch (err) {
                console.warn('Không thể mở hộp thoại cài đặt PWA:', err);
            } finally {
                deferredPrompt = null;
                hideInstallButton();
            }
        });
    }

    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        hideInstallButton();
    });

    // Đăng ký Service Worker cho PWA (chỉ chạy trên HTTPS hoặc localhost)
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js')
                .then((reg) => {
                    reg.addEventListener('updatefound', () => {
                        const newWorker = reg.installing;
                        if (!newWorker) return;
                        newWorker.addEventListener('statechange', () => {
                            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                newWorker.postMessage({ type: 'SKIP_WAITING' });
                            }
                        });
                    });
                })
                .catch((err) => console.warn('Đăng ký Service Worker thất bại:', err));
        });
    }
})();
