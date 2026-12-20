'use strict';

const el = id => document.getElementById(id);
let enriched = [];
let previousRows = [];
let lastReady;
let isOnline = navigator.onLine;
let importing = false;
let view = 'overview';

function setStatus(message,isError=false) {
  const box=el('statusMsg');
  box.textContent=message;
  box.classList.toggle('error',isError);
  box.hidden=!message;
  if (isError && !enriched.length) box.scrollIntoView({block:'nearest'});
}

async function persist() {
  const saved = await saveAnalysis(enriched);
  el('saveWarning').hidden = saved;
  return saved;
}

function updateOnlineStatus() {
  isOnline=navigator.onLine;
  el('status-indicator').textContent=isOnline ? 'Na mreži' : 'Izvan mreže';
  el('status-indicator').classList.toggle('offline',!isOnline);
  el('offline-warning').hidden=isOnline;
  updateAniListControls();
}

function setTheme(light) {
  document.body.classList.toggle('light',light);
  const label=light ? 'Tamna tema' : 'Svijetla tema';
  el('themeToggle').setAttribute('aria-label',label);
  el('themeToggle').title=label;
  document.querySelector('meta[name=theme-color]').content=light ? '#f3f7f7' : '#090e11';
  if(enriched.length && view==='overview') renderCharts();
}

const dropZone=el('drop-zone');
const fileInput=el('fileInput');
const busy=()=>importing || shadowFetchBusy || matchSearchBusy;
function chooseFile() {
  if(busy()) return;
  fileInput.click();
}
dropZone.onclick=chooseFile;
el('restoreBtn').onclick=chooseFile;
fileInput.onchange=e=>{
  const file=e.target.files?.[0];
  e.target.value='';
  void processFile(file);
};
dropZone.addEventListener('dragover',e=>{e.preventDefault();dropZone.classList.add('highlight')});
dropZone.addEventListener('dragleave',()=>dropZone.classList.remove('highlight'));
dropZone.addEventListener('drop',e=>{
  e.preventDefault();
  dropZone.classList.remove('highlight');
  void processFile(e.dataTransfer.files[0]);
});

// Parse XML, CSV and compressed MAL XML exports.
async function processFile(file){
  if (!file || busy()) return;
  if (matchReviewState) closeMatchReview();
  const maxImportBytes = 25 * 1024 * 1024;
  if (file.size > maxImportBytes) { setStatus('Datoteka je veća od 25 MB.', true); return; }
  const fileName = file.name.toLowerCase();
  const isJson = fileName.endsWith('.json');
  const isGzipXml = fileName.endsWith('.xml.gz');
  const isXml = isGzipXml || fileName.endsWith('.xml');
  if (!isXml && !isJson && !fileName.endsWith('.csv')) {
    setStatus('Odaberi MAL XML, CSV, komprimirani XML (.xml.gz) ili JSON sigurnosnu kopiju.', true);
    return;
  }

  importing=true;
  updateAniListControls();
  setStatus(`Učitavam: ${file.name}...`);
  try {
    let text;
    await lastReady;
    if (isGzipXml) {
      if (!('DecompressionStream' in window)) throw new Error('Ovaj preglednik ne podržava izravno čitanje .xml.gz datoteka. Raspakiraj je i učitaj XML.');
      const decompressed = file.stream().pipeThrough(new DecompressionStream('gzip'));
      const reader = decompressed.getReader();
      const decoder = new TextDecoder();
      const chunks = [];
      let decompressedBytes = 0;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          decompressedBytes += value.byteLength;
          if (decompressedBytes > maxImportBytes) {
            await reader.cancel().catch(() => {});
            throw new Error('Raspakirani XML je veći od 25 MB.');
          }
          chunks.push(decoder.decode(value, {stream: true}));
        }
        chunks.push(decoder.decode());
      } finally {
        reader.releaseLock();
      }
      text = chunks.join('');
    } else {
      text = await file.text();
    }

    if (isJson) {
      const result = validateBackupPayload(JSON.parse(text));
      await go(result.rows,'backup');
      setStatus('Vraćeno iz JSON sigurnosne kopije · ' + titleCount(result.rows.length) + '.' + (result.skipped ? ' Preskočeno zapisa: ' + result.skipped + '.' : ''));
      return;
    }

    if (isXml) {
      await parseXML(text);
      return;
    }

    if (!window.Papa) throw new Error('CSV čitač nije dostupan. Ponovno otvori aplikaciju.');
    const parsed = Papa.parse(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: header => header.replace(/^\uFEFF/, '').trim().toLowerCase()
    });
    const fields = parsed.meta.fields || [];
    if (!fields.some(field => ['series_animedb_id', 'mal_id'].includes(field))) {
      throw new Error('CSV nema stupac series_animedb_id ili mal_id. Izvezi anime listu kao CSV iz MyAnimeList-a.');
    }
    if (!fields.some(field => ['series_title', 'title'].includes(field))) {
      throw new Error('CSV nema stupac series_title ili title. Provjeri MAL CSV format.');
    }
    if (parsed.errors.length && !parsed.data.length) throw new Error('CSV se ne može parsirati: ' + parsed.errors[0].message);
    const candidates = parsed.data.map(normalizeRow);
    const rows = candidates.filter(row => row.mal_id);
    const skipped = candidates.length - rows.length;
    if (!rows.length) throw new Error('CSV ima očekivane stupce, ali nema valjanih MAL ID-jeva. Provjeri izvoz.');
    await go(rows);
    const warnings = [];
    if (skipped) warnings.push('preskočeno nevaljanih redaka: ' + skipped);
    if (parsed.errors.length) warnings.push('upozorenja CSV parsera: ' + parsed.errors.length);
    setStatus('Uvezeno · ' + titleCount(rows.length) + '.' + (warnings.length ? ' Broj upozorenja — ' + warnings.join(' · ') + '.' : ''));
  } catch(err) {
    setStatus(`Greška pri učitavanju: ${err.message || 'nepoznata greška'}`, true);
  } finally {
    importing=false;
    updateAniListControls();
  }
}

