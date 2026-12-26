// Module dịch tài liệu cho Shenhe Translate
// Hỗ trợ: File văn bản (TXT, MD, CSV, JSON, SRT, VTT, HTML, XML, LOG, YAML, INI, JS, TS, PY, CSS),
//         PDF (pdf.js 3.11.174), và ZIP (JSZip 3.10.1) với bảo toàn cấu trúc định dạng.
(() => {
    const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
    const CHUNK_MAX_CHARS = 1100;
    const BATCH_MAX_CHARS = 900;
    const PDF_WORKER_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const PREVIEW_MAX_CHARS = 8000;
    const ZIP_PREVIEW_MAX_ITEMS = 12;

    const TEXT_EXTENSIONS = new Set([
        '.txt', '.md', '.csv', '.json', '.srt', '.vtt',
        '.html', '.htm', '.xml', '.log', '.yaml', '.yml',
        '.ini', '.js', '.ts', '.py', '.css'
    ]);

    const CODE_COMMENT_ONLY_EXTS = new Set(['.js', '.ts', '.py', '.css']);

    const IGNORED_FILENAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

    const HTML_ENTITIES = {
        '&amp;': '&',
        '&lt;': '<',
        '&gt;': '>',
        '&quot;': '"',
        '&#39;': "'",
        '&apos;': "'",
        '&nbsp;': ' '
    };

    const TYPE_LABELS = {
        '.pdf': 'PDF',
        '.zip': 'ZIP',
        '.json': 'JSON',
        '.csv': 'CSV',
        '.srt': 'SRT',
        '.vtt': 'VTT',
        '.html': 'HTML',
        '.htm': 'HTML',
        '.xml': 'XML',
        '.md': 'Markdown',
        '.yaml': 'YAML',
        '.yml': 'YAML',
        '.ini': 'INI',
        '.log': 'LOG',
        '.js': 'JS',
        '.ts': 'TS',
        '.py': 'Python',
        '.css': 'CSS',
        '.txt': 'TXT'
    };

    let initialized = false;
    let UI = null;

    const state = {
        file: null,
        ext: '',
        mode: null, // 'text' | 'pdf' | 'zip'
        isTranslating: false,
        abortController: null,
        downloadUrl: null,
        downloadName: '',
        pdfPages: [],
        zipInstance: null,
        zipEntries: [], // [{ index, path, ext, size, status, error }]
        zipSkippedCount: 0
    };

    // --- 1. TIỆN ÍCH AN TOÀN & ĐỊNH DẠNG ---
    function getApp() {
        return window.ShenheApp || null;
    }

    function notify(msg, type = 'info') {
        const app = getApp();
        if (app && typeof app.showToast === 'function') {
            app.showToast(msg, type);
        } else if (type === 'error') {
            console.error('[DocTranslator]', msg);
        }
    }

    function escapeHtml(text) {
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sanitizeFilename(name) {
        const cleaned = String(name || 'shenhe-translated')
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
            .replace(/^\.+/, '')
            .trim();
        return cleaned || 'shenhe-translated';
    }

    function getExtension(filename) {
        const lower = String(filename || '').toLowerCase();
        const dotIdx = lower.lastIndexOf('.');
        if (dotIdx === -1 || dotIdx === lower.length - 1) return '';
        return lower.slice(dotIdx);
    }

    function getBaseName(filename) {
        const name = String(filename || 'document');
        const dotIdx = name.lastIndexOf('.');
        if (dotIdx <= 0) return name;
        return name.slice(0, dotIdx);
    }

    function formatBytes(bytes) {
        const size = Number(bytes) || 0;
        if (size < 1024) return `${size} B`;
        if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
        return `${(size / (1024 * 1024)).toFixed(2)} MB`;
    }

    function isSafeZipPath(path) {
        if (typeof path !== 'string' || !path.trim()) return false;
        if (path.includes('\0')) return false;
        if (path.startsWith('/') || path.startsWith('\\')) return false;
        if (/^[a-zA-Z]:/.test(path)) return false;
        const segments = path.split(/[\\/]+/);
        for (const seg of segments) {
            if (seg === '..') return false;
        }
        return true;
    }

    function isIgnoredZipPath(path) {
        const normalized = path.replace(/\\/g, '/');
        if (normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/')) {
            return true;
        }
        const parts = normalized.split('/');
        const base = (parts[parts.length - 1] || '').toLowerCase();
        if (!base || IGNORED_FILENAMES.has(base) || base.startsWith('._')) {
            return true;
        }
        return false;
    }

    function isLikelyBinaryBytes(uint8) {
        if (!uint8 || uint8.length === 0) return false;
        const limit = Math.min(uint8.length, 4096);
        for (let i = 0; i < limit; i++) {
            if (uint8[i] === 0) return true;
        }
        return false;
    }

    function isAbortError(err) {
        return !!(err && (err.name === 'AbortError' || err.code === 20));
    }

    function createAbortError() {
        try {
            return new DOMException('Đã hủy tác vụ dịch tài liệu.', 'AbortError');
        } catch {
            const err = new Error('Đã hủy tác vụ dịch tài liệu.');
            err.name = 'AbortError';
            return err;
        }
    }

    function throwIfAborted(signal) {
        if (signal && signal.aborted) {
            throw createAbortError();
        }
    }

    function revokeDownloadUrl() {
        if (state.downloadUrl) {
            try {
                URL.revokeObjectURL(state.downloadUrl);
            } catch {
                // Bỏ qua lỗi revoke
            }
            state.downloadUrl = null;
        }
        state.downloadName = '';
    }

    function setDownloadArtifact(blob, filename) {
        revokeDownloadUrl();
        state.downloadUrl = URL.createObjectURL(blob);
        state.downloadName = sanitizeFilename(filename);
        if (UI.downloadBtn) {
            UI.downloadBtn.hidden = false;
            UI.downloadBtn.setAttribute('aria-label', `Tải xuống ${state.downloadName}`);
        }
    }

    function setProgress(percent, statusText, showBar = true) {
        const clamped = Math.max(0, Math.min(100, Math.round(percent)));
        if (UI.progress) {
            UI.progress.hidden = !showBar;
        }
        if (UI.progressBar) {
            UI.progressBar.style.width = `${clamped}%`;
        }
        if (UI.status && typeof statusText === 'string') {
            UI.status.textContent = statusText;
        }
    }

    function truncatePreview(text, maxChars = PREVIEW_MAX_CHARS) {
        const str = String(text ?? '');
        if (str.length <= maxChars) return str;
        return `${str.slice(0, maxChars)}\n... (đã rút gọn xem trước — tải file để xem đầy đủ)`;
    }

    function shouldSkipString(value) {
        if (typeof value !== 'string') return true;
        const trimmed = value.trim();
        if (!trimmed) return true;
        // Chỉ gồm số, dấu phân cách, phần trăm, tiền tệ
        if (/^[\s+\-$€£¥₫.,:/%()0-9]+$/.test(trimmed)) return true;
        // URL / email / data URI
        if (/^(https?:\/\/|ftp:\/\/|mailto:|tel:|www\.|data:)/i.test(trimmed)) return true;
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return true;
        // Mã màu hex
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return true;
        // UUID
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) return true;
        // Ngày/giờ ISO
        if (/^\d{4}-\d{2}-\d{2}([T\s]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed)) return true;
        // Chỉ gồm placeholder mẫu
        if (/^(\{\{[^}]+\}\}|\{[^}]+\}|%\d*\$?[sdif]|:[a-zA-Z_][\w-]*|\$\{[^}]+\})+$/.test(trimmed)) return true;
        // Chỉ gồm ký tự đặc biệt (không có chữ cái nào theo Unicode)
        if (!/\p{L}/u.test(trimmed)) return true;
        return false;
    }

    function decodeBasicEntities(str) {
        return str
            .replace(/&amp;|&lt;|&gt;|&quot;|&#39;|&apos;|&nbsp;/g, (m) => HTML_ENTITIES[m] || m)
            .replace(/&#(\d+);/g, (_, num) => {
                const code = Number(num);
                return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
            })
            .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
                const code = parseInt(hex, 16);
                return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
            });
    }

    function escapeMarkupText(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    // --- 2. GỌI API DỊCH & GỘP LÔ (BATCHING) ---
    async function callTranslate(text, sl, tl, signal) {
        throwIfAborted(signal);
        if (!text || !text.trim()) return text;

        const app = getApp();
        if (!app || typeof app.translateSmart !== 'function') {
            throw new Error('Không tìm thấy bộ máy dịch (ShenheApp.translateSmart).');
        }

        const result = await app.translateSmart(text, sl, tl, signal);
        throwIfAborted(signal);

        if (typeof result === 'string') return result;
        if (result && typeof result.text === 'string') return result.text;
        throw new Error('Phản hồi dịch không hợp lệ.');
    }

    // Dịch danh sách các chuỗi ngắn 1 dòng theo từng lô để tối ưu tốc độ
    // Nếu API làm lệch số dòng, tự động fallback dịch từng dòng trong lô đó.
    async function translateStringBatch(uniqueItems, sl, tl, signal, onProgress) {
        const resultMap = new Map();
        const singleLine = [];
        const multiLine = [];

        for (const item of uniqueItems) {
            if (shouldSkipString(item)) {
                resultMap.set(item, item);
            } else if (/[\r\n]/.test(item)) {
                multiLine.push(item);
            } else {
                singleLine.push(item);
            }
        }

        const totalWork = singleLine.length + multiLine.length;
        if (totalWork === 0) {
            if (onProgress) onProgress(1);
            return resultMap;
        }

        // Nhóm các chuỗi 1 dòng thành từng lô <= BATCH_MAX_CHARS
        const batches = [];
        let currentBatch = [];
        let currentLen = 0;

        for (const item of singleLine) {
            const addedLen = item.length + (currentBatch.length > 0 ? 1 : 0);
            if (item.length > BATCH_MAX_CHARS) {
                if (currentBatch.length > 0) {
                    batches.push(currentBatch);
                    currentBatch = [];
                    currentLen = 0;
                }
                batches.push([item]);
                continue;
            }
            if (currentBatch.length > 0 && currentLen + addedLen > BATCH_MAX_CHARS) {
                batches.push(currentBatch);
                currentBatch = [item];
                currentLen = item.length;
            } else {
                currentBatch.push(item);
                currentLen += addedLen;
            }
        }
        if (currentBatch.length > 0) batches.push(currentBatch);

        let doneCount = 0;

        for (const batch of batches) {
            throwIfAborted(signal);
            if (batch.length === 1) {
                const orig = batch[0];
                const translated = orig.length > CHUNK_MAX_CHARS
                    ? await translatePlainText(orig, sl, tl, signal)
                    : await callTranslate(orig, sl, tl, signal);
                resultMap.set(orig, translated);
                doneCount += 1;
                if (onProgress) onProgress(doneCount / totalWork);
                continue;
            }

            const joined = batch.join('\n');
            const translatedJoined = await callTranslate(joined, sl, tl, signal);
            const parts = translatedJoined.split(/\r?\n/);

            if (parts.length === batch.length) {
                for (let i = 0; i < batch.length; i++) {
                    resultMap.set(batch[i], parts[i]);
                }
                doneCount += batch.length;
                if (onProgress) onProgress(doneCount / totalWork);
            } else {
                // Fallback dịch từng dòng khi API gộp hoặc tách dòng
                for (const orig of batch) {
                    throwIfAborted(signal);
                    const single = await callTranslate(orig, sl, tl, signal);
                    resultMap.set(orig, single.replace(/\r?\n+/g, ' ').trim());
                    doneCount += 1;
                    if (onProgress) onProgress(doneCount / totalWork);
                }
            }
        }

        // Các chuỗi nhiều dòng dịch riêng để giữ nguyên cấu trúc xuống dòng
        for (const item of multiLine) {
            throwIfAborted(signal);
            const translated = await translatePlainText(item, sl, tl, signal);
            resultMap.set(item, translated);
            doneCount += 1;
            if (onProgress) onProgress(doneCount / totalWork);
        }

        return resultMap;
    }

    // --- 3. BỘ TÁCH ĐOẠN VĂN BẢN AN TOÀN (<= 1100 KÝ TỰ) ---
    function splitLongSegment(segment, maxLen) {
        if (segment.length <= maxLen) return [segment];

        const chunks = [];
        // Thử tách theo dòng đơn trước
        const lines = segment.split('\n');
        let buf = '';

        const pushLongLine = (line) => {
            if (line.length <= maxLen) {
                if (!buf) {
                    buf = line;
                } else if (buf.length + 1 + line.length <= maxLen) {
                    buf += `\n${line}`;
                } else {
                    chunks.push(buf);
                    buf = line;
                }
                return;
            }
            if (buf) {
                chunks.push(buf);
                buf = '';
            }
            // Tách theo ranh giới câu
            const sentences = line.split(/(?<=[.!?。！？;；])\s+/);
            let sBuf = '';
            for (const s of sentences) {
                if (s.length <= maxLen) {
                    if (!sBuf) {
                        sBuf = s;
                    } else if (sBuf.length + 1 + s.length <= maxLen) {
                        sBuf += ` ${s}`;
                    } else {
                        chunks.push(sBuf);
                        sBuf = s;
                    }
                } else {
                    if (sBuf) {
                        chunks.push(sBuf);
                        sBuf = '';
                    }
                    // Tách theo từ, cuối cùng cắt cứng nếu 1 từ quá dài
                    const words = s.split(/\s+/);
                    let wBuf = '';
                    for (const w of words) {
                        if (w.length > maxLen) {
                            if (wBuf) {
                                chunks.push(wBuf);
                                wBuf = '';
                            }
                            for (let i = 0; i < w.length; i += maxLen) {
                                chunks.push(w.slice(i, i + maxLen));
                            }
                        } else if (!wBuf) {
                            wBuf = w;
                        } else if (wBuf.length + 1 + w.length <= maxLen) {
                            wBuf += ` ${w}`;
                        } else {
                            chunks.push(wBuf);
                            wBuf = w;
                        }
                    }
                    if (wBuf) chunks.push(wBuf);
                }
            }
            if (sBuf) chunks.push(sBuf);
        };

        for (const line of lines) {
            pushLongLine(line);
        }
        if (buf) chunks.push(buf);
        return chunks;
    }

    function splitIntoChunks(rawText, maxLen = CHUNK_MAX_CHARS) {
        const normalized = String(rawText || '').replace(/\r\n/g, '\n');
        if (!normalized.trim()) return [];

        // Tách giữ nguyên dấu phân tách đoạn văn (\n\n+)
        const parts = normalized.split(/(\n{2,})/);
        const chunks = [];
        let currentText = '';

        for (const part of parts) {
            if (!part) continue;
            const isSep = /^\n{2,}$/.test(part);
            if (isSep) {
                if (currentText && currentText.length + part.length <= maxLen) {
                    currentText += part;
                } else if (currentText) {
                    chunks.push({ text: currentText, trailing: part });
                    currentText = '';
                } else {
                    chunks.push({ text: '', trailing: part });
                }
                continue;
            }

            if (part.length <= maxLen) {
                if (currentText && currentText.length + part.length <= maxLen) {
                    currentText += part;
                } else {
                    if (currentText) chunks.push({ text: currentText, trailing: '' });
                    currentText = part;
                }
            } else {
                if (currentText) {
                    chunks.push({ text: currentText, trailing: '' });
                    currentText = '';
                }
                const subChunks = splitLongSegment(part, maxLen);
                subChunks.forEach((sc, idx) => {
                    chunks.push({
                        text: sc,
                        trailing: idx < subChunks.length - 1 ? '\n' : ''
                    });
                });
            }
        }

        if (currentText) chunks.push({ text: currentText, trailing: '' });
        return chunks;
    }

    async function translatePlainText(rawText, sl, tl, signal, onProgress) {
        const chunks = splitIntoChunks(rawText, CHUNK_MAX_CHARS);
        if (chunks.length === 0) {
            if (onProgress) onProgress(1);
            return rawText;
        }

        const out = [];
        let done = 0;

        for (const chunk of chunks) {
            throwIfAborted(signal);
            if (!chunk.text || !chunk.text.trim()) {
                out.push(chunk.text + chunk.trailing);
            } else {
                // Giữ nguyên khoảng trắng đầu/cuối nếu có
                const leadingMatch = chunk.text.match(/^(\s*)/);
                const trailingMatch = chunk.text.match(/(\s*)$/);
                const leading = leadingMatch ? leadingMatch[1] : '';
                const trailing = trailingMatch ? trailingMatch[1] : '';
                const core = chunk.text.trim();
                const translated = await callTranslate(core, sl, tl, signal);
                out.push(`${leading}${translated}${trailing}${chunk.trailing}`);
            }
            done += 1;
            if (onProgress) onProgress(done / chunks.length);
        }

        return out.join('');
    }

    // --- 4. BỘ DỊCH BẢO TOÀN ĐỊNH DẠNG ---

    // 4A. Phụ đề .srt / .vtt (giữ nguyên WEBVTT, cue number, timestamp -->, thẻ định dạng inline)
    function protectSubtitleTags(line) {
        const tokens = [];
        const protectedLine = line.replace(/(<[^>]+>|\{\\[^}]+\})/g, (match) => {
            const idx = tokens.length;
            tokens.push(match);
            return `XSHT${idx}X`;
        });
        return { text: protectedLine, tokens };
    }

    function restoreSubtitleTags(line, tokens) {
        if (!tokens || tokens.length === 0) return line;
        let out = line;
        for (let i = 0; i < tokens.length; i++) {
            const tolerant = new RegExp(`X\\s*S\\s*H\\s*T\\s*${i}\\s*X`, 'gi');
            const originalTag = tokens[i];
            out = out.replace(tolerant, () => originalTag);
        }
        return out;
    }

    async function translateSubtitle(rawText, ext, sl, tl, signal, onProgress) {
        const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
        const lines = rawText.replace(/\r\n/g, '\n').split('\n');
        const isVtt = ext === '.vtt';

        const dialogueSlots = [];
        let inVttHeader = isVtt && lines.length > 0 && /^WEBVTT(\s|$)/i.test(lines[0].trim());
        let inVttMetaBlock = false;
        let seenTimestampInBlock = false;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();

            if (!trimmed) {
                inVttHeader = false;
                inVttMetaBlock = false;
                seenTimestampInBlock = false;
                continue;
            }

            if (inVttHeader) continue;

            if (isVtt && !seenTimestampInBlock && /^(NOTE|STYLE|REGION)(\s|$)/i.test(trimmed)) {
                inVttMetaBlock = true;
                continue;
            }
            if (inVttMetaBlock) continue;

            // Dòng timestamp
            if (trimmed.includes('-->')) {
                seenTimestampInBlock = true;
                continue;
            }

            // Số thứ tự cue (SRT/VTT) nằm ngay trước dòng timestamp
            if (/^\d+$/.test(trimmed) && i + 1 < lines.length && lines[i + 1].includes('-->')) {
                continue;
            }

            // Cue ID tự đặt trong VTT nằm ngay trước dòng timestamp
            if (isVtt && !seenTimestampInBlock && i + 1 < lines.length && lines[i + 1].includes('-->')) {
                continue;
            }

            // Chỉ dịch dòng thoại thực sự (sau timestamp trong block)
            if (seenTimestampInBlock) {
                const { text: protectedLine, tokens } = protectSubtitleTags(line);
                if (!shouldSkipString(protectedLine.replace(/XSHT\d+X/g, ''))) {
                    dialogueSlots.push({ lineIndex: i, protectedLine, tokens });
                }
            }
        }

        if (dialogueSlots.length === 0) {
            if (onProgress) onProgress(1);
            return { text: rawText, note: 'Không tìm thấy dòng thoại nào để dịch.' };
        }

        const uniqueLines = Array.from(new Set(dialogueSlots.map((s) => s.protectedLine)));
        const translatedMap = await translateStringBatch(uniqueLines, sl, tl, signal, onProgress);

        for (const slot of dialogueSlots) {
            const translated = translatedMap.get(slot.protectedLine);
            if (typeof translated === 'string') {
                lines[slot.lineIndex] = restoreSubtitleTags(translated, slot.tokens);
            }
        }

        return { text: lines.join(eol), note: `Đã dịch ${dialogueSlots.length} dòng thoại (giữ nguyên mốc thời gian).` };
    }

    // 4B. JSON (chỉ dịch giá trị lá là chuỗi; giữ nguyên key, số, boolean, URL, mã màu hex)
    async function translateJson(rawText, sl, tl, signal, onProgress) {
        let parsed;
        try {
            parsed = JSON.parse(rawText);
        } catch {
            const fallback = await translatePlainText(rawText, sl, tl, signal, onProgress);
            return {
                text: fallback,
                note: 'JSON không hợp lệ — đã tự động dịch như văn bản thường.'
            };
        }

        const slots = [];
        const collect = (node, parent, key) => {
            if (typeof node === 'string') {
                if (!shouldSkipString(node)) {
                    slots.push({ parent, key, value: node });
                }
                return;
            }
            if (Array.isArray(node)) {
                for (let i = 0; i < node.length; i++) {
                    collect(node[i], node, i);
                }
                return;
            }
            if (node && typeof node === 'object') {
                for (const k of Object.keys(node)) {
                    collect(node[k], node, k);
                }
            }
        };

        if (typeof parsed === 'string') {
            if (shouldSkipString(parsed)) {
                if (onProgress) onProgress(1);
                return { text: JSON.stringify(parsed, null, 2), note: 'Không có chuỗi cần dịch trong JSON.' };
            }
            const translated = await translatePlainText(parsed, sl, tl, signal, onProgress);
            return { text: JSON.stringify(translated, null, 2), note: 'Đã dịch giá trị chuỗi JSON.' };
        }

        collect(parsed, null, null);
        if (slots.length === 0) {
            if (onProgress) onProgress(1);
            return { text: JSON.stringify(parsed, null, 2), note: 'Không có giá trị chuỗi nào cần dịch.' };
        }

        const uniqueValues = Array.from(new Set(slots.map((s) => s.value)));
        const translatedMap = await translateStringBatch(uniqueValues, sl, tl, signal, onProgress);

        for (const slot of slots) {
            const translated = translatedMap.get(slot.value);
            if (typeof translated === 'string') {
                slot.parent[slot.key] = translated;
            }
        }

        return {
            text: JSON.stringify(parsed, null, 2),
            note: `Đã dịch ${slots.length} chuỗi giá trị (${uniqueValues.length} duy nhất) và giữ nguyên cấu trúc khóa JSON.`
        };
    }

    // 4C. CSV (RFC-4180-lite: bảo toàn dấu phân cách, dấu nháy kép, ô số)
    function detectCsvDelimiter(rawText) {
        const firstLine = (rawText.split(/\r?\n/).find((l) => l.trim().length > 0) || '');
        const counts = { ',': 0, ';': 0, '\t': 0 };
        let inQuotes = false;
        for (let i = 0; i < firstLine.length; i++) {
            const ch = firstLine[i];
            if (ch === '"') {
                if (inQuotes && firstLine[i + 1] === '"') {
                    i += 1;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) {
                counts[ch] += 1;
            }
        }
        if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
        if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
        return ',';
    }

    function parseCsv(rawText, delimiter) {
        const rows = [];
        let row = [];
        let field = '';
        let inQuotes = false;
        let wasQuoted = false;
        let i = 0;

        while (i < rawText.length) {
            const ch = rawText[i];

            if (inQuotes) {
                if (ch === '"') {
                    if (rawText[i + 1] === '"') {
                        field += '"';
                        i += 2;
                    } else {
                        inQuotes = false;
                        i += 1;
                    }
                } else {
                    field += ch;
                    i += 1;
                }
                continue;
            }

            if (ch === '"' && field.length === 0) {
                inQuotes = true;
                wasQuoted = true;
                i += 1;
            } else if (ch === delimiter) {
                row.push({ value: field, quoted: wasQuoted });
                field = '';
                wasQuoted = false;
                i += 1;
            } else if (ch === '\r') {
                row.push({ value: field, quoted: wasQuoted });
                rows.push(row);
                row = [];
                field = '';
                wasQuoted = false;
                i += rawText[i + 1] === '\n' ? 2 : 1;
            } else if (ch === '\n') {
                row.push({ value: field, quoted: wasQuoted });
                rows.push(row);
                row = [];
                field = '';
                wasQuoted = false;
                i += 1;
            } else {
                field += ch;
                i += 1;
            }
        }

        if (field.length > 0 || wasQuoted || row.length > 0) {
            row.push({ value: field, quoted: wasQuoted });
            rows.push(row);
        }

        return rows;
    }

    function serializeCsvCell(cell, delimiter) {
        const val = String(cell.value ?? '');
        const needsQuotes = cell.quoted || val.includes(delimiter) || val.includes('"') || val.includes('\n') || val.includes('\r');
        if (!needsQuotes) return val;
        return `"${val.replace(/"/g, '""')}"`;
    }

    async function translateCsv(rawText, sl, tl, signal, onProgress) {
        const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
        const hasTrailingNewline = /\r?\n$/.test(rawText);
        const delimiter = detectCsvDelimiter(rawText);
        const rows = parseCsv(rawText, delimiter);

        const cellSlots = [];
        for (const row of rows) {
            for (const cell of row) {
                if (!shouldSkipString(cell.value)) {
                    cellSlots.push(cell);
                }
            }
        }

        if (cellSlots.length === 0) {
            if (onProgress) onProgress(1);
            return { text: rawText, note: 'Không có ô văn bản nào cần dịch trong CSV.' };
        }

        const uniqueCells = Array.from(new Set(cellSlots.map((c) => c.value)));
        const translatedMap = await translateStringBatch(uniqueCells, sl, tl, signal, onProgress);

        for (const cell of cellSlots) {
            const translated = translatedMap.get(cell.value);
            if (typeof translated === 'string') {
                cell.value = translated;
            }
        }

        const delimLabel = delimiter === '\t' ? 'Tab' : `"${delimiter}"`;
        let output = rows.map((row) => row.map((c) => serializeCsvCell(c, delimiter)).join(delimiter)).join(eol);
        if (hasTrailingNewline) output += eol;

        return {
            text: output,
            note: `Đã dịch ${cellSlots.length} ô văn bản (dấu phân cách ${delimLabel}).`
        };
    }

    // 4D. HTML / HTM / XML (giữ nguyên tag, comment, script, style, pre, code, CDATA)
    async function translateMarkup(rawText, sl, tl, signal, onProgress) {
        const tokenRegex = /(<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/?[a-zA-Z][^>]*>)/g;
        const segments = rawText.split(tokenRegex);
        const skipTags = new Set(['script', 'style', 'pre', 'code', 'textarea', 'noscript', 'svg', 'math']);
        const stack = [];
        const textSlots = [];

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (!seg) continue;

            if (seg.startsWith('<')) {
                const closeMatch = seg.match(/^<\/\s*([a-zA-Z][\w:-]*)/);
                if (closeMatch) {
                    const tag = closeMatch[1].toLowerCase();
                    if (stack.length > 0 && stack[stack.length - 1] === tag) {
                        stack.pop();
                    } else {
                        const idx = stack.lastIndexOf(tag);
                        if (idx !== -1) stack.splice(idx, 1);
                    }
                    continue;
                }
                const openMatch = seg.match(/^<\s*([a-zA-Z][\w:-]*)/);
                if (openMatch && !seg.endsWith('/>')) {
                    const tag = openMatch[1].toLowerCase();
                    if (skipTags.has(tag)) {
                        stack.push(tag);
                    }
                }
                continue;
            }

            if (stack.length > 0) continue;

            const leadingMatch = seg.match(/^(\s*)/);
            const trailingMatch = seg.match(/(\s*)$/);
            const leading = leadingMatch ? leadingMatch[1] : '';
            const trailing = trailingMatch ? trailingMatch[1] : '';
            const decoded = decodeBasicEntities(seg.trim());

            if (!shouldSkipString(decoded)) {
                textSlots.push({ index: i, leading, trailing, text: decoded });
            }
        }

        if (textSlots.length === 0) {
            if (onProgress) onProgress(1);
            return { text: rawText, note: 'Không tìm thấy nội dung văn bản cần dịch trong markup.' };
        }

        const uniqueTexts = Array.from(new Set(textSlots.map((s) => s.text)));
        const translatedMap = await translateStringBatch(uniqueTexts, sl, tl, signal, onProgress);

        for (const slot of textSlots) {
            const translated = translatedMap.get(slot.text);
            if (typeof translated === 'string') {
                segments[slot.index] = `${slot.leading}${escapeMarkupText(translated)}${slot.trailing}`;
            }
        }

        return {
            text: segments.join(''),
            note: `Đã dịch ${textSlots.length} đoạn văn bản và giữ nguyên cấu trúc thẻ.`
        };
    }

    // 4E. INI (giữ nguyên [section] và key=)
    async function translateIni(rawText, sl, tl, signal, onProgress) {
        const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
        const lines = rawText.replace(/\r\n/g, '\n').split('\n');
        const slots = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('[')) continue;

            const commentMatch = line.match(/^(\s*[;#]\s*)(.+)$/);
            if (commentMatch) {
                const text = commentMatch[2];
                if (!shouldSkipString(text)) {
                    slots.push({ i, prefix: commentMatch[1], value: text, suffix: '' });
                }
                continue;
            }

            const kvMatch = line.match(/^(\s*[^=;#]+?\s*=\s*)(.+)$/);
            if (kvMatch) {
                const prefix = kvMatch[1];
                const rawVal = kvMatch[2];
                const quotedMatch = rawVal.match(/^(["'])(.*)\1(\s*)$/);
                if (quotedMatch) {
                    const inner = quotedMatch[2];
                    if (!shouldSkipString(inner)) {
                        slots.push({
                            i,
                            prefix: `${prefix}${quotedMatch[1]}`,
                            value: inner,
                            suffix: `${quotedMatch[1]}${quotedMatch[3]}`
                        });
                    }
                } else if (!shouldSkipString(rawVal)) {
                    slots.push({ i, prefix, value: rawVal, suffix: '' });
                }
            }
        }

        if (slots.length === 0) {
            if (onProgress) onProgress(1);
            return { text: rawText, note: 'Không tìm thấy giá trị/ghi chú cần dịch trong file INI.' };
        }

        const unique = Array.from(new Set(slots.map((s) => s.value)));
        const map = await translateStringBatch(unique, sl, tl, signal, onProgress);

        for (const slot of slots) {
            const translated = map.get(slot.value);
            if (typeof translated === 'string') {
                lines[slot.i] = `${slot.prefix}${translated}${slot.suffix}`;
            }
        }

        return { text: lines.join(eol), note: `Đã dịch ${slots.length} mục (giữ nguyên khóa & section INI).` };
    }

    // 4F. YAML (giữ nguyên indentation và tên khóa)
    async function translateYaml(rawText, sl, tl, signal, onProgress) {
        const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
        const lines = rawText.replace(/\r\n/g, '\n').split('\n');
        const slots = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            if (!trimmed || trimmed === '---' || trimmed === '...') continue;

            // Dòng comment đầy đủ
            const commentMatch = line.match(/^(\s*#\s*)(.+)$/);
            if (commentMatch && !shouldSkipString(commentMatch[2])) {
                slots.push({ i, prefix: commentMatch[1], value: commentMatch[2], suffix: '' });
                continue;
            }

            // key: value hoặc - value
            const kvMatch = line.match(/^(\s*(?:-\s+)?(?:["']?[^:#]+?["']?\s*:\s+|-\s+))(.+)$/);
            if (!kvMatch) continue;

            const prefix = kvMatch[1];
            const val = kvMatch[2].trim();
            if (!val || val === '|' || val === '>' || val === '|-' || val === '>-') continue;
            if (/^(true|false|null|~|yes|no|on|off)$/i.test(val)) continue;

            const quotedMatch = kvMatch[2].match(/^(")(.*)"(\s*)$/) || kvMatch[2].match(/^(')(.*)'(\s*)$/);
            if (quotedMatch) {
                const inner = quotedMatch[2];
                if (!shouldSkipString(inner)) {
                    slots.push({
                        i,
                        prefix: `${prefix}${quotedMatch[1]}`,
                        value: inner,
                        suffix: `${quotedMatch[1]}${quotedMatch[3]}`
                    });
                }
            } else if (!shouldSkipString(val)) {
                slots.push({ i, prefix, value: kvMatch[2], suffix: '' });
            }
        }

        if (slots.length === 0) {
            if (onProgress) onProgress(1);
            return { text: rawText, note: 'Không tìm thấy giá trị chuỗi cần dịch trong YAML.' };
        }

        const unique = Array.from(new Set(slots.map((s) => s.value)));
        const map = await translateStringBatch(unique, sl, tl, signal, onProgress);

        for (const slot of slots) {
            const translated = map.get(slot.value);
            if (typeof translated === 'string') {
                lines[slot.i] = `${slot.prefix}${translated}${slot.suffix}`;
            }
        }

        return { text: lines.join(eol), note: `Đã dịch ${slots.length} mục (giữ nguyên cấu trúc YAML).` };
    }

    // 4G. Mã nguồn (.js, .ts, .py, .css): chỉ dịch phần chú thích để không làm hỏng cú pháp code
    async function translateCodeComments(rawText, ext, sl, tl, signal, onProgress) {
        const isPy = ext === '.py';
        const isCss = ext === '.css';
        const commentSlots = [];
        const parts = [];
        let cursor = 0;

        // Regex bảo toàn chuỗi literal trước, chỉ bắt comment
        const pattern = isPy
            ? /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\r\n]*)/g
            : isCss
                ? /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/)/g
                : /(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)/g;

        let match;
        while ((match = pattern.exec(rawText)) !== null) {
            if (match.index > cursor) {
                parts.push(rawText.slice(cursor, match.index));
            }
            const token = match[0];
            cursor = match.index + token.length;

            if (isPy && token.startsWith('#')) {
                const m = token.match(/^(#\s*)([\s\S]*)$/);
                if (m && !shouldSkipString(m[2])) {
                    commentSlots.push({ idx: parts.length, prefix: m[1], value: m[2], suffix: '' });
                }
            } else if (!isPy && !isCss && token.startsWith('//')) {
                const m = token.match(/^(\/\/\s*)([\s\S]*)$/);
                if (m && !shouldSkipString(m[2])) {
                    commentSlots.push({ idx: parts.length, prefix: m[1], value: m[2], suffix: '' });
                }
            } else if (!isPy && token.startsWith('/*')) {
                const m = token.match(/^(\/\*\*?\s*)([\s\S]*?)(\s*\*\/)$/);
                if (m && !shouldSkipString(m[2])) {
                    commentSlots.push({ idx: parts.length, prefix: m[1], value: m[2], suffix: m[3] });
                }
            }
            parts.push(token);
        }

        if (cursor < rawText.length) {
            parts.push(rawText.slice(cursor));
        }

        if (commentSlots.length === 0) {
            if (onProgress) onProgress(1);
            return {
                text: rawText,
                note: 'Không có chú thích (comment) nào trong file mã nguồn — giữ nguyên code gốc.'
            };
        }

        const unique = Array.from(new Set(commentSlots.map((c) => c.value)));
        const map = await translateStringBatch(unique, sl, tl, signal, onProgress);

        for (const slot of commentSlots) {
            const translated = map.get(slot.value);
            if (typeof translated === 'string') {
                parts[slot.idx] = `${slot.prefix}${translated}${slot.suffix}`;
            }
        }

        return {
            text: parts.join(''),
            note: `Đã dịch ${commentSlots.length} chú thích (giữ nguyên toàn bộ cú pháp mã nguồn).`
        };
    }

    async function translateTextByExtension(rawText, ext, sl, tl, signal, onProgress) {
        if (!rawText || !rawText.trim()) {
            if (onProgress) onProgress(1);
            return { text: rawText, note: 'File trống.' };
        }

        if (ext === '.srt' || ext === '.vtt') {
            return translateSubtitle(rawText, ext, sl, tl, signal, onProgress);
        }
        if (ext === '.json') {
            return translateJson(rawText, sl, tl, signal, onProgress);
        }
        if (ext === '.csv') {
            return translateCsv(rawText, sl, tl, signal, onProgress);
        }
        if (ext === '.html' || ext === '.htm' || ext === '.xml') {
            return translateMarkup(rawText, sl, tl, signal, onProgress);
        }
        if (ext === '.ini') {
            return translateIni(rawText, sl, tl, signal, onProgress);
        }
        if (ext === '.yaml' || ext === '.yml') {
            return translateYaml(rawText, sl, tl, signal, onProgress);
        }
        if (CODE_COMMENT_ONLY_EXTS.has(ext)) {
            return translateCodeComments(rawText, ext, sl, tl, signal, onProgress);
        }

        const translated = await translatePlainText(rawText, sl, tl, signal, onProgress);
        return { text: translated, note: 'Đã bảo toàn cấu trúc đoạn văn.' };
    }

    // --- 5. BỘ ĐỌC & DỊCH PDF (pdf.js 3.11.174) ---
    function ensurePdfJs() {
        if (typeof window.pdfjsLib === 'undefined' || !window.pdfjsLib.getDocument) {
            throw new Error('Không tải được thư viện PDF.js. Vui lòng kiểm tra kết nối mạng và tải lại trang.');
        }
        if (window.pdfjsLib.GlobalWorkerOptions) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
        }
        return window.pdfjsLib;
    }

    function reconstructPdfPageLines(textContent) {
        const items = (textContent && Array.isArray(textContent.items)) ? textContent.items : [];
        if (items.length === 0) return '';

        const lines = [];
        const yTolerance = 3.2;

        for (const item of items) {
            const str = typeof item.str === 'string' ? item.str : '';
            if (!str && !item.hasEOL) continue;
            const tx = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
            const x = Number(tx[4]) || 0;
            const y = Number(tx[5]) || 0;
            const height = Math.abs(Number(item.height) || Number(tx[3]) || Number(tx[0]) || 10);
            const width = Math.abs(Number(item.width) || 0);

            if (!str.trim()) continue;

            // Gom các phần tử có tọa độ Y gần nhau thành cùng một dòng
            let bucket = null;
            for (const line of lines) {
                if (Math.abs(line.y - y) <= yTolerance) {
                    bucket = line;
                    break;
                }
            }

            if (!bucket) {
                bucket = { y, height, parts: [] };
                lines.push(bucket);
            } else if (height > bucket.height) {
                bucket.height = height;
            }
            bucket.parts.push({ x, width, str });
        }

        if (lines.length === 0) return '';

        // Sắp xếp từ trên xuống dưới (Y giảm dần trong hệ tọa độ PDF)
        lines.sort((a, b) => b.y - a.y);

        const renderedLines = lines.map((line) => {
            line.parts.sort((a, b) => a.x - b.x);
            let text = '';
            let prevEnd = null;
            for (const part of line.parts) {
                if (text) {
                    const gap = prevEnd !== null ? part.x - prevEnd : 0;
                    const needsSpace = !/\s$/.test(text) && !/^\s/.test(part.str) && gap > Math.max(1.5, line.height * 0.18);
                    if (needsSpace) text += ' ';
                }
                text += part.str;
                prevEnd = part.x + part.width;
            }
            return { y: line.y, height: line.height, text: text.replace(/\s{2,}/g, ' ').trim() };
        }).filter((l) => l.text.length > 0);

        if (renderedLines.length === 0) return '';

        // Tính khoảng cách dòng trung vị để tách đoạn văn hợp lý
        const heights = renderedLines.map((l) => l.height).sort((a, b) => a - b);
        const medianHeight = heights[Math.floor(heights.length / 2)] || 12;

        let out = renderedLines[0].text;
        for (let i = 1; i < renderedLines.length; i++) {
            const verticalGap = renderedLines[i - 1].y - renderedLines[i].y;
            if (verticalGap > medianHeight * 1.55) {
                out += `\n\n${renderedLines[i].text}`;
            } else {
                out += `\n${renderedLines[i].text}`;
            }
        }
        return out;
    }

    async function extractAndTranslatePdf(arrayBuffer, sl, tl, signal, onPageProgress) {
        const pdfjsLib = ensurePdfJs();
        const safeCopy = arrayBuffer.slice(0);
        const loadingTask = pdfjsLib.getDocument({ data: safeCopy });

        const onAbort = () => {
            try {
                loadingTask.destroy();
            } catch {
                // Bỏ qua lỗi khi hủy task PDF
            }
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        let pdfDoc = null;
        try {
            pdfDoc = await loadingTask.promise;
            const totalPages = pdfDoc.numPages || 0;
            if (totalPages === 0) {
                throw new Error('File PDF không có trang nào.');
            }

            const pages = [];
            for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
                throwIfAborted(signal);
                if (onPageProgress) {
                    onPageProgress(pageNum, totalPages, (pageNum - 1) / totalPages);
                }

                const page = await pdfDoc.getPage(pageNum);
                const textContent = await page.getTextContent();
                const original = reconstructPdfPageLines(textContent);

                let translated = '';
                if (!original.trim()) {
                    translated = '[Trang này không có lớp văn bản để trích xuất — có thể là ảnh scan.]';
                } else {
                    translated = await translatePlainText(original, sl, tl, signal, (pageFrac) => {
                        if (onPageProgress) {
                            onPageProgress(pageNum, totalPages, ((pageNum - 1) + pageFrac) / totalPages);
                        }
                    });
                }

                pages.push({ pageNum, original, translated });
                if (onPageProgress) {
                    onPageProgress(pageNum, totalPages, pageNum / totalPages);
                }
            }

            return pages;
        } finally {
            if (signal) signal.removeEventListener('abort', onAbort);
            if (pdfDoc && typeof pdfDoc.destroy === 'function') {
                try {
                    await pdfDoc.destroy();
                } catch {
                    // Bỏ qua lỗi dọn dẹp PDF
                }
            }
        }
    }

    function formatPdfPagesAsText(pages) {
        const total = pages.length;
        return pages
            .map((p) => `--- Trang ${p.pageNum} / ${total} ---\n\n${p.translated}`)
            .join('\n\n\n');
    }

    function openPrintablePdfWindow(filename, pages) {
        if (!pages || pages.length === 0) {
            notify('Chưa có nội dung PDF đã dịch để in.', 'warning');
            return;
        }

        const printWin = window.open('', '_blank');
        if (!printWin) {
            notify('Trình duyệt đã chặn cửa sổ in. Hãy cho phép popup cho trang này.', 'warning');
            return;
        }

        try {
            printWin.opener = null;
        } catch {
            // Bỏ qua nếu trình duyệt khóa opener
        }

        const safeTitle = escapeHtml(`${getBaseName(filename)} - Bản dịch`);
        const total = pages.length;
        const bodyHtml = pages.map((p) => `
            <article class="pdf-page">
                <header class="pdf-page-header">
                    <span class="pdf-doc-name">${escapeHtml(filename)}</span>
                    <span class="pdf-page-num">Trang ${escapeHtml(p.pageNum)} / ${escapeHtml(total)}</span>
                </header>
                <div class="pdf-page-body">${escapeHtml(p.translated)}</div>
            </article>
        `).join('\n');

        const docHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>${safeTitle}</title>
<style>
    @page { size: A4; margin: 18mm 16mm; }
    * { box-sizing: border-box; }
    body {
        font-family: 'Segoe UI', 'Inter', Arial, sans-serif;
        color: #132238;
        background: #eaf4fa;
        margin: 0;
        padding: 20px;
        line-height: 1.65;
    }
    .toolbar {
        max-width: 820px;
        margin: 0 auto 16px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        padding: 12px 16px;
        background: #ffffff;
        border: 1px solid #cce6f2;
        border-radius: 10px;
    }
    .toolbar-title { font-weight: 600; font-size: 14px; color: #0f3d56; }
    .print-btn {
        background: #1c96b8;
        color: #ffffff;
        border: none;
        padding: 8px 16px;
        border-radius: 8px;
        font-weight: 600;
        cursor: pointer;
    }
    .print-btn:hover { background: #147a96; }
    .pdf-page {
        max-width: 820px;
        margin: 0 auto 20px;
        background: #ffffff;
        padding: 28px 34px;
        border-radius: 8px;
        box-shadow: 0 6px 24px rgba(15, 61, 86, 0.08);
        page-break-after: always;
        break-after: page;
    }
    .pdf-page:last-child {
        page-break-after: auto;
        break-after: auto;
    }
    .pdf-page-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-bottom: 10px;
        margin-bottom: 18px;
        border-bottom: 1px solid #d5eaf4;
        font-size: 12px;
        color: #4f7288;
    }
    .pdf-page-body {
        white-space: pre-wrap;
        word-wrap: break-word;
        font-size: 13.5px;
    }
    @media print {
        body { background: #ffffff; padding: 0; }
        .toolbar { display: none; }
        .pdf-page {
            max-width: none;
            margin: 0;
            padding: 0;
            box-shadow: none;
            border-radius: 0;
        }
    }
</style>
</head>
<body>
    <div class="toolbar">
        <span class="toolbar-title">❄️ Shenhe Translate — ${safeTitle} (${escapeHtml(total)} trang)</span>
        <button type="button" class="print-btn" id="triggerPrintBtn">In / Lưu PDF</button>
    </div>
    ${bodyHtml}
    <script>
        document.getElementById('triggerPrintBtn')?.addEventListener('click', () => window.print());
        setTimeout(() => { try { window.print(); } catch (e) {} }, 250);
    <\/script>
</body>
</html>`;

        printWin.document.open();
        printWin.document.write(docHtml);
        printWin.document.close();
    }

    // --- 6. XỬ LÝ ZIP (JSZip 3.10.1) ---
    function ensureJsZip() {
        if (typeof window.JSZip === 'undefined') {
            throw new Error('Không tải được thư viện JSZip. Vui lòng kiểm tra kết nối mạng và tải lại trang.');
        }
        return window.JSZip;
    }

    function getZipEntryOutputPath(path, ext) {
        if (ext === '.pdf') {
            const slashIdx = path.lastIndexOf('/');
            const dir = slashIdx === -1 ? '' : path.slice(0, slashIdx + 1);
            const fileName = slashIdx === -1 ? path : path.slice(slashIdx + 1);
            return `${dir}${getBaseName(fileName)}.translated.txt`;
        }
        return path;
    }

    function renderZipFileList() {
        if (!UI.fileList) return;
        if (state.mode !== 'zip') {
            UI.fileList.hidden = true;
            UI.fileList.innerHTML = '';
            return;
        }

        if (state.zipEntries.length === 0) {
            UI.fileList.hidden = false;
            UI.fileList.innerHTML = `
                <div class="doc-file-list-empty">
                    Không tìm thấy file văn bản hoặc PDF hợp lệ nào trong gói ZIP này.
                    ${state.zipSkippedCount > 0 ? `(Đã bỏ qua ${escapeHtml(state.zipSkippedCount)} file nhị phân/hệ thống.)` : ''}
                </div>
            `;
            return;
        }

        const headerHtml = `
            <div class="doc-file-list-header">
                <span>Tìm thấy <b>${escapeHtml(state.zipEntries.length)}</b> file có thể dịch${state.zipSkippedCount > 0 ? ` (bỏ qua ${escapeHtml(state.zipSkippedCount)} file khác)` : ''}</span>
                <div class="doc-file-list-actions">
                    <button type="button" class="chip-btn" data-zip-select="all">Chọn tất cả</button>
                    <button type="button" class="chip-btn" data-zip-select="none">Bỏ chọn</button>
                </div>
            </div>
        `;

        const itemsHtml = state.zipEntries.map((entry) => {
            const label = TYPE_LABELS[entry.ext] || entry.ext.replace('.', '').toUpperCase();
            const statusMap = {
                idle: { text: 'Chờ dịch', cls: 'idle' },
                working: { text: 'Đang dịch...', cls: 'working' },
                done: { text: 'Hoàn tất', cls: 'done' },
                error: { text: 'Lỗi', cls: 'error' },
                skipped: { text: 'Bỏ qua', cls: 'skipped' }
            };
            const st = statusMap[entry.status] || statusMap.idle;
            const pdfNote = entry.ext === '.pdf' ? ' → .translated.txt' : '';

            return `
                <label class="doc-file-item" data-zip-row="${entry.index}">
                    <input type="checkbox" class="doc-file-checkbox" data-zip-idx="${entry.index}" ${entry.checked ? 'checked' : ''} ${state.isTranslating ? 'disabled' : ''}>
                    <span class="doc-file-path" title="${escapeHtml(entry.path)}">${escapeHtml(entry.path)}${escapeHtml(pdfNote)}</span>
                    <span class="doc-file-badge">${escapeHtml(label)}</span>
                    <span class="doc-file-size">${escapeHtml(formatBytes(entry.size))}</span>
                    <span class="doc-file-status is-${st.cls}" data-zip-status="${entry.index}" ${entry.error ? `title="${escapeHtml(entry.error)}"` : ''}>${escapeHtml(st.text)}</span>
                </label>
            `;
        }).join('');

        UI.fileList.hidden = false;
        UI.fileList.innerHTML = `${headerHtml}<div class="doc-file-items">${itemsHtml}</div>`;
    }

    function updateZipRowStatus(entry) {
        if (!UI.fileList) return;
        const statusEl = UI.fileList.querySelector(`[data-zip-status="${entry.index}"]`);
        if (!statusEl) return;
        const statusMap = {
            idle: { text: 'Chờ dịch', cls: 'idle' },
            working: { text: 'Đang dịch...', cls: 'working' },
            done: { text: 'Hoàn tất', cls: 'done' },
            error: { text: 'Lỗi', cls: 'error' },
            skipped: { text: 'Bỏ qua', cls: 'skipped' }
        };
        const st = statusMap[entry.status] || statusMap.idle;
        statusEl.className = `doc-file-status is-${st.cls}`;
        statusEl.textContent = st.text;
        if (entry.error) {
            statusEl.title = entry.error;
        } else {
            statusEl.removeAttribute('title');
        }
    }

    // --- 7. RENDER GIAO DIỆN CHUNG ---
    function renderFileMeta(file, ext, extraText = '') {
        if (!UI.fileMeta) return;
        const typeLabel = TYPE_LABELS[ext] || ext.replace('.', '').toUpperCase() || 'FILE';
        UI.fileMeta.innerHTML = `
            <span class="doc-type-badge">${escapeHtml(typeLabel)}</span>
            <span class="doc-file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
            <span class="doc-file-size">${escapeHtml(formatBytes(file.size))}</span>
            ${extraText ? `<span class="doc-file-extra">${escapeHtml(extraText)}</span>` : ''}
        `;
    }

    function renderTextPreview(title, original, translated, note = '') {
        if (!UI.previewBox) return;
        const origText = truncatePreview(original);
        const dstText = truncatePreview(translated);
        UI.previewBox.hidden = false;
        UI.previewBox.innerHTML = `
            <div class="doc-preview-header">
                <strong>${escapeHtml(title)}</strong>
                ${note ? `<span class="doc-preview-note">${escapeHtml(note)}</span>` : ''}
            </div>
            <div class="doc-preview-grid">
                <div class="doc-preview-col">
                    <div class="doc-preview-label">Bản gốc</div>
                    <pre class="doc-preview-content">${escapeHtml(origText)}</pre>
                </div>
                <div class="doc-preview-col">
                    <div class="doc-preview-label">Bản dịch</div>
                    <pre class="doc-preview-content">${escapeHtml(dstText)}</pre>
                </div>
            </div>
        `;
    }

    function renderPdfPreview(pages) {
        if (!UI.previewBox) return;
        if (!pages || pages.length === 0) {
            UI.previewBox.hidden = true;
            UI.previewBox.innerHTML = '';
            return;
        }

        const total = pages.length;
        const cardsHtml = pages.map((p) => `
            <div class="doc-preview-page">
                <div class="doc-preview-label">Trang ${escapeHtml(p.pageNum)} / ${escapeHtml(total)}</div>
                <div class="doc-preview-grid">
                    <div class="doc-preview-col">
                        <div class="doc-preview-sublabel">Gốc</div>
                        <pre class="doc-preview-content">${escapeHtml(truncatePreview(p.original || '[Không có văn bản]', 2500))}</pre>
                    </div>
                    <div class="doc-preview-col">
                        <div class="doc-preview-sublabel">Đã dịch</div>
                        <pre class="doc-preview-content">${escapeHtml(truncatePreview(p.translated, 2500))}</pre>
                    </div>
                </div>
            </div>
        `).join('');

        UI.previewBox.hidden = false;
        UI.previewBox.innerHTML = `
            <div class="doc-preview-header">
                <strong>Xem trước bản dịch PDF (${escapeHtml(total)} trang)</strong>
                <span class="doc-preview-note">Có thể tải file .txt hoặc nhấn "In / Lưu PDF"</span>
            </div>
            <div class="doc-preview-pages">${cardsHtml}</div>
        `;
    }

    function renderZipPreview(results, skippedErrors) {
        if (!UI.previewBox) return;
        const shown = results.slice(0, ZIP_PREVIEW_MAX_ITEMS);
        const rowsHtml = shown.map((r) => `
            <div class="doc-preview-page">
                <div class="doc-preview-label">${escapeHtml(r.outPath)}</div>
                <pre class="doc-preview-content">${escapeHtml(truncatePreview(r.preview, 700))}</pre>
            </div>
        `).join('');

        const moreCount = results.length - shown.length;
        UI.previewBox.hidden = false;
        UI.previewBox.innerHTML = `
            <div class="doc-preview-header">
                <strong>Kết quả dịch gói ZIP</strong>
                <span class="doc-preview-note">Thành công: ${escapeHtml(results.length)} file${skippedErrors > 0 ? ` • Lỗi: ${escapeHtml(skippedErrors)} file` : ''}</span>
            </div>
            <div class="doc-preview-pages">
                ${rowsHtml || '<div class="doc-file-list-empty">Không có nội dung xem trước.</div>'}
                ${moreCount > 0 ? `<div class="doc-preview-note">...và ${escapeHtml(moreCount)} file khác trong gói ZIP tải về.</div>` : ''}
            </div>
        `;
    }

    function setTranslatingUI(active) {
        state.isTranslating = active;
        if (UI.translateBtn) UI.translateBtn.disabled = active;
        if (UI.cancelBtn) UI.cancelBtn.hidden = !active;
        if (UI.fileList) {
            UI.fileList.querySelectorAll('input[type="checkbox"], button[data-zip-select]').forEach((el) => {
                el.disabled = active;
            });
        }
    }

    function resetWorkspace() {
        if (state.abortController) {
            state.abortController.abort();
            state.abortController = null;
        }
        revokeDownloadUrl();

        state.file = null;
        state.ext = '';
        state.mode = null;
        state.isTranslating = false;
        state.pdfPages = [];
        state.zipInstance = null;
        state.zipEntries = [];
        state.zipSkippedCount = 0;

        if (UI.input) UI.input.value = '';
        if (UI.workspace) UI.workspace.hidden = true;
        if (UI.dropZone) UI.dropZone.hidden = false;
        if (UI.fileMeta) UI.fileMeta.innerHTML = '';
        if (UI.fileList) {
            UI.fileList.hidden = true;
            UI.fileList.innerHTML = '';
        }
        if (UI.previewBox) {
            UI.previewBox.hidden = true;
            UI.previewBox.innerHTML = '';
        }
        if (UI.translateBtn) {
            UI.translateBtn.disabled = false;
            UI.translateBtn.hidden = false;
        }
        if (UI.cancelBtn) UI.cancelBtn.hidden = true;
        if (UI.downloadBtn) UI.downloadBtn.hidden = true;
        if (UI.printPdfBtn) UI.printPdfBtn.hidden = true;
        setProgress(0, '', false);
    }

    // --- 8. NẠP FILE VÀ KHỞI TẠO KHÔNG GIAN LÀM VIỆC ---
    async function handleSelectedFile(file) {
        if (!file) return;

        if (file.size > MAX_FILE_BYTES) {
            notify('File vượt quá giới hạn tối đa 25 MB.', 'error');
            if (UI.input) UI.input.value = '';
            return;
        }

        const ext = getExtension(file.name);
        const isSupported = ext === '.pdf' || ext === '.zip' || TEXT_EXTENSIONS.has(ext);
        if (!isSupported) {
            notify(`Định dạng "${ext || 'không xác định'}" chưa được hỗ trợ. Chỉ nhận PDF, ZIP và file văn bản.`, 'error');
            if (UI.input) UI.input.value = '';
            return;
        }

        // Hủy tác vụ cũ & dọn dẹp URL blob trước đó
        resetWorkspace();

        state.file = file;
        state.ext = ext;

        if (ext === '.pdf') {
            if (typeof window.pdfjsLib === 'undefined') {
                notify('Chưa tải được thư viện PDF.js (CDN). Vui lòng kiểm tra kết nối mạng.', 'error');
                resetWorkspace();
                return;
            }
            if (window.pdfjsLib.GlobalWorkerOptions) {
                window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
            }
            state.mode = 'pdf';
            renderFileMeta(file, ext, 'Sẽ giữ cấu trúc từng trang');
            if (UI.printPdfBtn) UI.printPdfBtn.hidden = true;
            setProgress(0, 'Sẵn sàng trích xuất và dịch PDF.', false);
            UI.dropZone.hidden = true;
            UI.workspace.hidden = false;
            return;
        }

        if (ext === '.zip') {
            let JSZip;
            try {
                JSZip = ensureJsZip();
            } catch (err) {
                notify(err.message, 'error');
                resetWorkspace();
                return;
            }

            state.mode = 'zip';
            UI.dropZone.hidden = true;
            UI.workspace.hidden = false;
            renderFileMeta(file, ext, 'Đang đọc danh sách file...');
            setProgress(15, 'Đang giải nén mục lục file ZIP...', true);
            if (UI.translateBtn) UI.translateBtn.disabled = true;

            try {
                const buffer = await file.arrayBuffer();
                const zip = await JSZip.loadAsync(buffer);
                state.zipInstance = zip;

                const entries = [];
                let skipped = 0;
                let idx = 0;

                zip.forEach((relativePath, zipEntry) => {
                    if (zipEntry.dir) return;
                    if (!isSafeZipPath(relativePath) || isIgnoredZipPath(relativePath)) {
                        skipped += 1;
                        return;
                    }
                    const entryExt = getExtension(relativePath);
                    if (entryExt !== '.pdf' && !TEXT_EXTENSIONS.has(entryExt)) {
                        skipped += 1;
                        return;
                    }
                    const rawSize = (zipEntry._data && typeof zipEntry._data.uncompressedSize === 'number')
                        ? zipEntry._data.uncompressedSize
                        : 0;
                    entries.push({
                        index: idx++,
                        path: relativePath,
                        ext: entryExt,
                        size: rawSize,
                        checked: true,
                        status: 'idle',
                        error: '',
                        zipEntry
                    });
                });

                entries.sort((a, b) => a.path.localeCompare(b.path));
                state.zipEntries = entries;
                state.zipSkippedCount = skipped;

                renderFileMeta(file, ext, `${entries.length} file có thể dịch`);
                renderZipFileList();
                setProgress(0, entries.length > 0
                    ? 'Chọn các file cần dịch rồi nhấn "Dịch Tài Liệu".'
                    : 'Gói ZIP không có file văn bản/PDF hợp lệ để dịch.', false);
                if (UI.translateBtn) UI.translateBtn.disabled = entries.length === 0;
            } catch (err) {
                notify(`Không thể đọc file ZIP: ${err.message || 'File bị hỏng hoặc mã hóa.'}`, 'error');
                resetWorkspace();
            }
            return;
        }

        // File văn bản đơn lẻ — kiểm tra nhanh null byte để loại file nhị phân trá hình
        try {
            const headSlice = await file.slice(0, 4096).arrayBuffer();
            if (isLikelyBinaryBytes(new Uint8Array(headSlice))) {
                notify('File chứa dữ liệu nhị phân không hợp lệ — đã từ chối xử lý.', 'error');
                resetWorkspace();
                return;
            }
        } catch {
            notify('Không thể đọc file đã chọn.', 'error');
            resetWorkspace();
            return;
        }

        state.mode = 'text';
        const extraHint = CODE_COMMENT_ONLY_EXTS.has(ext)
            ? 'Chỉ dịch phần chú thích (comment) để giữ nguyên cú pháp code'
            : ext === '.srt' || ext === '.vtt'
                ? 'Giữ nguyên số thứ tự & mốc thời gian'
                : ext === '.json'
                    ? 'Chỉ dịch giá trị chuỗi, giữ nguyên key & số'
                    : ext === '.csv'
                        ? 'Giữ nguyên dấu phân cách & ô số'
                        : '';
        renderFileMeta(file, ext, extraHint);
        setProgress(0, 'Sẵn sàng dịch tài liệu.', false);
        UI.dropZone.hidden = true;
        UI.workspace.hidden = false;
    }

    // --- 9. THỰC THI DỊCH TÀI LIỆU ---
    async function runTranslation() {
        if (state.isTranslating || !state.file) return;

        const app = getApp();
        if (!app || typeof app.translateSmart !== 'function') {
            notify('Hệ thống dịch chưa sẵn sàng. Vui lòng thử lại.', 'error');
            return;
        }

        const sl = typeof app.getSourceLang === 'function' ? app.getSourceLang() : 'auto';
        const tl = typeof app.getTargetLang === 'function' ? app.getTargetLang() : 'vi';

        if (sl !== 'auto' && sl === tl) {
            notify('Ngôn ngữ nguồn và đích đang giống nhau. Vui lòng chọn 2 ngôn ngữ khác nhau.', 'warning');
            return;
        }

        revokeDownloadUrl();
        if (UI.downloadBtn) UI.downloadBtn.hidden = true;
        if (UI.printPdfBtn) UI.printPdfBtn.hidden = true;
        if (UI.previewBox) {
            UI.previewBox.hidden = true;
            UI.previewBox.innerHTML = '';
        }

        const controller = new AbortController();
        state.abortController = controller;
        const { signal } = controller;

        setTranslatingUI(true);
        setProgress(2, '❄️ Đang chuẩn bị dịch tài liệu...', true);

        try {
            if (state.mode === 'text') {
                const rawText = await state.file.text();
                throwIfAborted(signal);
                if (!rawText.trim()) {
                    throw new Error('File văn bản rỗng, không có nội dung để dịch.');
                }

                const { text: translated, note } = await translateTextByExtension(
                    rawText,
                    state.ext,
                    sl,
                    tl,
                    signal,
                    (frac) => setProgress(5 + frac * 90, `❄️ Đang dịch... ${Math.round(frac * 100)}%`, true)
                );

                const base = getBaseName(state.file.name);
                const outName = `${base}-translated${state.ext}`;
                const blob = new Blob([translated], { type: 'text/plain;charset=utf-8' });
                setDownloadArtifact(blob, outName);
                renderTextPreview(`Xem trước: ${outName}`, rawText, translated, note);
                setProgress(100, `✅ Hoàn tất dịch ${state.file.name}! ${note}`, true);
                if (typeof app.incrementTranslationCount === 'function') {
                    app.incrementTranslationCount();
                }
                notify('Dịch tài liệu hoàn tất!', 'success');
            } else if (state.mode === 'pdf') {
                const buffer = await state.file.arrayBuffer();
                throwIfAborted(signal);

                const pages = await extractAndTranslatePdf(
                    buffer,
                    sl,
                    tl,
                    signal,
                    (pageNum, totalPages, overallFrac) => {
                        setProgress(
                            5 + overallFrac * 90,
                            `❄️ Đang dịch PDF: Trang ${pageNum}/${totalPages} (${Math.round(overallFrac * 100)}%)`,
                            true
                        );
                    }
                );

                state.pdfPages = pages;
                const combinedText = formatPdfPagesAsText(pages);
                const outName = `${getBaseName(state.file.name)}-translated.txt`;
                const blob = new Blob([combinedText], { type: 'text/plain;charset=utf-8' });

                setDownloadArtifact(blob, outName);
                if (UI.printPdfBtn) UI.printPdfBtn.hidden = false;
                renderPdfPreview(pages);
                setProgress(100, `✅ Hoàn tất dịch ${pages.length} trang PDF!`, true);
                if (typeof app.incrementTranslationCount === 'function') {
                    app.incrementTranslationCount();
                }
                notify(`Đã dịch xong ${pages.length} trang PDF!`, 'success');
            } else if (state.mode === 'zip') {
                const JSZip = ensureJsZip();
                const selected = state.zipEntries.filter((e) => e.checked);
                if (selected.length === 0) {
                    setProgress(0, 'Hãy chọn ít nhất 1 file trong gói ZIP để dịch.', false);
                    notify('Bạn chưa chọn file nào trong gói ZIP.', 'warning');
                    return;
                }

                // Reset trạng thái hiển thị trước khi chạy lại
                state.zipEntries.forEach((e) => {
                    e.status = e.checked ? 'idle' : 'skipped';
                    e.error = '';
                    updateZipRowStatus(e);
                });

                const outZip = new JSZip();
                const previewResults = [];
                let successCount = 0;
                let errorCount = 0;

                for (let i = 0; i < selected.length; i++) {
                    throwIfAborted(signal);
                    const entry = selected[i];
                    entry.status = 'working';
                    updateZipRowStatus(entry);

                    const basePct = (i / selected.length) * 90;
                    const stepPct = 90 / selected.length;
                    setProgress(
                        5 + basePct,
                        `❄️ Đang dịch (${i + 1}/${selected.length}): ${entry.path}`,
                        true
                    );

                    try {
                        if (entry.ext === '.pdf') {
                            const pdfBytes = await entry.zipEntry.async('arraybuffer');
                            throwIfAborted(signal);
                            const pages = await extractAndTranslatePdf(
                                pdfBytes,
                                sl,
                                tl,
                                signal,
                                (pageNum, totalPages, frac) => {
                                    setProgress(
                                        5 + basePct + frac * stepPct,
                                        `❄️ (${i + 1}/${selected.length}) ${entry.path} — Trang ${pageNum}/${totalPages}`,
                                        true
                                    );
                                }
                            );
                            const txtOut = formatPdfPagesAsText(pages);
                            const outPath = getZipEntryOutputPath(entry.path, entry.ext);
                            outZip.file(outPath, txtOut);
                            previewResults.push({ outPath, preview: txtOut });
                            entry.status = 'done';
                            successCount += 1;
                        } else {
                            const rawBytes = await entry.zipEntry.async('uint8array');
                            throwIfAborted(signal);
                            if (isLikelyBinaryBytes(rawBytes)) {
                                entry.status = 'skipped';
                                entry.error = 'Phát hiện dữ liệu nhị phân — đã bỏ qua.';
                                updateZipRowStatus(entry);
                                continue;
                            }
                            const rawText = new TextDecoder('utf-8', { fatal: false }).decode(rawBytes);
                            const { text: translated } = await translateTextByExtension(
                                rawText,
                                entry.ext,
                                sl,
                                tl,
                                signal,
                                (frac) => {
                                    setProgress(
                                        5 + basePct + frac * stepPct,
                                        `❄️ (${i + 1}/${selected.length}) ${entry.path} (${Math.round(frac * 100)}%)`,
                                        true
                                    );
                                }
                            );
                            const outPath = getZipEntryOutputPath(entry.path, entry.ext);
                            outZip.file(outPath, translated);
                            previewResults.push({ outPath, preview: translated });
                            entry.status = 'done';
                            successCount += 1;
                        }
                    } catch (err) {
                        if (isAbortError(err)) throw err;
                        entry.status = 'error';
                        entry.error = err.message || 'Lỗi dịch file';
                        errorCount += 1;
                    }
                    updateZipRowStatus(entry);
                }

                if (successCount === 0) {
                    throw new Error('Không thể dịch thành công file nào trong gói ZIP.');
                }

                setProgress(96, '❄️ Đang đóng gói file ZIP đã dịch...', true);
                const zipBlob = await outZip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
                const outName = `${getBaseName(state.file.name)}-translated.zip`;

                setDownloadArtifact(zipBlob, outName);
                renderZipPreview(previewResults, errorCount);
                setProgress(
                    100,
                    `✅ Hoàn tất gói ZIP: ${successCount} file thành công${errorCount > 0 ? `, ${errorCount} file lỗi` : ''}.`,
                    true
                );
                if (typeof app.incrementTranslationCount === 'function') {
                    app.incrementTranslationCount();
                }
                notify(`Đã đóng gói ${outName} (${successCount} file).`, errorCount > 0 ? 'warning' : 'success');
            }
        } catch (err) {
            if (isAbortError(err)) {
                setProgress(0, '⏹️ Đã hủy quá trình dịch tài liệu.', false);
                notify('Đã hủy dịch tài liệu.', 'info');
            } else {
                const msg = err?.message || 'Đã xảy ra lỗi khi dịch tài liệu.';
                setProgress(0, `⚠️ ${msg}`, false);
                notify(msg, 'error');
            }
        } finally {
            state.abortController = null;
            setTranslatingUI(false);
        }
    }

    function triggerDownload() {
        if (!state.downloadUrl || !state.downloadName) {
            notify('Chưa có file đã dịch để tải xuống.', 'warning');
            return;
        }
        const a = document.createElement('a');
        a.href = state.downloadUrl;
        a.download = state.downloadName;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    // --- 10. GẮN SỰ KIỆN DOM ---
    function bindEvents() {
        // Chọn file qua click / bàn phím trên dropzone
        UI.dropZone.addEventListener('click', (e) => {
            if (e.target === UI.input) return;
            UI.input.click();
        });

        UI.dropZone.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                UI.input.click();
            }
        });

        UI.input.addEventListener('change', () => {
            const file = UI.input.files && UI.input.files[0];
            if (file) handleSelectedFile(file);
        });

        // Kéo thả file
        const dragOn = (e) => {
            e.preventDefault();
            e.stopPropagation();
            UI.dropZone.classList.add('dragover');
        };
        const dragOff = (e) => {
            e.preventDefault();
            e.stopPropagation();
            UI.dropZone.classList.remove('dragover');
        };

        ['dragenter', 'dragover'].forEach((evt) => UI.dropZone.addEventListener(evt, dragOn));
        ['dragleave', 'dragend'].forEach((evt) => UI.dropZone.addEventListener(evt, dragOff));
        UI.dropZone.addEventListener('drop', (e) => {
            dragOff(e);
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) handleSelectedFile(file);
        });

        // Các nút điều khiển workspace
        if (UI.removeBtn) {
            UI.removeBtn.addEventListener('click', () => {
                resetWorkspace();
            });
        }

        if (UI.translateBtn) {
            UI.translateBtn.addEventListener('click', runTranslation);
        }

        if (UI.cancelBtn) {
            UI.cancelBtn.addEventListener('click', () => {
                if (state.abortController) {
                    state.abortController.abort();
                }
            });
        }

        if (UI.downloadBtn) {
            UI.downloadBtn.addEventListener('click', triggerDownload);
        }

        if (UI.printPdfBtn) {
            UI.printPdfBtn.addEventListener('click', () => {
                if (state.file && state.pdfPages.length > 0) {
                    openPrintablePdfWindow(state.file.name, state.pdfPages);
                }
            });
        }

        // Delegation cho danh sách checkbox trong ZIP
        if (UI.fileList) {
            UI.fileList.addEventListener('change', (e) => {
                const cb = e.target.closest('.doc-file-checkbox');
                if (!cb) return;
                const idx = Number(cb.dataset.zipIdx);
                const entry = state.zipEntries.find((item) => item.index === idx);
                if (entry) entry.checked = cb.checked;
            });

            UI.fileList.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-zip-select]');
                if (!btn || state.isTranslating) return;
                const selectAll = btn.dataset.zipSelect === 'all';
                state.zipEntries.forEach((entry) => {
                    entry.checked = selectAll;
                });
                UI.fileList.querySelectorAll('.doc-file-checkbox').forEach((cb) => {
                    cb.checked = selectAll;
                });
            });
        }
    }

    function init() {
        if (initialized) return;

        UI = {
            dropZone: document.getElementById('docDropZone'),
            input: document.getElementById('docInput'),
            workspace: document.getElementById('docWorkspace'),
            fileMeta: document.getElementById('docFileMeta'),
            removeBtn: document.getElementById('removeDocBtn'),
            fileList: document.getElementById('docFileList'),
            translateBtn: document.getElementById('translateDocBtn'),
            cancelBtn: document.getElementById('cancelDocBtn'),
            downloadBtn: document.getElementById('docDownloadBtn'),
            printPdfBtn: document.getElementById('docPrintPdfBtn'),
            progress: document.getElementById('docProgress'),
            progressBar: document.getElementById('docProgressBar'),
            status: document.getElementById('docStatus'),
            previewBox: document.getElementById('docPreviewBox')
        };

        if (!UI.dropZone || !UI.input || !UI.workspace) {
            return;
        }

        initialized = true;
        bindEvents();
    }

    window.ShenheDocTranslator = { init };
})();
