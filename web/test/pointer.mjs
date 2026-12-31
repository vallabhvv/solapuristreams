// The TV layout as in the browser of an LG or Samsung TV: the remote only moves a pointer, and the page gets no arrow keys.
// Back is a step back in the browser's history. Also in the engines of older TVs: BROWSER=<electron.exe> node test/layouts.mjs tvpointer
import { sleep } from './browser.mjs';

export async function tvpointer({ b, provider, step, assert }) {
  // After a click the browser holds back its answer to a move for 5 s, although the page has it.
  const mouse = (type, x, y, more = {}) => {
    const done = b.send('Input.dispatchMouseEvent', { type, x, y, ...more });
    return type === 'mouseMoved' ? Promise.race([done.catch(() => {}), sleep(120)]) : done;
  };
  const move = (x, y) => mouse('mouseMoved', x, y);
  /** Rectangles are in px of the zoomed page before Chrome 128, later in px of the screen. */
  const screen = `(() => { const z = Number(document.documentElement.style.getPropertyValue('zoom')) || 1; return Math.abs(document.documentElement.getBoundingClientRect().width - innerWidth) < 2 ? 1 : z; })()`;
  /** Where it can really be clicked: on the screen, and nothing over it. */
  const at = (sel, text = '') => b.js(`(() => { const f = ${screen}; for (const e of document.querySelectorAll(${JSON.stringify(sel)})) {
    if (!new RegExp(${JSON.stringify(text)}).test((e.innerText || '').trim() || e.getAttribute('aria-label') || '')) continue;
    const r = e.getBoundingClientRect(), x = (r.left + r.width / 2) * f, y = (r.top + r.height / 2) * f;
    if (!r.width || !r.height || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    const top = document.elementFromPoint(x, y);
    if (top && (e.contains(top) || top.contains(e))) return [x, y];
  } return null; })()`);
  const click = async ([x, y], hold = 60) => {
    await move(x, y);
    await sleep(60);
    await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
    await sleep(hold);
    await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
    await sleep(450);
  };
  const on = async (sel, text, hold) => {
    let p = null;
    for (let i = 0; i < 40 && !p; i++) p = (await at(sel, text)) ?? (await sleep(150), null);
    assert.ok(p, `not there: ${sel} ${text ?? ''}`);
    await click(p, hold);
  };
  const back = async () => {
    await b.js('history.back()');
    await sleep(700);
  };
  const wiggle = async () => {
    for (const [x, y] of [[900, 420], [930, 432], [965, 447], [1000, 455]]) {
      await move(x, y);
      await sleep(70);
    }
  };
  const says = (what) => b.until(String(what), `${what}.test(document.body.innerText)`);
  const film = `[...document.querySelectorAll('video')].find((v) => v.videoWidth)`;
  const oneVideo = () => b.until('one video plays', `[...document.querySelectorAll('video')].filter((v) => v.videoWidth && !v.paused && v.currentTime > 0.3).length === 1`, 20_000);
  const guide = `Boolean((document.querySelector('.tv-guide-name') || {}).offsetWidth)`;
  /** Lets the pointer rest on the arrow at the lower edge of the list it is in. */
  const scroll = async (x, y, ms) => {
    await move(x, y);
    await sleep(400);
    await move(x + 5, y + 4);
    await sleep(400);
    const arrow = await at('.tv-arrow--down');
    assert.ok(arrow, 'no arrow at the edge of the list');
    await move(...arrow);
    await sleep(150);
    await move(arrow[0] + 2, arrow[1] + 1);
    await sleep(ms);
    await move(x, y - 60);
    await sleep(300);
  };

  await step('adds a playlist', async () => {
    await b.until('the form', `document.querySelector('[data-modal-scope="add-playlist"]') && !document.querySelector('.brand-intro')`);
    const boxes = `[data-modal-scope="add-playlist"] input:not([type="checkbox"]):not([type="file"])`;
    for (const [i, text] of [[0, provider.url], [1, 'demo'], [2, 'demo']]) {
      const f = await b.js(screen);
      const r = await b.js(`(() => { const r = document.querySelectorAll('${boxes}')[${i}].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await click(r.map((v) => v * f));
      await b.type(text);
    }
    await on('[data-modal-scope="add-playlist"] button', '^Add playlist');
    await b.until('the guide', guide, 30_000);
    await sleep(1500);
  });
  await step('OK on a channel: the preview, again: full screen, next channel', async () => {
    await on('[data-row="2"] .tv-guide-name');
    await oneVideo();
    await b.shot('tvpointer-1-guide');
    await on('[data-row="2"] .tv-guide-name');
    await sleep(900);
    await wiggle();
    await says(/Channel 3/);
    await on('button', '^Next channel');
    await says(/Channel 4/);
    await oneVideo();
    await b.shot('tvpointer-2-player');
  });
  await step('the channel list in the player: far down, another group, a past programme', async () => {
    await wiggle();
    await on('button', '^Channels$');
    await scroll(300, 760, 2400);
    await on('.tv-row-focus', '^3[4-6]');
    await oneVideo();
    await wiggle();
    await on('button', '^Channels$');
    await on('[aria-label="Groups"]');
    await on('.tv-row-focus', '^News');
    await sleep(500);
    // The list of the other group starts at its first channel.
    const first = await at('.tv-row-focus', 'Channel 1\\b');
    assert.ok(first, 'the first channel of the group is not to be seen');
    await move(first[0] + 4, first[1]);
    await sleep(700);
    await b.shot('tvpointer-3-list');
    const past = await b.js(`(() => { const all = [...document.querySelectorAll('.tv-row-focus')].filter((e) => / – /.test(e.innerText)); return all[all.findIndex((e) => /LIVE/.test(e.innerText)) - 1].innerText.trim().split(' – ')[0]; })()`);
    await on('.tv-row-focus', `^${past}`);
    await b.until('the archive', `/Catch-up/.test(document.body.innerText) && document.querySelector('[aria-label="Seek timeline"]')`);
    await oneVideo();
    for (let i = 0; i < 5 && !(await b.js(guide)); i++) await back();
    assert.ok(await b.js(guide), 'Back does not lead to the guide');
  });
  await step('a held OK opens the options: My list', async () => {
    await on('[data-row="3"] .tv-guide-name', '', 800);
    await on('button', 'Add to My list');
    await on('button', '^(☰ *)?News');
    await on('[data-nav-id="mylist"]');
    await says(/My list[^]*Channel 16/);
  });
  await step('Movies: a group, scrolling, options, a film', async () => {
    await on('[data-nav-id="movies"]');
    await on('[data-group]', '^Comedy');
    await says(/1 \/ 20/);
    await scroll(900, 760, 1500);
    await on('.tv-poster-focus', 'Test Movie', 800);
    await says(/Add to favourites/);
    await b.shot('tvpointer-4-movies');
    await back();
    await on('.tv-poster-focus', 'Test Movie');
    await on('button', 'Play|Resume');
    await oneVideo();
  });
  await step('the film: pause, jump, speed, sound card, and Back to the same poster', async () => {
    const f = await b.js(screen);
    await sleep(6500);
    await wiggle();
    await on('[aria-label="Pause"]');
    await b.until('it rests', `${film}.paused`);
    await on('[aria-label="Play"]');
    await b.until('it plays', `!${film}.paused`);
    await wiggle();
    const bar = await b.js(`(() => { const r = document.querySelector('[aria-label="Seek timeline"]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
    await click([(bar[0] + bar[2] * 0.6) * f, (bar[1] + bar[3] / 2) * f]);
    await sleep(1200);
    const part = await b.js(`${film}.currentTime / ${film}.duration`);
    assert.ok(Math.abs(part - 0.6) < 0.12, `jumped to ${part} instead of 0.6`);
    await wiggle();
    await on('button', '^Speed');
    await on('button', '^1.5');
    await b.until('faster', `${film}.playbackRate === 1.5`);
    // The list stays open after a choice.
    await back();
    await wiggle();
    await on('[aria-label="Player options"]');
    await on('[data-overlay-scope="options"] button', '^Audio');
    await says(/Audio track/);
    await b.shot('tvpointer-5-sound');
    for (let i = 0; i < 6 && !(await b.js(`Boolean((document.querySelector('.tv-poster-focus') || {}).offsetWidth)`)); i++) await back();
    assert.match(await b.js(`document.activeElement.innerText`), /Test Movie/);
  });
  await step('Shows, search and settings', async () => {
    await on('[data-nav-id="shows"]');
    await on('.tv-poster-focus', 'Test Show 1');
    await on('button', '^Season 2');
    await on('button', '^EPISODE 2');
    await oneVideo();
    for (let i = 0; i < 6 && !(await b.js(`Boolean((document.querySelector('.tv-poster-focus') || {}).offsetWidth)`)); i++) await back();
    await on('[data-nav-id="search"]');
    await on('input');
    await b.type('movie 2');
    await says(/Test Movie 2/);
    await on('[data-nav-id="settings"]');
    await on('aside button', '^Appearance');
    await says(/Font size/);
    await b.shot('tvpointer-6-settings');
  });
}
