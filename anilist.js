'use strict';
let aniListRequestGapMs = 2200;
let aniListNextRequestAt = 0;

function waitFor(ms){ return new Promise(resolve => setTimeout(resolve, Math.max(0, ms))); }

function getAniListResetAt(response){
  const value = response.headers.get('X-RateLimit-Reset');
  if (!value) return 0;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric > 1000000000 ? numeric * 1000 : Date.now() + numeric * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : 0;
}

function retryDelay(response, attempt){
  const value = response.headers.get('Retry-After');
  let delay = 1000 * (2 ** (attempt - 1));
  if (value) {
    const seconds = Number(value);
    if (Number.isFinite(seconds)) delay = Math.max(0, seconds * 1000);
    else {
      const date = Date.parse(value);
      if (Number.isFinite(date)) delay = Math.max(0, date - Date.now());
    }
  }
  const resetAt = getAniListResetAt(response);
  if (resetAt > Date.now()) delay = Math.max(delay, resetAt - Date.now());
  return Math.min(300000, delay);
}

function scheduleAniListRequest(response){
  const limit = Number(response.headers.get('X-RateLimit-Limit'));
  if (Number.isFinite(limit) && limit > 0) aniListRequestGapMs = Math.max(300, Math.ceil(60000 / limit) + 200);
  const now = Date.now();
  let nextAt = now + aniListRequestGapMs;
  const remaining = Number(response.headers.get('X-RateLimit-Remaining'));
  const resetAt = getAniListResetAt(response);
  if (remaining === 0 && resetAt > now) nextAt = Math.max(nextAt, resetAt);
  if (response.status === 429) nextAt = Math.max(nextAt, now + retryDelay(response, 1));
  aniListNextRequestAt = Math.max(aniListNextRequestAt, nextAt);
}

async function fetchAniListGraphQL(query, variables={}, maxAttempts=3){
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (!navigator.onLine) throw new Error('Offline');
    await waitFor(aniListNextRequestAt - Date.now());
    const controller = new AbortController();
    let timeoutId = null;
    let response;
    try {
      timeoutId = window.setTimeout(() => controller.abort(), 15000);
      response = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
        body: JSON.stringify({query, variables}),
        signal: controller.signal
      });
      scheduleAniListRequest(response);
    } catch (error) {
      if (!navigator.onLine) throw new Error('Offline');
      aniListNextRequestAt = Math.max(aniListNextRequestAt, Date.now() + aniListRequestGapMs);
      lastError = error;
      if (attempt === maxAttempts) throw new Error('AniList zahtjev nije uspio: ' + (error.message || 'mrežna greška'));
      await waitFor(1000 * (2 ** (attempt - 1)));
      continue;
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }

    if (response.status === 429 || response.status >= 500) {
      lastError = new Error('AniList privremeno odbija zahtjev (HTTP ' + response.status + ').');
      if (attempt === maxAttempts) throw lastError;
      await waitFor(retryDelay(response, attempt));
      continue;
    }
    if (!response.ok) throw new Error('AniList je vratio HTTP ' + response.status + '.');

    let payload;
    try {
      payload = await response.json();
    } catch (_) {
      throw new Error('AniList je vratio neispravan JSON odgovor.');
    }
    if (payload.errors?.length) {
      const rateError = payload.errors.some(error => error.status === 429 || /too many requests/i.test(error.message || ''));
      if (rateError && attempt < maxAttempts) {
        lastError = new Error('AniList ograničava broj zahtjeva.');
        await waitFor(retryDelay(response, attempt));
        continue;
      }
      throw new Error(payload.errors.map(error => error.message).join('; '));
    }
    if (!payload.data) throw new Error('AniList odgovor ne sadrži podatke.');
    return payload.data;
  }
  throw lastError || new Error('AniList zahtjev nije uspio.');
}
function aniListMediaFields(){
  return 'id idMal title { romaji english native userPreferred } format season seasonYear startDate { year month day } episodes duration status countryOfOrigin source genres averageScore tags { name rank isMediaSpoiler isGeneralSpoiler }';
}

