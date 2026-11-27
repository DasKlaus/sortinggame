// Feature requests:
// 1) Don't penalize already guessed.


// Globals in board.js, state is set by game.php
let trophy;  // The button reopening the end screen, once the game is finished
let highscores;  // Fetched once, when the end screen first opens
let stats;  // Feedback on this player's mistakes, fetched with the highscores
let achievements = [];  // Achievements this player earned with the merge that finished the game, until they are on the board



// Functions


function send(data) {
  return fetch('receiver.php', {method: 'POST', body: new URLSearchParams({seed: state.seed, ...data})});
}


function setLayout(l) {
  document.getElementById("board").className = l;
  send({action: 'layout', layout: l});
}


function sendSlots() {
  send({action: 'slots', slots: JSON.stringify([...document.getElementById('board').children].filter(b => b.index >= 0).map(b => b.index))});
}


//Moves the holes left by merged words to the end, where they don't show, so the remaining buttons close up
function reflow() {
  const board = document.getElementById('board');
  if (!board.querySelector('.gone:has(~ :not(.gone))')) return;
  board.querySelectorAll('.gone').forEach(b => board.append(b));
  sendSlots();
}


//A trophy (or other symbol) button takes the first hole, or goes after the categories
function award(onclick, symbol = '🏆') {
  const b = document.createElement('button');
  b.textContent = symbol;
  b.cluster = [symbol];
  b.onclick = onclick;
  const board = document.getElementById('board');
  const gap = board.querySelector('.gone');
  gap ? gap.replaceWith(b) : board.append(b);
  return b;
}


//Once every word is in a finished category, a trophy opens the end screen, and in a sorting game 🛠️ the feedback view
function end(show) {
  if (trophy || !buttons.every(b => b.disabled || b.category)) return;
  trophy = award(showEnd, '🎉');
  if (!chain) award(() => location = '?go=feedback&seed=' + state.seed, '🛠️');
  if (show) showEnd();
}


//The end screen: the ten best players of this seed by combinations minus mistakes, and this player below them if further down
async function showEnd() {
  highscores ??= await (await send({action: 'highscores'})).json();
  stats ??= await (await send({action: 'stats'})).json();
  const word = i => '“' + esc(state.words[i]) + '”';
  const line = (label, entries, show) => entries.length ? `<li>${label}: ${entries.map(show).join(', ')}</li>` : '';
  const feedback = line('Wrong pairs tried most', stats.pairs, ([p, n]) => p.split(',').map(word).join(' and ') + ` (${n} times)`) +
    line('Most mistakes', stats.worst, ([c, n]) => `${esc(c)} (${n})`) +
    line('Fewest mistakes', stats.best, ([c, n]) => `${esc(c)} (${n})`) +
    line('Words tried most', stats.tried, ([i, n]) => `${word(i)} (${n} times)`);
  const link = location.origin + location.pathname + '?go=game&seed=' + state.seed;
  // A daily shares plain text instead: the address carrying no result, a mark per attempt on weekdays, per mistake on weekends, and the streak
  const d = state.daily, n = state.words.length;
  const share = d && `${location.origin + location.pathname}?go=daily&lang=${d.language} #${d.number} ${d.language.toUpperCase()}\n⛓️ ${n} items · ` +
    (n > 9 ? '💥'.repeat(mistakes) || '✨' : stats.log.map(s => s ? '🔗' : '💥').join('')) + (stats.streak >= 2 ? `\n🔥 ${stats.streak} days in a row` : '');
  openPopout('<b>Congratulations!</b><table><tr><th>#</th><th>Name</th><th>Score</th><th>Combinations</th><th>Mistakes</th></tr>' +
    highscores.map(p => `<tr${p.self ? ' class="self"' : ''}><td>${p.rank}</td><td>${esc(p.name || 'Anonymous')}</td><td>${p.score - p.mistakes}</td><td>${p.score}</td><td>${p.mistakes}</td></tr>`).join('') +
    `</table><span>Your final score is ${score - mistakes} (${score} combinations, ${mistakes} mistakes).${state.multiplayer || d ? '' : ' Share this link'}</span>` +
    (d ? `<span class="codebox"><span class="share">${esc(share)}</span><button type="button" class="copy" title="Copy" onclick="event.stopPropagation(); getSelection().selectAllChildren(this.previousElementSibling); navigator.clipboard.writeText(this.previousElementSibling.textContent);">⧉</button></span>` :
      state.multiplayer ? '' : `<span class="codebox"><input class="code" value="${link}" readonly><button type="button" class="copy" title="Copy link" onclick="event.stopPropagation(); this.previousElementSibling.select(); navigator.clipboard.writeText(this.previousElementSibling.value);">⧉</button></span>` +
      '<span>to invite others to compete against this score.</span>') +
    (d ? '' : '<button form="again">Start another game with the same settings</button>') + (feedback && `<ul>${feedback}</ul>`));
}


//Moves the biggest clusters to the front (finished categories first) and holes to the end; sort is stable, so the rest keep their order
function order() {
  const b = document.getElementById('board');
  const size = x => x.classList.contains('gone') ? 0 : x.cluster.length;
  [...b.children].sort((x, y) => size(y) - size(x)).forEach(x => b.appendChild(x));
  sendSlots();
}


//Called by the board to merge b's cluster into a's, the server checks it.
//The next poll redraws the whole board, also over a poll answer that crossed this merge and has already shown it.
async function check(a, b) {
  const answer = await (await send({action: 'merge', a: a.index, b: b.index})).json();
  version = -1;
  if (answer.achievements) achievements = answer.achievements;
  return answer;
}


