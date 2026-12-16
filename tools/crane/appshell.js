/* KONYLOG TOOLS — ラフター吊り荷計算：アプリ表示（スマホ・タブレット）
 * 動くのは、ストアのアプリ（Capacitor）・ホーム画面に追加したとき・URL に ?app=1 を付けたときだけ
 * （index.html の先頭の小さなスクリプトが html に .app を付ける。付いていなければ何もしない）。
 * 計算と図は app.js のまま。こちらは見せ方だけ：
 *  - 下のタブ（条件／図／結果／表／その他）で1画面ずつ見せる
 *  - 判定バーをいつも下に出す（条件を変えたら、スクロールせずに吊れるかどうかが分かる）
 *  - 機種は上のバーから選ぶ／条件に名前を付けて保存して呼び出す／共有
 */
(() => {
  'use strict';
  const root = document.documentElement;
  if (!root.classList.contains('app')) return;

  const $ = (id) => document.getElementById(id);
  const SAVED_KEY = 'konylog-crane-saved';   // 保存した条件（この端末の中だけ）
  const LAST_KEY = 'konylog-crane-last';     // 最後に見ていた条件（次に開いたときに戻す）
  const SEEN_KEY = 'konylog-crane-notice';   // 「目安です」の確認を済ませたか
  const PRECACHE_KEY = 'konylog-crane-offline';
  const WEB_URL = 'https://base.konylog.com/tools/crane/';
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const wide = window.matchMedia('(min-width: 900px)');
  let last = null; // 直近の結果（app.js が crane:update で知らせてくる）

  function h(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  const store = {
    get(k, fallback) { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    raw(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 保存できない端末でも計算は続ける */ } },
  };
  // 線だけの小さなアイコン（24×24）
  const ICONS = {
    cond: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/>',
    fig: '<path d="M3 20h18M5 20v-3h7v3M8 17 19 5M19 5v7"/><rect x="16.6" y="12" width="4.8" height="4"/>',
    res: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12.3 2.8 2.8L16.2 9.4"/>',
    tbl: '<rect x="3.5" y="4.5" width="17" height="15"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15M15 4.5v15"/>',
    more: '<circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/>',
    save: '<path d="M6 4h12v16l-6-4.2L6 20z"/>',
    share: '<path d="M12 15V4M8 7.5 12 3.6l4 3.9M5 12v8h14v-8"/>',
  };
  const icon = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name];
    return s;
  };

  // ---------- 画面の部品 ----------
  // どの部分がどのタブか（index.html の並びはそのまま。見せる・隠すだけ切り替える）
  const PANES = {
    cond: ['#cond'],
    fig: ['.views'],
    res: ['#result', '#dirCard', '#cmpCard', '#ad-middle'],
    tbl: ['#curveCard', '#tableCard'],
    more: ['#roadCard', '#learnCard', '#srcCard', '#ad-bottom'],
  };
  for (const [pane, sels] of Object.entries(PANES)) for (const sel of sels) { const el = document.querySelector(sel); if (el) el.dataset.pane = pane; }
  const TABS = [['cond', '条件'], ['fig', '図'], ['res', '結果'], ['tbl', '表'], ['more', 'その他']];

  // 上のバー：いまの機種（押すと機種を選ぶ画面）／保存／共有
  const modelSub = h('span', { class: 'am-sub' }, '機種');
  const modelName = h('span', { class: 'am-name' }, '読み込み中…');
  const modelBtn = h('button', { type: 'button', class: 'app-model', 'aria-expanded': 'false', 'aria-controls': 'pick', onclick: () => togglePick() }, modelSub, modelName);
  const act = (label, ic, fn) => h('button', { type: 'button', class: 'app-act', onclick: fn }, icon(ic), h('span', {}, label));
  document.body.prepend(h('header', { class: 'app-bar' }, modelBtn, act('保存', 'save', openSave), act('共有', 'share', share)));

  // 判定バー（いつも下に出す。押すと「結果」へ）
  const vPct = h('span', { class: 'v-pct' });
  const vMsg = h('span', { class: 'v-msg' });
  const vSide = h('span', { class: 'v-side' });
  const verdict = h('button', { type: 'button', class: 'app-verdict idle', 'aria-live': 'polite', onclick: () => setTab('res') }, vPct, vMsg, vSide);

  // 下のタブ
  const tabs = h('nav', { class: 'app-tabs', role: 'tablist', 'aria-label': '画面の切り替え' },
    TABS.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'data-tab': id, 'aria-selected': 'false', onclick: () => setTab(id) }, icon(id), h('span', {}, label))));
  document.body.append(verdict, tabs);

  // 機種を選ぶ画面を閉じるボタン
  const pick = $('pick');
  const pickHead = pick && pick.querySelector('.sec-head');
  if (pickHead) pickHead.append(h('button', { type: 'button', class: 'app-close', onclick: () => togglePick(false) }, '閉じる'));
  if ($('modelList')) $('modelList').addEventListener('click', (e) => { if (e.target.closest('button')) togglePick(false); });

  // 「その他」の先頭：保存した条件と、ご利用の前に
  const savedBox = h('div', { id: 'savedBox' });
  const savedCard = h('section', { class: 'card', id: 'savedCard', 'data-pane': 'more' },
    h('div', { class: 'sec-head' }, h('h2', {}, '保存した条件'), h('span', { class: 'sec-note' }, '現場ごと・案ごとに残しておけます')),
    savedBox);
  const NOTICE = '計画・打合せ用の目安です。実作業は必ず実機の定格総荷重表と過負荷防止装置（AML/ACS）の表示に従ってください。';
  const aboutCard = h('section', { class: 'card', id: 'aboutCard', 'data-pane': 'more' },
    h('div', { class: 'sec-head' }, h('h2', {}, 'ご利用の前に')),
    h('p', { class: 'warn-strip' }, NOTICE),
    h('p', { class: 'hint' }, '数値はメーカー公表の定格総荷重表のとおりです（表の間の半径・ブーム長さは、前後の小さいほうの値で計算）。ブーム角度と高さは幾何計算の目安で、ブームのたわみは含みません。機種ごとの出典は、この下の「出典・この機種の注意事項」にあります。'));
  const anchor = $('roadCard');
  if (anchor) anchor.before(savedCard, aboutCard);

  // ホーム画面に置く案内（ブラウザで開いているときだけ。置いたあと・ストアのアプリでは出さない）
  const standalone = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (!isNative && !standalone && anchor) {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const how = h('p', { class: 'hint' }, isIOS
      ? 'Safari の共有ボタン（四角から上向きの矢印）→「ホーム画面に追加」で、アプリのように全画面で開けます。'
      : 'ブラウザのメニュー（︙）→「ホーム画面に追加」または「アプリをインストール」で、アプリのように全画面で開けます。');
    const installCard = h('section', { class: 'card', id: 'installCard', 'data-pane': 'more' },
      h('div', { class: 'sec-head' }, h('h2', {}, 'ホーム画面に置く')),
      how,
      h('p', { class: 'hint' }, '電波のある所で一度開いておくと、全機種の性能表を端末に保存するので、電波のない現場でも使えます。'));
    aboutCard.after(installCard);
    // Android の Chrome などは、こちらから「追加しますか」を出せる
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      if (installCard.querySelector('.app-install')) return;
      how.after(h('button', { type: 'button', class: 'app-install', onclick: () => { e.prompt(); } }, 'ホーム画面に追加する'));
    });
    window.addEventListener('appinstalled', () => installCard.remove());
  }

  // ---------- タブ ----------
  function setTab(id, opts = {}) {
    if (wide.matches && id === 'cond') id = 'fig'; // 横に広い画面では条件を左にいつも出すので、条件だけのタブは要らない
    root.dataset.tab = id;
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === id));
    togglePick(false);
    if (!opts.keepScroll) window.scrollTo(0, 0);
    // 隠れている間は図の幅が測れないので、見せるときに描き直す
    if (id === 'fig') document.dispatchEvent(new Event('crane:refresh'));
  }
  function togglePick(open) {
    const on = open == null ? !root.classList.contains('pick-open') : !!open;
    if (on === root.classList.contains('pick-open')) return;
    root.classList.toggle('pick-open', on);
    modelBtn.setAttribute('aria-expanded', String(on));
    if (on && pick) pick.scrollTop = 0;
  }

  // ---------- 判定バー ----------
  const SHORT = { ok: '吊れます', caution: '注意', warn: '余裕なし', ng: '過負荷' };
  function paint() {
    const d = last;
    if (!d) return;
    modelSub.textContent = `${d.maker}・${d.classTon}t吊り`;
    modelName.textContent = d.model;
    let cls = 'idle';
    if (!d.ok) {
      cls = 'ng';
      vPct.textContent = '×';
      vMsg.replaceChildren(h('b', {}, '吊れません'), h('small', {}, d.reason));
      vSide.replaceChildren();
    } else if (d.judge) {
      cls = d.judge.cls;
      vPct.textContent = `${d.pct}%`;
      const sfOver = d.judge.cls === 'warn' && d.sf < 1;
      vMsg.replaceChildren(h('b', {}, sfOver ? `安全率${d.sf}超え` : SHORT[d.judge.cls] || d.judge.msg), h('small', {}, `荷${d.loadText}t・半径${d.R}m`));
      vSide.replaceChildren(h('small', {}, '定格総荷重'), h('b', {}, `${d.cap}t`));
    } else {
      vPct.textContent = `${d.cap}t`;
      vMsg.replaceChildren(h('b', {}, '定格総荷重'), h('small', {}, '荷の質量を入れると判定'));
      vSide.replaceChildren(h('small', {}, d.sf < 1 ? `荷は最大（×${d.sf}）` : '荷は最大'), h('b', {}, `${d.net}t`));
    }
    verdict.className = `app-verdict ${cls}`;
  }
  document.addEventListener('crane:update', (e) => {
    last = e.detail;
    paint();
    if (location.hash.length > 1) store.raw(LAST_KEY, location.hash.slice(1));
    precache();
  });

  // ---------- ＋／− のボタン（現場で片手でも変えやすいように） ----------
  function stepper(id, stepV, min, digits, label) {
    const input = $(id);
    if (!input) return;
    const bump = (sign) => (e) => {
      e.preventDefault();
      const cur = parseFloat(input.value);
      const base = isFinite(cur) ? cur : 0;
      const v = Math.max(min, Math.round((base + sign * stepV) / stepV) * stepV);
      input.value = v.toFixed(digits);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const field = input.closest('.field');
    if (field) field.classList.add('has-stp');
    input.before(h('button', { type: 'button', class: 'stp minus', 'aria-label': `${label}を${stepV}減らす`, onclick: bump(-1) }, '−'));
    input.after(h('button', { type: 'button', class: 'stp plus', 'aria-label': `${label}を${stepV}増やす`, onclick: bump(1) }, '＋'));
  }
  stepper('inR', 0.5, 0.5, 1, '作業半径');
  stepper('inLoad', 0.1, 0, 2, '吊り荷質量');

  // ---------- 窓（名前を付ける・確認） ----------
  function modal(title, body, buttons) {
    const close = () => wrap.remove();
    const box = h('div', { class: 'box', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title), body,
      h('div', { class: 'btns' }, buttons.map((b) => h('button', { type: 'button', class: b.primary ? 'primary' : '', onclick: () => { close(); if (b.fn) b.fn(); } }, b.label))));
    const wrap = h('div', { class: 'app-modal', onclick: (e) => { if (e.target === wrap && !buttons.some((b) => b.must)) close(); } }, box);
    document.body.append(wrap);
    return wrap;
  }
  let toastTimer = 0;
  function toast(text) {
    let t = document.querySelector('.app-toast');
    if (!t) { t = h('div', { class: 'app-toast', role: 'status' }); document.body.append(t); }
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ---------- 条件の保存と呼び出し ----------
  const summaryLine = (d) => [d.condText, `半径${d.R}m`, d.loadText ? `荷${d.loadText}t` : '', !d.ok ? '吊れません' : d.pct != null ? `負荷率${d.pct}%` : `定格総荷重${d.cap}t`].filter(Boolean).join('・');
  function openSave() {
    if (!last || location.hash.length < 2) return;
    const def = `${last.model} 半径${last.R}m${last.loadText ? ` 荷${last.loadText}t` : ''}`;
    const input = h('input', { type: 'text', value: def, maxlength: '40', 'aria-label': '名前', enterkeyhint: 'done' });
    modal('この条件を保存', [
      h('p', { class: 'hint' }, '現場名や「案A」など、あとで分かる名前を付けられます。保存先はこの端末の中だけです。'),
      input,
      h('p', { class: 'sv-line' }, summaryLine(last)),
    ], [{ label: 'やめる' }, { label: '保存する', primary: true, fn: () => saveCurrent(input.value.trim() || def) }]);
    setTimeout(() => { try { input.focus(); input.select(); } catch (e) { /* 選べなくても困らない */ } }, 60);
  }
  function saveCurrent(name) {
    const list = store.get(SAVED_KEY, []);
    list.unshift({ id: Date.now().toString(36), name, hash: location.hash.slice(1), model: `${last.maker} ${last.model}`, line: summaryLine(last), ts: Date.now() });
    if (!store.set(SAVED_KEY, list.slice(0, 100))) { toast('保存できませんでした（端末の保存領域が使えません）'); return; }
    renderSaved();
    toast('保存しました（「その他」から呼び出せます）');
  }
  function renderSaved() {
    const list = store.get(SAVED_KEY, []);
    if (!list.length) {
      savedBox.replaceChildren(h('p', { class: 'hint' }, 'まだありません。上の「保存」を押すと、いまの機種と条件を名前を付けて残せます。現場で位置や荷が変わったら、呼び出して数字だけ直せます。'));
      return;
    }
    savedBox.replaceChildren(h('ul', { class: 'app-saved' }, list.map((it) => h('li', {},
      h('button', { type: 'button', class: 'sv-load', onclick: () => loadSaved(it) },
        h('span', { class: 'sv-name' }, it.name), h('span', { class: 'sv-line' }, `${it.model}｜${it.line}`)),
      h('button', { type: 'button', class: 'sv-del', 'aria-label': `「${it.name}」を消す`, onclick: () => modal('保存した条件を消しますか', [h('p', { class: 'hint' }, `「${it.name}」を消します。元には戻せません。`)], [{ label: 'やめる' }, { label: '消す', primary: true, fn: () => { store.set(SAVED_KEY, store.get(SAVED_KEY, []).filter((x) => x.id !== it.id)); renderSaved(); } }]) }, '×')))));
  }
  function loadSaved(it) {
    if (location.hash.slice(1) !== it.hash) location.hash = it.hash; // app.js が hashchange を聞いて、機種と条件をまるごと入れ替える
    setTab('cond');
    toast(`「${it.name}」を開きました`);
  }
  renderSaved();

  // ---------- 共有 ----------
  function share() {
    if (!last) return;
    const d = last;
    const result = !d.ok ? 'この条件は吊れません' : d.pct != null ? `定格総荷重${d.cap}t、吊り荷${d.loadText}tで負荷率${d.pct}%` : `定格総荷重${d.cap}t（荷は最大${d.net}t）`;
    const text = `${d.maker} ${d.model}｜${d.condText}・作業半径${d.R}m｜${result}（計画用の目安）`;
    const url = WEB_URL + location.hash;
    if (navigator.share) { navigator.share({ title: 'ラフター吊り荷計算', text, url }).catch(() => {}); return; }
    const done = () => toast('結果とリンクをコピーしました');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(`${text}\n${url}`).then(done, () => toast('コピーできませんでした'));
    else toast('この端末では共有できません');
  }

  // ---------- そのほか ----------
  // 文字を打っている間は下のタブを隠す（小さい画面で、キーボードの上に判定バーだけ残す）
  document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches('input[type="number"], input[type="text"]')) root.classList.add('kb'); });
  document.addEventListener('focusout', () => root.classList.remove('kb'));
  // 画面の向き・幅が変わったら、タブと図を合わせ直す
  const refit = () => { setTab(root.dataset.tab || 'cond', { keepScroll: true }); document.dispatchEvent(new Event('crane:refresh')); };
  if (wide.addEventListener) wide.addEventListener('change', refit); else if (wide.addListener) wide.addListener(refit);
  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => document.dispatchEvent(new Event('crane:refresh')), 180); });

  // 電波のない現場でも全機種を出せるよう、Web版では全機種の性能表を先に取っておく（sw.js が保存する）。
  // ストアのアプリは中に全部入っているので要らない。
  let precached = false;
  function precache() {
    if (precached || isNative || !('serviceWorker' in navigator)) return;
    precached = true;
    const ids = (window.CRANE_INDEX || []).map((x) => x.id);
    const stamp = `v1:${ids.length}`;
    if (store.get(PRECACHE_KEY, '') === stamp) return;
    let i = 0, waits = 0;
    const next = () => {
      // はじめて開いたときは、保存係（sw.js）がこのページを受け持つまで少し待つ
      if (!navigator.serviceWorker.controller) { if (waits++ < 30) setTimeout(next, 1000); return; }
      if (i >= ids.length) { store.set(PRECACHE_KEY, stamp); return; }
      fetch(`data/models/${ids[i++]}.js`).then(() => setTimeout(next, 200), () => { /* 電波が切れたら、次に開いたときにやり直す */ });
    };
    navigator.serviceWorker.ready.then(() => setTimeout(next, 1500), () => {});
  }

  // はじめて開いたとき：目安であることの確認
  if (!store.get(SEEN_KEY, false)) {
    modal('ご利用の前に', [h('p', { class: 'warn-strip' }, NOTICE), h('p', { class: 'hint' }, '数値はメーカー公表の定格総荷重表のとおりですが、現場の地盤・風・荷の実際の質量までは分かりません。')],
      [{ label: 'わかりました', primary: true, must: true, fn: () => store.set(SEEN_KEY, true) }]);
  }

  setTab(root.dataset.tab || 'cond', { keepScroll: true });
})();
