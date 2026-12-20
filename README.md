# Nitro Anime Analytics V11.0

Lokalna PWA za analizu MyAnimeList izvoza. V11.0 uključuje popravke iz V10.1. Aplikacija radi kao statična stranica bez izgradnje i instalacije npm paketa.

## Pokretanje

U mapi s ovim README-om pokreni jednu od sljedećih naredbi, ovisno o tome koja ti je Python naredba dostupna.

```powershell
py -m http.server 8000 --bind 127.0.0.1
```

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Otvori [lokalnu aplikaciju](http://127.0.0.1:8000/). Ako pokrećeš poslužitelj iz nadređene mape, dodaj `--directory ".\nitro-analytics-pwa-main"`. Za instalaciju i offline rad koristi lokalni HTTP poslužitelj ili HTTPS. Pokretanje kroz `file://` ne podržava service worker.

Spremljena analiza pripada pregledniku, profilu i adresi. Ako si koristio [localhost](http://localhost:8000/), nastavi na istoj adresi. Za prijenos između adresa ili uređaja upotrijebi JSON.

## Uvoz i sigurnosne kopije

- Klikni **Odaberi datoteku**, povuci datoteku ili pritisni `/` izvan polja za unos. Podržani su MAL XML, CSV, XML.GZ i Nitro JSON. Ograničenje je 25 MB, uključujući raspakirani XML. XML.GZ traži podršku za `DecompressionStream`.
- **Nastavi posljednju analizu** vraća posljednje spremljene podatke s mrežom i bez nje. **Nova analiza** vraća se na početni zaslon. Sljedeći uspješan uvoz zamjenjuje posljednju spremljenu analizu, pa izvezi JSON ako želiš trajno sačuvati staru.
- Pri novom MAL uvozu ocjene, statusi i napredak dolaze iz datoteke. Postojeće AniList poveznice i metapodaci prenose se po MAL ID-u. Pri obnovi iz JSON-a koristi se sadržaj kopije.
- **Izvoz i uvoz → Izvezi JSON** sprema cijelu listu, čak i uz aktivne filtre. **Obnovi JSON** prihvaća niz zapisa iz V10 i starije izvoze s poljima `apiScore` ili `malScore`. Preskočeni nevaljani zapisi prijavljuju se u sučelju. Pri uvozu se ne mijenja izvorna datoteka.
- **Infografika** izvozi samostalni HTML s pokazateljima za trenutačni odabir. Odaberi želiš li uvrstiti imena pet najbolje ocijenjenih naslova.
- Aplikacija i dalje koristi postojeću IndexedDB bazu. Starija analiza iz localStoragea prenosi se pri učitavanju. Ako obje pohrane zakažu, ostaje upozorenje za izvoz. Tema je zasebna postavka u localStorageu.

## Pregled, Moja lista i Profil

**Pregled** i **Moja lista** dijele filtre naslova, statusa, godine na listi, godine izlaska, žanra ili MAL oznake, AniList oznake i minimalne ocjene. Klik na segment statusa ili žanra uključuje ili uklanja taj filtar. **Moja lista** nudi sortiranje, 25, 50, 100 ili 150 zapisa po stranici, poveznice na MAL i kompaktne kartice na telefonu.

**Profil** računa arhetip i bedževe na cijeloj listi. Neocijenjeni naslovi ne utječu na prosjek, najnižu ocjenu ni bedževe za ocjenjivanje. Najduži maraton koristi pogledane epizode. Vrijeme gledanja koristi AniList trajanje, a gdje ono nedostaje prikazuje procjenu od 24 minute po epizodi. Za nove MAL izvoze graf završetaka računa datum završetka. Starije kopije s jednom godinom imaju oznaku da se koristi godina na listi.

## AniList i privatnost

**AniList → Shadow Fetch** šalje ID-jeve za dohvat metapodataka cijele liste. Pauza se primjenjuje nakon trenutačne skupine od najviše 20 naslova. Nastavak obrađuje preostale zapise. Pronađeni zapisi spremaju se između skupina. Nepronađeni se ponovno provjeravaju nakon 30 dana ili na zahtjev. **Ručno poveži** šalje naslove za pretraživanje tek kad to odabereš. Povezivanje traži potvrdu.

Preporuke nakon uspješnog dohvata ili na zahtjev koriste žanrove iz odabira. Potrebna su najmanje tri naslova s ocjenom 7 ili višom i poznatim žanrovima. Izostavljaju se naslovi s cijele liste. Korisničke ocjene i datoteke ostaju u pregledniku.

Nakon prvog uspješnog učitavanja i instalacije predmemorije lokalno rade uvoz, analiza i prikaz spremljene liste. Mreža je potrebna za AniList. Chart.js 4.4.1 i PapaParse 5.4.1 nalaze se u `vendor/` s pripadajućim licencama.

## Razvoj i provjere

- `app.js` povezuje uvoz, povrat, temu i izvoz.
- `analytics.js` sadrži izračune, arhetipove, bedževe i sortiranje.
- `dashboard.js` upravlja prikazima, filtrima, grafovima i uvidima.
- `storage.js` upravlja pohranom i migracijom podataka.
- `anilist.js` i `recommendations.js` sadrže dohvat, povezivanje i preporuke.
- `sw.js` i `manifest.json` omogućuju offline rad i prečace.

Iz korijena repozitorija pokreni `node --test tests/*.test.js` uz Node.js 24. Testovi obuhvaćaju i simulirane odgovore AniLista, migraciju, povrat kopija i offline otvaranje iz podmape.

## Objava

GitHub Actions provjerava izmjene. Push na `main` ili ručno pokretanje postupka s te grane nakon uspješnih provjera objavljuje [GitHub Pages](https://spage-sketch.github.io/nitro-analytics-pwa/). Izvor objave u **Settings → Pages → Build and deployment → Source** treba biti **GitHub Actions**. Za nove datoteke ažuriraj popis i verziju predmemorije u `sw.js` te popis datoteka u `.github/workflows/ci.yml`.
