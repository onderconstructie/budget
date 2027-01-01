// Draait index.html headless in Chromium met fictieve data en controleert de rekenkern.
// Gebruik: npm test   (vereist devDependency playwright met een Chromium-build)
// De CDN wordt geblokkeerd: de tests dekken ook de werking zónder grafiekbibliotheek.
const http = require('http'); const fs = require('fs'); const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { build, mk } = require('./fixtures/seed.js');
const ROOT = path.join(__dirname, '..');
const tests = []; const test = (name, fn) => tests.push({ name, fn });
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'ongelijk') + ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b)); };
const ok = (v, msg) => { if (!v) throw new Error(msg || 'verwachtte waar'); };

test('rekenbalk: parser zonder eval', async ({ page }) => {
  const cases = [['2+3', 5], ['10/4', 2.5], ['3,5*2', 7], ['(2+3)*4', 20], ['-5+2', -3], ['2*(3+4)/7', 2], ['abc', null], ['2++3', null], ['1.2.3', null], ['(2+3', null], ['', null], ['7', 7], ['100-12,5', 87.5], ['1/0', null]];
  const got = await page.evaluate(cs => cs.map(([e]) => calc(e)), cases);
  eq(got, cases.map(c => c[1]));
});
test('migratie: oude holdings naar één totaalbedrag, eenmalig', async ({ page }) => {
  // Legacy USD-post: 190 USD × 0,90 = 171 EUR per stuk, 10 stuks → 1710 EUR totale waarde.
  // De euro-post: 40 × 96,50 = 3860. Het ingelegde bedrag blijft staan, per-aandeel velden verdwijnen.
  const r = await page.evaluate(() => {
    const [a, b, c] = S.wealth.holdings;
    return { schema: S.wealth.schema, a: a.manualValue, aIn: a.totalCostEur, b: b.manualValue, bIn: b.totalCostEur, c: c.manualValue,
      rest: Object.keys(a).filter(k => ['kind', 'ticker', 'quantity', 'avgPrice', 'lastPrice', 'lots', 'totalCost', 'currency'].includes(k)), key: S.wealth.apiKey };
  });
  eq(r, { schema: 3, a: 1710, aIn: 1500, b: 3860, bIn: 3200, c: 9800, rest: [] }, 'aantal × koers → totaalbedrag; sleutel en per-aandeel velden weg');
  const again = await page.evaluate(() => { hydrateState(JSON.parse(JSON.stringify(S))); return { schema: S.wealth.schema, a: S.wealth.holdings[0].manualValue }; });
  eq(again, { schema: 3, a: 1710 }, 'tweede hydrate mag niets opnieuw omrekenen');
});
test('invoervelden tonen de komma als decimaalteken', async ({ page }) => {
  const r = await page.evaluate(() => {
    // Rekening met een rente van 1,5% en een saldo met centen
    const a = S.wealth.accounts[0]; a.balance = 7200.5; a.interest = 1.5;
    openAccountModal(a.id);
    const saldo = document.getElementById('acc-bal').value, rente = document.getElementById('acc-int').value;
    document.getElementById('acc-cancel').click();
    // Transactie met centen
    const tx = S.transactions.find(t => t.amount % 1 !== 0);
    openTxEditModal(tx.id);
    const bedrag = document.getElementById('tx-edit-amount').value;
    // Terugschrijven met een komma moet hetzelfde bedrag opleveren
    const heen = parseDec(bedrag);
    document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open'));
    return { saldo, rente, punt: bedrag.includes('.'), komma: bedrag.includes(','), heen, orig: tx.amount };
  });
  eq({ saldo: r.saldo, rente: r.rente, punt: r.punt, komma: r.komma, rond: r.heen === r.orig },
    { saldo: '7200,5', rente: '1,5', punt: false, komma: true, rond: true },
    'geen punt in een bedragveld, en de waarde komt onveranderd terug');
});
test('belegging: één totaalbedrag toevoegen en bijwerken', async ({ page }) => {
  const r = await page.evaluate(() => {
    const voor = getTotalWealth().belegd;
    openHoldingModal();
    document.getElementById('h-name').value = 'Portefeuille';
    document.getElementById('h-value').value = '5000';
    document.getElementById('h-invested').value = '4000';
    document.getElementById('h-save').click();
    const h = S.wealth.holdings.find(x => x.name === 'Portefeuille');
    const naToevoegen = getTotalWealth().belegd;
    // Bijwerken: nieuwe waarde, datum schuift mee
    const eersteDatum = h.lastUpdate;
    openHoldingModal(h.id);
    document.getElementById('h-value').value = '5500';
    document.getElementById('h-save').click();
    const na = S.wealth.holdings.find(x => x.id === h.id);
    return {
      erbij: Math.round(naToevoegen - voor), waarde: na.manualValue, ingelegd: na.totalCostEur,
      rendement: Math.round(getHoldingPnLEur(na)), datumGezet: eersteDatum > 0, geenVelden: 'quantity' in na || 'lastPrice' in na || 'ticker' in na,
    };
  });
  eq(r, { erbij: 5000, waarde: 5500, ingelegd: 4000, rendement: 1500, datumGezet: true, geenVelden: false },
    'één bedrag in, rendement = waarde − inleg');
});
test('belegging: waarde is verplicht, ongeldige link wordt geweigerd', async ({ page }) => {
  const r = await page.evaluate(() => {
    const n = S.wealth.holdings.length;
    openHoldingModal();
    document.getElementById('h-name').value = 'Leeg';
    document.getElementById('h-value').value = '';
    document.getElementById('h-save').click();
    const naLeeg = S.wealth.holdings.length;
    document.getElementById('h-value').value = '100';
    document.getElementById('h-url').value = 'javascript:alert(1)';
    document.getElementById('h-save').click();
    const naLink = S.wealth.holdings.length;
    document.getElementById('h-url').value = 'broker.example';
    document.getElementById('h-save').click();
    return { n, naLeeg, naLink, na: S.wealth.holdings.length, url: (S.wealth.holdings.find(h => h.name === 'Leeg') || {}).url };
  });
  eq({ leeg: r.naLeeg - r.n, link: r.naLink - r.n, ok: r.na - r.n, url: r.url },
    { leeg: 0, link: 0, ok: 1, url: 'https://broker.example' }, 'geen waarde en geen http(s)-link → niet opgeslagen');
});
test('vermogen: buckets tellen op tot totaal, geblokkeerd netto na heffing', async ({ page }) => {
  const t = await page.evaluate(() => getTotalWealth());
  eq(Math.round(t.vrij + t.gereserveerd + t.belegd + t.geblokkeerd), Math.round(t.total));
  eq(Math.round(t.geblokkeerd), 6860, '9800 × (1 − 30%)');
  eq(Math.round(t.belegd), 1710 + 3860, 'som van de twee totaalbedragen');
});
test('gespaard: afgesloten maand gebruikt inkomen-snapshot', async ({ page }) => {
  const r = await page.evaluate(() => {
    const prev = new Date(); prev.setMonth(prev.getMonth() - 1); const m = mkd(prev);
    const live = getSaved(m);
    S.monthlyData[m].__incomeSnapshot = _calcMonthlyIncome() + 500; _invalidateCaches();
    return { live, snap: getSaved(m), cur: getMonthlyIncome() };
  });
  eq(Math.round(r.snap - r.live), 500, 'snapshot +500 → gespaard +500');
});
test('maand wissen verwijdert totalen én transacties', async ({ page }) => {
  const r = await page.evaluate(() => {
    const prev = new Date(); prev.setMonth(prev.getMonth() - 1); const m = mkd(prev);
    const before = S.transactions.filter(t => t.month === m).length;
    viewMonth = new Date(prev.getFullYear(), prev.getMonth(), 1);
    document.getElementById('d-del-month').click();
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Maand wissen'); btn.click();
    return { before, after: S.transactions.filter(t => t.month === m).length, md: !!S.monthlyData[m] };
  });
  ok(r.before > 0); eq(r.after, 0); eq(r.md, false);
});
test('score: geen score zonder data, wel voor afgesloten maand, delen tellen op', async ({ page }) => {
  const r = await page.evaluate(() => {
    const cur = calcHealthScore(mkd(new Date()));
    const prev = new Date(); prev.setMonth(prev.getMonth() - 2);
    const past = calcHealthScore(mkd(prev));
    return { curReady: cur.ready, pastReady: past.ready, score: past.score, sum: past.components.reduce((s, c) => s + c.val, 0), maxSum: past.components.reduce((s, c) => s + c.max, 0) };
  });
  eq(r.curReady, false, 'lopende maand zonder uitgaven'); eq(r.pastReady, true);
  eq(r.sum, r.score); eq(r.maxSum, 100); ok(r.score >= 0 && r.score <= 100);
});
test('vaten: betaling op een vaste kost vult het vat en raakt de maandbudgetten niet', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date());
    const voor = { spent: getMonthSpent(m), budget: getMonthBudget(), saved: getSaved(m) };
    const pot0 = getFixedPot('auto_verz', m);
    addFixedPayment('auto_verz', m, 300, 'Restant');
    const pot1 = getFixedPot('auto_verz', m);
    const na = { spent: getMonthSpent(m), budget: getMonthBudget(), saved: getSaved(m) };
    return { voor, na, gebruikt0: pot0.used, gebruikt1: pot1.used, capaciteit: pot1.capacity, over: pot1.over, venster: pot1.win.label };
  });
  eq([r.voor.spent, r.voor.budget], [r.na.spent, r.na.budget], 'uitgaven en budgetten mogen niet wijzigen');
  // 300 + 300 op een voorziening van 540: de 60 erboven was niet gereserveerd en gaat van de buffer af.
  eq(Math.round((r.voor.saved - r.na.saved) * 100) / 100, 60, 'alleen het stuk boven de voorziening gaat van de buffer af');
  eq(r.gebruikt1 - r.gebruikt0, 300, 'vat moet met 300 vullen');
  eq(r.capaciteit, 540, 'jaarvat = het jaarbedrag van de vaste kost');
  eq(r.venster, String(new Date().getFullYear()), 'jaarvat loopt over het kalenderjaar');
  ok(r.over === true, '300 + 300 > 540 moet als overschrijding gelden');
});
test('vaten: alleen gemarkeerde kosten staan in de afboeklijst', async ({ page }) => {
  const r = await page.evaluate(() => {
    const namen = getTrackedFixedItems().map(x => x.item.name).sort();
    const alle = getFixedItems().length;
    const m = mkd(new Date());
    // Huur is een domiciliëring zonder vat; water staat uit maar heeft wel een betaling
    const huur = getFixedItem('huur').item, water = getFixedItem('water').item;
    return { namen, alle, huurPot: hasPot(huur, m), waterTrack: water.track === true, waterPot: hasPot(water, m) };
  });
  eq(r.namen, ['Auto', 'Onderhoud', 'Reizen'], 'enkel posten met track: true');
  ok(r.alle > r.namen.length, 'er zijn meer vaste kosten dan vaten');
  eq(r.huurPot, false, 'domiciliëring krijgt geen vat');
  eq(r.waterTrack, false); eq(r.waterPot, true, 'uitgezet vat met betalingen blijft zichtbaar');
});
test('vaten: schakelaar zet een vat aan en uit', async ({ page }) => {
  const r = await page.evaluate(() => {
    const voor = getTrackedFixedItems().length;
    toggleFixedTrack('gas');
    const aan = getTrackedFixedItems().length;
    toggleFixedTrack('gas');
    return { voor, aan, terug: getTrackedFixedItems().length, opgeslagen: JSON.parse(localStorage.getItem('buddy-budget-v5')).fixedGroups.flatMap(g => g.items).find(i => i.id === 'gas').track };
  });
  eq(r.aan, r.voor + 1); eq(r.terug, r.voor); eq(r.opgeslagen, false, 'stand wordt bewaard');
});
test('vaten: venster volgt de periode (maand, kwartaal, jaar)', async ({ page }) => {
  const r = await page.evaluate(() => {
    const y = new Date().getFullYear();
    const w = p => fixedPotWindow(p, y + '-05');
    const kwartaal = getFixedPot('water', y + '-05');
    const buiten = getFixedPot('water', y + '-11');   // ander kwartaal: eigen vat
    return {
      jaar: w('y'), kw: w('q'), maand: w('m'),
      kwGebruikt: kwartaal.used, buitenGebruikt: buiten.used,
    };
  });
  eq(r.jaar.from.slice(5), '01'); eq(r.jaar.to.slice(5), '12'); eq(r.jaar.months, 12);
  eq(r.kw.from.slice(5), '04'); eq(r.kw.to.slice(5), '06'); eq(r.kw.months, 3);
  eq(r.maand.from, r.maand.to); eq(r.maand.months, 1);
  ok(r.kwGebruikt !== r.buitenGebruikt || r.kwGebruikt === 0, 'kwartaalvaten staan los van elkaar');
});
test('vaten: verwijderen leegt het vat weer', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date());
    addFixedPayment('gas', m, 75, 'Test');
    const na = getFixedPot('gas', m).used;
    const id = S.fixedPayments.find(p => p.fixedId === 'gas').id;
    deleteFixedPayment(id);
    return { na, terug: getFixedPot('gas', m).used };
  });
  eq(r.na, 75); eq(r.terug, 0);
});
test('prognose: te vroeg in de maand → één rustige melding, geen σ-signalen', async ({ page }) => {
  await page.click('.nav-btn[data-s=analytics]'); await page.click('.an-tab[data-tab=prognose]');
  const txt = await page.evaluate(() => document.getElementById('fc-signals').textContent);
  ok(/Nog te vroeg/.test(txt), 'melding ontbreekt'); ok(!/σ/.test(txt), 'σ-signaal zichtbaar');
});
test('plan: projectie is deterministisch en de band groeit met de schommeling', async ({ page }) => {
  const r = await page.evaluate(() => {
    const a = projectWealth().map(s => Math.round(s.totalP50)); const b = projectWealth().map(s => Math.round(s.totalP50));
    S.plan.volatility = 5; const narrow = projectWealth(); S.plan.volatility = 30; const wide = projectWealth(); S.plan.volatility = 15;
    const last = s => s[s.length - 1];
    return { same: JSON.stringify(a) === JSON.stringify(b), narrow: last(narrow).totalP90 - last(narrow).totalP10, wide: last(wide).totalP90 - last(wide).totalP10 };
  });
  ok(r.same, 'twee runs verschillen'); ok(r.wide > r.narrow * 2, 'band schaalt niet met volatiliteit');
});
test('prognose: nooit lager dan wat al uitgegeven is, en het anker dooft uit', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date()), cats = S.categories.filter(c => c.type === 'monthly');
    const echt = calcPace, fouten = [], gewichten = [];
    const hist = calcStats(getMonthHistory(12).map(h => h.spent)).mean;
    for (const d of [1, 3, 7, 14, 21, 28, 30]) {
      window.calcPace = () => ({ dayOfMonth: d, daysInMonth: 30, pctElapsed: d / 30, isCurrentMonth: true, daysLeft: 31 - d });
      for (const f of [0.2, 0.9, 1.5, 2.2, 4]) {
        const besteed = hist * f * (d / 30);
        S.monthlyData[m] = {}; cats.forEach(c => { S.monthlyData[m][c.id] = besteed * (c.budget / getMonthBudget()); });
        _invalidateCaches();
        const fc = calcMonthEndForecast(); if (!fc) continue;
        const echtBesteed = getMonthSpent(m);
        if (fc.point < echtBesteed - 0.5) fouten.push(`dag ${d}, tempo ${f}: prognose ${Math.round(fc.point)} < besteed ${Math.round(echtBesteed)}`);
        if (fc.p10 < echtBesteed - 0.5) fouten.push(`dag ${d}, tempo ${f}: p10 onder besteed`);
        if (fc.p90 < fc.point - 0.5) fouten.push(`dag ${d}, tempo ${f}: p90 onder punt`);
        if (d === 30) gewichten.push(Math.round(fc.point) === Math.round(Math.max(echtBesteed, echtBesteed)) || fc.point >= echtBesteed - 0.5);
      }
    }
    // Op de laatste dag mag de historiek de prognose niet meer sturen
    window.calcPace = () => ({ dayOfMonth: 30, daysInMonth: 30, pctElapsed: 1, isCurrentMonth: true, daysLeft: 1 });
    S.monthlyData[m] = {}; cats.forEach(c => { S.monthlyData[m][c.id] = hist * 1.5 * (c.budget / getMonthBudget()); });
    _invalidateCaches();
    const slot = calcMonthEndForecast();
    const besteedSlot = getMonthSpent(m);
    window.calcPace = echt; _invalidateCaches();
    return { fouten, ankerUit: Math.abs(slot.point - besteedSlot) < 0.5, hist: Math.round(hist), slot: Math.round(slot.point), besteedSlot: Math.round(besteedSlot) };
  });
  eq(r.fouten, [], 'prognose-invarianten geschonden');
  ok(r.ankerUit, `op de laatste dag moet de prognose gelijk zijn aan het bestede (${r.slot} vs ${r.besteedSlot}, historisch ${r.hist})`);
});
test('plan: een ongedekte uitgave wordt een tekort, geen negatieve portefeuille', async ({ page }) => {
  const r = await page.evaluate(() => {
    const y = new Date().getFullYear();
    S.plan.events = [{ id: 'x', name: 'Enorm', startYear: y + 1, endYear: y + 1, amount: 500000, enabled: true }];
    S.plan.horizon = 10; _invalidateCaches();
    const ser = projectWealth();
    const w = getTotalWealth();
    return {
      belegdMin: Math.min(...ser.map(s => s.invest)),
      geblokkeerdMin: Math.min(...ser.map(s => s.blocked)),
      tekortNa: Math.round(ser[1].debt),
      tekortEind: Math.round(ser[10].debt),
      // totaal moet exact cash + belegd + geblokkeerd − tekort zijn
      klopt: Math.abs((ser[1].p50 + ser[1].invest + ser[1].blocked - ser[1].debt) - ser[1].totalP50) < Math.max(50, Math.abs(ser[1].totalP50) * 0.05),
      start: Math.round(ser[0].totalP50), nu: Math.round(w.total),
    };
  });
  ok(r.belegdMin >= -0.01, 'beleggingen mogen nooit negatief worden: ' + r.belegdMin);
  ok(r.geblokkeerdMin >= -0.01, 'geblokkeerd mag nooit negatief worden');
  ok(r.tekortNa > 0, 'een onbetaalbare uitgave moet een tekort opleveren');
  ok(r.tekortEind < r.tekortNa, 'de buffer moet het tekort afbouwen: ' + r.tekortNa + ' → ' + r.tekortEind);
  ok(r.klopt, 'totaal ≠ cash + belegd + geblokkeerd − tekort');
  ok(Math.abs(r.start - r.nu) <= Math.max(1, r.nu * 0.001), 'jaar 0 moet het huidige vermogen zijn');
});
test('rekenkern: statistiek komt overeen met bekende waarden', async ({ page }) => {
  const r = await page.evaluate(() => ({
    cdf: [normCdf(0), normCdf(1), normCdf(1.96), normCdf(-1)].map(v => +v.toFixed(6)),
    reg: (l => [+l.slope.toFixed(6), +l.intercept.toFixed(6), +l.r2.toFixed(6)])(linReg([1, 3, 5, 7, 9])),
    st: (t => [t.mean, +t.std.toFixed(6)])(calcStats([2, 4, 4, 4, 5, 5, 7, 9])),
    z: [zScore(110, 100, 5), zScore(100, 100, 0)],
  }));
  eq(r.cdf, [0.5, 0.841345, 0.975002, 0.158655], 'normale CDF');
  eq(r.reg, [2, 1, 1], 'lineaire regressie op y=2x+1');
  eq(r.st, [5, +Math.sqrt(32 / 7).toFixed(6)], 'gemiddelde en steekproef-standaardafwijking');
  eq(r.z, [2, 0], 'z-score, met nul-deling afgevangen');
});
test('rekenkern: identiteiten kloppen op de seed', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date()), y = new Date().getFullYear();
    const cats = S.categories.filter(c => c.type === 'monthly');
    const w = getTotalWealth();
    let jaar = 0; for (let i = 1; i <= 12; i++) jaar += getMonthSpent(y + '-' + String(i).padStart(2, '0'));
    const vast = S.fixedGroups.flatMap(g => g.items).filter(i => i.enabled)
      .reduce((s, i) => s + (i.period === 'y' ? i.amount / 12 : i.period === 'q' ? i.amount / 3 : i.amount), 0);
    return {
      maandVsCats: [getMonthSpent(m), cats.reduce((s, c) => s + getCatSpent(c.id, m), 0)],
      emmers: [+(w.vrij + w.gereserveerd + w.belegd + w.geblokkeerd).toFixed(2), +w.total.toFixed(2)],
      jaar: [+getYearTotal(y).toFixed(2), +jaar.toFixed(2)],
      ytdBinnenJaar: getYTDTotal(y, 12) <= getYearTotal(y) + 0.01,
      vast: [+getFixedCosts().toFixed(2), +vast.toFixed(2)],
    };
  });
  eq(r.maandVsCats[0], r.maandVsCats[1], 'maandtotaal ≠ som categorieën');
  eq(r.emmers[0], r.emmers[1], 'vermogensemmers ≠ totaal');
  eq(r.jaar[0], r.jaar[1], 'jaartotaal ≠ som van de maanden');
  ok(r.ytdBinnenJaar, 'YTD groter dan jaartotaal');
  eq(r.vast[0], r.vast[1], 'vaste kosten ≠ genormaliseerde som');
});
test('vault: v2-formaat met iteratiegetal, legacy-blob leesbaar, fout wachtwoord faalt', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const data = { a: 1, lijst: [1, 2, 3] };
    const b64 = await encryptVault(data, 'test-wachtwoord');
    const back = await decryptVault(b64, 'test-wachtwoord');
    const iterV2 = _vaultIter;
    // Legacy-blob nabouwen: salt|iv|ct met 200k iteraties, zonder header
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveVaultKey('oud-ww', salt, VAULT_ITER_LEGACY);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data))));
    const legacy = new Uint8Array(28 + ct.length); legacy.set(salt, 0); legacy.set(iv, 16); legacy.set(ct, 28);
    let bin = ''; legacy.forEach(x => bin += String.fromCharCode(x));
    const backLegacy = await decryptVault(btoa(bin), 'oud-ww');
    let wrong = false; try { await decryptVault(b64, 'fout'); } catch (e) { wrong = true; }
    return { header: b64.slice(0, 4), back, iterV2, backLegacy, iterLegacy: _vaultIter, wrong };
  });
  eq(r.header, 'QlYC'); eq(r.back, { a: 1, lijst: [1, 2, 3] }); eq(r.iterV2, 600000);
  eq(r.backLegacy, { a: 1, lijst: [1, 2, 3] }); eq(r.iterLegacy, 200000); ok(r.wrong, 'fout wachtwoord moet falen');
});
test('geen scriptfouten bij navigatie door alle schermen en modals', async ({ page, errors }) => {
  for (const t of ['trends', 'prognose', 'vermogen', 'plan']) { await page.click('.nav-btn[data-s=analytics]'); await page.click('.an-tab[data-tab=' + t + ']'); }
  await page.evaluate(() => { openHoldingModal(); openAccountModal(); openEventModal(); openMetricDetail('health'); openMetricDetail('uitgegeven'); openQuickEntry(); });
  await page.evaluate(() => { closeDetailModal(); document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); showScreen('settings'); });
  eq(errors, []);
});

