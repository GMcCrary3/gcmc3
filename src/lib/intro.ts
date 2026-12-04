/**
 * The opening: "The Artist's Gift", letter by letter, on black.
 *
 * Timing is computed from the poem itself so the whole sequence lasts
 * `totalSeconds` from the first letter to the start of the dissolve: a short
 * opening beat, the poem typed with natural pauses at line and stanza breaks,
 * then a hold on the final line. Everything is driven by one clock that only
 * advances while not paused, so pause/resume is exact. The optional
 * soundtrack follows that clock.
 *
 * Self-contained (no imports): the same code runs on the site and in the
 * standalone review preview.
 */
export type IntroConfig = {
  totalSeconds: number;
  holdEndSeconds: number;
  skipHoldSeconds: number;
  dissolveSeconds: number;
  oncePerSession: boolean;
};
export type IntroPoem = { title: string; lines: string[] };

const START_BEAT = 900; // ms of black before the first letter
const AFTER_TITLE = 1400;
const LINE_GAP = 1; // weights: a line break is a short breath,
const STANZA_GAP = 3; // a stanza break a longer one

export function startIntro(root: HTMLElement, poem: IntroPoem, cfg: IntroConfig, onDone?: () => void) {
  const stage = root.querySelector<HTMLElement>('[data-intro-stage]')!;
  const pauseBtn = root.querySelector<HTMLButtonElement>('[data-intro-pause]')!;
  const skipBtn = root.querySelector<HTMLButtonElement>('[data-intro-skip]')!;
  const enterBtn = root.querySelector<HTMLButtonElement>('[data-intro-enter]')!;
  const status = root.querySelector<HTMLElement>('[data-intro-status]')!;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- build the text, every character pre-placed (no layout shift) ---- */
  const chars: HTMLSpanElement[] = [];
  const gaps: number[] = []; // gap weight before each character (0 = none)
  const addLine = (container: HTMLElement, text: string, cls: string, gapBefore: number) => {
    const p = document.createElement('span');
    p.className = cls;
    [...text].forEach((ch, i) => {
      const s = document.createElement('span');
      s.className = 'c';
      s.textContent = ch;
      p.append(s);
      chars.push(s);
      gaps.push(i === 0 ? gapBefore : 0);
    });
    container.append(p);
  };
  stage.replaceChildren();
  const title = document.createElement('p');
  title.className = 'intro-title';
  addLine(title, poem.title, 'l', 0);
  stage.append(title);
  let stanza = document.createElement('p');
  stanza.className = 'intro-stanza';
  stage.append(stanza);
  let pending = -1; // -1: first line after the title
  // The final line is written separately: large, red, by hand, across the poem.
  const lastIndex = poem.lines.map((l) => l.trim() !== '').lastIndexOf(true);
  const final = document.createElement('p');
  final.className = 'intro-final';
  poem.lines.forEach((line, i) => {
    if (!line.trim()) {
      if (stanza.childNodes.length) {
        stanza = document.createElement('p');
        stanza.className = 'intro-stanza';
        stage.append(stanza);
      }
      pending = STANZA_GAP;
      return;
    }
    addLine(i === lastIndex ? final : stanza, line, 'l', pending === -1 ? -1 : pending || LINE_GAP);
    pending = 0;
  });
  if (!stanza.childNodes.length) stanza.remove();
  stage.append(final);
  const lastLine = final;

  /* ---- schedule: when each character appears ---- */
  const typingEnd = cfg.totalSeconds * 1000 - cfg.holdEndSeconds * 1000;
  const fixed = START_BEAT + AFTER_TITLE;
  const gapUnits = gaps.reduce((a, g) => a + (g > 0 ? g : 0), 0);
  // Characters and gap units share the remaining time: a gap unit = 6 characters' worth.
  const unit = (typingEnd - fixed) / (chars.length + gapUnits * 6);
  const at: number[] = [];
  let t = START_BEAT;
  chars.forEach((_, i) => {
    if (gaps[i] === -1) t += AFTER_TITLE;
    else if (gaps[i] > 0) t += gaps[i] * 6 * unit;
    at.push(t);
    t += unit;
  });

  /* ---- the clock ---- */
  let elapsed = 0;
  let paused = false;
  let shown = 0;
  let leaveAt = typingEnd + cfg.holdEndSeconds * 1000; // = totalSeconds
  let mode: 'typing' | 'hold' | 'leaving' = 'typing';
  let last = performance.now();
  let raf = 0;
  /* ---- the soundtrack, "unfinished thought" ----
   * Silent until the visitor turns it on (browsers refuse sound before a
   * gesture). The poem's clock is the master: the music follows it, pauses
   * with it, stops while the tab is hidden, and fades out with the dissolve. */
  const audio = root.querySelector<HTMLAudioElement>('[data-intro-audio]');
  const soundBtn = root.querySelector<HTMLButtonElement>('[data-intro-sound]');
  const DRIFT = 0.3; // seconds the music may stray from the poem before it is re-aligned
  let soundOn = false;
  let lastSeek = -Infinity;
  if (audio) audio.preload = 'auto'; // fetched only when the opening actually plays

  const align = (force = false) => {
    if (!audio) return;
    const want = elapsed / 1000;
    if (!force && (Math.abs(audio.currentTime - want) <= DRIFT || performance.now() - lastSeek < 1000)) return;
    try { audio.currentTime = want; lastSeek = performance.now(); } catch { /* not seekable yet */ }
  };
  const syncAudio = () => {
    if (!audio) return;
    if (!soundOn || paused || mode === 'leaving' || document.hidden) {
      if (!audio.paused) audio.pause();
      return;
    }
    align();
    if (audio.paused) {
      audio.play().catch((err: DOMException) => {
        if (err?.name !== 'NotAllowedError') return; // an interrupted play() is not a refusal
        soundOn = false;
        if (soundBtn) soundBtn.textContent = 'sound on';
        say('sound could not start');
      });
    }
  };
  const toggleSound = () => {
    if (!audio || !soundBtn || mode === 'leaving') return;
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? 'sound off' : 'sound on';
    say(soundOn ? 'sound on' : 'sound off');
    syncAudio(); // inside the gesture, as iOS requires
  };
  soundBtn?.addEventListener('click', toggleSound);
  audio?.addEventListener('loadedmetadata', () => { if (soundOn) align(true); });
  const onVisibility = () => { last = performance.now(); syncAudio(); };
  document.addEventListener('visibilitychange', onVisibility);

  const fadeAudio = (ms: number) => {
    if (!audio) return;
    if (audio.paused || ms <= 0) { audio.pause(); return; }
    const start = performance.now();
    const volume = audio.volume; // (iOS ignores volume: there it simply stops at the end)
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      audio.volume = volume * (1 - k);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    window.setTimeout(() => audio.pause(), ms);
  };

  const reveal = (upTo: number) => {
    while (shown < upTo) chars[shown++].classList.add('on');
  };
  const say = (msg: string) => { status.textContent = msg; };

  const leave = (fast = false) => {
    if (mode === 'leaving') return;
    mode = 'leaving';
    cancelAnimationFrame(raf);
    if (cfg.oncePerSession) { try { sessionStorage.setItem('intro-seen', '1'); } catch { /* ignore */ } }
    const ms = reduce ? 0 : fast ? 600 : cfg.dissolveSeconds * 1000;
    root.style.setProperty('--dissolve', `${ms}ms`);
    root.classList.add('leaving');
    fadeAudio(ms);
    window.setTimeout(() => {
      root.hidden = true;
      document.documentElement.classList.remove('intro-open');
      document.documentElement.classList.add('intro-seen'); // keep it hidden from here on
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVisibility);
      onDone?.();
    }, ms);
  };

  const showAll = (holdMs: number) => {
    reveal(chars.length);
    mode = 'hold';
    leaveAt = elapsed + holdMs;
    lastLine.classList.add('written');
  };

  const frame = (now: number) => {
    const dt = Math.min(100, now - last); // never jump after a background tab
    last = now;
    if (!paused) {
      elapsed += dt;
      if (mode === 'typing') {
        let n = shown;
        while (n < chars.length && at[n] <= elapsed) n++;
        reveal(n);
        if (shown === chars.length) { mode = 'hold'; lastLine.classList.add('written'); }
      }
      if (elapsed >= leaveAt) { leave(); return; }
      if (soundOn && audio && !audio.paused && !audio.seeking && audio.readyState >= 3) align();
    }
    raf = requestAnimationFrame(frame);
  };

  const setPaused = (p: boolean) => {
    paused = p;
    syncAudio();
    pauseBtn.textContent = p ? 'resume' : 'pause';
    root.classList.toggle('paused', p);
    say(p ? 'paused' : '');
  };

  pauseBtn.addEventListener('click', () => setPaused(!paused));
  skipBtn.addEventListener('click', () => {
    if (mode === 'leaving') return;
    showAll(cfg.skipHoldSeconds * 1000);
    skipBtn.disabled = true;
    say('the whole poem is shown');
  });
  enterBtn.addEventListener('click', () => leave(true));

  // Keyboard: Escape enters the site; space pauses or resumes; m turns sound on or off; Tab stays inside.
  function onKey(e: KeyboardEvent) {
    if (root.hidden || mode === 'leaving') return;
    if (e.key === 'Escape') { e.preventDefault(); leave(true); return; }
    const onButton = (e.target as HTMLElement).tagName === 'BUTTON';
    if ((e.key === ' ' || e.key === 'k') && !onButton) { e.preventDefault(); setPaused(!paused); return; }
    if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); toggleSound(); return; }
    if (e.key === 'Tab') {
      const items = [soundBtn, pauseBtn, skipBtn, enterBtn]
        .filter((b): b is HTMLButtonElement => b !== null && !b.disabled);
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      items[(i + (e.shiftKey ? items.length - 1 : 1)) % items.length].focus();
    }
  }
  document.addEventListener('keydown', onKey, true);

  /* ---- begin ---- */
  root.hidden = false;
  root.classList.remove('leaving', 'paused');
  document.documentElement.classList.add('intro-open');
  root.querySelector<HTMLElement>('[data-intro-heading]')?.focus();
  if (reduce) showAll(cfg.skipHoldSeconds * 1000); // no letter-by-letter movement
  last = performance.now();
  raf = requestAnimationFrame(frame);

  return {
    /** For review tools: the computed timing. */
    timing: { characters: chars.length, msPerCharacter: Math.round(unit), typingEndsAt: Math.round(typingEnd), dissolveStartsAt: cfg.totalSeconds * 1000 },
  };
}
