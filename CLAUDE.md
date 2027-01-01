# Buddy Budget — werkafspraken voor Claude

## Persoonlijke data: nooit in de repo

Dit is een privé-budgetapp. **Vóór elke commit, elk document, elke screenshot en elke testdataset controleer je dat er níets in zit dat de gebruiker zelf heeft ingevuld**: geen bedragen, geen inkomens, geen saldo's, geen namen van categorieën, rekeningen, banken, fondsen of tickers die uit de echte app komen, geen exportbestanden, geen back-ups.

- Testdata is altijd **fictief en generiek** (bv. "Boodschappen", "Bank A", ronde bedragen) en wordt in de scratchpad opgeslagen, niet in de repo.
- Screenshots komen alleen uit een sessie met fictieve seed-data.
- Voorbeeldwaarden in placeholders en documentatie zijn verzonnen, niet afgeleid van echte data.
- Als je een back-up of exportbestand van de gebruiker tegenkomt: niet lezen, niet citeren, niet commiten.
- Twijfel je of iets persoonlijk is: behandel het als persoonlijk.

## Architectuur

- Eén bestand: `index.html` (CSS, markup en JavaScript inline). Houd dat zo tenzij de gebruiker expliciet om een opsplitsing vraagt.
- Alle data staat in `localStorage` (`buddy-budget-v5`, of versleuteld in `buddy-budget-vault-v1`). Geen server, geen externe API's, geen koersen ophalen. De enige externe resource is Chart.js via jsDelivr, met SRI-hash.
- Bewaar de Content-Security-Policy strikt: geen `unsafe-eval`, geen extra `connect-src`.
- Wijzigingen aan het datamodel moeten achterwaarts compatibel zijn met bestaande opgeslagen data; migreer in `hydrateState()` en bewaak dat een migratie maar één keer loopt (schema-vlag).
- De versleutelde opslag gebruikt blob-formaat v2 (header met iteratiegetal); oude blobs blijven leesbaar. Verander het formaat nooit zonder migratiepad en test.
- `S.transactions` en `S.monthlyData` zijn twee representaties van dezelfde uitgaven en moeten samen gewijzigd worden.
- `S.fixedPayments` staat daar los van: betalingen afgeboekt op een vaste kost. Ze vullen het "vat" van die kost over zijn eigen periode (maand, kwartaal of kalenderjaar) en mogen nooit meetellen in `getMonthSpent()` of in de maandbudgetten — dat geld is al voorzien via de vaste kosten. Bewust één enkele lijst zonder maandtotalen-spiegel.
- Een belegging in `S.wealth.holdings` is **één totaalbedrag in euro**: `manualValue` (huidige waarde, verplicht) en `totalCostEur` (totaal ingelegd, optioneel — alleen daarmee toont de app rendement). Bewust geen aantal × koers: de app haalt geen koersen op en het gaat om het totaal. Voer geen per-aandeel velden opnieuw in; schema 3 heeft ze verwijderd.
- Een vaste kost is van één van twee soorten, zonder extra categorie. **Vast bedrag** (standaard): het bedrag ligt vast en de kost vult zichzelf, gelijkmatig over haar periode. **Raming** (`item.track`, `isEstimate()`): geld dat voorzien is zonder dat het bedrag vastligt (reizen, onderhoud); de gebruiker boekt zelf af en dat is het vat. Een betaling afboeken op een vast bedrag maakt er een raming van. Een post met `track` uit maar met betalingen in het lopende venster houdt zijn vat zichtbaar, zodat geld nooit uit beeld verdwijnt. Startscherm en afboeklijst tonen alleen ramingen.
- Los van de soort kan de gebruiker een vaste kost als schrapbaar aanduiden (`item.optional`, standaard uit). `getFixedSplit()` geeft wat moet en wat schrapbaar is; samen altijd gelijk aan `getFixedCosts()`. Het is alleen een inzicht, het verandert geen enkel ander cijfer.
- Wisselwerking vaten ↔ maand: wat binnen de voorziening valt, raakt geen enkel maandcijfer. Alleen het stuk bóven de voorziening (`getPotOverrun(mk)`) gaat van buffer/gespaard af, één keer, in de maand waarin het gebeurde. Een niet-opgebruikt vat telt niet vanzelf als extra gespaard: de app weet niet of het geld over is of nog niet is afgeboekt. Pas als de gebruiker het vat afrondt (`S.fixedDone`, per venster; `setPotDone`) komt de rest vrij via `getPotRelease(mk)`, in de laatste maand van het venster. Een nieuwe betaling heropent het vat.
- Jaaroverzicht (`getFixedYear`, `openFixedYear`): alle vaste kosten per kalenderjaar, in twee groepen. Ramingen tonen echte betalingen; vaste bedragen vullen zichzelf naar rato van het jaar. De app controleert niet of zo'n betaling echt gebeurd is en zegt dat er ook bij.
- De app stelt een vat alleen vóór (`matchFixedItem`, op naam van de kost of een eerder afgeboekte omschrijving). Er wordt nooit automatisch op een vat geboekt; de gebruiker tikt het voorstel aan.
- Enige uitzondering, op uitdrukkelijke instelling per post: een vast bedrag met een betaaldag, `item.auto = {day, since, skip}` (alleen maandelijkse kosten), laat `applyAutoPayments()` de maandbetaling vanaf die dag zelf afboeken, als echte betaling met `auto:true` tegen het bedrag van dat moment. Zo herschrijft een indexering het verleden niet. Een verwijderde automatische betaling komt niet terug.
- Indexering rekent de app nooit zelf uit. `item.indexMonth` geeft vanaf die maand een herinnering tot het bedrag is aangepast of bevestigd (`item.indexDone` = jaar).
- Prognose, signalen en statistieken delen één maat voor "een gewone maand" (`calcHistLevel`, robuust en recentie-gewogen). Gebruik daar geen `calcStats` naast.

## Conventies

- Taal van de UI en van commentaar: Nederlands (België). Maandnamen in lopende zinnen met kleine letter.
- Bedragen via `fmt()`; komma als decimaalteken in invoervelden (`parseDec`, `inputDec`). Elk ingevoerd bedrag wordt op de cent afgerond met `round2()` (nooit `Math.round(x*100)/100`: dat rondt 1,005 fout af); `calc()` doet dat zelf. Punten naast een komma zijn duizendtallen (`_normNum`).
- Kleur betekent iets: groen/rood/oranje alleen voor financiële waarheid, accentkleur alleen voor interactie.
- Geen nieuwe externe afhankelijkheden. Lettertypes zitten als data-URI in het bestand: IBM Plex Mono voor alle bediening, titels en cijfers (console-karakter), Plus Jakarta Sans enkel voor lopende zinnen, Gabarito enkel voor het woordmerk. Nooit via Google Fonts of een andere externe host laden.

## Werkwijze

- Lees eerst hoe de betreffende sectie werkt (de `// === ... ===`-koppen) voor je iets wijzigt.
- Draai `npm test` na elke wijziging (Playwright, headless Chromium, fictieve data uit `tests/fixtures/seed.js`). Voeg voor nieuwe rekenlogica een test toe in `tests/run.js`.
- Controleer visueel met screenshots op telefoonformaat, altijd met de fictieve seed, nooit met echte data.
- Commit met een duidelijke Nederlandse of Engelse boodschap; geen modelnaam in commits of code.