async function parseXML(text){
  const xml = new DOMParser().parseFromString(text, 'text/xml');
  if (xml.querySelector('parsererror')) throw new Error('XML datoteka nije ispravna.');
  const entries = Array.from(xml.querySelectorAll('anime'));
  if (!entries.length) throw new Error('XML ne sadrži anime zapise. Provjeri da si izvezao anime listu.');
  const rows = entries.map(a => ({
    title: a.querySelector('series_title')?.textContent?.trim() || 'Unknown',
    mal_id: parseNonNegativeInt(a.querySelector('series_animedb_id')?.textContent || '0') || null,
    score: parseScore(a.querySelector('my_score')?.textContent || '0'),
    status: normalizeStatus(a.querySelector('my_status')?.textContent || ''),
    watched: parseNonNegativeInt(a.querySelector('my_watched_episodes')?.textContent || '0'),
    totalEp: parseNonNegativeInt(a.querySelector('series_episodes')?.textContent || '0'),
    malType: a.querySelector('series_type')?.textContent?.trim() || '',
    malStartDate: a.querySelector('series_start')?.textContent?.trim() || '',
    malEndDate: a.querySelector('series_end')?.textContent?.trim() || '',
    releaseYear: extractYear(a.querySelector('series_start')?.textContent),
    tags: (a.querySelector('my_tags')?.textContent || '').split(',').map(t=>t.trim()).filter(Boolean),
    finishYear: extractYear(a.querySelector('my_finish_date')?.textContent),
    year: extractYear(a.querySelector('my_finish_date')?.textContent, a.querySelector('my_start_date')?.textContent)
  })).filter(a => a.mal_id > 0);
  if (!rows.length) throw new Error('XML nema valjanih MAL anime ID-jeva.');
  await go(rows);
  const skipped = entries.length - rows.length;
  if (skipped) setStatus('Uvezeno · ' + titleCount(rows.length) + '; preskočeno nevaljanih XML zapisa: ' + skipped + '.', true);
}

function parseNonNegativeInt(value){
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) return 0;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function parseScore(value){
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 10 ? parsed : 0;
}

function extractYear(...values){
  for (const value of values) {
    const year = Number.parseInt(String(value ?? '').slice(0, 4), 10);
    if (Number.isInteger(year) && year >= 1000 && year <= 9999) return year;
  }
  return 0;
}

function normalizeRow(row){
  const value = (...keys) => {
    for (const key of keys) {
      const found = row[key.toLowerCase()];
      if (found !== undefined && found !== null && String(found).trim() !== '') return found;
    }
    return '';
  };
  const rawTags = value('my_tags', 'tags');
  const malStartDate = String(value('series_start', 'mal_start_date') || '').trim();
  const malEndDate = String(value('series_end', 'mal_end_date') || '').trim();
  const malType = String(value('series_type', 'mal_type', 'type') || '').trim();
  const finishDate = value('my_finish_date');
  const startDate = value('my_start_date');
  const malId = parseNonNegativeInt(value('series_animedb_id', 'mal_id'));
  return {
    title: String(value('series_title', 'title') || 'Unknown').trim(),
    mal_id: malId > 0 ? malId : null,
    score: parseScore(value('my_score', 'score')),
    status: normalizeStatus(value('my_status', 'status')),
    watched: parseNonNegativeInt(value('my_watched_episodes', 'watched')),
    totalEp: parseNonNegativeInt(value('series_episodes', 'totalep')),
    malType,
    malStartDate,
    malEndDate,
    releaseYear: extractYear(value('releaseyear'), malStartDate),
    tags: String(rawTags).split(',').map(tag => tag.trim()).filter(Boolean),
    finishYear: extractYear(finishDate),
    year: extractYear(value('year'), finishDate, startDate)
  };
}

