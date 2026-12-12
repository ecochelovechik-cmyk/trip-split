/* Дележка расходов в поездке — вся логика клиента.
   Свёртка операций в состояние, расчёты (в целых центах), взаимозачёт,
   синхронизация с Worker по SPEC.md, офлайн-очередь, Telegram Mini App.
   Никаких хардкод-строк на русском — все тексты идут через window.T(key, vars). */
(function(){
"use strict";

var T = window.T;

/* ========== константы ========== */
var LS_TRIPS = "ts.trips";
var LS_QUEUE_PREFIX = "ts.queue.";
var LS_ME_PREFIX = "ts.me.";
var LS_LANG = "ts.lang";
var LS_HISTORY_PREFIX = "ts.history.";
var HISTORY_MAX = 200;
var POLL_MS = 8000;
var APP_VERSION_DATE = "12.12.2026";
var CATS = ["food","transport","lodging","fun","shopping","other"];
var CAT_ICON = {food:"🍔", transport:"🚗", lodging:"🏨", fun:"🎉", shopping:"🛍️", other:"✳️"};
var NO_DEC = {UZS:1,JPY:1,KRW:1,VND:1,IDR:1,CLP:1,ISK:1,HUF:1,KZT:1,KGS:1,TJS:1,LAK:1,MMK:1,KHR:1,PYG:1,RWF:1,XOF:1,XAF:1,COP:1,IRR:1,AMD:1};
// UZS/KGS без общепринятого юникод-символа — показываем код валюты (не зависит от языка интерфейса)
var SYM = {USD:"$",EUR:"€",RUB:"₽",GBP:"£",JPY:"¥",CNY:"¥",TRY:"₺",KZT:"₸",THB:"฿",AED:"AED",GEL:"₾",INR:"₹",VND:"₫",KRW:"₩",AZN:"₼",AMD:"֏",PLN:"zł",ILS:"₪",EGP:"E£",MYR:"RM",IDR:"Rp",
  SGD:"S$",HKD:"HK$",TWD:"NT$",PHP:"₱",CHF:"CHF",CAD:"C$",AUD:"A$",NZD:"NZ$",CZK:"Kč",HUF:"Ft",
  UAH:"₴",MNT:"₮",NPR:"₨",LKR:"₨",PKR:"₨",BDT:"৳",KHR:"៛",LAK:"₭",ZAR:"R",BRL:"R$",SAR:"﷼",QAR:"﷼"};
// Страна → её валюта. Выбор страны ставит валюту новых трат (как в калькуляторе
// себестоимости: человек думает «я в Корее», а не «мне нужен код KRW»).
var COUNTRIES = [
  {cur:"KRW", flag:"🇰🇷", ru:"Корея"},        {cur:"CNY", flag:"🇨🇳", ru:"Китай"},
  {cur:"THB", flag:"🇹🇭", ru:"Таиланд"},      {cur:"TRY", flag:"🇹🇷", ru:"Турция"},
  {cur:"AED", flag:"🇦🇪", ru:"ОАЭ"},          {cur:"UZS", flag:"🇺🇿", ru:"Узбекистан"},
  {cur:"KZT", flag:"🇰🇿", ru:"Казахстан"},    {cur:"KGS", flag:"🇰🇬", ru:"Киргизия"},
  {cur:"RUB", flag:"🇷🇺", ru:"Россия"},       {cur:"GEL", flag:"🇬🇪", ru:"Грузия"},
  {cur:"JPY", flag:"🇯🇵", ru:"Япония"},       {cur:"VND", flag:"🇻🇳", ru:"Вьетнам"},
  {cur:"IDR", flag:"🇮🇩", ru:"Индонезия"},    {cur:"MYR", flag:"🇲🇾", ru:"Малайзия"},
  {cur:"SGD", flag:"🇸🇬", ru:"Сингапур"},     {cur:"INR", flag:"🇮🇳", ru:"Индия"},
  {cur:"EGP", flag:"🇪🇬", ru:"Египет"},       {cur:"AZN", flag:"🇦🇿", ru:"Азербайджан"},
  {cur:"AMD", flag:"🇦🇲", ru:"Армения"},      {cur:"TJS", flag:"🇹🇯", ru:"Таджикистан"},
  {cur:"USD", flag:"🇺🇸", ru:"США"},          {cur:"EUR", flag:"🇪🇺", ru:"Еврозона"},
  {cur:"GBP", flag:"🇬🇧", ru:"Британия"},     {cur:"CHF", flag:"🇨🇭", ru:"Швейцария"},
  {cur:"PLN", flag:"🇵🇱", ru:"Польша"},       {cur:"CZK", flag:"🇨🇿", ru:"Чехия"},
  {cur:"ILS", flag:"🇮🇱", ru:"Израиль"},      {cur:"SAR", flag:"🇸🇦", ru:"Саудовская Аравия"},
  {cur:"HKD", flag:"🇭🇰", ru:"Гонконг"},      {cur:"PHP", flag:"🇵🇭", ru:"Филиппины"}
];
// Частые направления — вверху списка; остальные ниже по алфавиту.
var POPULAR = ["USD","EUR","RUB","UZS","KRW","CNY","KZT","KGS","TRY","AED","THB","GEL"];
var CURRENCIES_MORE = ["AMD","ARS","AUD","AZN","BDT","BGN","BHD","BRL","BYN","CAD","CHF","CLP","COP","CZK",
  "DKK","EGP","GBP","HKD","HUF","IDR","ILS","INR","IQD","JOD","JPY","KHR","KWD","LAK","LKR","MAD","MDL",
  "MNT","MXN","MYR","NOK","NPR","NZD","OMR","PEN","PHP","PKR","PLN","QAR","RON","RSD","SAR","SEK","SGD",
  "TJS","TND","TWD","UAH","VND","ZAR"];

var app = document.getElementById("app");

/* ========== состояние модуля ========== */
var TRIP_ID = null;     // id открытой сейчас поездки
var TRIP_META = null;   // запись из ts.trips для этой поездки (lastSeq, localOnly, appliedIds, state...)
var S = null;            // TRIP_META.state — свёрнутое состояние поездки (см. SPEC "Итоговое состояние")
var ME = null;           // participant id "кто я" на этом телефоне
var filterText = "";
var filterCategory = "";
var TRIP_VIEW = "main"; // "main" | "history"
var pollTimer = null;
var syncBusy = false;
var lastSyncError = null;

/* ========== Telegram Mini App ========== */
var TG = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
var TG_USER = null;
var TG_PROFILE = null;   // {id, username, photo} того, кто открыл приложение в Telegram
var SERVER_VERSION = "";  // версия воркера из /api/health — старый сервер не знает person.tg

function initTelegram(){
  if(!TG) return;
  try{ TG.ready(); }catch(e){}
  try{ TG.expand(); }catch(e){}
  if(TG.initDataUnsafe && TG.initDataUnsafe.user){
    var u = TG.initDataUnsafe.user;
    TG_USER = ((u.first_name||"") + " " + (u.last_name||"")).trim() || u.username || null;
    if(u.id) TG_PROFILE = { id: u.id, username: cleanTgUsername(u.username), photo: cleanTgPhoto(u.photo_url) };
  }
  applyTelegramTheme();
  if(typeof TG.onEvent === "function"){
    try{ TG.onEvent("themeChanged", applyTelegramTheme); }catch(e){}
  }
}
function applyTelegramTheme(){
  if(!TG || !TG.themeParams) return;
  var tp = TG.themeParams;
  var root = document.documentElement.style;
  if(tp.bg_color){ root.setProperty("--bg", tp.bg_color); root.setProperty("--surface", tp.bg_color); }
  if(tp.secondary_bg_color) root.setProperty("--surface-2", tp.secondary_bg_color);
  if(tp.text_color) root.setProperty("--ink", tp.text_color);
  if(tp.hint_color) root.setProperty("--muted", tp.hint_color);
  if(tp.button_color) root.setProperty("--accent", tp.button_color);
  else if(tp.link_color) root.setProperty("--accent", tp.link_color);
}
function cleanTgUsername(v){ v = String(v||"").replace(/^@/,""); return /^[A-Za-z0-9_]{3,40}$/.test(v) ? v : ""; }
function cleanTgPhoto(v){ v = String(v||""); return (/^https:\/\/[^\s"'<>]+$/.test(v) && v.length < 500) ? v : ""; }
function tgInitData(){ return (TG && TG.initData) ? TG.initData : null; }

/* ========== мелкие утилиты ========== */
function uid(){ return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2,7); }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function todayISO(){ var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10); }
function parseAmount(str){
  var v = String(str||"").replace(/[\s ]/g,"").replace(",", ".").replace(/[^\d.]/g,"");
  var n = parseFloat(v);
  return isFinite(n) ? n : NaN;
}

/* ========== хранилище (localStorage) ========== */
function loadTrips(){
  try{ var v = JSON.parse(localStorage.getItem(LS_TRIPS) || "[]"); return Array.isArray(v) ? v : []; }
  catch(e){ return []; }
}
function saveTrips(list){
  try{ localStorage.setItem(LS_TRIPS, JSON.stringify(list)); }
  catch(e){ toast(T("error.storageFailed")); }
}
function loadQueue(tripId){
  try{ var v = JSON.parse(localStorage.getItem(LS_QUEUE_PREFIX+tripId) || "[]"); return Array.isArray(v) ? v : []; }
  catch(e){ return []; }
}
function saveQueue(tripId, arr){
  try{ localStorage.setItem(LS_QUEUE_PREFIX+tripId, JSON.stringify(arr)); }
  catch(e){ toast(T("error.storageFailed")); }
}
function enqueueOp(tripId, op){
  var q = loadQueue(tripId);
  q.push(op);
  saveQueue(tripId, q);
}
function queueLen(){ return TRIP_ID ? loadQueue(TRIP_ID).length : 0; }
function loadMe(tripId){ try{ return localStorage.getItem(LS_ME_PREFIX+tripId) || null; }catch(e){ return null; } }
function saveMe(tripId, id){
  try{
    if(id) localStorage.setItem(LS_ME_PREFIX+tripId, id);
    else localStorage.removeItem(LS_ME_PREFIX+tripId);
  }catch(e){}
}
function loadLang(){ try{ return localStorage.getItem(LS_LANG) || "ru"; }catch(e){ return "ru"; } }
function saveLang(v){ try{ localStorage.setItem(LS_LANG, v); }catch(e){} }

/* ========== история действий: витрина, НЕ источник истины (см. SPEC.md) ========== */
function loadHistory(tripId){
  try{ var v = JSON.parse(localStorage.getItem(LS_HISTORY_PREFIX+tripId) || "[]"); return Array.isArray(v) ? v : []; }
  catch(e){ return []; }
}
function saveHistory(tripId, arr){
  try{ localStorage.setItem(LS_HISTORY_PREFIX+tripId, JSON.stringify(arr)); }
  catch(e){ /* витрина необязательна — тихий отказ тут не теряет данные */ }
}
function pushHistory(tripId, op){
  var arr = loadHistory(tripId);
  arr.push({ seq: op.seq, kind: op.kind, ts: op.ts, author: op.author, payload: op.payload });
  arr.sort(function(a,b){ return (a.seq||0) - (b.seq||0); });
  if(arr.length > HISTORY_MAX) arr = arr.slice(arr.length - HISTORY_MAX);
  saveHistory(tripId, arr);
}

function persistState(){
  if(!TRIP_ID || !TRIP_META) return;
  TRIP_META.state = S;
  TRIP_META.name = S.trip.name;
  TRIP_META.base = S.trip.base;
  TRIP_META.touched = Date.now();
  var list = loadTrips();
  var idx = -1;
  for(var i=0;i<list.length;i++){ if(list[i].id === TRIP_ID){ idx = i; break; } }
  if(idx >= 0) list[idx] = TRIP_META; else list.push(TRIP_META);
  saveTrips(list);
}
function markApplied(opId){
  TRIP_META.appliedIds.push(opId);
  if(TRIP_META.appliedIds.length > 6000){ TRIP_META.appliedIds = TRIP_META.appliedIds.slice(-5500); }
}

/* ========== свёртка операций в состояние (см. SPEC.md) ========== */
function freshState(){
  return {
    trip: {name:"", base:"USD"},
    currencies: [{code:"USD", rate:1}],
    people: [],
    expenses: [],
    payments: []
  };
}
/* shares валиден, если сумма его значений (в валюте траты) равна amount с точностью
   до наименьшей единицы валюты, и ключи ⊆ parts. Иначе — как будто shares не было
   (см. SPEC.md "shares" и "Свёртка операций в состояние"). */
function normalizeShares(p){
  if(!p || typeof p.shares !== "object" || p.shares === null || Array.isArray(p.shares)) return null;
  var parts = Array.isArray(p.parts) ? p.parts : [];
  var partsSet = {};
  parts.forEach(function(id){ partsSet[id] = true; });
  var keys = Object.keys(p.shares);
  if(!keys.length) return null;
  for(var i=0;i<keys.length;i++){ if(!partsSet[keys[i]]) return null; }
  var code = (p.cur||"USD").toUpperCase();
  var unit = NO_DEC[code] ? 1 : 100;
  var out = {}, sum = 0;
  for(var j=0;j<keys.length;j++){
    var v = Number(p.shares[keys[j]]);
    if(!isFinite(v)) v = 0;
    out[keys[j]] = v;
    sum += Math.round(v*unit);
  }
  var target = Math.round((Number(p.amount)||0)*unit);
  if(sum !== target) return null;
  return out;
}
function normalizeCategory(p){
  var c = (p && typeof p.category === "string") ? p.category.trim().toLowerCase() : "";
  return CATS.indexOf(c) >= 0 ? c : "";
}
function expenseFromPayload(p){
  var out = {
    id: p.eid, title: p.title || "", amount: Number(p.amount)||0,
    cur: (p.cur||"USD").toUpperCase(), payer: p.payer,
    parts: Array.isArray(p.parts) ? p.parts.slice() : [],
    date: p.date || "", note: p.note || "",
    category: normalizeCategory(p)
  };
  var shares = normalizeShares(p);
  if(shares) out.shares = shares;
  // свой курс траты: только положительное число, иначе считаем по общему курсу валюты
  var rate = Number(p.rate);
  if(isFinite(rate) && rate > 0) out.rate = rate;
  return out;
}
function paymentFromPayload(p){
  return { id: p.payid, from: p.from, to: p.to, amount: Number(p.amount)||0, date: p.date || "", note: p.note || "" };
}
function applyOp(state, op){
  var p = op.payload || {};
  switch(op.kind){
    case "trip.meta":
      if(typeof p.name === "string" && p.name.trim()) state.trip.name = p.name.trim();
      if(typeof p.base === "string" && p.base.trim()){
        state.trip.base = p.base.trim().toUpperCase();
        var has = false;
        for(var i=0;i<state.currencies.length;i++){ if(state.currencies[i].code === state.trip.base) has = true; }
        if(!has) state.currencies.push({code: state.trip.base, rate:1});
      }
      // валюта новых трат (страна пребывания); "" — снова считать в базовой
      if(typeof p.spendCur === "string") state.trip.spendCur = p.spendCur.trim().toUpperCase();
      state.currencies.forEach(function(c){ if(c.code === state.trip.base) c.rate = 1; });
      break;
    case "person.add":
      if(p.pid && !state.people.some(function(x){return x.id===p.pid;})) state.people.push({id:p.pid, name:p.name || "?"});
      break;
    case "person.rename":
      var per = state.people.filter(function(x){return x.id===p.pid;})[0];
      if(per && p.name) per.name = p.name;
      break;
    case "person.del":
      state.people = state.people.filter(function(x){return x.id !== p.pid;});
      break;
    case "person.tg":
      var pt = state.people.filter(function(x){return x.id===p.pid;})[0];
      if(pt){
        if(p.tgId) pt.tg = { id: Number(p.tgId)||0, username: cleanTgUsername(p.username), photo: cleanTgPhoto(p.photo) };
        else delete pt.tg;
      }
      break;
    case "cur.set":
      if(p.code){
        var code = p.code.toUpperCase();
        if(code === state.trip.base) break; // база всегда rate=1, редактированию не подлежит
        var rate = Number(p.rate);
        if(!isFinite(rate) || rate <= 0) break;
        var cur = state.currencies.filter(function(c){return c.code===code;})[0];
        if(cur) cur.rate = rate; else state.currencies.push({code:code, rate:rate});
      }
      break;
    case "cur.del":
      if(p.code){
        var delCode = p.code.toUpperCase();
        if(delCode !== state.trip.base) state.currencies = state.currencies.filter(function(c){return c.code!==delCode;});
      }
      break;
    case "expense.add":
      if(p.eid && !state.expenses.some(function(x){return x.id===p.eid;})) state.expenses.push(expenseFromPayload(p));
      break;
    case "expense.edit":
      var idx = -1;
      for(var j=0;j<state.expenses.length;j++){ if(state.expenses[j].id === p.eid){ idx = j; break; } }
      if(idx >= 0) state.expenses[idx] = expenseFromPayload(p);
      break;
    case "expense.del":
      state.expenses = state.expenses.filter(function(x){return x.id !== p.eid;});
      break;
    case "payment.add":
      if(p.payid && !state.payments.some(function(x){return x.id===p.payid;})) state.payments.push(paymentFromPayload(p));
      break;
    case "payment.del":
      state.payments = state.payments.filter(function(x){return x.id !== p.payid;});
      break;
  }
  return state;
}

/* ========== деньги — расчёты в целых центах (см. SPEC.md "Деньги") ========== */
function personById(id){ return S.people.filter(function(p){return p.id===id;})[0]; }
function nameOf(id){ var p = personById(id); return p ? p.name : "—"; }
function avatarHTML(p){
  // буква лежит под фото: если картинка не загрузилась (приватность, офлайн) — видна буква
  var letter = esc(((p && p.name) || "?").trim().charAt(0).toUpperCase());
  var img = (p && p.tg && p.tg.photo) ? '<img src="'+esc(p.tg.photo)+'" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "";
  return '<span class="ava ava-l">'+letter+img+'</span>';
}
function tgLinkHTML(p){
  if(!p || !p.tg) return "";
  var href = p.tg.username ? "https://t.me/" + p.tg.username : (p.tg.id ? "tg://user?id=" + p.tg.id : "");
  if(!href) return "";
  return '<a class="tg-link" data-act="tglink" href="'+esc(href)+'" target="_blank" rel="noopener" title="'+esc(T("tg.write"))+'">'+esc(p.tg.username ? "@"+p.tg.username : T("tg.write"))+'</a>';
}
/* Человек «как везде»: аватар + имя + ссылка написать в Telegram (если он привязал себя). */
function personHTML(id){
  var p = personById(id);
  return '<span class="person">'+avatarHTML(p)+'<span>'+esc(nameOf(id))+'</span>'+tgLinkHTML(p)+'</span>';
}
function baseCode(){ return S.trip.base; }
// Валюта, в которой сейчас тратим (страна пребывания). Если она пропала из списка
// валют поездки — молча откатываемся на базовую, чтобы форму траты не заклинило.
function spendCode(){
  var c = S.trip.spendCur;
  if(c && S.currencies.some(function(x){return x.code===c;})) return c;
  return baseCode();
}
function countryOf(code){
  for(var i=0;i<COUNTRIES.length;i++) if(COUNTRIES[i].cur===code) return COUNTRIES[i];
  return null;
}
function rateOf(code){
  var c = S.currencies.filter(function(x){return x.code===code;})[0];
  return c ? Number(c.rate) || 0 : 0;
}
function toCents(amount, code){ return Math.round((Number(amount)||0) * rateOf(code) * 100); }
/* Курс конкретной траты: свой, если задан (обменял наличные по своему курсу),
   иначе общий курс валюты из настроек поездки. Так же считает бот — см. telegram.js. */
function expenseRate(e){
  var own = Number(e && e.rate);
  return (isFinite(own) && own > 0) ? own : rateOf(e && e.cur);
}
function expenseCents(e, amount){
  var a = (amount === undefined) ? e.amount : amount;
  return Math.round((Number(a)||0) * expenseRate(e) * 100);
}
function fmtNum(value, code){
  var dec = NO_DEC[code] ? 0 : 2;
  var abs = Math.abs(value);
  var s = abs.toFixed(dec);
  var parts = s.split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (value < 0 ? "−" : "") + parts.join(",");
}
function money(cents, code){
  code = code || baseCode();
  var sym = SYM[code] || code;
  return fmtNum(cents/100, code) + " " + sym;
}
function moneyRaw(amount, code){
  var sym = SYM[code] || code;
  return fmtNum(amount, code) + " " + sym;
}

/* Доля каждого участника в центах базовой валюты для одной траты (см. SPEC.md "Деньги").
   Без shares — поровну, остаток по одной копейке первым по списку людей.
   С валидным shares — каждая доля переводится в центы по курсу траты, участники parts
   без записи получают 0; остаток округления (может быть и отрицательным) раздаётся
   по той же схеме, но только между участниками с ненулевой долей (если такие есть). */
function shareCentsForExpense(e, order){
  var out = {};
  var cents = expenseCents(e);
  var parts = (e.parts||[]).filter(function(id){ return order.hasOwnProperty(id); });
  if(!parts.length) return out;
  if(e.shares){
    var converted = {};
    parts.forEach(function(id){
      var v = e.shares.hasOwnProperty(id) ? Number(e.shares[id]) : 0;
      converted[id] = expenseCents(e, isFinite(v) ? v : 0);
    });
    var sum = 0; parts.forEach(function(id){ sum += converted[id]; });
    var remainder = cents - sum;
    var nonZero = parts.filter(function(id){ return converted[id] !== 0; });
    var targets = (nonZero.length ? nonZero : parts.slice()).sort(function(a,b){ return order[a]-order[b]; });
    var n = Math.abs(remainder), sign = remainder > 0 ? 1 : -1;
    for(var i=0;i<targets.length;i++){ converted[targets[i]] += (i<n ? sign : 0); }
    parts.forEach(function(id){ out[id] = converted[id]; });
  } else {
    var sorted = parts.slice().sort(function(a,b){ return order[a]-order[b]; });
    // Шаг деления — наименьшая РЕАЛЬНАЯ единица базовой валюты: для сума/воны/иены
    // это 1 единица (100 «центов»), а не копейка, которой у них не существует.
    // Иначе доли выходят вида 1 026 333,35 сума — цифры, которых не бывает в жизни.
    var step = baseStepCents();
    var units = Math.floor(cents/step);
    var per = Math.floor(units/sorted.length);
    var rem = units - per*sorted.length;
    sorted.forEach(function(id,i){ out[id] = (per + (i<rem?1:0)) * step; });
    // остаток мельче шага (бывает, если сумма траты не кратна единице валюты)
    // отдаём первому по списку, чтобы сумма долей точно равнялась сумме траты
    var placed = 0; sorted.forEach(function(id){ placed += out[id]; });
    if(placed !== cents) out[sorted[0]] += cents - placed;
  }
  return out;
}

// сколько «центов» в одной реальной единице базовой валюты: 1 сум = 100, 1 доллар = 1 цент
function baseStepCents(){ return NO_DEC[baseCode()] ? 100 : 1; }

function compute(){
  var paid = {}, share = {}, order = {};
  S.people.forEach(function(p,i){ paid[p.id]=0; share[p.id]=0; order[p.id]=i; });
  var totalCents = 0;
  S.expenses.forEach(function(e){
    var cents = expenseCents(e);
    var parts = (e.parts||[]).filter(function(id){ return paid.hasOwnProperty(id); });
    if(!parts.length || !cents) return;
    totalCents += cents;
    if(paid.hasOwnProperty(e.payer)) paid[e.payer] += cents;
    var sc = shareCentsForExpense(e, order);
    parts.forEach(function(id){ share[id] += sc[id] || 0; });
  });
  var settled = {};
  S.people.forEach(function(p){ settled[p.id]=0; });
  S.payments.forEach(function(pay){
    var c = Math.round((Number(pay.amount)||0)*100);
    if(settled.hasOwnProperty(pay.from)) settled[pay.from] += c;
    if(settled.hasOwnProperty(pay.to)) settled[pay.to] -= c;
  });
  var rows = S.people.map(function(p){
    return { id:p.id, name:p.name, paid:paid[p.id], share:share[p.id], settled:settled[p.id], balance: paid[p.id]-share[p.id]+settled[p.id] };
  });
  return { rows: rows, total: totalCents };
}
/* Порог «шума округления» в центах базовой валюты.
   При смене базовой валюты доли и возвраты пересчитываются по курсу, и на каждой
   трате остаётся копеечный хвост. Без порога это превращается в фантомные долги
   вроде «Аня → Вика 0,02 ฿», которых никто никому не должен.
   Для валют без копеек (сум, вон, донг) порог — одна целая единица. */
function noiseFloorCents(){ return NO_DEC[baseCode()] ? 100 : 5; }
function withoutNoise(cents){ return Math.abs(cents) <= noiseFloorCents() ? 0 : cents; }

/* Из чего складывается долг внутри пары a↔b: траты, где платил один, а участвовал
   другой, и возвраты между ними. sign=+1 — a должен b, −1 — b должен a. */
function pairItems(a, b){
  var order = {};
  S.people.forEach(function(p,i){ order[p.id]=i; });
  var items = [], net = 0;
  S.expenses.slice().sort(function(x,y){ return (x.date||"") < (y.date||"") ? -1 : 1; }).forEach(function(e){
    if(e.payer !== a && e.payer !== b) return;
    var other = e.payer === a ? b : a;
    if((e.parts||[]).indexOf(other) < 0 || !expenseCents(e)) return;
    var c = shareCentsForExpense(e, order)[other] || 0;
    if(!c) return;
    var sign = e.payer === b ? 1 : -1;
    items.push({e:e, cents:c, sign:sign});
    net += sign*c;
  });
  S.payments.forEach(function(p){
    if(!((p.from===a && p.to===b) || (p.from===b && p.to===a))) return;
    var c = Math.round((Number(p.amount)||0)*100);
    var sign = p.from === a ? -1 : 1;
    items.push({pay:p, cents:c, sign:sign});
    net += sign*c;
  });
  return { items:items, net:net };
}

/* Кто кому отдаёт — ПОПАРНО: каждый отдаёт тому, кто за него платил; встречные долги
   внутри пары зачитываются. К минимуму переводов не сводим — иначе непонятно, за что
   и кому платишь. Бот считает так же — worker/telegram.js, computeTransfers(). */
function transfers(){
  var floor = noiseFloorCents();
  var ids = S.people.map(function(p){ return p.id; });
  var out = [];
  for(var i=0;i<ids.length;i++){
    for(var j=i+1;j<ids.length;j++){
      var n = pairItems(ids[i], ids[j]).net;
      if(n > floor) out.push({from:ids[i], to:ids[j], cents:n});
      else if(n < -floor) out.push({from:ids[j], to:ids[i], cents:-n});
    }
  }
  return out.sort(function(x,y){ return y.cents - x.cents; });
}

/* Расшифровка по одному участнику: из каких трат сложилась его доля (и кто за
   них платил), что он сам оплатил за других, и возвраты. Всё в центах базовой. */
function personBreakdown(pid){
  var order = {};
  S.people.forEach(function(p,i){ order[p.id]=i; });
  var byPayer = {}, payerOrder = [], shareTotal = 0;
  var paidFor = [], paidTotal = 0;
  S.expenses.slice().sort(function(a,b){ return (a.date||"") < (b.date||"") ? -1 : 1; }).forEach(function(e){
    var cents = expenseCents(e);
    var parts = (e.parts||[]).filter(function(id){ return order.hasOwnProperty(id); });
    if(!parts.length || !cents) return;
    var sc = shareCentsForExpense(e, order);
    var mine = sc[pid] || 0;
    if(parts.indexOf(pid) >= 0 && mine){
      var payer = order.hasOwnProperty(e.payer) ? e.payer : "";
      if(!byPayer[payer]){ byPayer[payer] = {payer:payer, total:0, items:[]}; payerOrder.push(payer); }
      byPayer[payer].items.push({e:e, cents:mine});
      byPayer[payer].total += mine;
      shareTotal += mine;
    }
    if(e.payer === pid){
      paidFor.push({e:e, cents:cents, others:cents - mine});
      paidTotal += cents;
    }
  });
  var groups = payerOrder.map(function(k){ return byPayer[k]; }).sort(function(a,b){
    if(a.payer === pid) return 1; if(b.payer === pid) return -1; return b.total - a.total;
  });
  var pays = S.payments.filter(function(p){ return p.from === pid || p.to === pid; });
  return { groups:groups, shareTotal:shareTotal, paidFor:paidFor, paidTotal:paidTotal, payments:pays };
}

/* ========== автор операций ========== */
function authorName(){
  if(TG_USER) return TG_USER;
  if(TRIP_ID && ME){ var p = personById(ME); if(p) return p.name; }
  return T("author.guest");
}
function tryAutoMe(){
  if(!TG_USER || ME || !TRIP_ID || !S) return;
  var target = TG_USER.trim().toLowerCase();
  var match = S.people.filter(function(p){ return (p.name||"").trim().toLowerCase() === target; })[0];
  if(match){ ME = match.id; saveMe(TRIP_ID, ME); setTimeout(linkTelegramToMe, 0); }
}

/* Если приложение открыто в Telegram и человек выбрал «кто я» — привязываем к участнику
   его ник и фото, чтобы их видели все. Старый сервер операцию person.tg отвергает и
   очередь встаёт колом, поэтому шлём только когда /api/health сообщил свежую версию. */
function serverKnowsPersonTg(){ return !window.TRIP_API || SERVER_VERSION >= "2026-09-19"; }
function fetchServerVersion(){
  if(!window.TRIP_API || SERVER_VERSION) return;
  fetch(apiUrl("/api/health"), {cache:"no-store"}).then(function(r){ return r.json(); })
    .then(function(j){ SERVER_VERSION = String((j && j.version) || "0"); linkTelegramToMe(); })
    .catch(function(){});
}
function linkTelegramToMe(){
  if(!TG_PROFILE || !ME || !TRIP_ID || !S || !serverKnowsPersonTg()) return;
  var p = personById(ME);
  if(!p) return;
  var cur = p.tg || {};
  if(cur.id === TG_PROFILE.id && (cur.username||"") === TG_PROFILE.username && (cur.photo||"") === TG_PROFILE.photo) return;
  commit("person.tg", {pid: ME, tgId: TG_PROFILE.id, username: TG_PROFILE.username, photo: TG_PROFILE.photo});
}

/* ========== применение локального действия: применить + поставить в очередь + отправить ========== */
function commit(kind, payload){
  var op = { id: uid(), kind: kind, ts: Date.now(), author: authorName(), payload: payload };
  applyOp(S, op);
  markApplied(op.id);
  persistState();
  enqueueOp(TRIP_ID, op);
  renderTrip();
  syncNow();
}

/* ========== синхронизация с Worker (см. SPEC.md "API" и "Клиент: хранение и синхронизация") ========== */
function apiUrl(path){ return window.TRIP_API.replace(/\/+$/,"") + path; }
function makeApiError(status, json){
  var e = new Error((json && json.message) || ("HTTP " + status));
  e.status = status;
  e.code = json && json.error;
  e.message = (json && json.message) || T("error.sendFailed");
  return e;
}
function reportSyncError(err){
  var key = (err && err.code) || (err && err.status) || "network";
  if(TRIP_META && TRIP_META._lastErrKey !== key){
    TRIP_META._lastErrKey = key;
    toast((err && err.message) || T("error.sendFailed"));
  }
}

function flushQueue(){
  var queue = loadQueue(TRIP_ID);
  if(!queue.length) return Promise.resolve();
  var batch = queue.slice(0, 50);
  var body = { ops: batch, author: authorName() };
  var initData = tgInitData();
  if(initData) body.initData = initData;
  return fetch(apiUrl("/api/trip/" + encodeURIComponent(TRIP_ID) + "/ops"), {
    method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify(body)
  }).then(function(r){
    if(!r.ok) return r.json().catch(function(){return null;}).then(function(j){ throw makeApiError(r.status, j); });
    return r.json().catch(function(){ return {}; });
  }).then(function(){
    var sentIds = {};
    batch.forEach(function(o){ sentIds[o.id] = true; });
    var rest = loadQueue(TRIP_ID).filter(function(o){ return !sentIds[o.id]; });
    saveQueue(TRIP_ID, rest);
    if(rest.length) return flushQueue();
  });
}

function pollServer(){
  var appliedCount = 0;
  var since = TRIP_META.pendingInitialSync ? 0 : TRIP_META.lastSeq;
  function page(sinceSeq){
    return fetch(apiUrl("/api/trip/" + encodeURIComponent(TRIP_ID) + "?since=" + sinceSeq), {cache:"no-store"})
      .then(function(r){
        if(!r.ok) return r.json().catch(function(){return null;}).then(function(j){ throw makeApiError(r.status, j); });
        return r.json();
      })
      .then(function(res){
        var ops = (res.ops || []).slice().sort(function(a,b){ return a.seq - b.seq; });
        ops.forEach(function(op){
          if(TRIP_META.appliedIds.indexOf(op.id) === -1){
            applyOp(S, op);
            TRIP_META.appliedIds.push(op.id);
            pushHistory(TRIP_ID, op);
            appliedCount++;
          }
          if(op.seq > TRIP_META.lastSeq) TRIP_META.lastSeq = op.seq;
        });
        if(typeof res.seq === "number" && res.seq > TRIP_META.lastSeq) TRIP_META.lastSeq = res.seq;
        if(res.more){
          var maxSeq = ops.length ? ops[ops.length-1].seq : sinceSeq;
          return page(maxSeq);
        }
      });
  }
  return page(since).then(function(){
    TRIP_META.pendingInitialSync = false;
    TRIP_META.localOnly = false;
    TRIP_META.notFoundOnServer = false;
    persistState();
    return appliedCount;
  });
}

function syncNow(){
  if(!TRIP_ID || !TRIP_META) return;
  if(!window.TRIP_API){ updateStatus(); return; }
  if(TRIP_META.localOnly && !TRIP_META.pendingInitialSync){ updateStatus(); return; }
  var wasPendingInitial = TRIP_META.pendingInitialSync;
  var qBefore = queueLen();
  syncBusy = true; updateStatus();
  flushQueue()
    .then(function(){ return pollServer(); })
    .then(function(appliedCount){
      syncBusy = false; lastSyncError = null;
      if(TRIP_META) TRIP_META._lastErrKey = null;
      updateStatus();
      if(wasPendingInitial || appliedCount > 0 || qBefore !== queueLen()) renderTrip();
    })
    .catch(function(err){
      syncBusy = false; lastSyncError = err;
      if(TRIP_META && err && err.code === "not_found"){ TRIP_META.notFoundOnServer = true; persistState(); }
      reportSyncError(err);
      updateStatus();
      if(wasPendingInitial) renderTrip();
    });
}

function startPolling(){
  stopPolling();
  pollTimer = setInterval(function(){ if(document.visibilityState === "visible") syncNow(); }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onFocus);
}
function stopPolling(){
  if(pollTimer){ clearInterval(pollTimer); pollTimer = null; }
  document.removeEventListener("visibilitychange", onVisible);
  window.removeEventListener("focus", onFocus);
}
function onVisible(){ if(document.visibilityState === "visible") syncNow(); }
function onFocus(){ syncNow(); }

function updateStatus(){
  var el = document.getElementById("status");
  var textEl = document.getElementById("statusText");
  if(!el || !textEl) return;
  if(!TRIP_ID){ el.setAttribute("data-s","idle"); textEl.textContent = ""; return; }
  var qn = queueLen();
  if(!window.TRIP_API || (TRIP_META && TRIP_META.localOnly && !TRIP_META.pendingInitialSync)){
    // Сервера нет вовсе — отправлять некуда, и «не отправлено N» тут только пугает:
    // человек подумает, что данные потерялись. Пишем честно: всё лежит на этом телефоне.
    el.setAttribute("data-s","local");
    textEl.textContent = T("status.local");
    return;
  }
  if(lastSyncError){
    el.setAttribute("data-s","error");
    textEl.textContent = qn>0 ? T("status.offlineQueue",{n:qn}) : T("status.syncError");
    return;
  }
  // «сохраняю…» — только когда реально отправляем свои операции. Фоновая проверка чужих
  // изменений (каждые POLL_MS) статус не трогает, иначе он мигал каждые 8 с без действий.
  if(syncBusy && qn>0){ el.setAttribute("data-s","saving"); textEl.textContent = T("status.saving"); return; }
  if(qn>0){ el.setAttribute("data-s","saving"); textEl.textContent = T("status.offlineQueue",{n:qn}); return; }
  el.setAttribute("data-s","saved"); textEl.textContent = T("status.saved");
}

/* ========== маршрутизация: список поездок <-> поездка ========== */
function route(){
  stopPolling();
  var h = location.hash || "";
  // принимаем и «#t=<id>» (своя ссылка), и голый «#<id>» (так строил ссылку бот)
  var m = h.match(/^#t=([^&]*)/) || h.match(/^#([A-Za-z0-9]{10,})(?:&|$)/);
  if(m && m[1]){
    openTrip(decodeURIComponent(m[1]));
  } else {
    TRIP_ID = null; TRIP_META = null; S = null; ME = null;
    lastSyncError = null;
    setScreenList();
    renderTripList();
    updateStatus();
  }
}

function openTrip(id){
  var list = loadTrips();
  var rec = list.filter(function(x){return x.id===id;})[0];
  if(!rec){
    rec = { id:id, name:"", base:"USD", lastSeq:0, state: freshState(),
      localOnly: !window.TRIP_API, pendingInitialSync: !!window.TRIP_API, appliedIds: [] };
    list.push(rec);
    saveTrips(list);
  }
  if(rec.deleted){ delete rec.deleted; saveTrips(list); }
  TRIP_ID = id;
  TRIP_META = rec;
  S = rec.state;
  ME = loadMe(id);
  if(ME && !personById(ME)) ME = null;
  filterText = "";
  filterCategory = "";
  TRIP_VIEW = "main";
  lastSyncError = null;
  setScreenTrip();
  renderTrip();
  startPolling();
  syncNow();
  if(SERVER_VERSION) linkTelegramToMe(); else fetchServerVersion();
}

function tripLinkFor(id){ return location.origin + location.pathname + "#t=" + encodeURIComponent(id); }

function createTrip(name, base){
  name = (name||"").trim() || T("trips.untitled");
  base = (base||"USD").toUpperCase();
  function finish(id, localOnly, showFailToast){
    var rec = { id:id, name:name, base:base, lastSeq:0, state: freshState(), localOnly: localOnly, pendingInitialSync:false, appliedIds:[] };
    var list = loadTrips();
    list.push(rec);
    saveTrips(list);
    openTrip(id);
    commit("trip.meta", {name:name, base:base});
    // В пустом состоянии есть USD с курсом 1. Если база не USD, этот курс никто не задавал:
    // трата в долларах посчиталась бы как 1 $ = 1 единица базы. Убираем — доллары заводятся
    // с настоящим курсом, как любая другая валюта. Старые поездки не трогаем.
    if(base !== "USD") commit("cur.del", {code:"USD"});
    location.hash = "#t=" + encodeURIComponent(id);
    if(showFailToast) toast(T("trips.createFailed"));
    else toast(T("trips.created"));
  }
  if(window.TRIP_API){
    fetch(apiUrl("/api/trip"), {method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({name:name, base:base})})
      .then(function(r){ if(!r.ok) throw new Error("bad status"); return r.json(); })
      .then(function(res){ if(!res || !res.tripId) throw new Error("no tripId"); finish(res.tripId, false, false); })
      .catch(function(){ finish("local-"+uid(), true, true); });
  } else {
    finish("local-"+uid(), true, false);
  }
}

function copyTripLink(id){
  var link = tripLinkFor(id);
  function fallback(){
    var m = modal(T("trips.copyLink"), '<textarea class="inp" style="height:80px">'+esc(link)+'</textarea>', '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.close"))+'</button>');
    var ta = m.querySelector("textarea"); ta.focus(); ta.select();
  }
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(link).then(function(){ toast(T("trips.linkCopied")); }, fallback);
  } else fallback();
}

function toggleFavorite(id){
  var list = loadTrips();
  var idx = -1;
  for(var i=0;i<list.length;i++){ if(list[i].id === id){ idx = i; break; } }
  if(idx < 0) return;
  list[idx].favorite = !list[idx].favorite;
  saveTrips(list);
  renderTripList();
}

function confirmDeleteTrip(id){
  var list = loadTrips();
  var rec = list.filter(function(x){return x.id===id;})[0];
  var name = rec ? (rec.name || T("trips.untitled")) : id;
  var m = modal(T("trips.deleteConfirm.title"), "<div>"+esc(T("trips.deleteConfirm.body",{name:name}))+"</div>",
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("trips.deleteConfirm.cancel"))+'</button><button class="btn btn-danger" id="yes">'+esc(T("trips.deleteConfirm.ok"))+'</button>');
  m.querySelector("#yes").addEventListener("click", function(){
    // не стираем, а помечаем: поездка уходит в «Удалённые», откуда её можно вернуть
    var list2 = loadTrips();
    list2.forEach(function(x){ if(x.id===id){ x.deleted = Date.now(); x.favorite = false; } });
    saveTrips(list2);
    m.close();
    renderTripList();
    toast(T("trips.movedToTrash"));
  });
}
function restoreTrip(id){
  var list = loadTrips();
  list.forEach(function(x){ if(x.id===id) delete x.deleted; });
  saveTrips(list);
  renderTripList();
  toast(T("trips.restored"));
}
function confirmPurgeTrip(id){
  var rec = loadTrips().filter(function(x){return x.id===id;})[0];
  var name = rec ? (rec.name || T("trips.untitled")) : id;
  var bodyKey = (rec && rec.localOnly) ? "trips.purgeConfirm.bodyLocal" : "trips.purgeConfirm.body";
  var m = modal(T("trips.purgeConfirm.title"), "<div>"+esc(T(bodyKey,{name:name}))+"</div>",
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("trips.deleteConfirm.cancel"))+'</button><button class="btn btn-danger" id="yes">'+esc(T("trips.purge"))+'</button>');
  m.querySelector("#yes").addEventListener("click", function(){
    saveTrips(loadTrips().filter(function(x){return x.id!==id;}));
    try{ localStorage.removeItem(LS_QUEUE_PREFIX+id); localStorage.removeItem(LS_ME_PREFIX+id); localStorage.removeItem(LS_HISTORY_PREFIX+id); }catch(e){}
    m.close();
    renderTripList();
  });
}
/* В приложении с главного экрана нет адресной строки — ссылку некуда вставить. */
function openByLinkModal(){
  var m = modal(T("trips.byLink.title"),
    '<div class="field"><label for="blInp">'+esc(T("trips.byLink.label"))+'</label><input class="inp" id="blInp" autocomplete="off" placeholder="https://…#t=…"></div>',
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.cancel"))+'</button><button class="btn btn-primary" id="blOk">'+esc(T("trips.open"))+'</button>');
  m.querySelector("#blOk").addEventListener("click", function(){
    var v = m.querySelector("#blInp").value.trim();
    var mm = v.match(/[#&?]t=([A-Za-z0-9]{10,})/) || v.match(/#([A-Za-z0-9]{10,})/) || v.match(/^([A-Za-z0-9]{10,})$/);
    if(!mm){ toast(T("trips.byLink.bad")); return; }
    m.close();
    location.hash = "#t=" + encodeURIComponent(mm[1]);
  });
  setTimeout(function(){ var n=m.querySelector("#blInp"); if(n) n.focus(); }, 60);
}

function openNewTripModal(){
  var body = '<div class="field"><label for="ntName">'+esc(T("trips.new.name"))+'</label><input class="inp" id="ntName" placeholder="'+esc(T("trips.new.namePlaceholder"))+'" autocomplete="off"></div>'+
    '<div class="field"><label for="ntBase">'+esc(T("trips.new.base"))+'</label><select class="inp" id="ntBase">'+
    POPULAR.map(function(c){ return '<option value="'+esc(c)+'"'+(c==="USD"?" selected":"")+'>'+esc(c)+'</option>'; }).join("")+
    '</select></div>';
  var foot = '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("trips.new.cancel"))+'</button><button class="btn btn-primary" id="ntOk">'+esc(T("trips.new.create"))+'</button>';
  var m = modal(T("trips.new.title"), body, foot);
  m.querySelector("#ntOk").addEventListener("click", function(){
    var name = m.querySelector("#ntName").value.trim();
    if(!name){ toast(T("trips.new.nameRequired")); m.querySelector("#ntName").focus(); return; }
    var base = m.querySelector("#ntBase").value;
    m.close();
    createTrip(name, base);
  });
  enterSubmits(m, m.querySelector("#ntOk"));
  setTimeout(function(){ var n=m.querySelector("#ntName"); if(n) n.focus(); }, 60);
}

/* ========== экран: шапка ========== */
function setScreenTrip(){
  document.getElementById("btnBack").hidden = false;
  document.getElementById("brandMark").hidden = true;
  var tn = document.getElementById("tripName");
  tn.hidden = false;
  tn.value = S.trip.name;
}
function setScreenList(){
  document.getElementById("btnBack").hidden = true;
  document.getElementById("tripName").hidden = true;
  var bm = document.getElementById("brandMark");
  bm.hidden = !!TG; // Телеграм уже показывает свой заголовок
  bm.textContent = T("app.brand");
  document.getElementById("fab").hidden = true;
}
function renderAll(){
  document.title = T("app.brand");
  if(TRIP_ID){ setScreenTrip(); renderTrip(); }
  else { setScreenList(); renderTripList(); }
  updateStatus();
}

/* ========== экран: список поездок ========== */
function renderTripList(){
  var all = loadTrips();
  var list = all.filter(function(x){ return !x.deleted; });
  var trash = all.filter(function(x){ return x.deleted; }).sort(function(a,b){ return b.deleted - a.deleted; });
  var h = [];
  if(!window.TRIP_API) h.push('<div class="banner">'+esc(T("banner.noApi"))+'</div>');
  h.push('<section><div class="eyebrow">'+esc(T("trips.title"))+'<span class="sp"></span><button class="btn btn-sm" data-act="bylink">'+esc(T("trips.byLink.btn"))+'</button><button class="btn btn-primary btn-sm" id="btnNewTrip">'+esc(T("trips.add"))+'</button></div>');
  if(!list.length){
    h.push('<div class="card"><div class="empty"><b>'+esc(T("trips.empty.title"))+'</b>'+esc(T("trips.empty.hint"))+'</div></div>');
  } else {
    h.push('<div class="card">');
    list.slice().sort(function(a,b){
      var fa = a.favorite?1:0, fb = b.favorite?1:0;
      if(fa !== fb) return fb-fa;
      return (b.touched||0)-(a.touched||0);
    }).forEach(function(rec){
      var n = (rec.state && rec.state.expenses) ? rec.state.expenses.length : 0;
      h.push('<div class="tripcard">');
      h.push('<div class="tripcard-name"><button type="button" class="fav-star'+(rec.favorite?' on':'')+'" data-act="favtoggle" data-id="'+esc(rec.id)+'" aria-label="'+esc(rec.favorite?T("trips.favorite.remove"):T("trips.favorite.add"))+'" title="'+esc(rec.favorite?T("trips.favorite.remove"):T("trips.favorite.add"))+'">'+(rec.favorite?"★":"☆")+'</button> '+esc(rec.name||T("trips.untitled"))+(rec.localOnly?'<span class="badge">'+esc(T("trips.card.localBadge"))+'</span>':'')+'</div>');
      h.push('<div class="tripcard-meta">'+esc(TP("trips.card.expensesCount", n))+' · '+esc(T("trips.card.base",{code:rec.base}))+'</div>');
      h.push('<div class="tripcard-acts">');
      h.push('<button class="btn btn-sm" data-act="open" data-id="'+esc(rec.id)+'">'+esc(T("trips.open"))+'</button>');
      h.push('<button class="btn btn-sm" data-act="copylink" data-id="'+esc(rec.id)+'">'+esc(T("trips.copyLink"))+'</button>');
      h.push('<button class="btn-ghost" data-act="deltrip" data-id="'+esc(rec.id)+'">'+esc(T("trips.delete"))+'</button>');
      h.push('</div></div>');
    });
    h.push('</div>');
  }
  h.push('</section>');
  if(trash.length){
    h.push('<details class="setup" style="margin-top:18px"><summary>'+esc(T("trips.trash.title",{n:trash.length}))+'</summary><div class="card">');
    trash.forEach(function(rec){
      var n = (rec.state && rec.state.expenses) ? rec.state.expenses.length : 0;
      h.push('<div class="tripcard"><div class="tripcard-name">'+esc(rec.name||T("trips.untitled"))+'</div>');
      h.push('<div class="tripcard-meta">'+esc(TP("trips.card.expensesCount", n))+' · '+esc(T("trips.trash.deletedAt",{date:new Date(rec.deleted).toLocaleDateString()}))+'</div>');
      h.push('<div class="tripcard-acts"><button class="btn btn-sm btn-primary" data-act="restoretrip" data-id="'+esc(rec.id)+'">'+esc(T("trips.restore"))+'</button>');
      h.push('<button class="btn-ghost" data-act="purgetrip" data-id="'+esc(rec.id)+'">'+esc(T("trips.purge"))+'</button></div></div>');
    });
    h.push('</div><div class="hint" style="margin-top:8px">'+esc(T("trips.trash.hint"))+'</div></details>');
  }
  h.push(appSettingsHTML());
  h.push('<div class="footnote">'+esc(T("footer.version",{date:APP_VERSION_DATE}))+'</div>');
  app.innerHTML = h.join("");
  var btn = document.getElementById("btnNewTrip");
  if(btn) btn.addEventListener("click", openNewTripModal);
}

/* ========== экран: поездка ========== */
function chipHTML(kind, name, id, value, checked, label, cls, extraAttrs){
  return '<span class="chipwrap"><input type="'+kind+'" name="'+esc(name)+'" id="'+esc(id)+'" value="'+esc(value)+'"'+(checked?" checked":"")+(extraAttrs||"")+'>'+
    '<label class="chip'+(cls?" "+cls:"")+'" for="'+esc(id)+'">'+esc(label)+'</label></span>';
}

function dayLabel(iso){
  if(!iso) return T("expenses.noDate");
  var p = iso.split("-");
  var d = parseInt(p[2],10), mo = parseInt(p[1],10)-1;
  if(isNaN(d) || isNaN(mo)) return iso;
  var out = d + " " + T("date.month."+mo);
  var now = new Date();
  if(String(now.getFullYear()) !== p[0]) out += " " + p[0];
  if(iso === todayISO()) out += T("date.todaySuffix");
  return out;
}

function peopleFormHTML(){
  var h = [];
  S.people.forEach(function(p){
    var used = S.expenses.some(function(e){return e.payer===p.id || (e.parts||[]).indexOf(p.id)>=0;}) ||
               S.payments.some(function(x){return x.from===p.id || x.to===p.id;});
    h.push('<div class="list-line"><input class="inp" data-act="rename" data-id="'+esc(p.id)+'" value="'+esc(p.name)+'" style="flex:1">'+
           '<button class="btn-ghost" data-act="delperson" data-id="'+esc(p.id)+'"'+(used?' title="'+esc(T("settings.people.usedHint"))+'"':'')+'>'+esc(T("settings.people.delete"))+'</button></div>');
  });
  h.push('<div class="inline-form"><input class="inp" id="newPerson" placeholder="'+esc(T("settings.people.namePlaceholder"))+'" autocomplete="off"><button class="btn btn-primary btn-sm" data-act="addperson">'+esc(T("settings.people.add"))+'</button></div>');
  return h.join("");
}

function howtoHTML(){
  return '<div class="howto"><b>'+esc(T("howto.ios.title"))+'</b><ol><li>'+esc(T("howto.ios.1"))+'</li><li>'+esc(T("howto.ios.2"))+'</li><li>'+esc(T("howto.ios.3"))+'</li></ol></div>'+
    '<div class="howto"><b>'+esc(T("howto.android.title"))+'</b><ol><li>'+esc(T("howto.android.1"))+'</li><li>'+esc(T("howto.android.2"))+'</li><li>'+esc(T("howto.android.3"))+'</li></ol></div>';
}

/* Общие настройки приложения (не поездки) — на главном экране «Мои поездки» (Рашид, 12.12.2026).
   В поездке остались только её собственные: участники, валюты и курс, «кто вы». */
function appSettingsHTML(){
  return '<section><div class="eyebrow">'+esc(T("section.settings.title"))+'<span class="sp"></span></div><div class="card">'+
    '<details class="setup"><summary>'+esc(T("settings.howto.summary"))+'</summary>'+howtoHTML()+'</details>'+
    '<details class="setup"><summary>'+esc(T("settings.update.summary"))+'</summary>'+
      '<div class="pad"><button class="btn btn-primary" data-act="appUpdate">'+esc(T("settings.update.btn"))+'</button>'+
      '<div class="hint" style="margin-top:8px">'+esc(T("settings.update.hint"))+'</div>'+
      '<div class="hint" style="margin-top:4px">'+esc(T("footer.version",{date:APP_VERSION_DATE}))+'</div></div></details>'+
    '<details class="setup"><summary>'+esc(T("settings.privacy.summary"))+'</summary>'+privacyHTML()+'</details>'+
    '</div></section>';
}

function privacyHTML(){
  return '<div class="howto"><b>'+esc(T("privacy.title"))+'</b><ol>'+
    '<li>'+esc(T("privacy.1"))+'</li>'+
    '<li>'+esc(T("privacy.2"))+'</li>'+
    '<li>'+esc(T("privacy.3"))+'</li>'+
    '<li>'+esc(T("privacy.4"))+'</li>'+
    '</ol><div class="hint" style="margin-top:6px">'+esc(T("privacy.note"))+'</div></div>';
}

/* ========== экран: история действий (витрина по ts.history.<tripId>, см. SPEC.md) ========== */
function historyTimeLabel(ts){
  if(!ts) return "";
  var d = new Date(ts);
  if(isNaN(d.getTime())) return "";
  var hh = ("0"+d.getHours()).slice(-2), mm = ("0"+d.getMinutes()).slice(-2);
  return d.getDate()+" "+T("date.month."+d.getMonth())+", "+hh+":"+mm;
}
function historyPhrase(entry){
  var p = entry.payload || {};
  var author = entry.author || T("author.guest");
  switch(entry.kind){
    case "trip.meta":
      if(p.name && p.base) return T("history.trip.meta.both", {author:author, name:p.name, base:p.base});
      if(p.name) return T("history.trip.meta.name", {author:author, name:p.name});
      if(p.base) return T("history.trip.meta.base", {author:author, base:p.base});
      return T("history.trip.meta.generic", {author:author});
    case "person.add": return T("history.person.add", {author:author, name:p.name||""});
    case "person.rename": return T("history.person.rename", {author:author, name:p.name||""});
    case "person.del": return T("history.person.del", {author:author});
    case "person.tg": return T("history.person.tg", {author:author});
    case "cur.set": return T("history.cur.set", {author:author, code:p.code||""});
    case "cur.del": return T("history.cur.del", {author:author, code:p.code||""});
    case "expense.add": return T("history.expense.add", {author:author, title:p.title||T("expenses.noTitle"), amount:moneyRaw(Number(p.amount)||0, (p.cur||"USD").toUpperCase())});
    case "expense.edit": return T("history.expense.edit", {author:author, title:p.title||T("expenses.noTitle")});
    case "expense.del": return T("history.expense.del", {author:author});
    case "payment.add": return T("history.payment.add", {author:author, amount:money(Math.round((Number(p.amount)||0)*100))});
    case "payment.del": return T("history.payment.del", {author:author});
    default: return T("history.unknown", {author:author});
  }
}
function renderHistorySection(){
  var h = [];
  h.push('<section><div class="eyebrow">'+esc(T("section.history.title"))+'</div><div class="card">');
  var list = loadHistory(TRIP_ID).slice().sort(function(a,b){ return (b.seq||0)-(a.seq||0); });
  if(!list.length){
    h.push('<div class="empty"><b>'+esc(T("history.empty.title"))+'</b>'+esc(T("history.empty.hint"))+'</div>');
  } else {
    list.forEach(function(entry){
      h.push('<div class="list-line"><div style="flex:1">'+esc(historyPhrase(entry))+
        '<div class="tiny muted">'+esc(historyTimeLabel(entry.ts))+'</div></div></div>');
    });
  }
  h.push("</div></section>");
  return h.join("");
}

function renderTrip(){
  tryAutoMe();
  var c = compute();
  var rows = c.rows;
  var tr = transfers(rows);
  var maxAbs = rows.reduce(function(m,r){return Math.max(m, Math.abs(r.balance));}, 1);
  var h = [];

  if(!window.TRIP_API) h.push('<div class="banner">'+esc(T("banner.noApi"))+'</div>');
  else if(TRIP_META.notFoundOnServer) h.push('<div class="banner warn">'+esc(T("banner.tripNotFound"))+'</div>');
  else if(TRIP_META.localOnly) h.push('<div class="banner">'+esc(T("banner.localOnlyTrip"))+'</div>');
  else if(lastSyncError) h.push('<div class="banner warn">'+esc(T("banner.apiDown"))+'</div>');

  if(!S.people.length){
    h.push('<section><div class="card"><div class="empty"><b>'+esc(T("onboarding.title"))+'</b>'+esc(T("onboarding.hint"))+'</div>'+
      '<div class="pad"><button class="btn btn-primary" data-act="people">'+esc(T("onboarding.addBtn"))+'</button></div></div></section>');
    app.innerHTML = h.join("");
    document.getElementById("fab").hidden = true;
    updateStatus();
    return;
  }
  var fabEl = document.getElementById("fab");
  fabEl.hidden = (TRIP_VIEW === "history");
  // круглая кнопка «+» в углу (Рашид, 12.12.2026): широкая «+ Трата» закрывала строки при прокрутке.
  // Подпись не пропала — она в aria-label и всплывающей подсказке.
  var fabLabel = T("fab.addExpense").replace(/^\+\s*/, "");
  fabEl.textContent = "+";
  fabEl.setAttribute("aria-label", fabLabel);
  fabEl.title = fabLabel;

  h.push('<div class="chips tabbar">'+
    chipHTML("radio","tripview","tv-main-main","main",TRIP_VIEW!=="history",T("nav.overview"),"",' data-act="view"')+
    chipHTML("radio","tripview","tv-main-history","history",TRIP_VIEW==="history",T("nav.history"),"",' data-act="view"')+
    '</div>');

  if(TRIP_VIEW === "history"){
    h.push(renderHistorySection());
    h.push('<div class="footnote">'+esc(T("footer.version",{date:APP_VERSION_DATE}))+'</div>');
    app.innerHTML = h.join("");
    updateStatus();
    return;
  }

  var perPerson = S.people.length ? Math.round(c.total/S.people.length) : 0;
  h.push("<section>");
  h.push('<div class="eyebrow">'+esc(T("section.totals.title"))+'<span class="sp"></span><span class="count">'+esc(TP("trips.card.expensesCount", S.expenses.length))+'</span></div>');
  h.push('<div class="card"><div class="totals">');
  h.push('<div class="tot"><div class="lbl">'+esc(T("totals.spent"))+'</div><div class="val num">'+money(c.total)+'</div></div>');
  h.push('<div class="tot"><div class="lbl">'+esc(T("totals.perPerson"))+'</div><div class="val num">'+money(perPerson)+'</div></div>');
  h.push('<div class="tot"><div class="lbl">'+esc(T("totals.people"))+'</div><div class="val num">'+S.people.length+'</div></div>');
  h.push("</div></div></section>");

  h.push("<section>");
  h.push('<div class="eyebrow">'+esc(T("section.transfers.title"))+'<span class="sp"></span>'+(tr.length?'<span class="count">'+tr.length+'</span>':'')+'</div>');
  h.push('<div class="card">');
  if(!tr.length){
    h.push('<div class="all-clear"><div class="big">'+esc(T("transfers.allClear.title"))+'</div><div class="muted small" style="margin-top:4px">'+esc(T("transfers.allClear.hint"))+'</div></div>');
  } else {
    tr.forEach(function(t,i){
      var mine = (ME===t.from || ME===t.to);
      h.push('<div class="transfer'+(mine?' mine':'')+'">');
      h.push('<div class="tr-body" data-act="whypair" data-i="'+i+'" role="button" tabindex="0" style="cursor:pointer"><span class="who">'+personHTML(t.from)+'</span><span class="arrow">→</span><span class="who">'+personHTML(t.to)+'</span><span class="bal-why">'+esc(T("balances.why"))+'</span></div>');
      h.push('<div class="tr-amt num">'+money(t.cents)+'</div>');
      h.push('<button class="btn btn-sm" data-act="settle" data-i="'+i+'">'+esc(T("transfers.settleBtn"))+'</button>');
      h.push("</div>");
    });
    h.push('<div class="tear"></div><div class="settled-note">'+esc(T("transfers.settledNote"))+'</div>');
  }
  h.push("</div></section>");

  h.push('<section><div class="eyebrow">'+esc(T("section.balances.title"))+'<span class="sp"></span><button class="btn" data-act="people">'+esc(T("balances.addPerson"))+'</button></div><div class="card">');
  rows.forEach(function(r){
    var shown = withoutNoise(r.balance);   // копеечный хвост от смены валюты — не долг
    var pos = shown>0, zero = shown===0;
    var w = Math.round(Math.abs(shown)/maxAbs*100);
    h.push('<div class="bal'+(ME===r.id?' mine':'')+'" data-act="why" data-id="'+esc(r.id)+'" role="button" tabindex="0">');
    h.push('<div class="bal-name">'+personHTML(r.id)+(ME===r.id?'<span class="you-tag">'+esc(T("balances.you"))+'</span>':'')+'<span class="bal-why">'+esc(T("balances.why"))+'</span></div>');
    h.push('<div class="bal-sum num '+(zero?'muted':(pos?'pos':'neg'))+'">'+(zero?money(0):(pos?'+':'')+money(shown))+'</div>');
    var detail = r.settled ? T("balances.detailSettled",{paid:money(r.paid),share:money(r.share),settled:(r.settled>0?'+':'')+money(r.settled)}) : T("balances.detail",{paid:money(r.paid),share:money(r.share)});
    h.push('<div class="bal-sub num">'+esc(detail)+'</div>');
    h.push('<div class="bal-bar"><i class="'+(pos?'bar-pos':'bar-neg')+'" style="width:'+w+'%;'+(pos?'left:0':'right:0')+'"></i></div>');
    h.push("</div>");
  });
  h.push('</div><div class="hint" style="margin-top:8px">'+esc(T("balances.hint"))+'</div></section>');

  h.push('<section><div class="eyebrow">'+esc(T("section.expenses.title"))+'<span class="sp"></span></div><div class="card">');
  h.push('<div class="filterbar"><input class="inp" id="filter" placeholder="'+esc(T("expenses.filterPlaceholder"))+'" value="'+esc(filterText)+'">'+
         '<button class="btn btn-sm" data-act="copy">'+esc(T("expenses.copySummary"))+'</button>'+
         '<button class="btn btn-sm" data-act="table">'+esc(T("expenses.downloadTable"))+'</button>'+
         '<button class="btn btn-sm" data-act="image">'+esc(T("export.image"))+'</button>'+
         '<button class="btn btn-sm" data-act="pdf">'+esc(T("export.pdf"))+'</button>'+
         '<button class="btn btn-sm" data-act="share">'+esc(T("export.share"))+'</button></div>');
  h.push('<div class="filterbar chips">'+
    chipHTML("radio","expcatfilter","ecf-all","",!filterCategory,T("expenses.filterCategoryAll"),"soft",' data-act="catfilter"')+
    CATS.map(function(c){ return chipHTML("radio","expcatfilter","ecf-"+c,c,filterCategory===c,CAT_ICON[c]+" "+T("category."+c),"soft",' data-act="catfilter"'); }).join("")+
    '</div>');
  var list = S.expenses.slice().sort(function(a,b){ if(a.date===b.date) return (b.ts||0)-(a.ts||0); return (a.date<b.date)?1:-1; });
  if(filterText){
    var q = filterText.toLowerCase();
    list = list.filter(function(e){ return (e.title||"").toLowerCase().indexOf(q)>=0 || nameOf(e.payer).toLowerCase().indexOf(q)>=0; });
  }
  if(filterCategory){
    list = list.filter(function(e){ return e.category === filterCategory; });
  }
  var hasFilter = !!filterText || !!filterCategory;
  if(!list.length){
    h.push('<div class="empty"><b>'+esc(hasFilter?T("expenses.emptyFiltered.title"):T("expenses.empty.title"))+'</b>'+esc(hasFilter?T("expenses.emptyFiltered.hint"):T("expenses.empty.hint"))+'</div>');
  } else {
    var lastDay = null;
    list.forEach(function(e){
      if(e.date !== lastDay){ lastDay = e.date; h.push('<div class="daygroup">'+esc(dayLabel(e.date))+'</div>'); }
      var cents = expenseCents(e);
      var parts = (e.parts||[]).filter(function(id){return personById(id);});
      var forWho = parts.length === S.people.length ? T("expenses.for.all") : parts.map(function(id){return nameOf(id);}).join(", ");
      var metaKey = e.shares ? (e.note ? "expenses.metaSharesNote" : "expenses.metaShares") : (e.note ? "expenses.metaNote" : "expenses.meta");
      var perShareTxt = money(parts.length ? Math.round(cents/parts.length) : 0);
      h.push('<div class="exp">');
      h.push('<div class="exp-main"><div class="exp-title">'+esc(e.title || T("expenses.noTitle"))+(e.category?' <span class="catbadge">'+esc(CAT_ICON[e.category]||"")+" "+esc(T("category."+e.category))+'</span>':'')+'</div>');
      h.push('<div class="exp-meta">'+avatarHTML(personById(e.payer))+' '+esc(T(metaKey, {payer: nameOf(e.payer), forWhom: forWho, perShare: perShareTxt, note: e.note||""}))+'</div></div>');
      h.push('<div class="exp-right"><div class="exp-amt num">'+moneyRaw(e.amount, e.cur)+'</div>');
      if(e.cur !== baseCode()) h.push('<div class="exp-conv num">'+money(cents)+'</div>');
      h.push('<div class="exp-acts"><button class="btn-ghost" data-act="edit" data-id="'+esc(e.id)+'">'+esc(T("expenses.edit"))+'</button><button class="btn-ghost" data-act="del" data-id="'+esc(e.id)+'">'+esc(T("expenses.delete"))+'</button></div>');
      h.push("</div></div>");
    });
  }
  h.push("</div></section>");

  if(S.payments.length){
    h.push('<section><div class="eyebrow">'+esc(T("section.payments.title"))+'<span class="sp"></span><span class="count">'+S.payments.length+'</span></div><div class="card">');
    S.payments.slice().reverse().forEach(function(p){
      h.push('<div class="list-line"><div style="flex:1"><b class="pay-who">'+personHTML(p.from)+' → '+personHTML(p.to)+'</b><div class="tiny muted">'+esc(dayLabel(p.date))+(p.note?' · '+esc(p.note):'')+'</div></div>'+
             '<div class="num" style="font-weight:600">'+money(Math.round(p.amount*100))+'</div>'+
             '<button class="btn btn-sm" data-act="delpay" data-id="'+esc(p.id)+'" title="'+esc(T("payments.reopenHint"))+'">'+esc(T("payments.reopen"))+'</button></div>');
    });
    h.push("</div></section>");
  }

  h.push('<section><div class="eyebrow">'+esc(T("section.settings.title"))+'<span class="sp"></span></div><div class="card">');
  h.push('<details class="setup"><summary>'+esc(T("settings.people.summary",{n:S.people.length}))+'</summary>'+peopleFormHTML()+'</details>');

  h.push('<details class="setup"><summary>'+esc(T("settings.currencies.summary",{code:baseCode()}))+'</summary>');
  h.push('<div class="pad hint">'+esc(T("settings.currencies.hint",{base:baseCode()}))+'</div>');
  S.currencies.forEach(function(cur){
    var isBase = cur.code === baseCode();
    h.push('<div class="list-line"><div style="width:64px; font-weight:600" class="num">'+esc(cur.code)+'</div>');
    if(isBase){
      h.push('<div class="hint" style="flex:1">'+esc(T("settings.currencies.baseNote"))+'</div>');
      h.push('<button class="btn btn-sm" data-act="delcur" data-code="'+esc(cur.code)+'" disabled>—</button>');
    } else {
      h.push('<div style="flex:1" class="row"><span class="hint">1 '+esc(cur.code)+' =</span><input class="inp num" style="width:120px; padding:6px 9px" data-act="rate" data-code="'+esc(cur.code)+'" value="'+esc(cur.rate)+'" inputmode="decimal"><span class="hint">'+esc(baseCode())+'</span></div>');
      h.push('<button class="btn-ghost" data-act="delcur" data-code="'+esc(cur.code)+'">'+esc(T("settings.currencies.delete"))+'</button>');
    }
    h.push("</div>");
  });
  // Выбор валюты списком: код руками вводить не нужно (но «Другая» оставлена на всякий случай).
  var haveCur = {};
  S.currencies.forEach(function(c){ haveCur[c.code] = 1; });
  function curOption(code){
    var sym = SYM[code] && SYM[code] !== code ? " " + SYM[code] : "";
    return '<option value="'+esc(code)+'">'+esc(code + sym)+'</option>';
  }
  var topList = POPULAR.filter(function(c){ return !haveCur[c]; });
  var restList = CURRENCIES_MORE.filter(function(c){ return !haveCur[c]; });
  h.push('<div class="inline-form">'+
    '<select class="inp" id="newCurSel" style="max-width:190px">'+
      '<option value="">'+esc(T("settings.currencies.pick"))+'</option>'+
      (topList.length ? '<optgroup label="'+esc(T("settings.currencies.groupCommon"))+'">'+topList.map(curOption).join("")+'</optgroup>' : '')+
      (restList.length ? '<optgroup label="'+esc(T("settings.currencies.groupAll"))+'">'+restList.map(curOption).join("")+'</optgroup>' : '')+
      '<option value="__other">'+esc(T("settings.currencies.other"))+'</option>'+
    '</select>'+
    '<input class="inp" id="newCur" placeholder="'+esc(T("settings.currencies.codePlaceholder"))+'" maxlength="6" style="max-width:120px" hidden>'+
    '<input class="inp num" id="newRate" placeholder="'+esc(T("settings.currencies.ratePlaceholder",{base:baseCode()}))+'" inputmode="decimal" style="max-width:190px">'+
    '<button class="btn btn-sm" data-act="addcur">'+esc(T("settings.currencies.add"))+'</button>'+
    '</div>');
  h.push('<div class="inline-form"><div class="row" style="flex:1; flex-wrap:wrap"><span class="hint">'+esc(T("settings.currencies.baseLabel"))+'</span><select class="inp" id="baseSel" style="max-width:150px">'+
         S.currencies.map(function(c){return '<option value="'+esc(c.code)+'"'+(c.code===baseCode()?' selected':'')+'>'+esc(c.code)+'</option>';}).join("")+
         '</select></div></div>');
  // «Мы сейчас в …» — задаёт валюту новых трат. Показываем ВСЕ страны: если валюты
  // ещё нет в поездке, тут же спрашиваем курс и добавляем её — иначе человеку пришлось бы
  // сначала догадаться завести валюту отдельно (грабля, найденная 02.09.2026).
  h.push('<div class="inline-form"><div class="row" style="flex:1; flex-wrap:wrap">'+
         '<span class="hint">'+esc(T("settings.currencies.spendLabel"))+'</span>'+
         '<select class="inp" id="spendSel" style="max-width:230px">'+
           '<option value="">'+esc(T("settings.currencies.spendBase",{base:baseCode()}))+'</option>'+
           COUNTRIES.map(function(c){
               var have = S.currencies.some(function(x){return x.code===c.cur;});
               return '<option value="'+esc(c.cur)+'"'+(S.trip.spendCur===c.cur?" selected":"")+'>'+
                      esc(c.flag+" "+c.ru+" — "+c.cur+(have?"":" ⚠")) +'</option>';
             }).join("")+
         '</select></div>'+
         '<div class="row" id="spendRateRow" style="flex-basis:100%; margin-top:6px" hidden>'+
           '<span class="hint">1 <b id="spendRateCode"></b> =</span>'+
           '<input class="inp num" id="spendRate" inputmode="decimal" style="width:130px; padding:6px 9px">'+
           '<span class="hint">'+esc(baseCode())+'</span>'+
           '<button class="btn btn-sm" data-act="spendAddCur">'+esc(T("settings.currencies.add"))+'</button>'+
         '</div>'+
         '<div class="hint" style="flex-basis:100%">'+esc(T("settings.currencies.spendHint"))+'</div></div>');
  h.push("</details>");

  h.push('<details class="setup"><summary>'+esc(T("settings.me.summary"))+'</summary><div class="pad"><div class="chips">');
  h.push(chipHTML("radio","me","me-none","", !ME, T("settings.me.clear"), "soft", ' data-act="me"'));
  S.people.forEach(function(p){
    h.push(chipHTML("radio","me","me-"+p.id, p.id, ME===p.id, p.name, "soft", ' data-act="me"'));
  });
  h.push('</div><div class="hint" style="margin-top:8px">'+esc(T("settings.me.hint"))+'</div></div></details>');

  h.push("</div></section>");

  h.push('<div class="footnote">'+esc(T("howto.invite"))+'<br>'+esc(T("footer.note",{base:baseCode()}))+'<br>'+esc(T("footer.appSettings"))+'</div>');
  h.push('<div class="footnote">'+esc(T("footer.version",{date:APP_VERSION_DATE}))+'</div>');

  app.innerHTML = h.join("");
  bindTripEvents();
  updateStatus();
}

function bindTripEvents(){
  var f = document.getElementById("filter");
  if(f){
    f.addEventListener("input", function(){
      filterText = f.value;
      var pos = f.selectionStart;
      renderTrip();
      var nf = document.getElementById("filter");
      if(nf){ nf.focus(); try{ nf.setSelectionRange(pos,pos); }catch(e){} }
    });
  }
  var np = document.getElementById("newPerson");
  if(np) np.addEventListener("keydown", function(e){ if(e.key === "Enter") addPersonInline(); });
  var bs = document.getElementById("baseSel");
  if(bs) bs.addEventListener("change", function(){ setBaseCurrency(bs.value); });
  // Enter в поле курса = «Добавить»
  var nr = document.getElementById("newRate");
  if(nr) nr.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); addCurrencyInline(); } });
  var sr = document.getElementById("spendRate");
  if(sr) sr.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); addSpendCurrencyInline(); } });
  var sp = document.getElementById("spendSel");
  if(sp) sp.addEventListener("change", function(){
    var code = sp.value;
    var have = !code || S.currencies.some(function(x){return x.code===code;});
    var row = document.getElementById("spendRateRow");
    if(have){
      if(row) row.hidden = true;
      commit("trip.meta", {spendCur: code});
    } else if(row){
      // валюты ещё нет в поездке — сначала спрашиваем курс, переключаем после «Добавить»
      document.getElementById("spendRateCode").textContent = code;
      var rateEl = document.getElementById("spendRate");
      rateEl.value = "";
      row.hidden = false;
      rateEl.focus();
    }
  });
  // «Другая» в списке валют открывает поле для ручного ввода кода
  var cs = document.getElementById("newCurSel");
  if(cs) cs.addEventListener("change", function(){
    var manual = document.getElementById("newCur");
    if(!manual) return;
    manual.hidden = (cs.value !== "__other");
    if(!manual.hidden) manual.focus();
  });
}

