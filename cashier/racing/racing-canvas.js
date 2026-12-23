(() => {
  'use strict';

  const colors = ['#55d8ff', '#ffd166', '#ff6b8a', '#b69cff', '#83ee9d', '#ff9d55'];

  function drawRunner(context, game, index, runner, x, y, scale, moving) {
    const color = colors[index % colors.length];
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    if (moving) {
      context.strokeStyle = `${color}66`;
      context.lineWidth = 3;
      context.beginPath();
      context.moveTo(-44, 2);
      context.lineTo(-72 - (index % 3) * 10, 2);
      context.stroke();
    }
    context.shadowColor = `${color}88`;
    context.shadowBlur = 12;
    if (game === 'car') {
      context.fillStyle = '#141a25';
      context.beginPath();
      context.arc(-13, 9, 6, 0, Math.PI * 2);
      context.arc(18, 9, 6, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(-32, 1);
      context.lineTo(-22, -9);
      context.lineTo(9, -9);
      context.lineTo(26, -1);
      context.lineTo(31, 5);
      context.lineTo(30, 8);
      context.lineTo(-31, 8);
      context.closePath();
      context.fill();
      context.fillStyle = '#b7edff';
      context.beginPath();
      context.moveTo(-15, -7);
      context.lineTo(-7, -15);
      context.lineTo(8, -15);
      context.lineTo(18, -7);
      context.closePath();
      context.fill();
      context.fillStyle = '#fff';
      context.fillRect(25, 0, 3, 3);
    } else {
      context.fillStyle = color;
      context.beginPath();
      context.ellipse(-4, 0, 22, game === 'horse' ? 8 : 9, 0, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      if (game === 'horse') {
        context.moveTo(6, -4);
        context.lineTo(14, -17);
        context.lineTo(23, -22);
        context.lineTo(31, -17);
        context.lineTo(25, -10);
        context.lineTo(19, -6);
      } else {
        context.moveTo(8, -5);
        context.lineTo(19, -12);
        context.lineTo(29, -9);
        context.lineTo(25, -3);
        context.lineTo(18, 1);
      }
      context.closePath();
      context.fill();
      context.strokeStyle = color;
      context.lineWidth = 3;
      context.lineCap = 'round';
      const stride = moving ? Math.sin(Date.now() / 70 + index) * 4 : 0;
      [-17, -4, 10, 19].forEach((leg, legIndex) => {
        context.beginPath();
        context.moveTo(leg, 4);
        context.lineTo(leg + (legIndex % 2 ? stride : -stride), 14);
        context.stroke();
      });
      context.beginPath();
      context.moveTo(-23, -1);
      context.quadraticCurveTo(-34, -9, -32, -15);
      context.stroke();
    }
    context.restore();
  }

  function draw(canvas, game, round, serverOffset) {
    const context = canvas.getContext('2d');
    if (!context || !canvas.width || !round) return;
    const width = canvas.width;
    const height = canvas.height;
    const scale = width / 1200;
    context.clearRect(0, 0, width, height);
    const sky = context.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#071526');
    sky.addColorStop(.52, '#172c3c');
    sky.addColorStop(1, '#1b493d');
    context.fillStyle = sky;
    context.fillRect(0, 0, width, height);
    for (let index = 0; index < 10; index += 1) {
      const x = index * width / 9;
      const beam = context.createRadialGradient(x, height * .12, 0, x, height * .12, width * .13);
      beam.addColorStop(0, 'rgba(255,255,255,.17)');
      beam.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = beam;
      context.fillRect(x - width * .13, 0, width * .26, height * .56);
    }
    context.fillStyle = '#122a2a';
    for (let index = 0; index < 42; index += 1) {
      const x = index * width / 40;
      const tower = 20 + ((index * 37) % 46) * scale;
      context.fillRect(x, height * .18 - tower, width / 70, tower);
      context.fillStyle = index % 2 ? '#f5ce70' : '#93dcff';
      context.fillRect(x + 2, height * .18 - tower + 7, 3 * scale, 3 * scale);
      context.fillStyle = '#122a2a';
    }

    const top = height * .2;
    const laneHeight = height * .105;
    const trackBottom = top + laneHeight * 6;
    context.fillStyle = '#26323a';
    context.beginPath();
    context.moveTo(0, top - 8 * scale);
    context.lineTo(width, top + 56 * scale);
    context.lineTo(width, trackBottom + 10 * scale);
    context.lineTo(0, trackBottom + 8 * scale);
    context.closePath();
    context.fill();
    for (let lane = 0; lane < 6; lane += 1) {
      const y = top + lane * laneHeight;
      context.fillStyle = lane % 2 ? '#303d45' : '#37434a';
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y + 56 * scale);
      context.lineTo(width, y + laneHeight + 56 * scale);
      context.lineTo(0, y + laneHeight);
      context.closePath();
      context.fill();
      context.strokeStyle = 'rgba(255,255,255,.25)';
      context.setLineDash([12 * scale, 14 * scale]);
      context.lineWidth = Math.max(1, scale);
      context.beginPath();
      context.moveTo(0, y + laneHeight);
      context.lineTo(width, y + laneHeight + 56 * scale);
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = 'rgba(255,255,255,.65)';
      context.font = `700 ${Math.max(12 * scale, 9)}px Arial`;
      context.fillText(String(lane + 1), 18 * scale, y + laneHeight * .67);
    }

    context.strokeStyle = '#f8fafc';
    context.lineWidth = 5 * scale;
    context.beginPath();
    context.moveTo(width * .86, top + 25 * scale);
    context.lineTo(width * .86, trackBottom + 25 * scale);
    context.stroke();
    for (let row = 0; row < 8; row += 1) {
      context.fillStyle = row % 2 ? '#121820' : '#fff';
      context.fillRect(width * .856, top + 25 * scale + row * 9 * scale,
        12 * scale, 9 * scale);
    }

    context.fillStyle = 'rgba(4,12,20,.75)';
    context.beginPath();
    context.roundRect(width * .045, height * .035, width * .91, height * .105, 12 * scale);
    context.fill();
    context.fillStyle = '#c9d8e6';
    context.font = `700 ${Math.max(13 * scale, 10)}px Arial`;
    context.fillText(round.gameLabel.toUpperCase(), width * .07, height * .075);
    context.fillStyle = '#fff';
    context.font = `800 ${Math.max(20 * scale, 13)}px Arial`;
    context.fillText(`RACE ${window.formatCashierRoundId(round.round)}`, width * .07, height * .12);

    const elapsed = Math.max(0, Math.min(20_000,
      Date.now() + serverOffset - (round.startedAt + 60_000)));
    const raceProgress = round.phase === 'betting' ? 0
      : round.phase === 'result' ? 1 : elapsed / 20_000;
    const order = round.finishOrder || round.racers.map(runner => runner.key);
    round.racers.forEach((runner, index) => {
      const rank = Math.max(0, order.indexOf(runner.key));
      const progress = round.phase === 'betting' ? 0
        : round.phase === 'result' ? Math.max(.58, 1 - rank * .065)
          : Math.min(.98, raceProgress * (1 - rank * .055));
      const x = (58 + progress * 900) * scale;
      const y = (top + index * laneHeight + laneHeight * .58 + progress * 56) * scale;
      const runnerScale = Math.max(scale, .55);
      drawRunner(context, game, index, runner, x, y, runnerScale, round.phase === 'racing');
      context.fillStyle = '#fff';
      context.font = `700 ${Math.max(11 * scale, 9)}px Arial`;
      context.fillText(runner.name.toUpperCase(),
        Math.min(width - 80 * scale, x + 36 * runnerScale), y + 4 * scale);
    });

    if (round.phase === 'betting') {
      context.fillStyle = 'rgba(4,10,19,.58)';
      context.fillRect(0, height * .79, width, height * .15);
      context.fillStyle = '#d6e7f2';
      context.font = `700 ${Math.max(15 * scale, 11)}px Arial`;
      context.textAlign = 'center';
      context.fillText('PLACE YOUR BET BEFORE THE GATES OPEN', width / 2, height * .88);
      context.textAlign = 'left';
    }
    if (round.phase === 'result') {
      const winner = round.racers.find(runner => runner.key === round.winner);
      if (winner) {
        context.fillStyle = 'rgba(6,17,25,.86)';
        context.beginPath();
        context.roundRect(width * .32, height * .34, width * .36, height * .18, 18 * scale);
        context.fill();
        context.fillStyle = '#ffe08a';
        context.textAlign = 'center';
        context.font = `900 ${Math.max(28 * scale, 16)}px Arial`;
        context.fillText(`${winner.name.toUpperCase()} WINS`, width / 2, height * .45);
        context.font = `700 ${Math.max(12 * scale, 10)}px Arial`;
        context.fillStyle = '#d6e7f2';
        context.fillText('OFFICIAL RACE RESULT', width / 2, height * .49);
        context.textAlign = 'left';
      }
    }
  }

  function resize(canvas) {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(rect.width * ratio));
    canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  }

  window.RaceCanvas = { draw, resize };
})();
