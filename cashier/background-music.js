(() => {
  'use strict';

  const audio = new Audio('/sound/bg/bgsd.mp3');
  const button = document.createElement('button');
  const isDisplayPage = /\/display\.html$/i.test(window.location.pathname);
  let mutedByUser = !isDisplayPage;

  audio.loop = true;
  audio.preload = 'auto';
  audio.volume = 0.3;

  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.style.cssText = [
    'position:fixed',
    'right:12px',
    'bottom:12px',
    'z-index:20000',
    'padding:8px 12px',
    'border:1px solid #ffffff55',
    'border-radius:8px',
    'background:#111d',
    'color:#fff',
    'font:600 12px/1.2 Arial,sans-serif',
    'cursor:pointer'
  ].join(';');

  function setButton(label, playing) {
    button.textContent = label;
    button.title = label;
    button.setAttribute('aria-pressed', String(playing));
  }

  async function startMusic() {
    if (mutedByUser) return;
    try {
      await audio.play();
      setButton('♫ Background sound · Mute', true);
    } catch (error) {
      if (error.name === 'NotAllowedError') {
        setButton('♫ Tap to enable background sound', false);
      } else {
        console.error('Could not play cashier game background sound:', error);
        setButton('Background sound unavailable', false);
      }
    }
  }

  button.addEventListener('click', () => {
    if (!audio.paused) {
      mutedByUser = true;
      audio.pause();
      setButton('♫ Enable background sound', false);
      return;
    }
    mutedByUser = false;
    void startMusic();
  });

  function resumeAfterGesture(event) {
    if (event.target === button || mutedByUser || !audio.paused) return;
    void startMusic();
  }

  document.addEventListener('pointerdown', resumeAfterGesture, true);
  document.addEventListener('keydown', resumeAfterGesture, true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !mutedByUser && audio.paused) void startMusic();
  });
  setButton('♫ Enable background sound', false);
  document.body.appendChild(button);
  if (!mutedByUser) void startMusic();
})();