/* ========== действия: участники ========== */
function addPersonInline(){
  var el = document.getElementById("newPerson");
  var name = (el.value||"").trim();
  if(!name){ el.focus(); return; }
  commit("person.add", {pid: uid(), name: name});
  var n = document.getElementById("newPerson");
  if(n) n.focus();
}
function removePerson(id){
  var used = S.expenses.some(function(e){return e.payer===id || (e.parts||[]).indexOf(id)>=0;}) ||
             S.payments.some(function(x){return x.from===id || x.to===id;});
  if(used){ toast(T("peopleModal.deleteBlocked")); return; }
  commit("person.del", {pid:id});
  if(ME === id){ ME = null; saveMe(TRIP_ID, null); }
}
function setMe(id){
  ME = id || null;
  saveMe(TRIP_ID, ME);
  renderTrip();
  linkTelegramToMe();
}

/* ========== действия: валюты ========== */
function addCurrencyInline(){
  var selEl = document.getElementById("newCurSel");
  var codeEl = document.getElementById("newCur");
  var rateEl = document.getElementById("newRate");
  // код берём из списка; «Другая» — из текстового поля рядом
  var picked = selEl ? (selEl.value||"") : "";
  var raw = (picked && picked !== "__other") ? picked : (codeEl.value||"");
  var code = raw.trim().toUpperCase().replace(/[^A-ZА-Я]/g,"");
  var rate = parseAmount(rateEl.value);
  if(!code){ toast(T("settings.currencies.codeRequired")); return; }
  if(S.currencies.some(function(c){return c.code===code;})){ toast(T("settings.currencies.alreadyExists")); return; }
  if(!isFinite(rate) || rate<=0){ toast(T("settings.currencies.rateRequired",{base:baseCode(), code:code})); return; }
  commit("cur.set", {code:code, rate:rate});
}
function addSpendCurrencyInline(){
  var selEl = document.getElementById("spendSel");
  var rateEl = document.getElementById("spendRate");
  var code = (selEl && selEl.value || "").trim().toUpperCase();
  var rate = parseAmount(rateEl ? rateEl.value : "");
  if(!code) return;
  if(!isFinite(rate) || rate<=0){ toast(T("settings.currencies.rateRequired",{base:baseCode(), code:code})); return; }
  if(!S.currencies.some(function(c){return c.code===code;})) commit("cur.set", {code:code, rate:rate});
  commit("trip.meta", {spendCur: code});
  var row = document.getElementById("spendRateRow");
  if(row) row.hidden = true;
}
/* Принудительное обновление приложения: чистит кэш service worker'а и перезагружает.
   Нужно потому, что статика отдаётся из кэша (см. sw.js) и человек может неделями
   сидеть на старой версии, если забыли поднять CACHE_VERSION. Поездки и траты лежат
   в localStorage и на сервере — их это НЕ трогает. */