function applyAniListMedia(item, media){
  item.aniListId = Number.isInteger(media.id) ? media.id : null;
  item.apiGenres = Array.isArray(media.genres) ? media.genres.filter(genre => typeof genre === 'string') : [];
  item.apiTags = Array.isArray(media.tags) ? media.tags.filter(tag => tag && typeof tag.name === 'string').map(tag => ({
    name: tag.name, rank: Number.isFinite(Number(tag.rank)) ? Number(tag.rank) : 0,
    isMediaSpoiler: tag.isMediaSpoiler === true, isGeneralSpoiler: tag.isGeneralSpoiler === true
  })) : [];
  item.aniListAverageScore = Number.isFinite(media.averageScore) ? Number((media.averageScore / 10).toFixed(2)) : null;
  item.aniListFormat = typeof media.format === 'string' ? media.format : '';
  item.aniListSeason = typeof media.season === 'string' ? media.season : '';
  item.aniListSeasonYear = Number.isInteger(media.seasonYear) ? media.seasonYear : 0;
  item.aniListStartDate = media.startDate && typeof media.startDate === 'object' ? media.startDate : null;
  item.releaseYear = Number.isInteger(media.startDate?.year) ? media.startDate.year : item.releaseYear || 0;
  item.aniListEpisodes = Number.isInteger(media.episodes) ? media.episodes : 0;
  item.aniListDuration = Number.isInteger(media.duration) ? media.duration : 0;
  item.aniListStatus = typeof media.status === 'string' ? media.status : '';
  item.aniListCountry = typeof media.countryOfOrigin === 'string' ? media.countryOfOrigin : '';
  item.aniListSource = typeof media.source === 'string' ? media.source : '';
}

async function fetchAnimeBatch(batch){
  const matches = new Map();
  const byAniListId = batch.filter(anime => parseNonNegativeInt(anime.aniListId));
  const byMalId = batch.filter(anime => !parseNonNegativeInt(anime.aniListId) && parseNonNegativeInt(anime.mal_id));
  const fields = aniListMediaFields();

  if (byMalId.length) {
    const ids = byMalId.map(anime => parseNonNegativeInt(anime.mal_id));
    const query = 'query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(idMal_in: $ids, type: ANIME) { ' + fields + ' } } }';
    const data = await fetchAniListGraphQL(query, {ids});
    const byId = new Map(byMalId.map(anime => [Number(anime.mal_id), anime]));
    for (const media of data.Page?.media || []) {
      const item = byId.get(Number(media.idMal));
      if (item) matches.set(item, media);
    }
  }

  if (byAniListId.length) {
    const ids = byAniListId.map(anime => parseNonNegativeInt(anime.aniListId));
    const query = 'query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids, type: ANIME) { ' + fields + ' } } }';
    const data = await fetchAniListGraphQL(query, {ids});
    const byId = new Map(byAniListId.map(anime => [parseNonNegativeInt(anime.aniListId), anime]));
    for (const media of data.Page?.media || []) {
      const item = byId.get(Number(media.id));
      if (item) matches.set(item, media);
    }
  }

  return matches;
}
async function fetchAnimeTitleCandidates(batch){
  const variables = {};
  const definitions = [];
  const queryParts = batch.map((anime, index) => {
    const variable = 'title' + index;
    definitions.push('$' + variable + ': String!');
    variables[variable] = String(anime.title || '').trim();
    return 'search' + index + ': Page(page: 1, perPage: 5) { media(search: $' + variable + ', type: ANIME) { ' + aniListMediaFields() + ' } }';
  });
  return fetchAniListGraphQL('query (' + definitions.join(', ') + ') { ' + queryParts.join('\n') + ' }', variables);
}

let shadowFetchBusy = false;
let matchSearchBusy = false;
let matchReviewState = null;
const ANI_LIST_MISSING_RETRY_MS = 30 * 24 * 60 * 60 * 1000;

function shouldRetryAniListMiss(anime){
  if (anime.aniListMatchStatus !== 'not_found') return false;
  const checkedAt = Date.parse(anime.aniListLastCheckedAt || '');
  return !Number.isFinite(checkedAt) || Date.now() - checkedAt >= ANI_LIST_MISSING_RETRY_MS;
}


