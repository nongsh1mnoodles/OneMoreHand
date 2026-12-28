
// ==UserScript==
// @name         Torn Poker Tracker
// @namespace    torn-poker-tracker
// @version      1.6.0
// @description  Seat badges (playstyle), click-to-open stats, equity, tight/loose coach. Local only.
// @match        *://www.torn.com/page.php?sid=holdem*
// @match        *://torn.com/page.php?sid=holdem*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  if (!/sid=holdem/i.test(location.href)) return;

  const STORAGE_KEY = 'torn_poker_profiles_v1';
  const PRESET_KEY = 'torn_poker_preset_v1';

  let profiles = {};
  try { profiles = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; }
  catch { profiles = {}; }

  let currentPreset = localStorage.getItem(PRESET_KEY) || 'tight';

  function saveProfiles() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles)); } catch {}
  }

  function getProfile(name) {
    if (!name) return null;
    if (!profiles[name]) {
      profiles[name] = { hands: 0, vpip: 0, pfr: 0, raises: 0, calls: 0, folds: 0, checks: 0 };
    }
    return profiles[name];
  }

  const RANK = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };
  const SUIT = { c: 0, d: 1, h: 2, s: 3 };

  function parseCard(str) {
    if (!str || str.length < 2) return null;
    const r = str[0].toUpperCase();
    const s = str[1].toLowerCase();
    if (!(r in RANK) || !(s in SUIT)) return null;
    return RANK[r] * 4 + SUIT[s];
  }

  function cardToStr(c) {
    return '23456789TJQKA'[Math.floor(c / 4) - 2] + 'cdhs'[c % 4];
  }

  function rankOf(c) { return Math.floor(c / 4); }
  function suitOf(c) { return c % 4; }

  function evaluate5(cards) {
    const ranks = cards.map(c => Math.floor(c / 4)).sort((a, b) => b - a);
    const suits = cards.map(c => c % 4);
    const isFlush = suits.every(s => s === suits[0]);
    const unique = [...new Set(ranks)].sort((a, b) => b - a);
    let isStraight = false;
    if (unique.length === 5) {
      if (unique[0] - unique[4] === 4) isStraight = true;
      if (unique[0] === 12 && unique[1] === 3 && unique[2] === 2 && unique[3] === 1 && unique[4] === 0) {
        isStraight = true;
        ranks[0] = 3;
      }
    }
    const counts = {};
    ranks.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
    const byCount = Object.entries(counts).sort((a, b) => b[1] - a[1] || +b[0] - +a[0]);
    if (isStraight && isFlush) return 8e12 + ranks[0];
    if (byCount[0][1] === 4) return 7e12 + +byCount[0][0] * 100 + +byCount[1][0];
    if (byCount[0][1] === 3 && byCount[1][1] === 2) return 6e12 + +byCount[0][0] * 100 + +byCount[1][0];
    if (isFlush) return 5e12 + ranks[0] * 1e8 + ranks[1] * 1e6 + ranks[2] * 1e4 + ranks[3] * 100 + ranks[4];
    if (isStraight) return 4e12 + ranks[0];
    if (byCount[0][1] === 3) return 3e12 + +byCount[0][0] * 1e8 + +byCount[1][0] * 1e4 + +byCount[2][0];
    if (byCount[0][1] === 2 && byCount[1][1] === 2) {
      const high = Math.max(+byCount[0][0], +byCount[1][0]);
      const low = Math.min(+byCount[0][0], +byCount[1][0]);
      return 2e12 + high * 1e8 + low * 1e4 + +byCount[2][0];
    }
    if (byCount[0][1] === 2) return 1e12 + +byCount[0][0] * 1e8 + +byCount[1][0] * 1e4 + +byCount[2][0] * 100 + +byCount[3][0];
    return ranks[0] * 1e8 + ranks[1] * 1e6 + ranks[2] * 1e4 + ranks[3] * 100 + ranks[4];
  }

  function bestHand(hole, board) {
    const all = [...hole, ...board];
    if (all.length < 5) return 0;
    let best = 0;
    const n = all.length;
    for (let a = 0; a < n - 4; a++)
      for (let b = a + 1; b < n - 3; b++)
        for (let c = b + 1; c < n - 2; c++)
          for (let d = c + 1; d < n - 1; d++)
            for (let e = d + 1; e < n; e++) {
              const s = evaluate5([all[a], all[b], all[c], all[d], all[e]]);
              if (s > best) best = s;
            }
    return best;
  }

  function monteCarloEquity(heroHole, board, numOpponents, trials = 1600) {
    if (heroHole.length !== 2) return null;
    const used = new Set([...heroHole, ...board]);
    const deck = [];
    for (let i = 0; i < 52; i++) if (!used.has(i)) deck.push(i);
    let wins = 0, ties = 0;
    for (let t = 0; t < trials; t++) {
      for (let i = deck.length - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      let idx = 0;
      const runout = board.slice();
      while (runout.length < 5) runout.push(deck[idx++]);
      const heroScore = bestHand(heroHole, runout);
      let heroWins = true, isTie = false;
      for (let o = 0; o < numOpponents; o++) {
        const opp = [deck[idx++], deck[idx++]];
        const oppScore = bestHand(opp, runout);
        if (oppScore > heroScore) { heroWins = false; break; }
        if (oppScore === heroScore) isTie = true;
      }
      if (heroWins && !isTie) wins++;
      else if (heroWins && isTie) ties++;
    }
    return ((wins + ties / 2) / trials * 100).toFixed(1);
  }

  function handCategory(hole) {
    if (hole.length !== 2) return 'unknown';
    const r1 = rankOf(hole[0]), r2 = rankOf(hole[1]);
    const suited = suitOf(hole[0]) === suitOf(hole[1]);
    const high = Math.max(r1, r2), low = Math.min(r1, r2);
    const paired = r1 === r2;
    const gap = high - low;
    if (paired) {
      if (high >= 12) return 'premium_pair';
      if (high >= 9) return 'strong_pair';
      if (high >= 6) return 'medium_pair';
      return 'small_pair';
    }
    if (high === 12 && low >= 10) return suited ? 'premium_suited' : 'premium_offsuit';
    if (high === 12 && low >= 8) return suited ? 'strong_suited' : 'strong_offsuit';
    if (high >= 10 && low >= 8 && gap <= 2) return suited ? 'broadway_suited' : 'broadway_offsuit';
    if (suited && gap <= 1 && high >= 5) return 'suited_connector';
    if (suited && gap <= 3 && high >= 7) return 'suited_gappy';
    return 'weak';
  }

  const RN = '23456789TJQKA';
  function rankChar(v) { return RN[v - 2] || '?'; }

  function describeHolding(hole, board) {
    const a = cardToStr(hole[0]).toUpperCase();
    const b = cardToStr(hole[1]).toUpperCase();
    const hi = Math.max(rankOf(hole[0]), rankOf(hole[1]));
    const lo = Math.min(rankOf(hole[0]), rankOf(hole[1]));
    const suited = suitOf(hole[0]) === suitOf(hole[1]);
    const pocket = rankOf(hole[0]) === rankOf(hole[1]);
    const holeName = pocket
      ? `pocket ${rankChar(hi)}${rankChar(hi)}`
      : `${rankChar(hi)}${rankChar(lo)}${suited ? ' suited' : ' offsuit'}`;
    if (!board.length) return `You have ${holeName} (${a} ${b}).`;

    const score = bestHand(hole, board);
    let made = 'high card';
    if (score >= 8e12) made = 'a straight flush';
    else if (score >= 7e12) made = 'quads';
    else if (score >= 6e12) made = 'a full house';
    else if (score >= 5e12) made = 'a flush';
    else if (score >= 4e12) made = 'a straight';
    else if (score >= 3e12) made = 'trips';
    else if (score >= 2e12) made = 'two pair';
    else if (score >= 1e12) {
      const boardRanks = board.map(rankOf);
      const top = Math.max(...boardRanks);
      if (pocket && hi > top) made = `an overpair (${rankChar(hi)}${rankChar(hi)})`;
      else if (pocket) made = `an underpair (${rankChar(hi)}${rankChar(hi)})`;
      else if (hi === top || lo === top) made = `top pair, ${rankChar(hi)} kicker`;
      else made = 'a lower pair';
    }
    const suits = {};
    hole.forEach(c => { const s = suitOf(c); suits[s] = (suits[s] || 0) + 1; });
    board.forEach(c => { const s = suitOf(c); suits[s] = (suits[s] || 0) + 1; });
    const holeSuits = {};
    hole.forEach(c => { const s = suitOf(c); holeSuits[s] = (holeSuits[s] || 0) + 1; });
    const flushDraw = board.length < 5 && Object.keys(suits).some(s => suits[s] === 4 && holeSuits[s]);
    const extra = flushDraw && score < 5e12 ? ', plus a flush draw' : '';
    return `You have ${made}${extra}. Cards: ${a} ${b}.`;
  }

  function getAdvice(hole, board, equity, activeCount, preset) {
    const cat = handCategory(hole);
    const street = board.length === 0 ? 'preflop' : board.length === 3 ? 'flop' : board.length === 4 ? 'turn' : 'river';
    const eq = parseFloat(equity) || 0;
    const loose = preset === 'loose';
    const raises = live.villainRaises || 0;
    const multi = activeCount >= 3;
    const have = describeHolding(hole, board);
    let action = 'Check.';
    let size = '';

    if (street === 'preflop') {
      const premium = ['premium_pair', 'premium_suited', 'premium_offsuit'].includes(cat);
      const strong = ['strong_pair', 'strong_suited', 'strong_offsuit'].includes(cat);
      const playable = ['broadway_suited', 'broadway_offsuit', 'medium_pair', 'suited_connector', 'suited_gappy', 'small_pair'].includes(cat);
      if (raises === 0) {
        if (premium) { action = 'Raise. Do not call.'; size = loose ? 'Open to 3 BB.' : 'Open to 2.5 BB.'; }
        else if (strong) { action = 'Raise.'; size = loose ? 'Open to 3 BB.' : 'Open to 2.5 BB.'; }
        else if (playable && (loose || cat === 'medium_pair' || cat === 'suited_connector' || cat === 'broadway_suited')) {
          action = loose ? 'Raise.' : 'Raise only if you are near the button. Otherwise fold.';
          size = loose ? 'Open to 2.5 BB.' : 'If you raise, make it 2.5 BB. No limping.';
        } else {
          action = 'Fold.';
          size = 'Put in nothing.';
        }
      } else if (raises === 1) {
        if (premium) { action = '3-bet. Do not flat.'; size = loose ? '3-bet to 9 BB.' : '3-bet to 8 BB.'; }
        else if (strong || cat === 'medium_pair') {
          action = loose ? 'Call the raise.' : (cat === 'strong_pair' || cat === 'strong_suited' ? 'Call if you are in position. Fold if you are out of position.' : 'Call only in position.');
          size = 'Call the amount they raised. Do not min-raise.';
        } else if (loose && playable) {
          action = 'Call the raise.';
          size = 'One call only. If someone 3-bets behind you, fold.';
        } else {
          action = 'Fold to the raise.';
          size = 'Do not call.';
        }
      } else {
        if (cat === 'premium_pair' || cat === 'premium_suited') {
          action = '4-bet.';
          size = loose ? '4-bet to 22 BB.' : '4-bet to 20 BB. With AA or KK you can shove if stacks are under 100 BB.';
        } else if (loose && (cat === 'strong_pair' || cat === 'premium_offsuit')) {
          action = 'Call the 3-bet.';
          size = 'Call, do not 4-bet.';
        } else {
          action = 'Fold to the 3-bet.';
          size = 'This hand is not strong enough to continue.';
        }
      }
      if (multi && action.startsWith('Call')) action = 'Call. It is multiway, so do not 3-bet light.';
      return { have, action, size };
    }

    const bet = loose ? '75% of the pot' : 'two-thirds of the pot';
    const small = loose ? 'half the pot' : 'one-third of the pot';
    if (raises === 0) {
      if (eq >= 62) { action = 'Bet.'; size = `Bet ${bet}.`; }
      else if (eq >= 42) { action = loose ? 'Bet.' : 'Check, or bet small if you were the raiser.'; size = loose ? `Bet ${small}.` : `If you bet, use ${small}.`; }
      else if (eq >= 28 && loose) { action = 'Check. Bet only if everyone else checked.'; size = `Stab for ${small} if it is checked to you.`; }
      else { action = 'Check.'; size = 'Do not bet.'; }
    } else if (eq >= 68) {
      action = 'Raise.';
      size = loose ? 'Raise to 3x their bet.' : 'Raise to 2.5x their bet.';
    } else if (eq >= 40) {
      action = 'Call.';
      size = 'Call this bet. Do not raise.';
    } else if (eq >= 25 && loose) {
      action = 'Call one bet, then stop.';
      size = 'If they bet again on the next street, fold unless you improved.';
    } else {
      action = 'Fold.';
      size = 'Their bet is too big for this hand.';
    }
    return { have, action, size };
  }

  function txt(el) { return (el && el.textContent || '').trim(); }

  const SUIT_FROM_WORD = { spades: 's', hearts: 'h', diamonds: 'd', clubs: 'c' };
  const RANK_FROM_WORD = { ace: 'A', king: 'K', queen: 'Q', jack: 'J', ten: 'T', '10': 'T' };
  const SUIT_CHAR = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };

  function tornCardToInt(token) {
    const m = String(token).match(/^(10|[2-9AKQJT])([♠♥♦♣])$/);
    if (!m) return null;
    const rank = m[1] === '10' ? 'T' : m[1].toUpperCase();
    return parseCard(rank + SUIT_CHAR[m[2]]);
  }

  function cardsFromLogText(text) {
    const out = [];
    const re = /(10|[2-9AKQJT])([♠♥♦♣])/g;
    let m;
    while ((m = re.exec(text))) {
      const c = tornCardToInt(m[1] + m[2]);
      if (c != null) out.push(c);
    }
    return uniqueCards(out);
  }

  function cardsFromClassList(root) {
    if (!root) return [];
    const cards = [];
    root.querySelectorAll('[class]').forEach(el => {
      for (const cls of el.classList) {
        const m = cls.match(/^(spades|hearts|diamonds|clubs)-(\w+)___/);
        if (!m) continue;
        const rank = RANK_FROM_WORD[m[2].toLowerCase()] || m[2].toUpperCase();
        const suit = SUIT_FROM_WORD[m[1]];
        const c = parseCard((rank === '10' ? 'T' : rank) + suit);
        if (c != null) cards.push(c);
      }
    });
    return uniqueCards(cards);
  }

  const live = {
    street: 'preflop',
    board: [],
    folded: new Set(),
    acted: new Set(),
    handKey: '',
    streetRaises: 0
  };
  const seenMessages = new WeakSet();

  function resetHand(key) {
    live.street = 'preflop';
    live.board = [];
    live.folded = new Set();
    live.acted = new Set();
    live.handKey = key || '';
    live.streetRaises = 0;
    live.villainRaises = 0;
    heldHole = [];
  }

  function messageParts(node) {
    const actor = node.querySelector('em')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const span = node.querySelector('span');
    const spanText = span ? span.textContent.replace(/\s+/g, ' ').trim() : '';
    const clone = node.cloneNode(true);
    clone.querySelectorAll('em').forEach(el => el.remove());
    const fullText = clone.textContent.replace(/\s+/g, ' ').trim();
    const text = !spanText ? fullText
      : (fullText.length > spanText.length && fullText.startsWith(spanText) ? fullText : spanText);
    return { actor, text };
  }

  function noteAction(name, action) {
    if (!name || name.length < 2 || /^(you|yourself|game|the preflop|the flop|the turn|the river)$/i.test(name)) return;
    const p = getProfile(name);
    live.acted.add(name);
    if (action === 'raise' || action === 'bet') {
      p.raises++;
      p.hands = Math.max(p.hands, p.vpip + 1, 1);
      if (live.street === 'preflop') { p.pfr++; p.vpip++; }
      else p.hands = Math.max(p.hands, 1);
      live.streetRaises++;
      if (!live.heroName || name !== live.heroName) live.villainRaises++;
    } else if (action === 'call') {
      p.calls++;
      if (live.street === 'preflop') p.vpip++;
      p.hands = Math.max(p.hands, 1);
    } else if (action === 'fold') {
      p.folds++;
      p.hands = Math.max(p.hands, 1);
      live.folded.add(name);
    } else if (action === 'check') {
      p.checks++;
      p.hands = Math.max(p.hands, 1);
    }
    saveProfiles();
  }

  function ingestMessage(node) {
    if (!node || node.nodeType !== 1 || seenMessages.has(node)) return;
    if (!node.matches?.('[class*="message___"]') && !node.querySelector?.('[class*="message___"], em')) {
      if (!node.className || !String(node.className).includes('message')) return;
    }
    seenMessages.add(node);
    const { actor, text } = messageParts(node);
    if (!text) return;

    if (actor === 'Game' && /started$/i.test(text)) {
      resetHand(text);
      return;
    }
    if (actor === 'The preflop' || /^the preflop/i.test(text)) {
      live.street = 'preflop';
      live.streetRaises = 0;
    live.villainRaises = 0;
      return;
    }
    if (/^The flop/i.test(actor) || /^The flop/i.test(text)) {
      live.street = 'flop';
      live.streetRaises = 0;
    live.villainRaises = 0;
      const cards = cardsFromLogText(actor + ' ' + text);
      if (cards.length && live.board.length === 0) live.board = cards.slice(0, 3);
      return;
    }
    if (/^The turn/i.test(actor) || /^The turn/i.test(text)) {
      live.street = 'turn';
      live.streetRaises = 0;
    live.villainRaises = 0;
      const cards = cardsFromLogText(actor + ' ' + text);
      const known = new Set(live.board);
      cards.forEach(c => { if (!known.has(c) && live.board.length < 4) live.board.push(c); });
      return;
    }
    if (/^The river/i.test(actor) || /^The river/i.test(text)) {
      live.street = 'river';
      live.streetRaises = 0;
    live.villainRaises = 0;
      const cards = cardsFromLogText(actor + ' ' + text);
      const known = new Set(live.board);
      cards.forEach(c => { if (!known.has(c) && live.board.length < 5) live.board.push(c); });
      return;
    }

    if (/^folds?$/i.test(text)) noteAction(actor, 'fold');
    else if (/^checks?$/i.test(text)) noteAction(actor, 'check');
    else if (/^calls?\b/i.test(text)) noteAction(actor, 'call');
    else if (/^bets?\b/i.test(text)) noteAction(actor, 'bet');
    else if (/^raises?\b/i.test(text)) noteAction(actor, 'raise');
  }

  function scanLog() {
    document.querySelectorAll('[class*="message___"]').forEach(ingestMessage);
  }

  function cardFromText(raw) {
    if (!raw) return null;
    const text = String(raw);
    let m = text.match(/\b(10|[2-9TJQKA])\s*([schd♠♥♦♣])\b/i);
    if (m) {
      const rank = m[1] === '10' ? 'T' : m[1].toUpperCase();
      let suit = SUIT_CHAR[m[2]] || m[2].toLowerCase();
      if (suit.length > 1) suit = suit[0];
      return parseCard(rank + suit);
    }
    m = text.match(/\b(Ace|King|Queen|Jack|Ten|[2-9])\b[\s\S]{0,24}\b(Spades|Hearts|Diamonds|Clubs)\b/i);
    if (m) {
      const map = { ace: 'A', king: 'K', queen: 'Q', jack: 'J', ten: 'T' };
      const rank = map[m[1].toLowerCase()] || m[1];
      const suit = m[2][0].toLowerCase();
      return parseCard(rank + suit);
    }
    return null;
  }

  function cardFromEl(el) {
    if (!el) return null;
    const label = (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '') + ' ' + (el.getAttribute('alt') || '');
    if (/face down|card back|hidden/i.test(label)) return null;
    const data = [el.getAttribute('data-card'), el.getAttribute('data-rank') && (el.getAttribute('data-rank') + (el.getAttribute('data-suit') || ''))]
      .filter(Boolean).join(' ');
    const fromAttr = cardFromText(label + ' ' + data + ' ' + (el.className || '') + ' ' + (el.id || ''));
    if (fromAttr != null) return fromAttr;
    const style = el.getAttribute('style') || '';
    const fromStyle = cardFromText(style);
    if (fromStyle != null) return fromStyle;
    return cardFromText(txt(el));
  }

  function uniqueCards(list) {
    const out = [];
    const seen = new Set();
    list.forEach(c => {
      if (c == null || seen.has(c)) return;
      seen.add(c);
      out.push(c);
    });
    return out;
  }

  function readCards(root, selector) {
    if (!root) return [];
    return uniqueCards([...root.querySelectorAll(selector)].map(cardFromEl));
  }

  function seatNodes() {
    const seen = new Set();
    const out = [];
    document.querySelectorAll('[class*="opponent"], [id^="player-"], [class*="playerWrapper"], [class*="playerMe"], [class*="self___"]').forEach(el => {
      const seat = el.closest('[class*="opponent"], [class*="playerMe"], [class*="self___"], [class*="playerWrapper"]') || el;
      if (seen.has(seat)) return;
      const nameEl = seat.querySelector('[class*="name___"], [class*="name"], .name');
      const name = txt(nameEl);
      if (!name || name.length < 2) return;
      seen.add(seat);
      out.push({ seat, nameEl, name });
    });
    return out;
  }

  function isHeroSeat(seat) {
    return !!(seat.closest('[class*="playerMe"], [class*="self___"], [class*="playerMeGateway"]')
      || seat.matches('[class*="playerMe"], [class*="self___"]'));
  }

  const CARD_SEL = '[role="img"], [class*="card"], [class*="front"] > div, [data-card]';

  function readTable() {
    const heroSeat = document.querySelector('[id^="player-"][class*="self___"], [class*="self___"], [class*="playerMeGateway"], [class*="playerMe"]');
    let hole = cardsFromClassList(heroSeat).slice(0, 2);
    if (hole.length < 2 && heroSeat) {
      hole = readCards(heroSeat, CARD_SEL).slice(0, 2);
    }

    let board = live.board.slice();
    if (board.length < 3) {
      const boardRoot = document.querySelector('[class*="communityCards"], [class*="boardCards"], [class*="tableCards"]');
      const fromDom = cardsFromClassList(boardRoot);
      if (fromDom.length > board.length) board = fromDom.slice(0, 5);
    }

    const heroName = heroSeat ? txt(heroSeat.querySelector('[class*="name___"], [class*="name"], .name')) : '';
    if (heroName) live.heroName = heroName;
    const players = [];
    seatNodes().forEach(({ seat, name }) => {
      if (isHeroSeat(seat) || (heroName && name === heroName)) return;
      const folded = live.folded.has(name) || /fold|sit out|away|empty/i.test(txt(seat.querySelector('[class*="status"], [class*="state"]')));
      players.push({ name, isActive: !folded, seat });
    });
    const activeCount = Math.max(1, players.filter(p => p.isActive).length);
    return { hole, board, players, activeCount, street: live.street };
  }

  function classify(p) {
    if (!p || p.hands < 8) return { label: 'Unknown', short: '?', icon: '?', color: '#94a3b8' };
    const vpip = (p.vpip / p.hands) * 100;
    const pfr = (p.pfr / p.hands) * 100;
    const agg = p.raises / Math.max(1, p.raises + p.calls);
    if (vpip >= 45) return { label: 'Fish', short: 'Fish', icon: 'F', color: '#f87171' };
    if (vpip >= 32 && pfr <= 12) return { label: 'Calling station', short: 'Station', icon: 'C', color: '#fb923c' };
    if (vpip >= 28 && agg < 0.35) return { label: 'Passive gambler', short: 'Passive', icon: 'P', color: '#fbbf24' };
    if (vpip <= 16 && pfr <= 12) return { label: 'Nit', short: 'Nit', icon: 'N', color: '#a78bfa' };
    if (vpip <= 24 && pfr >= 14 && agg >= 0.45) return { label: 'Tight-aggressive', short: 'TAG', icon: 'T', color: '#34d399' };
    if (vpip >= 28 && pfr >= 16 && agg >= 0.45) return { label: 'Loose-aggressive', short: 'LAG', icon: 'L', color: '#f472b6' };
    if (agg >= 0.55) return { label: 'Aggressive', short: 'Aggro', icon: 'A', color: '#f43f5e' };
    if (agg <= 0.3) return { label: 'Cautious', short: 'Cautious', icon: 'K', color: '#60a5fa' };
    return { label: 'Regular', short: 'Reg', icon: 'R', color: '#4ade80' };
  }

  function pct(n, d) { return d ? (n / d * 100).toFixed(0) : '–'; }

  const CSS = `
    #tpt-eq {
      position: fixed; top: 10px; left: 10px; z-index: 1000000;
      background: rgba(15,23,42,.92); color: #7dd3fc;
      font: 700 18px/1 system-ui, sans-serif;
      padding: 7px 12px; border-radius: 8px; border: 1px solid #334155;
      min-width: 58px; text-align: center; pointer-events: none;
    }
    #tpt-panel {
      position: fixed; top: 88px; right: 14px; width: 300px; z-index: 999990;
      background: #1c1f26; color: #e2e8f0; border: 1px solid #334155; border-radius: 10px;
      font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 8px 24px rgba(0,0,0,.45); user-select: none;
    }
    #tpt-head { display: flex; justify-content: space-between; align-items: center;
      padding: 10px 12px; background: #252a33; border-radius: 10px 10px 0 0; cursor: grab; font-weight: 650; }
    #tpt-body { padding: 12px; }
    #tpt-body.off { display: none; }
    #tpt-presets { display: flex; gap: 8px; margin-bottom: 10px; }
    .tpt-pre {
      flex: 1; padding: 6px 0; border-radius: 6px; border: 1px solid #475569;
      background: #1e293b; color: #94a3b8; cursor: pointer; font-weight: 650;
    }
    .tpt-pre.on { background: #0ea5e9; color: #fff; border-color: #0ea5e9; }
    #tpt-eqline { font-weight: 650; color: #7dd3fc; margin-bottom: 8px; }
    #tpt-advice { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 10px; margin-bottom: 8px; }
    #tpt-advice ol { margin: 6px 0 8px; padding-left: 18px; }
    #tpt-advice .w { color: #fbbf24; font-size: 12.5px; }
    #tpt-foot { display: flex; justify-content: space-between; align-items: center; color: #64748b; font-size: 11.5px; }
    #tpt-foot button, #tpt-head button {
      background: #334155; color: #cbd5e1; border: 0; border-radius: 5px; padding: 3px 9px; cursor: pointer;
    }
    .tpt-badge {
      display: inline-flex; align-items: center; gap: 4px;
      margin-left: 4px; padding: 1px 6px 1px 3px; border-radius: 999px;
      font: 600 11px/1.2 system-ui, sans-serif; cursor: pointer; vertical-align: middle;
      border: 1px solid transparent; position: relative; z-index: 5;
    }
    .tpt-badge .mark {
      width: 16px; height: 16px; border-radius: 50%; display: inline-flex;
      align-items: center; justify-content: center; font-size: 10px; font-weight: 800; color: #0f172a;
    }
    #tpt-pop {
      position: fixed; z-index: 1000001; width: 230px;
      background: #0f172a; color: #e2e8f0; border: 1px solid #334155; border-radius: 10px;
      box-shadow: 0 10px 28px rgba(0,0,0,.5); font: 13px/1.45 system-ui, sans-serif; padding: 10px 12px;
    }
    #tpt-pop h4 { margin: 0 0 8px; font-size: 14px; }
    #tpt-pop .row { display: flex; justify-content: space-between; gap: 12px; }
    #tpt-pop .k { color: #94a3b8; }
    #tpt-pop .style { margin-top: 8px; font-weight: 650; }
  `;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.documentElement.appendChild(style);

  const eqBox = document.createElement('div');
  eqBox.id = 'tpt-eq';
  eqBox.textContent = '–';
  document.body.appendChild(eqBox);

  const panel = document.createElement('div');
  panel.id = 'tpt-panel';
  panel.innerHTML = `
    <div id="tpt-head"><span>Poker tracker</span><button type="button" id="tpt-min">–</button></div>
    <div id="tpt-body">
      <div id="tpt-presets">
        <button type="button" class="tpt-pre" data-p="tight">Tight</button>
        <button type="button" class="tpt-pre" data-p="loose">Loose</button>
      </div>
      <div id="tpt-eqline">Waiting for cards</div>
      <div id="tpt-advice"></div>
      <div id="tpt-foot"><span>Stats stay in this browser</span><button type="button" id="tpt-clear">Clear</button></div>
    </div>`;
  document.body.appendChild(panel);

  const pop = document.createElement('div');
  pop.id = 'tpt-pop';
  pop.hidden = true;
  document.body.appendChild(pop);

  function setPresetButtons() {
    panel.querySelectorAll('.tpt-pre').forEach(b => b.classList.toggle('on', b.dataset.p === currentPreset));
  }
  setPresetButtons();

  panel.querySelector('#tpt-presets').addEventListener('click', e => {
    const b = e.target.closest('.tpt-pre');
    if (!b) return;
    currentPreset = b.dataset.p;
    localStorage.setItem(PRESET_KEY, currentPreset);
    setPresetButtons();
    paintCoach();
  });

  panel.querySelector('#tpt-min').addEventListener('click', () => {
    const body = panel.querySelector('#tpt-body');
    body.classList.toggle('off');
    panel.querySelector('#tpt-min').textContent = body.classList.contains('off') ? '+' : '–';
  });

  panel.querySelector('#tpt-clear').addEventListener('click', () => {
    if (!confirm('Clear every stored player stat?')) return;
    profiles = {};
    saveProfiles();
    hidePop();
    syncBadges();
  });

  let drag = null;
  panel.querySelector('#tpt-head').addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    const r = panel.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, l: r.left, t: r.top };
  });
  document.addEventListener('mousemove', e => {
    if (!drag) return;
    panel.style.left = (drag.l + e.clientX - drag.x) + 'px';
    panel.style.top = (drag.t + e.clientY - drag.y) + 'px';
    panel.style.right = 'auto';
  });
  document.addEventListener('mouseup', () => { drag = null; });

  function hidePop() { pop.hidden = true; pop.dataset.name = ''; }

  function showPop(name, anchor) {
    const p = getProfile(name);
    const c = classify(p);
    pop.dataset.name = name;
    pop.innerHTML = `
      <h4>${name}</h4>
      <div class="row"><span class="k">Hands</span><span>${p.hands}</span></div>
      <div class="row"><span class="k">VPIP</span><span>${pct(p.vpip, p.hands)}%</span></div>
      <div class="row"><span class="k">PFR</span><span>${pct(p.pfr, p.hands)}%</span></div>
      <div class="row"><span class="k">Aggression</span><span>${pct(p.raises, p.raises + p.calls)}%</span></div>
      <div class="row"><span class="k">Raises</span><span>${p.raises}</span></div>
      <div class="row"><span class="k">Calls</span><span>${p.calls}</span></div>
      <div class="row"><span class="k">Folds</span><span>${p.folds}</span></div>
      <div class="row"><span class="k">Checks</span><span>${p.checks}</span></div>
      <div class="style" style="color:${c.color}">${c.label}</div>`;
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    let left = r.right + 8;
    let top = r.top;
    if (left + 240 > window.innerWidth) left = Math.max(8, r.left - 238);
    if (top + 220 > window.innerHeight) top = Math.max(8, window.innerHeight - 230);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  document.addEventListener('click', e => {
    if (e.target.closest('#tpt-pop') || e.target.closest('.tpt-badge')) return;
    hidePop();
  });

  function syncBadges() {
    const alive = new Set();
    seatNodes().forEach(({ seat, nameEl, name }) => {
      if (isHeroSeat(seat) || !nameEl) return;
      alive.add(name);
      let badge = nameEl.querySelector(':scope > .tpt-badge');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'tpt-badge';
        badge.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const n = badge.dataset.name;
          if (!pop.hidden && pop.dataset.name === n) hidePop();
          else showPop(n, badge);
        });
        nameEl.appendChild(badge);
      }
      const c = classify(getProfile(name));
      badge.dataset.name = name;
      badge.style.color = c.color;
      badge.style.borderColor = c.color + '66';
      badge.style.background = c.color + '22';
      badge.innerHTML = `<span class="mark" style="background:${c.color}">${c.icon}</span>${c.short}`;
    });
    document.querySelectorAll('.tpt-badge').forEach(b => {
      if (!alive.has(b.dataset.name)) b.remove();
    });
  }

  let lastEqKey = '';
  let lastEq = null;
  let heldHole = [];

  function paintCoach() {
    const data = readTable();
    if (data.hole.length === 2) heldHole = data.hole.slice();
    else if (data.board.length === 0 && heldHole.length === 2) data.hole = heldHole.slice();
    else if (data.board.length > 0 && data.hole.length < 2) heldHole = [];

    const street = data.board.length === 0 ? 'preflop' : data.board.length === 3 ? 'flop' : data.board.length === 4 ? 'turn' : data.board.length >= 5 ? 'river' : data.street;
    const key = data.hole.join(',') + '|' + data.board.join(',') + '|' + data.activeCount;
    let eq = lastEq;
    if (data.hole.length === 2) {
      if (key !== lastEqKey) {
        eq = monteCarloEquity(data.hole, data.board, data.activeCount, data.board.length === 0 ? 900 : 1400);
        lastEqKey = key;
        lastEq = eq;
      }
      const cards = data.hole.map(cardToStr).join(' ') + (data.board.length ? ' · ' + data.board.map(cardToStr).join(' ') : ' · preflop');
      panel.querySelector('#tpt-eqline').innerHTML = `${street === 'preflop' ? 'Preflop equity' : 'Equity'} <b>${eq}%</b> vs ${data.activeCount}<div style="font-weight:500;color:#94a3b8;font-size:12.5px">${cards}</div>`;
      eqBox.textContent = eq + '%';
      const v = parseFloat(eq);
      eqBox.style.color = v >= 60 ? '#4ade80' : v >= 40 ? '#7dd3fc' : v >= 25 ? '#fbbf24' : '#f87171';
      const adv = getAdvice(data.hole, data.board, eq, data.activeCount, currentPreset);
      panel.querySelector('#tpt-advice').innerHTML =
        `<div style="margin-bottom:6px">${adv.have}</div><div style="font-weight:700;color:#e2e8f0;margin-bottom:4px">${adv.action}</div><div class="w">${adv.size}</div>`;
    } else {
      lastEqKey = '';
      lastEq = null;
      panel.querySelector('#tpt-eqline').textContent = 'Waiting for hole cards';
      panel.querySelector('#tpt-advice').textContent = 'Preflop sizes show once both hole cards are visible.';
      eqBox.textContent = '–';
      eqBox.style.color = '#7dd3fc';
    }
  }

  function tick() {
    if (!/sid=holdem/i.test(location.href)) return;
    scanLog();
    syncBadges();
    paintCoach();
  }

  const logRoot = document.querySelector('[class*="logListContainer"]') || document.body;
  const logObserver = new MutationObserver(list => {
    list.forEach(m => {
      m.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.matches?.('[class*="message___"]')) ingestMessage(node);
        node.querySelectorAll?.('[class*="message___"]').forEach(ingestMessage);
      });
    });
  });
  logObserver.observe(logRoot, { childList: true, subtree: true });

  setInterval(tick, 1200);
  setTimeout(tick, 400);
})();