//Each cluster starts at a word without a previous one and continues with the word that has it as previous; in a chain, links holds each word's link category from its previous one
function applyBoard(board, done, links) {
  const next = [];
  board.forEach((p, i) => { if (p >= 0) next[p] = i; });
  buttons.forEach((b, i) => {
    if (board[i] >= 0) return hole(b);
    b.cluster = [state.words[i]];
    b.links = [];
    for (let j = next[i]; j !== undefined; j = next[j]) {
      b.cluster.push(state.words[j]);
      if (chain) b.links.push(links[j]);
    }
    showCluster(b);
    if (done[i]) finishCategory(b, done[i]);
  });
  if (selected.disabled || selected.category) deselect();
}


//Multiplayer: fetches the board and the other players every second, until the game is finished
var version = -1;
async function poll() {
  const r = await fetch('receiver.php?' + new URLSearchParams({seed: state.seed, version: version}));
  if (r.status == 200) {
    const s = await r.json();
    version = s.version;
    applyBoard(s.board, s.done, s.links);
    moved();
    document.getElementById('players').textContent = s.players.map(p => (p.display_name || 'Anonymous') + ' ' + p.score + '/' + p.mistakes).join(', ');
    if (s.finished) return;
  }
  setTimeout(poll, 1000);
}


//Called by the board after every click
function moved() {
  document.getElementById("score").textContent = score;
  document.getElementById("mistakes").textContent = mistakes;
  dock.hidden = !selected;
  if (selected) dock.innerHTML = selected.innerHTML;
  if (document.getElementById('reflow').checked) reflow();
  end(true);
  //After the end screen's trophy, each new achievement gets one, which marks it seen when opened
  achievements.splice(0).forEach(a => award(() => {
    openPopout(`<b>Congratulations!</b>You've earned a new achievement!<br>${a.description}`);
    send({do: 'confirmachievements', [`seen[${a.badge}]`]: a.level});
  }));
}


//Called by the board when a category is complete
function categoryDone() {}


//The dock keeps the selected item in view while scrolling; clicking it deselects
const dock = document.createElement('div');
dock.id = 'dock';
dock.hidden = true;
dock.onclick = deselect;


//Dragging an item sideways shows the open stacks in a rail at that side; dropping it on one merges it into that stack, anywhere else aborts
const rail = document.createElement('div');
rail.id = 'rail';
rail.hidden = true;
const ghost = document.createElement('div');
ghost.id = 'ghost';
ghost.hidden = true;
document.body.append(dock, rail, ghost);
let drag;  // The pressed item and where the press started, with on set once it moves sideways
let dropped = 0;  // When the last drag ended, so the click it may cause is swallowed

document.getElementById('board').addEventListener('pointerdown', e => {
  const b = e.target.closest('button');
  if (b?.index >= 0 && !b.category && !b.pending && rail.hidden) drag = {b, x: e.clientX, y: e.clientY};
});

addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dx) <= 10 || Math.abs(dx) <= Math.abs(dy)) {
      if (Math.abs(dy) > 10) drag = null;
      return;
    }
    const stacks = [...document.getElementById('board').children].filter(b => b.cluster.length > 1 && !b.category && !b.disabled && b != drag.b);
    if (!stacks.length) return drag = null;
    rail.className = dx > 0 ? 'right' : 'left';
    rail.replaceChildren(...stacks.map(b => {
      const d = document.createElement('div');
      d.className = 'cluster';
      d.style.cssText = b.style.cssText;
      d.innerHTML = b.innerHTML;
      d.target = b;
      return d;
    }));
    ghost.innerHTML = drag.b.innerHTML;
    rail.hidden = ghost.hidden = false;
    drag.on = true;
  }
  ghost.style.left = e.clientX + 'px';
  ghost.style.top = e.clientY + 'px';
  rail.querySelector('.over')?.classList.remove('over');
  document.elementFromPoint(e.clientX, e.clientY)?.closest('#rail > div')?.classList.add('over');
});

addEventListener('pointerup', async () => {
  if (!drag?.on) return drag = null;
  const b = drag.b;
  drag = null;
  dropped = performance.now();
  ghost.hidden = true;
  const entry = rail.querySelector('.over');
  if (!entry) return rail.hidden = true;
  entry.classList.remove('over');
  if (selected == b || selected == entry.target) deselect();
  const keep = await combine(entry.target, b);
  if (keep) {
    entry.style.cssText = keep.style.cssText;
    entry.innerHTML = keep.innerHTML;
  }
  entry.classList.add(keep ? 'ok' : 'shake');
  setTimeout(() => rail.hidden = true, 500);
});

//Once dragging, the touch no longer scrolls, shows the address bar or reloads (Firefox does these despite touch-action), nor cancels the drag by doing so
document.getElementById('board').addEventListener('touchmove', e => { if (drag?.on) e.preventDefault(); }, {passive: false});

addEventListener('pointercancel', () => {
  drag = null;
  rail.hidden = ghost.hidden = true;
});

addEventListener('click', e => { if (performance.now() - dropped < 400) e.stopPropagation(); }, true);


//These automatically run when the page loads: the board is built from the words, the saved state is applied to it
chain = state.mode == 'chain';
setUpBoard(state.words);
score = state.score;
mistakes = state.mistakes;
const buttons = [...document.getElementById('board').children];
applyBoard(state.board, state.done, state.links);
if (state.slots) document.getElementById('board').replaceChildren(...state.slots.map(i => buttons[i]));
end(false);
if (state.multiplayer) poll();
