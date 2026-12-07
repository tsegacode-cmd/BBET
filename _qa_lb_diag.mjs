export default async function run(page, ui) {
  await page.goto('http://localhost:3000/levelbingo/play/index.html?level=1', { waitUntil: 'load' });
  await page.evaluate(() => {
    const card = { cardId: 7, level: 1, columnNumbers: [[10, 1, 7, 14, 3], [21, 28, 30, 19, 27], [43, 44, 41, 34, 32], [50, 46, 59, 48, 52], [67, 72, 61, 73, 69]] };
    const game = { level: 1, cardId: 7, stake: 10, opponent: 'Abebe_King', prize: 500 };
    localStorage.setItem('levelBingoCardData', JSON.stringify(card));
    localStorage.setItem('levelBingoGameData', JSON.stringify(game));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1500);

  // Report what the page computed, without relying on globals.
  return await page.evaluate(() => {
    const grid = document.getElementById('cardGrid');
    return {
      gridExists: !!grid,
      gridChildren: grid ? grid.childElementCount : -1,
      cardDataRaw: localStorage.getItem('levelBingoCardData'),
      cellsNow: document.querySelectorAll('.c-cell').length,
      boardNums: document.querySelectorAll('.num').length
    };
  });
}
