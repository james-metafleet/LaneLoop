/* Drives the session page (common/live_page.html) in Node, for selftest.sh: a stub DOM, a stub TwoWay and a page
   database whose writes resolve when the case says. Each case feeds records as the page's watches would, acts as the
   owner would, and exits 1 with what it saw when the page goes wrong.

     node page_selftest.js <live_page.html> race|signoff-session|signoff-chain|chain-round|pr-link
*/
'use strict';
const fs = require('fs'), vm = require('vm');
const [file, kase] = process.argv.slice(2);

class N {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase(); this.childNodes = []; this.attrs = {}; this.on = {}; this.own = '';
    this.style = {setProperty() {}}; this.className = ''; this.hidden = false; this.value = ''; this.checked = false;
    this.disabled = false; this.id = ''; this.name = ''; this.scrollLeft = 0;
  }
  appendChild(c) { this.childNodes.push(c); c.parentNode = this; return c; }
  get textContent() { return this.own + this.childNodes.map(c => c.textContent).join(''); }
  set textContent(v) { this.own = String(v); this.childNodes = []; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); }
  fire(t) { (this.on[t] || []).forEach(f => f({preventDefault() {}, target: this, key: ''})); }
  scrollIntoView() {} focus() {}
  contains(n) { return this.all().indexOf(n) >= 0; }
  all() { return [this].concat(...this.childNodes.map(c => c.all())); }
  querySelector(q) {
    const m = /^input\[name="([^"]*)"\]:checked$/.exec(q);
    if (m) return this.all().find(n => n.tagName === 'INPUT' && n.name === m[1] && n.checked) || null;
    return null;
  }
}

const body = new N('body');
const STATIC = ['dash', 'dcrumbs', 'title', 'updated', 'labels', 'stats', 'links', 'prs', 'status', 'plan', 'tabs', 'live',
  'crumbs', 'ttitle', 'badge', 'meta', 'attn', 'rounds', 'progress', 'scope', 'steps', 'counts', 'tasks', 'feed', 'more',
  'answered-sec', 'answered', 'qa-sec', 'qa', 'ask-label', 'ask', 'send', 'send-state', 'none'];
STATIC.forEach(id => { const n = new N('div'); n.id = id; body.appendChild(n); });
const document = {
  createElement: t => new N(t), createTextNode: t => { const n = new N('#text'); n.own = String(t); return n; },
  createElementNS: (ns, t) => new N(t),
  getElementById: id => body.all().find(n => n.id === id) || null, activeElement: null,
};
let timers = [];
const writes = [], waiting = [], watchers = {};
const db = {
  doc: path => ({set: rec => new Promise((ok, no) => { writes.push({path, rec}); waiting.push({ok, no}); })}),
  collection: () => ({where: () => ({})}),
};
const TwoWay = {
  el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; },
  fmt: x => String(x || ''), hhmm: x => String(x || ''), ago: x => String(x || ''), me: () => 'owner', reply: () => new N('div'),
  attachAsk() {}, notify() {}, questions() {}, send: () => Promise.resolve(), watchQuery: () => () => {},
  connect(h) { h.db(db); }, watch(d, col, cb) { watchers[col] = cb; },
};
const location = {hash: kase === 'signoff-chain' || kase === 'chain-round' ? '#lb' : ''};
const ctx = vm.createContext({
  document, TwoWay, location, localStorage: {getItem: () => '', setItem() {}}, console, Promise, JSON,
  Object, Array, String, Number, Math, Date, encodeURIComponent, decodeURIComponent,
  setTimeout: f => { timers.push(f); return timers.length; }, clearTimeout: i => { timers[i - 1] = null; }, setInterval() {},
});
const html = fs.readFileSync(file, 'utf8');
const script = html.match(/<script>\s*(var CONFIG = __CONFIG__;[\s\S]*?)<\/script>/)[1]
  .replace('__CONFIG__', JSON.stringify({title: 'Selftest Session', owner: 'Selftest', syncMin: 0}));
vm.runInContext(script, ctx);

const feed = (col, recs) => watchers[col](recs);
const text = id => document.getElementById(id).textContent;
const tick = () => new Promise(r => setImmediate(r));
function fail(what) { console.log('FAIL: ' + what); process.exit(1); }
function q(n, branch) {
  return {n, round: 1, branch, title: 'Question ' + n, context: 'c', recommend: 'a', decided: null,
          options: [{key: 'a', text: 'Option A'}, {key: 'b', text: 'Option B'}]};
}
const branch = slug => ({slug, title: 'Chain ' + slug, wave: 1, scope: 's', tasks: [{id: 'T1', text: 't', test: 'x'}]});
const state = (slug, order) => ({title: 'Chain ' + slug, kind: 'chain', run: 'fix', tab: slug, order, status: 'todo',
  badge: {tone: 'draft', text: 'Queued'}, steps: [], tasks: [], answered: {}});
const button = (box, label) => document.getElementById(box).all().find(n => n.tagName === 'BUTTON' && n.textContent === label);

