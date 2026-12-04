// All the DOM bits: menu, task card, timer, toasts, photos, level screens.
const $ = (id) => document.getElementById(id);

export class UI {
  constructor() {
    this.taskEl = $('task');
    this.timerFill = $('timer-fill');
    this.timerText = $('timer-text');
    this.overlay = $('overlay');
    this.toastEl = $('toast');
    this.photoEl = $('photo');
    this.flashEl = $('flash');
    this.cameraHint = $('camera-hint');
    this.onRules = () => {};
  }

  setRules(r) { this.rules = r; this.onRules(r); }

  showTask(t, n, total, level, score) {
    this.photoReady(false);
    if (!t) { this.taskEl.classList.add('hidden'); return; }
    this.taskEl.classList.remove('hidden');
    $('task-meta').textContent = `Level ${level} · Task ${n} of ${total} · ${score} pts`;
    $('task-title').textContent = `${t.icon} ${t.title}`;
    $('task-detail').textContent = t.detail;
    this.taskEl.classList.remove('pop'); void this.taskEl.offsetWidth; this.taskEl.classList.add('pop');
  }

  tick(time, total) {
    const f = Math.max(0, time / total);
    this.timerFill.style.width = `${f * 100}%`;
    this.timerFill.classList.toggle('low', time < 15);
    const s = Math.max(0, Math.ceil(time));
    this.timerText.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  photoReady(on) { this.cameraHint.classList.toggle('hidden', !on); }

  toast(msg, ms = 2600) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  banner(title, sub) {
    const b = $('banner');
    b.querySelector('b').textContent = title;
    b.querySelector('span').textContent = sub;
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  }

  flash() {
    this.flashEl.classList.remove('go'); void this.flashEl.offsetWidth; this.flashEl.classList.add('go');
  }

  polaroid(dataUrl, caption) {
    this.photoEl.querySelector('img').src = dataUrl;
    this.photoEl.querySelector('figcaption').textContent = caption;
    this.photoEl.classList.remove('show'); void this.photoEl.offsetWidth; this.photoEl.classList.add('show');
  }

  // ---- full-screen cards -------------------------------------------------------
  card(html, buttons) {
    this.overlay.innerHTML = `<div class="card big">${html}<div class="buttons"></div></div>`;
    const box = this.overlay.querySelector('.buttons');
    for (const [label, fn, primary] of buttons) {
      const b = document.createElement('button');
      b.textContent = label;
      if (primary) b.className = 'primary';
      b.onclick = () => { this.overlay.classList.add('hidden'); fn(); };
      box.appendChild(b);
    }
    this.overlay.classList.remove('hidden');
    box.querySelector('button')?.focus();
  }

  menu() {
    const s = this.save?.() || {};
    const cont = s.level > 1;
    this.showTask(null);
    this.card(
      `<h1>Banjica Explorer</h1>
       <p>Learn your neighbourhood by heart. Each level gives you four tasks: find a street, solve a riddle,
       photograph a landmark, track down a shop. The clock gets tighter and the signs disappear as you go.</p>
       ${cont ? `<p class="muted">Saved: level ${s.level} · ${s.score} pts · best ${s.best || 0} pts</p>` : ''}
       <p class="keys"><kbd>WASD</kbd> walk · <kbd>Shift</kbd> hold to ride the scooter · drag to look · <kbd>F</kbd> photo · <kbd>Q</kbd> hint (−15 s) · <kbd>M</kbd> map · <kbd>Esc</kbd> menu</p>`,
      [
        ...(cont ? [[`Continue level ${s.level}`, () => this.onPlay(s.level), true]] : []),
        [cont ? 'New game' : 'Play', () => this.onPlay(1), !cont],
        ['Explore freely', () => this.onExplore()],
      ],
    );
  }

  levelDone(level, score, note, next) {
    this.showTask(null);
    this.card(`<h1>Level ${level} done!</h1><p>${score} points so far.</p><p class="muted">Next: less time. ${note}</p>`,
      [[`Start level ${level + 1}`, next, true], ['Menu', () => this.menu()]]);
  }

  timeUp(answer, level, retry, menu) {
    this.showTask(null);
    this.card(`<h1>Time's up</h1><p>You were looking for <b>${answer}</b>.</p><p class="muted">Try level ${level} again. Walk around in explore mode if you want to learn the way first.</p>`,
      [['Try again', retry, true], ['Menu', menu]]);
  }
}
