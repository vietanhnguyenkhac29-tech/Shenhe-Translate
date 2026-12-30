// Module tính năng đặc biệt của Shenhe Translate:
// 1. Từ điển thuật ngữ riêng (Custom Glossary + gói mẫu Genshin Impact)
// 2. So sánh 2 nguồn dịch song song (Google vs MyMemory)
// 3. Kiểm chứng dịch ngược 1-click (Back-Translation)
// 4. Chế độ đọc song ngữ tách từng câu (Bilingual View)
// 5. Ôn tập Flashcard 3D từ lịch sử / mục yêu thích
(() => {
    const GLOSSARY_KEY = 'shenheGlossary';
    const GLOSSARY_ENABLED_KEY = 'shenheGlossaryEnabled';

    const GENSHIN_STARTER_PACK = [
        { source: 'Traveler', target: 'Nhà Lữ Hành' },
        { source: 'Adeptus', target: 'Tiên Nhân' },
        { source: 'Adepti', target: 'Chúng Tiên' },
        { source: 'Primogem', target: 'Nguyên Thạch' },
        { source: 'Primogems', target: 'Nguyên Thạch' },
        { source: 'Archon', target: 'Thần' },
        { source: 'Vision', target: 'Vision (Thần Nhãn)' },
        { source: 'Abyss Order', target: 'Giáo Đoàn Vực Sâu' },
        { source: 'Cryo', target: 'Nguyên Tố Băng' },
        { source: 'Pyro', target: 'Nguyên Tố Hỏa' },
        { source: 'Hydro', target: 'Nguyên Tố Thủy' },
        { source: 'Electro', target: 'Nguyên Tố Lôi' },
        { source: 'Anemo', target: 'Nguyên Tố Phong' },
        { source: 'Geo', target: 'Nguyên Tố Nham' },
        { source: 'Dendro', target: 'Nguyên Tố Thảo' },
        { source: 'Teyvat', target: 'Teyvat' },
        { source: 'Liyue', target: 'Liyue' },
        { source: 'Shenhe', target: 'Shenhe' }
    ];

    function safeRead(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch {
            return fallback;
        }
    }

    function safeWrite(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch {
            // Bỏ qua lỗi quota
        }
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = String(text ?? '');
        return div.innerHTML;
    }

    function escapeRegExp(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    // --- 1. GLOSSARY ENGINE ---
    let glossaryItems = safeRead(GLOSSARY_KEY, []);
    if (!Array.isArray(glossaryItems)) glossaryItems = [];
    let glossaryEnabled = safeRead(GLOSSARY_ENABLED_KEY, true) !== false;

    const glossaryApi = {
        protect(rawText) {
            if (!glossaryEnabled || glossaryItems.length === 0 || !rawText) {
                return { text: rawText, tokens: [], appliedCount: 0 };
            }

            const active = glossaryItems
                .filter((item) => item && item.enabled !== false && item.source?.trim() && item.target?.trim())
                .sort((a, b) => b.source.length - a.source.length);

            let working = rawText;
            const tokens = [];
            let appliedCount = 0;

            for (const entry of active) {
                const src = entry.source.trim();
                const isAsciiWord = /^[A-Za-z0-9\s'-]+$/.test(src);
                const patternStr = isAsciiWord
                    ? `\\b${escapeRegExp(src)}\\b`
                    : escapeRegExp(src);
                const regex = new RegExp(patternStr, 'gi');

                if (regex.test(working)) {
                    regex.lastIndex = 0;
                    const token = `XSHG${tokens.length}X`;
                    let replacedHere = false;
                    working = working.replace(regex, () => {
                        replacedHere = true;
                        return token;
                    });
                    if (replacedHere) {
                        tokens.push({ token, index: tokens.length, target: entry.target.trim() });
                        appliedCount += 1;
                    }
                }
            }

            return { text: working, tokens, appliedCount };
        },

        restore(translatedText, tokens) {
            if (!tokens || tokens.length === 0 || !translatedText) return translatedText;
            let result = translatedText;
            for (const item of tokens) {
                // Khoan dung nếu API dịch chèn khoảng trắng/đổi chữ hoa-thường trong token
                const tolerant = new RegExp(`X\\s*S\\s*H\\s*G\\s*${item.index}\\s*X`, 'gi');
                result = result.replace(tolerant, () => item.target);
            }
            return result;
        }
    };

    function splitSentences(text) {
        if (!text) return [];
        return text
            .split(/\n+|(?<=[.!?。！？])\s+/)
            .map((s) => s.trim())
            .filter(Boolean);
    }

    // --- 2. KHỞI TẠO GIAO DIỆN & SỰ KIỆN ---
    let bilingualActive = false;
    let insightController = null;
    let flashcardItems = [];
    let flashcardIndex = 0;

    function init() {
        const app = window.ShenheApp;
        if (!app) return;

        const el = {
            glossaryBtn: document.getElementById('glossaryBtn'),
            glossaryBadge: document.getElementById('glossaryCountBadge'),
            glossaryModal: document.getElementById('glossaryModal'),
            closeGlossaryBtn: document.getElementById('closeGlossaryBtn'),
            glossaryEnabledToggle: document.getElementById('glossaryEnabledToggle'),
            loadGenshinPackBtn: document.getElementById('loadGenshinPackBtn'),
            clearGlossaryBtn: document.getElementById('clearGlossaryBtn'),
            glossaryForm: document.getElementById('glossaryForm'),
            glossarySourceInput: document.getElementById('glossarySourceInput'),
            glossaryTargetInput: document.getElementById('glossaryTargetInput'),
            glossaryList: document.getElementById('glossaryList'),

            compareBtn: document.getElementById('compareBtn'),
            backTranslateBtn: document.getElementById('backTranslateBtn'),
            bilingualBtn: document.getElementById('bilingualBtn'),

            insightPanel: document.getElementById('insightPanel'),
            insightTitle: document.getElementById('insightTitle'),
            insightBody: document.getElementById('insightBody'),
            closeInsightBtn: document.getElementById('closeInsightBtn'),

            flashcardOpenBtn: document.getElementById('flashcardOpenBtn'),
            historyFlashcardBtn: document.getElementById('historyFlashcardBtn'),
            flashcardModal: document.getElementById('flashcardModal'),
            closeFlashcardBtn: document.getElementById('closeFlashcardBtn'),
            flashcardMeta: document.getElementById('flashcardMeta'),
            flashcardStage: document.getElementById('flashcardStage'),
            flashcardCard: document.getElementById('flashcardCard'),
            flashcardFrontFace: document.getElementById('flashcardFrontFace'),
            flashcardBackFace: document.getElementById('flashcardBackFace'),
            flashcardFrontLang: document.getElementById('flashcardFrontLang'),
            flashcardFrontText: document.getElementById('flashcardFrontText'),
            flashcardBackLang: document.getElementById('flashcardBackLang'),
            flashcardBackText: document.getElementById('flashcardBackText'),
            flashcardEmpty: document.getElementById('flashcardEmpty'),
            flashcardControls: document.getElementById('flashcardControls'),
            flashcardPrevBtn: document.getElementById('flashcardPrevBtn'),
            flashcardNextBtn: document.getElementById('flashcardNextBtn'),
            flashcardFlipBtn: document.getElementById('flashcardFlipBtn'),
            flashcardSpeakBtn: document.getElementById('flashcardSpeakBtn'),
            flashcardCounter: document.getElementById('flashcardCounter')
        };

        function syncModalBodyState() {
            const anyOpen = !el.glossaryModal.hidden || !el.flashcardModal.hidden;
            document.body.classList.toggle('modal-open', anyOpen);
        }

        // --- Glossary UI ---
        function updateGlossaryBadge() {
            const count = glossaryEnabled
                ? glossaryItems.filter((i) => i.enabled !== false).length
                : 0;
            el.glossaryBadge.textContent = count;
        }

        function renderGlossary() {
            el.glossaryList.innerHTML = '';
            if (glossaryItems.length === 0) {
                const empty = document.createElement('p');
                empty.className = 'history-empty';
                empty.textContent = 'Chưa có thuật ngữ nào. Thêm thủ công ở trên hoặc nhấn "Nạp gói Genshin"! ';
                el.glossaryList.appendChild(empty);
                updateGlossaryBadge();
                return;
            }

            glossaryItems.forEach((item) => {
                const row = document.createElement('div');
                row.className = `glossary-item${item.enabled === false ? ' disabled' : ''}`;
                row.innerHTML = `
                    <input type="checkbox" ${item.enabled !== false ? 'checked' : ''} aria-label="Bật thuật ngữ ${escapeHtml(item.source)}">
                    <div class="glossary-pair">
                        <span class="glossary-src">${escapeHtml(item.source)}</span>
                        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        <span class="glossary-dst">${escapeHtml(item.target)}</span>
                    </div>
                    <button type="button" class="history-mini-btn del" aria-label="Xóa thuật ngữ ${escapeHtml(item.source)}" title="Xóa">
                        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                    </button>
                `;

                row.querySelector('input').addEventListener('change', (e) => {
                    item.enabled = e.target.checked;
                    safeWrite(GLOSSARY_KEY, glossaryItems);
                    renderGlossary();
                });

                row.querySelector('.del').addEventListener('click', () => {
                    const idx = glossaryItems.indexOf(item);
                    if (idx === -1) return;
                    glossaryItems.splice(idx, 1);
                    safeWrite(GLOSSARY_KEY, glossaryItems);
                    renderGlossary();
                    app.showToast('🗑️ Đã xóa thuật ngữ', 'success', {
                        actionLabel: 'Hoàn tác',
                        onAction: () => {
                            const insertAt = Math.min(idx, glossaryItems.length);
                            glossaryItems.splice(insertAt, 0, item);
                            safeWrite(GLOSSARY_KEY, glossaryItems);
                            renderGlossary();
                        }
                    });
                });

                el.glossaryList.appendChild(row);
            });

            updateGlossaryBadge();
        }

        function openGlossary() {
            el.glossaryModal.hidden = false;
            syncModalBodyState();
            el.glossaryEnabledToggle.checked = glossaryEnabled;
            renderGlossary();
            el.glossarySourceInput.focus();
        }

        function closeGlossary() {
            el.glossaryModal.hidden = true;
            syncModalBodyState();
        }

        el.glossaryBtn.addEventListener('click', openGlossary);
        el.closeGlossaryBtn.addEventListener('click', closeGlossary);
        el.glossaryModal.addEventListener('click', (e) => {
            if (e.target === el.glossaryModal) closeGlossary();
        });

        el.glossaryEnabledToggle.addEventListener('change', (e) => {
            glossaryEnabled = e.target.checked;
            safeWrite(GLOSSARY_ENABLED_KEY, glossaryEnabled);
            updateGlossaryBadge();
            app.showToast(glossaryEnabled ? '📖 Đã bật áp dụng thuật ngữ' : '📖 Đã tạm tắt thuật ngữ', 'success');
        });

        el.loadGenshinPackBtn.addEventListener('click', () => {
            let added = 0;
            for (const preset of GENSHIN_STARTER_PACK) {
                const exists = glossaryItems.some(
                    (g) => g.source.toLowerCase() === preset.source.toLowerCase()
                );
                if (!exists) {
                    glossaryItems.push({ ...preset, enabled: true });
                    added += 1;
                }
            }
            glossaryEnabled = true;
            el.glossaryEnabledToggle.checked = true;
            safeWrite(GLOSSARY_ENABLED_KEY, true);
            safeWrite(GLOSSARY_KEY, glossaryItems);
            renderGlossary();
            app.showToast(
                added > 0 ? `❄️ Đã nạp ${added} thuật ngữ Genshin Impact!` : 'ℹ️ Gói Genshin đã có sẵn trong từ điển',
                'success'
            );
        });

        el.clearGlossaryBtn.addEventListener('click', async () => {
            if (glossaryItems.length === 0) return;
            const ok = app.showConfirm
                ? await app.showConfirm({
                    title: 'Xóa toàn bộ thuật ngữ?',
                    message: `Bạn có chắc muốn xóa tất cả ${glossaryItems.length} thuật ngữ trong từ điển?`,
                    confirmLabel: 'Xóa hết'
                })
                : window.confirm(`Xóa toàn bộ ${glossaryItems.length} thuật ngữ?`);
            if (!ok) return;
            glossaryItems = [];
            safeWrite(GLOSSARY_KEY, glossaryItems);
            renderGlossary();
            app.showToast('🗑️ Đã xóa toàn bộ thuật ngữ', 'success');
        });

        el.glossaryForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const source = el.glossarySourceInput.value.trim();
            const target = el.glossaryTargetInput.value.trim();
            if (!source || !target) {
                app.showToast('⚠️ Vui lòng nhập cả từ gốc và bản dịch cố định', 'warning');
                if (!source) el.glossarySourceInput.focus();
                else el.glossaryTargetInput.focus();
                return;
            }

            const existing = glossaryItems.find((g) => g.source.toLowerCase() === source.toLowerCase());
            if (existing) {
                existing.target = target;
                existing.enabled = true;
                app.showToast(`🔄 Đã cập nhật "${source}" → "${target}"`, 'success');
            } else {
                glossaryItems.unshift({ source, target, enabled: true });
                app.showToast(`✅ Đã thêm "${source}" → "${target}"`, 'success');
            }
            safeWrite(GLOSSARY_KEY, glossaryItems);
            el.glossarySourceInput.value = '';
            el.glossaryTargetInput.value = '';
            el.glossarySourceInput.focus();
            renderGlossary();
        });

        // --- Insight Panel helpers ---
        function clearStaleNotice() {
            const old = el.insightBody.querySelector('.insight-stale-banner');
            if (old) old.remove();
        }

        function showInsight(iconClass, titleText, htmlContent) {
            el.insightTitle.innerHTML = `<i class="${iconClass}" aria-hidden="true"></i> ${escapeHtml(titleText)}`;
            el.insightBody.innerHTML = htmlContent;
            el.insightPanel.hidden = false;
        }

        function markInsightStale(message) {
            if (el.insightPanel.hidden) return;
            if (el.insightBody.querySelector('.insight-stale-banner')) {
                el.insightBody.querySelector('.insight-stale-banner').textContent = `⚠️ ${message}`;
                return;
            }
            const banner = document.createElement('div');
            banner.className = 'insight-stale-banner';
            banner.setAttribute('role', 'status');
            banner.textContent = `⚠️ ${message}`;
            el.insightBody.prepend(banner);
        }

        function closeInsight() {
            if (insightController) {
                insightController.abort();
                insightController = null;
            }
            bilingualActive = false;
            el.bilingualBtn.classList.remove('active');
            el.bilingualBtn.setAttribute('aria-pressed', 'false');
            el.insightPanel.hidden = true;
            el.insightBody.innerHTML = '';
        }

        el.closeInsightBtn.addEventListener('click', closeInsight);

        // --- So sánh 2 nguồn song song (Google vs MyMemory) ---
        el.compareBtn.addEventListener('click', async () => {
            const rawText = app.getSourceText().trim();
            if (!rawText) {
                app.showToast('⚠️ Vui lòng nhập văn bản để so sánh 2 nguồn', 'warning');
                return;
            }

            const sl = app.getSourceLang();
            const tl = app.getTargetLang();
            if (sl !== 'auto' && sl === tl) {
                app.showToast(`⚠️ Ngôn ngữ nguồn và đích đều là ${app.getLangName(tl)}`, 'warning');
                return;
            }

            bilingualActive = false;
            el.bilingualBtn.classList.remove('active');
            el.bilingualBtn.setAttribute('aria-pressed', 'false');

            if (insightController) insightController.abort();
            insightController = new AbortController();
            const { signal } = insightController;
            const startTime = Date.now();

            el.compareBtn.disabled = true;
            showInsight('fa-solid fa-scale-balanced', 'So sánh song song: Google vs MyMemory', '<p class="back-trans-meta">❄️ Đang lấy bản dịch từ cả 2 nguồn...</p>');

            const prepared = glossaryApi.protect(rawText);

            const [gRes, mRes] = await Promise.allSettled([
                app.translateWithGoogle(prepared.text, sl, tl, signal),
                app.translateWithMyMemory(prepared.text, sl, tl, signal)
            ]);

            el.compareBtn.disabled = false;
            if (signal.aborted) return;

            const duration = Date.now() - startTime;
            const googleText = gRes.status === 'fulfilled'
                ? glossaryApi.restore(gRes.value.text, prepared.tokens)
                : null;
            const googleRoman = gRes.status === 'fulfilled' ? (gRes.value.romanization || '').trim() : '';
            const googleDetected = gRes.status === 'fulfilled' ? gRes.value.detectedLang : null;

            const myMemoryText = mRes.status === 'fulfilled'
                ? glossaryApi.restore(mRes.value.text, prepared.tokens)
                : null;
            const mmDetected = mRes.status === 'fulfilled' ? mRes.value.detectedLang : null;

            const resolvedDetected = googleDetected || mmDetected;
            if (sl === 'auto' && resolvedDetected && resolvedDetected !== 'auto') {
                app.setDetectedLang?.(resolvedDetected, !googleDetected && Boolean(mmDetected));
            }

            const googleCard = `
                <div class="compare-card">
                    <div class="compare-card-head">
                        <span>Google Translate</span>
                        <span>${googleText ? 'OK' : 'Lỗi'}</span>
                    </div>
                    <div class="compare-card-text">${googleText ? escapeHtml(googleText) : 'Không kết nối được nguồn Google lúc này.'}</div>
                    ${googleText ? '<button type="button" class="compare-use-btn" data-use="google">Dùng bản này</button>' : ''}
                </div>
            `;

            const mmCard = `
                <div class="compare-card">
                    <div class="compare-card-head">
                        <span>MyMemory API</span>
                        <span>${myMemoryText ? 'OK' : 'Lỗi'}</span>
                    </div>
                    <div class="compare-card-text">${myMemoryText ? escapeHtml(myMemoryText) : 'Không kết nối được MyMemory lúc này.'}</div>
                    ${myMemoryText ? '<button type="button" class="compare-use-btn" data-use="mymemory">Dùng bản này</button>' : ''}
                </div>
            `;

            showInsight(
                'fa-solid fa-scale-balanced',
                'So sánh song song: Google vs MyMemory',
                `<div class="compare-grid">${googleCard}${mmCard}</div>`
            );

            el.insightBody.querySelectorAll('.compare-use-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    clearStaleNotice();
                    const which = btn.getAttribute('data-use');
                    if (which === 'google' && googleText) {
                        app.setTargetResult(googleText, `Nguồn: Google (so sánh) • ${duration}ms`, {
                            romanization: googleRoman,
                            detectedLang: googleDetected,
                            provider: 'Google',
                            duration,
                            saveHistory: true
                        });
                        app.showToast('✅ Đã áp dụng bản dịch Google', 'success');
                    } else if (which === 'mymemory' && myMemoryText) {
                        app.setTargetResult(myMemoryText, `Nguồn: MyMemory (so sánh) • ${duration}ms`, {
                            romanization: '',
                            detectedLang: mmDetected,
                            usedFallback: true,
                            provider: 'MyMemory',
                            duration,
                            saveHistory: true
                        });
                        app.showToast('✅ Đã áp dụng bản dịch MyMemory', 'success');
                    }
                });
            });
        });

        // --- Kiểm chứng dịch ngược 1-click (Back-Translation) ---
        el.backTranslateBtn.addEventListener('click', async () => {
            const targetText = app.getTargetText().trim();
            if (!targetText || !app.hasValidTranslation()) {
                app.showToast('⚠️ Hãy dịch một đoạn văn bản trước khi kiểm chứng ngược', 'warning');
                return;
            }

            const origSl = app.getSourceLang() === 'auto'
                ? (app.getLastDetectedLang() || 'vi')
                : app.getSourceLang();
            const origTl = app.getTargetLang();

            if (origSl === origTl) {
                app.showToast('ℹ️ Ngôn ngữ nguồn và đích đang giống nhau', 'warning');
                return;
            }

            bilingualActive = false;
            el.bilingualBtn.classList.remove('active');
            el.bilingualBtn.setAttribute('aria-pressed', 'false');

            if (insightController) insightController.abort();
            insightController = new AbortController();
            const { signal } = insightController;

            el.backTranslateBtn.disabled = true;
            showInsight(
                'fa-solid fa-rotate-left',
                `Kiểm chứng ngược (${app.getLangName(origTl)} → ${app.getLangName(origSl)})`,
                '<p class="back-trans-meta">❄️ Đang dịch ngược để kiểm tra độ sát nghĩa...</p>'
            );

            try {
                let res;
                try {
                    res = await app.translateWithGoogle(targetText, origTl, origSl, signal);
                } catch {
                    if (signal.aborted) return;
                    res = await app.translateWithMyMemory(targetText, origTl, origSl, signal);
                }
                if (signal.aborted) return;

                showInsight(
                    'fa-solid fa-rotate-left',
                    `Kiểm chứng ngược (${app.getLangName(origTl)} → ${app.getLangName(origSl)})`,
                    `
                        <div class="back-trans-box">
                            <div class="back-trans-meta">Đối chiếu câu này với văn bản gốc của bạn xem bản dịch có bị lệch nghĩa hay mất ý không (${escapeHtml(res.provider)}):</div>
                            <div class="back-trans-text">${escapeHtml(res.text)}</div>
                        </div>
                    `
                );
            } catch {
                if (signal.aborted) return;
                showInsight(
                    'fa-solid fa-rotate-left',
                    'Kiểm chứng ngược',
                    '<p class="back-trans-meta">❌ Chưa thể dịch ngược lúc này. Vui lòng thử lại.</p>'
                );
            } finally {
                el.backTranslateBtn.disabled = false;
            }
        });

        // --- Chế độ đọc Song ngữ tách từng câu ---
        function renderBilingual() {
            const src = app.getSourceText().trim();
            const dst = app.getTargetText().trim();
            if (!src || !dst || !app.hasValidTranslation()) {
                app.showToast('⚠️ Hãy dịch văn bản trước khi mở chế độ Song ngữ', 'warning');
                bilingualActive = false;
                el.bilingualBtn.classList.remove('active');
                el.bilingualBtn.setAttribute('aria-pressed', 'false');
                return;
            }

            const srcParts = splitSentences(src);
            const dstParts = splitSentences(dst);
            const rowCount = Math.max(srcParts.length, dstParts.length);

            const rowsHtml = Array.from({ length: rowCount }, (_, i) => `
                <div class="bilingual-row">
                    <div class="bilingual-src">${escapeHtml(srcParts[i] || '—')}</div>
                    <div class="bilingual-dst">${escapeHtml(dstParts[i] || '—')}</div>
                </div>
            `).join('');

            showInsight(
                'fa-solid fa-columns',
                `Chế độ Song ngữ (${rowCount} cặp câu)`,
                `<div class="bilingual-list">${rowsHtml}</div>`
            );
        }

        el.bilingualBtn.addEventListener('click', () => {
            if (bilingualActive) {
                closeInsight();
                return;
            }
            bilingualActive = true;
            el.bilingualBtn.classList.add('active');
            el.bilingualBtn.setAttribute('aria-pressed', 'true');
            renderBilingual();
        });

        // --- Flashcard 3D Modal ---
        function syncFlashcardFacesAria() {
            const isFlipped = el.flashcardCard.classList.contains('flipped');
            if (el.flashcardFrontFace) el.flashcardFrontFace.setAttribute('aria-hidden', String(isFlipped));
            if (el.flashcardBackFace) el.flashcardBackFace.setAttribute('aria-hidden', String(!isFlipped));
            el.flashcardCard.setAttribute(
                'aria-label',
                isFlipped ? 'Mặt sau thẻ Flashcard — nhấn hoặc ấn Space để quay lại' : 'Mặt trước thẻ Flashcard — nhấn hoặc ấn Space để lật'
            );
        }

        function renderFlashcard() {
            const total = flashcardItems.length;
            el.flashcardCard.classList.remove('flipped');
            syncFlashcardFacesAria();

            if (total === 0) {
                el.flashcardStage.hidden = true;
                el.flashcardControls.hidden = true;
                el.flashcardEmpty.hidden = false;
                el.flashcardMeta.textContent = 'Chưa có dữ liệu ôn tập.';
                return;
            }

            el.flashcardStage.hidden = false;
            el.flashcardControls.hidden = false;
            el.flashcardEmpty.hidden = true;
            if (el.flashcardSpeakBtn) {
                el.flashcardSpeakBtn.hidden = app.isSpeechEnabled ? !app.isSpeechEnabled() : false;
            }

            const item = flashcardItems[flashcardIndex];
            el.flashcardFrontLang.textContent = app.getLangName(item.sl);
            el.flashcardFrontText.textContent = item.source;
            el.flashcardBackLang.textContent = app.getLangName(item.tl);
            el.flashcardBackText.textContent = item.target;
            el.flashcardCounter.textContent = `${flashcardIndex + 1} / ${total}`;
        }

        function openFlashcards() {
            const history = app.getHistory();
            const favorites = history.filter((h) => h.favorite);
            if (favorites.length > 0) {
                flashcardItems = favorites;
                el.flashcardMeta.textContent = `Đang ôn ${favorites.length} mục đã đánh dấu yêu thích (⭐).`;
            } else {
                flashcardItems = history.slice(0, 20);
                el.flashcardMeta.textContent = flashcardItems.length > 0
                    ? `Chưa đánh dấu sao — tạm ôn ${flashcardItems.length} bản dịch gần đây nhất.`
                    : 'Hãy dịch ít nhất 1 câu để bắt đầu tạo thẻ ôn tập.';
            }
            flashcardIndex = 0;
            el.flashcardModal.hidden = false;
            syncModalBodyState();
            renderFlashcard();
            el.flashcardCard.focus();
        }

        function closeFlashcards() {
            app.stopSpeaking?.();
            el.flashcardModal.hidden = true;
            syncModalBodyState();
        }

        function flipCard() {
            el.flashcardCard.classList.toggle('flipped');
            syncFlashcardFacesAria();
        }

        function stepCard(delta) {
            if (flashcardItems.length === 0) return;
            app.stopSpeaking?.();
            flashcardIndex = (flashcardIndex + delta + flashcardItems.length) % flashcardItems.length;
            renderFlashcard();
        }

        el.flashcardOpenBtn.addEventListener('click', openFlashcards);
        el.historyFlashcardBtn.addEventListener('click', openFlashcards);
        el.closeFlashcardBtn.addEventListener('click', closeFlashcards);
        el.flashcardModal.addEventListener('click', (e) => {
            if (e.target === el.flashcardModal) closeFlashcards();
        });

        el.flashcardCard.addEventListener('click', flipCard);
        el.flashcardFlipBtn.addEventListener('click', flipCard);
        el.flashcardPrevBtn.addEventListener('click', () => stepCard(-1));
        el.flashcardNextBtn.addEventListener('click', () => stepCard(1));
        el.flashcardSpeakBtn.addEventListener('click', () => {
            if (flashcardItems.length === 0) return;
            const item = flashcardItems[flashcardIndex];
            const isFlipped = el.flashcardCard.classList.contains('flipped');
            app.speak(isFlipped ? item.target : item.source, isFlipped ? item.tl : item.sl);
        });

        // Phím tắt toàn cục cho Modal
        document.addEventListener('keydown', (e) => {
            const confirmModal = document.getElementById('confirmModal');
            if (confirmModal && !confirmModal.hidden) return;
            if (!el.glossaryModal.hidden && e.key === 'Escape') {
                closeGlossary();
                return;
            }
            if (!el.flashcardModal.hidden) {
                if (e.key === 'Escape') {
                    closeFlashcards();
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    stepCard(-1);
                } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    stepCard(1);
                } else if (e.key === ' ' && document.activeElement?.tagName !== 'BUTTON') {
                    e.preventDefault();
                    flipCard();
                }
            }
        });

        // Khởi tạo badge lần đầu
        updateGlossaryBadge();

        // Lưu lại hàm gọi nội bộ
        window.ShenheFeatures.resetInsight = closeInsight;
        window.ShenheFeatures.markInsightStale = markInsightStale;
        window.ShenheFeatures.refreshBilingualIfActive = () => {
            if (bilingualActive) renderBilingual();
        };
    }

    window.ShenheFeatures = {
        init,
        glossary: glossaryApi,
        resetInsight: null,
        markInsightStale: null,
        refreshBilingualIfActive: null
    };
})();