let pauseRequested=false;
let paused=false;
let requestingRecommendations=false;

function updateAniListControls(){
  const missing=enriched.filter(a=>a.aniListMatchStatus==='not_found').length;
  const found=enriched.filter(a=>a.aniListMatchStatus==='matched').length;
  const locked=busy() || Boolean(matchReviewState);
  el('aniCount').textContent=found+' / '+enriched.length;
  el('aniSummary').textContent='Povezano '+found+' · Nepovezano '+missing+' · Preostalo '+(enriched.length-found-missing);
  el('shadowBtn').disabled=!isOnline || locked || requestingRecommendations;
  el('shadowBtn').textContent=shadowFetchBusy?'Dohvaćam…':paused?'Nastavi dohvat':'Shadow Fetch';
  el('pauseBtn').hidden=!shadowFetchBusy;
  el('pauseBtn').disabled=pauseRequested;
  el('pauseBtn').textContent=pauseRequested?'Zaustavljam…':'Pauziraj';
  for(const id of ['rescanMissingBtn','matchMissingBtn']){
    el(id).disabled=!isOnline || locked || !missing || requestingRecommendations;
  }
  el('rescanMissingBtn').textContent='Ponovi nepronađene ('+missing+')';
  el('matchMissingBtn').textContent='Ručno poveži ('+missing+')';
  el('recsBtn').disabled=!isOnline || locked || requestingRecommendations;
  for(const id of ['resetBtn','restoreBtn','drop-zone','loadLastAnalysisBtn']) el(id).disabled=busy();
}

async function refreshAfterAniListChange(){
  populateFilters();
  refreshFilteredView();
  renderProfile();
  await persist();
  updateAniListControls();
}

async function runShadowFetch(){
  if (busy() || matchReviewState || requestingRecommendations) return;
  paused=false;
  pauseRequested=false;
  if (!navigator.onLine) {
    setStatus('Shadow Fetch nije dostupan bez mreže.', true);
    return;
  }

  const pending = enriched.filter(anime => anime.mal_id && (!anime.aniListFetched || shouldRetryAniListMiss(anime)));
  if (!pending.length) {
    const found = enriched.filter(anime => anime.aniListMatchStatus === 'matched').length;
    const missing = enriched.filter(anime => anime.aniListMatchStatus === 'not_found').length;
    setStatus('Nema novih ili dospjelih naslova za skeniranje. Povezano: ' + found + '; nije pronađeno: ' + missing + '.');
    updateAniListControls();
    await requestRecommendations();
    return;
  }

  const batchSize = 20;
  let attemptedTitles = 0;
  let foundTitles = 0;
  let missingTitles = 0;
  let failedTitles = 0;
  let firstError = '';
  let interrupted = false;

  shadowFetchBusy = true;

  el('progressWrap').hidden=false;
  el('progressWrap').setAttribute('aria-valuenow','0');
  el('bar').style.width = '0%';
  setStatus('Dohvaćam AniList metapodatke za ' + pending.length + ' naslova...');
  updateAniListControls();

  try {
    for (let i = 0; i < pending.length; i += batchSize) {
      if (pauseRequested || !navigator.onLine) {
        interrupted = true;
        break;
      }
      const batch = pending.slice(i, i + batchSize);
      attemptedTitles += batch.length;
      const batchNumber = Math.floor(i / batchSize) + 1;
      const batchCount = Math.ceil(pending.length / batchSize);
      setStatus('AniList · skupina ' + batchNumber + '/' + batchCount + '...');

      try {
        const results = await fetchAnimeBatch(batch);
        const checkedAt = new Date().toISOString();
        batch.forEach(item => {
          item.aniListFetched = true;
          item.aniListLastCheckedAt = checkedAt;
          const media = results.get(item);
          if (media && Number.isInteger(media.id)) {
            applyAniListMedia(item, media);
            item.aniListFetched = true;
            item.aniListMatchStatus = 'matched';
            foundTitles += 1;
          } else {
            item.aniListMatchStatus = 'not_found';
            missingTitles += 1;
          }
        });
      } catch (error) {
        failedTitles += batch.length;
        if (!firstError) firstError = error.message || String(error);
        const checkedAt = new Date().toISOString();
        batch.forEach(item => {
          item.aniListFetched = false;
          item.aniListMatchStatus = 'error';
          item.aniListLastCheckedAt = checkedAt;
        });
        console.warn('AniList batch nije uspio:', error);
        if (!navigator.onLine || error.message === 'Offline') {
          interrupted = true;
          break;
        }
      }

      const progress = Math.round(attemptedTitles / pending.length * 100);
      el('bar').style.width = progress + '%';
      el('progressWrap').setAttribute('aria-valuenow', String(progress));
      await persist();
    }
  } finally {
    shadowFetchBusy = false;
    paused=interrupted;
    el('progressWrap').hidden=true;
    await refreshAfterAniListChange();
  }

  const unattempted = pending.length - attemptedTitles;
  if (interrupted) {
    setStatus((pauseRequested?'Pauzirano.':'Dohvaćanje je prekinuto.')+' Povezano ' + foundTitles + ', nije pronađeno ' + missingTitles + ', neuspjelo ' + failedTitles + '; neobrađeno ' + unattempted + '.' + (firstError ? ' Detalj: ' + firstError : ''), true);
  } else {
    setStatus('Dohvat završen · povezano ' + foundTitles + ', nije pronađeno ' + missingTitles + ', neuspjelo ' + failedTitles + '. Neuspjeli zahtjevi pokušat će se ponovno pri sljedećem dohvatu.' + (firstError ? ' Detalj: ' + firstError : ''), Boolean(firstError));
    if(foundTitles || !failedTitles) await requestRecommendations();
  }
}

