const translations = {
  en: {
    title: 'FB Social Graph Visualiser',
    subtitle: 'Explore a ranking from your page source locally.',
    step1: 'Go to',
    step2: 'On desktop, press Ctrl+U (⌘+U on Mac) to view source.',
    step3: 'Select all with Ctrl+A, copy with Ctrl+C and paste below.',
    step4: 'With permission, import a friend’s CSV to compare rankings.',
    mobileBanner: 'Use a desktop browser to view page source.',
    sourceInputLabel: 'Facebook page source',
    placeholder: 'Paste Facebook page source here (Ctrl+V)…',
    btnAnalyse: 'Analyse', btnParsing: 'Parsing…', btnClear: 'Clear',
    privacy: 'Analysis runs locally. Opening a profile visits Facebook. Shared images and CSV files contain personal data.',
    explainerTitle: 'What do these numbers mean?',
    scoreDt: 'Score (0–100)',
    scoreDd: 'Feature 16173, scaled across this list. The largest value scores 100 and equal values share a rank. If the feature is missing, inbox order is scored instead.',
    rawDt: 'Raw base',
    rawDd: 'The value of feature 16173 in the source. A dash means the value is missing.',
    activeDt: 'Feature flag',
    activeDd: 'Yes if feature 16174 exceeds half of 16173 plus 0.4. A missing value gives unknown. These features cannot establish friendship or activity.',
    errorParse: 'Could not process this input. ',
    errorEmpty: 'No usable profiles found. Paste the full page source.',
    errorWorker: 'Could not run the local worker. Check your browser’s worker settings.',
    tableTitle: n => `Ranked list · ${n} profiles`,
    statTopLabel: 'First place', tie: 'Tied',
    statActiveLabel: 'Feature flag', statMutualLabel: 'Reciprocal first place',
    unknown: 'Unknown', insufficient: 'Insufficient evidence',
    chartDonut: (y, n, u) => `Feature flag · ${y} yes · ${n} no · ${u} unknown`,
    colRank: 'Rank', colName: 'Name and ID', colRaw: 'Raw base', colScore: 'Score', colActive: 'Flag',
    activeYes: 'Yes', activeNo: 'No',
    graphTitle: 'Top 50 · feature 16173', inboxTitle: 'Top 50 · inbox order only',
    graphHint: 'Select a node to open Facebook · drag to move · scroll to zoom · press / to search',
    graphLegendActive: 'Flag set', graphLegendInact: 'Flag clear', unknownLegend: 'Dashed circle · unknown',
    graphLegendImport: 'Imported links', graphCenter: 'You', graphHoverScore: 'Score',
    searchPlaceholder: 'Search by name or ID…',
    searchCount: n => `${n} result${n === 1 ? '' : 's'}`,
    previous: 'Previous', next: 'Next',
    encoding: 'CSV encoding', btnExport: 'Export my CSV', btnCombined: 'Export all rankings',
    exportNote: 'My CSV contains only my ranking. The combined export includes imported people and relationships outside the graph. Share only with permission.',
    btnImport: 'Import CSV', btnShare: 'Share graph', capturing: 'Capturing…',
    importModalTitle: 'Who exported this list?',
    importModalDesc: 'The file has no contributor ID. Check the ID before choosing.',
    importModalConfirm: 'Confirm', importModalCancel: 'Cancel',
    importModalNoData: 'Analyse your page source before importing.',
    toastCopied: 'Graph copied to the clipboard.', toastSaved: 'Graph download started.',
    toastFailed: 'Could not save the graph.',
    imported: ({ added, skipped, separate }) => `Added ${added}. Skipped ${skipped} rows (duplicates or your own). ${separate} pairs include IDs outside your list.`,
    contributorsLabel: 'Imported from',
    removeContributor: name => `Remove rankings from ${name}`,
    sampleCsvSummary: 'What is the file format?',
    sampleCsvIntro: 'Two example rows from an exported file',
  },
  zh: {
    title: 'FB 社交圖譜視覺化',
    subtitle: '在瀏覽器中查看網頁原始碼裡的排名。',
    step1: '前往',
    step2: '在電腦上按 Ctrl+U（Mac 為 ⌘+U）查看網頁原始碼。',
    step3: '按 Ctrl+A 全選、Ctrl+C 複製，再貼到下方。',
    step4: '徵得朋友同意後，可匯入對方的 CSV 比較排名。',
    mobileBanner: '請使用電腦瀏覽器查看網頁原始碼。',
    sourceInputLabel: 'Facebook 網頁原始碼',
    placeholder: '將 Facebook 網頁原始碼貼到此處（Ctrl+V）…',
    btnAnalyse: '分析', btnParsing: '解析中…', btnClear: '清除',
    privacy: '資料在瀏覽器本機分析。開啟個人檔案會連至 Facebook。分享的圖片與 CSV 含有個人資料。',
    explainerTitle: '這些數字代表什麼？',
    scoreDt: '分數（0–100）',
    scoreDd: '依這份名單的特徵 16173 換算。最高值為 100 分，相同數值並列。缺少此特徵時改用收件匣順序。',
    rawDt: '原始值',
    rawDd: '網頁原始碼中的特徵 16173。破折號代表缺少資料。',
    activeDt: '特徵標記',
    activeDd: '特徵 16174 大於 16173 的一半加 0.4 時標為「是」，資料不足時顯示「未知」。這些數值無法證明友誼或互動情形。',
    errorParse: '無法處理輸入資料。', errorEmpty: '找不到可用的資料，請貼上完整網頁原始碼。',
    errorWorker: '無法執行本機分析，請檢查瀏覽器的背景工作設定。',
    tableTitle: n => `完整排名（${n} 人）`,
    statTopLabel: '排名第一', tie: '並列',
    statActiveLabel: '特徵標記', statMutualLabel: '互為第一名',
    unknown: '未知', insufficient: '資料不足',
    chartDonut: (y, n, u) => `特徵標記 · 是 ${y} · 否 ${n} · 未知 ${u}`,
    colRank: '排名', colName: '姓名與 ID', colRaw: '原始值', colScore: '分數', colActive: '標記',
    activeYes: '是', activeNo: '否',
    graphTitle: '前 50 名 · 特徵 16173', inboxTitle: '前 50 名 · 僅依收件匣順序',
    graphHint: '點擊節點開啟 Facebook · 拖曳移動 · 捲動縮放 · 按 / 鍵搜尋',
    graphLegendActive: '標記為是', graphLegendInact: '標記為否', unknownLegend: '虛線圈 · 未知',
    graphLegendImport: '匯入的連線', graphCenter: '你', graphHoverScore: '分數',
    searchPlaceholder: '搜尋姓名或 ID…', searchCount: n => `${n} 筆結果`,
    previous: '上一頁', next: '下一頁',
    encoding: 'CSV 編碼', btnExport: '匯出我的 CSV', btnCombined: '匯出所有排名',
    exportNote: '我的 CSV 僅包含自己的排名。所有排名包含圖外人物與匯入的關係，請先徵得同意再分享。',
    btnImport: '匯入 CSV', btnShare: '分享圖表', capturing: '擷取中…',
    importModalTitle: '這是誰匯出的名單？',
    importModalDesc: '檔案缺少匯出者 ID。選擇前請確認 ID。',
    importModalConfirm: '確認', importModalCancel: '取消',
    importModalNoData: '請先分析網頁原始碼，再匯入 CSV。',
    toastCopied: '已複製圖表到剪貼簿。', toastSaved: '已開始下載圖表。', toastFailed: '無法儲存圖表。',
    imported: ({ added, skipped, separate }) => `新增 ${added} 筆，略過 ${skipped} 筆重複或自己的資料。${separate} 筆含名單外的 ID。`,
    contributorsLabel: '匯入來源',
    removeContributor: name => `移除來自 ${name} 的排名`,
    sampleCsvSummary: '檔案格式為何？', sampleCsvIntro: '匯出檔案中的兩筆範例',
  },
};

let currentLang = 'zh';

export function t(key, ...args) {
  const value = translations[currentLang][key];
  return typeof value === 'function' ? value(...args) : value;
}

export function flagLabel(flag) {
  return t(flag === null ? 'unknown' : flag ? 'activeYes' : 'activeNo');
}

export function applyLang(lang) {
  currentLang = lang;
  document.documentElement.lang = lang === 'zh' ? 'zh-TW' : 'en';
  document.title = t('title');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
}