function forceUpdateApp(){
  toast(T("settings.update.working"));
  var jobs = [];
  try {
    if(window.caches && caches.keys){
      jobs.push(caches.keys().then(function(keys){
        return Promise.all(keys.map(function(k){ return caches.delete(k); }));
      }));
    }
    if(navigator.serviceWorker && navigator.serviceWorker.getRegistrations){
      jobs.push(navigator.serviceWorker.getRegistrations().then(function(regs){
        return Promise.all(regs.map(function(r){ return r.unregister(); }));
      }));
    }
  } catch(e){ /* приватный режим — просто перезагрузимся */ }
  Promise.all(jobs).catch(function(){}).then(function(){
    // ?v= обходит кэш самого браузера, hash сохраняем — останемся в той же поездке
    var base = location.origin + location.pathname + "?v=" + Date.now();
    location.replace(base + (location.hash || ""));
  });
}
function removeCurrencyInline(code){
  if(S.expenses.some(function(e){return e.cur===code;})){ toast(T("settings.currencies.usedInExpenses")); return; }
  commit("cur.del", {code:code});
}
function setBaseCurrency(code){
  if(code === baseCode()) return;
  var newBase = S.currencies.filter(function(c){return c.code===code;})[0];
  if(!newBase) return;
  var k = Number(newBase.rate) || 1;
  var snapshot = S.currencies.map(function(c){ return {code:c.code, rate:Number(c.rate)||0}; });
  // Возвраты долгов записаны в СТАРОЙ базовой валюте — их суммы нужно пересчитать,
  // иначе после смены базы старые погашения молча превратятся в другие деньги.
  // Формат журнала не знает операции «изменить платёж», поэтому переписываем парой
  // удаление + добавление с новой суммой (id платежа сохраняем, чтобы не плодить записи).
  var oldPayments = S.payments.map(function(p){
    return {id:p.id, from:p.from, to:p.to, amount:Number(p.amount)||0, date:p.date, note:p.note||""};
  });

  commit("trip.meta", {base: code});
  snapshot.forEach(function(c){
    if(c.code === code) return;
    commit("cur.set", {code:c.code, rate: c.rate / k});
  });
  oldPayments.forEach(function(p){
    var converted = Math.round((p.amount / k) * 100) / 100;
    commit("payment.del", {payid: p.id});
    commit("payment.add", {payid: p.id, from: p.from, to: p.to, amount: converted, date: p.date, note: p.note});
  });
  toast(T("settings.currencies.rescaled", {code:code}));
}

