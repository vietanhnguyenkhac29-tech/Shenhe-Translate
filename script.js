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
            clearHistoryPanel: document.getElementById('clearHistoryPanelBtn')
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
        historyPinned: false
    };
    
    // State
    let autoTranslate = false;
    let translationHistory = JSON.parse(localStorage.getItem('shenheHistory')) || [];
    let recognition = null;
    let translateTimeout = null;
    
    // Translation stats
    let translationStats = JSON.parse(localStorage.getItem('shenheStats')) || {
        totalTranslations: 0
    };

    // --- 2. CÁC HÀM XỬ LÝ CHÍNH (LOGIC) ---

    const App = {
        // Hàm khởi chạy ban đầu
        init: function() {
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
            this.renderHistory();
        },

        // Load settings
        loadSettings: function() {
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
        saveSettings: function() {
            localStorage.setItem('shenheSettings', JSON.stringify(settings));
        },

        // Xử lý chuyển đổi Tab (Văn bản <-> Ảnh <-> Web)
        setupTabs: function() {
            UI.tabs.buttons.forEach(btn => {
                btn.addEventListener('click', () => {
                    UI.tabs.buttons.forEach(b => b.classList.remove('active'));
                    UI.tabs.panels.forEach(p => p.classList.remove('active'));
                    
                    btn.classList.add('active');
                    const tabId = btn.getAttribute('data-tab');
                    
                    if(tabId === 'text') document.getElementById('textPanel').classList.add('active');
                    if(tabId === 'image') document.getElementById('imagePanel').classList.add('active');
                    if(tabId === 'website') document.getElementById('websitePanel').classList.add('active');
                });
            });
        },

        // Xử lý Dịch Văn Bản (Gọi API Google)
        performTranslation: async function(inputText = null) {
            const text = inputText || UI.text.source.value.trim();
            if (!text) return;

            UI.text.loader.style.display = "flex";
            
            try {
                const sl = UI.lang.source.value;
                const tl = UI.lang.target.value;
                const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;

                const startTime = Date.now();
                const res = await fetch(url);
                const data = await res.json();
                const translateTime = Date.now() - startTime;

                if (!data[0]) {
                    throw new Error('No translation result');
                }

                const result = data[0].map(item => item[0]).join("");
                const detectedLang = data[2] || sl;

                UI.text.target.value = result;
                
                // Hiển thị ngôn ngữ được phát hiện
                if (sl === 'auto' && detectedLang && detectedLang !== 'auto') {
                    UI.lang.detected.textContent = `📢 Phát hiện: ${langNames[detectedLang] || detectedLang}`;
                }

                // Lưu vào lịch sử
                this.addToHistory(text, result, sl === 'auto' ? detectedLang : sl, tl, translateTime);
                
                // Tăng số lượng dịch
                this.incrementTranslationCount();
                
                // Chuyển về tab text nếu đang ở tab khác
                if (document.querySelector('.tab-btn[data-tab="image"]').classList.contains('active') ||
                    document.querySelector('.tab-btn[data-tab="website"]').classList.contains('active')) {
                    document.querySelector('.tab-btn[data-tab="text"]').click();
                }

                this.showToast('✅ Dịch thành công!', 'success');

            } catch (err) {
                console.error(err);
                UI.text.target.value = "❌ Lỗi kết nối. Vui lòng thử lại.";
                this.showToast('❌ Lỗi kết nối. Vui lòng thử lại!', 'error');
            } finally {
                UI.text.loader.style.display = "none";
            }
        },

        setupTranslation: function() {
            UI.btn.translate.addEventListener('click', () => this.performTranslation());
            
            // Đếm ký tự khi nhập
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

                // Auto translate khi đang gõ
                if (autoTranslate && length > 0) {
                    clearTimeout(translateTimeout);
                    translateTimeout = setTimeout(() => {
                        this.performTranslation();
                    }, 1000);
                }
            });
        },

        // Xử lý Quét chữ từ Ảnh (AI OCR)
        setupImageOCR: function() {
            UI.image.dropZone.addEventListener('click', () => UI.image.input.click());
            
            UI.image.input.addEventListener('change', async (e) => {
                const file = e.target.files[0];
                if (!file) return;
                this.processImage(file);
            });
        },

        // Xử lý kéo thả ảnh
        setupDragDrop: function() {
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

        processImage: async function(file) {
            UI.image.preview.src = URL.createObjectURL(file);
            UI.image.container.style.display = "block";
            UI.image.status.innerText = "❄️ Shenhe đang đọc chữ...";

            const langMap = {
                'vi': 'vie', 'en': 'eng', 'zh-CN': 'chi_sim', 
                'ja': 'jpn', 'ko': 'kor', 'fr': 'fra', 'de': 'deu',
                'es': 'spa', 'ru': 'rus', 'th': 'tha', 'ar': 'ara',
                'hi': 'hin', 'auto': 'eng'
            };
            const ocrLang = langMap[UI.lang.source.value] || 'eng';

            try {
                const { data: { text } } = await Tesseract.recognize(file, ocrLang);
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
        setupWebTranslate: function() {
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
        },

        // Xử lý giọng nói (Speech-to-Text)
        setupVoiceInput: function() {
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
                    // Already started
                    recognition.stop();
                    setTimeout(() => recognition.start(), 100);
                }
            });
        },

        // Keyboard shortcuts
        setupKeyboardShortcuts: function() {
            UI.text.source.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    this.performTranslation();
                }
            });
        },

        // Các tiện ích phụ
        setupUtilities: function() {
            // Đổi ngôn ngữ
            UI.lang.swapBtn.addEventListener('click', () => {
                const sourceVal = UI.lang.source.value;
                const targetVal = UI.lang.target.value;

                if (sourceVal === 'auto') {
                    if (targetVal !== 'auto') {
                        UI.lang.target.value = 'vi';
                    }
                    const txt = UI.text.source.value;
                    UI.text.source.value = UI.text.target.value;
                    UI.text.target.value = txt;
                } else {
                    UI.lang.source.value = targetVal === 'auto' ? 'vi' : targetVal;
                    UI.lang.target.value = sourceVal;
                    
                    const txt = UI.text.source.value;
                    UI.text.source.value = UI.text.target.value;
                    UI.text.target.value = txt;
                }
                
                if (UI.text.source.value.trim()) {
                    this.performTranslation();
                }
                
                this.showToast('🔄 Đã đảo ngược ngôn ngữ', 'success');
            });

            // Copy
            UI.btn.copy.addEventListener('click', () => {
                if(UI.text.target.value) {
                    navigator.clipboard.writeText(UI.text.target.value);
                    this.showToast('📋 Đã sao chép!', 'success');
                }
            });

            // Paste
            UI.btn.paste.addEventListener('click', async () => {
                try {
                    const text = await navigator.clipboard.readText();
                    UI.text.source.value = text;
                    UI.text.count.innerText = `${text.length}/5000`;
                    if (autoTranslate) {
                        this.performTranslation();
                    }
                } catch (err) {
                    this.showToast('❌ Không thể dán', 'error');
                }
            });

            // Clear
            UI.btn.clear.addEventListener('click', () => {
                UI.text.source.value = '';
                UI.text.target.value = '';
                UI.text.count.innerText = '0/5000';
                UI.lang.detected.textContent = '';
                UI.text.count.classList.remove('char-warning', 'char-error');
                this.showToast('🗑️ Đã xóa', 'success');
            });

            // Text to Speech
            const speak = (text, lang) => {
                if (!text || !settings.speech) return;
                const u = new SpeechSynthesisUtterance(text);
                
                const langMap = {
                    'vi': 'vi-VN', 'en': 'en-US', 'zh-CN': 'zh-CN',
                    'ja': 'ja-JP', 'ko': 'ko-KR', 'fr': 'fr-FR',
                    'de': 'de-DE', 'es': 'es-ES', 'ru': 'ru-RU',
                    'th': 'th-TH', 'ar': 'ar-SA', 'hi': 'hi-IN',
                    'auto': 'vi-VN'
                };
                
                u.lang = langMap[lang] || 'vi-VN';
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

        // Settings Panel
        setupSettings: function() {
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
                
                // Only close history panel if not pinned
                if (!isPinned) {
                    UI.history.panel.classList.remove('active');
                }
            }
        });
        },

        // History Panel
        setupHistoryPanel: function() {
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
                
                // Save pin state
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

        // Thêm vào lịch sử
        addToHistory: function(source, target, sl, tl, time) {
            const item = {
                source,
                target,
                sl: sl === 'auto' ? 'auto' : sl,
                tl,
                time: Date.now(),
                duration: time
            };
            
            const exists = translationHistory.some(h => h.source === source && h.target === target);
            if (!exists) {
                translationHistory.unshift(item);
                if (translationHistory.length > 20) {
                    translationHistory = translationHistory.slice(0, 20);
                }
                localStorage.setItem('shenheHistory', JSON.stringify(translationHistory));
                this.renderHistory();
            }
        },

        // Hiển thị lịch sử
        renderHistory: function() {
            // Clear both lists
            UI.history.list.innerHTML = '';
            UI.history.panelList.innerHTML = '';
            
            if (translationHistory.length === 0) {
                const emptyMsg = '<p style="text-align:center;color:#888;font-size:0.8rem">Chưa có lịch sử dịch</p>';
                UI.history.list.innerHTML = emptyMsg;
                UI.history.panelList.innerHTML = emptyMsg;
                return;
            }

            translationHistory.forEach((item, index) => {
                const createItem = () => {
                    const div = document.createElement('div');
                    div.className = 'history-panel-item';
                    div.innerHTML = `
                        <div class="source-text">${this.escapeHtml(item.source)}</div>
                        <div class="target-text">${this.escapeHtml(item.target)}</div>
                        <div class="lang-info">${langNames[item.sl] || item.sl} → ${langNames[item.tl] || item.tl} • ${item.duration}ms</div>
                    `;
                    div.addEventListener('click', () => {
                        UI.text.source.value = item.source;
                        UI.text.target.value = item.target;
                        UI.lang.source.value = item.sl;
                        UI.lang.target.value = item.tl;
                        UI.text.count.innerText = `${item.source.length}/5000`;
                        UI.history.panel.classList.remove('active');
                    });
                    return div;
                };

                UI.history.list.appendChild(createItem());
                UI.history.panelList.appendChild(createItem());
            });
        },

        // Escape HTML
        escapeHtml: function(text) {
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        },

        // Hiển thị toast
        showToast: function(message, type = '') {
            UI.toast.textContent = message;
            UI.toast.className = 'toast ' + type;
            UI.toast.classList.add('show');
            
            setTimeout(() => {
                UI.toast.classList.remove('show');
            }, 3000);
        },

        // Cập nhật số lượng dịch
        updateTranslationCount: function() {
            const countElement = document.getElementById('translationCount');
            if (countElement) {
                countElement.textContent = translationStats.totalTranslations;
            }
        },

        // Tăng số lượng dịch
        incrementTranslationCount: function() {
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
            navigator.serviceWorker.register('/Shenhe-Translate/sw.js')
                .then(reg => console.log('Service Worker registered:', reg.scope))
                .catch(err => console.log('Service Worker registration failed:', err));
        });
    }
});