test('prognose: leert je ritme, robuust voor uitschieters, banden kloppen', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date()), cats = S.categories.filter(c => c.type === 'monthly'), echt = calcPace;
    const zet = (d, n) => { window.calcPace = () => ({ dayOfMonth: d, daysInMonth: n, pctElapsed: d / n, isCurrentMonth: true, daysLeft: n - d + 1 }); _invalidateCaches(); };
    const vulMaand = bedrag => { S.monthlyData[m] = {}; cats.forEach(c => { S.monthlyData[m][c.id] = bedrag * (c.budget / getMonthBudget()); }); _invalidateCaches(); };
    const niveau = _fcLevel(getMonthHistory(12).map((h, i) => ({ v: h.spent, age: i + 1 }))).L;

    // 1. Iemand die 60% in de eerste 4 dagen uitgeeft: herschrijf de (fictieve) historiek zo
    const verleden = S.transactions.filter(t => t.month < m);
    verleden.forEach((t, i) => { const d = new Date(t.ts); d.setDate(i % 5 < 3 ? 1 + (i % 4) : 8 + (i % 20)); t.ts = d.getTime(); });
    _invalidateCaches();
    const F4 = _fcProfile().F(4 / 30);
    zet(4, 30); vulMaand(niveau * F4);           // een doorsnee maand, op dag 4
    const vroeg = calcMonthEndForecast();
    const lineair = getMonthSpent(m) / (4 / 30);  // wat lineair doortrekken zou geven

    // 2. Eén extreme maand (5×) in de historiek mag het niveau nauwelijks verschuiven
    const vorige = mkd(new Date(new Date().getFullYear(), new Date().getMonth() - 3, 1));
    const bewaard = JSON.parse(JSON.stringify(S.monthlyData[vorige]));
    cats.forEach(c => { S.monthlyData[vorige][c.id] = (S.monthlyData[vorige][c.id] || 0) * 5; }); _invalidateCaches();
    const metUitschieter = _fcLevel(getMonthHistory(12).map((h, i) => ({ v: h.spent, age: i + 1 }))).L;
    S.monthlyData[vorige] = bewaard; _invalidateCaches();

    // 3. Banden: p10 ≤ punt ≤ p90, kans boven budget daalt als het budget stijgt, laat in de maand is "niets meer" mogelijk
    zet(15, 30); vulMaand(niveau * 0.5);
    const mid = calcMonthEndForecast();
    const kansen = [0.6, 0.9, 1.1, 1.5].map(f => _fcCore(getMonthSpent(m), _fcProfile().F(0.5), _fcLevel(getMonthHistory(12).map((h, i) => ({ v: h.spent, age: i + 1 }))), _fcProfile().c, _fcProfile().nTx).pOver(niveau * f));
    zet(29, 30); vulMaand(niveau);
    const laat = calcMonthEndForecast();
    window.calcPace = echt; _invalidateCaches();
    return { F4, vroeg: vroeg.point / niveau, lineair: lineair / niveau, verschuiving: metUitschieter / niveau,
      banden: mid.p10 <= mid.point && mid.point <= mid.p90, kansen, laatOnder: laat.p10 - getMonthSpent(m) };
  });
  ok(r.F4 > 0.35, `ritme niet geleerd: F(dag 4) = ${r.F4.toFixed(2)}`);
  ok(r.vroeg > 0.8 && r.vroeg < 1.3, `vroege prognose ${r.vroeg.toFixed(2)}× het niveau (lineair zou ${r.lineair.toFixed(2)}× geven)`);
  ok(r.verschuiving < 1.15, `één uitschietermaand verschuift het niveau met ${((r.verschuiving - 1) * 100).toFixed(0)}%`);
  ok(r.banden, 'p10 ≤ punt ≤ p90 geschonden');
  ok(r.kansen.every((k, i) => i === 0 || k <= r.kansen[i - 1] + 1e-9), 'kans boven budget moet dalen met hoger budget: ' + r.kansen.map(k => k.toFixed(2)));
  ok(Math.abs(r.laatOnder) < 0.5, 'op dag 29 moet "niets meer uitgeven" binnen de band vallen (p10 = besteed)');
});
test('wisselwerking: binnen de voorziening verandert niets, erboven telt één keer, in de juiste maand', async ({ page }) => {
  const r = await page.evaluate(() => {
    const nu = new Date(), y = nu.getFullYear(), m = mkd(nu);
    S.fixedPayments = []; _invalidateCaches();
    const s0 = getSaved(m);
    addFixedPayment('reizen_e', m, 500, 'Vlucht');            // voorziening 1200/jaar: ruim binnen
    const binnen = s0 - getSaved(m);
    // Overschrijding in een eerdere maand mag de huidige maand niet opnieuw raken
    S.fixedPayments = [{ id: 'x1', fixedId: 'onderhoud_e', month: _monthKey(y, 1), amount: 700, detail: 'Dak', ts: 1 }];
    const jan = getPotOverrun(_monthKey(y, 1)), feb = getPotOverrun(_monthKey(y, 2));
    S.fixedPayments.push({ id: 'x2', fixedId: 'onderhoud_e', month: _monthKey(y, 2), amount: 50, detail: 'Goot', ts: 2 });
    const feb2 = getPotOverrun(_monthKey(y, 2));
    // Kwartaalvat: een nieuw kwartaal begint weer op nul
    S.fixedPayments = [{ id: 'x3', fixedId: 'water', month: _monthKey(y, 3), amount: 120, detail: '', ts: 3 }, { id: 'x4', fixedId: 'water', month: _monthKey(y, 4), amount: 80, detail: '', ts: 4 }];
    return { binnen, jan, feb, feb2, q1: getPotOverrun(_monthKey(y, 3)), q2: getPotOverrun(_monthKey(y, 4)) };
  });
  eq(r, { binnen: 0, jan: 100, feb: 0, feb2: 50, q1: 30, q2: 0 });
});
test('wisselwerking: omschrijving herkennen en een uitgave omzetten naar een vat', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date());
    S.fixedPayments = []; _invalidateCaches();
    const opNaam = matchFixedItem('internet')?.item.id, onbekend = matchFixedItem('Leverancier Q');
    addFixedPayment('internet', m, 45, 'Leverancier Q');
    const geleerd = matchFixedItem('leverancier q')?.item.id, kort = matchFixedItem('le');
    // Een uitgave die per ongeluk in een maandbudget staat, omzetten
    addTransaction('c3', m, 80, 'Hotel'); _invalidateCaches();
    const tx = S.transactions.find(t => t.detail === 'Hotel' && t.month === m);
    const voor = { cat: getCatSpent('c3', m), maand: getMonthSpent(m), vat: getFixedPot('reizen_e', m).used };
    const gelukt = moveTxToPot(tx.id, 'reizen_e');
    const na = { cat: getCatSpent('c3', m), maand: getMonthSpent(m), vat: getFixedPot('reizen_e', m).used };
    const txTot = S.transactions.filter(t => t.month === m).reduce((s, t) => s + t.amount, 0);
    return { opNaam, onbekend, geleerd, kort, gelukt, dCat: voor.cat - na.cat, dMaand: voor.maand - na.maand, dVat: na.vat - voor.vat,
      weg: !S.transactions.some(t => t.id === tx.id), sync: Math.abs(txTot - na.maand) < 0.01, aan: getFixedItem('reizen_e').item.track === true };
  });
  eq(r, { opNaam: 'internet', onbekend: null, geleerd: 'internet', kort: null, gelukt: true, dCat: 80, dMaand: 80, dVat: 80, weg: true, sync: true, aan: true });
});
test('wisselwerking: voorstel in de invoer boekt op het vat, startscherm toont de vaten', async ({ page }) => {
  await page.evaluate(() => { S.fixedPayments = []; addFixedPayment('internet', mkd(new Date()), 45, 'Leverancier Q'); _invalidateCaches(); updateDash(); });
  ok(await page.locator('#d-pots .pot-row').count() >= 1, 'geen vaten op het startscherm');
  const m = await page.evaluate(() => mkd(new Date()));
  const voor = await page.evaluate(m => ({ spent: getMonthSpent(m), vat: getFixedPot('internet', m).used }), m);
  await page.click('#fab');
  await page.fill('#qa-c2', '45'); await page.fill('#qd-c2', 'Leverancier Q');
  await page.click('#qh-c2 .qe-pot-btn');
  ok(await page.locator('#qh-c2 .qe-pot-btn.on').count() === 1, 'rij niet omgezet naar het vat');
  await page.click('#qe-save');
  const na = await page.evaluate(m => ({ spent: getMonthSpent(m), vat: getFixedPot('internet', m).used }), m);
  eq([na.spent - voor.spent, na.vat - voor.vat], [0, 45], 'moet op het vat komen en niet in het maandbudget');
  // Zonder het voorstel aan te tikken blijft het een gewone uitgave
  await page.click('#fab');
  await page.fill('#qa-c2', '10'); await page.fill('#qd-c2', 'Leverancier Q');
  await page.click('#qe-save');
  const na2 = await page.evaluate(m => ({ spent: getMonthSpent(m), vat: getFixedPot('internet', m).used }), m);
  eq([Math.round(na2.spent - na.spent), na2.vat - na.vat], [10, 0], 'een voorstel mag nooit vanzelf boeken');
});
test('analyse: signalen en prognose delen één maat voor een gewone maand; vaten geven een signaal', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date()), cats = S.categories.filter(c => c.type === 'monthly'), echt = calcPace;
    window.calcPace = () => ({ dayOfMonth: 15, daysInMonth: 30, pctElapsed: 0.5, isCurrentMonth: true, daysLeft: 16 });
    S.monthlyData[m] = {}; cats.forEach(c => { S.monthlyData[m][c.id] = c.budget * 0.4; });
    // Eén extreme maand: een gewoon gemiddelde schuift mee, de gedeelde maat niet
    const k = mkd(new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1));
    cats.forEach(c => { S.monthlyData[k][c.id] = (S.monthlyData[k][c.id] || 0) * 6; });
    S.fixedPayments = [{ id: 'v1', fixedId: 'onderhoud_e', month: m, amount: 650, detail: 'Ketel', ts: 1 }];
    _invalidateCaches();
    const fc = calcMonthEndForecast(), lvl = calcHistLevel(), ruw = calcStats(getMonthHistory(12).map(h => h.spent));
    renderFcSignals();
    const txt = document.getElementById('fc-signals').textContent;
    window.calcPace = echt; _invalidateCaches();
    return { zelfde: Math.abs(fc.histMean - lvl.mean) < 0.01 && Math.abs(fc.histStd - lvl.std) < 0.01, robuust: lvl.std < ruw.std * 0.7, vat: /boven de voorziening/.test(txt) && /Onderhoud/.test(txt) };
  });
  eq(r, { zelfde: true, robuust: true, vat: true });
});
test('vat afronden: volledig betaald of rest vrij, per venster, en een nieuwe betaling heropent', async ({ page }) => {
  const r = await page.evaluate(() => {
    const nu = new Date(), y = nu.getFullYear(), m = mkd(nu), dec = _monthKey(y, 12), nov = _monthKey(y, 11);
    S.fixedPayments = []; S.fixedDone = {}; _invalidateCaches();
    // Maandvat: volledig betaald → het voorziene bedrag wordt bijgeboekt, niets komt vrij
    setPotDone('internet', m, 'paid');
    const net = getFixedPot('internet', m);
    // Jaarvat: 700 van 1200 betaald, klaar → 500 komt vrij, in december en nergens anders
    S.fixedPayments.push({ id: 'r1', fixedId: 'reizen_e', month: _monthKey(y, 3), amount: 700, detail: 'Reis', ts: 1 });
    const decVoor = getPotRelease(dec);
    setPotDone('reizen_e', nov, 'left');
    const vrij = { nov: getPotRelease(nov), dec: getPotRelease(dec), volgendJaar: getPotRelease(_monthKey(y + 1, 12)) };
    const klaarDitJaar = getFixedPot('reizen_e', dec).done, klaarVolgend = getFixedPot('reizen_e', _monthKey(y + 1, 1)).done;
    // Toch nog een betaling: het vat staat weer open en er komt niets meer vrij
    addFixedPayment('reizen_e', dec, 100, 'Nagekomen');
    const na = { done: getFixedPot('reizen_e', dec).done, dec: getPotRelease(dec) };
    // Oude opgeslagen data zonder het veld blijft werken
    const oud = JSON.parse(JSON.stringify(S)); delete oud.fixedDone; delete S.fixedDone; hydrateState(oud);
    return { netUsed: net.used, netDone: net.done, netVrij: getPotRelease(m) , decVoor, vrij, klaarDitJaar, klaarVolgend, na, hydrate: JSON.stringify(S.fixedDone) };
  });
  eq(r, { netUsed: 45, netDone: true, netVrij: 0, decVoor: 0, vrij: { nov: 0, dec: 500, volgendJaar: 0 }, klaarDitJaar: true, klaarVolgend: false, na: { done: false, dec: 0 }, hydrate: '{}' });
});
test('vat afronden: bevestigen via het scherm telt de rest bij de buffer', async ({ page }) => {
  // Kwartaalvat Water (90): 40 betaald. Zet de klok op de laatste maand van het kwartaal door het venster te kiezen.
  const r0 = await page.evaluate(() => { S.fixedDone = {}; S.fixedPayments = S.fixedPayments.filter(p => p.fixedId === 'water'); _invalidateCaches(); updateDash();
    const m = mkd(new Date()), pot = getFixedPot('water', m); return { m, laatste: pot.win.to === m, saved: getSaved(m), left: pot.left }; });
  await page.evaluate(() => openMetricDetail('vast'));
  await page.click('#vat-water .vat-done');
  await page.click('#pd-left');
  const r1 = await page.evaluate(m => ({ done: getFixedPot('water', m).done, saved: getSaved(m), knop: document.querySelector('#vat-water .vat-done.on') !== null, home: document.querySelector('#d-pots .pot-row.done') !== null }), r0.m);
  ok(r1.done && r1.knop && r1.home, 'vat niet als afgerond getoond: ' + JSON.stringify(r1));
  eq(Math.round((r1.saved - r0.saved) * 100) / 100, r0.laatste ? r0.left : 0, 'de rest komt alleen in de laatste maand van het venster bij de buffer');
});
test('jaaroverzicht: jaarbedragen, echte betalingen bij vaten, aanname bij de rest', async ({ page }) => {
  const r = await page.evaluate(() => {
    const nu = new Date(), y = nu.getFullYear(), frac = (nu.getMonth() + 1) / 12;
    S.fixedPayments = [
      { id: 'j1', fixedId: 'reizen_e', month: _monthKey(y, 2), amount: 700, detail: 'Reis', ts: 1 },
      { id: 'j2', fixedId: 'water', month: _monthKey(y, 1), amount: 100, detail: '', ts: 2 },
      { id: 'j3', fixedId: 'reizen_e', month: _monthKey(y - 1, 6), amount: 999, detail: 'Vorig jaar', ts: 3 },
    ];
    S.fixedDone = {}; _invalidateCaches();
    const d = getFixedYear(y), vorig = getFixedYear(y - 1);
    const vind = (a, id) => a.find(x => x.item.id === id);
    const jaarVast = getFixedCosts() * 12;
    return { cap: Math.round(d.cap), jaarVast: Math.round(jaarVast),
      reizen: [vind(d.vat, 'reizen_e').cap, vind(d.vat, 'reizen_e').paid], water: [vind(d.vat, 'water').cap, vind(d.vat, 'water').paid],
      huurAuto: Math.abs(vind(d.auto, 'huur').paid - 850 * 12 * frac) < 0.01, huurCap: vind(d.auto, 'huur').cap,
      vorigReizen: vind(vorig.vat, 'reizen_e').paid, vorigFrac: vorig.frac };
  });
  eq(r.cap, r.jaarVast, 'jaartotaal moet 12× de maandelijkse vaste kosten zijn');
  eq([r.reizen, r.water, r.huurCap, r.huurAuto, r.vorigReizen, r.vorigFrac], [[1200, 700], [360, 100], 10200, true, 999, 1]);
  await page.evaluate(() => { updateDash(); });
  await page.click('#d-pots .fy-link');
  ok(await page.locator('#detail-modal-body .fy-row').count() >= 3, 'jaaroverzicht toont geen balken');  await page.evaluate(() => closeDetailModal());
  // Ook in Analyse → Trends, met dezelfde cijfers
  await page.click('.nav-btn[data-s=analytics]'); await page.click('.an-tab[data-tab=trends]');
  const kaart = await page.evaluate(() => { const d = getFixedYear(new Date().getFullYear()); return { tekst: document.querySelector('#yr-fixed .fy-head').textContent, verwacht: fmt(Math.round(d.vatPaid + d.autoPaid)) + ' / ' + fmt(Math.round(d.cap)), rijen: document.querySelectorAll('#yr-fixed .fy-mini-row').length }; });
  ok(kaart.tekst.includes(kaart.verwacht) && kaart.rijen >= 2, 'kaart in Analyse wijkt af: ' + JSON.stringify(kaart));
  await page.click('#yr-fixed .fy-card');
  ok(await page.locator('#detail-modal-body .fy-row').count() >= 3, 'kaart opent het volledige overzicht niet');
});
test('automatisch afboeken: vanaf de ingestelde dag, één keer per maand, bedrag van dat moment', async ({ page }) => {
  const r = await page.evaluate(() => {
    const nu = new Date(), y = nu.getFullYear(), mnd = nu.getMonth() + 1, m = _monthKey(y, mnd), dag = nu.getDate();
    const vorige = new Date(y, mnd - 2, 1), vm = _monthKey(vorige.getFullYear(), vorige.getMonth() + 1);
    S.fixedPayments = []; S.fixedDone = {}; _invalidateCaches();
    const huur = getFixedItem('huur').item, n = id => S.fixedPayments.filter(p => p.fixedId === id);
    // Vandaag of eerder → meteen geboekt; twee keer draaien mag niets verdubbelen
    saveFixedItemSettings('huur', { amount: 850, mode: 'vast', day: 1, indexMonth: 0 });
    applyAutoPayments(); applyAutoPayments();
    const eerst = n('huur').map(p => [p.month, p.amount, p.auto]);
    const gespaardGelijk = getPotOverrun(m);
    // Gemiste maand wordt ingehaald, tegen het bedrag van nu; daarna indexeren verandert het verleden niet
    huur.auto.since = vm; applyAutoPayments();
    const ingehaald = n('huur').length;
    saveFixedItemSettings('huur', { amount: 900, mode: 'vast', day: 1, indexMonth: 0 });
    const naIndex = n('huur').map(p => p.amount).sort();
    // Verwijderen: komt niet terug
    deleteFixedPayment(n('huur').find(p => p.month === m).id); applyAutoPayments();
    const naWis = n('huur').filter(p => p.month === m).length;
    // Dag nog niet bereikt → nog niets (alleen te testen als er nog een latere dag in de maand is)
    const dim = new Date(y, mnd, 0).getDate(); let later = null;
    if (dag < dim) { saveFixedItemSettings('internet', { amount: 45, mode: 'vast', day: dim, indexMonth: 0 }); later = n('internet').length; }
    // Al handmatig betaald deze maand → niet nog eens
    addFixedPayment('gsm', m, 15, 'Zelf'); saveFixedItemSettings('gsm', { amount: 15, mode: 'vast', day: 1, indexMonth: 0 });
    // Kwartaalpost: automatisch wordt geweigerd
    saveFixedItemSettings('water', { amount: 90, mode: 'vast', day: 1, indexMonth: 0 });
    return { eerst, gespaardGelijk, ingehaald, naIndex, naWis, later, gsm: n('gsm').length, water: !!getFixedItem('water').item.auto, m };
  });
  eq(r.eerst, [[r.m, 850, true]], 'één automatische betaling van het volle bedrag');
  eq([r.gespaardGelijk, r.ingehaald, r.naIndex, r.naWis, r.gsm, r.water], [0, 2, [850, 850], 0, 1, false]);
  ok(r.later === null || r.later === 0, 'mag niet boeken vóór de ingestelde dag');
});
test('indexering: herinnering vanaf de maand, weg na aanpassen, via het scherm in te stellen', async ({ page }) => {
  const r = await page.evaluate(() => {
    const nu = new Date(), mnd = nu.getMonth() + 1, it = getFixedItem('huur').item;
    saveFixedItemSettings('huur', { amount: 850, mode: 'vast', day: 0, indexMonth: mnd });       // deze maand → meteen herinneren
    const nuDue = indexDue(it);
    saveFixedItemSettings('huur', { amount: 870, mode: 'vast', day: 0, indexMonth: mnd });       // bedrag aangepast → klaar voor dit jaar
    const naAanpassen = indexDue(it), bedrag = it.amount;
    const gsm = getFixedItem('gsm').item; let voorbij = null;
    if (mnd > 1) { saveFixedItemSettings('gsm', { amount: 15, mode: 'vast', day: 0, indexMonth: mnd - 1 }); voorbij = indexDue(gsm); }
    it.indexDone = nu.getFullYear() - 1;                                                         // volgend jaar komt ze terug
    return { nuDue, naAanpassen, bedrag, voorbij, terug: indexDue(it) };
  });
  eq([r.nuDue, r.naAanpassen, r.bedrag, r.terug], [true, false, 870, true]);
  ok(r.voorbij === null || r.voorbij === false, 'een maand die dit jaar al voorbij is, mag niet meteen herinneren');
  // Via het scherm: herinnering staat op het startscherm, instelvenster zet automatisch aan
  await page.evaluate(() => updateDash());
  ok(await page.locator('#d-pots .vat-idx').count() === 1, 'herinnering ontbreekt op het startscherm');
  await page.evaluate(() => openMetricDetail('vast'));
  await page.click('button[aria-label="GSM instellen"]');
  await page.fill('#fs-day', '1'); await page.click('#fs-save');
  const na = await page.evaluate(() => ({ auto: getFixedItem('gsm').item.auto?.day, n: S.fixedPayments.filter(p => p.fixedId === 'gsm' && p.auto).length, rij: !!document.getElementById('vat-gsm') }));
  eq(na, { auto: 1, n: 1, rij: true }, 'instellen via het scherm');
  // Soort wisselen naar raming: geen automatische betaling meer, wel op het startscherm
  await page.click('button[aria-label="Gas instellen"]');
  await page.click('[data-fsmode=raming]'); await page.click('#fs-save');
  const r2 = await page.evaluate(() => { updateDash(); const g = getFixedItem('gas').item, h = getFixedItem('gsm').item;
    return { gasRaming: isEstimate(g), gsmRaming: isEstimate(h), gasHome: !!document.querySelector('#d-pots .pot-row[data-pid=gas]'), gsmHome: !!document.querySelector('#d-pots .pot-row[data-pid=gsm]') }; });
  eq(r2, { gasRaming: true, gsmRaming: false, gasHome: true, gsmHome: false }, 'raming staat op het startscherm, een vast bedrag niet');
});
test('schrapbaar: verdeling telt op tot de vaste kosten en verandert verder niets', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date()), s0 = getFixedSplit(), saved0 = getSaved(m), vast0 = getFixedCosts();
    saveFixedItemSettings('internet', { amount: 45, mode: 'vast', day: 0, indexMonth: 0, optional: true });   // 45/m
    saveFixedItemSettings('reizen_e', { amount: 1200, mode: 'raming', day: 0, indexMonth: 0, optional: true }); // 100/m
    const s1 = getFixedSplit();
    saveFixedItemSettings('internet', { amount: 45, mode: 'vast', day: 0, indexMonth: 0 });                    // zonder 'optional' blijft de stand staan
    return { voor: [s0.optional, Math.abs(s0.must - vast0) < 0.01], na: [s1.optional, Math.abs(s1.total - vast0) < 0.01], gelijk: getSaved(m) === saved0 && getFixedCosts() === vast0,
      blijft: getFixedItem('internet').item.optional, raming: isEstimate(getFixedItem('reizen_e').item) };
  });
  eq(r, { voor: [0, true], na: [145, true], gelijk: true, blijft: true, raming: true });
  await page.evaluate(() => openMetricDetail('vast'));
  ok(await page.locator('.fx-split').count() === 1 && await page.locator('.fx-opt').count() === 2, 'verdeling of markering ontbreekt bij Vast');
  await page.click('button[aria-label="Internet instellen"]'); await page.click('#fs-opt'); await page.click('#fs-save');
  eq(await page.evaluate(() => [getFixedItem('internet').item.optional, getFixedSplit().optional]), [false, 100], 'uitzetten via het scherm');
});
test('afronden: op de cent zoals op papier, duizendtallen gelezen, geen rekenstaartjes', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = mkd(new Date());
    const rond = [1.005, 12.345, 2.675, 0.125, 10.004, 19.999, -1.005, 0, 1234.5].map(round2);
    const lees = ['12,345', '1,005', '1.250,50', '1.250', '12.5', '0,1+0,2', '10/3', '2,675*1', '€ 45,678', '1.234.567,891'].map(v => calc(v) ?? round2(parseDec(v)));
    // Optellen laat niets achter: 0,1 + 0,2 + drie keer 0,335
    S.monthlyData[m] = {}; S.transactions = S.transactions.filter(t => t.month !== m); _invalidateCaches();
    addTransaction('c1', m, 0.1, 'a'); addTransaction('c1', m, 0.2, 'b'); [1, 2, 3].forEach(i => addTransaction('c1', m, 0.335, 'c' + i));
    const som = getCatSpent('c1', m), txs = S.transactions.filter(t => t.month === m).map(t => t.amount);
    return { rond, lees, som, txs, veld: inputDec(0.1 + 0.2), veld2: inputDec(1250.5) };
  });
  eq(r.rond, [1.01, 12.35, 2.68, 0.13, 10, 20, -1.01, 0, 1234.5], 'round2');
  eq(r.lees, [12.35, 1.01, 1250.5, 1250, 12.5, 0.3, 3.33, 2.68, 45.68, 1234567.89], 'invoer lezen');
  eq([r.som, r.txs, r.veld, r.veld2], [1.32, [0.1, 0.2, 0.34, 0.34, 0.34], '0,3', '1250,5']);
  // Via het scherm: 12,345 intikken wordt 12,35; een som in het veld komt terug met een komma
  await page.click('#fab');
  await page.fill('#qa-c2', '12,345'); await page.fill('#qd-c2', 'Test'); await page.click('#qe-save');
  const opgeslagen = await page.evaluate(() => S.transactions.find(t => t.detail === 'Test').amount);
  eq(opgeslagen, 12.35, 'ingetikt bedrag op de cent');
  await page.click('#fab'); await page.fill('#qa-c2', '12+4,505'); await page.press('#qa-c2', 'Enter');
  eq(await page.inputValue('#qa-c2'), '16,51', 'uitkomst van de rekenbalk: komma en op de cent');
});
test('app-installatie: manifest geldig, service worker actief, opent offline', async ({ page }) => {
  const man = await page.evaluate(async () => {
    const href = document.querySelector('link[rel=manifest]').href;
    const m = await (await fetch(href)).json();
    const icons = await Promise.all(m.icons.map(async i => (await fetch(new URL(i.src, href))).ok));
    return { display: m.display, start: m.start_url, maskable: m.icons.some(i => i.purpose === 'maskable'), big: m.icons.some(i => i.sizes === '512x512'), icons };
  });
  eq(man, { display: 'standalone', start: './', maskable: true, big: true, icons: [true, true, true] }, 'manifest');
  const active = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
  ok(active, 'service worker niet actief');
  // Herladen zonder netwerk: de app moet uit de cache komen en de data uit localStorage tonen
  await page.reload({ waitUntil: 'networkidle' });
  await page.context().setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const r = await page.evaluate(() => ({ init: !!S.init, dash: document.getElementById('dashboard').classList.contains('active') }));
  await page.context().setOffline(false);
  eq(r, { init: true, dash: true }, 'offline opstart');
});

(async () => {
  const server = http.createServer((req, res) => {
    const f = path.join(ROOT, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port; const url = `http://127.0.0.1:${port}/index.html`;
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  let failed = 0;
  for (const t of tests) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'nl-BE' });
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/cdn\.jsdelivr|ERR_FAILED|Failed to load resource/.test(m.text())) errors.push('CONSOLE ' + m.text()); });
    await page.route('https://cdn.jsdelivr.net/**', r => r.abort());
    try {
      await page.goto(url); await page.evaluate(s => localStorage.setItem('buddy-budget-v5', JSON.stringify(s)), build());
      await page.goto(url, { waitUntil: 'networkidle' });
      await t.fn({ page, errors });
      if (errors.length) throw new Error('scriptfouten: ' + errors.join(' | '));
      console.log('  ✓ ' + t.name);
    } catch (e) { failed++; console.log('  ✗ ' + t.name + '\n      ' + (e.message || e)); }
    await ctx.close();
  }
  await browser.close(); server.close();
  console.log(`\n${tests.length - failed}/${tests.length} tests geslaagd`);
  process.exit(failed ? 1 : 0);
})();
