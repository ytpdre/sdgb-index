import {
  services, regions, states, INTERVALS, LIMIT, reached, selectServices,
  summarize, probe, addresses, parseHistory, meterLevel,
} from './monitor.js';

const $ = selector => document.querySelector(selector);
const key = 'mai.rounds.v1';
const filterButtons = document.querySelectorAll('#filters button');
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const calendar = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' });
const stamp = time => `${calendar.format(time)} ${clock.format(time)}`;
const describe = result => states[result.state].label + (reached(result) ? ` · ${result.ms} ms` : '');
const rows = new Map();
const segments = 32;
let region = 'all';
let interval = Number(read('mai.interval') ?? 60);
if (!INTERVALS.includes(interval)) interval = 60;
let history = parseHistory(read(key));
let saved = true;
let inFlight = null;
let offline = !navigator.onLine;
let latest = {time: null, results: {}};

function read(name) {
  try { return localStorage.getItem(name); } catch { return null; }
}
function save(name, value) {
  try { localStorage.setItem(name, value); return true; } catch { return false; }
}
function setSymbol(parent, name) {
  parent.querySelector('use').setAttribute('href', `./ui.svg#${name}`);
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

const dark = matchMedia('(prefers-color-scheme: dark)');
function paintTheme() {
  const mode = document.documentElement.dataset.theme ?? (dark.matches ? 'dark' : 'light');
  const next = mode === 'dark' ? '浅色' : '深色';
  setSymbol($('#theme'), mode === 'dark' ? 'sun' : 'moon');
  $('#theme').title = `切换到${next}模式`;
  $('#theme').setAttribute('aria-label', $('#theme').title);
  return mode;
}
$('#theme').addEventListener('click', () => {
  const next = paintTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  save('mai.theme', next);
  paintTheme();
});
dark.addEventListener('change', paintTheme);
paintTheme();

function updateSummary() {
  const summary = summarize(selectServices(region), latest.results);
  const tone = offline ? 'offline' : summary.tone;
  $('#summary').dataset.state = tone;
  setSymbol($('.main-symbol'), states[tone].icon);
  $('#status-title').textContent = offline ? '当前网络已离线' : summary.title;
  const { total, up, pending } = summary;
  const prefix = region === 'all' ? '' : regions[region] + ' · ';
  let text = prefix + `${up} / ${total} 个服务可达`;
  if (pending) text = prefix + `已完成 ${total - pending} / ${total} 项检测`;
  else if (latest.time) text += ` · 更新于 ${clock.format(latest.time)}`;
  $('#summary-detail').textContent = offline ? '网络恢复后将自动重新检测' : text;
}

function makeRow(service) {
  const row = $('#service-row').content.firstElementChild.cloneNode(true);
  const button = row.querySelector('.row');
  const detail = row.querySelector('.detail');
  detail.id = `detail-${service.id}`;
  button.setAttribute('aria-controls', detail.id);
  row.dataset.region = service.region;
  row.querySelector('.tile').dataset.icon = service.icon;
  setSymbol(row.querySelector('.tile'), service.icon);
  row.querySelector('.name').textContent = service.name;
  row.querySelector('.tag').textContent = regions[service.region];
  row.querySelector('.domain').textContent = service.host;
  row.querySelector('.meter').append(...Array.from({length: segments}, () => document.createElement('i')));
  if (service.note) {
    const note = row.querySelector('.detail-note');
    note.hidden = false;
    note.textContent = service.note;
  }
  button.addEventListener('click', () => {
    detail.hidden = !detail.hidden;
    button.setAttribute('aria-expanded', String(!detail.hidden));
    if (!detail.hidden) {
      drawStrip(service);
      resolveHost(service);
    }
  });
  rows.set(service.id, row);
  $('#services').append(row);
}

function renderRow(service) {
  const row = rows.get(service.id);
  const result = latest.results[service.id];
  const state = offline ? 'offline' : result?.state ?? 'pending';
  row.dataset.state = state;
  const level = offline ? 0 : meterLevel(result, segments);
  row.querySelectorAll('.meter i').forEach((tick, n) => tick.classList.toggle('filled', n < level));
  const duration = row.querySelector('.duration');
  duration.textContent = !offline && reached(result) ? result.ms : '—';
  if (!offline && reached(result)) duration.append(element('span', ' ms'));
  const label = row.querySelector('.state-label');
  setSymbol(label, states[state].icon);
  label.querySelector('span').textContent = states[state].label;
}

const cache = new Map();
async function resolveHost(service) {
  const target = rows.get(service.id).querySelector('.address');
  let record = cache.get(service.id);
  if (!record || Date.now() - record.time >= 60000) {
    record = { time: Date.now(), lookup: addresses(service.host) };
    cache.set(service.id, record);
  }
  target.textContent = '正在解析…';
  const ips = await record.lookup;
  target.textContent = ips.length ? ips.join('、') : '暂无解析结果';
  if (!ips.length) cache.delete(service.id);
}

function drawStrip(service) {
  const detail = rows.get(service.id).querySelector('.detail');
  if (detail.hidden) return;
  const strip = detail.querySelector('.strip');
  const reading = detail.querySelector('.reading');
  const samples = history.map(round => ({ time: round.time, result: round.results[service.id] })).reverse();
  const up = samples.filter(({result}) => reached(result)).length;
  detail.querySelector('.range').textContent = `最近 ${samples.length} 次检测`;
  detail.querySelector('.uptime').textContent = samples.length ? `可达率 ${+(100 * up / samples.length).toFixed(1)}%` : '等待采样';
  const focused = strip.contains(document.activeElement);
  const activeTime = strip.querySelector('[tabindex="0"]')?.dataset.time;
  strip.replaceChildren(...Array.from({length: LIMIT - samples.length}, () => document.createElement('i')));
  reading.textContent = '本轮检测完成后显示首条记录';
  const buttons = samples.map(({time, result}) => {
    const tick = document.createElement('button');
    tick.type = 'button';
    tick.dataset.state = result.state;
    tick.dataset.time = time;
    tick.tabIndex = -1;
    tick.setAttribute('aria-label', `${stamp(time)} · ${describe(result)}`);
    tick.addEventListener('pointerenter', () => highlight(tick));
    tick.addEventListener('click', () => highlight(tick));
    tick.addEventListener('focus', () => highlight(tick));
    tick.addEventListener('keydown', event => {
      if (event.key === 'ArrowRight') tick.nextElementSibling?.focus();
      if (event.key === 'ArrowLeft') tick.previousElementSibling?.focus();
    });
    return tick;
  });
  function highlight(tick) {
    if (!tick) return;
    for (const item of buttons) item.tabIndex = item === tick ? 0 : -1;
    reading.textContent = tick.getAttribute('aria-label');
  }
  strip.append(...buttons);
  const selected = (focused && buttons.find(item => item.dataset.time === activeTime)) || buttons.at(-1);
  highlight(selected);
  if (focused) selected?.focus({preventScroll: true});
}

function drawHistory() {
  const container = $('#rounds');
  const open = new Set([...container.querySelectorAll('details[open]')].map(item => item.dataset.time));
  $('#history-note').textContent = saved ? `此浏览器最近 ${history.length} 次完整检测，按本地时间显示。` : '浏览器存储不可用，新记录仅在此页面保留。';
  if (!history.length) {
    container.replaceChildren(element('p', '尚无记录，请等待首次检测完成。', 'empty'));
    return;
  }
  container.replaceChildren(...history.map(round => {
    const summary = summarize(services, round.results);
    const entry = document.createElement('details');
    entry.dataset.time = round.time;
    entry.open = open.has(entry.dataset.time);
    const label = element('summary', stamp(round.time));
    const ratio = element('span', `${summary.up} / ${summary.total} 可达`);
    ratio.dataset.state = summary.tone;
    label.append(ratio);
    entry.append(label);
    for (const service of services) {
      const result = round.results[service.id];
      const line = element('p', service.name + ' · ' + regions[service.region]);
      const metric = element('span', describe(result));
      metric.dataset.state = result.state;
      line.append(metric);
      entry.append(line);
    }
    return entry;
  }));
}

async function checkAll() {
  if (inFlight || offline) return;
  inFlight = new AbortController();
  const {signal} = inFlight;
  const round = {time: null, results: {}};
  $('#refresh').disabled = true;
  $('#next').textContent = '正在检测…';
  // Stream the first round. During a refresh keep the last complete snapshot on screen.
  if (!latest.time) {
    latest = round;
    services.forEach(renderRow);
    updateSummary();
  }
  await Promise.all(services.map(async service => {
    round.results[service.id] = await probe(service, {signal});
    if (!signal.aborted && latest === round) {
      renderRow(service);
      updateSummary();
    }
  }));
  if (signal.aborted) return;
  round.time = Date.now();
  latest = round;
  const prior = saved ? parseHistory(read(key)) : history;
  history = [latest, ...prior].slice(0, LIMIT);
  saved = save(key, JSON.stringify(history));
  for (const service of services) {
    renderRow(service);
    drawStrip(service);
    if (!rows.get(service.id).querySelector('.detail').hidden) resolveHost(service);
  }
  if ($('#history').open) drawHistory();
  inFlight = null;
  $('#refresh').disabled = false;
  updateSummary();
  tick();
}

function tick() {
  const text = $('#next');
  if (offline) text.textContent = '已暂停检测';
  else if (inFlight) text.textContent = '正在检测…';
  else if (interval === 0) text.textContent = '自动刷新已关闭';
  else {
    const seconds = Math.max(0, interval - Math.floor((Date.now() - latest.time) / 1000));
    text.textContent = `${seconds} 秒后自动检测`;
    if (!seconds && !document.hidden) checkAll();
  }
}
function showInterval() {
  $('#interval').value = interval;
  $('#interval-text').textContent = interval === 0 ? '已关闭' : interval === 300 ? '5 分钟' : `${interval} 秒`;
}
$('#interval').addEventListener('change', event => {
  interval = Number(event.target.value);
  save('mai.interval', interval);
  showInterval();
  tick();
});
$('#refresh').addEventListener('click', checkAll);
for (const button of filterButtons) {
  button.addEventListener('click', () => {
    region = button.dataset.region;
    filterButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    for (const row of rows.values()) row.hidden = region !== 'all' && row.dataset.region !== region;
    updateSummary();
  });
}
for (const trigger of document.querySelectorAll('[data-open]')) {
  trigger.addEventListener('click', () => {
    if (trigger.dataset.open === 'history') drawHistory();
    document.getElementById(trigger.dataset.open).showModal();
  });
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
}
function markOffline() {
  offline = true;
  inFlight?.abort();
  inFlight = null;
  latest = {time: null, results: {}};
  $('#refresh').disabled = true;
  services.forEach(renderRow);
  updateSummary();
  tick();
}
window.addEventListener('offline', markOffline);
window.addEventListener('online', () => { offline = false; checkAll(); });
document.addEventListener('visibilitychange', tick);
services.forEach(makeRow);
showInterval();
if (offline) markOffline();
else checkAll();
setInterval(tick, 1000);
