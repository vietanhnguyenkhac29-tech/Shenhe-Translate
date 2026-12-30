/* ==========================================================================
   Shenhe Translate — In-Place Image Translation Engine (v7)
   - Dùng Tesseract PSM.SPARSE_TEXT (11) + tiền xử lý tương phản để bắt trọn
     cả chữ trong bóng thoại truyện tranh, meme, ảnh chụp nhiều vùng rời rạc.
   - Khi sourceLang = 'auto', tự dùng gói 'eng+vie' để đọc đúng tiếng Việt có dấu
     lẫn tiếng Anh (thay vì chỉ 'eng' làm mất dấu tiếng Việt).
   - Gom các dòng gần nhau trong cùng 1 bóng thoại / đoạn văn thành 1 CÂU HOÀN CHỈNH
     trước khi dịch (giống Google Lens), hết hẳn lỗi dịch vụn gãy nghĩa từng dòng!
   - Vẽ <canvas> 2 lớp: vá nền ôm sát từng dòng gốc (không mất viền bóng thoại)
     rồi in bản dịch mượt mà, căn giữa trong khung bóng thoại.
   ========================================================================== */
(function () {
    'use strict';

    const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
    const PATCH_ALPHA = 1;
    const PATCH_PAD = 4;
    const FONT_FAMILY = "'Inter', 'Segoe UI', 'Roboto', 'Noto Sans', Arial, sans-serif";

    const FILTER_PROFILES = {
        strict: {
            minLineConf: 50,
            minWordConf: 40,
            minContentRatio: 0.65,
            maxNoiseRatio: 0.2,
            requireRealWord: true,
            maxWideLowConfWidthRatio: 0.72,
            wideConfThreshold: 68,
            overlapIoUThreshold: 0.35
        },
        balanced: {
            minLineConf: 36,
            minWordConf: 28,
            minContentRatio: 0.52,
            maxNoiseRatio: 0.28,
            requireRealWord: true,
            maxWideLowConfWidthRatio: 0.88,
            wideConfThreshold: 55,
            overlapIoUThreshold: 0.45
        },
        all: {
            minLineConf: 20,
            minWordConf: 14,
            minContentRatio: 0.35,
            maxNoiseRatio: 0.5,
            requireRealWord: false,
            maxWideLowConfWidthRatio: 1,
            wideConfThreshold: 0,
            overlapIoUThreshold: 0.75
        }
    };

    const HAS_CONTENT_RE = (() => {
        try { return new RegExp('[\\p{L}\\p{N}]', 'u'); }
        catch { return /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/; }
    })();
    const LETTER_RE = (() => {
        try { return new RegExp('\\p{L}', 'gu'); }
        catch { return /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g; }
    })();
    const CONTENT_CHAR_RE = (() => {
        try { return new RegExp('[\\p{L}\\p{N}]', 'gu'); }
        catch { return /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g; }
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
    let lastOcrScale = 1;
    let currentRegions = []; // { lines[], bbox, src, translated, enabled, confidence }
    const translationCache = new Map();
    let dom = null;

    // --- TIỆN ÍCH ---
    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = String(text ?? '');
        return div.innerHTML;
    }

    const getApp = () => window.ShenheApp || null;
    const getFilterKey = () => (FILTER_PROFILES[dom?.filterSelect?.value] ? dom.filterSelect.value : 'strict');

    function notify(msg, type = '') {
        getApp()?.showToast?.(msg, type);
    }

    function setProgress(pct, statusText, showBar = true) {
        if (!dom) return;
        if (dom.ocrProgress) dom.ocrProgress.hidden = !showBar;
        if (dom.ocrProgressBar) dom.ocrProgressBar.style.width = `${clamp(Math.round(Number(pct) || 0), 0, 100)}%`;
        if (dom.ocrStatus && typeof statusText === 'string') dom.ocrStatus.textContent = statusText;
    }

    function syncActionButtons() {
        const enabled = currentRegions.filter((r) => r.enabled);
        if (dom?.downloadImageBtn) dom.downloadImageBtn.disabled = !hasImage;
        if (dom?.sendImageTextBtn) dom.sendImageTextBtn.disabled = enabled.length === 0;
        if (dom?.retranslateImageBtn) dom.retranslateImageBtn.disabled = !hasImage || !lastOcrData;
    }

    function updateSummaryTitle() {
        if (!dom?.imageTextSummaryTitle) return;
        const count = currentRegions.length;
        dom.imageTextSummaryTitle.textContent = count > 0
            ? `Xem / sửa & sao chép văn bản đã quét (${count} cụm)`
            : 'Xem / sửa & sao chép văn bản đã quét';
    }

    function setViewMode(mode) {
        if (!dom) return;
        const showOrig = mode === 'original';
        if (dom.canvas) dom.canvas.hidden = showOrig;
        if (dom.originalPreview) dom.originalPreview.hidden = !showOrig;
        dom.viewOriginalBtn?.classList.toggle('active', showOrig);
        dom.viewOriginalBtn?.setAttribute('aria-pressed', String(showOrig));
        dom.viewTranslatedBtn?.classList.toggle('active', !showOrig);
        dom.viewTranslatedBtn?.setAttribute('aria-pressed', String(!showOrig));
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
        lastOcrScale = 1;
        currentRegions = [];
        translationCache.clear();

        if (!dom) return;
        if (dom.imageInput) dom.imageInput.value = '';
        if (dom.dropZone) dom.dropZone.hidden = false;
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

        updateSummaryTitle();
        setProgress(0, '', false);
        setViewMode('translated');
        syncActionButtons();
    }

    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve(img) : reject(new Error('Kích thước ảnh không hợp lệ')));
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
        try { return offCtx.getImageData(0, 0, off.width, off.height); }
        catch { return null; }
    }

    // Tiền xử lý riêng bản copy để Tesseract đọc rõ chữ truyện tranh/chữ màu/nền sáng
    function buildPreprocessedCanvas(img) {
        const natW = img.naturalWidth;
        const natH = img.naturalHeight;
        const maxSide = Math.max(natW, natH);
        const scale = maxSide < 1100 ? Math.min(1.6, 1200 / Math.max(1, maxSide)) : (maxSide > 2200 ? 2200 / maxSide : 1);

        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        try {
            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;
            for (let i = 0; i < d.length; i += 4) {
                const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                // Tăng nhẹ tương phản quanh ngưỡng sáng để chữ comic nổi rõ hơn
                const enhanced = clamp((gray - 135) * 1.35 + 145, 0, 255);
                d[i] = enhanced;
                d[i + 1] = enhanced;
                d[i + 2] = enhanced;
                d[i + 3] = 255;
            }
            ctx.putImageData(imgData, 0, 0);
        } catch {
            // Giữ ảnh gốc scale nếu không đọc được pixel
        }
        return { canvas: c, scale };
    }

    function resolveOcrLang(app) {
        const sl = app?.getSourceLang?.() || 'auto';
        // Khi người dùng để 'auto', dùng kết hợp Anh + Việt để đọc đúng dấu tiếng Việt lẫn tiếng Anh!
        if (sl === 'auto') return 'eng+vie';
        return app?.getOcrLang?.() || 'eng';
    }

    async function runTesseract(inputCanvas, ocrLang, onProgress) {
        // Ưu tiên createWorker với PSM.SPARSE_TEXT (11) để bắt trọn chữ rải rác trên truyện tranh/meme
        if (typeof Tesseract.createWorker === 'function') {
            let worker = null;
            try {
                worker = await Tesseract.createWorker(ocrLang, 1, {
                    logger: (msg) => onProgress?.(msg)
                });
                if (typeof worker.setParameters === 'function') {
                    await worker.setParameters({
                        tessedit_pageseg_mode: '11', // SPARSE_TEXT
                        preserve_interword_spaces: '1'
                    });
                }
                return await worker.recognize(inputCanvas);
            } catch (workerErr) {
                console.warn('createWorker fallback sang recognize:', workerErr);
            } finally {
                if (worker && typeof worker.terminate === 'function') {
                    worker.terminate().catch(() => {});
                }
            }
        }
        return Tesseract.recognize(inputCanvas, ocrLang, {
            logger: (msg) => onProgress?.(msg)
        });
    }

    // --- LỌC NHIỄU DÒNG & WORD ---
    function collectRawLines(data) {
        if (Array.isArray(data?.lines) && data.lines.length > 0) return data.lines;
        const flattened = [];
        for (const block of data?.blocks || []) {
            for (const para of block?.paragraphs || []) {
                for (const line of para?.lines || []) flattened.push(line);
            }
        }
        return flattened;
    }

    function scaleBbox(bbox, scale, imgW, imgH) {
        const inv = 1 / (scale || 1);
        return {
            x0: clamp(bbox.x0 * inv, 0, imgW),
            y0: clamp(bbox.y0 * inv, 0, imgH),
            x1: clamp(bbox.x1 * inv, 0, imgW),
            y1: clamp(bbox.y1 * inv, 0, imgH)
        };
    }

    function isValidRawBbox(bbox) {
        if (!bbox) return false;
        const { x0, y0, x1, y1 } = bbox;
        return [x0, y0, x1, y1].every((v) => typeof v === 'number' && Number.isFinite(v)) && (x1 - x0 >= 6) && (y1 - y0 >= 8);
    }

    function isGoodWord(word, profile) {
        const t = String(word?.text ?? '').trim();
        if (!t || !HAS_CONTENT_RE.test(t)) return false;
        const conf = typeof word?.confidence === 'number' ? word.confidence : 100;
        if (conf < profile.minWordConf) return false;
        const noSpace = t.replace(/\s+/g, '');
        const noise = (noSpace.match(NOISE_CHAR_RE) || []).length;
        if (noise > 0 && noise / noSpace.length >= 0.55) return false;
        return true;
    }

    function evaluateTextQuality(text, profile) {
        const noSpace = text.replace(/\s+/g, '');
        if (!noSpace) return { ok: false, score: 0 };
        const contentCount = (noSpace.match(CONTENT_CHAR_RE) || []).length;
        const noiseCount = (noSpace.match(NOISE_CHAR_RE) || []).length;
        const letterCount = (noSpace.match(LETTER_RE) || []).length;

        const contentRatio = contentCount / noSpace.length;
        const noiseRatio = noiseCount / noSpace.length;
        if (contentRatio < profile.minContentRatio || noiseRatio > profile.maxNoiseRatio) {
            return { ok: false, score: 0 };
        }

        if (profile.requireRealWord && !CJK_RE.test(text)) {
            const words = text.split(/\s+/).filter(Boolean);
            const realWords = words.filter((w) => (w.match(LETTER_RE) || []).length >= 2);
            if (realWords.length === 0) return { ok: false, score: 0 };
            if (words.length >= 4 && realWords.length / words.length < 0.45) return { ok: false, score: 0 };
            const latinLong = words.filter((w) => /^[A-Za-z]{4,}$/.test(w));
            if (latinLong.length >= 2 && latinLong.filter((w) => /[aeiouyAEIOUY]/.test(w)).length === 0) {
                return { ok: false, score: 0 };
            }
        }

        const score = Math.max(0.1, contentRatio - noiseRatio) * Math.min(1.25, 0.72 + letterCount * 0.04);
        return { ok: true, score };
    }

    function cleanOcrLineText(text) {
        return String(text || '')
            .replace(/[|\\]/g, ' ')
            .replace(/\s+([!?.,:])/g, '$1')
            .replace(/([!?.])(?=[^\s!?.])/g, '$1 ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function bboxArea(b) {
        return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
    }

    function intersectionArea(a, b) {
        const ix0 = Math.max(a.x0, b.x0), iy0 = Math.max(a.y0, b.y0);
        const ix1 = Math.min(a.x1, b.x1), iy1 = Math.min(a.y1, b.y1);
        return ix1 > ix0 && iy1 > iy0 ? (ix1 - ix0) * (iy1 - iy0) : 0;
    }

    function suppressOverlaps(candidates, threshold) {
        const sorted = [...candidates].sort((a, b) => b.rank - a.rank);
        const kept = [];
        for (const cand of sorted) {
            const areaA = bboxArea(cand.bbox);
            const dup = kept.some((other) => {
                const inter = intersectionArea(cand.bbox, other.bbox);
                const minArea = Math.min(areaA, bboxArea(other.bbox));
                return minArea > 0 && inter / minArea >= threshold;
            });
            if (!dup) kept.push(cand);
        }
        kept.sort((a, b) => (a.bbox.y0 - b.bbox.y0) || (a.bbox.x0 - b.bbox.x0));
        return kept;
    }

    function extractPositionedLines(data, scale, imgW, imgH, filterKey) {
        const profile = FILTER_PROFILES[filterKey] || FILTER_PROFILES.strict;
        const candidates = [];

        for (const line of collectRawLines(data)) {
            const lineConf = typeof line?.confidence === 'number' ? line.confidence : 100;
            if (lineConf < profile.minLineConf) continue;

            let text = '';
            let rawBbox = null;
            let effConf = lineConf;

            if (Array.isArray(line?.words) && line.words.length > 0) {
                const goodWords = line.words.filter((w) => isGoodWord(w, profile) && isValidRawBbox(w?.bbox));
                if (goodWords.length === 0) continue;
                text = cleanOcrLineText(goodWords.map((w) => String(w.text).trim()).join(' '));
                rawBbox = {
                    x0: Math.min(...goodWords.map((w) => w.bbox.x0)),
                    y0: Math.min(...goodWords.map((w) => w.bbox.y0)),
                    x1: Math.max(...goodWords.map((w) => w.bbox.x1)),
                    y1: Math.max(...goodWords.map((w) => w.bbox.y1))
                };
                const avgConf = goodWords.reduce((s, w) => s + (typeof w.confidence === 'number' ? w.confidence : lineConf), 0) / goodWords.length;
                effConf = Math.max(lineConf, avgConf);
            } else {
                if (!isValidRawBbox(line?.bbox)) continue;
                text = cleanOcrLineText(line?.text);
                rawBbox = line.bbox;
            }

            if (!text || !HAS_CONTENT_RE.test(text)) continue;
            const bbox = scaleBbox(rawBbox, scale, imgW, imgH);
            const w = bbox.x1 - bbox.x0;
            const h = bbox.y1 - bbox.y0;
            if (w < 8 || h < 8) continue;

            // Bỏ các vệt/chữ rác kéo ngang ảnh hoặc chiều cao khổng lồ
            if (w / Math.max(1, imgW) > profile.maxWideLowConfWidthRatio && effConf < profile.wideConfThreshold) continue;
            if (h / Math.max(1, imgH) > 0.32 && text.length < 18 && filterKey !== 'all') continue;

            const q = evaluateTextQuality(text, profile);
            if (!q.ok) continue;

            candidates.push({ text, confidence: effConf, bbox, rank: effConf * q.score });
        }

        return suppressOverlaps(candidates, profile.overlapIoUThreshold);
    }

    // --- GOM CÁC DÒNG THÀNH BÓNG THOẠI / KHỐI CÂU HOÀN CHỈNH ---
    function unionBbox(boxes) {
        return {
            x0: Math.min(...boxes.map((b) => b.x0)),
            y0: Math.min(...boxes.map((b) => b.y0)),
            x1: Math.max(...boxes.map((b) => b.x1)),
            y1: Math.max(...boxes.map((b) => b.y1))
        };
    }

    function canMergeLines(region, line) {
        const last = region.lines[region.lines.length - 1];
        const avgH = region.lines.reduce((s, l) => s + (l.bbox.y1 - l.bbox.y0), 0) / region.lines.length;
        const lineH = line.bbox.y1 - line.bbox.y0;
        const maxH = Math.max(avgH, lineH);
        const minH = Math.min(avgH, lineH);

        // Chiều cao font quá khác nhau (VD tiêu đề to vs chú thích nhỏ) -> không gộp
        if (maxH > minH * 2.1) return false;

        // Khoảng cách dọc giữa 2 dòng kề nhau trong cùng bóng thoại
        const vGap = line.bbox.y0 - last.bbox.y1;
        if (vGap > maxH * 1.35 || vGap < -maxH * 0.65) return false;

        // Kiểm tra căn cột ngang (chồng lấn X hoặc tâm X gần nhau)
        const rb = region.bbox;
        const lb = line.bbox;
        const overlapX = Math.max(0, Math.min(rb.x1, lb.x1) - Math.max(rb.x0, lb.x0));
        const minW = Math.max(1, Math.min(rb.x1 - rb.x0, lb.x1 - lb.x0));
        const centerDiff = Math.abs((rb.x0 + rb.x1) / 2 - (lb.x0 + lb.x1) / 2);
        const maxW = Math.max(rb.x1 - rb.x0, lb.x1 - lb.x0);

        return (overlapX / minW >= 0.28) || (centerDiff <= maxW * 0.45);
    }

    function groupLinesIntoRegions(lines) {
        const sorted = [...lines].sort((a, b) => (a.bbox.y0 - b.bbox.y0) || (a.bbox.x0 - b.bbox.x0));
        const regions = [];

        for (const line of sorted) {
            let bestRegion = null;
            let bestDist = Infinity;
            for (const region of regions) {
                if (!canMergeLines(region, line)) continue;
                const last = region.lines[region.lines.length - 1];
                const dist = Math.abs(line.bbox.y0 - last.bbox.y1);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestRegion = region;
                }
            }
            if (bestRegion) {
                bestRegion.lines.push(line);
                bestRegion.bbox = unionBbox(bestRegion.lines.map((l) => l.bbox));
            } else {
                regions.push({ lines: [line], bbox: { ...line.bbox } });
            }
        }

        // Gộp thêm dòng cùng hàng nằm liền sát nhau theo chiều ngang? Không gộp ngang xa để tránh dính 2 bóng thoại.
        return regions.map((r) => {
            r.lines.sort((a, b) => a.bbox.y0 - b.bbox.y0);
            const joined = r.lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
            const avgConf = r.lines.reduce((s, l) => s + l.confidence, 0) / r.lines.length;
            return {
                lines: r.lines,
                bbox: r.bbox,
                src: joined,
                translated: '',
                enabled: true,
                confidence: avgConf
            };
        });
    }

    // --- DỊCH NGUYÊN CÂU TỪNG BÓNG THOẠI ---
    async function translateRegions(regions, sl, tl, signal, onProgress) {
        const app = getApp();
        if (!app?.translateSmart) throw new Error('Chưa sẵn sàng API dịch');

        const prefix = `${sl}|${tl}|`;
        let provider = 'Google';
        let detected = null;

        for (let i = 0; i < regions.length; i++) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const r = regions[i];
            onProgress?.(i, regions.length);

            const cached = translationCache.get(prefix + r.src);
            if (cached) {
                r.translated = cached;
                continue;
            }

            try {
                const res = await app.translateSmart(r.src, sl, tl, signal);
                if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                const text = String(res?.text ?? res ?? '').trim() || r.src;
                r.translated = text;
                translationCache.set(prefix + r.src, text);
                if (res?.provider) provider = res.provider;
                if (!detected && res?.detectedLang) detected = res.detectedLang;
            } catch (err) {
                if (signal.aborted || err?.name === 'AbortError') throw err;
                r.translated = r.src;
            }
        }

        return { provider, detectedLang: detected };
    }

    // --- VẼ <CANVAS> 2 LỚP (VÁ NỀN TỪNG DÒNG, VẼ CHỮ NGUYÊN BÓNG THOẠI) ---
    function srgbToLinear(c) {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }

    const luminance = (r, g, b) => 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);

    function sampleBorderBg(imageData, bbox) {
        if (!imageData) return { r: 255, g: 255, b: 255 };
        const { width, height, data } = imageData;
        const expand = clamp(Math.round((bbox.y1 - bbox.y0) * 0.16), 5, 10);
        const left = clamp(Math.floor(bbox.x0) - expand, 0, width - 1);
        const right = clamp(Math.ceil(bbox.x1) + expand, 0, width - 1);
        const top = clamp(Math.floor(bbox.y0) - expand, 0, height - 1);
        const bottom = clamp(Math.ceil(bbox.y1) + expand, 0, height - 1);
        const sx = Math.max(1, Math.floor((right - left) / 40));
        const sy = Math.max(1, Math.floor((bottom - top) / 20));
        let r = 0, g = 0, b = 0, n = 0;

        const add = (x, y) => {
            const idx = (y * width + x) * 4;
            if (data[idx + 3] < 128) return;
            r += data[idx]; g += data[idx + 1]; b += data[idx + 2]; n += 1;
        };
        for (let x = left; x <= right; x += sx) { add(x, top); if (bottom !== top) add(x, bottom); }
        for (let y = top + sy; y < bottom; y += sy) { add(left, y); if (right !== left) add(right, y); }
        return n ? { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) } : { r: 255, g: 255, b: 255 };
    }

    function traceRoundedRect(ctx, x, y, w, h, rad) {
        const r = Math.max(0, Math.min(rad, w / 2, h / 2));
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

    function breakWord(ctx, word, maxW) {
        const out = [];
        let buf = '';
        for (const ch of Array.from(word)) {
            if (buf && ctx.measureText(buf + ch).width > maxW) {
                out.push(buf);
                buf = ch;
            } else {
                buf += ch;
            }
        }
        if (buf) out.push(buf);
        return out;
    }

    function wrapText(ctx, text, maxW) {
        const words = String(text || '').trim().split(/\s+/).filter(Boolean);
        if (!words.length) return [''];
        const out = [];
        let cur = '';
        for (const w of words) {
            const cand = cur ? `${cur} ${w}` : w;
            if (ctx.measureText(cand).width <= maxW) { cur = cand; continue; }
            if (cur) { out.push(cur); cur = ''; }
            if (ctx.measureText(w).width <= maxW) cur = w;
            else {
                const parts = breakWord(ctx, w, maxW);
                out.push(...parts.slice(0, -1));
                cur = parts[parts.length - 1] || '';
            }
        }
        if (cur) out.push(cur);
        return out;
    }

    function fitTextInRegion(ctx, text, maxW, maxH, lineCount, weight) {
        const avgLineH = maxH / Math.max(1, lineCount);
        const start = Math.round(clamp(avgLineH * 0.72, 11, 56));
        let size = start;
        let best = null;
        while (size >= 10) {
            ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
            const wrapped = wrapText(ctx, text, Math.max(12, maxW));
            const lh = size * 1.18;
            const totalH = wrapped.length * lh;
            const widest = wrapped.reduce((m, s) => Math.max(m, ctx.measureText(s).width), 0);
            best = { size, lh, lines: wrapped };
            if (widest <= maxW + 1 && totalH <= maxH + 2) return best;
            size -= size > 24 ? 2 : 1;
        }
        return best || { size: 10, lh: 12, lines: [text] };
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

        const activeRegions = currentRegions.filter((r) => r.enabled && r.translated);
        if (!activeRegions.length) return;

        // Pass 1: Vá nền phủ vùng chữ của từng bóng thoại
        // - Nếu bóng thoại chỉ có 1 dòng: vá sát dòng đó (giữ nguyên viền gai/ảnh xung quanh)
        // - Nếu bóng thoại có >= 2 dòng: vá luôn khoảng trống giữa các dòng (r.bbox)
        //   để chữ gốc của dòng giữa nếu Tesseract đọc sót KHÔNG BAO GIỜ lòi ra đè lên chữ dịch!
        const regionMeta = activeRegions.map((r) => {
            const bg = sampleBorderBg(currentImageData, r.bbox);
            const textColor = luminance(bg.r, bg.g, bg.b) > 0.52 ? '#111827' : '#F8FAFC';

            if (r.lines.length >= 2) {
                const bx = clamp(r.bbox.x0 - PATCH_PAD, 0, natW);
                const by = clamp(r.bbox.y0 - PATCH_PAD, 0, natH);
                const bw = clamp(r.bbox.x1 + PATCH_PAD, 0, natW) - bx;
                const bh = clamp(r.bbox.y1 + PATCH_PAD, 0, natH) - by;
                if (bw >= 6 && bh >= 8) {
                    ctx.save();
                    traceRoundedRect(ctx, bx, by, bw, bh, Math.min(10, Math.min(bw, bh) * 0.14));
                    ctx.fillStyle = `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${PATCH_ALPHA})`;
                    ctx.fill();
                    ctx.restore();
                }
            } else {
                const lb = r.lines[0].bbox;
                const rx = clamp(lb.x0 - PATCH_PAD, 0, natW);
                const ry = clamp(lb.y0 - PATCH_PAD, 0, natH);
                const rw = clamp(lb.x1 + PATCH_PAD, 0, natW) - rx;
                const rh = clamp(lb.y1 + PATCH_PAD, 0, natH) - ry;
                if (rw >= 6 && rh >= 8) {
                    ctx.save();
                    traceRoundedRect(ctx, rx, ry, rw, rh, Math.min(8, rh * 0.28));
                    ctx.fillStyle = `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${PATCH_ALPHA})`;
                    ctx.fill();
                    ctx.restore();
                }
            }

            return { r, bg, textColor };
        });

        // Pass 2: Vẽ bản dịch NGUYÊN CÂU căn giữa trong khung bóng thoại (union bbox)
        for (const { r, textColor } of regionMeta) {
            const bx = clamp(r.bbox.x0 - PATCH_PAD, 0, natW);
            const by = clamp(r.bbox.y0 - PATCH_PAD, 0, natH);
            const bw = clamp(r.bbox.x1 + PATCH_PAD, 0, natW) - bx;
            const bh = clamp(r.bbox.y1 + PATCH_PAD, 0, natH) - by;
            if (bw < 10 || bh < 10) continue;

            const weight = r.lines.length === 1 && bh >= 26 ? '700' : '600';
            const padX = clamp(Math.round(bw * 0.03), 3, 8);
            const fit = fitTextInRegion(ctx, r.translated, Math.max(12, bw - padX * 2), Math.max(12, bh), r.lines.length, weight);

            ctx.save();
            traceRoundedRect(ctx, bx, by, bw, bh, 8);
            ctx.clip();
            ctx.font = `${weight} ${fit.size}px ${FONT_FAMILY}`;
            ctx.fillStyle = textColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            const totalH = fit.lines.length * fit.lh;
            let y = by + (bh - totalH) / 2 + fit.lh / 2;
            const cx = bx + bw / 2;
            for (const lineText of fit.lines) {
                ctx.fillText(lineText, cx, y);
                y += fit.lh;
            }
            ctx.restore();
        }
    }

    function renderTextSummary() {
        if (!dom?.imageTextSummary) return;
        dom.imageTextSummary.innerHTML = '';
        updateSummaryTitle();

        if (currentRegions.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'history-empty';
            empty.textContent = 'Không tìm thấy cụm chữ rõ ràng. Thử đổi ô OCR sang đúng ngôn ngữ (nó sẽ tự quét lại), hoặc đổi Lọc sang Vừa / Tất cả.';
            dom.imageTextSummary.appendChild(empty);
            return;
        }

        currentRegions.forEach((r, idx) => {
            const row = document.createElement('div');
            row.className = `image-text-pair image-text-editable${r.enabled ? '' : ' is-excluded'}`;
            row.innerHTML = `
                <input type="checkbox" class="image-region-toggle" ${r.enabled ? 'checked' : ''} aria-label="Hiển thị cụm chữ ${idx + 1} trên ảnh">
                <div class="image-region-body">
                    <div class="image-region-src">
                        <span class="pair-src">${escapeHtml(r.src)}</span>
                        <small class="image-region-conf">${Math.round(r.confidence)}%</small>
                    </div>
                    <div class="image-region-edit-row">
                        <input type="text" class="image-region-input" value="${escapeHtml(r.translated)}" aria-label="Sửa bản dịch cụm chữ ${idx + 1}" placeholder="Bản dịch hiển thị trên ảnh...">
                        <button type="button" class="history-mini-btn copy" aria-label="Sao chép bản dịch cụm ${idx + 1}" title="Sao chép">
                            <i class="fa-regular fa-copy" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>
            `;

            row.querySelector('.image-region-toggle').addEventListener('change', (e) => {
                r.enabled = e.target.checked;
                row.classList.toggle('is-excluded', !r.enabled);
                redrawCurrentCanvas();
                syncActionButtons();
            });

            row.querySelector('.image-region-input').addEventListener('input', (e) => {
                r.translated = e.target.value;
                redrawCurrentCanvas();
            });

            row.querySelector('.copy').addEventListener('click', async () => {
                if (!r.translated) return;
                try {
                    await navigator.clipboard.writeText(r.translated);
                    notify('📋 Đã sao chép bản dịch cụm chữ!', 'success');
                } catch {
                    notify('❌ Không thể sao chép', 'error');
                }
            });

            dom.imageTextSummary.appendChild(row);
        });
    }

    async function applyFilterAndTranslate(recordHistory = false) {
        if (!currentImg || !lastOcrData) return;
        const app = getApp();
        if (!app?.translateSmart) return;

        const TESS_TO_SL = {
            eng: 'en', vie: 'vi', chi_sim: 'zh-CN', jpn: 'ja', kor: 'ko',
            fra: 'fr', deu: 'de', spa: 'es', rus: 'ru', tha: 'th',
            ara: 'ar', hin: 'hi', ind: 'id', msa: 'ms', por: 'pt',
            ita: 'it', nld: 'nl'
        };
        const filterKey = getFilterKey();
        const chosenOcr = dom?.ocrLangSelect?.value || 'auto';
        const sl = chosenOcr !== 'auto'
            ? (TESS_TO_SL[chosenOcr] || 'auto')
            : (app.getSourceLang?.() || 'auto');
        const tl = app.getTargetLang?.() || 'vi';

        abortActiveJob();
        const myJobId = activeJobId;
        activeController = new AbortController();
        const { signal } = activeController;
        const startTime = Date.now();

        const cleanLines = extractPositionedLines(
            lastOcrData,
            lastOcrScale,
            currentImg.naturalWidth,
            currentImg.naturalHeight,
            filterKey
        );
        const regions = groupLinesIntoRegions(cleanLines);

        if (regions.length === 0) {
            currentRegions = [];
            redrawCurrentCanvas();
            renderTextSummary();
            syncActionButtons();
            setProgress(100, '⚠️ Không tìm thấy chữ rõ ràng trên ảnh (giữ nguyên ảnh gốc).', false);
            notify('⚠️ Không phát hiện chữ rõ ràng', 'warning');
            return;
        }

        setProgress(100, `❄️ Phát hiện ${regions.length} cụm chữ — đang dịch nguyên câu...`, true);

        try {
            const meta = await translateRegions(regions, sl, tl, signal, (idx, total) => {
                setProgress(Math.round(((idx + 1) / total) * 100), `❄️ Đang dịch cụm ${idx + 1}/${total}...`, true);
            });
            if (myJobId !== activeJobId || signal.aborted) return;

            currentRegions = regions;
            redrawCurrentCanvas();
            renderTextSummary();
            syncActionButtons();
            setViewMode('translated');

            const duration = Date.now() - startTime;
            if (recordHistory) {
                app.addToHistory?.(
                    currentRegions.map((r) => r.src).join('\n'),
                    currentRegions.map((r) => r.translated).join('\n'),
                    sl === 'auto' ? (meta.detectedLang || 'auto') : sl,
                    tl,
                    duration,
                    `${meta.provider} (OCR Ảnh)`
                );
                app.incrementTranslationCount?.();
            }

            setProgress(100, `✅ Đã dịch ${currentRegions.length} cụm câu trực tiếp trên ảnh!`, false);
            notify(`✅ Đã dịch ${currentRegions.length} cụm câu trên ảnh!`, 'success');
        } catch (err) {
            if (myJobId !== activeJobId || signal.aborted || err?.name === 'AbortError') return;
            console.error('Lỗi dịch OCR:', err);
            setProgress(0, '❌ Không thể dịch chữ trên ảnh lúc này.', false);
            notify('❌ Lỗi kết nối khi dịch ảnh!', 'error');
        } finally {
            if (activeController && activeController.signal === signal) activeController = null;
        }
    }

    async function runOcrOnCurrentImage() {
        if (!currentImg) return;
        const app = getApp();
        if (!app?.translateSmart) {
            notify('❌ Hệ thống dịch chưa sẵn sàng!', 'error');
            return;
        }
        if (typeof Tesseract === 'undefined') {
            setProgress(0, '❌ Thư viện OCR chưa tải xong.', false);
            notify('❌ Thư viện OCR chưa tải xong!', 'error');
            return;
        }

        abortActiveJob();
        const myJobId = activeJobId;
        activeController = new AbortController();
        const { signal } = activeController;

        lastOcrData = null;
        currentRegions = [];
        translationCache.clear();
        redrawCurrentCanvas();
        syncActionButtons();

        const ocrLang = resolveOcrLang(app);
        const { canvas: prepCanvas, scale } = buildPreprocessedCanvas(currentImg);
        lastOcrScale = scale;

        setProgress(0, `❄️ Đang quét chữ (${ocrLang === 'eng+vie' ? 'Tự động Anh + Việt' : ocrLang})...`, true);

        try {
            const result = await runTesseract(prepCanvas, ocrLang, (msg) => {
                if (myJobId !== activeJobId || signal.aborted) return;
                if (typeof msg?.progress === 'number') {
                    const pct = Math.round(msg.progress * 100);
                    setProgress(
                        pct,
                        msg.status === 'recognizing text'
                            ? `❄️ Đang nhận diện chữ: ${pct}%`
                            : `❄️ Đang tải gói OCR: ${pct}%`,
                        true
                    );
                }
            });
            if (myJobId !== activeJobId || signal.aborted) return;
            lastOcrData = result?.data || {};
            await applyFilterAndTranslate(true);
        } catch (err) {
            if (myJobId !== activeJobId || signal.aborted || err?.name === 'AbortError') return;
            console.error('OCR lỗi:', err);
            setProgress(0, '❌ Không thể quét ảnh. Vui lòng thử lại.', false);
            notify('❌ Có lỗi khi quét ảnh!', 'error');
        }
    }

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
        if (!app?.translateSmart) {
            notify('❌ Hệ thống dịch chưa sẵn sàng!', 'error');
            return;
        }

        abortActiveJob();
        const myJobId = activeJobId;
        activeController = new AbortController();
        const { signal } = activeController;

        revokeCurrentUrl();
        currentObjectUrl = URL.createObjectURL(file);
        const url = currentObjectUrl;

        hasImage = false;
        currentImg = null;
        currentImageData = null;
        lastOcrData = null;
        currentRegions = [];
        translationCache.clear();
        syncActionButtons();
        updateSummaryTitle();
        if (dom.imageTextSummary) dom.imageTextSummary.innerHTML = '';
        if (dom.imageTextDetails) dom.imageTextDetails.open = false;

        let img;
        try {
            img = await loadImageElement(url);
        } catch (err) {
            if (myJobId !== activeJobId) return;
            revokeCurrentUrl();
            notify(`❌ ${err?.message || 'Không thể mở ảnh!'}`, 'error');
            return;
        }
        if (myJobId !== activeJobId || signal.aborted) return;

        hasImage = true;
        currentImg = img;
        currentImageData = captureOriginalImageData(img);
        if (dom.dropZone) dom.dropZone.hidden = true;
        dom.imageWorkspace.hidden = false;
        dom.originalPreview.src = url;
        redrawCurrentCanvas();
        setViewMode('translated');

        await runOcrOnCurrentImage();
    }

    function bindEvents() {
        const { dropZone, imageInput, imageWorkspace } = dom;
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
            e.target.value = '';
        });

        [dropZone, imageWorkspace].forEach((zone) => {
            if (!zone) return;
            ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((ev) => {
                zone.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); });
            });
            ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, () => zone.classList.add('dragover')));
            ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, () => zone.classList.remove('dragover')));
            zone.addEventListener('drop', (e) => {
                const file = e.dataTransfer?.files?.[0];
                if (file) processImage(file);
            });
        });

        document.addEventListener('paste', (e) => {
            const panel = document.getElementById('imagePanel');
            if (!panel || !panel.classList.contains('active')) return;
            for (const item of e.clipboardData?.items || []) {
                if (item.type?.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) {
                        e.preventDefault();
                        notify('🖼️ Đang nhận ảnh từ clipboard...', 'success');
                        processImage(file);
                        break;
                    }
                }
            }
        });

        dom.viewOriginalBtn?.addEventListener('click', () => setViewMode('original'));
        dom.viewTranslatedBtn?.addEventListener('click', () => setViewMode('translated'));
        dom.filterSelect?.addEventListener('change', () => {
            if (lastOcrData && currentImg) applyFilterAndTranslate(false);
        });
        dom.ocrLangSelect?.addEventListener('change', () => {
            if (hasImage && currentImg) runOcrOnCurrentImage();
        });
        dom.retranslateImageBtn?.addEventListener('click', () => {
            if (lastOcrData && currentImg) {
                applyFilterAndTranslate(true);
            } else if (hasImage && currentImg) {
                runOcrOnCurrentImage();
            }
        });
        dom.changeImageBtn?.addEventListener('click', () => imageInput.click());

        dom.downloadImageBtn?.addEventListener('click', () => {
            if (!hasImage || !dom.canvas || dom.canvas.width === 0) return;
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

        dom.sendImageTextBtn?.addEventListener('click', () => {
            const enabled = currentRegions.filter((r) => r.enabled);
            if (!enabled.length) return;
            getApp()?.sendToTextTab?.(
                enabled.map((r) => r.src).join('\n'),
                enabled.map((r) => r.translated).join('\n'),
                'OCR Ảnh'
            );
        });

        dom.removeImageBtn?.addEventListener('click', () => {
            resetWorkspace();
            notify('🗑️ Đã xóa ảnh', 'success');
        });
    }

    function onTargetLangChange() {
        const panel = document.getElementById('imagePanel');
        if (!panel || !panel.classList.contains('active')) return;
        if (hasImage && currentImg && lastOcrData && currentRegions.length > 0) {
            applyFilterAndTranslate(false);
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
            ocrLangSelect: document.getElementById('ocrLangSelect'),
            filterSelect: document.getElementById('ocrFilterSelect'),
            retranslateImageBtn: document.getElementById('retranslateImageBtn'),
            changeImageBtn: document.getElementById('changeImageBtn'),
            downloadImageBtn: document.getElementById('downloadImageBtn'),
            sendImageTextBtn: document.getElementById('sendImageTextBtn'),
            removeImageBtn: document.getElementById('removeImageBtn'),
            ocrProgress: document.getElementById('ocrProgress'),
            ocrProgressBar: document.getElementById('ocrProgressBar'),
            ocrStatus: document.getElementById('ocrStatus'),
            imageTextDetails: document.getElementById('imageTextDetails'),
            imageTextSummaryTitle: document.getElementById('imageTextSummaryTitle'),
            imageTextSummary: document.getElementById('imageTextSummary')
        };
        if (!dom.dropZone || !dom.imageInput || !dom.imageWorkspace || !dom.canvas) return;
        syncActionButtons();
        setViewMode('translated');
        bindEvents();
        initialized = true;
    }

    window.ShenheImageTranslator = { init, onTargetLangChange };
})();