/* ========== действия: платежи ========== */
function deletePayment(id){ commit("payment.del", {payid:id}); toast(T("payments.reopened")); }

/* ========== делегированные обработчики на #app (общие для обоих экранов) ========== */
app.addEventListener("click", function(ev){
  var t = ev.target.closest("[data-act]");
  if(!t) return;
  var act = t.getAttribute("data-act");
  var id = t.getAttribute("data-id");
  switch(act){
    case "open": location.hash = "#t=" + encodeURIComponent(id); break;
    case "copylink": copyTripLink(id); break;
    case "deltrip": confirmDeleteTrip(id); break;
    case "restoretrip": restoreTrip(id); break;
    case "purgetrip": confirmPurgeTrip(id); break;
    case "bylink": openByLinkModal(); break;
    case "favtoggle": toggleFavorite(id); break;
    case "people": openPeople(); break;
    case "addperson": addPersonInline(); break;
    case "delperson": removePerson(id); break;
    case "edit": openExpense(id); break;
    case "del": confirmDeleteExpense(id); break;
    case "delpay": deletePayment(id); break;
    case "settle": openSettle(parseInt(t.getAttribute("data-i"),10)); break;
    case "tglink":
      if(TG && typeof TG.openTelegramLink === "function" && /^https:\/\/t\.me\//.test(t.href)){ ev.preventDefault(); TG.openTelegramLink(t.href); }
      break;
    case "why": openWhy(id); break;
    case "whypair": openWhyPair(parseInt(t.getAttribute("data-i"),10)); break;
    case "addcur": addCurrencyInline(); break;
    case "spendAddCur": addSpendCurrencyInline(); break;
    case "appUpdate": forceUpdateApp(); break;
    case "delcur": removeCurrencyInline(t.getAttribute("data-code")); break;
    case "copy": copySummary(); break;
    case "table": downloadTable(); break;
    case "image": downloadTripImage(); break;
    case "pdf": downloadTripPdf(); break;
    case "share": shareTripImage(); break;
  }
});
app.addEventListener("change", function(ev){
  var t = ev.target.closest("[data-act]");
  if(!t) return;
  var act = t.getAttribute("data-act");
  if(act === "rename"){
    var pid = t.getAttribute("data-id");
    var name = t.value.trim();
    if(name) commit("person.rename", {pid:pid, name:name});
    else t.value = nameOf(pid);
  } else if(act === "rate"){
    var code = t.getAttribute("data-code");
    var r = parseAmount(t.value);
    if(isFinite(r) && r>0) commit("cur.set", {code:code, rate:r});
    else { toast(T("settings.currencies.rateInvalid")); renderTrip(); }
  } else if(act === "me"){
    setMe(t.value || null);
  } else if(act === "catfilter"){
    filterCategory = t.value || "";
    renderTrip();
  } else if(act === "view"){
    TRIP_VIEW = t.value || "main";
    renderTrip();
  }
});

/* ========== модалки ========== */
function modal(title, bodyHTML, footHTML){
  var scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h3>'+esc(title)+'</h3><button class="x" data-close aria-label="'+esc(T("modal.close"))+'">×</button></div>'+
                    '<div class="modal-body">'+bodyHTML+'</div><div class="modal-foot">'+footHTML+'</div></div>';
  document.body.appendChild(scrim);
  scrim.addEventListener("click", function(e){ if(e.target === scrim || e.target.hasAttribute("data-close")) close(); });
  function onKey(e){ if(e.key === "Escape") close(); }
  document.addEventListener("keydown", onKey);
  function close(){ document.removeEventListener("keydown", onKey); scrim.remove(); }
  scrim.close = close;
  return scrim;
}
/* Enter в однострочном поле модалки = нажать главную кнопку (как в «Участниках»).
   Поле со своим обработчиком Enter делает preventDefault — тогда не трогаем. */
function enterSubmits(m, btn){
  m.addEventListener("keydown", function(e){
    if(e.key !== "Enter" || e.defaultPrevented || e.isComposing) return;
    var t = e.target;
    if(!t || t.tagName !== "INPUT") return;
    e.preventDefault();
    btn.click();
  });
}

function openPeople(){
  var m = modal(T("peopleModal.title"), '<div id="pplList"></div>',
    '<div style="flex:1"></div><button class="btn btn-primary" data-close>'+esc(T("peopleModal.done"))+'</button>');
  function addNew(){
    var inp = m.querySelector("#pplNew");
    var name = (inp.value||"").trim();
    if(!name){ inp.focus(); return; }
    commit("person.add", {pid: uid(), name: name});
    draw();
    var n = m.querySelector("#pplNew"); if(n) n.focus();
  }
  function draw(){
    var h = [];
    S.people.forEach(function(pp){
      h.push('<div class="row" style="gap:8px"><input class="inp" data-ren="'+esc(pp.id)+'" value="'+esc(pp.name)+'">'+
             '<button class="btn-ghost" data-rm="'+esc(pp.id)+'">'+esc(T("settings.people.delete"))+'</button></div>');
    });
    h.push('<div class="row" style="gap:8px"><input class="inp" id="pplNew" placeholder="'+esc(T("peopleModal.newPlaceholder"))+'" autocomplete="off">'+
           '<button class="btn btn-primary btn-sm" id="pplAdd">'+esc(T("peopleModal.add"))+'</button></div>');
    h.push('<div class="hint">'+esc(T("peopleModal.hint"))+'</div>');
    var box = m.querySelector("#pplList");
    box.innerHTML = '<div style="display:flex; flex-direction:column; gap:10px">'+h.join("")+'</div>';
    box.querySelector("#pplAdd").addEventListener("click", addNew);
    box.querySelector("#pplNew").addEventListener("keydown", function(e){ if(e.key === "Enter") addNew(); });
    Array.prototype.forEach.call(box.querySelectorAll("[data-ren]"), function(el){
      el.addEventListener("change", function(){
        var pp = personById(el.getAttribute("data-ren"));
        if(pp){ var name = el.value.trim() || pp.name; commit("person.rename", {pid:pp.id, name:name}); el.value = name; }
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-rm]"), function(el){
      el.addEventListener("click", function(){ removePerson(el.getAttribute("data-rm")); draw(); });
    });
  }
  draw();
  setTimeout(function(){ var n = m.querySelector("#pplNew"); if(n) n.focus(); }, 60);
}

function openExpense(id){
  var existing = id ? S.expenses.filter(function(x){return x.id===id;})[0] : null;
  var isNew = !existing;
  var draft = existing ? JSON.parse(JSON.stringify(existing)) : {
    id: uid(), title:"", amount:"", cur: spendCode(),
    payer: (ME || (S.people[0] && S.people[0].id) || ""),
    parts: S.people.map(function(p){return p.id;}),
    date: todayISO(), note:"", category:""
  };
  if(!draft.parts.length) draft.parts = S.people.map(function(p){return p.id;});

  // черновик ручных долей: {pid: "строка суммы"}, живёт только внутри модалки
  var sharesDraft = {};
  if(draft.shares){ Object.keys(draft.shares).forEach(function(k){ sharesDraft[k] = String(draft.shares[k]); }); }
  var initialMode = draft.shares ? "manual" : "even";

  var mu = uid().replace(/[^a-z0-9]/gi,"");
  var body = [];
  body.push('<div class="field"><label for="mAmt-'+mu+'">'+esc(T("expenseModal.amountLabel"))+'</label><div class="amount-row">'+
    '<input class="inp num" id="mAmt-'+mu+'" inputmode="decimal" placeholder="0" value="'+esc(draft.amount)+'">'+
    '<select class="inp" id="mCur-'+mu+'">'+S.currencies.map(function(c){return '<option value="'+esc(c.code)+'"'+(c.code===draft.cur?' selected':'')+'>'+esc(c.code)+'</option>';}).join("")+'</select>'+
    '</div><div class="hint" id="mConv-'+mu+'"></div>'+
    // свой курс именно этой траты: обменял наличные по своему — впиши его тут
    '<div class="row" id="mRateRow-'+mu+'" style="margin-top:6px" hidden>'+
      '<span class="hint">1 <b id="mRateCode-'+mu+'"></b> =</span>'+
      '<input class="inp num" id="mRate-'+mu+'" inputmode="decimal" style="width:120px; padding:6px 9px" value="'+esc(draft.rate||"")+'">'+
      '<span class="hint">'+esc(baseCode())+'</span>'+
    '</div>'+
    '<div class="hint" id="mRateHint-'+mu+'" hidden>'+esc(T("expenseModal.rateHint"))+'</div></div>');
  body.push('<div class="field"><label for="mTitle-'+mu+'">'+esc(T("expenseModal.titleLabel"))+'</label><input class="inp" id="mTitle-'+mu+'" placeholder="'+esc(T("expenseModal.titlePlaceholder"))+'" value="'+esc(draft.title)+'"></div>');
  body.push('<div class="field"><label>'+esc(T("expenseModal.categoryLabel"))+'</label><div class="chips" id="mCat-'+mu+'">'+
    chipHTML("radio","cat-"+mu,"cat-"+mu+"-none","",!draft.category,T("expenseModal.categoryNone"),"soft")+
    CATS.map(function(c){ return chipHTML("radio","cat-"+mu,"cat-"+mu+"-"+c,c,draft.category===c,CAT_ICON[c]+" "+T("category."+c),"soft"); }).join("")+
    '</div></div>');
  body.push('<div class="field"><label>'+esc(T("expenseModal.payerLabel"))+'</label><div class="chips" id="mPayer-'+mu+'">'+
    S.people.map(function(p){ return chipHTML("radio","payer-"+mu,"payer-"+mu+"-"+p.id,p.id,draft.payer===p.id,p.name,""); }).join("")+'</div></div>');
  body.push('<div class="field"><label>'+esc(T("expenseModal.partsLabel"))+'</label><div class="chips" id="mParts-'+mu+'">'+
    S.people.map(function(p){ return chipHTML("checkbox","parts-"+mu,"parts-"+mu+"-"+p.id,p.id,draft.parts.indexOf(p.id)>=0,p.name,"soft"); }).join("")+'</div>'+
    '<div class="row" style="margin-top:6px; flex-wrap:wrap"><button type="button" class="btn btn-sm" id="mAll-'+mu+'">'+esc(T("expenseModal.all"))+'</button>'+
    '<button type="button" class="btn btn-sm" id="mNone-'+mu+'">'+esc(T("expenseModal.none"))+'</button>'+
    '<button type="button" class="btn btn-sm" id="mAddP-'+mu+'">'+esc(T("expenseModal.addPerson"))+'</button>'+
    '<span class="hint" id="mPer-'+mu+'"></span></div>'+
    '<div class="row" id="mNewWrap-'+mu+'" style="margin-top:8px; gap:8px" hidden><input class="inp" id="mNewP-'+mu+'" placeholder="'+esc(T("expenseModal.newPersonPlaceholder"))+'" autocomplete="off"><button type="button" class="btn btn-primary btn-sm" id="mNewOk-'+mu+'">'+esc(T("expenseModal.addPersonOk"))+'</button></div></div>');
  body.push('<div class="field"><label>'+esc(T("expenseModal.splitLabel"))+'</label><div class="chips" id="mSplitMode-'+mu+'">'+
    chipHTML("radio","splitmode-"+mu,"sm-"+mu+"-even","even",initialMode!=="manual",T("expenseModal.splitEven"),"soft")+
    chipHTML("radio","splitmode-"+mu,"sm-"+mu+"-manual","manual",initialMode==="manual",T("expenseModal.splitManual"),"soft")+
    '</div>'+
    '<div id="mSharesWrap-'+mu+'"'+(initialMode==="manual"?"":" hidden")+' style="display:flex; flex-direction:column; gap:2px; margin-top:8px"></div>'+
    '<div class="row" style="margin-top:6px; flex-wrap:wrap; align-items:center; gap:10px">'+
    '<span class="hint" id="mSharesStatus-'+mu+'"></span>'+
    '<button type="button" class="btn btn-sm" id="mSharesFill-'+mu+'" hidden>'+esc(T("expenseModal.sharesAutoFill"))+'</button>'+
    '</div></div>');
  body.push('<div class="grid2"><div class="field"><label for="mDate-'+mu+'">'+esc(T("expenseModal.dateLabel"))+'</label><input class="inp" id="mDate-'+mu+'" type="date" value="'+esc(draft.date)+'"></div>'+
    '<div class="field"><label for="mNote-'+mu+'">'+esc(T("expenseModal.noteLabel"))+'</label><input class="inp" id="mNote-'+mu+'" placeholder="'+esc(T("expenseModal.notePlaceholder"))+'" value="'+esc(draft.note||"")+'"></div></div>');

  var foot = (isNew ? "" : '<button class="btn btn-danger" id="mDel-'+mu+'">'+esc(T("expenseModal.delete"))+'</button>') +
             '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.cancel"))+'</button>'+
             '<button class="btn btn-primary" id="mSave-'+mu+'">'+esc(isNew ? T("expenseModal.add") : T("expenseModal.save"))+'</button>';

  var m = modal(isNew ? T("expenseModal.new.title") : T("expenseModal.edit.title"), body.join(""), foot);
  var amt = m.querySelector("#mAmt-"+mu);
  var cur = m.querySelector("#mCur-"+mu);
  var saveBtn = m.querySelector("#mSave-"+mu);

  function currentParts(){
    return Array.prototype.map.call(m.querySelectorAll("#mParts-"+mu+" input:checked"), function(x){return x.value;});
  }
  function splitMode(){
    var el = m.querySelector("input[name='splitmode-"+mu+"']:checked");
    return el ? el.value : "even";
  }
  function unitFor(code){ return NO_DEC[code] ? 1 : 100; }

  function renderShareRows(){
    var wrap = m.querySelector("#mSharesWrap-"+mu);
    var parts = currentParts();
    wrap.innerHTML = parts.map(function(pid){
      var val = sharesDraft.hasOwnProperty(pid) ? sharesDraft[pid] : "";
      return '<div class="row" style="gap:8px"><span style="flex:1">'+esc(nameOf(pid))+'</span>'+
        '<input class="inp num" style="max-width:120px" data-share="'+esc(pid)+'" inputmode="decimal" value="'+esc(val)+'"></div>';
    }).join("");
    Array.prototype.forEach.call(wrap.querySelectorAll("[data-share]"), function(inp){
      inp.addEventListener("input", function(){
        sharesDraft[inp.getAttribute("data-share")] = inp.value;
        refreshShareStatus();
      });
    });
  }

  function refreshShareStatus(){
    var statusEl = m.querySelector("#mSharesStatus-"+mu);
    var fillBtn = m.querySelector("#mSharesFill-"+mu);
    if(splitMode() !== "manual"){ statusEl.textContent = ""; fillBtn.hidden = true; saveBtn.disabled = false; return; }
    var a = parseAmount(amt.value);
    var code = cur.value;
    var parts = currentParts();
    if(!isFinite(a) || !parts.length){ statusEl.textContent = ""; fillBtn.hidden = true; saveBtn.disabled = false; return; }
    var unit = unitFor(code);
    var target = Math.round(a*unit);
    var sum = 0;
    parts.forEach(function(pid){ var v = parseAmount(sharesDraft[pid]); sum += Math.round((isFinite(v)?v:0)*unit); });
    var diff = target - sum;
    if(diff === 0){
      statusEl.textContent = T("expenseModal.sharesOk");
      statusEl.className = "hint";
      fillBtn.hidden = true;
      saveBtn.disabled = false;
    } else {
      statusEl.textContent = diff > 0
        ? T("expenseModal.sharesRemain", {amount: moneyRaw(diff/unit, code)})
        : T("expenseModal.sharesOver", {amount: moneyRaw(-diff/unit, code)});
      statusEl.className = "hint";
      fillBtn.hidden = false;
      saveBtn.disabled = true;
    }
  }

  // курс, по которому сейчас считается форма: из поля, если вписан свой, иначе общий
  function formRate(){
    var el = m.querySelector("#mRate-"+mu);
    var own = el ? parseAmount(el.value) : NaN;
    return (isFinite(own) && own > 0) ? own : rateOf(cur.value);
  }
  function formCents(a){ return Math.round((Number(a)||0) * formRate() * 100); }

  function refresh(){
    var a = parseAmount(amt.value);
    var code = cur.value;
    var isBase = code === baseCode();
    var rateRow = m.querySelector("#mRateRow-"+mu);
    var rateHint = m.querySelector("#mRateHint-"+mu);
    // у базовой валюты курс всегда 1 — поле прячем, чтобы не путало
    if(rateRow) rateRow.hidden = isBase;
    if(rateHint) rateHint.hidden = isBase;
    var codeEl = m.querySelector("#mRateCode-"+mu);
    if(codeEl) codeEl.textContent = code;
    var rateEl = m.querySelector("#mRate-"+mu);
    if(rateEl && !rateEl.value && !isBase) rateEl.placeholder = String(rateOf(code));

    var conv = m.querySelector("#mConv-"+mu);
    if(isFinite(a) && !isBase) conv.textContent = T("expenseModal.convApprox", {amount: money(formCents(a)), rate: formRate()});
    else conv.textContent = isBase ? T("expenseModal.convBase") : "";
    var n = m.querySelectorAll("#mParts-"+mu+" input:checked").length;
    m.querySelector("#mPer-"+mu).textContent = (isFinite(a) && n) ? T("expenseModal.perShare", {amount: money(Math.round(formCents(a)/n))}) : "";
    refreshShareStatus();
  }
  amt.addEventListener("input", refresh);
  var rateInput = m.querySelector("#mRate-"+mu);
  if(rateInput) rateInput.addEventListener("input", refresh);
  cur.addEventListener("change", function(){ sharesDraft = {}; refresh(); if(splitMode()==="manual") renderShareRows(); });
  m.querySelector("#mParts-"+mu).addEventListener("change", function(){ if(splitMode()==="manual") renderShareRows(); refresh(); });
  m.querySelector("#mSplitMode-"+mu).addEventListener("change", function(){
    var manual = splitMode() === "manual";
    m.querySelector("#mSharesWrap-"+mu).hidden = !manual;
    if(manual) renderShareRows();
    refreshShareStatus();
  });
  m.querySelector("#mSharesFill-"+mu).addEventListener("click", function(){
    var parts = currentParts();
    if(!parts.length) return;
    var a = parseAmount(amt.value);
    if(!isFinite(a)) return;
    var code = cur.value, unit = unitFor(code);
    var target = Math.round(a*unit);
    var last = parts[parts.length-1];
    var sumOthers = 0;
    parts.forEach(function(pid){ if(pid===last) return; var v = parseAmount(sharesDraft[pid]); sumOthers += Math.round((isFinite(v)?v:0)*unit); });
    var remain = target - sumOthers;
    sharesDraft[last] = (remain/unit).toFixed(NO_DEC[code]?0:2);
    renderShareRows();
    refreshShareStatus();
  });

  function addChip(person){
    var tmp = document.createElement("div");
    tmp.innerHTML = chipHTML("radio","payer-"+mu,"payer-"+mu+"-"+person.id,person.id,false,person.name,"");
    m.querySelector("#mPayer-"+mu).appendChild(tmp.firstElementChild);
    tmp = document.createElement("div");
    tmp.innerHTML = chipHTML("checkbox","parts-"+mu,"parts-"+mu+"-"+person.id,person.id,true,person.name,"soft");
    m.querySelector("#mParts-"+mu).appendChild(tmp.firstElementChild);
  }
  function commitNewPerson(){
    var inp = m.querySelector("#mNewP-"+mu);
    var name = (inp.value||"").trim();
    if(!name){ inp.focus(); return; }
    var person = {id: uid(), name: name};
    commit("person.add", {pid: person.id, name: person.name});
    addChip(person);
    inp.value = "";
    m.querySelector("#mNewWrap-"+mu).hidden = true;
    if(splitMode()==="manual") renderShareRows();
    refresh();
    toast(T("expenseModal.personAdded", {name: name}));
  }
  m.querySelector("#mAddP-"+mu).addEventListener("click", function(){
    var wrap = m.querySelector("#mNewWrap-"+mu);
    wrap.hidden = false;
    m.querySelector("#mNewP-"+mu).focus();
  });
  m.querySelector("#mNewOk-"+mu).addEventListener("click", commitNewPerson);
  m.querySelector("#mNewP-"+mu).addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); commitNewPerson(); } });
  m.querySelector("#mAll-"+mu).addEventListener("click", function(){ m.querySelectorAll("#mParts-"+mu+" input").forEach(function(x){x.checked=true;}); if(splitMode()==="manual") renderShareRows(); refresh(); });
  m.querySelector("#mNone-"+mu).addEventListener("click", function(){ m.querySelectorAll("#mParts-"+mu+" input").forEach(function(x){x.checked=false;}); if(splitMode()==="manual") renderShareRows(); refresh(); });
  if(!isNew) m.querySelector("#mDel-"+mu).addEventListener("click", function(){ m.close(); confirmDeleteExpense(draft.id); });
  m.querySelector("#mSave-"+mu).addEventListener("click", function(){
    var a = parseAmount(amt.value);
    if(!isFinite(a) || a<=0){ toast(T("expenseModal.amountRequired")); amt.focus(); return; }
    var payerEl = m.querySelector("#mPayer-"+mu+" input:checked");
    if(!payerEl){ toast(T("expenseModal.payerRequired")); return; }
    var parts = currentParts();
    if(!parts.length){ toast(T("expenseModal.partsRequired")); return; }
    var catEl = m.querySelector("#mCat-"+mu+" input:checked");
    var payload = {
      eid: draft.id, title: m.querySelector("#mTitle-"+mu).value.trim(),
      amount: a, cur: cur.value, payer: payerEl.value, parts: parts,
      date: m.querySelector("#mDate-"+mu).value || todayISO(),
      note: m.querySelector("#mNote-"+mu).value.trim()
    };
    if(catEl && catEl.value) payload.category = catEl.value;
    // курс шлём только если он реально свой — совпадающий с общим хранить незачем
    if(cur.value !== baseCode()){
      var ownRate = parseAmount((m.querySelector("#mRate-"+mu)||{}).value || "");
      if(isFinite(ownRate) && ownRate > 0 && ownRate !== rateOf(cur.value)) payload.rate = ownRate;
    }
    if(splitMode() === "manual"){
      var code = cur.value, unit = unitFor(code);
      var target = Math.round(a*unit);
      var sharesObj = {}, sum = 0;
      parts.forEach(function(pid){
        var v = parseAmount(sharesDraft[pid]);
        v = isFinite(v) ? v : 0;
        sum += Math.round(v*unit);
        if(v > 0) sharesObj[pid] = v;
      });
      if(sum !== target){ toast(T("expenseModal.sharesInvalid")); return; }
      payload.shares = sharesObj;
    }
    commit(isNew ? "expense.add" : "expense.edit", payload);
    m.close();
  });
  enterSubmits(m, m.querySelector("#mSave-"+mu));
  refresh();
  if(initialMode === "manual") renderShareRows();
  setTimeout(function(){ amt.focus(); }, 60);
}

