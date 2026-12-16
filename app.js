'use strict';

/* ==========================================================================
   Smart Storage Manager
   Everything in this file runs in the browser. Files are read locally and
   never sent anywhere.
   ========================================================================== */

/* --------------------------------------------------------------------------
   Constants and small helpers
   -------------------------------------------------------------------------- */

const SIMILARITY_THRESHOLD = 0.9; // dHash match of 90% or more
const CATEGORY_ORDER = [
  'Images', 'PDFs', 'Documents', 'Videos',
  'Audio', 'Archives', 'Code', 'Other'
];

const CATEGORY_META = {
  Images:    { slug: 'images',    cssVar: '--cat-images' },
  PDFs:      { slug: 'pdfs',      cssVar: '--cat-pdfs' },
  Documents: { slug: 'documents', cssVar: '--cat-documents' },
  Videos:    { slug: 'videos',    cssVar: '--cat-videos' },
  Audio:     { slug: 'audio',     cssVar: '--cat-audio' },
  Archives:  { slug: 'archives',  cssVar: '--cat-archives' },
  Code:      { slug: 'code',      cssVar: '--cat-code' },
  Other:     { slug: 'other',     cssVar: '--cat-other' }
};

// Extension -> category lookup. Unknown extensions fall back to MIME type.
const EXTENSION_CATEGORIES = new Map();
function addExtensions(category, extensions) {
  for (const ext of extensions) EXTENSION_CATEGORIES.set(ext, category);
}
addExtensions('Images', ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff', 'ico']);
addExtensions('PDFs', ['pdf']);
addExtensions('Documents', ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'markdown', 'csv', 'tsv', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp', 'epub', 'pages', 'numbers', 'key']);
addExtensions('Videos', ['mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'flv', 'mpg', 'mpeg', '3gp']);
addExtensions('Audio', ['mp3', 'wav', 'flac', 'ogg', 'oga', 'm4a', 'aac', 'wma', 'opus', 'aiff']);
addExtensions('Archives', ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'cab', 'iso', 'dmg']);
addExtensions('Code', ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'json', 'xml', 'yaml', 'yml', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'ps1', 'sql', 'swift', 'kt', 'kts', 'lua', 'pl', 'r', 'dart', 'vue', 'svelte', 'astro', 'toml', 'ini', 'cfg']);

const state = {
  files: [],
  groups: [],
  selected: new Set(),
  scanDone: false,
  busy: false,
  scanLabel: '',
  lastManualList: []
};

let nextFileId = 1;
let progressHideTimer = null;
let toastTimer = null;

const els = {
  pickFolderBtn: document.getElementById('pickFolderBtn'),
  sampleBtn: document.getElementById('sampleBtn'),
  folderInput: document.getElementById('folderInput'),
  browserHint: document.getElementById('browserHint'),
  progressPanel: document.getElementById('progressPanel'),
  progressLabel: document.getElementById('progressLabel'),
  progressPercent: document.getElementById('progressPercent'),
  progressFill: document.getElementById('progressFill'),
  themeToggle: document.getElementById('themeToggle'),

  analysisSection: document.getElementById('analysisSection'),
  scanLabel: document.getElementById('scanLabel'),
  stats: document.getElementById('stats'),
  categoryBar: document.getElementById('categoryBar'),
  categoryLegend: document.getElementById('categoryLegend'),
  fileCountLabel: document.getElementById('fileCountLabel'),
  fileTableBody: document.getElementById('fileTableBody'),

  duplicatesSection: document.getElementById('duplicatesSection'),
  selectionSummary: document.getElementById('selectionSummary'),
  reviewBtn: document.getElementById('reviewBtn'),
  groups: document.getElementById('groups'),
  noGroups: document.getElementById('noGroups'),

  emptySection: document.getElementById('emptySection'),

  confirmDialog: document.getElementById('confirmDialog'),
  confirmTitle: document.getElementById('confirmTitle'),
  confirmIntro: document.getElementById('confirmIntro'),
  confirmWarning: document.getElementById('confirmWarning'),
  confirmList: document.getElementById('confirmList'),
  confirmAck: document.getElementById('confirmAck'),
  confirmAckText: document.getElementById('confirmAckText'),
  confirmDeleteBtn: document.getElementById('confirmDeleteBtn'),
  cancelDeleteBtn: document.getElementById('cancelDeleteBtn'),
  closeDialogBtn: document.getElementById('closeDialogBtn'),

  toast: document.getElementById('toast')
};

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  const digits = index === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[index]}`;
}

function formatDate(timestamp) {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}

function joinNatural(items) {
  if (!items.length) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function splitPath(path) {
  const index = path.lastIndexOf('/');
  return index === -1
    ? { directory: '', name: path }
    : { directory: path.slice(0, index), name: path.slice(index + 1) };
}

function extensionOf(name) {
  const index = name.lastIndexOf('.');
  return index > -1 ? name.slice(index + 1).toUpperCase() : 'FILE';
}

function categorySlug(category) {
  return (CATEGORY_META[category] || CATEGORY_META.Other).slug;
}

function iconFor(file) {
  switch (file.category) {
    case 'Documents': return '📄';
    case 'Videos': return '🎬';
    case 'Audio': return '🎵';
    case 'Archives': return '🗜️';
    case 'Code': return '⌨️';
    case 'PDFs': return '📕';
    default: return '📦';
  }
}

function sumSize(files) {
  return files.reduce((total, file) => total + file.size, 0);
}

/* --------------------------------------------------------------------------
   Theme
   -------------------------------------------------------------------------- */

function activeTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function updateThemeButton() {
  const isDark = activeTheme() === 'dark';
  els.themeToggle.textContent = isDark ? '☀️' : '🌙';
  els.themeToggle.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
  els.themeToggle.title = isDark ? 'Switch to light mode' : 'Switch to dark mode';
}

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('ssm-theme'); } catch (_) { /* ignore */ }

  if (!saved) {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = prefersDark ? 'dark' : 'light';
  }
  updateThemeButton();

  // Follow the OS only until the user makes an explicit choice.
  if (!saved && window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', (event) => {
        let hasSaved = false;
        try { hasSaved = Boolean(localStorage.getItem('ssm-theme')); } catch (_) { /* ignore */ }
        if (hasSaved) return;
        document.documentElement.dataset.theme = event.matches ? 'dark' : 'light';
        updateThemeButton();
      });
    }
  }
}

function toggleTheme() {
  const next = activeTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('ssm-theme', next); } catch (_) { /* ignore */ }
  updateThemeButton();
}

/* --------------------------------------------------------------------------
   Progress, busy state, toasts
   -------------------------------------------------------------------------- */

function showProgress(label, percent) {
  clearTimeout(progressHideTimer);
  els.progressPanel.hidden = false;
  setProgress(label, percent);
}

function setProgress(label, percent) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  els.progressLabel.textContent = label;
  els.progressPercent.textContent = `${clamped}%`;
  els.progressFill.style.width = `${clamped}%`;
}

function finishProgress() {
  setProgress('Done', 100);
  clearTimeout(progressHideTimer);
  progressHideTimer = setTimeout(() => {
    if (!state.busy) els.progressPanel.hidden = true;
  }, 800);
}

function setBusy(busy) {
  state.busy = busy;
  els.pickFolderBtn.disabled = busy;
  els.sampleBtn.disabled = busy;
  els.folderInput.disabled = busy;
  if (busy) {
    els.reviewBtn.disabled = true;
  } else {
    updateSelectionUI();
  }
}

function showToast(message) {
  const canDownload = state.lastManualList.length > 0;
  els.toast.innerHTML =
    `<span>${escapeHtml(message)}</span>` +
    (canDownload ? ' <button id="toastDownload" class="toast-btn" type="button">Download delete list</button>' : '');
  els.toast.classList.add('show');

  if (canDownload) {
    const downloadButton = document.getElementById('toastDownload');
    if (downloadButton) {
      downloadButton.addEventListener('click', () => downloadFilesToDelete(state.lastManualList));
    }
  }

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 9000);
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function downloadFilesToDelete(files) {
  const lines = [
    'Smart Storage Manager - files to delete',
    `Generated: ${new Date().toLocaleString()}`,
    '',
    'The browser could not delete these files automatically.',
    'Please remove them manually:',
    '',
    ...files.map((file) => file.path),
    ''
  ];
  downloadText('files-to-delete.txt', lines.join('\n'));
}

/* --------------------------------------------------------------------------
   Scanning
   -------------------------------------------------------------------------- */

function updateBrowserHint() {
  const hasFileSystemAccess = 'showDirectoryPicker' in window;
  els.browserHint.textContent = hasFileSystemAccess
    ? 'This browser can delete files directly after you confirm. Every file is previewed first.'
    : 'This browser uses the standard folder picker. After confirmation, files are removed from this list and a files-to-delete.txt is downloaded for manual cleanup.';
}

async function pickFolder() {
  if (state.busy) return;

  if (!('showDirectoryPicker' in window)) {
    els.folderInput.click();
    return;
  }

  let directoryHandle;
  try {
    // Read permission first. Write permission is requested only when deleting.
    directoryHandle = await window.showDirectoryPicker({ id: 'ssm-folder', mode: 'read' });
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    console.error(error);
    showToast('Could not open that folder. Try again, or use the sample folder.');
    return;
  }

  setBusy(true);
  showProgress(`Scanning ${directoryHandle.name}…`, 2);

  try {
    const records = [];
    await walkDirectory(directoryHandle, '', records, directoryHandle, (count) => {
      setProgress(`Scanning… ${count} files found`, Math.min(30, 2 + count / 20));
    });

    if (!records.length) {
      await startAnalysis([], directoryHandle.name);
    } else {
      await startAnalysis(records, directoryHandle.name);
    }
  } catch (error) {
    console.error(error);
    showToast('Scanning stopped: ' + (error.message || 'unknown error'));
  } finally {
    setBusy(false);
  }
}

async function walkDirectory(directoryHandle, prefix, records, rootHandle, onProgress) {
  for await (const entry of directoryHandle.values()) {
    const path = prefix + entry.name;

    if (entry.kind === 'file') {
      try {
        const file = await entry.getFile();
        records.push({
          file,
          path,
          parentHandle: directoryHandle,
          rootHandle
        });
        if (onProgress && records.length % 25 === 0) onProgress(records.length);
      } catch (error) {
        console.warn('Skipping unreadable file:', path, error);
      }
    } else if (entry.kind === 'directory') {
      await walkDirectory(entry, path + '/', records, rootHandle, onProgress);
    }
  }
}

function onFallbackFolderChosen() {
  const list = els.folderInput.files;
  if (!list || !list.length) return;

  const records = Array.from(list).map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
    parentHandle: null,
    rootHandle: null
  }));

  const firstPath = records[0].path;
  const label = firstPath.includes('/') ? firstPath.split('/')[0] : 'Selected folder';
  els.folderInput.value = '';

  startAnalysis(records, label).catch((error) => {
    console.error(error);
    showToast('Could not analyze that folder.');
    setBusy(false);
  });
}

async function loadSampleFolder() {
  if (state.busy) return;

  setBusy(true);
  showProgress('Creating sample photos and PDFs…', 4);
  try {
    await nextFrame();
    const records = await createSampleFolder();
    setBusy(false);
    await startAnalysis(records, 'Sample folder');
  } catch (error) {
    console.error(error);
    setBusy(false);
    finishProgress();
    showToast('Could not create the sample folder.');
  }
}

/* --------------------------------------------------------------------------
   Analysis
   -------------------------------------------------------------------------- */

function categorize(file) {
  const name = file.name || '';
  const dot = name.lastIndexOf('.');
  const extension = dot > -1 ? name.slice(dot + 1).toLowerCase() : '';

  if (extension && EXTENSION_CATEGORIES.has(extension)) {
    return EXTENSION_CATEGORIES.get(extension);
  }

  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'Images';
  if (mime === 'application/pdf') return 'PDFs';
  if (mime.startsWith('video/')) return 'Videos';
  if (mime.startsWith('audio/')) return 'Audio';
  if (mime.includes('zip') || mime.includes('compressed') || mime.includes('tar')) return 'Archives';
  if (mime.includes('json') || mime.includes('javascript') || mime.includes('xml')) return 'Code';
  if (mime.startsWith('text/')) return 'Documents';
  return 'Other';
}

async function startAnalysis(rawRecords, label) {
  // Release preview URLs from the previous scan.
  cleanupPreviews(state.files);

  state.files = rawRecords.map((record) => {
    const file = record.file;
    return {
      id: `file-${nextFileId++}`,
      file,
      name: file.name,
      path: record.path || file.name,
      parentHandle: record.parentHandle || null,
      rootHandle: record.rootHandle || null,
      category: categorize(file),
      size: file.size,
      lastModified: file.lastModified || Date.now(),
      hash: null,
      dHash: null,
      width: null,
      height: null,
      previewUrl: null
    };
  });

  state.scanLabel = label || 'Selected folder';
  state.scanDone = false;
  state.selected.clear();
  state.groups = [];
  state.lastManualList = [];
  els.toast.classList.remove('show');
  renderResults();

  if (!state.files.length) {
    state.scanDone = true;
    setBusy(false);
    renderResults();
    showToast('No files were found in that folder.');
    return;
  }

  setBusy(true);
  showProgress(`Preparing ${state.files.length} files…`, 2);
  await nextFrame();

  try {
    await analyzeFiles();
  } catch (error) {
    console.error(error);
    showToast('Analysis hit a problem: ' + (error.message || 'unknown error'));
  } finally {
    state.scanDone = true;
    setBusy(false);
    renderResults();
    finishProgress();

    const target = state.files.length ? els.analysisSection : els.emptySection;
    setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }
}

async function analyzeFiles() {
  const files = state.files;
  const total = files.length;

  for (let index = 0; index < total; index++) {
    const record = files[index];
    setProgress(`Reading ${index + 1} of ${total}: ${record.name}`, 3 + (index / total) * 88);

    // Image dimensions and a 9x8 grayscale dHash for perceptual matching.
    if (record.category === 'Images') {
      try {
        const imageMeta = await getImageMeta(record.file);
        record.width = imageMeta.width;
        record.height = imageMeta.height;
        record.dHash = imageMeta.dHash;
      } catch (error) {
        console.warn('Could not read image details:', record.path, error);
      }
    }

    // Full SHA-256 digest for exact duplicate detection.
    try {
      record.hash = await sha256(record.file);
    } catch (error) {
      console.warn('Could not hash file:', record.path, error);
    }

    setProgress(`Analyzed ${index + 1} of ${total}`, 3 + ((index + 1) / total) * 88);
    if (index % 3 === 0) await nextFrame();
  }

  setProgress('Comparing copies and versions…', 94);
  await nextFrame();
  state.groups = buildGroups();
  initializeSelection();
  setProgress('Preparing previews…', 98);
  await nextFrame();
}

async function sha256(file) {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function getImageMeta(file) {
  // Fast path: decode directly to an ImageBitmap.
  if ('createImageBitmap' in window) {
    try {
      const bitmap = await createImageBitmap(file);
      const meta = hashBitmap(bitmap, bitmap.width, bitmap.height);
      if (typeof bitmap.close === 'function') bitmap.close();
      return meta;
    } catch (_) {
      // Some formats (for example SVG in older browsers) need the <img> path.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('Could not decode image'));
      image.src = url;
    });
    return hashBitmap(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function hashBitmap(source, width, height) {
  if (!width || !height) throw new Error('Image has no dimensions');

  // The perceptual hash is a 9x8 grayscale thumbnail: 8 rows x 8 comparisons.
  const canvas = document.createElement('canvas');
  canvas.width = 9;
  canvas.height = 8;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, 9, 8);
  context.drawImage(source, 0, 0, 9, 8);

  const pixels = context.getImageData(0, 0, 9, 8).data;
  const gray = new Float32Array(9 * 8);
  for (let pixel = 0, offset = 0; pixel < pixels.length; pixel += 4, offset++) {
    gray[offset] = pixels[pixel] * 0.299 + pixels[pixel + 1] * 0.587 + pixels[pixel + 2] * 0.114;
  }

  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
    }
  }

  return { width, height, dHash: bits };
}

function dHashSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let differences = 0;
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) differences++;
  }
  return 1 - differences / a.length;
}

/* --------------------------------------------------------------------------
   Grouping
   -------------------------------------------------------------------------- */

function createUnionFind(ids) {
  const parent = new Map(ids.map((id) => [id, id]));
  const rank = new Map(ids.map((id) => [id, 0]));

  function find(id) {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(id) !== root) {
      const next = parent.get(id);
      parent.set(id, root);
      id = next;
    }
    return root;
  }

  function union(a, b) {
    let rootA = find(a);
    let rootB = find(b);
    if (rootA === rootB) return;
    if (rank.get(rootA) < rank.get(rootB)) {
      [rootA, rootB] = [rootB, rootA];
    }
    parent.set(rootB, rootA);
    if (rank.get(rootA) === rank.get(rootB)) {
      rank.set(rootA, rank.get(rootA) + 1);
    }
  }

  return { find, union };
}

function buildGroups() {
  const files = state.files.filter((file) => file.hash);
  if (files.length < 2) return [];

  const unionFind = createUnionFind(files.map((file) => file.id));

  // 1. Exact duplicates: identical SHA-256 digest.
  const byHash = new Map();
  for (const file of files) {
    if (!byHash.has(file.hash)) byHash.set(file.hash, []);
    byHash.get(file.hash).push(file);
  }
  for (const identical of byHash.values()) {
    for (let index = 1; index < identical.length; index++) {
      unionFind.union(identical[0].id, identical[index].id);
    }
  }

  // 2. Similar photos: dHash similarity of 90% or more.
  const images = files.filter((file) => file.category === 'Images' && file.dHash);
  for (let i = 0; i < images.length; i++) {
    for (let j = i + 1; j < images.length; j++) {
      if (dHashSimilarity(images[i].dHash, images[j].dHash) >= SIMILARITY_THRESHOLD) {
        unionFind.union(images[i].id, images[j].id);
      }
    }
  }

  // 3. PDFs: exact hash already links copies; also link likely versions
  //    with a similar base filename and a similar file size.
  const pdfs = files.filter((file) => file.category === 'PDFs');
  for (let i = 0; i < pdfs.length; i++) {
    for (let j = i + 1; j < pdfs.length; j++) {
      if (likelyPdfVersions(pdfs[i], pdfs[j])) {
        unionFind.union(pdfs[i].id, pdfs[j].id);
      }
    }
  }

  // Collect connected components.
  const components = new Map();
  for (const file of files) {
    const root = unionFind.find(file.id);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(file);
  }

  const groups = [];
  for (const component of components.values()) {
    if (component.length < 2) continue;
    groups.push(makeGroup(component));
  }

  return groups.sort((a, b) => b.reclaim - a.reclaim);
}

function normalizeDocumentName(name) {
  return name
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/\(\s*\d+\s*\)/g, ' ')
    .replace(/\b(copy|backup|old|new|final|latest|draft|revised|version|v\d+|rev\d+)\b/g, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function textSimilarity(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;

  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

function likelyPdfVersions(a, b) {
  if (a.category !== 'PDFs' || b.category !== 'PDFs') return false;
  if (a.hash && a.hash === b.hash) return true;

  const nameA = normalizeDocumentName(a.name);
  const nameB = normalizeDocumentName(b.name);
  if (nameA.length < 3 || nameB.length < 3) return false;
  if (textSimilarity(nameA, nameB) < 0.7) return false;

  const largest = Math.max(a.size, b.size, 1);
  const sizeDifference = Math.abs(a.size - b.size) / largest;
  return sizeDifference <= 0.3;
}

function pickBest(files) {
  return [...files].sort((a, b) => {
    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    if (areaB !== areaA) return areaB - areaA;
    if (b.size !== a.size) return b.size - a.size;
    return b.lastModified - a.lastModified;
  })[0];
}

function groupTypeInfo(files) {
  const allSameHash = files.every((file) => file.hash && file.hash === files[0].hash);

  if (allSameHash) {
    return {
      type: 'exact',
      label: 'Exact duplicates',
      note: 'Byte-for-byte identical files (SHA-256 match).'
    };
  }
  if (files.every((file) => file.category === 'PDFs')) {
    return {
      type: 'pdf',
      label: 'PDF copies & versions',
      note: 'Identical copies or likely versions of the same document (similar filename and size).'
    };
  }
  if (files.every((file) => file.category === 'Images')) {
    return {
      type: 'similar',
      label: 'Similar photos',
      note: 'Visually similar photos (dHash match of at least 90%).'
    };
  }
  return {
    type: 'related',
    label: 'Related copies',
    note: 'Files linked by content or metadata.'
  };
}

function makeGroup(files) {
  const best = pickBest(files);
  const typeInfo = groupTypeInfo(files);
  const reclaim = files.reduce((total, file) => total + (file.id === best.id ? 0 : file.size), 0);

  return {
    id: `group-${files[0].id}`,
    files,
    best,
    reclaim,
    ...typeInfo
  };
}

function makeBestReason(group) {
  const files = group.files;
  const best = group.best;
  const facts = [];

  if (best.width && best.height) {
    const area = best.width * best.height;
    const largestArea = Math.max(...files.map((file) => (file.width || 0) * (file.height || 0)));
    if (area === largestArea) {
      facts.push(`has the highest resolution (${best.width}×${best.height})`);
    }
  }

  const largestSize = Math.max(...files.map((file) => file.size));
  if (best.size === largestSize) facts.push('is the largest file');

  const newest = Math.max(...files.map((file) => file.lastModified));
  if (best.lastModified === newest) facts.push('is the newest copy');

  if (!facts.length) {
    facts.push('has the best overall balance of resolution, size, and recency');
  }

  const others = files.length - 1;
  return `It ${joinNatural(facts)}, so the other ${others} ${others === 1 ? 'copy is' : 'copies are'} safe to remove.`;
}

function initializeSelection() {
  state.selected.clear();
  for (const group of state.groups) {
    for (const file of group.files) {
      if (file.id !== group.best.id) state.selected.add(file.id);
    }
  }
}

/* --------------------------------------------------------------------------
   Rendering
   -------------------------------------------------------------------------- */

function renderResults() {
  const hasFiles = state.files.length > 0;
  const showResults = state.scanDone && hasFiles;

  els.analysisSection.hidden = !showResults;
  els.duplicatesSection.hidden = !showResults;
  els.emptySection.hidden = !(state.scanDone && !hasFiles);

  if (showResults) {
    renderAnalysis();
    renderGroups();
  }
}

function renderAnalysis() {
  const files = state.files;
  const totalSize = sumSize(files);
  const imageCount = files.filter((file) => file.category === 'Images').length;
  const reclaim = state.groups.reduce((total, group) => total + group.reclaim, 0);
  const extraCopies = state.groups.reduce((total, group) => total + group.files.length - 1, 0);
  const usedCategories = CATEGORY_ORDER.filter((category) =>
    files.some((file) => file.category === category)
  ).length;

  els.scanLabel.textContent =
    `${files.length} file${files.length === 1 ? '' : 's'} in ${state.scanLabel} · ${formatBytes(totalSize)} scanned`;

  els.stats.innerHTML = `
    <div class="stat">
      <span class="stat-label">Files scanned</span>
      <strong>${files.length}</strong>
      <span class="stat-sub">${imageCount} image${imageCount === 1 ? '' : 's'}</span>
    </div>
    <div class="stat">
      <span class="stat-label">Total size</span>
      <strong>${formatBytes(totalSize)}</strong>
      <span class="stat-sub">${usedCategories} categor${usedCategories === 1 ? 'y' : 'ies'}</span>
    </div>
    <div class="stat stat-accent">
      <span class="stat-label">Could be freed</span>
      <strong>${formatBytes(reclaim)}</strong>
      <span class="stat-sub">${extraCopies} extra cop${extraCopies === 1 ? 'y' : 'ies'} found</span>
    </div>
    <div class="stat">
      <span class="stat-label">Match groups</span>
      <strong>${state.groups.length}</strong>
      <span class="stat-sub">${state.groups.length ? 'review before deleting' : 'nothing to review'}</span>
    </div>
  `;

  renderCategoryBreakdown(files, totalSize);

  const sorted = [...files].sort((a, b) => b.size - a.size);
  els.fileCountLabel.textContent = `${sorted.length} file${sorted.length === 1 ? '' : 's'} · largest first`;
  els.fileTableBody.innerHTML = sorted.map(fileRow).join('');
}

function renderCategoryBreakdown(files, totalSize) {
  const totals = new Map(CATEGORY_ORDER.map((category) => [category, { bytes: 0, count: 0 }]));

  for (const file of files) {
    const bucket = totals.get(file.category) || totals.get('Other');
    bucket.bytes += file.size;
    bucket.count++;
  }

  const used = CATEGORY_ORDER.filter((category) => totals.get(category).bytes > 0);

  els.categoryBar.innerHTML = used.map((category) => {
    const bucket = totals.get(category);
    const percent = totalSize ? (bucket.bytes / totalSize) * 100 : 0;
    const meta = CATEGORY_META[category];
    return `<span class="bar-seg" style="width:${percent.toFixed(4)}%;background:var(${meta.cssVar})" title="${escapeHtml(category)}: ${formatBytes(bucket.bytes)} (${percent.toFixed(1)}%)"></span>`;
  }).join('');

  els.categoryBar.setAttribute(
    'aria-label',
    used.map((category) => {
      const bucket = totals.get(category);
      return `${category}: ${formatBytes(bucket.bytes)}`;
    }).join(', ') || 'No files'
  );

  els.categoryLegend.innerHTML = used.map((category) => {
    const bucket = totals.get(category);
    const meta = CATEGORY_META[category];
    return `
      <div class="legend-item">
        <span class="legend-dot" style="background:var(${meta.cssVar})" aria-hidden="true"></span>
        <span class="legend-name">${escapeHtml(category)}</span>
        <span class="legend-value">${formatBytes(bucket.bytes)} · ${bucket.count}</span>
      </div>`;
  }).join('');
}

function fileRow(file) {
  const { directory } = splitPath(file.path);
  const dimensions = file.width && file.height ? `${file.width} × ${file.height}` : '—';

  return `
    <tr>
      <td>
        <span class="file-name" title="${escapeHtml(file.path)}">${escapeHtml(file.name)}</span>
        ${directory ? `<span class="file-dir">${escapeHtml(directory)}</span>` : ''}
      </td>
      <td><span class="cat-badge cat-${categorySlug(file.category)}">${escapeHtml(file.category)}</span></td>
      <td class="num size-cell">${formatBytes(file.size)}</td>
      <td class="date-cell">${formatDate(file.lastModified)}</td>
      <td class="dims-cell">${dimensions}</td>
    </tr>`;
}

function renderGroups() {
  if (!state.groups.length) {
    els.groups.innerHTML = '';
    els.noGroups.hidden = false;
    updateSelectionUI();
    return;
  }

  els.noGroups.hidden = true;
  els.groups.innerHTML = state.groups.map(groupCard).join('');
  updateSelectionUI();
}

function groupCard(group) {
  return `
    <article class="group-card" data-group-id="${group.id}">
      <div class="group-head">
        <div class="group-title">
          <span class="type-badge type-${group.type}">${escapeHtml(group.label)}</span>
          <span class="group-count">${group.files.length} files · ${formatBytes(sumSize(group.files))}</span>
        </div>
        <span class="reclaim-pill">${formatBytes(group.reclaim)} reclaimable</span>
      </div>
      <p class="group-note">${escapeHtml(group.note)}</p>

      <div class="best-pick">
        <span class="star" aria-hidden="true">★</span>
        <div>
          <strong>Best copy: ${escapeHtml(group.best.name)}</strong>
          <p>${escapeHtml(makeBestReason(group))}</p>
        </div>
      </div>

      <div class="preview-grid">
        ${group.files.map((file) => previewCard(file, group)).join('')}
      </div>
    </article>`;
}

function previewCard(file, group) {
  const isBest = file.id === group.best.id;
  const isMarked = state.selected.has(file.id);
  const dimensions = file.width && file.height ? ` · ${file.width}×${file.height}` : '';

  return `
    <label class="preview-card${isBest ? ' is-best' : ''}${isMarked ? ' is-marked' : ''}">
      <input class="preview-check" type="checkbox" data-file-id="${file.id}" ${isMarked ? 'checked' : ''} aria-label="Delete ${escapeHtml(file.name)}">
      ${isBest ? '<span class="keep-pill">Best copy</span>' : ''}
      <div class="thumb">${previewMarkup(file)}</div>
      <div class="card-body">
        <span class="card-name" title="${escapeHtml(file.path)}">${escapeHtml(file.name)}</span>
        <span class="card-meta">${escapeHtml(file.category)} · ${formatBytes(file.size)}${dimensions}</span>
        <span class="card-meta">${formatDate(file.lastModified)}</span>
      </div>
    </label>`;
}

function previewMarkup(file) {
  if (file.category === 'Images') {
    try {
      return `<img src="${escapeHtml(getPreviewUrl(file))}" alt="" loading="lazy">`;
    } catch (_) {
      return `<span class="thumb-icon" aria-hidden="true">🖼️<small>IMG</small></span>`;
    }
  }

  if (file.category === 'PDFs') {
    try {
      return `<object class="pdf-thumb" data="${escapeHtml(getPreviewUrl(file))}" type="application/pdf" aria-label="PDF preview"><span class="thumb-icon" aria-hidden="true">📕<small>PDF</small></span></object>`;
    } catch (_) {
      return `<span class="thumb-icon" aria-hidden="true">📕<small>PDF</small></span>`;
    }
  }

  return `<span class="thumb-icon" aria-hidden="true">${iconFor(file)}<small>${escapeHtml(extensionOf(file.name))}</small></span>`;
}

function getPreviewUrl(file) {
  if (!file.previewUrl) {
    file.previewUrl = URL.createObjectURL(file.file);
  }
  return file.previewUrl;
}

function cleanupPreview(file) {
  if (file.previewUrl) {
    URL.revokeObjectURL(file.previewUrl);
    file.previewUrl = null;
  }
}

function cleanupPreviews(files) {
  for (const file of files) cleanupPreview(file);
}

function updateSelectionUI() {
  const selectedFiles = state.files.filter((file) => state.selected.has(file.id));
  const selectedSize = sumSize(selectedFiles);
  const count = selectedFiles.length;

  els.selectionSummary.textContent = count
    ? `${count} file${count === 1 ? '' : 's'} selected · ${formatBytes(selectedSize)}`
    : 'Nothing selected';
  els.reviewBtn.disabled = state.busy || count === 0;
  els.reviewBtn.textContent = count ? `Review & delete (${count})` : 'Review & delete';
}

/* --------------------------------------------------------------------------
   Selection changes
   -------------------------------------------------------------------------- */

function onGroupCheckboxChange(event) {
  const checkbox = event.target.closest('.preview-check');
  if (!checkbox) return;

  const id = checkbox.dataset.fileId;
  if (!id) return;

  if (checkbox.checked) state.selected.add(id);
  else state.selected.delete(id);

  const card = checkbox.closest('.preview-card');
  if (card) card.classList.toggle('is-marked', checkbox.checked);

  updateSelectionUI();
}

/* --------------------------------------------------------------------------
   Confirmation dialog
   -------------------------------------------------------------------------- */

function confirmItem(file, group) {
  const groupLabel = group ? group.label : 'Selected file';
  const dimensions = file.width && file.height ? ` · ${file.width}×${file.height}` : '';
  const meta = `${groupLabel} · ${formatBytes(file.size)}${dimensions} · ${formatDate(file.lastModified)}`;

  return `
    <div class="confirm-item">
      <div class="confirm-thumb">${previewMarkup(file)}</div>
      <div class="confirm-info">
        <span class="confirm-name" title="${escapeHtml(file.path)}">${escapeHtml(file.name)}</span>
        <span class="confirm-path">${escapeHtml(file.path)}</span>
        <span class="confirm-meta">${escapeHtml(meta)}</span>
      </div>
    </div>`;
}

function openConfirmDialog() {
  if (state.busy) return;

  const selectedFiles = state.files.filter((file) => state.selected.has(file.id));
  if (!selectedFiles.length) return;

  const groupByFile = new Map();
  for (const group of state.groups) {
    for (const file of group.files) groupByFile.set(file.id, group);
  }

  const handleCount = selectedFiles.filter((file) => file.parentHandle).length;
  const manualCount = selectedFiles.length - handleCount;

  els.confirmTitle.textContent =
    `Delete ${selectedFiles.length} ${selectedFiles.length === 1 ? 'file' : 'files'}?`;

  let intro = 'Check the copies below. Nothing is deleted until you confirm.';
  if (manualCount > 0) {
    intro += ' Some of these files came from the fallback picker or the sample folder, so the browser cannot remove them directly — they will be removed from this list and written to files-to-delete.txt.';
  }
  els.confirmIntro.textContent = intro;

  els.confirmList.innerHTML = selectedFiles
    .map((file) => confirmItem(file, groupByFile.get(file.id)))
    .join('');

  const wipedGroups = state.groups.filter((group) =>
    group.files.every((file) => state.selected.has(file.id))
  );

  if (wipedGroups.length) {
    els.confirmWarning.hidden = false;
    els.confirmWarning.textContent =
      `Heads up: you selected every copy in ${wipedGroups.length} ${wipedGroups.length === 1 ? 'group' : 'groups'}. ` +
      (wipedGroups.length === 1 ? 'No copy will be left in that group.' : 'No copy will be left in those groups.');
  } else {
    els.confirmWarning.hidden = true;
    els.confirmWarning.textContent = '';
  }

  els.confirmAck.checked = false;
  els.confirmAckText.textContent = handleCount > 0
    ? 'I understand these files will be permanently deleted.'
    : 'I understand these files will be removed from this list and written to files-to-delete.txt.';

  els.confirmDeleteBtn.disabled = true;
  els.confirmDeleteBtn.textContent = handleCount > 0 ? 'Delete permanently' : 'Remove from list';

  els.confirmDialog.showModal();
  const inner = els.confirmDialog.querySelector('.dialog-inner');
  if (inner) inner.scrollTop = 0;
}

function closeConfirmDialog() {
  if (els.confirmDialog.open) els.confirmDialog.close();
}

async function performDelete() {
  if (state.busy) return;

  const selectedFiles = state.files.filter((file) => state.selected.has(file.id));
  if (!selectedFiles.length) {
    closeConfirmDialog();
    return;
  }

  setBusy(true);
  els.confirmDeleteBtn.disabled = true;
  els.confirmDeleteBtn.textContent = 'Working…';

  let deletedCount = 0;
  const manualFiles = [];

  try {
    // Ask for write access once per picked root. This must happen after a
    // user gesture, which the confirmation button provides.
    const roots = [...new Set(selectedFiles.map((file) => file.rootHandle).filter(Boolean))];
    let permissionGranted = true;

    for (const root of roots) {
      try {
        if (typeof root.queryPermission === 'function') {
          let permission = await root.queryPermission({ mode: 'readwrite' });
          if (permission !== 'granted' && typeof root.requestPermission === 'function') {
            permission = await root.requestPermission({ mode: 'readwrite' });
          }
          if (permission !== 'granted') permissionGranted = false;
        }
      } catch (error) {
        console.warn('Write permission was not granted:', error);
        permissionGranted = false;
      }
    }

    for (const file of selectedFiles) {
      if (permissionGranted && file.parentHandle && typeof file.parentHandle.removeEntry === 'function') {
        try {
          await file.parentHandle.removeEntry(file.name);
          deletedCount++;
          continue;
        } catch (error) {
          console.warn('Could not remove file directly:', file.path, error);
        }
      }
      manualFiles.push(file);
    }

    // Remove every selected file from the in-memory list, even if the browser
    // could not delete the real file. The download list covers those cases.
    const selectedIds = new Set(selectedFiles.map((file) => file.id));
    state.files = state.files.filter((file) => !selectedIds.has(file.id));
    for (const file of selectedFiles) cleanupPreview(file);

    state.groups = buildGroups();
    initializeSelection();
    state.scanDone = true;
    state.lastManualList = manualFiles;

    if (manualFiles.length) downloadFilesToDelete(manualFiles);

    renderResults();
    setBusy(false);
    closeConfirmDialog();

    if (deletedCount && manualFiles.length) {
      showToast(`Deleted ${deletedCount} file${deletedCount === 1 ? '' : 's'}. ${manualFiles.length} could not be removed by the browser; a delete list was downloaded.`);
    } else if (deletedCount) {
      showToast(`Deleted ${deletedCount} file${deletedCount === 1 ? '' : 's'}.`);
    } else {
      showToast(`Removed ${manualFiles.length} file${manualFiles.length === 1 ? '' : 's'} from the list. files-to-delete.txt was downloaded for manual cleanup.`);
    }
  } catch (error) {
    console.error(error);
    setBusy(false);
    els.confirmDeleteBtn.disabled = false;
    els.confirmDeleteBtn.textContent = 'Try again';
    showToast('Deletion could not finish. Nothing else was changed.');
  }
}

/* --------------------------------------------------------------------------
   Sample folder
   -------------------------------------------------------------------------- */

async function createSampleFolder() {
  const records = [];
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;

  function add(blob, path, daysAgo) {
    const name = path.split('/').pop();
    const file = new File([blob], name, {
      type: blob.type || 'application/octet-stream',
      lastModified: now - daysAgo * day
    });
    records.push({ file, path });
  }

  // One photo with an exact byte-for-byte copy, a resized copy, and an
  // edited (brighter) copy. The original is a lossless PNG so the resized
  // JPEG still lands above the 90% dHash similarity threshold.
  const sunset = drawSunset(1200, 800, false);
  const sunsetBlob = await canvasToBlob(sunset, 'image/png');
  add(sunsetBlob, 'Photos/sunset.png', 2);
  add(sunsetBlob, 'Photos/sunset (1).png', 220);
  add(await canvasToBlob(resizeCanvas(sunset, 600, 400), 'image/jpeg', 0.86), 'Photos/sunset-small.jpg', 120);
  add(await canvasToBlob(drawSunset(1200, 800, true), 'image/jpeg', 0.9), 'Photos/sunset-bright.jpg', 60);

  // A second photo with one exact duplicate.
  const mountains = drawMountains(1600, 1000);
  const mountainsBlob = await canvasToBlob(mountains, 'image/jpeg', 0.9);
  add(mountainsBlob, 'Photos/mountains.jpg', 4);
  add(mountainsBlob, 'Photos/mountains-copy.jpg', 300);

  // A distinct photo that should not match the others.
  add(await canvasToBlob(drawCity(900, 1200), 'image/jpeg', 0.9), 'Photos/city-night.jpg', 20);

  // Two identical PDFs plus a revised version with a similar name and size.
  const lease = makePdfBlob('Residential Lease Agreement', [
    'This agreement is made between the landlord and the tenant.',
    'Rent is due on the first day of each month.',
    'The security deposit is equal to one month of rent.',
    'Pets are allowed with written approval.',
    'Either party may end this agreement with 30 days notice.'
  ]);
  add(lease, 'Documents/lease.pdf', 30);
  add(lease, 'Documents/lease (1).pdf', 200);

  const leaseV2 = makePdfBlob('Residential Lease Agreement - Revised', [
    'This revised agreement is made between the landlord and the tenant.',
    'Rent is due on the first day of each month.',
    'The security deposit is equal to one month of rent.',
    'Pets are allowed with written approval.',
    'Either party may end this agreement with 30 days written notice.'
  ]);
  add(leaseV2, 'Documents/lease-v2.pdf', 8);

  add(makePdfBlob('2024 Tax Summary', [
    'Income summary for the 2024 tax year.',
    'Total taxable income: 48,000.',
    'Total tax withheld: 7,200.',
    'Prepared for personal records.'
  ]), 'Documents/tax-2024.pdf', 75);

  // A text duplicate, plus files that fill out the other categories.
  const packingList = new Blob(
    ['Packing list\n- charger\n- passport\n- headphones\n- notebook\n'],
    { type: 'text/plain' }
  );
  add(packingList, 'Notes/packing-list.txt', 12);
  add(packingList, 'Notes/packing-list-copy.txt', 260);

  add(new Blob(
    ["// Tiny demo script\nconst files = [];\nconsole.log('Hello from the sample folder');\n"],
    { type: 'text/javascript' }
  ), 'Code/demo.js', 6);

  add(new Blob(
    ['Sample archive placeholder. In a real folder this would be a zip file.\n'],
    { type: 'application/zip' }
  ), 'Archives/backup.zip', 90);

  add(new Blob(
    ['ID3 placeholder audio file for the storage demo.\n'],
    { type: 'audio/mpeg' }
  ), 'Audio/voice-note.mp3', 40);

  add(new Blob(
    ['Placeholder video file for the storage demo.\n'],
    { type: 'video/mp4' }
  ), 'Videos/clip.mp4', 50);

  return records;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function resizeCanvas(source, width, height) {
  const canvas = makeCanvas(width, height);
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas export failed'));
    }, type, quality);
  });
}

function drawSunset(width, height, bright) {
  const canvas = makeCanvas(width, height);
  const context = canvas.getContext('2d');

  const sky = context.createLinearGradient(0, 0, 0, height * 0.78);
  if (bright) {
    sky.addColorStop(0, '#ffd8a8');
    sky.addColorStop(0.55, '#ffb07a');
    sky.addColorStop(1, '#ffd6b0');
  } else {
    sky.addColorStop(0, '#f28c53');
    sky.addColorStop(0.55, '#d95f5f');
    sky.addColorStop(1, '#7b3f61');
  }
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);

  // Sun and glow
  const glow = context.createRadialGradient(
    width * 0.72, height * 0.32, width * 0.02,
    width * 0.72, height * 0.32, width * 0.2
  );
  glow.addColorStop(0, bright ? 'rgba(255,255,235,0.95)' : 'rgba(255,230,150,0.9)');
  glow.addColorStop(1, 'rgba(255,200,100,0)');
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);

  context.beginPath();
  context.arc(width * 0.72, height * 0.32, width * 0.085, 0, Math.PI * 2);
  context.fillStyle = bright ? '#fff7cc' : '#ffe08a';
  context.fill();

  // Back mountains
  context.beginPath();
  context.moveTo(0, height * 0.68);
  context.lineTo(width * 0.16, height * 0.46);
  context.lineTo(width * 0.33, height * 0.66);
  context.lineTo(width * 0.5, height * 0.42);
  context.lineTo(width * 0.69, height * 0.66);
  context.lineTo(width * 0.86, height * 0.5);
  context.lineTo(width, height * 0.64);
  context.lineTo(width, height);
  context.lineTo(0, height);
  context.closePath();
  context.fillStyle = bright ? '#9c5a74' : '#59374f';
  context.fill();

  // Front hills
  context.beginPath();
  context.moveTo(0, height * 0.78);
  context.quadraticCurveTo(width * 0.28, height * 0.66, width * 0.52, height * 0.79);
  context.quadraticCurveTo(width * 0.78, height * 0.91, width, height * 0.76);
  context.lineTo(width, height);
  context.lineTo(0, height);
  context.closePath();
  context.fillStyle = bright ? '#6b3f58' : '#34253f';
  context.fill();

  // Water reflections
  context.strokeStyle = bright ? 'rgba(255,240,210,0.75)' : 'rgba(255,205,150,0.55)';
  context.lineWidth = Math.max(2, width * 0.004);
  for (let index = 0; index < 7; index++) {
    const y = height * (0.82 + index * 0.022);
    const inset = width * (0.08 + index * 0.035);
    context.beginPath();
    context.moveTo(inset, y);
    context.lineTo(width - inset * 0.7, y);
    context.stroke();
  }

  return canvas;
}

function drawMountains(width, height) {
  const canvas = makeCanvas(width, height);
  const context = canvas.getContext('2d');

  const sky = context.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#0b2a4a');
  sky.addColorStop(0.55, '#2e6f8e');
  sky.addColorStop(1, '#9cc8c4');
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);

  // Moon
  context.beginPath();
  context.arc(width * 0.18, height * 0.18, width * 0.055, 0, Math.PI * 2);
  context.fillStyle = '#f6f3d8';
  context.fill();

  // Far peaks
  context.beginPath();
  context.moveTo(0, height * 0.72);
  context.lineTo(width * 0.2, height * 0.34);
  context.lineTo(width * 0.4, height * 0.68);
  context.lineTo(width * 0.58, height * 0.28);
  context.lineTo(width * 0.78, height * 0.66);
  context.lineTo(width, height * 0.4);
  context.lineTo(width, height);
  context.lineTo(0, height);
  context.closePath();
  context.fillStyle = '#4a6d78';
  context.fill();

  // Snow caps
  context.beginPath();
  context.moveTo(width * 0.2, height * 0.34);
  context.lineTo(width * 0.27, height * 0.5);
  context.lineTo(width * 0.2, height * 0.48);
  context.lineTo(width * 0.14, height * 0.5);
  context.closePath();
  context.fillStyle = '#e8f1ee';
  context.fill();

  context.beginPath();
  context.moveTo(width * 0.58, height * 0.28);
  context.lineTo(width * 0.66, height * 0.48);
  context.lineTo(width * 0.59, height * 0.46);
  context.lineTo(width * 0.52, height * 0.5);
  context.closePath();
  context.fillStyle = '#edf5f0';
  context.fill();

  // Near hills
  context.beginPath();
  context.moveTo(0, height * 0.78);
  context.quadraticCurveTo(width * 0.3, height * 0.6, width * 0.55, height * 0.82);
  context.quadraticCurveTo(width * 0.8, height * 0.98, width, height * 0.76);
  context.lineTo(width, height);
  context.lineTo(0, height);
  context.closePath();
  context.fillStyle = '#244b3b';
  context.fill();

  // Pine trees
  context.fillStyle = '#16362b';
  for (let index = 0; index < 9; index++) {
    const x = width * (0.06 + index * 0.11);
    const baseY = height * (0.87 + (index % 3) * 0.025);
    const treeHeight = height * (0.1 + (index % 4) * 0.02);
    context.beginPath();
    context.moveTo(x, baseY - treeHeight);
    context.lineTo(x - treeHeight * 0.34, baseY);
    context.lineTo(x + treeHeight * 0.34, baseY);
    context.closePath();
    context.fill();
  }

  return canvas;
}

function drawCity(width, height) {
  const canvas = makeCanvas(width, height);
  const context = canvas.getContext('2d');

  const sky = context.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#070b1f');
  sky.addColorStop(0.6, '#17244a');
  sky.addColorStop(1, '#3b2d5c');
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);

  // Stars
  context.fillStyle = '#f8fafc';
  for (let index = 0; index < 60; index++) {
    const x = ((index * 73) % 97) / 97 * width;
    const y = ((index * 37) % 61) / 61 * height * 0.55;
    const size = index % 5 === 0 ? 3 : 1.6;
    context.fillRect(x, y, size, size);
  }

  // Moon
  context.beginPath();
  context.arc(width * 0.78, height * 0.14, width * 0.08, 0, Math.PI * 2);
  context.fillStyle = '#f4e8c1';
  context.fill();

  // Skyline
  const buildings = [
    [0.02, 0.48, 0.13], [0.16, 0.62, 0.1], [0.27, 0.38, 0.15],
    [0.43, 0.56, 0.09], [0.53, 0.3, 0.12], [0.66, 0.52, 0.14],
    [0.81, 0.42, 0.17]
  ];
  for (const [xRatio, topRatio, widthRatio] of buildings) {
    const x = width * xRatio;
    const buildingWidth = width * widthRatio;
    const top = height * topRatio;
    context.fillStyle = '#0c1327';
    context.fillRect(x, top, buildingWidth, height - top);

    // Lit windows
    for (let row = 0; row < 9; row++) {
      for (let column = 0; column < 4; column++) {
        if ((row + column + Math.round(xRatio * 10)) % 3 === 0) continue;
        const windowX = x + buildingWidth * (0.14 + column * 0.2);
        const windowY = top + height * 0.04 + row * height * 0.055;
        if (windowY > height * 0.92) continue;
        context.fillStyle = (row + column) % 4 === 0 ? '#fbbf24' : '#7dd3fc';
        context.fillRect(windowX, windowY, buildingWidth * 0.09, height * 0.018);
      }
    }
  }

  // Street glow
  const street = context.createLinearGradient(0, height * 0.86, 0, height);
  street.addColorStop(0, 'rgba(251,191,36,0.0)');
  street.addColorStop(1, 'rgba(251,191,36,0.35)');
  context.fillStyle = street;
  context.fillRect(0, height * 0.86, width, height * 0.14);

  return canvas;
}

function makePdfBlob(title, lines) {
  const escapePdfText = (text) => String(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

  let content = 'BT\n/F1 22 Tf\n72 730 Td\n';
  content += `(${escapePdfText(title)}) Tj\n`;
  content += '0 -34 Td\n/F1 12 Tf\n';
  for (const line of lines) {
    content += `0 -20 Td\n(${escapePdfText(line)}) Tj\n`;
  }
  content += 'ET\n';

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [];

  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return new Blob([pdf], { type: 'application/pdf' });
}

/* --------------------------------------------------------------------------
   Wire up the page
   -------------------------------------------------------------------------- */

initTheme();
updateBrowserHint();

els.pickFolderBtn.addEventListener('click', pickFolder);
els.sampleBtn.addEventListener('click', loadSampleFolder);
els.folderInput.addEventListener('change', onFallbackFolderChosen);
els.themeToggle.addEventListener('click', toggleTheme);

els.groups.addEventListener('change', onGroupCheckboxChange);
els.reviewBtn.addEventListener('click', openConfirmDialog);

els.confirmAck.addEventListener('change', () => {
  els.confirmDeleteBtn.disabled = !els.confirmAck.checked;
});

els.confirmDeleteBtn.addEventListener('click', performDelete);
els.cancelDeleteBtn.addEventListener('click', closeConfirmDialog);
els.closeDialogBtn.addEventListener('click', closeConfirmDialog);

// Keep the ack checkbox safe if the dialog is dismissed with Escape.
els.confirmDialog.addEventListener('close', () => {
  els.confirmAck.checked = false;
  els.confirmDeleteBtn.disabled = true;
});
