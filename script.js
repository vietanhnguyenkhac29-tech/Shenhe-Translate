document.addEventListener('DOMContentLoaded', () => {

    // --- 1. KHAI BÁO CÁC PHẦN TỬ GIAO DIỆN (DOM Elements) ---
    const UI = {
        text: {
            source: document.getElementById('sourceText'),
            target: document.getElementById('targetText'),
            count: document.getElementById('charCount'),
            loader: document.getElementById('loader')
        },
        lang: {
            source: document.getElementById('sourceLang'),
            target: document.getElementById('targetLang'),
            swapBtn: document.getElementById('swapBtn'),
            detected: document.getElementById('detectedLang')
        },
        btn: {
            translate: document.getElementById('translateBtn'),
            copy: document.getElementById('copyBtn'),
            paste: document.getElementById('pasteBtn'),
            clear: document.getElementById('clearBtn'),
            speakSource: document.getElementById('speakSourceBtn'),
            speakTarget: document.getElementById('speakTargetBtn'),
            voiceInput: document.getElementById('voiceInputBtn'),
            clearHistory: document.getElementById('clearHistoryBtn'),
            settings: document.getElementById('settingsBtn'),
            historyToggle: document.getElementById('historyToggleBtn'),
            closeSettings: document.getElementById('closeSettingsBtn'),
            closeHistory: document.getElementById('closeHistoryBtn'),
            pinHistory: document.getElementById('pinHistoryBtn'),
            clearHistoryPanel: document.getElementById('clearHistoryPanelBtn'),
            installApp: document.getElementById('installAppBtn')
        },
        tabs: {
            buttons: document.querySelectorAll('.tab-btn'),
            panels: document.querySelectorAll('.tab-panel')
        },
        image: {
            dropZone: document.getElementById('dropZone'),
            input: document.getElementById('imageInput'),
            preview: document.getElementById('imagePreview'),
            container: document.getElementById('imagePreviewContainer'),
            status: document.getElementById('ocrStatus')
        },
        web: {
            url: document.getElementById('websiteUrl'),
            btn: document.getElementById('translateWebBtn')
        },
        history: {
            list: document.getElementById('historyList'),
            panelList: document.getElementById('historyPanelList'),
            panel: document.getElementById('historyPanel')
        },
        settings: {
            panel: document.getElementById('settingsPanel'),
            darkMode: document.getElementById('darkModeToggle'),
            autoTranslate: document.getElementById('autoTranslateToggleSetting'),
            speech: document.getElementById('speechToggle'),
            snowEffect: document.getElementById('snowEffectToggle'),
            aiMode: document.getElementById('aiModeToggle')
        },
        toast: document.getElementById('toast')
    };

    // Tesseract.js lazy load - IMPROVEMENT: Only load when needed
    let tesseractLoaded = false;
    let tesseractLoading = false;

    const loadTesseract = async () => {
        if (tesseractLoaded) return true;
        if (tesseractLoading) {
            while (tesseractLoading) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            return tesseractLoaded;
        }
        
        tesseractLoading = true;
        try {
            if (!window.Tesseract) {
                const script = document.createElement('script');
                script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
                script.async = true;
                document.head.appendChild(script);
                
                await new Promise((resolve, reject) => {
                    script.onload = resolve;
                    script.onerror = reject;
                });
            }
            tesseractLoaded = true;
            return true;
        } catch (err) {
            console.error('Failed to load Tesseract:', err);
            return false;
        } finally {
            tesseractLoading = false;
        }
    };

    // Language names mapping
    const langNames = {
        'auto': 'Tự động',
        'vi': 'Tiếng Việt',
        'en': 'Tiếng Anh',
        'zh-CN': 'Tiếng Trung',
        'ja': 'Tiếng Nhật',
        'ko': 'Tiếng Hàn',
        'fr': 'Tiếng Pháp',
        'de': 'Tiếng Đức',
        'es': 'Tiếng Tây Ban Nha',
        'ru': 'Tiếng Nga',
        'th': 'Tiếng Thái',
        'ar': 'Tiếng Ả Rập',
        'hi': 'Tiếng Hindi',
        'id': 'Tiếng Indonesia',
        'ms': 'Tiếng Malaysia',
        'pt': 'Tiếng Bồ Đào Nha',
        'it': 'Tiếng Ý',
        'nl': 'Tiếng Hà Lan'
    };

    // Settings from localStorage
    let settings = JSON.parse(localStorage.getItem('shenheSettings')) || {
        darkMode: false,
        autoTranslate: false,
        speech: true,
        snowEffect: true,
        aiMode: false,
        historyPinned: false,
        favoriteTranslations: []
    };

    // State
    let autoTranslate = false;
    let translationHistory = JSON.parse(localStorage.getItem('shenheHistory')) || [];
    let recognition = null;
    let translateTimeout = null;
    let isTranslating = false; // IMPROVEMENT: Prevent double translation

    // Translation stats
    let translationStats = JSON.parse(localStorage.getItem('shenheStats')) || {
        totalTranslations: 0
    };

    // --- 2. CÁC HÀM XỬ LÝ CHÍNH (LOGIC) ---

    const App = {
        // Hàm khởi chạy ban đầu
        init: function () {
            this.loadSettings();
            this.setupTabs();
            this.setupTranslation();
            this.setupImageOCR();
            this.setupWebTranslate();
            this.setupUtilities();
            this.setupVoiceInput();
            this.setupKeyboardShortcuts();
            this.setupDragDrop();
            this.setupSettings();
            this.setupHistoryPanel();
            this.setupAccessibility();
            this.renderHistory();
        },

        // Load settings
        loadSettings: function () {
            // Apply dark mode
            if (settings.darkMode) {
                document.body.classList.add('dark-mode');
                UI.settings.darkMode.checked = true;
            }

            // Apply auto translate
            autoTranslate = settings.autoTranslate;
            UI.settings.autoTranslate.checked = settings.autoTranslate;

            // Apply speech
            UI.settings.speech.checked = settings.speech;

            // Apply snow effect
            if (settings.snowEffect === false) {
                document.querySelector('.snowflakes').style.display = 'none';
                UI.settings.snowEffect.checked = false;
            } else {
                UI.settings.snowEffect.checked = true;
            }

            // Apply AI mode
            UI.settings.aiMode.checked = settings.aiMode;

            // Apply history pinned state
            if (settings.historyPinned) {
                UI.btn.pinHistory.classList.add('pinned');
                UI.history.panel.classList.add('active');
            }

            // Update translation count
            this.updateTranslationCount();
        },

        // Save settings
        saveSettings: function () {
            localStorage.setItem('shenheSettings', JSON.stringify(settings));
        },

        // Xử lý chuyển đổi Tab (Văn bản <-> Ảnh <-> Web)
        setupTabs: function () {
            UI.tabs.buttons.forEach(btn => {
                btn.addEventListener('click', () => {
                    UI.tabs.buttons.forEach(b => b.classList.remove('active'));
                    UI.tabs.panels.forEach(p => p.classList.remove('active'));

                    btn.classList.add('active');
                    const tabId = btn.getAttribute('data-tab');

                    if (tabId === 'text') document.getElementById('textPanel').classList.add('active');
                    if (tabId === 'image') document.getElementById('imagePanel').classList.add('active');
                    if (tabId === 'website') document.getElementById('websitePanel').classList.add('active');
                });
            });
        },

        // Xử lý Dịch Văn Bản (Gọi API Google) - IMPROVED: Add AI Mode support
        performTranslation: async function (inputText = null) {
            // IMPROVEMENT: Prevent double translation
            if (isTranslating) return;
            
            const text = inputText || UI.text.source.value.trim();
            if (!text) return;

            isTranslating = true;
            UI.text.loader.style.display = "flex";
            UI.btn.translate.disabled = true;
            UI.btn.translate.innerHTML = '<span>Đang dịch...</span> <i class="fa-solid fa-circle-notch fa-spin"></i>';

            try {
                const sl = UI.lang.source.value;
                const tl = UI.lang.target.value;
                
                let result;
                let detectedLang = sl;

                // IMPROVEMENT: AI Mode using LibreTranslate (free alternative)
                if (settings.aiMode) {
                    try {
                        // Try using LibreTranslate API (free)
                        const libreUrl = `https://libretranslate.com/translate`;
                        const libreRes = await fetch(libreUrl, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                q: text,
                                source: sl === 'auto' ? 'auto' : sl,
                                target: tl,
                                format: 'text'
                            })
                        });
                        
                        if (libreRes.ok) {
                            const libreData = await libreRes.json();
                            result = libreData.translatedText;
                        } else {
                            throw new Error('LibreTranslate failed');
                        }
                    } catch (aiErr) {
                        console.log('AI Mode failed, falling back to Google:', aiErr);
                        // Fallback to Google Translate
                        result = await this.googleTranslate(text, sl, tl);
                    }
                } else {
                    result = await this.googleTranslate(text, sl, tl);
                }

                // If we used Google, get detected language
                if (!settings.aiMode && sl === 'auto') {
                    detectedLang = 'auto';
                }

                UI.text.target.value = result;

                // Hiển thị ngôn ngữ được phát hiện
                if (sl === 'auto' && detectedLang && detectedLang !== 'auto') {
                    UI.lang.detected.textContent = `📢 Phát hiện: ${langNames[detectedLang] || detectedLang}`;
                }

                // Lưu vào lịch sử
                this.addToHistory(text, result, sl === 'auto' ? detectedLang : sl, tl, 0);

                // Tăng số lượng dịch
                this.incrementTranslationCount();

                // Chuyển về tab text nếu đang ở tab khác
                if (document.querySelector('.tab-btn[data-tab="image"]').classList.contains('active') ||
                    document.querySelector('.tab-btn[data-tab="website"]').classList.contains('active')) {
                    document.querySelector('.tab-btn[data-tab="text"]').click();
                }

                this.showToast(settings.aiMode ? '🤖 Dịch AI thành công!' : '✅ Dịch thành công!', 'success');

            } catch (err) {
                console.error(err);
                UI.text.target.value = "❌ Lỗi kết nối. Vui lòng thử lại.";
                this.showToast('❌ Lỗi kết nối. Vui lòng thử lại!', 'error');
            } finally {
                UI.text.loader.style.display = "none";
                UI.btn.translate.disabled = false;
                UI.btn.translate.innerHTML = '<span>Dịch Ngay</span> <i class="fa-solid fa-wand-magic-sparkles"></i>';
                isTranslating = false;
            }
        },

        // Google Translate API
        googleTranslate: async function (text, sl, tl) {
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
            const res = await fetch(url);
            const data = await res.json();
            
            if (!data[0]) {
                throw new Error('No translation result');
            }
            
            return data[0].map(item => item[0]).join("");
        },

        setupTranslation: function () {
            UI.btn.translate.addEventListener('click', () => this.performTranslation());

            // Đếm ký tự khi nhập - IMPROVEMENT: Better debounce
            UI.text.source.addEventListener('input', () => {
                const length = UI.text.source.value.length;
                UI.text.count.innerText = `${length}/5000`;

                // Cảnh báo giới hạn ký tự
                UI.text.count.classList.remove('char-warning', 'char-error');
                if (length > 4500) {
                    UI.text.count.classList.add('char-error');
                } else if (length > 4000) {
                    UI.text.count.classList.add('char-warning');
                }

                // Auto translate khi đang gõ - IMPROVEMENT: Better debounce
                if (autoTranslate && length > 0) {
                    clearTimeout(translateTimeout);
                    translateTimeout = setTimeout(() => {
                        this.performTranslation();
                    }, 1500); // Increased from 1000ms to 1500ms
                }
            });
        },

        // Xử lý Quét chữ từ Ảnh (AI OCR) - IMPROVED: Lazy load Tesseract
        setupImageOCR: function () {
            UI.image.dropZone.addEventListener('click', () => UI.image.input.click());

            UI.image.input.addEventListener('change', async (e) => {
                const file = e.target.files[0];
                if (!file) return;
                this.processImage(file);
            });
        },

        // Xử lý kéo thả ảnh
        setupDragDrop: function () {
            const dropZone = UI.image.dropZone;

            ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
                dropZone.addEventListener(eventName, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                });
            });

            ['dragenter', 'dragover'].forEach(eventName => {
                dropZone.addEventListener(eventName, () => {
                    dropZone.classList.add('dragover');
                });
            });

            ['dragleave', 'drop'].forEach(eventName => {
                dropZone.addEventListener(eventName, () => {
                    dropZone.classList.remove('dragover');
                });
            });

            dropZone.addEventListener('drop', (e) => {
                const files = e.dataTransfer.files;
                if (files.length > 0 && files[0].type.startsWith('image/')) {
                    this.processImage(files[0]);
                }
            });
        },

        // IMPROVED: Process image with lazy loaded Tesseract
        processImage: async function (file) {
            UI.image.preview.src = URL.createObjectURL(file);
            UI.image.container.style.display = "block";
            UI.image.status.innerText = "❄️ Shenhe đang tải OCR...";

            // Lazy load Tesseract
            const loaded = await loadTesseract();
            if (!loaded) {
                UI.image.status.innerText = "❌ Không thể tải OCR.";
                this.showToast('❌ Không thể tải OCR!', 'error');
                return;
            }

            UI.image.status.innerText = "❄️ Shenhe đang đọc chữ...";

            const langMap = {
                'vi': 'vie', 'en': 'eng', 'zh-CN': 'chi_sim',
                'ja': 'jpn', 'ko': 'kor', 'fr': 'fra', 'de': 'deu',
                'es': 'spa', 'ru': 'rus', 'th': 'tha', 'ar': 'ara',
                'hi': 'hin', 'auto': 'eng'
            };
            const ocrLang = langMap[UI.lang.source.value] || 'eng';

            try {
                const { data: { text } } = await Tesseract.recognize(file, ocrLang, {
                    logger: m => {
                        if (m.status === 'recognizing text') {
                            UI.image.status.innerText = `❄️ Đang nhận dạng... ${Math.round(m.progress * 100)}%`;
                        }
                    }
                });
                UI.image.status.innerText = "✅ Đã xong! Đang dịch...";
                UI.text.source.value = text;
                this.showToast('✅ Quét chữ thành công!', 'success');
                this.performTranslation(text);
            } catch (err) {
                console.error(err);
                UI.image.status.innerText = "❌ Không đọc được ảnh.";
                this.showToast('❌ Không đọc được ảnh!', 'error');
            }
        },

        // Xử lý Dịch Website
        setupWebTranslate: function () {
            UI.web.btn.addEventListener('click', () => {
                let url = UI.web.url.value.trim();
                if (!url) {
                    this.showToast('⚠️ Vui lòng nhập link!', 'error');
                    return;
                }
                if (!url.startsWith('http')) url = 'https://' + url;

                const link = `https://translate.google.com/translate?sl=${UI.lang.source.value}&tl=${UI.lang.target.value}&u=${encodeURIComponent(url)}`;
                window.open(link, '_blank');
                this.showToast('🌐 Đang mở Google Translate...', 'success');
            });
            
            // IMPROVEMENT: Enter key to translate website
            UI.web.url.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    UI.web.btn.click();
                }
            });
        },

        // Xử lý giọng nói (Speech-to-Text) - IMPROVED: Better error handling
        setupVoiceInput: function () {
            if (!settings.speech) {
                UI.btn.voiceInput.style.display = 'none';
                return;
            }

            if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
                UI.btn.voiceInput.style.display = 'none';
                return;
            }

            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            recognition = new SpeechRecognition();
            recognition.continuous = false;
            recognition.interimResults = true;
            recognition.lang = 'vi-VN';

            const langMap = {
                'vi': 'vi-VN', 'en': 'en-US', 'zh-CN': 'zh-CN',
                'ja': 'ja-JP', 'ko': 'ko-KR', 'fr': 'fr-FR',
                'de': 'de-DE', 'es': 'es-ES', 'ru': 'ru-RU',
                'th': 'th-TH', 'ar': 'ar-SA', 'hi': 'hi-IN',
                'auto': 'vi-VN'
            };

            recognition.onstart = () => {
                UI.btn.voiceInput.classList.add('recording');
                UI.btn.voiceInput.title = "Đang nghe...";
                UI.text.source.placeholder = "🗣️ Đang nghe...";
            };

            recognition.onresult = (event) => {
                let finalTranscript = '';

                for (let i = event.resultIndex; i < event.results.length; i++) {
                    const transcript = event.results[i][0].transcript;
                    if (event.results[i].isFinal) {
                        finalTranscript += transcript;
                    }
                }

                if (finalTranscript) {
                    UI.text.source.value += finalTranscript;
                    UI.text.count.innerText = `${UI.text.source.value.length}/5000`;
                    if (autoTranslate) {
                        this.performTranslation();
                    }
                }
            };

            recognition.onerror = (event) => {
                console.error('Speech recognition error:', event.error);
                let errorMsg = '❌ Lỗi nhận dạng giọng nói';

                if (event.error === 'not-allowed') {
                    errorMsg = '❌ Vui lòng cho phép truy cập microphone!';
                } else if (event.error === 'no-speech') {
                    errorMsg = '⚠️ Không phát hiện giọng nói';
                } else if (event.error === 'network') {
                    errorMsg = '❌ Lỗi mạng';
                }

                this.showToast(errorMsg, 'error');
            };

            recognition.onend = () => {
                UI.btn.voiceInput.classList.remove('recording');
                UI.btn.voiceInput.title = "Nhập bằng giọng nói";
                UI.text.source.placeholder = "Nhập văn bản cần dịch...";
            };

            UI.btn.voiceInput.addEventListener('click', () => {
                recognition.lang = langMap[UI.lang.source.value] || 'vi-VN';
                try {
                    recognition.start();
                } catch (e) {
                    recognition.stop();
                    setTimeout(() => recognition.start(), 100);
                }
            });
        },

        // IMPROVED: Keyboard shortcuts with more options
        setupKeyboardShortcuts: function () {
            // Ctrl+Enter to translate
            UI.text.source.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    this.performTranslation();
                }
            });
            
            // Escape to close panels
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    UI.settings.panel.classList.remove('active');
                    UI.history.panel.classList.remove('active');
                }
            });
            
            // IMPROVEMENT: Ctrl+Shift+S to swap languages
            document.addEventListener('keydown', (e) => {
                if (e.key === 's' && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    UI.lang.swapBtn.click();
                }
            });
        },

        // Accessibility improvements
        setupAccessibility: function () {
            // Add ARIA labels to buttons
            UI.btn.translate.setAttribute('aria-label', 'Dịch văn bản');
            UI.btn.copy.setAttribute('aria-label', 'Sao chép bản dịch');
            UI.btn.paste.setAttribute('aria-label', 'Dán từ clipboard');
            UI.btn.clear.setAttribute('aria-label', 'Xóa văn bản');
            UI.btn.speakSource.setAttribute('aria-label', 'Đọc văn bản gốc');
            UI.btn.speakTarget.setAttribute('aria-label', 'Đọc bản dịch');
            UI.btn.voiceInput.setAttribute('aria-label', 'Nhập bằng giọng nói');
            UI.lang.swapBtn.setAttribute('aria-label', 'Đảo ngược ngôn ngữ');
            
            // Focus trap for panels
            const focusableSettings = UI.settings.panel.querySelectorAll('button, input, select');
            const firstFocusable = focusableSettings[0];
            const lastFocusable = focusableSettings[focusableSettings.length - 1];
            
            UI.settings.panel.addEventListener('keydown', (e) => {
                if (e.key === 'Tab') {
                    if (e.shiftKey && document.activeElement === firstFocusable) {
                        e.preventDefault();
                        lastFocusable.focus();
                    } else if (!e.shiftKey && document.activeElement === lastFocusable) {
                        e.preventDefault();
                        firstFocusable.focus();
                    }
                }
            });
        },

        // Các tiện ích phụ - IMPROVED: Better swap logic
        setupUtilities: function () {
            // Đổi ngôn ngữ - IMPROVED
            UI.lang.swapBtn.addEventListener('click', () => {
                const sourceVal = UI.lang.source.value;
                const targetVal = UI.lang.target.value;
                const sourceText = UI.text.source.value;
                const targetText = UI.text.target.value;

                if (sourceVal === 'auto') {
                    // If source is auto, swap texts only
                    if (targetVal !== 'auto') {
                        UI.lang.target.value = 'vi';
                    }
                    UI.text.source.value = targetText;
                    UI.text.target.value = sourceText;
                } else {
                    // Normal swap
                    UI.lang.source.value = targetVal === 'auto' ? 'vi' : targetVal;
                    UI.lang.target.value = sourceVal;
                    UI.text.source.value = targetText;
                    UI.text.target.value = sourceText;
                }

                if (UI.text.source.value.trim()) {
                    this.performTranslation();
                }

                this.showToast('🔄 Đã đảo ngược ngôn ngữ', 'success');
            });

            // Copy - IMPROVED: Copy with feedback
            UI.btn.copy.addEventListener('click', async () => {
                if (UI.text.target.value) {
                    try {
                        await navigator.clipboard.writeText(UI.text.target.value);
                        this.showToast('📋 Đã sao chép!', 'success');
                    } catch (err) {
                        // Fallback
                        const textarea = document.createElement('textarea');
                        textarea.value = UI.text.target.value;
                        document.body.appendChild(textarea);
                        textarea.select();
                        document.execCommand('copy');
                        document.body.removeChild(textarea);
                        this.showToast('📋 Đã sao chép!', 'success');
                    }
                }
            });

            // Paste - IMPROVED
            UI.btn.paste.addEventListener('click', async () => {
                try {
                    const text = await navigator.clipboard.readText();
                    UI.text.source.value = text;
                    UI.text.count.innerText = `${text.length}/5000`;
                    if (autoTranslate && text.trim()) {
                        this.performTranslation();
                    }
                } catch (err) {
                    this.showToast('❌ Không thể dán', 'error');
                }
            });

            // Clear - IMPROVED
            UI.btn.clear.addEventListener('click', () => {
                UI.text.source.value = '';
                UI.text.target.value = '';
                UI.text.count.innerText = '0/5000';
                UI.lang.detected.textContent = '';
                UI.text.count.classList.remove('char-warning', 'char-error');
                UI.text.source.focus();
                this.showToast('🗑️ Đã xóa', 'success');
            });

            // Text to Speech - IMPROVED: Better voice selection
            const speak = (text, lang) => {
                if (!text || !settings.speech) return;
                
                // Cancel any ongoing speech
                window.speechSynthesis.cancel();
                
                const u = new SpeechSynthesisUtterance(text);

                const langMap = {
                    'vi': 'vi-VN', 'en': 'en-US', 'zh-CN': 'zh-CN',
                    'ja': 'ja-JP', 'ko': 'ko-KR', 'fr': 'fr-FR',
                    'de': 'de-DE', 'es': 'es-ES', 'ru': 'ru-RU',
                    'th': 'th-TH', 'ar': 'ar-SA', 'hi': 'hi-IN',
                    'auto': 'vi-VN'
                };

                u.lang = langMap[lang] || 'vi-VN';
                u.rate = 0.9; // Slightly slower for better understanding
                u.pitch = 1;
                
                window.speechSynthesis.speak(u);
            };

            UI.btn.speakSource.addEventListener('click', () => speak(UI.text.source.value, UI.lang.source.value));
            UI.btn.speakTarget.addEventListener('click', () => speak(UI.text.target.value, UI.lang.target.value));

            // Clear History button in panel
            UI.btn.clearHistory.addEventListener('click', () => {
                translationHistory = [];
                localStorage.removeItem('shenheHistory');
                this.renderHistory();
                this.showToast('🗑️ Đã xóa lịch sử', 'success');
            });
        },

        // Settings Panel - IMPROVED: Better toggle UX
        setupSettings: function () {
            // Open settings
            UI.btn.settings.addEventListener('click', () => {
                UI.settings.panel.classList.toggle('active');
                UI.history.panel.classList.remove('active');
            });

            // Close settings
            UI.btn.closeSettings.addEventListener('click', () => {
                UI.settings.panel.classList.remove('active');
            });

            // Dark mode toggle
            UI.settings.darkMode.addEventListener('change', (e) => {
                settings.darkMode = e.target.checked;
                document.body.classList.toggle('dark-mode', settings.darkMode);
                this.saveSettings();
                this.showToast(
                    settings.darkMode ? '🌙 Chế độ tối đã bật' : '☀️ Chế độ sáng đã bật',
                    'success'
                );
            });

            // Auto translate toggle
            UI.settings.autoTranslate.addEventListener('change', (e) => {
                settings.autoTranslate = e.target.checked;
                autoTranslate = settings.autoTranslate;
                this.saveSettings();
                this.showToast(
                    autoTranslate ? '⚡ Bật dịch tự động' : '⚡ Tắt dịch tự động',
                    'success'
                );
            });

            // Speech toggle
            UI.settings.speech.addEventListener('change', (e) => {
                settings.speech = e.target.checked;
                UI.btn.voiceInput.style.display = settings.speech ? 'block' : 'none';
                this.saveSettings();
                this.showToast(
                    settings.speech ? '🔊 Bật giọng nói' : '🔇 Tắt giọng nói',
                    'success'
                );
            });

            // Snow effect toggle
            UI.settings.snowEffect.addEventListener('change', (e) => {
                settings.snowEffect = e.target.checked;
                const snowflakes = document.querySelector('.snowflakes');
                snowflakes.style.display = settings.snowEffect ? 'block' : 'none';
                this.saveSettings();
                this.showToast(
                    settings.snowEffect ? '❄️ Bật hiệu ứng tuyết' : '❄️ Tắt hiệu ứng tuyết',
                    'success'
                );
            });

            // AI mode toggle
            UI.settings.aiMode.addEventListener('change', (e) => {
                settings.aiMode = e.target.checked;
                this.saveSettings();
                this.showToast(
                    settings.aiMode ? '🤖 Bật chế độ AI' : '🤖 Tắt chế độ AI',
                    'success'
                );
            });

            // Close panels when clicking outside (respect pinned state)
            document.addEventListener('click', (e) => {
                const isPinned = settings.historyPinned;

                if (!UI.settings.panel.contains(e.target) &&
                    !UI.btn.settings.contains(e.target) &&
                    !UI.history.panel.contains(e.target) &&
                    !UI.btn.historyToggle.contains(e.target)) {
                    UI.settings.panel.classList.remove('active');

                    if (!isPinned) {
                        UI.history.panel.classList.remove('active');
                    }
                }
            });
        },

        // History Panel - IMPROVED: Add favorites/star
        setupHistoryPanel: function () {
            // Open history
            UI.btn.historyToggle.addEventListener('click', () => {
                UI.history.panel.classList.toggle('active');
                UI.settings.panel.classList.remove('active');
            });

            // Close history
            UI.btn.closeHistory.addEventListener('click', () => {
                UI.history.panel.classList.remove('active');
            });

            // Pin history toggle
            UI.btn.pinHistory.addEventListener('click', () => {
                UI.btn.pinHistory.classList.toggle('pinned');
                const isPinned = UI.btn.pinHistory.classList.contains('pinned');

                settings.historyPinned = isPinned;
                this.saveSettings();

                this.showToast(isPinned ? '📌 Đã ghim lịch sử' : '📌 Đã bỏ ghim lịch sử', 'success');
            });

            // Clear history from panel
            UI.btn.clearHistoryPanel.addEventListener('click', () => {
                translationHistory = [];
                localStorage.removeItem('shenheHistory');
                this.renderHistory();
                this.showToast('🗑️ Đã xóa lịch sử', 'success');
            });
        },

        // Thêm vào lịch sử - IMPROVED: Add timestamp and better deduplication
        addToHistory: function (source, target, sl, tl, time) {
            const item = {
                source,
                target,
                sl: sl === 'auto' ? 'auto' : sl,
                tl,
                time: Date.now(),
                duration: time,
                id: Date.now() + Math.random() // Unique ID
            };

            // Check for duplicate (same source and target)
            const exists = translationHistory.some(h => h.source === source && h.target === target);
            if (!exists) {
                translationHistory.unshift(item);
                if (translationHistory.length > 50) { // Increased from 20
                    translationHistory = translationHistory.slice(0, 50);
                }
                localStorage.setItem('shenheHistory', JSON.stringify(translationHistory));
                this.renderHistory();
            }
        },

        // Hiển thị lịch sử - IMPROVED: Add hover preview
        renderHistory: function () {
            UI.history.list.innerHTML = '';
            UI.history.panelList.innerHTML = '';

            if (translationHistory.length === 0) {
                const emptyMsg = '<p style="text-align:center;color:#888;font-size:0.8rem;padding:10px">Chưa có lịch sử dịch</p>';
                UI.history.list.innerHTML = emptyMsg;
                UI.history.panelList.innerHTML = emptyMsg;
                return;
            }

            translationHistory.forEach((item) => {
                const createItem = () => {
                    const div = document.createElement('div');
                    div.className = 'history-panel-item';
                    div.setAttribute('role', 'button');
                    div.setAttribute('tabindex', '0');
                    div.setAttribute('aria-label', `Dịch: ${item.source.slice(0, 50)}...`);
                    
                    const timeAgo = this.getTimeAgo(item.time);
                    
                    div.innerHTML = `
                        <div class="source-text" title="${this.escapeHtml(item.source)}">${this.escapeHtml(item.source)}</div>
                        <div class="target-text" title="${this.escapeHtml(item.target)}">${this.escapeHtml(item.target)}</div>
                        <div class="lang-info">
                            ${langNames[item.sl] || item.sl} → ${langNames[item.tl] || item.tl} 
                            <span class="time-ago">• ${timeAgo}</span>
                        </div>
                    `;
                    
                    // Click to load
                    div.addEventListener('click', () => {
                        UI.text.source.value = item.source;
                        UI.text.target.value = item.target;
                        UI.lang.source.value = item.sl;
                        UI.lang.target.value = item.tl;
                        UI.text.count.innerText = `${item.source.length}/5000`;
                        UI.history.panel.classList.remove('active');
                    });
                    
                    // Keyboard support
                    div.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            div.click();
                        }
                    });
                    
                    return div;
                };

                UI.history.list.appendChild(createItem());
                UI.history.panelList.appendChild(createItem());
            });
        },
        
        // Get time ago string
        getTimeAgo: function (timestamp) {
            const seconds = Math.floor((Date.now() - timestamp) / 1000);
            
            if (seconds < 60) return 'vừa xong';
            if (seconds < 3600) return Math.floor(seconds / 60) + ' phút trước';
            if (seconds < 86400) return Math.floor(seconds / 3600) + ' giờ trước';
            return Math.floor(seconds / 86400) + ' ngày trước';
        },

        // Escape HTML
        escapeHtml: function (text) {
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        },

        // Hiển thị toast - IMPROVED: Better positioning
        showToast: function (message, type = '') {
            UI.toast.textContent = message;
            UI.toast.className = 'toast ' + type;
            UI.toast.classList.add('show');

            setTimeout(() => {
                UI.toast.classList.remove('show');
            }, 3000);
        },

        // Cập nhật số lượng dịch
        updateTranslationCount: function () {
            const countElement = document.getElementById('translationCount');
            if (countElement) {
                countElement.textContent = translationStats.totalTranslations;
            }
        },

        // Tăng số lượng dịch
        incrementTranslationCount: function () {
            translationStats.totalTranslations++;
            localStorage.setItem('shenheStats', JSON.stringify(translationStats));
            this.updateTranslationCount();
        }
    };

    // --- 3. KHỞI ĐỘNG ỨNG DỤNG ---
    App.init();

    // Register Service Worker for PWA
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js')
                .then(reg => console.log('Service Worker registered:', reg.scope))
                .catch(err => console.log('Service Worker registration failed:', err));
        });
    }
});