function confirmDeleteExpense(id){
  var e = S.expenses.filter(function(x){return x.id===id;})[0];
  if(!e) return;
  var m = modal(T("deleteExpense.title"), "<div>"+esc(T("deleteExpense.body", {title: e.title||T("expenses.noTitle"), amount: moneyRaw(e.amount,e.cur)}))+"</div>",
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.cancel"))+'</button><button class="btn btn-danger" id="yes">'+esc(T("deleteExpense.ok"))+'</button>');
  m.querySelector("#yes").addEventListener("click", function(){ commit("expense.del", {eid:id}); m.close(); });
}

function openSettle(i){
  var c = compute();
  var tlist = transfers(c.rows);
  var tr = tlist[i];
  if(!tr) return;
  var dec = NO_DEC[baseCode()] ? 0 : 2;
  var m = modal(T("settleModal.title"),
    "<div>"+esc(nameOf(tr.from))+" → "+esc(nameOf(tr.to))+"</div>"+
    '<div class="field"><label for="sAmt">'+esc(T("settleModal.amountLabel",{base:baseCode()}))+'</label><input class="inp num" id="sAmt" inputmode="decimal" value="'+(tr.cents/100).toFixed(dec)+'"></div>'+
    '<div class="hint">'+esc(T("settleModal.hint"))+'</div>'+
    '<div class="field"><label for="sNote">'+esc(T("settleModal.noteLabel"))+'</label><input class="inp" id="sNote" placeholder="'+esc(T("settleModal.notePlaceholder"))+'"></div>',
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.cancel"))+'</button><button class="btn btn-primary" id="ok">'+esc(T("settleModal.ok"))+'</button>');
  m.querySelector("#ok").addEventListener("click", function(){
    var a = parseAmount(m.querySelector("#sAmt").value);
    if(!isFinite(a) || a<=0){ toast(T("settleModal.amountRequired")); return; }
    var note = (m.querySelector("#sNote").value || "").trim();
    commit("payment.add", {payid: uid(), from: tr.from, to: tr.to, amount: a, date: todayISO(), note: note});
    m.close();
  });
}

/* Модалка «за что»: доля участника по позициям, сгруппированная по тому, кто платил. */
function openWhy(pid){
  var p = personById(pid);
  if(!p) return;
  var b = personBreakdown(pid);
  var h = [];
  function line(title, sub, amount){
    return '<div class="why-line"><div class="why-txt"><div>'+esc(title)+'</div>'+(sub?'<div class="hint">'+esc(sub)+'</div>':'')+'</div><div class="num why-sum">'+esc(amount)+'</div></div>';
  }
  h.push('<div class="why-head">'+esc(T("why.shareTotal"))+'<b class="num">'+esc(money(b.shareTotal))+'</b></div>');
  if(!b.groups.length) h.push('<div class="hint">'+esc(T("why.noShare"))+'</div>');
  b.groups.forEach(function(g){
    var head = g.payer === pid ? T("why.groupSelf") : T("why.groupOwe", {name: g.payer ? nameOf(g.payer) : "?"});
    h.push('<div class="why-group"><div class="why-group-head">'+esc(head)+'<span class="num">'+esc(money(g.total))+'</span></div>');
    g.items.forEach(function(it){
      var e = it.e, n = (e.parts||[]).length;
      h.push(line(e.title || T("expenses.noTitle"), (e.date||"") + " · " + moneyRaw(e.amount, e.cur) + " · " + T("why.splitAmong", {n:n}), money(it.cents)));
    });
    h.push('</div>');
  });
  if(b.paidFor.length){
    h.push('<div class="why-head">'+esc(T("why.paidTotal"))+'<b class="num">'+esc(money(b.paidTotal))+'</b></div><div class="why-group">');
    b.paidFor.forEach(function(it){
      h.push(line(it.e.title || T("expenses.noTitle"), (it.e.date||"") + " · " + T("why.forOthers", {amount: money(it.others)}), money(it.cents)));
    });
    h.push('</div>');
  }
  if(b.payments.length){
    h.push('<div class="why-head">'+esc(T("section.payments.title"))+'</div><div class="why-group">');
    b.payments.forEach(function(pay){
      var c = Math.round((Number(pay.amount)||0)*100);
      h.push(line(nameOf(pay.from)+" → "+nameOf(pay.to), (pay.date||"") + (pay.note?" · "+pay.note:""), money(c)));
    });
    h.push('</div>');
  }
  h.push('<div class="hint">'+esc(T("why.netHint"))+'</div>');
  var m = modal(T("why.title", {name:p.name}), h.join(""),
    '<button class="btn btn-sm" id="whyImg">'+esc(T("export.image"))+'</button>'+
    '<button class="btn btn-sm" id="whyPdf">'+esc(T("export.pdf"))+'</button>'+
    '<button class="btn btn-sm" id="whyShare">'+esc(T("export.share"))+'</button>'+
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.close"))+'</button>');
  m.querySelector("#whyImg").addEventListener("click", function(){ downloadPersonImage(pid); });
  m.querySelector("#whyPdf").addEventListener("click", function(){ downloadPersonPdf(pid); });
  m.querySelector("#whyShare").addEventListener("click", function(){ sharePersonImage(pid); });
}

/* Модалка «за что» для строки перевода: из каких трат сложился долг внутри пары. */
function openWhyPair(i){
  var t = transfers()[i];
  if(!t) return;
  var from = nameOf(t.from), to = nameOf(t.to);
  var pi = pairItems(t.from, t.to);
  var h = [];
  function line(title, sub, amount){
    return '<div class="why-line"><div class="why-txt"><div>'+esc(title)+'</div>'+(sub?'<div class="hint">'+esc(sub)+'</div>':'')+'</div><div class="num why-sum">'+esc(amount)+'</div></div>';
  }
  var plus = pi.items.filter(function(x){ return x.e && x.sign > 0; });
  var minus = pi.items.filter(function(x){ return x.e && x.sign < 0; });
  var pays = pi.items.filter(function(x){ return x.pay; });
  function group(head, list){
    if(!list.length) return;
    var total = list.reduce(function(s,x){ return s + x.cents; }, 0);
    h.push('<div class="why-group"><div class="why-group-head">'+esc(head)+'<span class="num">'+esc(money(total))+'</span></div>');
    list.forEach(function(x){
      if(x.e) h.push(line(x.e.title || T("expenses.noTitle"), (x.e.date||"") + " · " + moneyRaw(x.e.amount, x.e.cur) + " · " + T("why.splitAmong", {n:(x.e.parts||[]).length}), money(x.cents)));
      else h.push(line(nameOf(x.pay.from)+" → "+nameOf(x.pay.to), (x.pay.date||"") + (x.pay.note?" · "+x.pay.note:""), money(x.cents)));
    });
    h.push('</div>');
  }
  group(T("why.pair.paidFor", {payer:to, who:from}), plus);
  group(T("why.pair.paidFor", {payer:from, who:to}), minus);
  group(T("section.payments.title"), pays);
  h.push('<div class="why-head">'+esc(T("why.pair.total", {from:from, to:to}))+'<b class="num">'+esc(money(t.cents))+'</b></div>');
  var m = modal(from+" → "+to, h.join(""),
    '<button class="btn btn-sm" id="pairImg">'+esc(T("export.image"))+'</button>'+
    '<button class="btn btn-sm" id="pairPdf">'+esc(T("export.pdf"))+'</button>'+
    '<button class="btn btn-sm" id="pairShare">'+esc(T("export.share"))+'</button>'+
    '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("modal.close"))+'</button>');
  m.querySelector("#pairImg").addEventListener("click", function(){ downloadPairImage(t.from, t.to); });
  m.querySelector("#pairPdf").addEventListener("click", function(){ downloadPairPdf(t.from, t.to); });
  m.querySelector("#pairShare").addEventListener("click", function(){ sharePairImage(t.from, t.to); });
}

/* ========== итог текстом ========== */
function summaryText(){
  var c = compute();
  var tr = transfers(c.rows);
  var L = [];
  L.push(T("summary.header", {name: S.trip.name}));
  L.push(T("summary.totalSpent", {amount: money(c.total)}));
  L.push("");
  c.rows.forEach(function(r){
    var shownBal = withoutNoise(r.balance);
    L.push(T("summary.personLine", {name:r.name, paid:money(r.paid), share:money(r.share), sign:(shownBal>0?"+":""), balance: money(shownBal)}));
  });
  L.push("");
  if(!tr.length) L.push(T("summary.allClear"));
  else {
    L.push(T("summary.transfersHeader"));
    tr.forEach(function(t){ L.push("• " + T("summary.transferLine", {from:nameOf(t.from), to:nameOf(t.to), amount:money(t.cents)})); });
  }
  return L.join("\n");
}
/* ========== выгрузка в таблицу (.xlsx) ==========
   .xlsx — это zip с xml внутри; собираем сами, без внешних библиотек, чтобы
   приложение работало офлайн. Код взят из калькулятора себестоимости
   (Tools\sebes-calc), здесь урезан: только текстовый лист, без фото. */
var XLSX_CRC = (function(){
  var t = new Int32Array(256);
  for(var n=0;n<256;n++){ var c=n; for(var k=0;k<8;k++) c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1); t[n]=c; }
  return t;
})();
function xlsxCrc32(bytes){
  var c=-1;
  for(var i=0;i<bytes.length;i++) c = XLSX_CRC[(c ^ bytes[i]) & 0xFF] ^ (c>>>8);
  return (c ^ -1) >>> 0;
}
function xlsxUtf8(str){ return new TextEncoder().encode(str); }
function xlsxZip(entries){
  var chunks=[], central=[], offset=0;
  function u16(v){ return [v & 0xFF, (v>>>8) & 0xFF]; }
  function u32(v){ return [v & 0xFF, (v>>>8) & 0xFF, (v>>>16) & 0xFF, (v>>>24) & 0xFF]; }
  entries.forEach(function(e){
    var name = xlsxUtf8(e.name), data = e.data, sum = xlsxCrc32(data);
    var local = [].concat(u32(0x04034B50), u16(20), u16(0x0800), u16(0), u16(0), u16(0),
      u32(sum), u32(data.length), u32(data.length), u16(name.length), u16(0));
    chunks.push(new Uint8Array(local), name, data);
    central.push([].concat(u32(0x02014B50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0),
      u32(sum), u32(data.length), u32(data.length),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset)), name);
    offset += 30 + name.length + data.length;
  });
  var cdStart = offset, cdSize = 0;
  central.forEach(function(x){ cdSize += x.length; });
  var tail = [].concat(u32(0x06054B50), u16(0), u16(0),
    u16(entries.length), u16(entries.length), u32(cdSize), u32(cdStart), u16(0));
  var parts=[];
  chunks.forEach(function(c){ parts.push(c); });
  central.forEach(function(c){ parts.push(c instanceof Uint8Array ? c : new Uint8Array(c)); });
  parts.push(new Uint8Array(tail));
  return new Blob(parts, {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
function xmlEsc(v){
  return String(v == null ? "" : v)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&apos;")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,"");
}
function xlsxColName(i){
  var s=""; i+=1;
  while(i>0){ var m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=(i-m-1)/26; }
  return s;
}
/* rows: массив массивов. Число уходит числом (Excel сможет считать), остальное — текстом. */
function buildXlsx(rows, sheetName){
  var body = rows.map(function(row, r){
    var cells = row.map(function(v, c){
      var ref = xlsxColName(c) + (r+1);
      if(typeof v === "number" && isFinite(v)) return '<c r="'+ref+'"><v>'+v+'</v></c>';
      var s = String(v == null ? "" : v);
      return '<c r="'+ref+'" t="inlineStr" s="'+(r===0?1:0)+'"><is><t xml:space="preserve">'+xmlEsc(s)+'</t></is></c>';
    }).join("");
    return '<row r="'+(r+1)+'">'+cells+'</row>';
  }).join("");
  var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
    '<sheetData>'+body+'</sheetData></worksheet>';
  var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'+
    '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'+
    '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>'+
    '<borders count="1"><border/></borders>'+
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'+
    '</styleSheet>';
  var types = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'+
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+
    '</Types>';
  return xlsxZip([
    {name:"[Content_Types].xml", data:xlsxUtf8(types)},
    {name:"_rels/.rels", data:xlsxUtf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')},
    {name:"xl/workbook.xml", data:xlsxUtf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="'+xmlEsc(sheetName||"Sheet1")+'" sheetId="1" r:id="rId1"/></sheets></workbook>')},
    {name:"xl/_rels/workbook.xml.rels", data:xlsxUtf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')},
    {name:"xl/styles.xml", data:xlsxUtf8(styles)},
    {name:"xl/worksheets/sheet1.xml", data:xlsxUtf8(sheet)}
  ]);
}
/* Таблица поездки: траты + кто сколько заплатил + кто кому отдаёт. */
function exportTableRows(){
  var c = compute();
  var base = baseCode();
  var rows = [[
    T("table.col.date"), T("table.col.title"), T("table.col.category"),
    T("table.col.amount"), T("table.col.currency"), T("table.col.rate"),
    T("table.col.inBase",{base:base}), T("table.col.payer"), T("table.col.forWhom"), T("table.col.note")
  ]];
  S.expenses.slice().sort(function(a,b){ return (a.date||"") < (b.date||"") ? -1 : 1; }).forEach(function(e){
    var parts = (e.parts||[]).filter(function(id){ return personById(id); });
    rows.push([
      e.date || "", e.title || T("expenses.noTitle"),
      e.category ? T("category."+e.category) : "",
      Number(e.amount)||0, e.cur,
      e.cur === base ? 1 : expenseRate(e),
      Math.round(expenseCents(e))/100,
      nameOf(e.payer),
      parts.length === S.people.length ? T("expenses.for.all") : parts.map(function(id){return nameOf(id);}).join(", "),
      e.note || ""
    ]);
  });
  rows.push([]);
  rows.push([T("table.section.balances")]);
  // колонка «возвраты» обязательна: без неё непонятно, почему заплативший больше
  // имеет баланс 0 — он уже получил долг обратно
  rows.push([T("table.col.person"), T("table.col.paid"), T("table.col.share"),
             T("table.col.settled"), T("table.col.balance")]);
  c.rows.forEach(function(r){
    rows.push([r.name, r.paid/100, r.share/100, (r.settled||0)/100, r.balance/100]);
  });

  if(S.payments.length){
    rows.push([]);
    rows.push([T("section.payments.title")]);
    rows.push([T("table.col.date"), T("table.col.from"), T("table.col.to"), T("table.col.amountBase",{base:base}), T("table.col.note")]);
    S.payments.slice().sort(function(a,b){ return (a.date||"") < (b.date||"") ? -1 : 1; }).forEach(function(p){
      rows.push([p.date || "", nameOf(p.from), nameOf(p.to), Number(p.amount)||0, p.note || ""]);
    });
  }

  rows.push([]);
  rows.push([T("table.section.why")]);
  rows.push([T("table.col.person"), T("table.col.date"), T("table.col.title"), T("table.col.payer"), T("table.col.share")]);
  S.people.forEach(function(p){
    var b = personBreakdown(p.id);
    b.groups.forEach(function(g){
      g.items.forEach(function(it){
        rows.push([p.name, it.e.date || "", it.e.title || T("expenses.noTitle"), g.payer ? nameOf(g.payer) : "", it.cents/100]);
      });
    });
    rows.push([p.name, "", T("table.why.total"), "", b.shareTotal/100]);
  });

  rows.push([]);
  rows.push([T("table.section.transfers")]);
  var tr = transfers(c.rows);
  if(tr.length){
    rows.push([T("table.col.from"), T("table.col.to"), T("table.col.amountBase",{base:base})]);
    tr.forEach(function(t){ rows.push([nameOf(t.from), nameOf(t.to), t.cents/100]); });
  } else {
    rows.push([T("transfers.allClear.title")]);
  }
  return rows;
}
function downloadTable(){
  try {
    var blob = buildXlsx(exportTableRows(), T("table.sheetName"));
    var name = (S.trip.name || "poezdka").replace(/[\\/:*?"<>|]/g,"").trim().replace(/\s+/g,"-");
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = name + "-" + todayISO() + ".xlsx";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
    toast(T("table.downloaded"));
  } catch(e){
    toast(T("table.failed"));
  }
}

function copySummary(){
  var text = summaryText();
  function fallback(){
    var m = modal(T("summaryModal.title"), '<textarea class="inp" style="height:240px; font-family:JetBrains Mono, monospace; font-size:13px">'+esc(text)+'</textarea><div class="hint">'+esc(T("summaryModal.hint"))+'</div>', '<div style="flex:1"></div><button class="btn" data-close>'+esc(T("summaryModal.close"))+'</button>');
    var ta = m.querySelector("textarea"); ta.focus(); ta.select();
  }
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(function(){ toast(T("summary.copied")); }, fallback);
  } else fallback();
}

/* ========== экспорт в картинку / PDF ==========
   Рисуем отчёт на canvas сами, без внешних библиотек (тот же принцип, что и xlsx выше).
   Кириллица тут не проблема — canvas использует системные шрифты, а не встроенные
   в файл, поэтому не задевает историю про PDF-шрифты без кириллицы. */
var REPORT_PAL = {
  bg:"#EEF1EF", surface:"#FFFFFF", surface2:"#F5F8F6", ink:"#10201F", muted:"#5C706C",
  line:"#D7DEDB", accent:"#B87914", accentSoft:"#F5E7CB", pos:"#166F55", neg:"#A93341"
};
var REPORT_SANS = "'Golos Text', system-ui, -apple-system, 'Segoe UI', sans-serif";
var REPORT_DISPLAY = "'Unbounded', system-ui, sans-serif";
var REPORT_MONO = "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace";

function reportTruncate(ctx, text, maxWidth){
  text = String(text == null ? "" : text);
  if(ctx.measureText(text).width <= maxWidth) return text;
  var lo = 0, hi = text.length, ell = "…";
  while(lo < hi){
    var mid = (lo + hi + 1) >> 1;
    if(ctx.measureText(text.slice(0, mid) + ell).width <= maxWidth) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo) + ell;
}
function reportWrap(ctx, text, maxWidth, maxLines){
  var words = String(text == null ? "" : text).split(/\s+/).filter(Boolean);
  var lines = [], cur = "";
  words.forEach(function(w){
    var t = cur ? cur + " " + w : w;
    if(ctx.measureText(t).width > maxWidth && cur){ lines.push(cur); cur = w; } else cur = t;
  });
  if(cur) lines.push(cur);
  if(!lines.length) lines.push("");
  if(maxLines && lines.length > maxLines){
    lines = lines.slice(0, maxLines);
    lines[maxLines-1] = reportTruncate(ctx, lines[maxLines-1] + " …", maxWidth);
  }
  return lines;
}

/* Раскладка блоков в список готовых команд рисования + итоговая высота.
   Один проход: canvas 1×1 нужен только чтобы измерять текст (высота холста
   на measureText не влияет), реальный холст создаём уже нужного размера. */
function reportLayout(blocks, width){
  var pad = 22, contentW = width - pad*2, pal = REPORT_PAL;
  var meas = document.createElement("canvas").getContext("2d");
  var ops = [], y = pad;
  function text(x, yy, s, font, color, align){
    ops.push({o:"text", x:x, y:yy, text:s, font:font, color:color, align:align||"left"});
  }
  blocks.forEach(function(b){
    if(b.t === "title"){
      var font = "700 21px " + REPORT_DISPLAY;
      meas.font = font;
      text(pad, y+21, reportTruncate(meas, b.text, contentW), font, pal.ink);
      y += 32;
    } else if(b.t === "meta"){
      var f2 = "500 12.5px " + REPORT_SANS;
      meas.font = f2;
      text(pad, y+13, reportTruncate(meas, b.text, contentW), f2, pal.muted);
      y += 24;
    } else if(b.t === "space"){
      y += (b.h || 10);
    } else if(b.t === "stats"){
      var n = b.items.length, h = 60, colW = contentW / n;
      ops.push({o:"rect", x:pad, y:y, w:contentW, h:h, color:pal.surface, border:pal.line, radius:12});
      b.items.forEach(function(it, i){
        var cx = pad + colW*i + 14;
        var lf = "700 9.5px " + REPORT_DISPLAY;
        meas.font = lf;
        text(cx, y+20, reportTruncate(meas, it.label, colW-24), lf, pal.muted);
        var vf = "700 16px " + REPORT_MONO;
        meas.font = vf;
        text(cx, y+42, reportTruncate(meas, it.value, colW-24), vf, pal.ink);
      });
      y += h + 14;
    } else if(b.t === "head"){
      var hh = 32;
      ops.push({o:"rect", x:pad, y:y, w:contentW, h:hh, color:pal.surface2, radius:8});
      var hf = "600 13px " + REPORT_SANS;
      meas.font = hf;
      var rightW = 0, af = "700 13px " + REPORT_MONO;
      if(b.amount != null){ meas.font = af; rightW = meas.measureText(b.amount).width + 10; }
      meas.font = hf;
      text(pad+12, y+21, reportTruncate(meas, b.text, contentW-24-rightW), hf, pal.ink);
      if(b.amount != null) text(pad+contentW-12, y+21, b.amount, af, pal.ink, "right");
      y += hh + 6;
    } else if(b.t === "sub"){
      var sf = "600 12px " + REPORT_SANS;
      meas.font = sf;
      text(pad+4, y+15, reportTruncate(meas, b.text, contentW-8), sf, pal.muted);
      y += 20;
    } else if(b.t === "row"){
      var rf = "700 14px " + REPORT_MONO;
      meas.font = rf;
      var rw = meas.measureText(b.right).width;
      var lf2 = "500 14px " + REPORT_SANS;
      meas.font = lf2;
      var left = reportTruncate(meas, b.left, contentW - rw - 30);
      var hasSub = !!b.sub;
      var rh = hasSub ? 54 : 40;
      ops.push({o:"rect", x:pad, y:y, w:contentW, h:rh, color:pal.surface, border:pal.line, radius:10});
      text(pad+12, y+(hasSub?21:24), left, lf2, pal.ink);
      if(hasSub){
        var suf = "400 11.5px " + REPORT_SANS;
        meas.font = suf;
        text(pad+12, y+38, reportTruncate(meas, b.sub, contentW-24), suf, pal.muted);
      }
      var rc = b.color === "pos" ? pal.pos : b.color === "neg" ? pal.neg : pal.ink;
      text(pad+contentW-12, y+(hasSub?21:24), b.right, rf, rc, "right");
      y += rh + 6;
    } else if(b.t === "hint"){
      var hif = "400 11.5px " + REPORT_SANS;
      meas.font = hif;
      reportWrap(meas, b.text, contentW, 3).forEach(function(ln){
        text(pad, y+13, ln, hif, pal.muted); y += 16;
      });
      y += 4;
    }
  });
  y += pad - 6;
  return { ops: ops, width: width, height: Math.round(y) };
}

function reportRenderCanvas(blocks, width){
  var layout = reportLayout(blocks, width || 680);
  var scale = 2;
  var c = document.createElement("canvas");
  c.width = layout.width * scale; c.height = layout.height * scale;
  var ctx = c.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = REPORT_PAL.bg;
  ctx.fillRect(0, 0, layout.width, layout.height);
  function roundRect(x,y,w,h,r){
    ctx.beginPath();
    ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
  }
  layout.ops.forEach(function(op){
    if(op.o === "rect"){
      roundRect(op.x, op.y, op.w, op.h, op.radius||0);
      ctx.fillStyle = op.color; ctx.fill();
      if(op.border){ ctx.strokeStyle = op.border; ctx.lineWidth = 1; ctx.stroke(); }
    } else if(op.o === "text"){
      ctx.font = op.font; ctx.fillStyle = op.color; ctx.textAlign = op.align; ctx.textBaseline = "alphabetic";
      ctx.fillText(op.text, op.x, op.y);
    }
  });
  return c;
}

/* ---- данные отчёта: общий итог поездки ---- */
function buildTripReportBlocks(){
  var c = compute(), tr = transfers(c.rows);
  var perPerson = S.people.length ? Math.round(c.total/S.people.length) : 0;
  var blocks = [];
  blocks.push({t:"title", text: S.trip.name || T("trips.untitled")});
  blocks.push({t:"meta", text: T("app.brand") + " · " + todayISO()});
  blocks.push({t:"space", h:6});
  blocks.push({t:"stats", items:[
    {label:T("totals.spent"), value: money(c.total)},
    {label:T("totals.perPerson"), value: money(perPerson)},
    {label:T("totals.people"), value: String(S.people.length)}
  ]});
  blocks.push({t:"head", text: T("section.transfers.title")});
  if(!tr.length) blocks.push({t:"hint", text: T("transfers.allClear.hint")});
  else tr.forEach(function(t){
    blocks.push({t:"row", left: nameOf(t.from) + " → " + nameOf(t.to), right: money(t.cents)});
  });
  blocks.push({t:"space", h:8});
  blocks.push({t:"head", text: T("section.balances.title")});
  c.rows.forEach(function(r){
    var shown = withoutNoise(r.balance);
    var detail = r.settled ? T("balances.detailSettled",{paid:money(r.paid),share:money(r.share),settled:(r.settled>0?"+":"")+money(r.settled)}) : T("balances.detail",{paid:money(r.paid),share:money(r.share)});
    blocks.push({t:"row", left:r.name, sub:detail, right:(shown>0?"+":"")+money(shown), color: shown>0?"pos":shown<0?"neg":null});
  });
  return blocks;
}

/* ---- данные отчёта: расшифровка одного участника («за что») ---- */
function buildPersonReportBlocks(pid){
  var p = personById(pid), b = personBreakdown(pid);
  var blocks = [];
  blocks.push({t:"title", text: p ? p.name : "—"});
  blocks.push({t:"meta", text: (S.trip.name || T("trips.untitled")) + " · " + todayISO()});
  blocks.push({t:"space", h:6});
  blocks.push({t:"head", text: T("why.shareTotal"), amount: money(b.shareTotal)});
  if(!b.groups.length) blocks.push({t:"hint", text: T("why.noShare")});
  b.groups.forEach(function(g){
    blocks.push({t:"sub", text: g.payer === pid ? T("why.groupSelf") : T("why.groupOwe", {name: g.payer ? nameOf(g.payer) : "?"})});
    g.items.forEach(function(it){
      var e = it.e, n = (e.parts||[]).length;
      blocks.push({t:"row", left: e.title || T("expenses.noTitle"),
        sub: (e.date||"") + " · " + moneyRaw(e.amount, e.cur) + " · " + T("why.splitAmong", {n:n}),
        right: money(it.cents)});
    });
  });
  if(b.paidFor.length){
    blocks.push({t:"space", h:8});
    blocks.push({t:"head", text: T("why.paidTotal"), amount: money(b.paidTotal)});
    b.paidFor.forEach(function(it){
      blocks.push({t:"row", left: it.e.title || T("expenses.noTitle"),
        sub: (it.e.date||"") + " · " + T("why.forOthers", {amount: money(it.others)}),
        right: money(it.cents)});
    });
  }
  if(b.payments.length){
    blocks.push({t:"space", h:8});
    blocks.push({t:"head", text: T("section.payments.title")});
    b.payments.forEach(function(pay){
      var c = Math.round((Number(pay.amount)||0)*100);
      blocks.push({t:"row", left: nameOf(pay.from)+" → "+nameOf(pay.to), sub: (pay.date||"") + (pay.note?" · "+pay.note:""), right: money(c)});
    });
  }
  blocks.push({t:"space", h:4});
  blocks.push({t:"hint", text: T("why.netHint")});
  return blocks;
}

/* ---- данные отчёта: разбор долга между двумя конкретными участниками ---- */
function buildPairReportBlocks(fromId, toId){
  var from = nameOf(fromId), to = nameOf(toId);
  var pi = pairItems(fromId, toId);
  var plus = pi.items.filter(function(x){ return x.e && x.sign > 0; });
  var minus = pi.items.filter(function(x){ return x.e && x.sign < 0; });
  var pays = pi.items.filter(function(x){ return x.pay; });
  var blocks = [];
  blocks.push({t:"title", text: from + " → " + to});
  blocks.push({t:"meta", text: (S.trip.name || T("trips.untitled")) + " · " + todayISO()});
  blocks.push({t:"space", h:6});
  function group(head, list){
    if(!list.length) return;
    var total = list.reduce(function(s,x){ return s+x.cents; }, 0);
    blocks.push({t:"head", text: head, amount: money(total)});
    list.forEach(function(x){
      if(x.e){
        var n = (x.e.parts||[]).length;
        blocks.push({t:"row", left: x.e.title || T("expenses.noTitle"),
          sub: (x.e.date||"") + " · " + moneyRaw(x.e.amount, x.e.cur) + " · " + T("why.splitAmong", {n:n}),
          right: money(x.cents)});
      } else {
        blocks.push({t:"row", left: nameOf(x.pay.from)+" → "+nameOf(x.pay.to),
          sub: (x.pay.date||"") + (x.pay.note?" · "+x.pay.note:""), right: money(x.cents)});
      }
    });
    blocks.push({t:"space", h:8});
  }
  group(T("why.pair.paidFor", {payer:to, who:from}), plus);
  group(T("why.pair.paidFor", {payer:from, who:to}), minus);
  group(T("section.payments.title"), pays);
  blocks.push({t:"head", text: T("why.pair.total", {from:from, to:to}), amount: money(pi.net)});
  return blocks;
}

/* ---- вывод: скачать PNG ---- */
function reportFileBase(extra){
  var name = (S.trip.name || "poezdka").replace(/[\\/:*?"<>|]/g,"").trim().replace(/\s+/g,"-");
  if(extra) name += "-" + extra.replace(/[\\/:*?"<>|]/g,"").trim().replace(/\s+/g,"-");
  return name + "-" + todayISO();
}
/* data:-ссылка вместо blob: — надёжнее скачивается на части телефонов
   (тот же приём и та же причина, что в калькуляторе себестоимости). */
function downloadCanvasPng(canvas, filename){
  canvas.toBlob(function(blob){
    if(!blob){ toast(T("export.failed")); return; }
    var reader = new FileReader();
    reader.onload = function(){
      var link = document.createElement("a");
      link.href = reader.result; link.download = filename + ".png";
      document.body.appendChild(link); link.click(); document.body.removeChild(link);
    };
    reader.onerror = function(){
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url; link.download = filename + ".png";
      document.body.appendChild(link); link.click(); document.body.removeChild(link);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
    };
    reader.readAsDataURL(blob);
  }, "image/png");
}
function downloadTripImage(){
  try { downloadCanvasPng(reportRenderCanvas(buildTripReportBlocks()), reportFileBase()); toast(T("export.imageDownloaded")); }
  catch(e){ toast(T("export.failed")); }
}
function downloadPersonImage(pid){
  var p = personById(pid);
  try { downloadCanvasPng(reportRenderCanvas(buildPersonReportBlocks(pid)), reportFileBase(p && p.name)); toast(T("export.imageDownloaded")); }
  catch(e){ toast(T("export.failed")); }
}
function downloadPairImage(fromId, toId){
  try { downloadCanvasPng(reportRenderCanvas(buildPairReportBlocks(fromId, toId)), reportFileBase(nameOf(fromId)+"-"+nameOf(toId))); toast(T("export.imageDownloaded")); }
  catch(e){ toast(T("export.failed")); }
}

/* ---- вывод: скачать PDF ----
   PDF — один XObject-картинка на всю страницу (JPEG), без встраивания шрифтов:
   с кириллицей у стандартных PDF-шрифтов иначе беда, а тут её просто нет —
   текст уже растеризован в canvas. Страница в CSS-пикселях (1px = 1pt),
   картинка внутри — retina-разрешения, поэтому печать/просмотр чёткие. */
function reportPdfBytes(canvas, cssW, cssH){
  function bytes(s){ return new TextEncoder().encode(s); }
  var jpegUrl = canvas.toDataURL("image/jpeg", 0.92);
  var b64 = jpegUrl.split(",")[1] || "";
  var bin = atob(b64);
  var img = new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++) img[i] = bin.charCodeAt(i);

  var content = bytes("q\n" + cssW.toFixed(2) + " 0 0 " + cssH.toFixed(2) + " 0 0 cm\n/Im0 Do\nQ");
  var imgDict = "<< /Type /XObject /Subtype /Image /Width " + canvas.width + " /Height " + canvas.height +
    " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + img.length + " >>";

  var parts = [bytes("%PDF-1.4\n")];
  var offsets = [0];
  function addObj(num, headerStr, streamBytes){
    offsets[num] = parts.reduce(function(s,p){ return s+p.length; }, 0);
    parts.push(bytes(num + " 0 obj\n" + headerStr));
    if(streamBytes){
      parts.push(bytes("\nstream\n")); parts.push(streamBytes); parts.push(bytes("\nendstream"));
    }
    parts.push(bytes("\nendobj\n"));
  }
  addObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  addObj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  addObj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + cssW.toFixed(2) + " " + cssH.toFixed(2) + "] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>");
  addObj(4, imgDict, img);
  addObj(5, "<< /Length " + content.length + " >>", content);

  var xrefStart = parts.reduce(function(s,p){ return s+p.length; }, 0);
  var xref = "xref\n0 6\n0000000000 65535 f \n";
  for(var n=1;n<=5;n++){ xref += (Array(11).join("0")+offsets[n]).slice(-10) + " 00000 n \n"; }
  parts.push(bytes(xref));
  parts.push(bytes("trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xrefStart + "\n%%EOF"));

  var total = parts.reduce(function(s,p){ return s+p.length; }, 0);
  var out = new Uint8Array(total), off = 0;
  parts.forEach(function(p){ out.set(p, off); off += p.length; });
  return out;
}
function downloadPdf(canvas, filename){
  try {
    var cssW = canvas.width/2, cssH = canvas.height/2;
    var pdfBytes = reportPdfBytes(canvas, cssW, cssH);
    var blob = new Blob([pdfBytes], {type:"application/pdf"});
    var reader = new FileReader();
    reader.onload = function(){
      var link = document.createElement("a");
      link.href = reader.result; link.download = filename + ".pdf";
      document.body.appendChild(link); link.click(); document.body.removeChild(link);
    };
    reader.onerror = function(){
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url; link.download = filename + ".pdf";
      document.body.appendChild(link); link.click(); document.body.removeChild(link);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
    };
    reader.readAsDataURL(blob);
    toast(T("export.pdfDownloaded"));
  } catch(e){ toast(T("export.failed")); }
}
function downloadTripPdf(){ downloadPdf(reportRenderCanvas(buildTripReportBlocks()), reportFileBase()); }
function downloadPersonPdf(pid){ var p = personById(pid); downloadPdf(reportRenderCanvas(buildPersonReportBlocks(pid)), reportFileBase(p && p.name)); }
function downloadPairPdf(fromId, toId){ downloadPdf(reportRenderCanvas(buildPairReportBlocks(fromId, toId)), reportFileBase(nameOf(fromId)+"-"+nameOf(toId))); }

/* ---- вывод: «Поделиться» — системное окно отправки (Telegram, WhatsApp и т.д.),
   если телефон это умеет; иначе просто скачивание картинки. ---- */
function shareCanvasImage(canvas, filename, titleText){
  canvas.toBlob(function(blob){
    if(!blob){ toast(T("export.failed")); return; }
    var file = new File([blob], filename + ".png", {type:"image/png"});
    if(navigator.canShare && navigator.share && navigator.canShare({files:[file]})){
      navigator.share({files:[file], title: titleText}).catch(function(){});
    } else {
      downloadCanvasPng(canvas, filename);
      toast(T("export.shareUnsupported"));
    }
  }, "image/png");
}
function shareTripImage(){
  try { shareCanvasImage(reportRenderCanvas(buildTripReportBlocks()), reportFileBase(), T("export.shareTitleTrip", {trip: S.trip.name || T("trips.untitled")})); }
  catch(e){ toast(T("export.failed")); }
}
function sharePersonImage(pid){
  var p = personById(pid);
  try { shareCanvasImage(reportRenderCanvas(buildPersonReportBlocks(pid)), reportFileBase(p && p.name), T("export.shareTitlePerson", {trip: S.trip.name || T("trips.untitled"), name: p ? p.name : ""})); }
  catch(e){ toast(T("export.failed")); }
}
function sharePairImage(fromId, toId){
  try { shareCanvasImage(reportRenderCanvas(buildPairReportBlocks(fromId, toId)), reportFileBase(nameOf(fromId)+"-"+nameOf(toId)), T("export.shareTitlePair", {trip: S.trip.name || T("trips.untitled"), from: nameOf(fromId), to: nameOf(toId)})); }
  catch(e){ toast(T("export.failed")); }
}

/* ========== toast ========== */
var toastTimer = null;
function toast(msg){
  var old = document.querySelector(".toast");
  if(old) old.remove();
  var t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.remove(); }, 2600);
}

/* ========== переключатель языка (родные radio, грабля №2) ========== */
function initLangSwitch(){
  var lang = loadLang();
  ["ru","uz","en"].forEach(function(code){
    var el = document.getElementById("lang-"+code);
    if(el) el.checked = (code === lang);
  });
  var sw = document.getElementById("langSwitch");
  sw.setAttribute("aria-label", T("lang.switchLabel"));
  sw.addEventListener("change", function(ev){
    var t = ev.target;
    if(t && t.name === "lang"){ saveLang(t.value); renderAll(); renderUpdateBar(); }
  });
}

/* ========== постоянные элементы шапки, привязываются один раз ========== */
function wireGlobalEvents(){
  document.getElementById("btnBack").addEventListener("click", function(){ location.hash = ""; });
  document.getElementById("fab").addEventListener("click", function(){
    if(!S || !S.people.length){ toast(T("onboarding.needPeople")); return; }
    openExpense(null);
  });
  var tripNameInput = document.getElementById("tripName");
  tripNameInput.addEventListener("change", function(){
    if(!S) return;
    var name = tripNameInput.value.trim() || T("trips.untitled");
    tripNameInput.value = name;
    commit("trip.meta", {name:name});
  });
}

/* ========== «Вышла новая версия — Обновить» (12.12.2026) ==========
   sw.js при установке новой версии сразу берёт управление (skipWaiting). Если страницей уже
   управляла старая версия — значит, вышло обновление: показываем полоску. Сами НЕ перезагружаем,
   чтобы не потерять трату, которую человек в этот момент вписывает. */
var updateReady = false;
function renderUpdateBar(){
  var bar = document.getElementById("updBar");
  if(!bar) return;
  bar.hidden = !updateReady;
  if(!updateReady) return;
  bar.innerHTML = '<span>'+esc(T("update.bar.text"))+'</span><button type="button" class="btn btn-sm btn-primary" id="updBarBtn">'+esc(T("update.bar.btn"))+'</button>';
  document.getElementById("updBarBtn").addEventListener("click", function(){ location.reload(); });
}
function initUpdateBar(){
  if(!("serviceWorker" in navigator)) return;
  var hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", function(){
    if(!hadController){ hadController = true; return; } // первая установка — это не обновление
    updateReady = true;
    renderUpdateBar();
  });
  // приложение может висеть открытым днями: проверяем обновление при возврате на экран
  document.addEventListener("visibilitychange", function(){
    if(document.visibilityState !== "visible" || !navigator.serviceWorker.getRegistration) return;
    navigator.serviceWorker.getRegistration().then(function(r){ if(r) r.update().catch(function(){}); }).catch(function(){});
  });
}

/* ========== старт ========== */
function boot(){
  initTelegram();
  initLangSwitch();
  wireGlobalEvents();
  initUpdateBar();
  document.title = T("app.brand");
  window.addEventListener("hashchange", route);
  route();
}

boot();
})();