function normalizeStatus(value){
  const key = String(value ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const statuses = {
    '1': 'Watching', 'watching': 'Watching', 'currently watching': 'Watching',
    '2': 'Completed', 'completed': 'Completed', 'complete': 'Completed',
    '3': 'On-Hold', 'on hold': 'On-Hold',
    '4': 'Dropped', 'dropped': 'Dropped',
    '6': 'Plan to Watch', 'plan to watch': 'Plan to Watch', 'planning to watch': 'Plan to Watch'
  };
  return statuses[key] || 'Unknown';
}

function validateBackupPayload(payload){
  if (!Array.isArray(payload)) throw new Error('JSON sigurnosna kopija mora biti lista anime zapisa.');
  if (!payload.length) throw new Error('JSON sigurnosna kopija je prazna.');
  if (payload.length > 100000) throw new Error('JSON sadrži više od 100.000 zapisa.');
  const rows = payload.filter(item => item && typeof item === 'object' && !Array.isArray(item)).map(item => {
    const malId = parseNonNegativeInt(item.mal_id ?? item.series_animedb_id ?? item.idMal);
    if (!malId) return null;
    const rawTags = item.tags ?? item.my_tags ?? [];
    return {
      ...item, mal_id: malId,
      title: String(item.title ?? item.series_title ?? 'Unknown').trim() || 'Unknown',
      score: parseScore(item.score ?? item.my_score),
      status: normalizeStatus(item.status ?? item.my_status),
      watched: parseNonNegativeInt(item.watched ?? item.my_watched_episodes),
      totalEp: parseNonNegativeInt(item.totalEp ?? item.series_episodes),
      tags: Array.isArray(rawTags) ? rawTags.filter(tag => typeof tag === 'string') : String(rawTags).split(',').map(tag => tag.trim()).filter(Boolean)
    };
  }).filter(Boolean);
  if (!rows.length) throw new Error('JSON nema valjanih MAL ID-jeva. Uvezi JSON izvezen gumbom EXPORT JSON.');
  return {rows, skipped: payload.length - rows.length};
}
function normalizeStoredAnime(item){
  const rawScore = item.aniListAverageScore ?? item.apiScore ?? item.malScore ?? null;
  const score = aniListScore(rawScore);
  const {apiScore, malScore, ...record} = item;
  let apiGenres = Array.isArray(record.apiGenres) ? record.apiGenres.filter(g => typeof g === 'string') : [];
  if (score === null && Array.isArray(record.tags) && apiGenres.join('|') === record.tags.join('|')) apiGenres = [];
  const aniListAverageScore = score;
  const apiTags = Array.isArray(record.apiTags) ? record.apiTags.filter(tag => tag && typeof tag.name === 'string').map(tag => ({
    name: tag.name, rank: Number.isFinite(Number(tag.rank)) ? Number(tag.rank) : 0,
    isMediaSpoiler: tag.isMediaSpoiler === true, isGeneralSpoiler: tag.isGeneralSpoiler === true
  })) : [];
  const aniListId = parseNonNegativeInt(record.aniListId) || null;
  const hasAniListMedia = aniListId !== null || aniListAverageScore !== null || apiGenres.length > 0 || apiTags.length > 0;
  const fetched = record.aniListFetched === true || hasAniListMedia;
  const statuses = ['pending', 'matched', 'not_found', 'error'];
  const aniListMatchStatus = statuses.includes(record.aniListMatchStatus)
    ? record.aniListMatchStatus
    : hasAniListMedia ? 'matched' : fetched ? 'not_found' : 'pending';
  const malId = parseNonNegativeInt(record.mal_id ?? record.idMal);
  return {
    ...record,
    mal_id: malId > 0 ? malId : null,
    title: String(record.title ?? record.series_title ?? 'Nepoznat naslov').trim() || 'Nepoznat naslov',
    status: normalizeStatus(record.status ?? record.my_status),
    year: extractYear(record.year, record.my_finish_date, record.my_start_date),
    finishYear: record.finishYear == null && !('my_finish_date' in record) ? null : extractYear(record.finishYear, record.my_finish_date),
    score: parseScore(record.score),
    watched: parseNonNegativeInt(record.watched),
    totalEp: parseNonNegativeInt(record.totalEp),
    malType: String(record.malType || '').trim(),
    malStartDate: String(record.malStartDate || '').trim(),
    malEndDate: String(record.malEndDate || '').trim(),
    releaseYear: parseNonNegativeInt(record.releaseYear) || parseNonNegativeInt(record.aniListStartDate?.year) || extractYear(record.malStartDate),
    tags: Array.isArray(record.tags) ? record.tags.filter(tag => typeof tag === 'string') : [],
    apiGenres,
    aniListFetched: aniListMatchStatus==='error'||aniListMatchStatus==='pending' ? false : fetched || aniListMatchStatus==='not_found',
    aniListId,
    aniListMatchStatus,
    aniListLastCheckedAt: String(record.aniListLastCheckedAt || ''),
    apiTags,
    aniListFormat: String(record.aniListFormat || ''),
    aniListSeason: String(record.aniListSeason || ''),
    aniListSeasonYear: parseNonNegativeInt(record.aniListSeasonYear),
    aniListStartDate: record.aniListStartDate && typeof record.aniListStartDate === 'object' ? record.aniListStartDate : null,
    aniListEpisodes: parseNonNegativeInt(record.aniListEpisodes),
    aniListDuration: parseNonNegativeInt(record.aniListDuration),
    aniListStatus: String(record.aniListStatus || ''),
    aniListCountry: String(record.aniListCountry || ''),
    aniListSource: String(record.aniListSource || ''),
    aniListAverageScore
  };
}

// main
async function go(loadedData, source='mal') {
  if(!Array.isArray(loadedData) || !loadedData.length) throw new Error('Nema anime zapisa za prikaz.');
  const input = source==='mal' ? mergeAniList(loadedData, previousRows) : loadedData;
  const rows = input.map(normalizeStoredAnime).filter(row=>row.mal_id);
  if (!rows.length) throw new Error('Nema valjanih MAL ID-jeva za prikaz.');
  enriched=rows;
  previousRows=enriched;
  clearSelection();
  clearRecommendations();
  el('landing').hidden=true;
  el('dashboard').hidden=false;
  el('tools').hidden=false;
  el('aniPanel').hidden=true;
  el('aniToggle').setAttribute('aria-expanded','false');
  el('exportPanel').hidden=true;
  el('includeTitles').checked=false;
  el('exportToggle').setAttribute('aria-expanded','false');
  el('saveWarning').hidden=true;
  populateFilters();
  updateAniListControls();
  renderProfile();
  showView('overview');
  void renderRecommendations({fetchFresh:false});
  window.scrollTo(0,0);
  if (source!=='stored') await persist();
  setStatus(source==='stored' ? 'Učitana posljednja spremljena analiza.' : 'Uvezeno · '+titleCount(rows.length)+'.');
}

function download(content,type,filename) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([content],{type}));
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}

