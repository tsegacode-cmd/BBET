export default async function run(page, ui) {
  // Put a valid booked card + game data in place, exactly as the select page would.
  await page.goto('http://localhost:3000/levelbingo/play/index.html?level=1', { waitUntil: 'load' });
  await page.evaluate(() => {
    const card = { cardId: 7, level: 1, columnNumbers: [[10, 1, 7, 14, 3], [21, 28, 30, 19, 27], [43, 44, 41, 34, 32], [50, 46, 59, 48, 52], [67, 72, 61, 73, 69]] };
    const game = { level: 1, cardId: 7, stake: 10, opponent: 'Abebe_King', prize: 500, username: 'TesterKing' };
    localStorage.setItem('levelBingoCardData', JSON.stringify(card));
    localStorage.setItem('levelBingoGameData', JSON.stringify(game));
  });
  await page.reload({ waitUntil: 'load' });

  await page.waitForSelector('.c-cell', { timeout: 10000 });
  const initial = await page.evaluate(() => ({
    cells: document.querySelectorAll('.c-cell').length,
    cartela: document.getElementById('cartelaNum').textContent,
    opp: document.getElementById('sOpp').textContent,
    stake: document.getElementById('sStake').textContent,
    prize: document.getElementById('sPrize').textContent,
    freeSpace: !!document.querySelector('.c-cell.free')
  }));

  // Wait through the 3-2-1 countdown and several calls.
  await page.waitForTimeout(7000);
  const during = await page.evaluate(() => ({
    status: document.getElementById('sStatus').textContent,
    lastCall: document.getElementById('sCall').textContent,
    calledBalls: document.querySelectorAll('.num.called').length,
    markedOnCard: document.querySelectorAll('.c-cell.marked').length
  }));

  return { initial, during };
}