function titleForAniList(media){
  const title = media?.title || {};
  return title.english || title.romaji || title.native || title.userPreferred || 'Anime bez naslova';
}

function closeMatchReview(){
  matchReviewState = null;
  const panel = el('matchReviewPanel');
  if (panel) panel.hidden=true;
  updateAniListControls();
}

function renderMatchReview(){
  if (!matchReviewState) return;
  const {items, index} = matchReviewState;
  const panel = el('matchReviewPanel');
  const progress = el('matchReviewProgress');
  const content = el('matchReviewContent');
  panel.hidden=false;
  content.replaceChildren();
  if (index >= items.length) {
    progress.textContent = 'Pregledano ' + items.length + ' nepovezanih naslova.';
    const close = document.createElement('button');
    close.type = 'button'; close.className = 'btn secondary'; close.textContent = 'Zatvori';
    close.addEventListener('click', closeMatchReview);
    content.append(close);
    // Keep the review active until the user closes this panel.
    updateAniListControls();
    return;
  }

  const entry = items[index];
  const anime = entry.anime;
  progress.textContent = 'Naslov ' + (index + 1) + ' od ' + items.length;
  const heading = document.createElement('h3');
  heading.textContent = (anime.title || 'Nepoznat naslov') + ' (MAL ID ' + anime.mal_id + ')';
  content.append(heading);
  const note = document.createElement('p');
  note.className = 'recommendation-note';
  note.textContent = entry.searchFailed ? 'AniList pretraga nije uspjela za ovaj naslov. Preskoči ga i pokušaj kasnije.' : entry.candidates.length ? 'Odaberi točno podudaranje. Kandidati su prijedlozi po naslovu i zahtijevaju tvoju potvrdu.' : 'AniList nije vratio kandidate za ovaj naslov.';
  content.append(note);

  let select = null;
  if (entry.candidates.length) {
    select = document.createElement('select');
    select.setAttribute('aria-label', 'AniList kandidat za ' + (anime.title || 'naslov'));
    select.add(new Option('Odaberi AniList naslov…', ''));
    entry.candidates.forEach(candidate => {
      const meta = [candidate.format, candidate.seasonYear, Number.isFinite(candidate.averageScore) ? (candidate.averageScore / 10).toFixed(1) + '/10' : '', candidate.idMal ? 'MAL ' + candidate.idMal : 'bez MAL ID-ja'].filter(Boolean).join(' · ');
      select.add(new Option(titleForAniList(candidate) + (meta ? ' — ' + meta : ''), String(candidate.id)));
    });
    content.append(select);
  }

  const actions = document.createElement('div');
  actions.className = 'controls-row';
  const confirm = document.createElement('button');
  confirm.type = 'button'; confirm.className = 'btn'; confirm.textContent = 'Potvrdi podudaranje';
  confirm.disabled = true;
  if (select) select.addEventListener('change', () => { confirm.disabled = !select.value; });
  confirm.addEventListener('click', async () => {
    if (!select?.value) return;
    const candidate = entry.candidates.find(item => String(item.id) === select.value);
    if (!candidate) return;
    const review=matchReviewState;
    for(const button of actions.querySelectorAll('button')) button.disabled=true;
    applyAniListMedia(anime, candidate);
    anime.aniListFetched = true;
    anime.aniListMatchStatus = 'matched';
    anime.aniListLastCheckedAt = new Date().toISOString();
    await refreshAfterAniListChange();
    if (matchReviewState!==review) return;
    matchReviewState.index += 1;
    renderMatchReview();
  });
  actions.append(confirm);
  const skip = document.createElement('button');
  skip.type = 'button'; skip.className = 'btn secondary'; skip.textContent = 'Preskoči';
  skip.addEventListener('click', () => { matchReviewState.index += 1; renderMatchReview(); });
  actions.append(skip);
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn secondary'; cancel.textContent = 'Zatvori';
  cancel.addEventListener('click', closeMatchReview);
  actions.append(cancel);
  content.append(actions);
}