el('exportBtn').onclick=()=>{
  download(JSON.stringify(enriched),'application/json','nitro_v11_enriched.json');
  togglePanel('export');
};

el('infoBtn').onclick=()=>{
  const includeTitles=el('includeTitles').checked;
  const rows=getFilteredAnime();
  const stats=summarize(rows);
  const profile=getPersonality(rows);
  const topTitles=rows.filter(a=>a.score>0).sort((a,b)=>b.score-a.score).slice(0,5);
  const escapeHtml = value => { const node = document.createElement('span'); node.textContent = String(value ?? ''); return node.innerHTML; };
  const titles = includeTitles && topTitles.length
    ? '<section><h2>Najviše ocijenjeni</h2><ol>' + topTitles.map(anime => '<li>' + escapeHtml(anime.title) + ' — ' + anime.score + '/10</li>').join('') + '</ol></section>'
    : '<section><h2>Naslovi</h2><p>Nazivi animea nisu uključeni.</p></section>';
  const html = '<!doctype html><html lang="hr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nitro Anime Analytics — infografika</title><style>*{box-sizing:border-box}body{margin:0;padding:clamp(16px,5vw,48px);background:#07110d;color:#e6fff2;font:16px/1.5 system-ui,sans-serif}main{max-width:760px;margin:auto}.hero,section{background:#101c17;border:1px solid #244233;border-radius:18px;padding:clamp(16px,4vw,30px);margin-bottom:14px}.hero h1{color:#00ff88;margin-top:0;font-size:clamp(1.7rem,6vw,2.8rem)}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}.value{font-size:clamp(1.5rem,5vw,2.3rem);font-weight:800;color:#00ff88}.label{color:#a8c2b3}li{margin:.4rem 0}footer{color:#a8c2b3;font-size:.85rem}</style></head><body><main><header class="hero"><h1>Nitro Anime Analytics</h1><p>' + escapeHtml(profile.archetype) + ' — ' + escapeHtml(profile.desc) + '</p><p>Odabir · ' + rows.length + ' od ' + enriched.length + ' naslova ·  ' + new Date().toLocaleDateString('hr-HR') + '</p></header><div class="stats"><section><div class="value">' + stats.completed + '</div><div class="label">Završeno</div></section><section><div class="value">' + (stats.mean==null?'—':decimal(stats.mean)) + '</div><div class="label">Tvoj prosjek</div></section><section><div class="value">' + stats.episodes + '</div><div class="label">Epizoda</div></section><section><div class="value">' + ((stats.estimatedEpisodes?'≈ ':'')+watchTime(stats.minutes)) + '</div><div class="label">Vrijeme gledanja</div></section><section><div class="value">' + stats.tens + '</div><div class="label">Ocjena 10/10</div></section></div>' + titles + '<footer>Generirano lokalno u Nitro Anime Analytics.</footer></main></body></html>';

  download(html,'text/html','nitro_v11_infographic.html');
  togglePanel('export');
};

