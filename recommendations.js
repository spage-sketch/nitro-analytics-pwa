'use strict';
el('recsBtn').onclick=requestRecommendations;

async function requestRecommendations(){
  if(requestingRecommendations) return;
  requestingRecommendations=true;
  updateAniListControls();
  try { await renderRecommendations(); }
  finally { requestingRecommendations=false; updateAniListControls(); }
}
function clearRecommendations(){
  recommendationRequest++;
  paused=false;
  pauseRequested=false;
}

let recommendationRequest = 0;

async function renderRecommendations(options={}){
  const container = el('recsContent');
  const requestId = ++recommendationRequest;
  const showMessage = message => {
    container.replaceChildren(document.createTextNode(message));
    container.classList.add('no-data');
  };

  const weights = new Map();
  const liked = getFilteredAnime().filter(anime => anime.score >= 7 && anime.apiGenres.length);
  for (const anime of liked) {
    const weight = anime.score - 6;
    for (const genre of anime.apiGenres) weights.set(genre, (weights.get(genre) || 0) + weight);
  }
  const topGenres = [...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (liked.length < 3 || !topGenres.length) {
    showMessage(enriched.some(a=>a.apiGenres.length)
      ? 'Za preporuke odaberi barem tri naslova s ocjenom 7 ili višom i AniList žanrovima.'
      : 'Pokreni Shadow Fetch kako bi se učitali žanrovi za preporuke.');
    return;
  }
  if (options.fetchFresh === false) {
    showMessage('Odaberi „Dohvati preporuke“ za aktualne žanrove.');
    return;
  }
  if (!navigator.onLine) {
    showMessage('Preporuke trebaju mrežu. Tvoja spremljena analiza i dalje je dostupna offline.');
    return;
  }

  showMessage('Tražim anime prema žanrovima koje visoko ocjenjuješ...');
  const preferredGenres = new Map(topGenres);
  const totalWeight = topGenres.reduce((sum, entry) => sum + entry[1], 0);
  const knownAniListIds = new Set(enriched.map(a=>a.aniListId).filter(Boolean));
  const watchedIds = new Set(enriched.map(anime => Number(anime.mal_id)).filter(id => Number.isInteger(id) && id > 0));
  const query = 'query ($genres: [String]) { Page(page: 1, perPage: 25) { media(type: ANIME, isAdult: false, genre_in: $genres, sort: [POPULARITY_DESC, SCORE_DESC]) { id idMal title { romaji english } genres averageScore popularity siteUrl isAdult } } }';

  try {
    const response = await fetchAniListGraphQL(query, {genres: topGenres.map(entry => entry[0])});
    if (requestId !== recommendationRequest) return;

    const media = response.Page?.media || [];
    const candidates = media
      .filter(anime => anime && Number.isInteger(anime.idMal) && !watchedIds.has(anime.idMal) && !knownAniListIds.has(anime.id) && !anime.isAdult)
      .map(anime => {
        const matchedGenres = (anime.genres || []).filter(genre => preferredGenres.has(genre));
        const matchedWeight = matchedGenres.reduce((sum, genre) => sum + preferredGenres.get(genre), 0);
        const match = totalWeight ? matchedWeight / totalWeight : 0;
        return {...anime, matchedGenres, match};
      })
      .filter(anime => anime.matchedGenres.length && Number(anime.averageScore) >= 60)
      .sort((a, b) => b.match - a.match || (b.averageScore || 0) - (a.averageScore || 0) || (b.popularity || 0) - (a.popularity || 0))
      .slice(0, 8);

    if (!candidates.length) {
      showMessage('Nisam našao neodgledane naslove za tvoje omiljene žanrove.');
      return;
    }

    const intro = document.createElement('p');
    intro.className = 'recommendation-note';
    intro.textContent = 'Preporuke AniLista rangirane prema žanrovima tvojih ocjena 7–10.';
    const list = document.createElement('ol');
    list.className = 'recommendation-list';

    for (const anime of candidates) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      let targetUrl = 'https://anilist.co/anime/' + anime.id;
      try {
        const apiUrl = new URL(anime.siteUrl || targetUrl, targetUrl);
        if (apiUrl.protocol === 'https:' && apiUrl.hostname === 'anilist.co') targetUrl = apiUrl.href;
      } catch (_) {}
      link.href = targetUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = anime.title?.english || anime.title?.romaji || 'Anime bez naslova';
      const detail = document.createElement('div');
      detail.className = 'recommendation-meta';
      detail.textContent = anime.matchedGenres.join(' · ') + ' · AniList ' +
        (Number(anime.averageScore) / 10).toFixed(1) + '/10 · ' + Math.round(anime.match * 100) + '% žanrovsko podudaranje';
      item.append(link, detail);
      list.append(item);
    }

    container.classList.remove('no-data');
    container.replaceChildren(intro, list);
  } catch (error) {
    if (requestId === recommendationRequest) showMessage('Preporuke nisu dostupne: ' + error.message);
  }
}
