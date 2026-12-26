/* ==========================================================================
   Shenhe Translate — In-Place Image Translation Engine
   Quét OCR với định vị bbox, lấy mẫu màu nền viền và vẽ bản dịch trực tiếp
   lên <canvas> ngay tại tab Hình ảnh (không tự chuyển sang tab Văn bản).
   ========================================================================== */
(function () {
    'use strict';

    const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
    const MIN_OCR_CONFIDENCE = 25;
    const BATCH_MAX_LINES = 25;
    const BATCH_CHUNK_LINES = 10;
    const BATCH_MAX_CHARS = 1400;
    const MAX_PER_LINE_FALLBACK = 30;
    const PATCH_ALPHA = 1;
    const PATCH_PAD = 5;
    const FONT_FAMILY = "'Inter', 'Segoe UI', 'Roboto', 'Noto Sans', Arial, sans-serif";

    const HAS_CONTENT_RE = (() => {
        try {
            return new RegExp('[\\p{L}\\p{N}]', 'u');
        } catch {
            return /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff\u0900-\u097f]/;
        }
    })();

    let initialized = false;
    let currentObjectUrl = null;
    let activeController = null;
    let activeJobId = 0;
    let hasImage = false;
    let lastSourceJoined = '';
    let lastTranslatedJoined = '';
    let dom = null;

    // --- HÀM TIỆN ÍCH ---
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

    function notify(msg, type = '') {
        const app = getApp();
        if (app && typeof app.showToast === 'function') {
            app.showToast(msg, type);
        }
    }

    function setProgress(pct, statusText, showBar = true) {
        if (!dom) return;
        if (dom.ocrProgress) {
            dom.ocrProgress.hidden = !showBar;
        }
        if (dom.ocrProgressBar) {
            const safePct = clamp(Math.round(Number(pct) || 0), 0, 100);
            dom.ocrProgressBar.style.width = `${safePct}%`;
        }
        if (dom.ocrStatus && typeof statusText === 'string') {
            dom.ocrStatus.textContent = statusText;
        }
    }

    function setActionButtonsEnabled(hasTranslatedText) {
        if (dom?.downloadImageBtn) {
            dom.downloadImageBtn.disabled = !hasImage;
        }
        if (dom?.sendImageTextBtn) {
            dom.sendImageTextBtn.disabled = !hasTranslatedText;
        }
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
        lastSourceJoined = '';
        lastTranslatedJoined = '';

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
        setActionButtonsEnabled(false);
    }

    // --- NẠP ẢNH & DỮ LIỆU GỐC ---
    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    resolve(img);
                } else {
                    reject(new Error('Kích thước ảnh không hợp lệ'));
                }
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

    // --- TRÍCH XUẤT & LỌC DÒNG OCR ---
    function collectRawLines(data) {
        if (Array.isArray(data?.lines) && data.lines.length > 0) {
            return data.lines;
        }
        // Fallback nếu Tesseract trả về cấu trúc blocks -> paragraphs -> lines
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
        return cx1 - cx0 >= 4 && cy1 - cy0 >= 6;
    }

    function extractPositionedLines(data, imgW, imgH) {
        const rawLines = collectRawLines(data);
        const result = [];

        for (const line of rawLines) {
            const cleaned = String(line?.text ?? '').replace(/\s+/g, ' ').trim();
            if (!cleaned) continue;
            if (!HAS_CONTENT_RE.test(cleaned)) continue;

            const confidence = typeof line?.confidence === 'number' ? line.confidence : 100;
            if (confidence < MIN_OCR_CONFIDENCE) continue;

            if (!isValidBbox(line?.bbox, imgW, imgH)) continue;

            const { x0, y0, x1, y1 } = line.bbox;
            result.push({
                text: cleaned,
                confidence,
                bbox: {
                    x0: clamp(x0, 0, imgW),
                    y0: clamp(y0, 0, imgH),
                    x1: clamp(x1, 0, imgW),
                    y1: clamp(y1, 0, imgH)
                }
            });
        }

        // Sắp xếp từ trên xuống dưới, trái sang phải
        result.sort((a, b) => (a.bbox.y0 - b.bbox.y0) || (a.bbox.x0 - b.bbox.x0));
        return result;
    }

    // --- DỊCH THEO LÔ (BATCH) KÈM FALLBACK TỪNG DÒNG ---
    function extractTranslationResult(res) {
        if (typeof res === 'string') {
            return { text: res, provider: 'Google', detectedLang: null };
        }
        return {
            text: String(res?.text ?? ''),
            provider: res?.provider || 'Google',
            detectedLang: res?.detectedLang || null
        };
    }

    function buildLineChunks(lines) {
        if (lines.length <= BATCH_MAX_LINES) {
            const joinedLen = lines.reduce((sum, l) => sum + l.text.length + 1, 0);
            if (joinedLen <= BATCH_MAX_CHARS) {
                return [lines];
            }
        }

        const chunks = [];
        let current = [];
        let currentLen = 0;

        for (const line of lines) {
            const lineLen = line.text.length + 1;
            if (
                current.length > 0 &&
                (current.length >= BATCH_CHUNK_LINES || currentLen + lineLen > BATCH_MAX_CHARS)
            ) {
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

        const chunks = buildLineChunks(lines);
        const translatedTexts = new Array(lines.length).fill('');
        let offset = 0;
        let fallbackCalls = 0;
        let lastProvider = 'Google';
        let lastDetected = null;

        for (let c = 0; c < chunks.length; c++) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const chunk = chunks[c];
            const chunkJoined = chunk.map((item) => item.text).join('\n');

            if (typeof onProgress === 'function') {
                onProgress(c, chunks.length, 'batch');
            }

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
                        translatedTexts[offset + i] = split[i];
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
                    if (fallbackCalls >= MAX_PER_LINE_FALLBACK) {
                        translatedTexts[offset + i] = chunk[i].text;
                        continue;
                    }
                    fallbackCalls += 1;
                    try {
                        const rawSingle = await app.translateSmart(chunk[i].text, sl, tl, signal);
                        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                        const parsedSingle = extractTranslationResult(rawSingle);
                        if (parsedSingle.provider) lastProvider = parsedSingle.provider;
                        if (!lastDetected && parsedSingle.detectedLang) lastDetected = parsedSingle.detectedLang;
                        translatedTexts[offset + i] = parsedSingle.text.trim() || chunk[i].text;
                    } catch (singleErr) {
                        if (signal.aborted || singleErr?.name === 'AbortError') throw singleErr;
                        translatedTexts[offset + i] = chunk[i].text;
                    }
                }
            }

            offset += chunk.length;
        }

        return {
            texts: translatedTexts,
            provider: lastProvider,
            detectedLang: lastDetected
        };
    }

    // --- XỬ LÝ MÀU NỀN, ĐỘ TƯƠNG PHẢN & VẼ CHỮ TỰ CO GIÃN ---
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
        const expand = clamp(Math.round(boxH * 0.12), 5, 8);

        const left = clamp(Math.floor(bbox.x0) - expand, 0, width - 1);
        const right = clamp(Math.ceil(bbox.x1) + expand, 0, width - 1);
        const top = clamp(Math.floor(bbox.y0) - expand, 0, height - 1);
        const bottom = clamp(Math.ceil(bbox.y1) + expand, 0, height - 1);

        const stepX = Math.max(1, Math.floor((right - left) / 60));
        const stepY = Math.max(1, Math.floor((bottom - top) / 30));

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;

        const addPixel = (px, py) => {
            const idx = (py * width + px) * 4;
            const alpha = data[idx + 3];
            if (alpha < 128) return; // Bỏ qua vùng trong suốt của ảnh PNG
            sumR += data[idx];
            sumG += data[idx + 1];
            sumB += data[idx + 2];
            count += 1;
        };

        // Viền trên & dưới
        for (let x = left; x <= right; x += stepX) {
            addPixel(x, top);
            if (bottom !== top) addPixel(x, bottom);
        }
        // Viền trái & phải (bỏ góc đã lấy)
        for (let y = top + stepY; y < bottom; y += stepY) {
            addPixel(left, y);
            if (right !== left) addPixel(right, y);
        }

        if (count === 0) {
            return { r: 248, g: 250, b: 252 };
        }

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
                for (let i = 0; i < pieces.length - 1; i++) {
                    lines.push(pieces[i]);
                }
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
            const lineHeight = size * 1.16;
            const totalHeight = wrapped.length * lineHeight;
            const maxMeasuredWidth = wrapped.reduce(
                (acc, line) => Math.max(acc, ctx.measureText(line).width),
                0
            );

            best = { fontSize: size, lineHeight, lines: wrapped };
            if (maxMeasuredWidth <= safeMaxW + 0.5 && totalHeight <= safeMaxH + 0.5) {
                return best;
            }
            size -= size > 24 ? 2 : 1;
        }

        return best || { fontSize: minSize, lineHeight: minSize * 1.16, lines: [text] };
    }

    function renderTranslatedLinesOnCanvas(img, originalImageData, items) {
        if (!dom?.canvas) return;
        const canvas = dom.canvas;
        const natW = img.naturalWidth;
        const natH = img.naturalHeight;

        canvas.width = natW;
        canvas.height = natH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Vẽ lại ảnh gốc trước khi đè bản dịch
        ctx.drawImage(img, 0, 0, natW, natH);

        for (const item of items) {
            const { bbox, translated } = item;
            if (!translated) continue;

            const boxH = Math.max(1, bbox.y1 - bbox.y0);
            const rx = clamp(bbox.x0 - PATCH_PAD, 0, natW);
            const ry = clamp(bbox.y0 - PATCH_PAD, 0, natH);
            const rw = clamp(bbox.x1 + PATCH_PAD, 0, natW) - rx;
            const rh = clamp(bbox.y1 + PATCH_PAD, 0, natH) - ry;
            if (rw < 4 || rh < 6) continue;

            // 1. Lấy mẫu màu nền từ viền xung quanh bbox trên ảnh gốc
            const bg = sampleBorderBackground(originalImageData, bbox);
            const luminance = getRelativeLuminance(bg.r, bg.g, bg.b);
            const textColor = luminance > 0.52 ? '#111827' : '#F8FAFC';

            // 2. Vẽ khung bo góc phủ kín (alpha = 1) để che hoàn toàn chữ gốc, tránh bóng mờ
            const radius = Math.min(6, rh * 0.22, rw * 0.22);
            ctx.save();
            traceRoundedRect(ctx, rx, ry, rw, rh, radius);
            ctx.fillStyle = `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${PATCH_ALPHA})`;
            ctx.fill();

            // 3. Cắt vùng vẽ theo khung để đảm bảo chữ không bao giờ tràn ra ngoài
            ctx.clip();

            const innerPadX = clamp(Math.round(rw * 0.03), 2, 6);
            const maxTextW = Math.max(8, rw - innerPadX * 2);
            const maxTextH = Math.max(8, rh - 2);
            const startFont = clamp(boxH * 0.72, 11, 72);
            const fontWeight = boxH >= 26 ? '600' : '500';

            const fit = fitTextInBox(ctx, translated, maxTextW, maxTextH, startFont, fontWeight);
            ctx.font = `${fontWeight} ${fit.fontSize}px ${FONT_FAMILY}`;
            ctx.fillStyle = textColor;
            ctx.textBaseline = 'middle';

            const centerAlign = rw <= natW * 0.65 || fit.lines.length <= 2;
            ctx.textAlign = centerAlign ? 'center' : 'left';
            const drawX = centerAlign ? rx + rw / 2 : rx + innerPadX;

            const totalTextH = fit.lines.length * fit.lineHeight;
            let drawY = ry + (rh - totalTextH) / 2 + fit.lineHeight / 2;

            for (const lineText of fit.lines) {
                ctx.fillText(lineText, drawX, drawY);
                drawY += fit.lineHeight;
            }

            ctx.restore();
        }
    }

    function renderFallbackBannerOnCanvas(img, translatedText) {
        if (!dom?.canvas) return;
        const canvas = dom.canvas;
        const natW = img.naturalWidth;
        const natH = img.naturalHeight;

        canvas.width = natW;
        canvas.height = natH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.drawImage(img, 0, 0, natW, natH);

        const bannerW = Math.max(120, Math.round(natW * 0.88));
        const maxBannerH = Math.max(48, Math.round(natH * 0.56));
        const padX = Math.max(12, Math.round(bannerW * 0.04));
        const padY = 12;
        const startFont = clamp(Math.round(natH * 0.065), 14, 34);

        const fit = fitTextInBox(
            ctx,
            translatedText,
            bannerW - padX * 2,
            maxBannerH - padY * 2,
            startFont,
            '600'
        );

        const bannerH = clamp(
            Math.round(fit.lines.length * fit.lineHeight + padY * 2),
            42,
            maxBannerH
        );
        const bx = Math.round((natW - bannerW) / 2);
        const by = Math.round((natH - bannerH) / 2);

        ctx.save();
        traceRoundedRect(ctx, bx, by, bannerW, bannerH, 12);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(142, 229, 250, 0.65)';
        ctx.stroke();
        ctx.clip();

        ctx.font = `600 ${fit.fontSize}px ${FONT_FAMILY}`;
        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const totalTextH = fit.lines.length * fit.lineHeight;
        let drawY = by + (bannerH - totalTextH) / 2 + fit.lineHeight / 2;
        for (const lineText of fit.lines) {
            ctx.fillText(lineText, bx + bannerW / 2, drawY);
            drawY += fit.lineHeight;
        }
        ctx.restore();
    }

    // --- BẢNG TÓM TẮT VĂN BẢN ĐÃ QUÉT ---
    function renderTextSummary(pairs) {
        if (!dom?.imageTextSummary) return;
        if (!pairs || pairs.length === 0) {
            dom.imageTextSummary.innerHTML = '';
            return;
        }

        const html = pairs
            .map(
                (p) =>
                    `<div class="image-text-pair">` +
                    `<span class="pair-src">${escapeHtml(p.src)}</span>` +
                    `<span class="pair-arrow" aria-hidden="true"> → </span>` +
                    `<span class="pair-dst">${escapeHtml(p.dst)}</span>` +
                    `</div>`
            )
            .join('');

        dom.imageTextSummary.innerHTML = html;
    }

    // --- LUỒNG XỬ LÝ CHÍNH ---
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

        // Hủy tác vụ cũ & tạo job mới để tránh race condition
        abortActiveJob();
        const myJobId = activeJobId;
        activeController = new AbortController();
        const { signal } = activeController;

        revokeCurrentUrl();
        currentObjectUrl = URL.createObjectURL(file);
        const objectUrlForJob = currentObjectUrl;

        lastSourceJoined = '';
        lastTranslatedJoined = '';
        hasImage = false;
        setActionButtonsEnabled(false);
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

        // Hiển thị workspace và ảnh gốc trên canvas ngay lập tức
        hasImage = true;
        dom.imageWorkspace.hidden = false;
        dom.originalPreview.src = objectUrlForJob;
        dom.canvas.width = img.naturalWidth;
        dom.canvas.height = img.naturalHeight;
        const initCtx = dom.canvas.getContext('2d');
        if (initCtx) initCtx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight);
        setViewMode('translated');
        setActionButtonsEnabled(false);

        if (typeof Tesseract === 'undefined') {
            setProgress(0, '❌ Thư viện OCR chưa tải xong, hãy kiểm tra kết nối mạng.', false);
            notify('❌ Thư viện OCR chưa tải xong, hãy kiểm tra mạng!', 'error');
            return;
        }

        const originalImageData = captureOriginalImageData(img);
        const ocrLang = typeof app.getOcrLang === 'function' ? app.getOcrLang() : 'eng';
        const sl = typeof app.getSourceLang === 'function' ? app.getSourceLang() : 'auto';
        const tl = typeof app.getTargetLang === 'function' ? app.getTargetLang() : 'vi';
        const startTime = Date.now();

        setProgress(0, '❄️ Đang chuẩn bị quét chữ...', true);

        try {
            const ocrResult = await Tesseract.recognize(file, ocrLang, {
                logger: (msg) => {
                    if (myJobId !== activeJobId || signal.aborted) return;
                    if (typeof msg?.progress === 'number') {
                        const pct = Math.round(msg.progress * 100);
                        if (msg.status === 'recognizing text') {
                            setProgress(pct, `❄️ Đang nhận diện chữ: ${pct}%`, true);
                        } else {
                            setProgress(pct, `❄️ Đang tải dữ liệu OCR: ${pct}%`, true);
                        }
                    }
                }
            });

            if (myJobId !== activeJobId || signal.aborted) return;

            const data = ocrResult?.data || {};
            const lines = extractPositionedLines(data, img.naturalWidth, img.naturalHeight);
            const fallbackRawText = String(data.text ?? '').replace(/\r\n?/g, '\n').trim();

            if (lines.length === 0) {
                if (!fallbackRawText || !HAS_CONTENT_RE.test(fallbackRawText)) {
                    setProgress(100, '⚠️ Không tìm thấy chữ rõ ràng trong ảnh.', false);
                    notify('⚠️ Không tìm thấy chữ trong ảnh', 'warning');
                    return;
                }

                // Fallback khi có data.text nhưng không có dòng bbox hợp lệ
                setProgress(100, '❄️ Đang dịch nội dung quét được...', true);
                const rawRes = await app.translateSmart(fallbackRawText, sl, tl, signal);
                if (myJobId !== activeJobId || signal.aborted) return;

                const parsed = extractTranslationResult(rawRes);
                const translated = parsed.text.trim() || fallbackRawText;

                renderFallbackBannerOnCanvas(img, translated);
                renderTextSummary([{ src: fallbackRawText, dst: translated }]);
                lastSourceJoined = fallbackRawText;
                lastTranslatedJoined = translated;
                setActionButtonsEnabled(true);
                setViewMode('translated');

                const duration = Date.now() - startTime;
                app.addToHistory?.(
                    fallbackRawText,
                    translated,
                    sl === 'auto' ? (parsed.detectedLang || 'auto') : sl,
                    tl,
                    duration,
                    `${parsed.provider} (OCR Ảnh)`
                );
                app.incrementTranslationCount?.();

                setProgress(100, '✅ Đã dịch ảnh (hiển thị phủ trung tâm).', false);
                notify('✅ Dịch chữ trên ảnh thành công!', 'success');
                return;
            }

            setProgress(100, `❄️ Đã phát hiện ${lines.length} dòng chữ — đang dịch...`, true);

            const batchResult = await translateLinesBatch(
                lines,
                sl,
                tl,
                signal,
                (chunkIdx, totalChunks) => {
                    if (totalChunks > 1) {
                        const pct = Math.round(((chunkIdx + 1) / totalChunks) * 100);
                        setProgress(pct, `❄️ Đang dịch cụm ${chunkIdx + 1}/${totalChunks}...`, true);
                    }
                }
            );

            if (myJobId !== activeJobId || signal.aborted) return;

            const renderedItems = lines.map((line, i) => ({
                bbox: line.bbox,
                src: line.text,
                translated: batchResult.texts[i] || line.text
            }));

            renderTranslatedLinesOnCanvas(img, originalImageData, renderedItems);

            const pairs = renderedItems.map((it) => ({ src: it.src, dst: it.translated }));
            renderTextSummary(pairs);
            lastSourceJoined = pairs.map((p) => p.src).join('\n');
            lastTranslatedJoined = pairs.map((p) => p.dst).join('\n');

            setActionButtonsEnabled(true);
            setViewMode('translated');

            const duration = Date.now() - startTime;
            app.addToHistory?.(
                lastSourceJoined,
                lastTranslatedJoined,
                sl === 'auto' ? (batchResult.detectedLang || 'auto') : sl,
                tl,
                duration,
                `${batchResult.provider} (OCR Ảnh)`
            );
            app.incrementTranslationCount?.();

            setProgress(
                100,
                `✅ Đã dịch trực tiếp ${lines.length} dòng chữ trên ảnh (${duration}ms)!`,
                false
            );
            notify(`✅ Đã dịch ${lines.length} dòng trực tiếp lên ảnh!`, 'success');
        } catch (err) {
            if (myJobId !== activeJobId || signal.aborted || err?.name === 'AbortError') return;
            console.error('Image translation lỗi:', err);
            setProgress(0, '❌ Không thể quét hoặc dịch ảnh. Vui lòng thử lại.', false);
            notify('❌ Có lỗi khi dịch ảnh, vui lòng thử lại!', 'error');
        } finally {
            if (activeController && activeController.signal === signal) {
                activeController = null;
            }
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

        // Kéo thả ảnh
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((eventName) => {
            dropZone.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
        });

        ['dragenter', 'dragover'].forEach((eventName) => {
            dropZone.addEventListener(eventName, () => dropZone.classList.add('dragover'));
        });

        ['dragleave', 'drop'].forEach((eventName) => {
            dropZone.addEventListener(eventName, () => dropZone.classList.remove('dragover'));
        });

        dropZone.addEventListener('drop', (e) => {
            const file = e.dataTransfer?.files?.[0];
            if (file) processImage(file);
        });

        // Dán ảnh bằng Ctrl+V khi đang mở tab Hình ảnh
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

        // Nút chuyển chế độ xem Ảnh gốc / Đã dịch
        if (dom.viewOriginalBtn) {
            dom.viewOriginalBtn.addEventListener('click', () => setViewMode('original'));
        }
        if (dom.viewTranslatedBtn) {
            dom.viewTranslatedBtn.addEventListener('click', () => setViewMode('translated'));
        }

        // Tải ảnh đã dịch PNG
        if (dom.downloadImageBtn) {
            dom.downloadImageBtn.addEventListener('click', () => {
                if (!hasImage || !dom.canvas || dom.canvas.width === 0) {
                    notify('⚠️ Chưa có ảnh để tải xuống', 'warning');
                    return;
                }
                try {
                    const dataUrl = dom.canvas.toDataURL('image/png');
                    const a = document.createElement('a');
                    a.href = dataUrl;
                    a.download = 'shenhe-translated-image.png';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    notify('💾 Đã tải ảnh đã dịch (PNG)!', 'success');
                } catch (err) {
                    console.error('Lỗi xuất ảnh PNG:', err);
                    notify('❌ Không thể xuất ảnh PNG', 'error');
                }
            });
        }

        // Gửi văn bản sang tab Văn bản theo yêu cầu người dùng
        if (dom.sendImageTextBtn) {
            dom.sendImageTextBtn.addEventListener('click', () => {
                if (!lastSourceJoined && !lastTranslatedJoined) {
                    notify('⚠️ Chưa có văn bản để gửi', 'warning');
                    return;
                }
                const app = getApp();
                if (app && typeof app.sendToTextTab === 'function') {
                    app.sendToTextTab(lastSourceJoined, lastTranslatedJoined, 'OCR Ảnh');
                }
            });
        }

        // Xóa ảnh & đặt lại trạng thái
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
            downloadImageBtn: document.getElementById('downloadImageBtn'),
            sendImageTextBtn: document.getElementById('sendImageTextBtn'),
            removeImageBtn: document.getElementById('removeImageBtn'),
            ocrProgress: document.getElementById('ocrProgress'),
            ocrProgressBar: document.getElementById('ocrProgressBar'),
            ocrStatus: document.getElementById('ocrStatus'),
            imageTextDetails: document.getElementById('imageTextDetails'),
            imageTextSummary: document.getElementById('imageTextSummary')
        };

        if (!dom.dropZone || !dom.imageInput || !dom.imageWorkspace || !dom.canvas) {
            return;
        }

        setActionButtonsEnabled(false);
        setViewMode('translated');
        bindEvents();
        initialized = true;
    }

    window.ShenheImageTranslator = { init };
})();
