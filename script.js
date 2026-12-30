document.addEventListener('DOMContentLoaded', () => {
    const MAX_CHARS = 5000;
    const MAX_HISTORY_ITEMS = 50;

    // --- 1. KHAI BÁO CÁC PHẦN TỬ GIAO DIỆN ---
    const UI = {
        text: {
            source: document.getElementById('sourceText'),
            target: document.getElementById('targetText'),
            count: document.getElementById('charCount'),
            loader: document.getElementById('loader'),
            provider: document.getElementById('translationSource'),
            romanBox: document.getElementById('romanizationBox'),
            romanText: document.getElementById('romanizationText')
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
            stopSpeak: document.getElementById('stopSpeakBtn'),
            copyRoman: document.getElementById('copyRomanBtn'),
            voiceInput: document.getElementById('voiceInputBtn'),
            settings: document.getElementById('settingsBtn'),
            closeSettings: document.getElementById('closeSettingsBtn'),
            historyToggle: document.getElementById('historyToggleBtn'),
            closeHistory: document.getElementById('closeHistoryBtn'),
            pinHistory: document.getElementById('pinHistoryBtn'),
            clearHistoryPanel: document.getElementById('clearHistoryPanelBtn'),
            favoriteFilter: document.getElementById('favoriteFilterBtn'),
            exportHistory: document.getElementById('exportHistoryBtn')
        },
        tabs: {
            buttons: document.querySelectorAll('.tab-btn'),
            panels: document.querySelectorAll('.tab-panel')
        },
        web: {
            url: document.getElementById('websiteUrl'),
            btn: document.getElementById('translateWebBtn')
        },
        history: {
            panel: document.getElementById('historyPanel'),
            list: document.getElementById('historyPanelList'),
            search: document.getElementById('historySearchInput')
        },
        settings: {
            panel: document.getElementById('settingsPanel'),
            darkMode: document.getElementById('darkModeToggle'),
            autoTranslate: document.getElementById('autoTranslateToggleSetting'),
            speech: document.getElementById('speechToggle'),
            speechRate: document.getElementById('speechRateSelect'),
            snowEffect: document.getElementById('snowEffectToggle'),
            reducedFx: document.getElementById('reducedFxToggle'),
            autoFallback: document.getElementById('autoFallbackToggle')
        },
        stats: {
            translations: document.getElementById('translationCount'),
            history: document.getElementById('historyCount')
        },
        toast: document.getElementById('toast'),
        toastText: document.getElementById('toastText'),
        toastAction: document.getElementById('toastActionBtn'),
        confirm: {
            modal: document.getElementById('confirmModal'),
            title: document.getElementById('confirmModalTitle'),
            message: document.getElementById('confirmModalMessage'),
            ok: document.getElementById('confirmOkBtn'),
            cancel: document.getElementById('confirmCancelBtn'),
            close: document.getElementById('confirmCloseBtn')
        }
    };

    // --- 2. BẢNG ÁNH XẠ ĐẦY ĐỦ 18 NGÔN NGỮ ---
    const LANG_NAMES = {
        auto: 'Tự động',
        vi: 'Tiếng Việt',
        en: 'Tiếng Anh',
        'zh-CN': 'Tiếng Trung',
        ja: 'Tiếng Nhật',
        ko: 'Tiếng Hàn',
        fr: 'Tiếng Pháp',
        de: 'Tiếng Đức',
        es: 'Tiếng Tây Ban Nha',
        ru: 'Tiếng Nga',
        th: 'Tiếng Thái',
        ar: 'Tiếng Ả Rập',
        hi: 'Tiếng Hindi',
        id: 'Tiếng Indonesia',
        ms: 'Tiếng Malaysia',
        pt: 'Tiếng Bồ Đào Nha',
        it: 'Tiếng Ý',
        nl: 'Tiếng Hà Lan'
    };

    const OCR_LANG_MAP = {
        auto: 'eng',
        vi: 'vie',
        en: 'eng',
        'zh-CN': 'chi_sim',
        ja: 'jpn',
        ko: 'kor',
        fr: 'fra',
        de: 'deu',
        es: 'spa',
        ru: 'rus',
        th: 'tha',
        ar: 'ara',
        hi: 'hin',
        id: 'ind',
        ms: 'msa',
        pt: 'por',
        it: 'ita',
        nl: 'nld'
    };

    const SPEECH_LANG_MAP = {
        auto: 'vi-VN',
        vi: 'vi-VN',
        en: 'en-US',
        'zh-CN': 'zh-CN',
        ja: 'ja-JP',
        ko: 'ko-KR',
        fr: 'fr-FR',
        de: 'de-DE',
        es: 'es-ES',
        ru: 'ru-RU',
        th: 'th-TH',
        ar: 'ar-SA',
        hi: 'hi-IN',
        id: 'id-ID',
        ms: 'ms-MY',
        pt: 'pt-PT',
        it: 'it-IT',
        nl: 'nl-NL'
    };

    // --- 3. QUẢN LÝ TRẠNG THÁI & LƯU TRỮ ---
    const DEFAULT_SETTINGS = {
        darkMode: window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches,
        autoTranslate: false,
        speech: true,
        speechRate: 1,
        snowEffect: true,
        reducedFx: false,
        autoFallback: true,
        historyPinned: false,
        sourceLang: 'auto',
        targetLang: 'vi'
    };

    function safeLoadJSON(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch {
            return fallback;
        }
    }

    const storedSettings = safeLoadJSON('shenheSettings', null);
    let settings = { ...DEFAULT_SETTINGS, ...(storedSettings || {}) };
    let translationHistory = safeLoadJSON('shenheHistory', []);
    if (!Array.isArray(translationHistory)) translationHistory = [];
    let translationStats = safeLoadJSON('shenheStats', { totalTranslations: 0 });

    const isSpeechRecognitionSupported = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    let recognition = null;
    let translateTimeout = null;
    let toastTimeout = null;
    let toastActionHandler = null;
    let activeController = null;
    let lastDetectedLang = null;
    let lastTranslatedSource = '';
    let lastRomanization = '';
    let hasValidTranslation = false;
    let showFavoritesOnly = false;
    let isTranslating = false;
    let confirmResolver = null;

    // --- 4. HÀM TIỆN ÍCH ---
    function normalizeLangCode(code) {
        if (!code) return null;
        const lower = String(code).toLowerCase();
        if (lower === 'zh' || lower.startsWith('zh-')) return 'zh-CN';
        if (lower.startsWith('pt')) return 'pt';
        if (lower.startsWith('en')) return 'en';
        if (lower.startsWith('fr')) return 'fr';
        if (lower.startsWith('de')) return 'de';
        if (lower.startsWith('es')) return 'es';
        if (lower.startsWith('it')) return 'it';
        if (lower.startsWith('nl')) return 'nl';
        if (lower.startsWith('id')) return 'id';
        if (lower.startsWith('ms')) return 'ms';
        if (lower.startsWith('vi')) return 'vi';
        if (lower.startsWith('ja')) return 'ja';
        if (lower.startsWith('ko')) return 'ko';
        if (lower.startsWith('ru')) return 'ru';
        if (lower.startsWith('th')) return 'th';
        if (lower.startsWith('ar')) return 'ar';
        if (lower.startsWith('hi')) return 'hi';
        return code;
    }

    function selectHasValue(selectEl, value) {
        return Array.from(selectEl.options).some((opt) => opt.value === value);
    }

    // Nhận diện nhanh ngôn ngữ khi phải gọi MyMemory ở chế độ 'auto'
    function guessSourceLanguage(text, targetLang) {
        if (/[\u3040-\u30ff]/.test(text)) return 'ja';
        if (/[\uac00-\ud7af]/.test(text)) return 'ko';
        if (/[\u4e00-\u9fff]/.test(text)) return 'zh-CN';
        if (/[\u0400-\u04ff]/.test(text)) return 'ru';
        if (/[\u0e00-\u0e7f]/.test(text)) return 'th';
        if (/[\u0600-\u06ff]/.test(text)) return 'ar';
        if (/[\u0900-\u097f]/.test(text)) return 'hi';
        if (/[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/.test(text)) return 'vi';
        return targetLang === 'en' ? 'vi' : 'en';
    }

    function splitIntoChunks(text, maxChunk = 450) {
        if (text.length <= maxChunk) return [text];
        const parts = text.split(/(\n+|(?<=[.!?。！？])\s+)/);
        const chunks = [];
        let current = '';

        for (const part of parts) {
            if (!part) continue;
            if ((current + part).length <= maxChunk) {
                current += part;
            } else {
                if (current) chunks.push(current);
                if (part.length <= maxChunk) {
                    current = part;
                } else {
                    for (let i = 0; i < part.length; i += maxChunk) {
                        chunks.push(part.slice(i, i + maxChunk));
                    }
                    current = '';
                }
            }
        }
        if (current) chunks.push(current);
        return chunks;
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = String(text ?? '');
        return div.innerHTML;
    }

    function updateCharCount() {
        const length = UI.text.source.value.length;
        UI.text.count.textContent = `${length}/${MAX_CHARS}`;
        UI.text.count.classList.remove('char-warning', 'char-error');
        if (length >= 4500) {
            UI.text.count.classList.add('char-error');
        } else if (length >= 4000) {
            UI.text.count.classList.add('char-warning');
        }
    }

    function hideToast() {
        clearTimeout(toastTimeout);
        UI.toast.classList.remove('show');
        toastActionHandler = null;
        if (UI.toastAction) {
            UI.toastAction.hidden = true;
            UI.toastAction.textContent = '';
        }
    }

    function showToast(message, type = '', options = null) {
        if (UI.toastText) {
            UI.toastText.textContent = message;
        } else {
            UI.toast.textContent = message;
        }

        const hasAction = Boolean(options?.actionLabel && typeof options?.onAction === 'function');
        toastActionHandler = hasAction ? options.onAction : null;
        if (UI.toastAction) {
            UI.toastAction.hidden = !hasAction;
            UI.toastAction.textContent = hasAction ? options.actionLabel : '';
        }

        UI.toast.className = 'toast' + (type ? ' ' + type : '') + (hasAction ? ' has-action' : '');
        // Buộc reflow để toast lặp lại vẫn có hiệu ứng
        void UI.toast.offsetWidth;
        UI.toast.classList.add('show');
        clearTimeout(toastTimeout);
        const duration = Number(options?.duration) || (hasAction ? 5000 : 3000);
        toastTimeout = setTimeout(hideToast, duration);
    }

    if (UI.toastAction) {
        UI.toastAction.addEventListener('click', () => {
            const handler = toastActionHandler;
            hideToast();
            if (typeof handler === 'function') handler();
        });
    }

    function closeConfirm(result) {
        if (UI.confirm.modal) UI.confirm.modal.hidden = true;
        if (confirmResolver) {
            const resolve = confirmResolver;
            confirmResolver = null;
            resolve(Boolean(result));
        }
    }

    function showConfirm({ title = 'Xác nhận', message = 'Bạn có chắc chắn muốn thực hiện thao tác này?', confirmLabel = 'Xác nhận' } = {}) {
        if (!UI.confirm.modal) return Promise.resolve(window.confirm(message));
        if (confirmResolver) closeConfirm(false);

        UI.confirm.title.innerHTML = `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${escapeHtml(title)}`;
        UI.confirm.message.textContent = message;
        UI.confirm.ok.textContent = confirmLabel;
        UI.confirm.modal.hidden = false;
        UI.confirm.ok.focus();

        return new Promise((resolve) => {
            confirmResolver = resolve;
        });
    }

    if (UI.confirm.modal) {
        UI.confirm.ok.addEventListener('click', () => closeConfirm(true));
        UI.confirm.cancel.addEventListener('click', () => closeConfirm(false));
        UI.confirm.close.addEventListener('click', () => closeConfirm(false));
        UI.confirm.modal.addEventListener('click', (e) => {
            if (e.target === UI.confirm.modal) closeConfirm(false);
        });
    }

    function setTranslatingState(active) {
        isTranslating = active;
        UI.text.loader.style.display = active ? 'flex' : 'none';
        UI.text.loader.setAttribute('aria-hidden', String(!active));
        UI.btn.translate.disabled = active;
        const label = UI.btn.translate.querySelector('span');
        if (label) {
            label.textContent = active ? 'Đang dịch...' : 'Dịch Ngay';
        }
    }

    // --- 5. CÁC NGUỒN DỊCH (GOOGLE GTX + PHIÊN ÂM + MYMEMORY FALLBACK) ---
    async function translateChunkWithGoogle(chunk, sl, tl, signal) {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&dt=rm&q=${encodeURIComponent(chunk)}`;
        const res = await fetch(url, { signal });
        if (!res.ok) {
            throw new Error(`Google HTTP ${res.status}`);
        }
        const data = await res.json();
        if (!Array.isArray(data) || !Array.isArray(data[0])) {
            throw new Error('Phản hồi Google không hợp lệ');
        }
        const textParts = [];
        const targetRomanParts = [];
        for (const item of data[0]) {
            if (!Array.isArray(item)) continue;
            if (item[0]) {
                textParts.push(item[0]);
            } else if (item[2]) {
                // Phần tử phiên âm (Pinyin / Romaji / Romanization) của bản dịch
                targetRomanParts.push(item[2]);
            }
        }
        return {
            text: textParts.join(''),
            romanization: targetRomanParts.join(' ').trim(),
            detectedLang: normalizeLangCode(data[2] || sl)
        };
    }

    async function translateWithGoogle(text, sl, tl, signal) {
        const chunks = splitIntoChunks(text, 1500);
        const results = [];
        const romanResults = [];
        let detected = sl;

        for (let i = 0; i < chunks.length; i++) {
            const out = await translateChunkWithGoogle(chunks[i], sl, tl, signal);
            results.push(out.text);
            if (out.romanization) romanResults.push(out.romanization);
            if (i === 0 && out.detectedLang) detected = out.detectedLang;
        }

        return {
            text: results.join(''),
            romanization: romanResults.join(' ').trim(),
            detectedLang: detected,
            provider: 'Google'
        };
    }

    async function translateChunkWithMyMemory(chunk, sl, tl, signal) {
        const mmSource = sl === 'auto' ? guessSourceLanguage(chunk, tl) : sl;
        if (mmSource === tl) {
            return { text: chunk, detectedLang: mmSource };
        }
        const pair = `${mmSource}|${tl}`;
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(pair)}`;
        const res = await fetch(url, { signal });
        if (!res.ok) {
            throw new Error(`MyMemory HTTP ${res.status}`);
        }
        const data = await res.json();
        const translated = data?.responseData?.translatedText;
        if (!translated || data?.responseStatus === 403 || data?.responseStatus === 429) {
            throw new Error(data?.responseDetails || 'MyMemory không trả về kết quả hợp lệ');
        }
        return {
            text: translated,
            detectedLang: mmSource
        };
    }

    async function translateWithMyMemory(text, sl, tl, signal) {
        const effectiveSl = sl === 'auto' ? guessSourceLanguage(text, tl) : sl;
        const chunks = splitIntoChunks(text, 450);
        const results = [];

        for (const chunk of chunks) {
            const out = await translateChunkWithMyMemory(chunk, effectiveSl, tl, signal);
            results.push(out.text);
        }

        return {
            text: results.join(''),
            detectedLang: effectiveSl,
            provider: 'MyMemory'
        };
    }

    /**
     * Dịch thông minh có bảo vệ thuật ngữ Glossary và tự động fallback sang MyMemory khi Google lỗi.
     * Trả về { text, detectedLang, provider, usedFallback, appliedCount, romanization }.
     */
    async function translateSmart(text, sl, tl, signal) {
        const rawText = String(text ?? '');
        if (!rawText.trim()) {
            return {
                text: rawText,
                detectedLang: sl,
                provider: 'none',
                usedFallback: false,
                appliedCount: 0,
                romanization: ''
            };
        }

        const glossaryApi = window.ShenheFeatures?.glossary;
        const prepared = glossaryApi
            ? glossaryApi.protect(rawText)
            : { text: rawText, tokens: [], appliedCount: 0 };

        let translation;
        let usedFallback = false;

        try {
            translation = await translateWithGoogle(prepared.text, sl, tl, signal);
        } catch (googleErr) {
            if (signal?.aborted) throw googleErr;
            if (settings.autoFallback === false) throw googleErr;
            console.warn('Google GTX lỗi, chuyển sang MyMemory dự phòng:', googleErr);
            translation = await translateWithMyMemory(prepared.text, sl, tl, signal);
            usedFallback = true;
        }

        const finalText = glossaryApi
            ? glossaryApi.restore(translation.text, prepared.tokens)
            : translation.text;

        return {
            text: finalText,
            detectedLang: translation.detectedLang,
            provider: translation.provider || (usedFallback ? 'MyMemory' : 'Google'),
            usedFallback,
            appliedCount: prepared.appliedCount || 0,
            romanization: (translation.romanization || '').trim()
        };
    }

    // --- 6. APP CONTROLLER ---
    const App = {
        init() {
            this.loadSettings();
            this.setupTabs();
            this.setupTranslation();
            this.setupWebTranslate();
            this.setupUtilities();
            this.setupVoiceInput();
            this.setupKeyboardShortcuts();
            this.setupSettings();
            this.setupHistoryPanel();
            this.updateStats();
            this.renderHistory();
        },

        loadSettings() {
            document.body.classList.toggle('dark-mode', Boolean(settings.darkMode));
            UI.settings.darkMode.checked = Boolean(settings.darkMode);

            UI.settings.autoTranslate.checked = Boolean(settings.autoTranslate);
            UI.settings.speech.checked = Boolean(settings.speech);

            const rate = Number(settings.speechRate) || 1;
            UI.settings.speechRate.value = selectHasValue(UI.settings.speechRate, String(rate)) ? String(rate) : '1';
            settings.speechRate = Number(UI.settings.speechRate.value);

            const snowflakes = document.querySelector('.snowflakes');
            if (snowflakes) snowflakes.style.display = settings.snowEffect === false ? 'none' : 'block';
            UI.settings.snowEffect.checked = settings.snowEffect !== false;

            document.body.classList.toggle('reduced-fx', Boolean(settings.reducedFx));
            UI.settings.reducedFx.checked = Boolean(settings.reducedFx);

            UI.settings.autoFallback.checked = settings.autoFallback !== false;

            if (settings.sourceLang && selectHasValue(UI.lang.source, settings.sourceLang)) {
                UI.lang.source.value = settings.sourceLang;
            }
            if (settings.targetLang && selectHasValue(UI.lang.target, settings.targetLang)) {
                UI.lang.target.value = settings.targetLang;
            }

            this.syncVoiceButtonVisibility();

            if (settings.historyPinned) {
                UI.btn.pinHistory.classList.add('pinned');
                UI.btn.pinHistory.setAttribute('aria-pressed', 'true');
                UI.history.panel.classList.add('active');
                UI.btn.historyToggle.setAttribute('aria-expanded', 'true');
            }
        },

        saveSettings() {
            try {
                localStorage.setItem('shenheSettings', JSON.stringify(settings));
            } catch {
                // Bỏ qua lỗi quota localStorage
            }
        },

        syncVoiceButtonVisibility() {
            const speechOn = Boolean(settings.speech);
            UI.btn.voiceInput.hidden = !isSpeechRecognitionSupported || !speechOn;
            UI.btn.speakSource.hidden = !speechOn;
            UI.btn.speakTarget.hidden = !speechOn;
            if (!speechOn) {
                UI.btn.stopSpeak.hidden = true;
            }
            const fcSpeak = document.getElementById('flashcardSpeakBtn');
            if (fcSpeak) fcSpeak.hidden = !speechOn;
        },

        activateTab(tabId) {
            const panelMap = {
                text: 'textPanel',
                image: 'imagePanel',
                document: 'docPanel',
                website: 'websitePanel'
            };
            const resolved = Object.prototype.hasOwnProperty.call(panelMap, tabId) ? tabId : 'text';
            const targetPanelId = panelMap[resolved];

            UI.tabs.buttons.forEach((btn) => {
                const isActive = btn.getAttribute('data-tab') === resolved;
                btn.classList.toggle('active', isActive);
                btn.setAttribute('aria-selected', String(isActive));
            });
            UI.tabs.panels.forEach((panel) => {
                panel.classList.toggle('active', panel.id === targetPanelId);
            });
        },

        setupTabs() {
            UI.tabs.buttons.forEach((btn) => {
                btn.addEventListener('click', () => {
                    this.activateTab(btn.getAttribute('data-tab'));
                });
            });
        },

        async performTranslation(inputText = null) {
            clearTimeout(translateTimeout);
            const rawText = inputText !== null ? inputText : UI.text.source.value;
            const text = rawText.trim();
            if (!text) {
                if (inputText === null) showToast('⚠️ Vui lòng nhập văn bản cần dịch', 'warning');
                return;
            }

            if (text.length > MAX_CHARS) {
                showToast(`⚠️ Văn bản vượt quá ${MAX_CHARS} ký tự`, 'warning');
                return;
            }

            const sl = UI.lang.source.value;
            const tl = UI.lang.target.value;

            if (sl !== 'auto' && sl === tl) {
                showToast(`⚠️ Ngôn ngữ nguồn và đích đều là ${LANG_NAMES[tl] || tl}`, 'warning');
                return;
            }

            // Hủy request cũ nếu đang chạy (chống race condition khi gõ Auto Translate)
            if (activeController) activeController.abort();
            activeController = new AbortController();
            const { signal } = activeController;

            setTranslatingState(true);
            const startTime = Date.now();

            try {
                const result = await translateSmart(text, sl, tl, signal);
                if (signal.aborted) return;

                const finalText = result.text;
                const usedFallback = result.usedFallback;
                const appliedCount = result.appliedCount;
                const duration = Date.now() - startTime;
                UI.text.target.value = finalText;
                hasValidTranslation = true;
                lastTranslatedSource = text;

                // Hiển thị phiên âm (Pinyin / Romaji / Romanization) nếu có và khác bản dịch thuần
                const roman = (result.romanization || '').trim();
                lastRomanization = roman && roman.toLowerCase() !== finalText.trim().toLowerCase() ? roman : '';
                if (lastRomanization) {
                    UI.text.romanText.textContent = lastRomanization;
                    UI.text.romanBox.hidden = false;
                } else {
                    UI.text.romanText.textContent = '';
                    UI.text.romanBox.hidden = true;
                }

                const detected = result.detectedLang && result.detectedLang !== 'auto'
                    ? result.detectedLang
                    : null;

                if (sl === 'auto' && detected) {
                    lastDetectedLang = detected;
                    const suffix = usedFallback ? ' (ước đoán)' : '';
                    UI.lang.detected.textContent = `Phát hiện: ${LANG_NAMES[detected] || detected}${suffix}`;
                } else {
                    lastDetectedLang = null;
                    UI.lang.detected.textContent = '';
                }

                const glossarySuffix = appliedCount > 0
                    ? ` • ${appliedCount} thuật ngữ`
                    : '';
                UI.text.provider.textContent = usedFallback
                    ? `Nguồn: MyMemory (dự phòng) • ${duration}ms${glossarySuffix}`
                    : `Nguồn: Google • ${duration}ms${glossarySuffix}`;

                const sameDetected = sl === 'auto' && detected && detected === tl;
                if (!sameDetected) {
                    this.addToHistory(
                        text,
                        finalText,
                        sl === 'auto' ? (detected || 'auto') : sl,
                        tl,
                        duration,
                        result.provider,
                        lastRomanization
                    );
                    this.incrementTranslationCount();
                }

                // Tự cập nhật khung Song ngữ nếu người dùng đang bật chế độ đó
                window.ShenheFeatures?.refreshBilingualIfActive?.();

                if (sameDetected) {
                    showToast(`ℹ️ Văn bản gốc đã là ${LANG_NAMES[tl] || tl}`, 'warning');
                } else {
                    showToast(
                        usedFallback
                            ? '✅ Dịch thành công (nguồn dự phòng MyMemory)'
                            : (appliedCount > 0
                                ? `✅ Dịch thành công (áp dụng ${appliedCount} thuật ngữ)!`
                                : '✅ Dịch thành công!'),
                        'success'
                    );
                }
            } catch (err) {
                if (signal.aborted) return;
                console.error('Lỗi dịch:', err);
                hasValidTranslation = false;
                lastRomanization = '';
                UI.text.target.value = '';
                UI.text.romanText.textContent = '';
                UI.text.romanBox.hidden = true;
                UI.text.provider.textContent = 'Không thể kết nối máy chủ dịch';
                if (!navigator.onLine) {
                    showToast('📴 Bạn đang ngoại tuyến, chưa thể dịch', 'error');
                } else {
                    showToast('❌ Lỗi kết nối API dịch (giới hạn/mạng). Vui lòng thử lại sau!', 'error');
                }
            } finally {
                if (activeController && activeController.signal === signal) {
                    activeController = null;
                    setTranslatingState(false);
                }
            }
        },

        setupTranslation() {
            UI.btn.translate.addEventListener('click', () => this.performTranslation());

            UI.lang.source.addEventListener('change', () => {
                settings.sourceLang = UI.lang.source.value;
                this.saveSettings();
                if (UI.lang.source.value !== 'auto') {
                    UI.lang.detected.textContent = '';
                    lastDetectedLang = null;
                }
                if (hasValidTranslation) {
                    hasValidTranslation = false;
                    window.ShenheFeatures?.markInsightStale?.('Ngôn ngữ đã thay đổi — nhấn Dịch Ngay để cập nhật.');
                }
            });

            UI.lang.target.addEventListener('change', () => {
                settings.targetLang = UI.lang.target.value;
                this.saveSettings();
                if (hasValidTranslation) {
                    hasValidTranslation = false;
                    window.ShenheFeatures?.markInsightStale?.('Ngôn ngữ đích đã thay đổi — nhấn Dịch Ngay để cập nhật.');
                }
                window.ShenheImageTranslator?.onTargetLangChange?.();
            });

            UI.text.source.addEventListener('input', () => {
                updateCharCount();
                const currentTrimmed = UI.text.source.value.trim();

                if (!currentTrimmed) {
                    clearTimeout(translateTimeout);
                    hasValidTranslation = false;
                    lastTranslatedSource = '';
                    lastRomanization = '';
                    lastDetectedLang = null;
                    UI.text.target.value = '';
                    UI.text.provider.textContent = '';
                    UI.text.romanText.textContent = '';
                    UI.text.romanBox.hidden = true;
                    UI.lang.detected.textContent = '';
                    window.ShenheFeatures?.resetInsight?.();
                    return;
                }

                if (currentTrimmed !== lastTranslatedSource) {
                    hasValidTranslation = false;
                    window.ShenheFeatures?.markInsightStale?.('Văn bản gốc đã thay đổi — nhấn Dịch Ngay để cập nhật.');
                    if (UI.lang.source.value === 'auto') {
                        UI.lang.detected.textContent = '';
                        lastDetectedLang = null;
                    }
                }

                if (settings.autoTranslate) {
                    clearTimeout(translateTimeout);
                    translateTimeout = setTimeout(() => {
                        this.performTranslation();
                    }, 900);
                }
            });
        },

        // --- DỊCH WEBSITE ---
        setupWebTranslate() {
            const handleWebTranslate = () => {
                let raw = UI.web.url.value.trim();
                if (!raw) {
                    showToast('⚠️ Vui lòng nhập đường dẫn trang web!', 'warning');
                    UI.web.url.focus();
                    return;
                }

                if (/^(javascript|data|vbscript|file):/i.test(raw)) {
                    showToast('❌ Đường dẫn không được hỗ trợ!', 'error');
                    return;
                }

                if (!/^https?:\/\//i.test(raw)) {
                    raw = 'https://' + raw;
                }

                let parsed;
                try {
                    parsed = new URL(raw);
                    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname.includes('.')) {
                        throw new Error('Hostname invalid');
                    }
                } catch {
                    showToast('⚠️ URL không hợp lệ (VD: https://genshin.hoyoverse.com)', 'warning');
                    return;
                }

                const link = `https://translate.google.com/translate?sl=${encodeURIComponent(UI.lang.source.value)}&tl=${encodeURIComponent(UI.lang.target.value)}&u=${encodeURIComponent(parsed.href)}`;
                window.open(link, '_blank', 'noopener,noreferrer');
                showToast('🌐 Đang mở bản dịch trang web...', 'success');
            };

            UI.web.btn.addEventListener('click', handleWebTranslate);
            UI.web.url.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    handleWebTranslate();
                }
            });
        },

        // --- NHẬP GIỌNG NÓI ---
        setupVoiceInput() {
            if (!isSpeechRecognitionSupported) {
                this.syncVoiceButtonVisibility();
                return;
            }

            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            recognition = new SpeechRecognition();
            recognition.continuous = false;
            recognition.interimResults = true;

            recognition.onstart = () => {
                UI.btn.voiceInput.classList.add('recording');
                UI.btn.voiceInput.title = 'Đang nghe... (nhấn để dừng)';
                UI.text.source.placeholder = '🗣️ Đang lắng nghe giọng nói...';
            };

            recognition.onresult = (event) => {
                let finalTranscript = '';
                for (let i = event.resultIndex; i < event.results.length; i++) {
                    if (event.results[i].isFinal) {
                        finalTranscript += event.results[i][0].transcript;
                    }
                }

                if (finalTranscript) {
                    const current = UI.text.source.value;
                    const sep = current && !/\s$/.test(current) ? ' ' : '';
                    UI.text.source.value = (current + sep + finalTranscript.trim()).slice(0, MAX_CHARS);
                    updateCharCount();
                    if (settings.autoTranslate) {
                        this.performTranslation();
                    }
                }
            };

            recognition.onerror = (event) => {
                let errorMsg = '❌ Lỗi nhận dạng giọng nói';
                if (event.error === 'not-allowed') errorMsg = '❌ Vui lòng cho phép quyền microphone!';
                else if (event.error === 'no-speech') errorMsg = '⚠️ Không phát hiện giọng nói';
                else if (event.error === 'network') errorMsg = '❌ Lỗi mạng khi nhận dạng giọng nói';
                else if (event.error === 'aborted') return;
                showToast(errorMsg, 'error');
            };

            recognition.onend = () => {
                UI.btn.voiceInput.classList.remove('recording');
                UI.btn.voiceInput.title = 'Nhập bằng giọng nói';
                UI.text.source.placeholder = 'Nhập văn bản cần dịch (Ctrl + Enter để dịch nhanh)...';
            };

            UI.btn.voiceInput.addEventListener('click', () => {
                if (!settings.speech) {
                    showToast('⚠️ Hãy bật tính năng Giọng nói trong Cài đặt', 'warning');
                    return;
                }
                if (UI.btn.voiceInput.classList.contains('recording')) {
                    recognition.stop();
                    return;
                }
                recognition.lang = SPEECH_LANG_MAP[UI.lang.source.value] || 'vi-VN';
                try {
                    recognition.start();
                } catch {
                    recognition.stop();
                }
            });
        },

        // --- PHÍM TẮT ---
        setupKeyboardShortcuts() {
            UI.text.source.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    this.performTranslation();
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    if (UI.confirm.modal && !UI.confirm.modal.hidden) {
                        closeConfirm(false);
                        return;
                    }
                    this.closeSettings();
                    if (!settings.historyPinned) this.closeHistory();
                }
            });
        },

        // --- TIỆN ÍCH ---
        setupUtilities() {
            // Đảo ngôn ngữ thông minh (dùng ngôn ngữ vừa phát hiện khi source = auto)
            UI.lang.swapBtn.addEventListener('click', () => {
                clearTimeout(translateTimeout);
                const sourceVal = UI.lang.source.value;
                const targetVal = UI.lang.target.value;

                if (sourceVal === 'auto') {
                    const detectedValid = lastDetectedLang && selectHasValue(UI.lang.target, lastDetectedLang)
                        ? lastDetectedLang
                        : null;
                    const newTarget = detectedValid && detectedValid !== targetVal
                        ? detectedValid
                        : (targetVal === 'vi' ? 'en' : 'vi');

                    if (selectHasValue(UI.lang.source, targetVal)) {
                        UI.lang.source.value = targetVal;
                    }
                    UI.lang.target.value = newTarget;
                    UI.lang.detected.textContent = '';
                    lastDetectedLang = null;
                } else {
                    if (selectHasValue(UI.lang.source, targetVal)) {
                        UI.lang.source.value = targetVal;
                    }
                    if (selectHasValue(UI.lang.target, sourceVal)) {
                        UI.lang.target.value = sourceVal;
                    }
                }

                settings.sourceLang = UI.lang.source.value;
                settings.targetLang = UI.lang.target.value;
                this.saveSettings();

                const hadValidSwap = hasValidTranslation && Boolean(UI.text.target.value.trim());

                // Chỉ hoán đổi nội dung & dịch lại khi thực sự có bản dịch hợp lệ ở ô đích
                if (hadValidSwap) {
                    const prevSource = UI.text.source.value;
                    UI.text.source.value = UI.text.target.value;
                    UI.text.target.value = prevSource;
                    lastTranslatedSource = '';
                    lastRomanization = '';
                    UI.text.romanText.textContent = '';
                    UI.text.romanBox.hidden = true;
                    window.ShenheFeatures?.resetInsight?.();
                    updateCharCount();
                    if (UI.text.source.value.trim()) {
                        this.performTranslation();
                    }
                } else {
                    hasValidTranslation = false;
                    lastTranslatedSource = '';
                    lastRomanization = '';
                    UI.text.romanText.textContent = '';
                    UI.text.romanBox.hidden = true;
                    UI.text.provider.textContent = '';
                    UI.lang.detected.textContent = '';
                    window.ShenheFeatures?.resetInsight?.();
                    showToast('🔄 Đã đảo ngược ngôn ngữ', 'success');
                }
            });

            // Copy
            UI.btn.copy.addEventListener('click', async () => {
                const text = UI.text.target.value;
                if (!text) {
                    showToast('ℹ️ Chưa có bản dịch để sao chép', 'warning');
                    return;
                }
                try {
                    await navigator.clipboard.writeText(text);
                    showToast('📋 Đã sao chép bản dịch!', 'success');
                } catch {
                    UI.text.target.select();
                    document.execCommand('copy');
                    showToast('📋 Đã sao chép bản dịch!', 'success');
                }
            });

            // Copy phiên âm
            if (UI.btn.copyRoman) {
                UI.btn.copyRoman.addEventListener('click', async () => {
                    const roman = UI.text.romanText.textContent.trim();
                    if (!roman) return;
                    try {
                        await navigator.clipboard.writeText(roman);
                        showToast('📋 Đã sao chép phiên âm!', 'success');
                    } catch {
                        showToast('❌ Không thể sao chép phiên âm', 'error');
                    }
                });
            }

            // Paste
            UI.btn.paste.addEventListener('click', async () => {
                try {
                    const text = await navigator.clipboard.readText();
                    if (!text || !text.trim()) {
                        showToast('ℹ️ Clipboard đang trống hoặc không chứa văn bản', 'warning');
                        return;
                    }
                    UI.text.source.value = text.slice(0, MAX_CHARS);
                    UI.text.source.dispatchEvent(new Event('input', { bubbles: true }));
                    if (text.length > MAX_CHARS) {
                        showToast(`⚠️ Đã dán và cắt còn ${MAX_CHARS} ký tự`, 'warning');
                    }
                } catch {
                    showToast('❌ Không đọc được clipboard — hãy thử nhấn Ctrl+V', 'error');
                }
            });

            // Text-to-Speech (có nút dừng & tốc độ đọc)
            const stopSpeaking = () => {
                if ('speechSynthesis' in window) {
                    window.speechSynthesis.cancel();
                }
                UI.btn.stopSpeak.hidden = true;
            };

            const speak = (text, lang) => {
                if (!text || !text.trim()) {
                    showToast('ℹ️ Chưa có nội dung để đọc', 'warning');
                    return;
                }
                if (!settings.speech) {
                    showToast('⚠️ Hãy bật tính năng Giọng nói trong Cài đặt', 'warning');
                    return;
                }
                if (!('speechSynthesis' in window)) {
                    showToast('❌ Trình duyệt không hỗ trợ đọc văn bản', 'error');
                    return;
                }

                window.speechSynthesis.cancel();
                const resolvedLang = lang === 'auto' ? (lastDetectedLang || 'vi') : lang;
                const utterance = new SpeechSynthesisUtterance(text);
                utterance.lang = SPEECH_LANG_MAP[resolvedLang] || 'vi-VN';
                utterance.rate = Number(settings.speechRate) || 1;

                utterance.onstart = () => { UI.btn.stopSpeak.hidden = false; };
                utterance.onend = () => { UI.btn.stopSpeak.hidden = true; };
                utterance.onerror = () => { UI.btn.stopSpeak.hidden = true; };

                window.speechSynthesis.speak(utterance);
            };

            // Clear
            UI.btn.clear.addEventListener('click', () => {
                clearTimeout(translateTimeout);
                stopSpeaking();
                if (activeController) {
                    activeController.abort();
                    activeController = null;
                    setTranslatingState(false);
                }
                UI.text.source.value = '';
                UI.text.target.value = '';
                UI.text.provider.textContent = '';
                UI.text.romanText.textContent = '';
                UI.text.romanBox.hidden = true;
                UI.lang.detected.textContent = '';
                lastDetectedLang = null;
                lastTranslatedSource = '';
                lastRomanization = '';
                hasValidTranslation = false;
                window.ShenheFeatures?.resetInsight?.();
                updateCharCount();
                UI.text.source.focus();
                showToast('🗑️ Đã xóa nội dung', 'success');
            });

            UI.btn.speakSource.addEventListener('click', () => speak(UI.text.source.value, UI.lang.source.value));
            UI.btn.speakTarget.addEventListener('click', () => speak(UI.text.target.value, UI.lang.target.value));
            UI.btn.stopSpeak.addEventListener('click', stopSpeaking);
            this._speak = speak;
            this._stopSpeaking = stopSpeaking;
        },

        // --- CÀI ĐẶT ---
        closeSettings() {
            UI.settings.panel.classList.remove('active');
            UI.btn.settings.setAttribute('aria-expanded', 'false');
            // Khôi phục bảng lịch sử đã ghim sau khi đóng Cài đặt trên mobile
            if (settings.historyPinned && window.innerWidth <= 900) {
                UI.history.panel.classList.add('active');
                UI.btn.historyToggle.setAttribute('aria-expanded', 'true');
            }
        },

        closeHistory() {
            UI.history.panel.classList.remove('active');
            UI.btn.historyToggle.setAttribute('aria-expanded', 'false');
        },

        setupSettings() {
            UI.btn.settings.addEventListener('click', () => {
                const willOpen = !UI.settings.panel.classList.contains('active');
                UI.settings.panel.classList.toggle('active', willOpen);
                UI.btn.settings.setAttribute('aria-expanded', String(willOpen));
                if (willOpen && (!settings.historyPinned || window.innerWidth <= 900)) {
                    this.closeHistory();
                } else if (!willOpen && settings.historyPinned && window.innerWidth <= 900) {
                    UI.history.panel.classList.add('active');
                    UI.btn.historyToggle.setAttribute('aria-expanded', 'true');
                }
            });

            UI.btn.closeSettings.addEventListener('click', () => this.closeSettings());

            UI.settings.darkMode.addEventListener('change', (e) => {
                settings.darkMode = e.target.checked;
                document.body.classList.toggle('dark-mode', settings.darkMode);
                this.saveSettings();
                showToast(settings.darkMode ? '🌙 Đã bật chế độ tối' : '☀️ Đã bật chế độ sáng', 'success');
            });

            UI.settings.autoTranslate.addEventListener('change', (e) => {
                settings.autoTranslate = e.target.checked;
                this.saveSettings();
                showToast(settings.autoTranslate ? '⚡ Đã bật dịch tự động khi gõ' : '⚡ Đã tắt dịch tự động', 'success');
            });

            UI.settings.speech.addEventListener('change', (e) => {
                settings.speech = e.target.checked;
                if (!settings.speech && 'speechSynthesis' in window) {
                    window.speechSynthesis.cancel();
                    UI.btn.stopSpeak.hidden = true;
                }
                this.syncVoiceButtonVisibility();
                this.saveSettings();
                showToast(settings.speech ? '🔊 Đã bật giọng nói' : '🔇 Đã tắt giọng nói', 'success');
            });

            UI.settings.speechRate.addEventListener('change', (e) => {
                settings.speechRate = Number(e.target.value) || 1;
                this.saveSettings();
                showToast(`🎚️ Tốc độ đọc: ${settings.speechRate}×`, 'success');
            });

            UI.settings.snowEffect.addEventListener('change', (e) => {
                settings.snowEffect = e.target.checked;
                const snowflakes = document.querySelector('.snowflakes');
                if (snowflakes) snowflakes.style.display = settings.snowEffect ? 'block' : 'none';
                this.saveSettings();
                showToast(settings.snowEffect ? '❄️ Đã bật hiệu ứng tuyết' : '❄️ Đã tắt hiệu ứng tuyết', 'success');
            });

            UI.settings.reducedFx.addEventListener('change', (e) => {
                settings.reducedFx = e.target.checked;
                document.body.classList.toggle('reduced-fx', settings.reducedFx);
                this.saveSettings();
                showToast(settings.reducedFx ? '🪶 Đã giảm hiệu ứng mờ' : '✨ Đã bật đầy đủ hiệu ứng kính mờ', 'success');
            });

            UI.settings.autoFallback.addEventListener('change', (e) => {
                settings.autoFallback = e.target.checked;
                this.saveSettings();
                showToast(settings.autoFallback ? '🛡️ Đã bật dự phòng MyMemory' : '🛡️ Đã tắt dự phòng MyMemory', 'success');
            });

            // Đóng panel khi bấm ra ngoài
            document.addEventListener('click', (e) => {
                const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
                const hit = (el) => Boolean(el && (el.contains(e.target) || path.includes(el)));
                const insideSettings = hit(UI.settings.panel) || hit(UI.btn.settings);
                const insideHistory = hit(UI.history.panel) || hit(UI.btn.historyToggle);
                const insideConfirm = UI.confirm.modal && !UI.confirm.modal.hidden && hit(UI.confirm.modal);
                const insideToast = hit(UI.toast);
                if (insideConfirm || insideToast) return;
                if (!insideSettings && UI.settings.panel.classList.contains('active')) this.closeSettings();
                if (!insideHistory && !settings.historyPinned) this.closeHistory();
            });
        },

        // --- LỊCH SỬ DỊCH ---
        saveHistory() {
            try {
                localStorage.setItem('shenheHistory', JSON.stringify(translationHistory));
            } catch {
                // Nếu đầy localStorage thì cắt bớt còn 20 mục mới nhất
                translationHistory = translationHistory.slice(0, 20);
                try {
                    localStorage.setItem('shenheHistory', JSON.stringify(translationHistory));
                } catch {
                    // ignore
                }
            }
            this.updateStats();
        },

        setupHistoryPanel() {
            UI.btn.historyToggle.addEventListener('click', () => {
                const willOpen = !UI.history.panel.classList.contains('active');
                UI.history.panel.classList.toggle('active', willOpen);
                UI.btn.historyToggle.setAttribute('aria-expanded', String(willOpen));
                if (willOpen) this.closeSettings();
            });

            UI.btn.closeHistory.addEventListener('click', () => this.closeHistory());

            UI.btn.pinHistory.addEventListener('click', () => {
                settings.historyPinned = !settings.historyPinned;
                UI.btn.pinHistory.classList.toggle('pinned', settings.historyPinned);
                UI.btn.pinHistory.setAttribute('aria-pressed', String(settings.historyPinned));
                this.saveSettings();
                showToast(settings.historyPinned ? '📌 Đã ghim lịch sử' : '📌 Đã bỏ ghim lịch sử', 'success');
            });

            UI.btn.favoriteFilter.addEventListener('click', () => {
                showFavoritesOnly = !showFavoritesOnly;
                UI.btn.favoriteFilter.classList.toggle('active', showFavoritesOnly);
                UI.btn.favoriteFilter.setAttribute('aria-pressed', String(showFavoritesOnly));
                const icon = UI.btn.favoriteFilter.querySelector('i');
                if (icon) icon.className = showFavoritesOnly ? 'fa-solid fa-star' : 'fa-regular fa-star';
                this.renderHistory();
            });

            UI.btn.exportHistory.addEventListener('click', () => {
                if (translationHistory.length === 0) {
                    showToast('⚠️ Chưa có lịch sử để xuất', 'warning');
                    return;
                }
                const lines = translationHistory.map((item, idx) => {
                    const dateStr = new Date(item.time).toLocaleString('vi-VN');
                    const pair = `${LANG_NAMES[item.sl] || item.sl} → ${LANG_NAMES[item.tl] || item.tl}`;
                    const star = item.favorite ? '⭐ ' : '';
                    return `[${idx + 1}] ${star}${pair} (${dateStr})\nNguồn: ${item.source}\nDịch:  ${item.target}\n`;
                });
                const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `shenhe-translate-history-${new Date().toISOString().slice(0, 10)}.txt`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                showToast('📄 Đã xuất lịch sử ra file TXT!', 'success');
            });

            UI.btn.clearHistoryPanel.addEventListener('click', async () => {
                if (translationHistory.length === 0) return;
                const ok = await showConfirm({
                    title: 'Xóa toàn bộ lịch sử?',
                    message: `Bạn có chắc muốn xóa tất cả ${translationHistory.length} mục trong lịch sử dịch? Thao tác này không thể hoàn tác.`,
                    confirmLabel: 'Xóa tất cả'
                });
                if (!ok) return;
                translationHistory = [];
                this.saveHistory();
                this.renderHistory();
                showToast('🗑️ Đã xóa toàn bộ lịch sử', 'success');
            });

            UI.history.search.addEventListener('input', () => this.renderHistory());
        },

        addToHistory(source, target, sl, tl, duration, provider = 'Google', romanization = '') {
            const normSl = normalizeLangCode(sl) || 'auto';
            const cleanRoman = String(romanization || '').trim();
            const existingIdx = translationHistory.findIndex((h) => h.source === source && h.tl === tl && h.sl === normSl);

            if (existingIdx !== -1) {
                const existing = translationHistory.splice(existingIdx, 1)[0];
                existing.target = target;
                existing.time = Date.now();
                existing.duration = duration;
                existing.provider = provider;
                if (cleanRoman) existing.romanization = cleanRoman;
                translationHistory.unshift(existing);
            } else {
                const entry = {
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    source,
                    target,
                    sl: normSl,
                    tl,
                    time: Date.now(),
                    duration,
                    provider,
                    favorite: false
                };
                if (cleanRoman) entry.romanization = cleanRoman;
                translationHistory.unshift(entry);
            }

            if (translationHistory.length > MAX_HISTORY_ITEMS) {
                // Giữ lại các mục yêu thích khi cắt lịch sử cũ
                const favorites = translationHistory.filter((h) => h.favorite);
                const others = translationHistory.filter((h) => !h.favorite);
                const keepOthers = Math.max(0, MAX_HISTORY_ITEMS - favorites.length);
                translationHistory = [...favorites, ...others.slice(0, keepOthers)]
                    .sort((a, b) => b.time - a.time);
            }

            this.saveHistory();
            this.renderHistory();
        },

        renderHistory() {
            const list = UI.history.list;
            list.innerHTML = '';

            const keyword = UI.history.search.value.trim().toLowerCase();
            const filtered = translationHistory.filter((item) => {
                if (showFavoritesOnly && !item.favorite) return false;
                if (!keyword) return true;
                return (
                    String(item.source).toLowerCase().includes(keyword) ||
                    String(item.target).toLowerCase().includes(keyword)
                );
            });

            if (filtered.length === 0) {
                const msg = document.createElement('p');
                msg.className = 'history-empty';
                msg.textContent = showFavoritesOnly
                    ? 'Chưa có mục yêu thích nào'
                    : (keyword ? 'Không tìm thấy kết quả phù hợp' : 'Chưa có lịch sử dịch');
                list.appendChild(msg);
                return;
            }

            filtered.forEach((item) => {
                const card = document.createElement('article');
                card.className = 'history-panel-item';

                const providerText = item.provider ? ` • ${escapeHtml(item.provider)}` : '';
                const durationText = typeof item.duration === 'number' ? ` • ${item.duration}ms` : '';
                const slLabel = LANG_NAMES[item.sl] || item.sl;
                const tlLabel = LANG_NAMES[item.tl] || item.tl;

                card.innerHTML = `
                    <div class="history-item-top">
                        <button type="button" class="history-item-texts history-item-restore" aria-label="Khôi phục bản dịch">
                            <span class="source-text">${escapeHtml(item.source)}</span>
                            <span class="target-text">${escapeHtml(item.target)}</span>
                        </button>
                        <div class="history-item-actions">
                            <button type="button" class="history-mini-btn fav ${item.favorite ? 'is-fav' : ''}" aria-label="${item.favorite ? 'Bỏ yêu thích' : 'Đánh dấu yêu thích'}" aria-pressed="${Boolean(item.favorite)}" title="Yêu thích">
                                <i class="${item.favorite ? 'fa-solid' : 'fa-regular'} fa-star" aria-hidden="true"></i>
                            </button>
                            <button type="button" class="history-mini-btn copy" aria-label="Sao chép bản dịch" title="Sao chép">
                                <i class="fa-regular fa-copy" aria-hidden="true"></i>
                            </button>
                            <button type="button" class="history-mini-btn del" aria-label="Xóa mục này" title="Xóa">
                                <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                            </button>
                        </div>
                    </div>
                    <div class="lang-info">${escapeHtml(slLabel)} → ${escapeHtml(tlLabel)}${durationText}${providerText}</div>
                `;

                const restoreItem = () => {
                    UI.text.source.value = item.source;
                    UI.text.target.value = item.target;
                    const normSl = normalizeLangCode(item.sl);
                    UI.lang.source.value = selectHasValue(UI.lang.source, normSl) ? normSl : 'auto';
                    if (selectHasValue(UI.lang.target, item.tl)) UI.lang.target.value = item.tl;
                    settings.sourceLang = UI.lang.source.value;
                    settings.targetLang = UI.lang.target.value;
                    this.saveSettings();
                    lastTranslatedSource = item.source.trim();
                    lastDetectedLang = normSl && normSl !== 'auto' ? normSl : null;
                    UI.lang.detected.textContent = '';

                    const roman = (item.romanization || '').trim();
                    lastRomanization = roman && roman.toLowerCase() !== String(item.target).trim().toLowerCase() ? roman : '';
                    if (lastRomanization) {
                        UI.text.romanText.textContent = lastRomanization;
                        UI.text.romanBox.hidden = false;
                    } else {
                        UI.text.romanText.textContent = '';
                        UI.text.romanBox.hidden = true;
                    }

                    UI.text.provider.textContent = item.provider ? `Nguồn: ${item.provider}` : '';
                    hasValidTranslation = true;
                    updateCharCount();
                    this.activateTab('text');
                    window.ShenheFeatures?.refreshBilingualIfActive?.();
                    // Tôn trọng trạng thái ghim lịch sử
                    if (!settings.historyPinned) this.closeHistory();
                };

                card.querySelector('.history-item-restore').addEventListener('click', restoreItem);

                card.querySelector('.fav').addEventListener('click', () => {
                    item.favorite = !item.favorite;
                    this.saveHistory();
                    this.renderHistory();
                });

                card.querySelector('.copy').addEventListener('click', async () => {
                    try {
                        await navigator.clipboard.writeText(item.target);
                        showToast('📋 Đã sao chép!', 'success');
                    } catch {
                        showToast('❌ Không thể sao chép', 'error');
                    }
                });

                card.querySelector('.del').addEventListener('click', () => {
                    const removedIdx = translationHistory.indexOf(item);
                    if (removedIdx === -1) return;
                    translationHistory.splice(removedIdx, 1);
                    this.saveHistory();
                    this.renderHistory();
                    showToast('🗑️ Đã xóa mục lịch sử', 'success', {
                        actionLabel: 'Hoàn tác',
                        onAction: () => {
                            const insertAt = Math.min(removedIdx, translationHistory.length);
                            translationHistory.splice(insertAt, 0, item);
                            this.saveHistory();
                            this.renderHistory();
                        }
                    });
                });

                list.appendChild(card);
            });
        },

        updateStats() {
            if (UI.stats.translations) {
                UI.stats.translations.textContent = translationStats.totalTranslations || 0;
            }
            if (UI.stats.history) {
                UI.stats.history.textContent = translationHistory.length;
            }
        },

        incrementTranslationCount() {
            translationStats.totalTranslations = (translationStats.totalTranslations || 0) + 1;
            try {
                localStorage.setItem('shenheStats', JSON.stringify(translationStats));
            } catch {
                // ignore
            }
            this.updateStats();
        }
    };

    App.init();

    // Kết nối API nội bộ cho các module (features.js, image-translator.js, doc-translator.js)
    window.ShenheApp = {
        getSourceText: () => UI.text.source.value,
        getTargetText: () => UI.text.target.value,
        getSourceLang: () => UI.lang.source.value,
        getTargetLang: () => UI.lang.target.value,
        getLastDetectedLang: () => lastDetectedLang,
        hasValidTranslation: () => hasValidTranslation,
        isSpeechEnabled: () => Boolean(settings.speech),
        getLangName: (code) => LANG_NAMES[code] || code,
        getOcrLang: () => OCR_LANG_MAP[UI.lang.source.value] || 'eng',
        getHistory: () => translationHistory,
        setDetectedLang: (code, isFallback = false) => {
            const norm = normalizeLangCode(code);
            if (UI.lang.source.value === 'auto' && norm && norm !== 'auto') {
                lastDetectedLang = norm;
                const suffix = isFallback ? ' (ước đoán)' : '';
                UI.lang.detected.textContent = `Phát hiện: ${LANG_NAMES[norm] || norm}${suffix}`;
            }
        },
        setTargetResult: (text, providerLabel, options = null) => {
            UI.text.target.value = text;
            hasValidTranslation = Boolean(text);
            lastTranslatedSource = UI.text.source.value.trim();
            if (providerLabel) UI.text.provider.textContent = providerLabel;

            if (options && Object.prototype.hasOwnProperty.call(options, 'romanization')) {
                const roman = String(options.romanization || '').trim();
                lastRomanization = roman && roman.toLowerCase() !== String(text || '').trim().toLowerCase() ? roman : '';
                if (lastRomanization) {
                    UI.text.romanText.textContent = lastRomanization;
                    UI.text.romanBox.hidden = false;
                } else {
                    UI.text.romanText.textContent = '';
                    UI.text.romanBox.hidden = true;
                }
            }

            if (options?.detectedLang && UI.lang.source.value === 'auto') {
                const norm = normalizeLangCode(options.detectedLang);
                if (norm && norm !== 'auto') {
                    lastDetectedLang = norm;
                    UI.lang.detected.textContent = `Phát hiện: ${LANG_NAMES[norm] || norm}${options.usedFallback ? ' (ước đoán)' : ''}`;
                }
            }

            if (options?.saveHistory && text) {
                const sl = UI.lang.source.value === 'auto'
                    ? (options.detectedLang || lastDetectedLang || 'auto')
                    : UI.lang.source.value;
                App.addToHistory(
                    UI.text.source.value.trim(),
                    text,
                    sl,
                    UI.lang.target.value,
                    options.duration,
                    options.provider || 'Google',
                    lastRomanization
                );
                App.incrementTranslationCount();
            }

            window.ShenheFeatures?.refreshBilingualIfActive?.();
        },
        translateWithGoogle,
        translateWithMyMemory,
        translateSmart,
        sendToTextTab: (src, dst, label) => {
            const rawSrc = String(src ?? '');
            const clipped = rawSrc.length > MAX_CHARS;
            UI.text.source.value = clipped ? rawSrc.slice(0, MAX_CHARS) : rawSrc;
            UI.text.target.value = String(dst ?? '');
            hasValidTranslation = Boolean(dst);
            lastTranslatedSource = UI.text.source.value.trim();
            lastRomanization = '';
            UI.text.romanText.textContent = '';
            UI.text.romanBox.hidden = true;
            UI.lang.detected.textContent = '';
            lastDetectedLang = null;
            UI.text.provider.textContent = label ? `Nguồn: ${label}` : '';
            updateCharCount();
            App.activateTab('text');
            window.ShenheFeatures?.refreshBilingualIfActive?.();
            if (clipped) {
                showToast(`⚠️ Nội dung gốc dài đã được cắt còn ${MAX_CHARS} ký tự`, 'warning');
            }
        },
        activateTab: (tabId) => App.activateTab(tabId),
        speak: (text, lang) => App._speak?.(text, lang),
        stopSpeaking: () => App._stopSpeaking?.(),
        showToast,
        showConfirm,
        addToHistory: (source, target, sl, tl, duration, provider, romanization) =>
            App.addToHistory(source, target, sl, tl, duration, provider, romanization),
        incrementTranslationCount: () => App.incrementTranslationCount()
    };

    window.ShenheFeatures?.init?.();
    window.ShenheImageTranslator?.init?.();
    window.ShenheDocTranslator?.init?.();
});
