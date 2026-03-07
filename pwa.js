// PWA Installation Logic for Shenhe Translate

let deferredPrompt;
const installAppBtn = document.getElementById('installAppBtn');

// Prevent the mini-infobar from appearing on mobile and save the event
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;

    // Show the install button
    if (installAppBtn) {
        installAppBtn.style.display = 'flex';
        installAppBtn.style.alignItems = 'center';
        installAppBtn.style.justifyContent = 'center';
    }
});

// Handle Install button click
if (installAppBtn) {
    installAppBtn.addEventListener('click', async () => {
        if (!deferredPrompt) return;

        // Show the install prompt
        deferredPrompt.prompt();

        // Wait for user choice
        const { outcome } = await deferredPrompt.userChoice;
        console.log(`User response to the install prompt: ${outcome}`);

        // Clear the prompt as it can only be used once
        deferredPrompt = null;

        // Hide the install button
        installAppBtn.style.display = 'none';
    });
}

// Log when successfully installed
window.addEventListener('appinstalled', (evt) => {
    console.log('App successfully installed!');
    if (installAppBtn) {
        installAppBtn.style.display = 'none';
    }
});
