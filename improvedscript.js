// ==UserScript==
// @name         Torn Poker Tracker
// @namespace    torn-poker-tracker
// @version      1.7.0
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
    const key = String(name || '').replace(/\s+/g, ' ').trim();
    if (!key) return null;
    if (!profiles[key]) {
      profiles[key] = {
        hands: 0, vpip: 0, pfr: 0, raises: 0, calls: 0, folds: 0, checks: 0,
        threeBets: 0, limps: 0, postRaises: 0, postCalls: 0, allins: 0
      };
    }
    const p = profiles[key];
    ['threeBets', 'limps', 'postRaises', 'postCalls', 'allins'].forEach(k => { if (p[k] == null) p[k] = 0; });
    return p;
  }

  function fastEquity(hole, board, numOpponents) {
    if (!hole || hole.length !== 2) return null;
    const n = Math.max(1, Math.min(8, numOpponents || 1));
    const r1 = rankOf(hole[0]);
    const r2 = rankOf(hole[1]);
    const hi = Math.max(r1, r2);
    const lo = Math.min(r1, r2);
    const suited = suitOf(hole[0]) === suitOf(hole[1]);
    const pocket = r1 === r2;
    let eq1;
    if (!board.length) {
      if (pocket) eq1 = 48 + (hi - 2) * 3.05;
      else {
        eq1 = 28 + (hi - 2) * 2.05 + (lo - 2) * 1.05;
        if (suited) eq1 += 3.2;
        if (hi - lo === 1) eq1 += 1.4;
        if (hi === 14) eq1 += 3.5;
        if (hi >= 13 && lo >= 12) eq1 += 2.5;
        eq1 = Math.max(32, Math.min(68, eq1));
      }
    } else if (hole.length + board.length >= 5) {
      const score = bestHand(hole, board);
      if (score >= 8e12) eq1 = 97;
      else if (score >= 7e12) eq1 = 95;
      else if (score >= 6e12) eq1 = 90;
      else if (score >= 5e12) eq1 = 84;
      else if (score >= 4e12) eq1 = 78;
      else if (score >= 3e12) eq1 = 80;
      else if (score >= 2e12) eq1 = 72;
      else if (score >= 1e12) {
        const top = Math.max(...board.map(rankOf));
        if (pocket && hi > top) eq1 = 70;
        else if (hi === top || lo === top) eq1 = 64;
        else eq1 = 52;
      } else eq1 = 34;
      const suits = {};
      const holeSuits = {};
      hole.forEach(c => { const s = suitOf(c); suits[s] = (suits[s] || 0) + 1; holeSuits[s] = (holeSuits[s] || 0) + 1; });
      board.forEach(c => { const s = suitOf(c); suits[s] = (suits[s] || 0) + 1; });
      const flushDraw = board.length < 5 && Object.keys(suits).some(s => suits[s] === 4 && holeSuits[s]);
      if (flushDraw && score < 5e12) eq1 += board.length === 3 ? 14 : 7;
      if (!pocket && score < 1e12 && hi > Math.max(...board.map(rankOf))) eq1 += 6;
    } else {
      eq1 = pocket ? 55 : suited ? 46 : 40;
    }
    const decay = eq1 >= 72 ? 0.88 : eq1 >= 55 ? 0.76 : 0.6;
    return Math.max(2, Math.min(99, Math.round(eq1 * Math.pow(decay, n - 1))));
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
    const have = describeHolding(hole, board);
    const score = board.length >= 3 ? bestHand(hole, board) : 0;
    const monster = score >= 2e12;
    const premium = ['premium_pair', 'premium_suited'].includes(cat);
    const jamPre = ['premium_pair', 'premium_suited', 'premium_offsuit', 'strong_pair'].includes(cat);
    const continuePre = jamPre || ['strong_suited', 'strong_offsuit', 'broadway_suited', 'medium_pair', 'small_pair', 'suited_connector'].includes(cat);
    let action = 'Check.';
    let size = '';

    if (street === 'preflop' && !loose) {
      if (raises === 0) {
        if (premium || cat === 'premium_offsuit' || cat === 'strong_pair') {
          action = 'Raise. Plan to get all-in if they come back over the top.';
          size = 'Open to 3 BB.';
        } else if (continuePre) {
          action = 'Raise. This is a hand you can stack off with if you hit hard.';
          size = 'Open to 2.5 BB. Do not limp.';
        } else {
          action = 'Fold. Save the stack for an all-in hand.';
          size = 'Put in nothing.';
        }
      } else if (raises === 1) {
        if (premium) {
          action = 'All-in spot. 3-bet, and shove if they 4-bet.';
          size = '3-bet to 9 BB. Under 40 BB, just shove.';
        } else if (cat === 'premium_offsuit' || cat === 'strong_pair') {
          action = '3-bet. Call a 4-bet, shove if the stacks are under 50 BB.';
          size = '3-bet to 8 BB.';
        } else if (continuePre) {
          action = 'Call. You are looking for a flop you can shove: set, two pair, or the nuts.';
          size = 'Call the raise. Do not 3-bet light.';
        } else {
          action = 'Fold. This is not an all-in hand.';
          size = 'Do not call.';
        }
      } else if (premium) {
        action = 'All-in. Shove.';
        size = 'Get the stack in. Do not flat the 3-bet.';
      } else if (cat === 'premium_offsuit' || cat === 'strong_pair') {
        action = 'All-in if you are under 60 BB. Otherwise call.';
        size = 'Shove, or call if the stacks are deep.';
      } else {
        action = 'Fold to the 3-bet. Wait for a better shove.';
        size = 'This is not the spot.';
      }
      return { have, action, size };
    }

    if (street === 'preflop') {
      if (raises === 0) {
        if (premium || jamPre || continuePre || cat === 'broadway_offsuit' || cat === 'suited_gappy') {
          action = 'Raise.';
          size = 'Open to 3 BB.';
        } else {
          action = 'Fold, unless it is folded to you on the button.';
          size = 'A button steal is 2.5 BB. Fold if they 3-bet.';
        }
      } else if (raises === 1) {
        if (premium) { action = '3-bet.'; size = '3-bet to 9 BB.'; }
        else if (continuePre || cat === 'broadway_offsuit' || cat === 'suited_gappy') { action = 'Call the raise.'; size = 'Call. Fold if someone 3-bets behind you and you do not have a pair or AK.'; }
        else { action = 'Fold to the raise.'; size = 'Do not call.'; }
      } else if (premium || cat === 'premium_offsuit') {
        action = '4-bet.';
        size = '4-bet to 22 BB. Shove AA or KK if they continue.';
      } else if (cat === 'strong_pair') {
        action = 'Call the 3-bet.';
        size = 'Call. Do not 4-bet.';
      } else {
        action = 'Fold to the 3-bet.';
        size = 'Let it go.';
      }
      return { have, action, size };
    }

    if (!loose) {
      if (monster && raises === 0) {
        action = 'Bet. If they raise, this is an all-in.';
        size = 'Bet the pot. Do not check a hand you want stacks in with.';
      } else if (monster) {
        action = 'All-in. Raise the rest of the stack.';
        size = 'Do not flat. They bet, you shove.';
      } else if (eq >= 58 && raises === 0) {
        action = 'Bet. Not a shove yet.';
        size = 'Bet two-thirds of the pot. Shove only if a raise comes and you still have the best hand.';
      } else if (eq >= 50 && raises > 0) {
        action = 'Call. Shove if you are under 40 BB or they are a calling station.';
        size = 'Call this bet. Do not raise a medium hand.';
      } else if (raises === 0) {
        action = 'Check. Not an all-in spot.';
        size = 'Keep the stack for a monster.';
      } else {
        action = 'Fold. Save it for a real shove.';
        size = 'Their bet is not one you stack off against.';
      }
      return { have, action, size };
    }

    const bet = '75% of the pot';
    const small = 'half the pot';
    if (raises === 0) {
      if (eq >= 60 || monster) { action = 'Bet.'; size = `Bet ${bet}.`; }
      else if (eq >= 40) { action = 'Bet.'; size = `Bet ${small}.`; }
      else { action = 'Check.'; size = 'Do not bet.'; }
    } else if (eq >= 65 || monster) {
      action = 'Raise.';
      size = 'Raise to 3x their bet.';
    } else if (eq >= 38) {
      action = 'Call.';
      size = 'Call this bet. Do not raise.';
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
    streetRaises: 0,
    villainRaises: 0,
    seenThisHand: new Set(),
    vpipThisHand: new Set(),
    pfrThisHand: new Set()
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
    live.seenThisHand = new Set();
    live.vpipThisHand = new Set();
    live.pfrThisHand = new Set();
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

  function noteAction(name, action, text) {
    const key = String(name || '').replace(/\s+/g, ' ').trim();
    if (key.length < 2 || /^(you|yourself|game|the preflop|the flop|the turn|the river)$/i.test(key)) return;
    const p = getProfile(key);
    if (!live.seenThisHand.has(key)) {
      live.seenThisHand.add(key);
      p.hands++;
    }
    live.acted.add(key);
    const pre = live.street === 'preflop';
    if (action === 'raise' || action === 'bet') {
      p.raises++;
      if (pre) {
        if (!live.pfrThisHand.has(key)) { live.pfrThisHand.add(key); p.pfr++; }
        if (!live.vpipThisHand.has(key)) { live.vpipThisHand.add(key); p.vpip++; }
        if (live.streetRaises >= 1) p.threeBets++;
      } else {
        p.postRaises++;
      }
      if (/all-?in/i.test(text || '')) p.allins++;
      live.streetRaises++;
      if (!live.heroName || key !== live.heroName) live.villainRaises++;
    } else if (action === 'call') {
      p.calls++;
      if (pre) {
        if (!live.vpipThisHand.has(key)) { live.vpipThisHand.add(key); p.vpip++; }
        if (live.streetRaises === 0) p.limps++;
      } else p.postCalls++;
    } else if (action === 'fold') {
      p.folds++;
      live.folded.add(key);
    } else if (action === 'check') {
      p.checks++;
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

    const kind = /^folded?$/i.test(text) ? 'fold'
      : /^checked?$/i.test(text) ? 'check'
      : /^call(?:ed|s)?\b/i.test(text) ? 'call'
      : /^(?:bets?|raise[ds]?)\b/i.test(text) ? (/^bets?\b/i.test(text) ? 'bet' : 'raise')
      : null;
    if (kind) noteAction(actor, kind, text);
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
      const nameEl = seat.querySelector('[class^="name___"]') || seat.querySelector('[class*="name___"]');
      const name = txt(nameEl).split('\n')[0].replace(/\s+/g, ' ').trim();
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

    const heroName = heroSeat ? txt(heroSeat.querySelector('[class^="name___"], [class*="name___"]')).split('\n')[0].replace(/\s+/g, ' ').trim() : '';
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
    const unknown = { label: 'No hands yet', short: '?', icon: '?', color: '#94a3b8', read: 'Nothing recorded for this player yet.', exploit: 'Watch the next hand.' };
    if (!p || !p.hands) return unknown;
    const vpip = (p.vpip / p.hands) * 100;
    const pfr = (p.pfr / p.hands) * 100;
    const three = (p.threeBets / p.hands) * 100;
    const limp = (p.limps / p.hands) * 100;
    const agg = p.raises / Math.max(1, p.raises + p.calls);
    const foldRate = p.folds / Math.max(1, p.folds + p.calls + p.raises + p.checks);
    const postAgg = p.postRaises / Math.max(1, p.postRaises + p.postCalls);
    const early = p.hands < 5 ? ' Early sample.' : '';
    const style = (label, short, icon, color, read, exploit) => ({ label, short, icon, color, read: read + early, exploit });
    if (vpip >= 55 && pfr >= 35) return style('Maniac', 'Maniac', 'M', '#fb7185', 'Plays almost everything and raises a lot.', 'Call down with top pair. Let them bluff. Do not fold a good hand.');
    if ((p.allins / p.hands) >= 0.12 && agg >= 0.45) return style('Shove-happy', 'Shove', 'S', '#e11d48', 'Goes all-in much more than a normal player.', 'Call a shove with a real pair or better. Fold draws unless you are getting the right price.');
    if (three >= 8 && pfr >= 18) return style('3-bettor', '3-bet', '3', '#f472b6', 'Reraises preflop a lot.', 'Tighten your calling range. 4-bet or fold. Do not flat them with a weak hand.');
    if (vpip >= 45 && pfr < 16) return style('Fish', 'Fish', 'F', '#f87171', 'Sees too many flops and does not raise.', 'Value-bet big. Do not bluff them.');
    if (limp >= 22 && pfr < 12) return style('Limper', 'Limp', 'L', '#fb923c', 'Limp-calls instead of raising.', 'Raise their limps. They fold too much to a real raise, and call too much when they should not.');
    if (vpip >= 34 && pfr <= 14 && agg < 0.4) return style('Calling station', 'Station', 'C', '#fdba74', 'Calls bets, rarely raises.', 'Never bluff. Bet your good hands for a big size.');
    if (vpip >= 30 && agg < 0.32) return style('Passive gambler', 'Passive', 'P', '#fbbf24', 'In a lot of pots, but they check and call.', 'Bet for value. Give up bluffs.');
    if (vpip <= 14 && pfr <= 11 && postAgg < 0.45) return style('Nit', 'Nit', 'N', '#a78bfa', 'Folds almost everything. A raise from them is a strong hand.', 'Steal their blinds. Fold when they raise unless you can get all-in with a premium.');
    if (vpip <= 20 && agg < 0.34) return style('Rock', 'Rock', 'R', '#c4b5fd', 'Tight and passive. They only continue with something.', 'Bet when they check. Believe them when they raise.');
    if (vpip <= 24 && pfr <= 14 && postAgg >= 0.55) return style('Trappy', 'Trap', 'T', '#818cf8', 'Looks quiet, then raises after the flop.', 'Do not pay off a check-raise without two pair or better.');
    if (vpip >= 28 && pfr >= 18 && agg >= 0.42) return style('Loose-aggressive', 'LAG', 'G', '#f472b6', 'Raises a wide range and keeps betting.', 'Call lighter with a pair. Reraise their light bets with a strong hand.');
    if (vpip <= 27 && vpip >= 15 && pfr >= 12 && agg >= 0.4) return style('Tight-aggressive', 'TAG', 'A', '#34d399', 'Selective, then bets hard.', 'Respect a big raise. Steal only when they have folded.');
    if (postAgg >= 0.62 && vpip >= 20) return style('Bluffer', 'Bluff', 'B', '#38bdf8', 'A lot of their bets after the flop are raises, not calls.', 'Call one more street with a decent pair. Do not fold every time they bet.');
    if (foldRate >= 0.55 && vpip <= 28) return style('Folder', 'Fold', 'D', '#64748b', 'Gives up a lot.', 'Bet small. They fold too often.');
    if (vpip >= 36 && agg >= 0.4) return style('Gambler', 'Gamble', '!', '#f97316', 'Wide and willing to put chips in.', 'Value-bet. Do not get fancy.');
    if (agg >= 0.58) return style('Aggressive', 'Aggro', 'A', '#f43f5e', 'Raises more than they call.', 'Have a hand before you call a second barrel.');
    if (agg <= 0.28) return style('Cautious', 'Careful', 'K', '#60a5fa', 'Checks and calls, rarely raises.', 'Take the pot when they check. Believe a raise.');
    return style('Regular', 'Reg', 'R', '#4ade80', 'No extreme leak yet.', 'Play your cards. No special adjustment.');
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
      position: fixed; z-index: 1000001; width: 250px;
      background: #0f172a; color: #e2e8f0; border: 1px solid #334155; border-radius: 10px;
      box-shadow: 0 10px 28px rgba(0,0,0,.5); font: 13px/1.45 system-ui, sans-serif; padding: 10px 12px;
    }
    #tpt-pop h4 { margin: 0 0 8px; font-size: 14px; }
    #tpt-pop .row { display: flex; justify-content: space-between; gap: 12px; }
    #tpt-pop .k { color: #94a3b8; }
    #tpt-pop .style { font-weight: 700; }
    #tpt-pop .read { color: #cbd5e1; margin: 4px 0; }
    #tpt-pop .exploit { color: #fbbf24; margin: 0 0 8px; }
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
      <div class="style" style="color:${c.color}">${c.label}</div>
      <div class="read">${c.read}</div>
      <div class="exploit">${c.exploit}</div>
      <div class="row"><span class="k">Hands</span><span>${p.hands}</span></div>
      <div class="row"><span class="k">VPIP</span><span>${pct(p.vpip, p.hands)}%</span></div>
      <div class="row"><span class="k">PFR</span><span>${pct(p.pfr, p.hands)}%</span></div>
      <div class="row"><span class="k">3-bet</span><span>${pct(p.threeBets, p.hands)}%</span></div>
      <div class="row"><span class="k">Limps</span><span>${pct(p.limps, p.hands)}%</span></div>
      <div class="row"><span class="k">Aggression</span><span>${pct(p.raises, p.raises + p.calls)}%</span></div>
      <div class="row"><span class="k">All-ins</span><span>${p.allins || 0}</span></div>
      <div class="row"><span class="k">Folds / calls / raises</span><span>${p.folds} / ${p.calls} / ${p.raises}</span></div>`;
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

    if (data.hole.length !== 2) {
      panel.querySelector('#tpt-eqline').textContent = 'Waiting for hole cards';
      panel.querySelector('#tpt-advice').textContent = 'The line shows as soon as both cards are visible.';
      eqBox.textContent = '–';
      eqBox.style.color = '#7dd3fc';
      return;
    }

    const street = data.board.length === 0 ? 'preflop' : data.board.length === 3 ? 'flop' : data.board.length === 4 ? 'turn' : 'river';
    const eq = fastEquity(data.hole, data.board, data.activeCount);
    const cards = data.hole.map(cardToStr).join(' ') + (data.board.length ? ' · ' + data.board.map(cardToStr).join(' ') : ' · preflop');
    panel.querySelector('#tpt-eqline').innerHTML = `${street === 'preflop' ? 'Preflop equity' : 'Equity'} <b>${eq}%</b> vs ${data.activeCount}<div style="font-weight:500;color:#94a3b8;font-size:12.5px">${cards}</div>`;
    eqBox.textContent = eq + '%';
    eqBox.style.color = eq >= 60 ? '#4ade80' : eq >= 40 ? '#7dd3fc' : eq >= 25 ? '#fbbf24' : '#f87171';
    const adv = getAdvice(data.hole, data.board, eq, data.activeCount, currentPreset);
    panel.querySelector('#tpt-advice').innerHTML =
      `<div style="margin-bottom:6px">${adv.have}</div><div style="font-weight:700;color:#e2e8f0;margin-bottom:4px">${adv.action}</div><div class="w">${adv.size}</div>`;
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

  setInterval(tick, 500);
  setTimeout(tick, 400);
})();
