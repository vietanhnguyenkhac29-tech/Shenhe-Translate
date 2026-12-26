/* ==========================================================================
   Shenhe Translate — In-Place Image Translation Engine (v6)
   - Lọc nhiễu OCR thông minh (word-level trimming, text quality heuristic,
     khử chồng lấp bbox) giúp không vẽ hộp rác che kín ảnh minh họa/anime.
   - Vẽ <canvas> 2 lớp (Pass 1: nền vá bo góc, Pass 2: chữ) để không bao giờ
     bị hộp dòng dưới che cụt chữ dòng trên.
   - Cho phép đổi mức lọc (Chặt / Vừa / Tất cả) & bật-tắt từng dòng OCR tức thì!
   ========================================================================== */
(function () {
    'use strict';

    const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
    const BATCH_MAX_LINES = 25;
    const BATCH_CHUNK_LINES = 10;
    const BATCH_MAX_CHARS = 1400;
    const MAX_PER_LINE_FALLBACK = 30;
    const PATCH_ALPHA = 1;
    const PATCH_PAD = 4;
    const FONT_FAMILY = "'Inter', 'Segoe UI', 'Roboto', 'Noto Sans', Arial, sans-serif";

    const FILTER_PROFILES = {
        strict: {
            minLineConf: 60,
            minWordConf: 48,
            minContentRatio: 0.72,
            maxNoiseRatio: 0.14,
            requireRealWord: true,
            maxWideLowConfWidthRatio: 0.58,
            wideConfThreshold: 76,
            overlapIoUThreshold: 0.32
        },
        balanced: {
            minLineConf: 44,
            minWordConf: 34,
            minContentRatio: 0.58,
            maxNoiseRatio: 0.24,
            requireRealWord: true,
            maxWideLowConfWidthRatio: 0.85,
            wideConfThreshold: 62,
            overlapIoUThreshold: 0.45
        },
        all: {
            minLineConf: 22,
            minWordConf: 15,
            minContentRatio: 0.35,
            maxNoiseRatio: 0.5,
            requireRealWord: false,
            maxWideLowConfWidthRatio: 1,
            wideConfThreshold: 0,
            overlapIoUThreshold: 0.75
        }
    };

    const HAS_CONTENT_RE = (() => {
        try {
            return new RegExp('[\\p{L}\\p{N}]', 'u');
        } catch {
            return /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff\u0900-\u097f]/;
        }
    })();

    const LETTER_RE = (() => {
        try {
            return new RegExp('\\p{L}', 'gu');
        } catch {
            return /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff\u0900-\u097f]/g;
        }
    })();

    const CONTENT_CHAR_RE = (() => {
        try {
            return new RegExp('[\\p{L}\\p{N}]', 'gu');
        } catch {
            return /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff\u0900-\u097f]/g;
        }
    })();

    const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/;
    const NOISE_CHAR_RE = /[|\\/=_\-~^*<>`;:"'[\]{}]/g;

    let initialized = false;
    let currentObjectUrl = null;
    let activeController = null;
    let activeJobId = 0;
    let hasImage = false;
    let currentImg = null;
    let currentImageData = null;
    let lastOcrData = null;
    let currentItems = []; // { bbox, src, translated, enabled, confidence }
    const translationCache = new Map();
    let dom = null;

    // --- TIỆN ÍCH ---
    function clamp(val, min, max) {
        return Math.min(max, Math.max(min, val));
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = String(text ?? '');
        return div.innerHTML;
    }

    function getApp() {
        return window.ShenheApp || null;
    }

    function getFilterKey() {
        const val = dom?.filterSelect?.value || 'strict';
        return FILTER_PROFILES[val] ? val : 'strict';
    }

    function notify(msg, type = '') {
        const app = getApp();
        if (app && typeof app.showToast === 'function') {
            app.showToast(msg, type);
        }
    }

    function setProgress(pct, statusText, showBar = true) {
        if (!dom) return;
        if (dom.ocrProgress) dom.ocrProgress.hidden = !showBar;
        if (dom.ocrProgressBar) {
            dom.ocrProgressBar.style.width = `${clamp(Math.round(Number(pct) || 0), 0, 100)}%`;
        }
        if (dom.ocrStatus && typeof statusText === 'string') {
            dom.ocrStatus.textContent = statusText;
        }
    }

    function syncActionButtons() {
        const enabledItems = currentItems.filter((it) => it.enabled);
        if (dom?.downloadImageBtn) dom.downloadImageBtn.disabled = !hasImage;
        if (dom?.sendImageTextBtn) dom.sendImageTextBtn.disabled = enabledItems.length === 0;
    }

    function setViewMode(mode) {
        if (!dom) return;
        const showOriginal = mode === 'original';
        if (dom.canvas) dom.canvas.hidden = showOriginal;
        if (dom.originalPreview) dom.originalPreview.hidden = !showOriginal;
        if (dom.viewOriginalBtn) {
            dom.viewOriginalBtn.classList.toggle('active', showOriginal);
            dom.viewOriginalBtn.setAttribute('aria-pressed', String(showOriginal));
        }
        if (dom.viewTranslatedBtn) {
            dom.viewTranslatedBtn.classList.toggle('active', !showOriginal);
            dom.viewTranslatedBtn.setAttribute('aria-pressed', String(!showOriginal));
        }
    }

    function revokeCurrentUrl() {
        if (currentObjectUrl) {
            URL.revokeObjectURL(currentObjectUrl);
            currentObjectUrl = null;
        }
    }

    function abortActiveJob() {
        activeJobId += 1;
        if (activeController) {
            activeController.abort();
            activeController = null;
        }
    }

    function resetWorkspace() {
        abortActiveJob();
        revokeCurrentUrl();
        hasImage = false;
        currentImg = null;
        currentImageData = null;
        lastOcrData = null;
        currentItems = [];
        translationCache.clear();

        if (!dom) return;
        if (dom.imageInput) dom.imageInput.value = '';
        if (dom.originalPreview) {
            dom.originalPreview.src = '';
            dom.originalPreview.hidden = true;
        }
        if (dom.canvas) {
            const ctx = dom.canvas.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, dom.canvas.width, dom.canvas.height);
            dom.canvas.width = 0;
            dom.canvas.height = 0;
            dom.canvas.hidden = false;
        }
        if (dom.imageTextSummary) dom.imageTextSummary.innerHTML = '';
        if (dom.imageTextDetails) dom.imageTextDetails.open = false;
        if (dom.imageWorkspace) dom.imageWorkspace.hidden = true;

        setProgress(0, '', false);
        setViewMode('translated');
        syncActionButtons();
    }

    // --- NẠP ẢNH ---
    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                if (img.naturalWidth > 0 && img.naturalHeight > 0) resolve(img);
                else reject(new Error('Kích thước ảnh không hợp lệ'));
            };
            img.onerror = () => reject(new Error('Không thể giải mã tệp ảnh'));
            img.src = src;
        });
    }

    function captureOriginalImageData(img) {
        const off = document.createElement('canvas');
        off.width = img.naturalWidth;
        off.height = img.naturalHeight;
        const offCtx = off.getContext('2d', { willReadFrequently: true });
        if (!offCtx) return null;
        offCtx.drawImage(img, 0, 0, off.width, off.height);
        try {
            return offCtx.getImageData(0, 0, off.width, off.height);
        } catch {
            return null;
        }
    }

    // --- BỘ LỌC CHẤT LƯỢNG OCR & KHỬ CHỒNG LẤP BBOX ---
    function collectRawLines(data) {
        if (Array.isArray(data?.lines) && data.lines.length > 0) return data.lines;
        const flattened = [];
        const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
        for (const block of blocks) {
            const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
            for (const para of paragraphs) {
                const lines = Array.isArray(para?.lines) ? para.lines : [];
                for (const line of lines) flattened.push(line);
            }
        }
        return flattened;
    }

    function isValidBbox(bbox, imgW, imgH) {
        if (!bbox) return false;
        const { x0, y0, x1, y1 } = bbox;
        if (![x0, y0, x1, y1].every((v) => typeof v === 'number' && Number.isFinite(v))) {
            return false;
        }
        const cx0 = clamp(x0, 0, imgW);
        const cy0 = clamp(y0, 0, imgH);
        const cx1 = clamp(x1, 0, imgW);
        const cy1 = clamp(y1, 0, imgH);
        return cx1 - cx0 >= 8 && cy1 - cy0 >= 8;
    }

    function evaluateTextQuality(text, profile) {
        const noSpace = text.replace(/\s+/g, '');
        if (!noSpace) return { ok: false, score: 0 };

        const contentMatches = noSpace.match(CONTENT_CHAR_RE) || [];
        const noiseMatches = noSpace.match(NOISE_CHAR_RE) || [];
        const letterMatches = noSpace.match(LETTER_RE) || [];

        const contentRatio = contentMatches.length / noSpace.length;
        const noiseRatio = noiseMatches.length / noSpace.length;

        if (contentRatio < profile.minContentRatio) return { ok: false, score: 0 };
        if (noiseRatio > profile.maxNoiseRatio) return { ok: false, score: 0 };

        if (profile.requireRealWord && !CJK_RE.test(text)) {
            const words = text.split(/\s+/).filter(Boolean);
            const realWords = words.filter((w) => {
                const letters = w.match(LETTER_RE) || [];
                return letters.length >= 2;
            });
            // Loại bỏ dòng chỉ có 1 ký tự rời rạc như "d M", "a | b" hoặc toàn số vụn
            if (realWords.length === 0) return { ok: false, score: 0 };
            // Với dòng dài nhiều token, tỷ lệ từ rác không được chiếm đa số
            if (words.length >= 4 && realWords.length / words.length < 0.45) {
                return { ok: false, score: 0 };
            }
            // Không có nguyên âm và không phải viết tắt ngắn (dấu hiệu OCR bịa chữ Latin)
            const latinLong = words.filter((w) => /^[A-Za-z]{4,}$/.test(w));
            if (latinLong.length >= 2) {
                const withVowel = latinLong.filter((w) => /[aeiouyAEIOUY]/.test(w));
                if (withVowel.length === 0) return { ok: false, score: 0 };
            }
        }

        const lengthBonus = Math.min(1.2, 0.7 + letterMatches.length * 0.04);
        const score = Math.max(0.1, contentRatio - noiseRatio) * lengthBonus;
        return { ok: true, score };
    }

    function isGoodWord(word, profile) {
        const wText = String(word?.text ?? '').trim();
        if (!wText || !HAS_CONTENT_RE.test(wText)) return false;
        const wConf = typeof word?.confidence === 'number' ? word.confidence : 100;
        if (wConf < profile.minWordConf) return false;
        const noSpace = wText.replace(/\s+/g, '');
        const noiseCount = (noSpace.match(NOISE_CHAR_RE) || []).length;
        if (noiseCount > 0 && noiseCount / noSpace.length >= 0.5) return false;
        return true;
    }

    function bboxArea(b) {
        return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
    }

    function intersectionArea(a, b) {
        const ix0 = Math.max(a.x0, b.x0);
        const iy0 = Math.max(a.y0, b.y0);
        const ix1 = Math.min(a.x1, b.x1);
        const iy1 = Math.min(a.y1, b.y1);
        if (ix1 <= ix0 || iy1 <= iy0) return 0;
        return (ix1 - ix0) * (iy1 - iy0);
    }

    function suppressOverlaps(candidates, threshold) {
        // Ưu tiên dòng có điểm confidence * qualityScore cao hơn
        const sorted = [...candidates].sort((a, b) => b.rank - a.rank);
        const kept = [];

        for (const cand of sorted) {
            const areaA = bboxArea(cand.bbox);
            let overlaps = false;
            for (const other of kept) {
                const inter = intersectionArea(cand.bbox, other.bbox);
                if (inter <= 0) continue;
                const minArea = Math.min(areaA, bboxArea(other.bbox));
                if (minArea > 0 && inter / minArea >= threshold) {
                    overlaps = true;
                    break;
                }
            }
            if (!overlaps) kept.push(cand);
        }

        kept.sort((a, b) => (a.bbox.y0 - b.bbox.y0) || (a.bbox.x0 - b.bbox.x0));
        return kept;
    }

    function extractPositionedLines(data, imgW, imgH, filterKey = 'strict') {
        const profile = FILTER_PROFILES[filterKey] || FILTER_PROFILES.strict;
        const rawLines = collectRawLines(data);
        const candidates = [];

        for (const line of rawLines) {
            const lineConf = typeof line?.confidence === 'number' ? line.confidence : 100;
            if (lineConf < profile.minLineConf) continue;

            let cleanedText = '';
            let bbox = null;
            let effConf = lineConf;

            // Tỉa bỏ các word rác ở 2 đầu dòng (tóc/nét vẽ bị tưởng nhầm thành |, —, \)
            // để bbox ôm khít ĐÚNG phần chữ thật thay vì kéo ngang hết cả ảnh!
            if (Array.isArray(line?.words) && line.words.length > 0) {
                const goodWords = line.words.filter(
                    (w) => isGoodWord(w, profile) && isValidBbox(w?.bbox, imgW, imgH)
                );
                if (goodWords.length === 0) continue;
                cleanedText = goodWords.map((w) => String(w.text).trim()).join(' ').replace(/\s+/g, ' ').trim();
                bbox = {
                    x0: clamp(Math.min(...goodWords.map((w) => w.bbox.x0)), 0, imgW),
                    y0: clamp(Math.min(...goodWords.map((w) => w.bbox.y0)), 0, imgH),
                    x1: clamp(Math.max(...goodWords.map((w) => w.bbox.x1)), 0, imgW),
                    y1: clamp(Math.max(...goodWords.map((w) => w.bbox.y1)), 0, imgH)
                };
                const avgWordConf =
                    goodWords.reduce((s, w) => s + (typeof w.confidence === 'number' ? w.confidence : lineConf), 0) /
                    goodWords.length;
                effConf = Math.max(lineConf, avgWordConf);
            } else {
                cleanedText = String(line?.text ?? '').replace(/\s+/g, ' ').trim();
                if (!isValidBbox(line?.bbox, imgW, imgH)) continue;
                bbox = {
                    x0: clamp(line.bbox.x0, 0, imgW),
                    y0: clamp(line.bbox.y0, 0, imgH),
                    x1: clamp(line.bbox.x1, 0, imgW),
                    y1: clamp(line.bbox.y1, 0, imgH)
                };
            }

            if (!cleanedText || !HAS_CONTENT_RE.test(cleanedText)) continue;

            const wRatio = (bbox.x1 - bbox.x0) / Math.max(1, imgW);
            const hRatio = (bbox.y1 - bbox.y0) / Math.max(1, imgH);
            if (wRatio > profile.maxWideLowConfWidthRatio && effConf < profile.wideConfThreshold) {
                continue;
            }
            if (hRatio > 0.34 && cleanedText.length < 18 && filterKey !== 'all') {
                continue;
            }

            const q = evaluateTextQuality(cleanedText, profile);
            if (!q.ok) continue;

            candidates.push({
                text: cleanedText,
                confidence: effConf,
                bbox,
                rank: effConf * q.score
            });
        }

        return suppressOverlaps(candidates, profile.overlapIoUThreshold);
    }

    // --- DỊCH THEO LÔ ---
    function extractTranslationResult(res) {
        if (typeof res === 'string') return { text: res, provider: 'Google', detectedLang: null };
        return {
            text: String(res?.text ?? ''),
            provider: res?.provider || 'Google',
            detectedLang: res?.detectedLang || null
        };
    }

    function buildLineChunks(lines) {
        if (lines.length <= BATCH_MAX_LINES) {
            const joinedLen = lines.reduce((sum, l) => sum + l.text.length + 1, 0);
            if (joinedLen <= BATCH_MAX_CHARS) return [lines];
        }
        const chunks = [];
        let current = [];
        let currentLen = 0;
        for (const line of lines) {
            const lineLen = line.text.length + 1;
            if (current.length > 0 && (current.length >= BATCH_CHUNK_LINES || currentLen + lineLen > BATCH_MAX_CHARS)) {
                chunks.push(current);
                current = [];
                currentLen = 0;
            }
            current.push(line);
            currentLen += lineLen;
        }
        if (current.length > 0) chunks.push(current);
        return chunks;
    }

    async function translateLinesBatch(lines, sl, tl, signal, onProgress) {
        const app = getApp();
        if (!app || typeof app.translateSmart !== 'function') {
            throw new Error('Không tìm thấy API dịch window.ShenheApp.translateSmart');
        }

        const cacheKeyPrefix = `${sl}|${tl}|`;
        const translatedTexts = new Array(lines.length).fill('');
        const uncachedIndices = [];

        lines.forEach((line, idx) => {
            const cached = translationCache.get(cacheKeyPrefix + line.text);
            if (cached) translatedTexts[idx] = cached;
            else uncachedIndices.push(idx);
        });

        if (uncachedIndices.length === 0) {
            return { texts: translatedTexts, provider: 'Cache', detectedLang: null };
        }

        const toTranslate = uncachedIndices.map((idx) => lines[idx]);
        const chunks = buildLineChunks(toTranslate);
        let offset = 0;
        let fallbackCalls = 0;
        let lastProvider = 'Google';
        let lastDetected = null;

        for (let c = 0; c < chunks.length; c++) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const chunk = chunks[c];
            const chunkJoined = chunk.map((item) => item.text).join('\n');
            if (typeof onProgress === 'function') onProgress(c, chunks.length);

            let matched = false;
            try {
                const rawRes = await app.translateSmart(chunkJoined, sl, tl, signal);
                if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                const parsed = extractTranslationResult(rawRes);
                if (parsed.provider) lastProvider = parsed.provider;
                if (!lastDetected && parsed.detectedLang) lastDetected = parsed.detectedLang;

                const split = parsed.text
                    .replace(/\r\n?/g, '\n')
                    .split('\n')
                    .map((s) => s.trim())
                    .filter((s, idx, arr) => s.length > 0 || arr.length === chunk.length);

                if (split.length === chunk.length && split.every((s) => s.length > 0)) {
                    for (let i = 0; i < chunk.length; i++) {
                        const targetIdx = uncachedIndices[offset + i];
                        translatedTexts[targetIdx] = split[i];
                        translationCache.set(cacheKeyPrefix + chunk[i].text, split[i]);
                    }
                    matched = true;
                }
            } catch (err) {
                if (signal.aborted || err?.name === 'AbortError') throw err;
                console.warn('Dịch theo lô lỗi, chuyển sang dịch từng dòng:', err);
            }

            if (!matched) {
                for (let i = 0; i < chunk.length; i++) {
                    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                    const targetIdx = uncachedIndices[offset + i];
                    if (fallbackCalls >= MAX_PER_LINE_FALLBACK) {
                        translatedTexts[targetIdx] = chunk[i].text;
                        continue;
                    }
                    fallbackCalls += 1;
                    try {
                        const rawSingle = await app.translateSmart(chunk[i].text, sl, tl, signal);
                        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                        const parsedSingle = extractTranslationResult(rawSingle);
                        if (parsedSingle.provider) lastProvider = parsedSingle.provider;
                        if (!lastDetected && parsedSingle.detectedLang) lastDetected = parsedSingle.detectedLang;
                        const finalVal = parsedSingle.text.trim() || chunk[i].text;
                        translatedTexts[targetIdx] = finalVal;
                        translationCache.set(cacheKeyPrefix + chunk[i].text, finalVal);
                    } catch (singleErr) {
                        if (signal.aborted || singleErr?.name === 'AbortError') throw singleErr;
                        translatedTexts[targetIdx] = chunk[i].text;
                    }
                }
            }

            offset += chunk.length;
        }

        return { texts: translatedTexts, provider: lastProvider, detectedLang: lastDetected };
    }

    // --- VẼ <CANVAS> 2 LỚP (NỀN TRƯỚC, CHỮ SAU) ---
    function srgbToLinear(c) {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }

    function getRelativeLuminance(r, g, b) {
        return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
    }

    function sampleBorderBackground(imageData, bbox) {
        if (!imageData) return { r: 248, g: 250, b: 252 };
        const { width, height, data } = imageData;
        const boxH = Math.max(1, bbox.y1 - bbox.y0);
        const expand = clamp(Math.round(boxH * 0.14), 5, 9);

        const left = clamp(Math.floor(bbox.x0) - expand, 0, width - 1);
        const right = clamp(Math.ceil(bbox.x1) + expand, 0, width - 1);
        const top = clamp(Math.floor(bbox.y0) - expand, 0, height - 1);
        const bottom = clamp(Math.ceil(bbox.y1) + expand, 0, height - 1);
        const stepX = Math.max(1, Math.floor((right - left) / 48));
        const stepY = Math.max(1, Math.floor((bottom - top) / 24));

        let sumR = 0, sumG = 0, sumB = 0, count = 0;
        const addPixel = (px, py) => {
            const idx = (py * width + px) * 4;
            if (data[idx + 3] < 128) return;
            sumR += data[idx];
            sumG += data[idx + 1];
            sumB += data[idx + 2];
            count += 1;
        };

        for (let x = left; x <= right; x += stepX) {
            addPixel(x, top);
            if (bottom !== top) addPixel(x, bottom);
        }
        for (let y = top + stepY; y < bottom; y += stepY) {
            addPixel(left, y);
            if (right !== left) addPixel(right, y);
        }

        if (count === 0) return { r: 248, g: 250, b: 252 };
        return {
            r: Math.round(sumR / count),
            g: Math.round(sumG / count),
            b: Math.round(sumB / count)
        };
    }

    function traceRoundedRect(ctx, x, y, w, h, radius) {
        const r = Math.max(0, Math.min(radius, w / 2, h / 2));
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    function breakLongWord(ctx, word, maxWidth) {
        const parts = [];
        let buf = '';
        for (const ch of Array.from(word)) {
            const candidate = buf + ch;
            if (buf && ctx.measureText(candidate).width > maxWidth) {
                parts.push(buf);
                buf = ch;
            } else {
                buf = candidate;
            }
        }
        if (buf) parts.push(buf);
        return parts;
    }

    function wrapTextLines(ctx, text, maxWidth) {
        const words = String(text || '').trim().split(/\s+/).filter(Boolean);
        if (words.length === 0) return [''];
        const lines = [];
        let current = '';

        for (const word of words) {
            const candidate = current ? `${current} ${word}` : word;
            if (ctx.measureText(candidate).width <= maxWidth) {
                current = candidate;
                continue;
            }
            if (current) {
                lines.push(current);
                current = '';
            }
            if (ctx.measureText(word).width <= maxWidth) {
                current = word;
            } else {
                const pieces = breakLongWord(ctx, word, maxWidth);
                for (let i = 0; i < pieces.length - 1; i++) lines.push(pieces[i]);
                current = pieces[pieces.length - 1] || '';
            }
        }
        if (current) lines.push(current);
        return lines;
    }

    function fitTextInBox(ctx, text, maxWidth, maxHeight, preferredStartSize, fontWeight) {
        const startSize = Math.round(clamp(preferredStartSize, 11, 72));
        const minSize = maxHeight < 14 ? Math.max(8, Math.floor(maxHeight * 0.78)) : 9;
        const safeMaxW = Math.max(8, maxWidth);
        const safeMaxH = Math.max(8, maxHeight);
        let size = startSize;
        let best = null;

        while (size >= minSize) {
            ctx.font = `${fontWeight} ${size}px ${FONT_FAMILY}`;
            const wrapped = wrapTextLines(ctx, text, safeMaxW);
            const lineHeight = size * 1.15;
            const totalHeight = wrapped.length * lineHeight;
            const maxMeasuredWidth = wrapped.reduce((acc, line) => Math.max(acc, ctx.measureText(line).width), 0);
            best = { fontSize: size, lineHeight, lines: wrapped };
            if (maxMeasuredWidth <= safeMaxW + 0.5 && totalHeight <= safeMaxH + 0.5) return best;
            size -= size > 24 ? 2 : 1;
        }
        return best || { fontSize: minSize, lineHeight: minSize * 1.15, lines: [text] };
    }

    function redrawCurrentCanvas() {
        if (!dom?.canvas || !currentImg) return;
        const canvas = dom.canvas;
        const natW = currentImg.naturalWidth;
        const natH = currentImg.naturalHeight;

        canvas.width = natW;
        canvas.height = natH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.drawImage(currentImg, 0, 0, natW, natH);

        const activeDraw = [];
        for (const item of currentItems) {
            if (!item.enabled || !item.translated) continue;
            const { bbox } = item;
            const boxH = Math.max(1, bbox.y1 - bbox.y0);
            const rx = clamp(bbox.x0 - PATCH_PAD, 0, natW);
            const ry = clamp(bbox.y0 - PATCH_PAD, 0, natH);
            const rw = clamp(bbox.x1 + PATCH_PAD, 0, natW) - rx;
            const rh = clamp(bbox.y1 + PATCH_PAD, 0, natH) - ry;
            if (rw < 6 || rh < 8) continue;

            const bg = sampleBorderBackground(currentImageData, bbox);
            const luminance = getRelativeLuminance(bg.r, bg.g, bg.b);
            activeDraw.push({
                rx, ry, rw, rh, boxH,
                bg,
                textColor: luminance > 0.52 ? '#111827' : '#F8FAFC',
                translated: item.translated
            });
        }

        // Pass 1: Vẽ TOÀN BỘ nền vá trước (không đè lên chữ của dòng kế cận)
        for (const d of activeDraw) {
            const radius = Math.min(8, d.rh * 0.24, d.rw * 0.24);
            ctx.save();
            traceRoundedRect(ctx, d.rx, d.ry, d.rw, d.rh, radius);
            ctx.fillStyle = `rgba(${d.bg.r}, ${d.bg.g}, ${d.bg.b}, ${PATCH_ALPHA})`;
            ctx.fill();
            ctx.restore();
        }

        // Pass 2: Vẽ TOÀN BỘ chữ đã dịch lên trên cùng
        for (const d of activeDraw) {
            ctx.save();
            const radius = Math.min(8, d.rh * 0.24, d.rw * 0.24);
            traceRoundedRect(ctx, d.rx, d.ry, d.rw, d.rh, radius);
            ctx.clip();

            const innerPadX = clamp(Math.round(d.rw * 0.03), 3, 8);
            const maxTextW = Math.max(8, d.rw - innerPadX * 2);
            const maxTextH = Math.max(8, d.rh - 2);
            const startFont = clamp(d.boxH * 0.72, 11, 72);
            const fontWeight = d.boxH >= 26 ? '600' : '500';
            const fit = fitTextInBox(ctx, d.translated, maxTextW, maxTextH, startFont, fontWeight);

            ctx.font = `${fontWeight} ${fit.fontSize}px ${FONT_FAMILY}`;
            ctx.fillStyle = d.textColor;
            ctx.textBaseline = 'middle';

            const centerAlign = d.rw <= natW * 0.7 || fit.lines.length <= 2;
            ctx.textAlign = centerAlign ? 'center' : 'left';
            const drawX = centerAlign ? d.rx + d.rw / 2 : d.rx + innerPadX;

            const totalTextH = fit.lines.length * fit.lineHeight;
            let drawY = d.ry + (d.rh - totalTextH) / 2 + fit.lineHeight / 2;
            for (const lineText of fit.lines) {
                ctx.fillText(lineText, drawX, drawY);
                drawY += fit.lineHeight;
            }
            ctx.restore();
        }
    }

    function renderTextSummary() {
        if (!dom?.imageTextSummary) return;
        dom.imageTextSummary.innerHTML = '';

        if (currentItems.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'history-empty';
            empty.textContent = 'Không có dòng chữ đủ độ tin cậy. Bạn có thể chọn đúng Ngôn ngữ nguồn rồi tải lại ảnh, hoặc đổi "Lọc" sang Vừa / Tất cả.';
            dom.imageTextSummary.appendChild(empty);
            return;
        }

        currentItems.forEach((item, idx) => {
            const row = document.createElement('label');
            row.className = `image-text-pair${item.enabled ? '' : ' is-excluded'}`;
            row.innerHTML = `
                <input type="checkbox" ${item.enabled ? 'checked' : ''} aria-label="Hiển thị dòng ${idx + 1} trên ảnh">
                <span>
                    <span class="pair-src">${escapeHtml(item.src)}</span>
                    <span class="pair-arrow" aria-hidden="true"> → </span>
                    <span class="pair-dst">${escapeHtml(item.translated)}</span>
                    <small style="opacity:0.65;margin-left:6px">(${Math.round(item.confidence)}%)</small>
                </span>
            `;
            row.querySelector('input').addEventListener('change', (e) => {
                item.enabled = e.target.checked;
                row.classList.toggle('is-excluded', !item.enabled);
                redrawCurrentCanvas();
                syncActionButtons();
            });
            dom.imageTextSummary.appendChild(row);
        });
    }

    // --- DỊCH & VẼ LẠI TỪ DỮ LIỆU OCR SẴN CÓ (KHI ĐỔI MỨC LỌC) ---
    async function applyFilterAndTranslate(recordHistory = false) {
        if (!currentImg || !lastOcrData) return;
        const app = getApp();
        if (!app || typeof app.translateSmart !== 'function') return;

        const filterKey = getFilterKey();
        const sl = typeof app.getSourceLang === 'function' ? app.getSourceLang() : 'auto';
        const tl = typeof app.getTargetLang === 'function' ? app.getTargetLang() : 'vi';

        abortActiveJob();
        const myJobId = activeJobId;
        activeController = new AbortController();
        const { signal } = activeController;
        const startTime = Date.now();

        const lines = extractPositionedLines(lastOcrData, currentImg.naturalWidth, currentImg.naturalHeight, filterKey);
        if (lines.length === 0) {
            currentItems = [];
            redrawCurrentCanvas();
            renderTextSummary();
            syncActionButtons();
            const hintAuto = sl === 'auto'
                ? ' Gợi ý: nếu ảnh là chữ Nhật/Trung/Hàn/Việt, hãy chọn đúng Ngôn ngữ nguồn rồi quét lại.'
                : '';
            setProgress(100, `⚠️ Không phát hiện chữ rõ ràng trên ảnh (đã lọc nhiễu nền).${hintAuto}`, false);
            notify('⚠️ Không phát hiện chữ rõ ràng (giữ nguyên ảnh gốc)', 'warning');
            return;
        }

        setProgress(100, `❄️ Phát hiện ${lines.length} dòng chữ sạch — đang dịch...`, true);

        try {
            const batchResult = await translateLinesBatch(lines, sl, tl, signal, (idx, total) => {
                if (total > 1) {
                    setProgress(Math.round(((idx + 1) / total) * 100), `❄️ Đang dịch cụm ${idx + 1}/${total}...`, true);
                }
            });
            if (myJobId !== activeJobId || signal.aborted) return;

            currentItems = lines.map((line, i) => ({
                bbox: line.bbox,
                src: line.text,
                translated: batchResult.texts[i] || line.text,
                enabled: true,
                confidence: line.confidence
            }));

            redrawCurrentCanvas();
            renderTextSummary();
            syncActionButtons();
            setViewMode('translated');

            const duration = Date.now() - startTime;
            if (recordHistory) {
                app.addToHistory?.(
                    currentItems.map((it) => it.src).join('\n'),
                    currentItems.map((it) => it.translated).join('\n'),
                    sl === 'auto' ? (batchResult.detectedLang || 'auto') : sl,
                    tl,
                    duration,
                    `${batchResult.provider} (OCR Ảnh)`
                );
                app.incrementTranslationCount?.();
            }

            setProgress(
                100,
                `✅ Đã dịch trực tiếp ${currentItems.length} dòng chữ sạch trên ảnh! (Mở mục bên dưới nếu muốn bỏ chọn dòng thừa)`,
                false
            );
            notify(`✅ Đã dịch ${currentItems.length} dòng trực tiếp lên ảnh!`, 'success');
        } catch (err) {
            if (myJobId !== activeJobId || signal.aborted || err?.name === 'AbortError') return;
            console.error('Lỗi dịch dòng OCR:', err);
            setProgress(0, '❌ Không thể dịch chữ trong ảnh lúc này.', false);
            notify('❌ Lỗi kết nối khi dịch chữ trên ảnh!', 'error');
        } finally {
            if (activeController && activeController.signal === signal) activeController = null;
        }
    }

    // --- LUỒNG XỬ LÝ ẢNH MỚI ---
    async function processImage(file) {
        if (!file) return;
        if (!file.type || !file.type.startsWith('image/')) {
            notify('⚠️ Vui lòng chọn đúng tệp hình ảnh', 'warning');
            return;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            notify('⚠️ Ảnh quá lớn (tối đa 10 MB)', 'warning');
            return;
        }
        const app = getApp();
        if (!app || typeof app.translateSmart !== 'function') {
            notify('❌ Hệ thống dịch chưa sẵn sàng, vui lòng tải lại trang!', 'error');
            return;
        }

        abortActiveJob();
        const myJobId = activeJobId;
        activeController = new AbortController();
        const { signal } = activeController;

        revokeCurrentUrl();
        currentObjectUrl = URL.createObjectURL(file);
        const objectUrlForJob = currentObjectUrl;

        hasImage = false;
        currentImg = null;
        currentImageData = null;
        lastOcrData = null;
        currentItems = [];
        translationCache.clear();
        syncActionButtons();
        if (dom.imageTextSummary) dom.imageTextSummary.innerHTML = '';
        if (dom.imageTextDetails) dom.imageTextDetails.open = false;

        let img;
        try {
            img = await loadImageElement(objectUrlForJob);
        } catch (err) {
            if (myJobId !== activeJobId) return;
            revokeCurrentUrl();
            notify(`❌ ${err?.message || 'Không thể mở tệp ảnh!'}`, 'error');
            return;
        }
        if (myJobId !== activeJobId || signal.aborted) return;

        hasImage = true;
        currentImg = img;
        currentImageData = captureOriginalImageData(img);
        dom.imageWorkspace.hidden = false;
        dom.originalPreview.src = objectUrlForJob;
        redrawCurrentCanvas();
        setViewMode('translated');

        if (typeof Tesseract === 'undefined') {
            setProgress(0, '❌ Thư viện OCR chưa tải xong, hãy kiểm tra kết nối mạng.', false);
            notify('❌ Thư viện OCR chưa tải xong!', 'error');
            return;
        }

        const ocrLang = typeof app.getOcrLang === 'function' ? app.getOcrLang() : 'eng';
        setProgress(0, '❄️ Đang chuẩn bị quét chữ...', true);

        try {
            const ocrResult = await Tesseract.recognize(file, ocrLang, {
                logger: (msg) => {
                    if (myJobId !== activeJobId || signal.aborted) return;
                    if (typeof msg?.progress === 'number') {
                        const pct = Math.round(msg.progress * 100);
                        setProgress(
                            pct,
                            msg.status === 'recognizing text'
                                ? `❄️ Đang nhận diện chữ: ${pct}%`
                                : `❄️ Đang tải dữ liệu OCR: ${pct}%`,
                            true
                        );
                    }
                }
            });
            if (myJobId !== activeJobId || signal.aborted) return;

            lastOcrData = ocrResult?.data || {};
            await applyFilterAndTranslate(true);
        } catch (err) {
            if (myJobId !== activeJobId || signal.aborted || err?.name === 'AbortError') return;
            console.error('Image OCR lỗi:', err);
            setProgress(0, '❌ Không thể quét ảnh. Vui lòng thử ảnh rõ hơn.', false);
            notify('❌ Có lỗi khi quét ảnh!', 'error');
        }
    }

    // --- GẮN SỰ KIỆN ---
    function bindEvents() {
        const { dropZone, imageInput } = dom;
        dropZone.addEventListener('click', () => imageInput.click());
        dropZone.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                imageInput.click();
            }
        });
        imageInput.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (file) processImage(file);
        });

        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((ev) => {
            dropZone.addEventListener(ev, (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
        });
        ['dragenter', 'dragover'].forEach((ev) => dropZone.addEventListener(ev, () => dropZone.classList.add('dragover')));
        ['dragleave', 'drop'].forEach((ev) => dropZone.addEventListener(ev, () => dropZone.classList.remove('dragover')));
        dropZone.addEventListener('drop', (e) => {
            const file = e.dataTransfer?.files?.[0];
            if (file) processImage(file);
        });

        document.addEventListener('paste', (e) => {
            const imagePanel = document.getElementById('imagePanel');
            if (!imagePanel || !imagePanel.classList.contains('active')) return;
            const items = e.clipboardData?.items;
            if (!items) return;
            for (const item of items) {
                if (item.type && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) {
                        e.preventDefault();
                        processImage(file);
                        break;
                    }
                }
            }
        });

        if (dom.viewOriginalBtn) dom.viewOriginalBtn.addEventListener('click', () => setViewMode('original'));
        if (dom.viewTranslatedBtn) dom.viewTranslatedBtn.addEventListener('click', () => setViewMode('translated'));

        if (dom.filterSelect) {
            dom.filterSelect.addEventListener('change', () => {
                if (lastOcrData && currentImg) {
                    applyFilterAndTranslate(false);
                }
            });
        }

        if (dom.downloadImageBtn) {
            dom.downloadImageBtn.addEventListener('click', () => {
                if (!hasImage || !dom.canvas || dom.canvas.width === 0) {
                    notify('⚠️ Chưa có ảnh để tải xuống', 'warning');
                    return;
                }
                try {
                    const a = document.createElement('a');
                    a.href = dom.canvas.toDataURL('image/png');
                    a.download = 'shenhe-translated-image.png';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    notify('💾 Đã tải ảnh đã dịch (PNG)!', 'success');
                } catch {
                    notify('❌ Không thể xuất ảnh PNG', 'error');
                }
            });
        }

        if (dom.sendImageTextBtn) {
            dom.sendImageTextBtn.addEventListener('click', () => {
                const enabled = currentItems.filter((it) => it.enabled);
                if (enabled.length === 0) {
                    notify('⚠️ Chưa có văn bản để gửi', 'warning');
                    return;
                }
                getApp()?.sendToTextTab?.(
                    enabled.map((it) => it.src).join('\n'),
                    enabled.map((it) => it.translated).join('\n'),
                    'OCR Ảnh'
                );
            });
        }

        if (dom.removeImageBtn) {
            dom.removeImageBtn.addEventListener('click', () => {
                resetWorkspace();
                notify('🗑️ Đã xóa ảnh', 'success');
            });
        }
    }

    function init() {
        if (initialized) return;
        dom = {
            dropZone: document.getElementById('dropZone'),
            imageInput: document.getElementById('imageInput'),
            imageWorkspace: document.getElementById('imageWorkspace'),
            canvas: document.getElementById('imageCanvas'),
            originalPreview: document.getElementById('imageOriginalPreview'),
            viewOriginalBtn: document.getElementById('imageViewOriginalBtn'),
            viewTranslatedBtn: document.getElementById('imageViewTranslatedBtn'),
            filterSelect: document.getElementById('ocrFilterSelect'),
            downloadImageBtn: document.getElementById('downloadImageBtn'),
            sendImageTextBtn: document.getElementById('sendImageTextBtn'),
            removeImageBtn: document.getElementById('removeImageBtn'),
            ocrProgress: document.getElementById('ocrProgress'),
            ocrProgressBar: document.getElementById('ocrProgressBar'),
            ocrStatus: document.getElementById('ocrStatus'),
            imageTextDetails: document.getElementById('imageTextDetails'),
            imageTextSummary: document.getElementById('imageTextSummary')
        };
        if (!dom.dropZone || !dom.imageInput || !dom.imageWorkspace || !dom.canvas) return;
        syncActionButtons();
        setViewMode('translated');
        bindEvents();
        initialized = true;
    }

    window.ShenheImageTranslator = { init };
})();