function togglePanel(name,open=el(name+'Panel').hidden) {
  if (name!=='export' || !open) el('includeTitles').checked=false;
  for (const key of ['ani','export']) {
    const visible=key===name && open;
    el(key+'Panel').hidden=!visible;
    el(key+'Toggle').setAttribute('aria-expanded',String(visible));
  }
}

function showLanding() {
  if (busy()) return;
  closeMatchReview();
  clearRecommendations();
  previousRows=enriched;
  enriched=[];
  destroyCharts();
  el('dashboard').hidden=true;
  el('tools').hidden=true;
  el('landing').hidden=false;
  setStatus('');
  if (location.search) history.replaceState(null,'',location.pathname);
  lastReady=offerLast();
  dropZone.focus({preventScroll:true});
  window.scrollTo(0,0);
}

async function offerLast(){
  const last = await loadAnalysis();
  if (enriched.length) return;
  if (last?.length) previousRows=last.filter(r=>r && typeof r==='object').map(normalizeStoredAnime);
  el('offline-data-prompt').hidden=!last?.length;
  el('resumeCount').textContent=last?.length ? titleCount(last.length) : '';
}

async function resumeLast() {
  if (busy()) return;
  try {
    importing=true;
    updateAniListControls();
    const last=await loadAnalysis();
    if (!last?.length) throw new Error('Nema spremljene analize na ovom uređaju.');
    await go(validateBackupPayload(last).rows,'stored');
  } catch(error) {
    setStatus(error.message,true);
  } finally {
    importing=false;
    updateAniListControls();
  }
}

async function initApp(){
  initializeFilters();
  updateOnlineStatus();
  let theme;
  try { theme=localStorage.getItem('nitro_theme'); } catch {}
  setTheme(theme ? theme==='light' : window.matchMedia('(prefers-color-scheme:light)').matches);
  el('themeToggle').onclick=()=>{
    const light=!document.body.classList.contains('light');
    setTheme(light);
    try { localStorage.setItem('nitro_theme',light?'light':'dark'); } catch {}
  };
  window.addEventListener('online',updateOnlineStatus);
  window.addEventListener('offline',updateOnlineStatus);
  for (const name of ['ani','export']) el(name+'Toggle').onclick=()=>togglePanel(name);
  el('resetBtn').onclick=showLanding;
  el('loadLastAnalysisBtn').onclick=resumeLast;
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape') togglePanel('ani',false);
    if (e.key==='/' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('input,select,textarea,[contenteditable=true]')) {
      e.preventDefault();
      chooseFile();
    }
  });
  if ('serviceWorker' in navigator) {
    const base=new URL('./',window.location.href);
    navigator.serviceWorker.register(new URL('sw.js',base),{scope:base.pathname})
      .catch(()=>{el('cacheWarning').hidden=false});
  }
  const action=new URLSearchParams(location.search).get('action');
  lastReady=offerLast();
  await lastReady;
  if(action==='last' && !enriched.length && !importing) await resumeLast();
}
document.addEventListener('DOMContentLoaded',initApp);
window._nitro={get data(){return enriched},get enriched(){return enriched},renderCharts};