(async function () {
  if (kase === 'race') {   // pick an option, then type a note before the option's save comes back: both are kept
    feed('plan', {fix: {run: 'fix', decisions: [q(1)], branches: [branch('la')]}});
    const radio = body.all().find(n => n.tagName === 'INPUT' && n.name === 'dec-fix_d1' && n.value === 'b');
    if (!radio) fail('no option B for Q1: ' + text('plan'));
    radio.checked = true; radio.fire('change');
    const ta = document.getElementById('dec-fix_d1-note'); ta.value = 'only on Mondays'; ta.fire('input');
    timers.splice(0).forEach(f => f && f());
    for (let i = 0; i < 10; i++) { while (waiting.length) waiting.shift().ok(); await tick(); }
    const last = writes.filter(w => w.path === 'decisions/fix~d1').pop();
    if (!last || last.rec.choice !== 'b' || last.rec.note !== 'only on Mondays' || last.rec.run !== 'fix' || last.rec.decision !== 'd1')
      fail('the last save of Q1 lost a part: ' + JSON.stringify(writes));
  } else if (kase === 'signoff-session') {   // no cross-cutting questions: the session's sign-off is still due, from the page
    feed('plan', {fix: {run: 'fix', decisions: [], branches: [branch('la')]}});
    const b = button('plan', 'Sign Off The Session');
    if (!b || b.disabled) fail('no live sign-off for a session without questions: ' + text('plan'));
    if (text('plan').indexOf('No questions across the session. Sign off the plan to start its chains.') < 0) fail('the bar says: ' + text('plan'));
    b.fire('click');
    const w = writes.find(x => x.path === 'signoff/fix~plan');
    if (!w || w.rec.scope !== '' || w.rec.run !== 'fix' || JSON.stringify(w.rec.branches) !== '["la"]') fail('the sign-off wrote: ' + JSON.stringify(writes));
  } else if (kase === 'signoff-chain') {   // a chain with no questions, added after the session's sign-off: its own is due
    feed('state', {la: state('la', 0), lb: state('lb', 1)});
    feed('plan', {fix: {run: 'fix', decisions: [], branches: [branch('la'), branch('lb')],
                        signed_off: {at: '2026-11-07T10:00:00', by: 'Selftest', decisions: [], branches: ['la']}}});
    if (button('plan', 'Sign Off The Session')) fail('the session is signed off, yet its bar shows');
    const b = button('rounds', 'Sign Off This Chain');
    if (!b || b.disabled) fail('no live sign-off on lb\'s tab: ' + text('rounds'));
    const tb = document.getElementById('tab-lb'), ta = document.getElementById('tab-la');
    if (!tb || tb.textContent.indexOf('needs you') < 0) fail('lb\'s tab doesn\'t say it needs you: ' + (tb && tb.textContent));
    if (!ta || ta.textContent.indexOf('needs you') >= 0) fail('la is covered by the session\'s sign-off: ' + (ta && ta.textContent));
    b.fire('click');
    const w = writes.find(x => x.path === 'signoff/fix~lb');
    if (!w || w.rec.scope !== 'lb' || w.rec.branches) fail('the chain\'s sign-off wrote: ' + JSON.stringify(writes));
  } else if (kase === 'chain-round') {   // a chain's own question: on its tab, not across the session
    feed('state', {la: state('la', 0), lb: state('lb', 1)});
    feed('plan', {fix: {run: 'fix', decisions: [q(1), q(2, 'lb')], branches: [branch('la'), branch('lb')]}});
    if (text('rounds').indexOf('Question 2') < 0 || text('rounds').indexOf('Round 1: 1 Question') < 0) fail('lb\'s tab lacks its round: ' + text('rounds'));
    if (text('plan').indexOf('Question 2') >= 0) fail('the session part shows lb\'s own question: ' + text('plan'));
    if (text('plan').indexOf('Question 1') < 0) fail('the session part lacks the cross-cutting question: ' + text('plan'));
    const go = button('rounds', 'Send This Round To Claude');
    if (!go || !go.disabled) fail('the round can be sent before its question is answered');
  } else if (kase === 'pr-link') {   // a pull request whose head is no tab of the session links to GitHub only
    feed('state', {la: state('la', 0)});
    feed('session', {fix: {run: 'fix', kind: 'fix', label: 'laneloop:fix', prs: [
      {number: 11, title: 'Chain la', url: 'https://github.com/o/r/pull/11', ci: 'green', tab: 'la'},
      {number: 12, title: 'Elsewhere', url: 'https://github.com/o/r/pull/12', ci: 'failing', tab: ''}]}});
    const t = document.getElementById('prs').all().filter(n => n.className === 'pt');
    const by = name => t.find(n => n.textContent === name);
    if (!by('Chain la') || by('Chain la').tagName !== 'A') fail('PR 11 doesn\'t open la\'s tab: ' + text('prs'));
    if (!by('Elsewhere') || by('Elsewhere').tagName !== 'SPAN') fail('PR 12 links to a tab no chain has');
    if (text('prs').indexOf('CI failing') < 0) fail('PR 12\'s CI isn\'t shown: ' + text('prs'));
  } else fail('no case ' + kase);
  console.log('ok ' + kase);
})().catch(e => fail(e && e.stack || e));