async function startManualMatchReview(){
  if (matchSearchBusy || shadowFetchBusy || matchReviewState) return;
  if (!navigator.onLine) { setStatus('Ručno povezivanje nije dostupno bez mreže.', true); return; }
  const unresolved = enriched.filter(anime => anime.mal_id && anime.aniListMatchStatus === 'not_found');
  if (!unresolved.length) { setStatus('Nema nepovezanih AniList naslova za pregled.'); return; }
  matchSearchBusy = true;
  updateAniListControls();
  const items = [];
  const batchSize = 5;
  try {
    for (let i = 0; i < unresolved.length; i += batchSize) {
      if (!navigator.onLine) break;
      const batch = unresolved.slice(i, i + batchSize);
      setStatus('Tražim AniList kandidate po naslovu: ' + Math.min(i + batch.length, unresolved.length) + '/' + unresolved.length + '...');
      try {
        const results = await fetchAnimeTitleCandidates(batch);
        batch.forEach((anime, index) => {
          const media = results['search' + index]?.media || [];
          items.push({anime, candidates: media.filter(candidate => Number.isInteger(candidate.id)), searchFailed: false});
        });
      } catch (error) {
        console.warn('AniList pretraga kandidata nije uspjela:', error);
        batch.forEach(anime => items.push({anime, candidates: [], searchFailed: true}));
        if (!navigator.onLine || error.message === 'Offline') break;
      }
    }
  } finally {
    matchSearchBusy = false;
    updateAniListControls();
  }
  if (!items.length) { setStatus('Nisu dohvaćeni AniList kandidati. Pokušaj ponovno kad mreža bude dostupna.', true); return; }
  matchReviewState = {items, index: 0};
  togglePanel('ani',true);
  renderMatchReview();
  setStatus('Kandidati su spremni za ručnu provjeru. Odabir se sprema samo nakon tvoje potvrde.');
  updateAniListControls();
}

el('shadowBtn').onclick = runShadowFetch;
el('rescanMissingBtn').onclick = async () => {
  if (shadowFetchBusy || !navigator.onLine) return;
  enriched.filter(anime => anime.mal_id && anime.aniListMatchStatus === 'not_found').forEach(anime => {
    anime.aniListFetched = false;
    anime.aniListMatchStatus = 'pending';
    anime.aniListLastCheckedAt = '';
  });
  await runShadowFetch();
};
el('matchMissingBtn').onclick = startManualMatchReview;

el('pauseBtn').onclick=()=>{
  pauseRequested=true;
  updateAniListControls();
  setStatus('Pauziram nakon trenutačne skupine.');
};
