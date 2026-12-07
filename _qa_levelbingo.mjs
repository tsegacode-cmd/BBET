export default async function run(page, ui) {
  // Seed a wallet + user like a logged-in player.
  await page.evaluate(() => {
    const user = JSON.stringify({ username: 'TesterKing', balance: 25000 });
    localStorage.setItem('currentUser', user);
    sessionStorage.setItem('currentUser', user);
    localStorage.removeItem('levelBingoTournament');
  });

  // Select page: pick cartela #7 and book it.
  await page.goto('http://localhost:3000/levelbingo/select/index.html?level=1');
  await page.waitForSelector('.card-cell');
  await page.click('.card-cell[data-card="7"]');
  const afterSelect = await page.evaluate(() => ({
    selected: document.getElementById('infoSelected').textContent,
    cost: document.getElementById('infoCost').textContent,
    confirmDisabled: document.getElementById('confirmBtn').disabled
  }));

  await page.click('#confirmBtn');
  await page.waitForTimeout(200);
  const afterBook = await page.evaluate(() => ({
    booked: document.getElementById('confirmBtn').classList.contains('booked'),
    playDisabled: document.getElementById('playBtn').disabled,
    stored: !!localStorage.getItem('levelBingoCardData')
  }));

  // Play page — copy the stored card data onto the play page's origin first
  const stored = await page.evaluate(() => localStorage.getItem('levelBingoCardData'));
  const game = await page.evaluate(() => localStorage.getItem('levelBingoGameData'));
  await page.goto('http://localhost:3000/levelbingo/play/index.html?level=1');
  await page.evaluate((d) => {
    localStorage.setItem('levelBingoCardData', d.card);
    localStorage.setItem('levelBingoGameData', d.game);
  }, { card: stored, game: game });
  await page.reload();
  await page.waitForSelector('#cardGrid');
  const onPlay = await page.evaluate(() => ({
    url: location.pathname,
    cells: document.querySelectorAll('.c-cell').length,
    cartela: document.getElementById('cartelaNum').textContent,
    opp: document.getElementById('sOpp').textContent
  }));

  // Wait for the countdown + a few calls to happen.
  await page.waitForTimeout(6000);
  const during = await page.evaluate(() => ({
    status: document.getElementById('sStatus').textContent,
    call: document.getElementById('sCall').textContent,
    called: document.querySelectorAll('.num.called').length,
    marked: document.querySelectorAll('.c-cell.marked').length
  }));

  return { afterSelect, afterBook, onPlay, during };
}
