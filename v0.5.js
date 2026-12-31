// ==UserScript==
// @name         Torn Poker Tracker
// @namespace    torn-poker-tracker
// @version      1.14.0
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
  const HOLE_KEY = 'torn_poker_hole_v1';
  const HERO_KEY = 'torn_poker_hero_v1';
  const BB_KEY = 'torn_poker_bb_v1';

  let profiles = {};
  try { profiles = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; }
  catch { profiles = {}; }

  let currentPreset = localStorage.getItem(PRESET_KEY) || 'tight';

  function saveProfiles() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles)); } catch {}
  }

  function normName(name) {
    return String(name || '').replace(/\s+/g, ' ').trim();
  }

  function lookupProfile(name) {
    const key = normName(name);
    if (!key) return null;
    if (profiles[key]) return { name: key, p: profiles[key] };
    const found = Object.keys(profiles).find(k => k.toLowerCase() === key.toLowerCase());
    if (found) return { name: found, p: profiles[found] };
    return null;
  }

  function blankProfile() {
    return {
      hands: 0, vpip: 0, pfr: 0, raises: 0, calls: 0, folds: 0, checks: 0,
      threeBets: 0, limps: 0, postRaises: 0, postCalls: 0, postFolds: 0, allins: 0
    };
  }
  function getProfile(name) {
    const key = normName(name);
    if (!key) return null;
    const hit = lookupProfile(key);
    if (hit) {
      const p = hit.p;
      ['threeBets', 'limps', 'postRaises', 'postCalls', 'postFolds', 'allins'].forEach(k => { if (p[k] == null) p[k] = 0; });
      return p;
    }
    profiles[key] = blankProfile();
    return profiles[key];
  }

  let lastEqKey = '';
  let lastEq = null;

  function fastEquity(hole, board, numOpponents) {
    if (!hole || hole.length !== 2) return null;
    const n = Math.max(1, Math.min(8, numOpponents || 1));
    const key = hole.join('.') + '|' + board.join('.') + '|' + n;
    if (key === lastEqKey && lastEq != null) return lastEq;
    const used = new Set([...hole, ...board]);
    const deck = [];
    for (let i = 0; i < 52; i++) if (!used.has(i)) deck.push(i);
    const trials = 120;
    let wins = 0;
    let ties = 0;
    let done = 0;
    for (let t = 0; t < trials; t++) {
      for (let i = deck.length - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
      }
      let idx = 0;
      const runout = board.slice();
      while (runout.length < 5 && idx < deck.length) runout.push(deck[idx++]);
      if (runout.length < 5) break;
      const heroScore = bestHand(hole, runout);
      let beat = false;
      let tie = false;
      let ran = true;
      for (let o = 0; o < n; o++) {
        if (idx + 1 >= deck.length) { ran = false; break; }
        const oppScore = bestHand([deck[idx++], deck[idx++]], runout);
        if (oppScore > heroScore) { beat = true; break; }
        if (oppScore === heroScore) tie = true;
      }
      if (!ran) continue;
      done++;
      if (!beat && !tie) wins++;
      else if (!beat && tie) ties++;
    }
    const eq = done ? Math.round((wins + ties * 0.5) / done * 100) : lastEq;
    lastEqKey = key;
    lastEq = eq;
    return eq;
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
      if (unique[0] === 14 && unique[1] === 5 && unique[2] === 4 && unique[3] === 3 && unique[4] === 2) {
        isStraight = true;
        ranks[0] = 5;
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

  function readTexture(hole, board) {
    const boardRanks = board.map(rankOf);
    const counts = {};
    boardRanks.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
    const paired = Object.values(counts).some(n => n >= 2);
    const doublePaired = Object.values(counts).filter(n => n >= 2).length >= 2 || Object.values(counts).some(n => n >= 3);
    const bSuits = {};
    board.forEach(c => { const s = suitOf(c); bSuits[s] = (bSuits[s] || 0) + 1; });
    const hSuits = {};
    hole.forEach(c => { const s = suitOf(c); hSuits[s] = (hSuits[s] || 0) + 1; });
    let flushDraw = false;
    let madeFlush = false;
    let nutFlush = false;
    Object.keys(bSuits).forEach(s => {
      const tot = bSuits[s] + (hSuits[s] || 0);
      if ((hSuits[s] || 0) && tot >= 5) {
        madeFlush = true;
        if (hole.some(c => suitOf(c) === +s && rankOf(c) === 14)) nutFlush = true;
      } else if ((hSuits[s] || 0) && tot === 4 && board.length < 5) flushDraw = true;
    });
    const fourFlush = Object.values(bSuits).some(n => n >= 4);
    const boardFlushDraw = !madeFlush && board.length < 5 && Object.values(bSuits).some(n => n >= 3);
    const vals = new Set([...hole, ...board].map(rankOf));
    const hvals = new Set(hole.map(rankOf));
    if (vals.has(14)) vals.add(1);
    if (hvals.has(14)) hvals.add(1);
    let madeStraight = false;
    let oesd = false;
    let gutshot = false;
    for (let start = 1; start <= 10; start++) {
      let have = 0;
      let used = 0;
      const miss = [];
      for (let v = start; v < start + 5; v++) {
        if (vals.has(v)) { have++; if (hvals.has(v)) used++; }
        else miss.push(v);
      }
      if (have === 5 && used) madeStraight = true;
      else if (board.length < 5 && have === 4 && used && miss.length === 1) {
        const m = miss[0];
        if (m === start || m === start + 4) oesd = true;
        else gutshot = true;
      }
    }
    const span = [...new Set(boardRanks)].sort((a, b) => a - b);
    if (span.includes(14)) span.unshift(1);
    let straightThreat = false;
    for (let i = 0; i < span.length; i++) {
      let n = 0;
      for (let j = i; j < span.length && span[j] - span[i] <= 4; j++) n++;
      if (n >= 3) straightThreat = true;
    }
    return { paired, doublePaired, flushDraw, madeFlush, nutFlush, fourFlush, boardFlushDraw, madeStraight, oesd, gutshot, straightThreat };
  }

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
    const tex = readTexture(hole, board);
    let made = 'high card';
    if (score >= 8e12) made = 'a straight flush';
    else if (score >= 7e12) made = 'quads';
    else if (score >= 6e12) made = 'a full house';
    else if (score >= 5e12) made = tex.nutFlush ? 'the nut flush' : 'a flush';
    else if (score >= 4e12) made = 'a straight';
    else if (score >= 3e12) made = 'trips';
    else if (score >= 2e12) made = tex.paired ? 'two pair on a paired board' : 'two pair';
    else if (score >= 1e12) {
      const boardRanks = board.map(rankOf);
      const top = Math.max(...boardRanks);
      const holeRanks = [rankOf(hole[0]), rankOf(hole[1])];
      const paired = holeRanks.filter(r => boardRanks.includes(r));
      const kickers = holeRanks.filter(r => !boardRanks.includes(r));
      if (pocket && hi > top) made = `an overpair (${rankChar(hi)}${rankChar(hi)})`;
      else if (pocket && boardRanks.includes(hi)) made = `a set of ${rankChar(hi)}s`;
      else if (pocket) made = `a pair of ${rankChar(hi)}s`;
      else if (paired.length === 1) {
        const pairRank = paired[0];
        const kicker = kickers[0];
        const order = [...new Set(boardRanks)].sort((x, y) => y - x);
        const place = order.indexOf(pairRank);
        const which = place === 0 ? 'top pair' : place === 1 ? 'second pair' : 'a low pair';
        made = `${which}, ${rankChar(kicker)} kicker`;
      } else made = 'a pair';
    }
    const notes = [];
    if (tex.flushDraw && score < 5e12) notes.push('you also have a flush draw');
    if (tex.oesd && score < 4e12) notes.push('you also have an open-ended straight draw');
    else if (tex.gutshot && score < 4e12) notes.push('you also have a gutshot');
    if (score >= 2e12 && score < 3e12 && tex.paired) notes.push('one card of the board pair makes trips and beats this two pair');
    else if (tex.doublePaired) notes.push('the board is double paired, so only a full house or better is strong');
    else if (tex.paired && score < 6e12) notes.push('the board is paired');
    if (!tex.madeFlush && tex.fourFlush) notes.push('a flush is already possible');
    else if (!tex.madeFlush && tex.boardFlushDraw && !tex.flushDraw) notes.push('a flush draw is out');
    if (!tex.madeStraight && tex.straightThreat && !tex.oesd && !tex.gutshot) notes.push('a straight draw is out');
    const extra = notes.length ? '. ' + notes[0][0].toUpperCase() + notes[0].slice(1) + (notes.length > 1 ? '. ' + notes.slice(1).join('. ') : '') : '';
    return `You have ${made}${extra}. Cards: ${a} ${b}.`;
  }

  function handTier(hole) {
    const hi = Math.max(rankOf(hole[0]), rankOf(hole[1]));
    const lo = Math.min(rankOf(hole[0]), rankOf(hole[1]));
    const pocket = rankOf(hole[0]) === rankOf(hole[1]);
    const suited = suitOf(hole[0]) === suitOf(hole[1]);
    if (pocket && hi >= 13) return 'aa';
    if (pocket && hi === 12) return 'qq';
    if (hi === 14 && lo === 13) return suited ? 'aks' : 'ako';
    if (pocket && hi >= 10) return 'jj';
    if (hi === 14 && lo === 12) return suited ? 'aqs' : 'aqo';
    if (pocket && hi >= 7) return 'mid';
    if (pocket) return 'small';
    if (suited && hi === 14) return 'ax';
    if (suited && hi - lo <= 2 && hi >= 8) return 'spec';
    if (hi >= 11 && lo >= 10) return suited ? 'spec' : 'broad';
    return 'trash';
  }

  function getAdvice(hole, board, equity, activeCount, preset, mood) {
    const street = board.length === 0 ? 'preflop' : board.length === 3 ? 'flop' : board.length === 4 ? 'turn' : 'river';
    const loose = preset === 'loose';
    const raises = live.villainRaises || 0;
    const have = describeHolding(hole, board);
    const multi = activeCount >= 2;
    const tier = handTier(hole);
    const fishy = !!(mood && mood.fish && !mood.tight);
    const nitty = !!(mood && mood.tight && !mood.fish);
    let action = 'Check.';
    let size = '';
    let pick = '';

    if (street === 'preflop') {
      if (raises === 0) {
        if (tier === 'aa') { action = 'Raise, and get the stack in if they come back.'; size = 'Open to 3 BB. AA and KK are all-in hands.'; pick = '3bb'; }
        else if (tier === 'qq' || tier === 'aks') { action = 'Raise. Call a shove unless the player is a nit.'; size = 'Open to 2.5 BB.'; pick = '2.5bb'; }
        else if (tier === 'ako' || tier === 'jj') { action = 'Raise.'; size = 'Open to 2.5 BB. Call a raise. Fold to a 3-bet. A pair below queens is not a shove.'; pick = '2.5bb'; }
        else if (tier === 'aqs') { action = 'Raise.'; size = 'Open to 2.5 BB. Call a 3-bet, do not start with a shove.'; pick = '2.5bb'; }
        else if (tier === 'aqo' || tier === 'mid' || tier === 'ax' || tier === 'spec') { action = 'Raise small.'; size = 'Open to 2 BB. Fold if a nit 3-bets.'; pick = '2bb'; }
        else if (tier === 'broad') { action = loose ? 'Raise small.' : 'Raise on the button only. Otherwise fold.'; size = '2 BB. Not a stack-off hand yet.'; pick = '2bb'; }
        else if (tier === 'small') { action = loose || fishy ? 'Raise small and see a flop.' : 'Fold early. On the button, 2 BB.'; size = '2 BB at most. You want a set, not a preflop all-in.'; pick = '2bb'; }
        else { action = 'Fold.'; size = 'No raise. Wait for a hand you can stack off with.'; }
      } else if (raises === 1) {
        if (tier === 'aa') { action = '3-bet. Shove if they 4-bet.'; size = '3-bet to 10 BB. Do not flat AA.'; pick = '10bb'; }
        else if (tier === 'qq') { action = nitty ? 'Call. A nit is not bluffing this.' : '3-bet. Call the shove.'; size = nitty ? 'Just call the nit.' : '3-bet to 8 BB and get it in against anyone else.'; pick = nitty ? '' : '8bb'; }
        else if (tier === 'aks') { action = '3-bet and call a shove.'; size = '3-bet to 8 BB. AK suited has the equity to stack off.'; pick = '8bb'; }
        else if (tier === 'ako') { action = 'Call the raise.'; size = 'Call one raise. Fold if someone 3-bets. Offsuit ace-king is not an all-in.'; }
        else if (tier === 'jj') { action = 'Call the raise.'; size = 'Call. Fold to a 3-bet. Jacks are not an all-in.'; }
        else if (tier === 'aqs' || tier === 'mid') { action = 'Call.'; size = 'Call. A 3-bet here is too much unless they fold everything.'; }
        else if ((loose || fishy) && (tier === 'aqo' || tier === 'ax' || tier === 'spec' || tier === 'small')) { action = 'Call one raise.'; size = 'Call. Do not reraise.'; }
        else { action = 'Fold to the raise.'; size = 'Not an all-in hand against this open.'; }
      } else if (tier === 'aa') { action = 'All-in.'; size = 'Shove. Kings and aces do not flat a 3-bet.'; pick = 'allin'; }
      else if (tier === 'qq' || tier === 'aks') { action = nitty ? 'Call. A nit is not bluffing a 3-bet.' : '4-bet to 10 BB. Call if they shove and they are loose.'; size = 'Queens and suited ace-king can 4-bet. They are not a blind shove into a nit.'; pick = nitty ? '' : '10bb'; }
      else if (tier === 'ako' || tier === 'jj') { action = 'Fold to the 3-bet.'; size = 'Jacks or ace-king offsuit already called one raise. A reraise is not an all-in.'; }
      else { action = 'Fold to the 3-bet.'; size = 'Save the stack.'; }
      if (multi && /All-in|3-bet/.test(action) && tier !== 'aa' && tier !== 'qq' && tier !== 'aks') {
        action = 'Call or fold. Do not shove into several players.';
        size = 'Multiway all-ins need a bigger hand.';
        pick = '';
      }
      return { have, action, size, pick };
    }

    const score = bestHand(hole, board);
    const tex = readTexture(hole, board);
    const boat = score >= 6e12;
    const twoPair = score >= 2e12 && score < 3e12;
    const trips = score >= 3e12 && score < 4e12;
    const pair = score >= 1e12 && score < 2e12;
    const wet = tex.boardFlushDraw || tex.fourFlush || tex.straightThreat;
    const vulnerableTwo = twoPair && (tex.paired || tex.doublePaired);
    const combo = tex.flushDraw && tex.oesd;
    const boardRanks = board.map(rankOf);
    const top = Math.max(...boardRanks);
    const holeRanks = hole.map(rankOf);
    const overpair = holeRanks[0] === holeRanks[1] && holeRanks[0] > top;
    const topPair = pair && holeRanks.includes(top);

    if (boat || (tex.nutFlush && score >= 5e12)) {
      action = raises ? 'All-in.' : 'Bet 150% of the pot.';
      size = 'This is the hand you wait for. If they put money in, the rest of the stack goes in.';
      pick = raises ? 'allin' : '150';
    } else if (vulnerableTwo) {
      action = raises ? 'Call a small bet. Fold to an all-in.' : 'Bet one-third of the pot.';
      size = 'The board is paired. One card of that rank makes trips and beats your two pair. Do not shove.';
      pick = raises ? '' : '33';
    } else if (trips && !tex.doublePaired && !tex.fourFlush) {
      action = raises ? 'All-in.' : 'Bet the pot. Shove if they raise.';
      size = 'A set is an all-in hand. The only reason to slow down is a four-flush or a double-paired board.';
      pick = raises ? 'allin' : 'pot';
    } else if (twoPair && !tex.fourFlush) {
      action = raises ? (wet && nitty ? 'Call. Do not shove into a nit on a drawy board.' : 'All-in.') : 'Bet the pot.';
      size = wet
        ? 'Two pair on an unpaired board. Get it in against one loose player. A completed flush is the hand that slows you down.'
        : 'Two pair, board not paired. This is a stack-off if they bet.';
      pick = (raises && wet && nitty) ? '' : (raises ? 'allin' : 'pot');
    } else if (score >= 5e12) {
      action = raises ? 'Call. Raise to pot only if they are loose. Do not shove.' : 'Bet two-thirds of the pot.';
      size = 'A flush that is not the nuts. You can bet and call. An all-in is for the nut flush.';
      pick = raises ? '' : '66';
    } else if (score >= 4e12 && !tex.fourFlush && !tex.paired) {
      action = raises ? 'Raise to the size of the pot. Call a shove from one player.' : 'Bet the pot.';
      size = 'Made straight, board still clean. Build the pot. You do not need to open with a shove.';
      pick = 'pot';
    } else if (score >= 4e12) {
      action = raises ? 'Call. Do not shove.' : 'Bet two-thirds of the pot.';
      size = tex.fourFlush ? 'A flush is possible. Your straight is a call, not an all-in.' : 'The board paired. A full house beats this straight.';
      pick = raises ? '' : '66';
    } else if (combo) {
      action = raises ? 'Raise to pot if one player is in. Otherwise call. Never shove a draw.' : 'Bet two-thirds of the pot.';
      size = 'Flush draw plus an open-ended straight. That is a bet or a raise, not an all-in.';
      pick = raises && !multi ? 'pot' : '66';
    } else if (tex.flushDraw || tex.oesd) {
      action = raises ? 'Call a half-pot bet or smaller. Fold to a shove.' : 'Bet half the pot.';
      size = tex.flushDraw ? 'Flush draw. Take a card. A pair or a draw is not a stack-off.' : 'Open-ended straight draw. Call a small bet. Do not move all-in.';
      pick = raises ? '' : '50';
    } else if (overpair && !tex.paired && !wet) {
      action = raises >= 2 ? 'Fold. An overpair is not an all-in once they raise.' : (raises ? 'Call one bet.' : 'Bet two-thirds of the pot.');
      size = 'Overpair on a dry board. Bet it, call once, and get away if they raise. One pair does not get the stack.';
      pick = raises ? '' : '66';
    } else if (topPair && !tex.paired && !wet) {
      action = raises ? 'Call one bet. Fold if they raise.' : 'Bet half the pot.';
      size = 'Top pair. Value-bet small and call one street. Never all-in with only a pair.';
      pick = raises ? '' : '50';
    } else if (pair && !tex.paired && !wet) {
      action = raises ? 'Call one bet. Fold to a raise.' : 'Bet half the pot.';
      size = 'Second pair or a weak pair. Bet small. This is not a shove.';
      pick = raises ? '' : '50';
    } else if (pair) {
      action = raises ? 'Fold to a real bet.' : 'Check, or bet one-third.';
      size = tex.paired ? 'The board is paired. One pair loses to a single trip. Do not pile chips in.' : 'A draw is out. Check one pair and let them bluff once.';
      pick = raises ? '' : '33';
    } else if (tex.gutshot && !raises) {
      action = 'Check.';
      size = 'A gutshot is not a bet and not an all-in.';
    } else if (!raises && loose) {
      action = 'Bet one-third.';
      size = 'Small stab. Give up if they call or raise.';
      pick = '33';
    } else {
      action = raises ? 'Fold.' : 'Check.';
      size = raises ? 'No pair, no draw, no all-in.' : 'Nothing to bet.';
    }
    if (multi && pick === 'allin' && score < 3e12) {
      action = 'Call or bet smaller. Do not shove multiway.';
      size = 'Several players are still in. Sets and better can still go all-in. This hand should not.';
      pick = score >= 2e12 ? '66' : '50';
    }
    return { have, action, size, pick };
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
    if (!root || root.nodeType !== 1) return [];
    const cards = [];
    root.querySelectorAll('[class]').forEach(el => {
      if (el.closest('[class*="chatBox"], [class*="chat__"], [class*="chatPanel"], [class*="chatList"], [id*="chat"]')) return;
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
    pfrThisHand: new Set(),
    heroName: '',
    bb: 0,
    actions: []
  };
  try { live.heroName = localStorage.getItem(HERO_KEY) || ''; } catch {}
  try { live.bb = parseInt(sessionStorage.getItem(BB_KEY) || '0', 10) || 0; } catch {}
  const seenMessages = new WeakSet();
  const seenMessageKeys = new Set();

  function messageKey(node) {
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!text) return '';
    let ordinal = 0;
    let sib = node.previousElementSibling;
    while (sib) {
      if ((sib.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180) === text) ordinal++;
      sib = sib.previousElementSibling;
    }
    return ordinal + '|' + text;
  }

  function isLogMessage(node) {
    const cls = typeof node.className === 'string' ? node.className : '';
    if (cls.split(/\s+/).some(c => c.startsWith('message___'))) return true;
    return !!node.querySelector?.('i[class*="logIcon___"]');
  }

  function readSavedHole() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(HOLE_KEY) || 'null');
      if (saved && Array.isArray(saved.hole) && saved.hole.length === 2) return saved;
    } catch {}
    return null;
  }

  function saveHole() {
    try {
      sessionStorage.setItem(HOLE_KEY, JSON.stringify({ hand: live.handKey || '', hole: heldHole }));
    } catch {}
  }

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
    live.actions = [];
    const saved = readSavedHole();
    heldHole = (saved && saved.hand === (key || '') && saved.hole.length === 2) ? saved.hole.slice() : [];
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

  function rememberHero(name) {
    const key = normName(name);
    if (!key || key.length < 2 || /^(you|yourself|game)$/i.test(key)) return '';
    live.heroName = key;
    try { localStorage.setItem(HERO_KEY, key); } catch {}
    return key;
  }

  function heroNameFromSeat(seat) {
    if (!seat) return '';
    const ps = [...seat.querySelectorAll('[class^="details___"] p, [class*="details___"] p')];
    for (const p of ps) {
      const t = normName(p.textContent);
      if (t && t.length >= 2 && !/^\$/.test(t) && !/^(fold|call|raise|check|bet|all)/i.test(t)) return t;
    }
    return seatNameOf(seat);
  }

  function canonicalActor(name) {
    let key = normName(name);
    if (!key) return '';
    if (/^(you|yourself)$/i.test(key)) key = live.heroName || key;
    if (/^(you|yourself|game|the preflop|the flop|the turn|the river)$/i.test(key)) return '';
    const seat = heroSeatEl();
    const fromSeat = heroNameFromSeat(seat);
    if (fromSeat && fromSeat.toLowerCase() === key.toLowerCase()) return rememberHero(fromSeat);
    if (live.heroName && live.heroName.toLowerCase() === key.toLowerCase()) return rememberHero(live.heroName);
    return key;
  }

  function rememberBB(text) {
    if (!/big blind/i.test(text || '')) return;
    const dollar = String(text).match(/\$([\d,]+)/);
    if (!dollar) return;
    const n = parseInt(dollar[1].replace(/,/g, ''), 10);
    if (n >= 10) {
      live.bb = n;
      try { sessionStorage.setItem(BB_KEY, String(n)); } catch {}
    }
  }

  function actionAmount(text) {
    const raw = String(text || '');
    const toDollar = raw.match(/\bto\s+\$([\d,]+)/i);
    if (toDollar) return parseInt(toDollar[1].replace(/,/g, ''), 10);
    const dollar = raw.match(/\$([\d,]+)/);
    if (dollar) return parseInt(dollar[1].replace(/,/g, ''), 10);
    const toBB = raw.match(/\bto\s+([\d.]+)\s*BB/i);
    if (toBB) return Math.round(parseFloat(toBB[1]) * (cashBB() || 1));
    const bb = raw.match(/([\d.]+)\s*BB/i);
    if (bb) return Math.round(parseFloat(bb[1]) * (cashBB() || 1));
    return 0;
  }

  function noteAction(name, action, text) {
    const key = canonicalActor(name);
    if (!key) return;
    const p = getProfile(key);
    const id = key.toLowerCase();
    if (!live.seenThisHand.has(id)) {
      live.seenThisHand.add(id);
      p.hands++;
    }
    live.acted.add(id);
    const pre = live.street === 'preflop';
    const potNow = readPot().n || 0;
    const amt = actionAmount(text);
    const bb = cashBB();
    const frac = potNow > 0 && amt > 0 ? amt / potNow : 0;
    live.actions.push({ who: id, kind: action, street: live.street, amt, frac });
    if (action === 'raise' || action === 'bet') {
      p.raises++;
      if (pre) {
        if (!live.pfrThisHand.has(id)) { live.pfrThisHand.add(id); p.pfr++; }
        if (!live.vpipThisHand.has(id)) { live.vpipThisHand.add(id); p.vpip++; }
        if (live.streetRaises >= 1) p.threeBets++;
      } else {
        p.postRaises++;
      }
      if (/all-?in/i.test(text || '')) p.allins++;
      live.streetRaises++;
      if (!live.heroName || id !== live.heroName.toLowerCase()) live.villainRaises++;
    } else if (action === 'call') {
      p.calls++;
      if (pre) {
        if (!live.vpipThisHand.has(id)) { live.vpipThisHand.add(id); p.vpip++; }
        if (live.streetRaises === 0) p.limps++;
      } else p.postCalls++;
    } else if (action === 'fold') {
      p.folds++;
      if (!pre) p.postFolds++;
      live.folded.add(id);
    } else if (action === 'check') {
      p.checks++;
    }
    if (bb && amt) live.actions[live.actions.length - 1].bb = Math.round((amt / bb) * 10) / 10;
    saveProfiles();
  }

  function ingestMessage(node) {
    if (!node || node.nodeType !== 1 || !isLogMessage(node) || seenMessages.has(node)) return;
    const mkey = messageKey(node);
    if (mkey && seenMessageKeys.has(mkey)) { seenMessages.add(node); return; }
    seenMessages.add(node);
    if (mkey) seenMessageKeys.add(mkey);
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

    if (/posted big blind/i.test(text)) {
      rememberBB(text);
      canonicalActor(actor);
      return;
    }
    if (/posted small blind/i.test(text)) {
      canonicalActor(actor);
      return;
    }

    const kind = /^fold/i.test(text) ? 'fold'
      : /^check/i.test(text) ? 'check'
      : /^call/i.test(text) ? 'call'
      : /^bet/i.test(text) ? 'bet'
      : /^raise/i.test(text) ? 'raise'
      : null;
    if (kind) noteAction(actor, kind, text);
  }

  function scanLog() {
    document.querySelectorAll('[class*="message___"], i[class*="logIcon___"]').forEach(node => {
      ingestMessage(node.matches?.('i') ? node.parentElement : node);
    });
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

  function seatNameOf(seat) {
    if (!seat) return '';
    const nameEl = seat.querySelector('[class^="name___"]') || seat.querySelector('[class*="name___"]');
    let name = '';
    if (nameEl) {
      const clone = nameEl.cloneNode(true);
      clone.querySelectorAll('.tpt-badge').forEach(b => b.remove());
      name = normName(clone.textContent);
    }
    if (!name || name.length < 2) {
      const ps = [...seat.querySelectorAll('[class^="details___"] p, [class*="details___"] p')];
      for (const p of ps) {
        const t = normName(p.textContent);
        if (t && t.length >= 2 && !/^\$/.test(t)) { name = t; break; }
      }
    }
    if (name) seat.dataset.tptName = name;
    return name || '';
  }

  function seatNodes() {
    const seen = new Set();
    const out = [];
    document.querySelectorAll('[id^="player-"]').forEach(seat => {
      if (seen.has(seat)) return;
      const name = seatNameOf(seat);
      const nameEl = seat.querySelector('[class^="name___"]') || seat.querySelector('[class*="name___"]');
      if (!name || !nameEl) return;
      seen.add(seat);
      out.push({ seat, nameEl, name });
    });
    return out;
  }

  function heroSeatEl() {
    let found = null;
    document.querySelectorAll('[id^="player-"]').forEach(seat => {
      if (found) return;
      const cls = typeof seat.className === 'string' ? seat.className : '';
      if (/(^|\s)(self___|playerMe)/.test(cls)) found = seat;
    });
    return found;
  }

  function isHeroSeat(seat) {
    if (!seat || !seat.id || seat.id.indexOf('player-') !== 0) return false;
    const cls = typeof seat.className === 'string' ? seat.className : '';
    return /(^|\s)(self___|playerMe)/.test(cls);
  }

  const CARD_SEL = '[role="img"], [class*="card"], [class*="front"] > div, [data-card]';

  function readTable() {
    const heroSeat = heroSeatEl();
    let hole = cardsFromClassList(heroSeat);
    if (hole.length < 2 && heroSeat) hole = readCards(heroSeat, CARD_SEL);
    const boardPreview = live.board.slice();
    hole = hole.filter(c => !boardPreview.includes(c)).slice(-2);

    let board = live.board.slice();
    if (board.length < 3) {
      const boardRoot = document.querySelector('[class*="communityCards"], [class*="boardCards"], [class*="tableCards"]');
      const fromDom = cardsFromClassList(boardRoot);
      if (fromDom.length > board.length) board = fromDom.slice(0, 5);
    }

    const heroName = seatNameOf(heroSeat);
    if (heroName) live.heroName = heroName;
    const players = [];
    seatNodes().forEach(({ seat, name }) => {
      if (isHeroSeat(seat) || (heroName && name.toLowerCase() === heroName.toLowerCase())) return;
      const stateEl = seat.querySelector('[class^="state___"], [class*="state___"]');
      const state = txt(stateEl);
      const folded = live.folded.has(name.toLowerCase())
        || /fold|sit(?:ting)?\s*out|away|empty|bust/i.test(state)
        || [...seat.classList].some(c => /sitOut|sittingOut|folded/i.test(c));
      players.push({ name, isActive: !folded, seat });
    });
    const activeCount = Math.max(1, players.filter(p => p.isActive).length);
    return { hole, board, players, activeCount, street: live.street };
  }

  function classify(p) {
    const blank = { label: 'Unknown', short: '?', icon: '?', color: '#94a3b8', read: 'No hands recorded yet.', exploit: 'It starts recording the next action in the log.' };
    if (!p || !p.hands) return blank;
    const n = p.hands;
    const vpip = p.vpip / n;
    const pfr = p.pfr / n;
    const postAgg = p.postRaises || 0;
    const postTotal = postAgg + (p.postCalls || 0) + (p.postFolds || 0);
    const afq = postTotal ? postAgg / postTotal : 0.3;
    const afqReliable = postTotal >= 5;
    const profiles = {
      MANIAC:          { vpip: 0.72, pfr: 0.55, afq: 0.62 },
      LAG:             { vpip: 0.50, pfr: 0.32, afq: 0.50 },
      TAG:             { vpip: 0.24, pfr: 0.20, afq: 0.44 },
      FISH:            { vpip: 0.65, pfr: 0.06, afq: 0.10 },
      CALLING_STATION: { vpip: 0.55, pfr: 0.07, afq: 0.14 },
      ROCK:            { vpip: 0.07, pfr: 0.04, afq: 0.25 },
      NIT:             { vpip: 0.13, pfr: 0.06, afq: 0.26 },
      TIGHT_PASSIVE:   { vpip: 0.20, pfr: 0.05, afq: 0.18 },
      LOOSE_PASSIVE:   { vpip: 0.47, pfr: 0.10, afq: 0.19 }
    };
    const meta = {
      MANIAC:          ['Maniac', 'Maniac', 'M', '#ff6b6b', 'Plays almost every hand and keeps raising.', 'Call with a pair. Let them bluff off the stack.'],
      LAG:             ['Loose-aggressive', 'LAG', 'L', '#ffaa55', 'Wide preflop and bets a lot after the flop.', 'Call lighter. Reraise when you actually have it.'],
      TAG:             ['Tight-aggressive', 'TAG', 'T', '#55e87a', 'Selective, then bets hard.', 'Respect a big raise. Do not bluff them often.'],
      FISH:            ['Fish', 'Fish', 'F', '#ff9944', 'Too many hands, almost never raises.', 'Value-bet big. Do not bluff.'],
      CALLING_STATION: ['Calling station', 'Station', 'C', '#5db8f5', 'Calls down, rarely raises.', 'Never bluff. Bet good hands for size.'],
      ROCK:            ['Rock', 'Rock', 'R', '#8899aa', 'Only premiums. Even tighter than a nit.', 'Steal the blinds. Fold when they raise.'],
      NIT:             ['Nit', 'Nit', 'N', '#4de3c4', 'Folds almost everything.', 'A raise from them is a real hand.'],
      TIGHT_PASSIVE:   ['Cautious', 'Cautious', 'K', '#e0e8ea', 'Few hands, and they check-call.', 'Bet when they check. Believe a raise.'],
      LOOSE_PASSIVE:   ['Passive gambler', 'Passive', 'P', '#d97ff0', 'Many hands, but they just call.', 'Value-bet. Give up the bluffs.']
    };
    const close = (val, tgt, spread) => Math.max(0, 1 - Math.abs(val - tgt) / spread);
    let best = 'NIT';
    let bestScore = -1;
    let second = -1;
    Object.keys(profiles).forEach(k => {
      const pr = profiles[k];
      const s = (close(vpip, pr.vpip, 0.25) * 2 + close(pfr, pr.pfr, 0.18) * 2 + (afqReliable ? close(afq, pr.afq, 0.25) : 0.5)) / 5;
      if (s > bestScore) { second = bestScore; bestScore = s; best = k; }
      else if (s > second) second = s;
    });
    const margin = bestScore - second;
    const early = n < 5;
    if (early) {
      const m = meta[best];
      return { label: m[0], short: m[1], icon: m[2], color: m[3], read: `${n} hand${n === 1 ? '' : 's'} so far. Looks like ${m[0].toLowerCase()}.`, exploit: m[5] };
    }
    if (margin < 0.05) {
      return { label: 'Unpredictable', short: 'Mixed', icon: '?', color: '#f0d060', read: 'No single style is clear yet.', exploit: 'Play your cards. Do not make a big adjustment.' };
    }
    const m = meta[best];
    const vpipPct = Math.round(vpip * 100);
    const pfrPct = Math.round(pfr * 100);
    return { label: m[0], short: m[1], icon: m[2], color: m[3], read: `${m[4]} VPIP ${vpipPct}%, PFR ${pfrPct}%.`, exploit: m[5] };
  }

  function pct(n, d) { return d ? (n / d * 100).toFixed(0) : '–'; }

  const CSS = `
    #tpt-eq {
      position: fixed; top: 10px; left: 10px; z-index: 1000000;
      background: rgba(15,23,42,.92); color: #7dd3fc;
      font: 700 18px/1 system-ui, sans-serif;
      padding: 7px 12px; border-radius: 8px; border: 1px solid #334155;
      min-width: 58px; text-align: center; pointer-events: none;
      transition: color .2s ease, transform .2s ease;
    }
    #tpt-eq.tpt-pop { animation: tpt-pop .28s ease; }
    @keyframes tpt-pop { 40% { transform: scale(1.08); } 100% { transform: none; } }
    #tpt-panel {
      position: fixed; top: 88px; right: 14px; width: 336px; z-index: 999990;
      background: #12161d; color: #e2e8f0; border: 1px solid #2a3544; border-radius: 12px;
      font: 13.5px/1.4 system-ui, sans-serif; box-shadow: 0 16px 40px rgba(0,0,0,.5); user-select: none;
      animation: tpt-in .32s ease;
    }
    @keyframes tpt-in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
    #tpt-head { display: flex; justify-content: space-between; align-items: center;
      padding: 10px 12px; background: #1b222c; border-radius: 12px 12px 0 0; cursor: grab; font-weight: 650; letter-spacing: .01em; }
    #tpt-body { padding: 12px; }
    #tpt-body.off { display: none; }
    #tpt-tabs { display: flex; gap: 6px; margin-bottom: 10px; }
    #tpt-tabs button {
      flex: 1; padding: 6px 0; border-radius: 6px; border: 1px solid #475569;
      background: #1e293b; color: #94a3b8; cursor: pointer; font-weight: 650;
      transition: background .16s ease, color .16s ease, transform .12s ease;
    }
    #tpt-tabs button:hover { transform: translateY(-1px); }
    #tpt-tabs button.on { background: #334155; color: #fff; border-color: #64748b; }
    #tpt-you .row, #tpt-odds .row { display: flex; justify-content: space-between; gap: 8px; padding: 1px 0; }
    #tpt-odds .card, #tpt-you .card {
      background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 8px 10px; margin-bottom: 8px;
    }
    #tpt-odds .lbl, #tpt-you .lbl {
      font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: #64748b; font-weight: 700; margin-bottom: 4px;
    }
    #tpt-odds .who { margin-top: 6px; padding-top: 6px; border-top: 1px solid #1e293b; }
    #tpt-odds .bar { height: 4px; border-radius: 99px; background: #1e293b; overflow: hidden; margin: 3px 0 6px; }
    #tpt-odds .bar i { display: block; height: 100%; background: #38bdf8; border-radius: 99px; }
    #tpt-odds .sub, #tpt-you .sub { color: #94a3b8; font-size: 12px; }
    #tpt-you .read, #tpt-you li { color: #cbd5e1; }
    #tpt-you ul { margin: 4px 0 0; padding-left: 16px; }
    #tpt-you .k, #tpt-odds .k { color: #94a3b8; }
    .tpt-pre {
      flex: 1; padding: 6px 0; border-radius: 6px; border: 1px solid #475569;
      background: #1e293b; color: #94a3b8; cursor: pointer; font-weight: 650;
      transition: background .16s ease, color .16s ease, transform .12s ease;
    }
    .tpt-pre:hover { transform: translateY(-1px); }
    .tpt-pre.on { background: #0ea5e9; color: #fff; border-color: #0ea5e9; }
    #tpt-eqline { font-weight: 650; color: #7dd3fc; margin-bottom: 8px; }
    #tpt-advice { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 10px; margin-bottom: 8px; transition: border-color .25s ease; }
    #tpt-advice.tpt-flash { animation: tpt-flash .5s ease; }
    @keyframes tpt-flash { from { border-color: #38bdf8; } to { border-color: #1e293b; } }
    #tpt-advice ol { margin: 6px 0 8px; padding-left: 18px; }
    #tpt-advice .w { color: #fbbf24; font-size: 12.5px; }
    #tpt-best { margin-top: 8px; background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; }
    #tpt-best b { display: block; margin-bottom: 4px; }
    #tpt-best .row { display: flex; justify-content: space-between; gap: 8px; }
    #tpt-best .sub { color: #94a3b8; }
    #tpt-best .best-item { margin-bottom: 8px; }
    #tpt-best .best-item:last-child { margin-bottom: 0; }
    #tpt-best .tip { color: #fbbf24; font-size: 11.5px; margin-top: 2px; line-height: 1.35; }
    #tpt-foot { display: flex; justify-content: space-between; align-items: center; color: #64748b; font-size: 11.5px; }
    #tpt-foot button, #tpt-head button {
      background: #334155; color: #cbd5e1; border: 0; border-radius: 5px; padding: 3px 9px; cursor: pointer;
    }
    .tpt-badge {
      display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
      margin-left: 2px; width: 16px; height: 16px; padding: 0; border-radius: 50%;
      font: 800 10px/1 system-ui, sans-serif; cursor: pointer; vertical-align: middle;
      border: 1px solid transparent; position: relative; z-index: 6;
      transition: transform .15s ease;
    }
    .tpt-badge:hover { transform: scale(1.12); }
    .tpt-badge .mark { display: none; }
    [id^="player-"] [class^="name___"],
    [id^="player-"] [class*="name___"] {
      display: flex !important; align-items: center; max-width: 100%;
      min-width: 0; overflow: hidden;
    }
    .tpt-nm {
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      min-width: 0; flex: 1 1 auto;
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
    #tpt-sizes {
      display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 6px; width: 100%;
    }
    #tpt-sizes button {
      flex: 1 1 46px; min-width: 46px; border-radius: 7px; border: 1px solid #334155;
      background: #0f172a; color: #e2e8f0; cursor: pointer; font: 700 11px/1.15 system-ui, sans-serif;
      padding: 5px 2px 4px; transition: transform .12s ease, border-color .15s ease, background .15s ease;
    }
    #tpt-sizes button i { display: block; font-style: normal; font-weight: 600; color: #94a3b8; font-size: 10px; margin-top: 2px; }
    #tpt-sizes button:hover { transform: translateY(-1px); border-color: #38bdf8; }
    #tpt-sizes button.on { background: #0c4a6e; border-color: #38bdf8; color: #fff; }
    @media (prefers-reduced-motion: reduce) {
      #tpt-panel, #tpt-eq, #tpt-advice, .tpt-badge, #tpt-sizes button { animation: none !important; transition: none !important; }
    }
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
      <div id="tpt-tabs">
        <button type="button" data-tab="hand" class="on">Hand</button>
        <button type="button" data-tab="odds">Odds</button>
        <button type="button" data-tab="you">You</button>
      </div>
      <div id="tpt-hand">
        <div id="tpt-presets">
          <button type="button" class="tpt-pre" data-p="tight">Tight</button>
          <button type="button" class="tpt-pre" data-p="loose">Loose</button>
        </div>
        <div id="tpt-eqline">Waiting for cards</div>
        <div id="tpt-advice"></div>
        <div id="tpt-best"></div>
      </div>
      <div id="tpt-odds" hidden></div>
      <div id="tpt-you" hidden></div>
      <div id="tpt-foot"><span>Stats stay in this browser</span><button type="button" id="tpt-clear">Clear</button></div>
    </div>`;
  document.body.appendChild(panel);

  const pop = document.createElement('div');
  pop.id = 'tpt-pop';
  pop.hidden = true;
  document.body.appendChild(pop);

  let uiTab = 'hand';
  panel.querySelector('#tpt-tabs').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    uiTab = b.dataset.tab;
    panel.querySelectorAll('#tpt-tabs button').forEach(x => x.classList.toggle('on', x === b));
    panel.querySelector('#tpt-hand').hidden = uiTab !== 'hand';
    panel.querySelector('#tpt-odds').hidden = uiTab !== 'odds';
    panel.querySelector('#tpt-you').hidden = uiTab !== 'you';
    if (uiTab === 'you') paintYou();
    if (uiTab === 'odds') paintOdds();
  });

  function selfTips(p, c) {
    if (!p || !p.hands) return ['Play a couple of hands. Your stats and a suggestion show up once the log records you.'];
    const vpip = p.vpip / p.hands * 100;
    const pfr = p.pfr / p.hands * 100;
    const tips = [];
    if (vpip >= 45) tips.push('Play fewer hands. Fold the junk before the flop so the hands you do play can go all-in.');
    else if (vpip <= 14) tips.push('You are too tight to find all-in spots. Open pairs, suited aces, and broadway cards.');
    if (vpip - pfr >= 18) tips.push('Stop limping. Raise the hands you enter, or fold them.');
    if ((p.postCalls || 0) > (p.postRaises || 0) + 2) tips.push('Bet your pairs after the flop. Calling along is how a passive style loses.');
    if (p.hands > 6 && p.pfr / p.hands >= 0.4) tips.push('You raise too many hands. Save the big raise for a hand you can stack off with.');
    if (c.label === 'Fish' || c.label === 'Calling station' || c.label === 'Passive gambler') tips.push('Pick one change this session: if you would only call, either raise or fold.');
    if (c.label === 'Rock' || c.label === 'Nit' || c.label === 'Cautious') tips.push('When you have top pair or better and they bet, that is the all-in spot. Do not fold it.');
    if (!tips.length) tips.push('Keep the current mix. Bet made hands, fold air, and get the stack in with the strong ones.');
    return tips.slice(0, 4);
  }

  function resolveHero() {
    const seat = heroSeatEl();
    const fromSeat = heroNameFromSeat(seat);
    if (fromSeat) {
      const seatHit = lookupProfile(fromSeat);
      const savedHit = live.heroName ? lookupProfile(live.heroName) : null;
      const same = live.heroName && fromSeat.toLowerCase() === live.heroName.toLowerCase();
      if (!savedHit || !(savedHit.p.hands || 0) || (seatHit && (seatHit.p.hands || 0)) || same) rememberHero(fromSeat);
    }
    const opps = new Set();
    seatNodes().forEach(({ seat: s, name }) => {
      if (!isHeroSeat(s)) opps.add(name.toLowerCase());
    });
    const tryNames = [live.heroName, fromSeat].filter(Boolean);
    for (const n of tryNames) {
      const hit = lookupProfile(n);
      if (hit) return { name: hit.name, p: hit.p };
    }
    let best = null;
    Object.keys(profiles).forEach(k => {
      if (opps.has(k.toLowerCase())) return;
      const p = profiles[k];
      if (!best || (p.hands || 0) > (best.p.hands || 0)) best = { name: k, p };
    });
    if (best && (best.p.hands || 0) > 0) {
      rememberHero(best.name);
      return best;
    }
    const name = live.heroName || fromSeat || 'You';
    return { name, p: name === 'You' ? blankProfile() : getProfile(name) };
  }

  function paintYou() {
    const { name, p } = resolveHero();
    const c = classify(p);
    const box = panel.querySelector('#tpt-you');
    if (!box) return;
    const row = (k, v) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`;
    box.innerHTML = `
      <div class="card">
        <div class="lbl">You</div>
        <div class="style" style="color:${c.color};font-weight:700">${name} · ${c.label}</div>
        <div class="read">${c.read}</div>
        ${row('Hands', p.hands || 0)}
        ${row('VPIP', pct(p.vpip, p.hands) + '%')}
        ${row('PFR', pct(p.pfr, p.hands) + '%')}
        ${row('3-bet', pct(p.threeBets, p.hands) + '%')}
        ${row('Limps', pct(p.limps, p.hands) + '%')}
        ${row('Aggression', pct(p.raises, (p.raises || 0) + (p.calls || 0)) + '%')}
        ${row('Post-flop bets', p.postRaises || 0)}
        ${row('Folds / calls / raises', `${p.folds || 0} / ${p.calls || 0} / ${p.raises || 0}`)}
      </div>
      <div class="card">
        <div class="lbl">How to adjust</div>
        <div class="exploit" style="color:#fbbf24;margin-bottom:4px">${c.exploit}</div>
        <ul>${selfTips(p, c).map(t => `<li>${t}</li>`).join('')}</ul>
      </div>`;
  }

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
      <div class="row"><span class="k">Post-flop bets</span><span>${p.postRaises || 0}</span></div>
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

  function fitName(nameEl) {
    if (!nameEl || nameEl.querySelector(':scope > .tpt-nm')) return;
    const text = document.createElement('span');
    text.className = 'tpt-nm';
    [...nameEl.childNodes].forEach(n => {
      if (n.nodeType === 1 && n.classList.contains('tpt-badge')) return;
      text.appendChild(n);
    });
    nameEl.insertBefore(text, nameEl.firstChild);
  }

  function syncBadges() {
    const alive = new Set();
    seatNodes().forEach(({ seat, nameEl, name }) => {
      if (isHeroSeat(seat) || !nameEl) return;
      alive.add(name);
      fitName(nameEl);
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
      badge.title = c.label;
      badge.style.color = '#0f172a';
      badge.style.background = c.color;
      badge.style.borderColor = c.color;
      badge.textContent = c.icon;
    });
    document.querySelectorAll('.tpt-badge').forEach(b => {
      if (!alive.has(b.dataset.name)) b.remove();
    });
  }

  let heldHole = [];
  let currentPick = '';

  function tableMood(players) {
    let fish = 0;
    let tight = 0;
    (players || []).forEach(pl => {
      if (!pl.isActive) return;
      const p = getProfile(pl.name);
      if (!p || p.hands < 4) return;
      const label = classify(p).label;
      if (/Fish|Calling|Passive|Maniac|Loose-aggressive/.test(label)) fish++;
      if (/Nit|Rock|Cautious|Tight-aggressive/.test(label)) tight++;
    });
    return { fish, tight };
  }

  function skillOf(p) {
    if (!p || p.hands < 4) return null;
    const v = p.vpip / p.hands;
    const f = p.pfr / p.hands;
    const post = (p.postRaises || 0) + (p.postCalls || 0) + (p.postFolds || 0);
    const afq = post >= 4 ? (p.postRaises || 0) / post : 0.35;
    let s = 36;
    s += Math.max(0, 26 - Math.abs(v - 0.24) * 90);
    s += Math.max(0, 16 - Math.abs(f - 0.18) * 70);
    s -= Math.max(0, (v - f) - 0.14) * 35;
    if (v >= 0.55 && f < 0.16) s -= 22;
    if (v >= 0.68) s -= 12;
    if (afq >= 0.28 && afq <= 0.55) s += 8;
    s += Math.min(10, p.hands / 6);
    return Math.round(s);
  }

  function paintBest(players) {
    const el = panel.querySelector('#tpt-best');
    if (!el) return;
    const ranked = (players || []).map(pl => {
      const p = getProfile(pl.name);
      const c = classify(p);
      return {
        name: pl.name,
        label: c.label,
        color: c.color,
        tip: c.exploit,
        score: skillOf(p),
        hands: p && p.hands || 0
      };
    }).filter(r => r.score != null).sort((a, b) => b.score - a.score).slice(0, 3);
    if (!ranked.length) {
      el.innerHTML = '<b>Best at the table</b><div class="sub">Shows after a few hands on each player.</div>';
      return;
    }
    el.innerHTML = '<b>Best at the table</b>' + ranked.map((r, i) =>
      `<div class="best-item"><div class="row"><span>${i + 1}. ${r.name}</span><span style="color:${r.color}">${r.label}</span></div><div class="tip">Counter: ${r.tip}</div></div>`
    ).join('');
  }

  function paintCoach() {
    try {
      const data = readTable();
      paintBest(data.players);
      if (data.hole.length === 2) {
        const changed = heldHole.join(',') !== data.hole.join(',');
        heldHole = data.hole.slice();
        if (changed) saveHole();
      } else if (heldHole.length === 2) {
        data.hole = heldHole.slice();
      } else {
        const saved = readSavedHole();
        if (saved && saved.hole.length === 2 && (!live.handKey || saved.hand === live.handKey)) {
          heldHole = saved.hole.slice();
          data.hole = heldHole.slice();
        }
      }

      if (data.hole.length !== 2) {
        panel.querySelector('#tpt-eqline').textContent = 'Waiting for hole cards';
        panel.querySelector('#tpt-advice').textContent = 'The line shows as soon as both cards are visible.';
        if (!heldHole.length) {
          eqBox.textContent = '–';
          eqBox.style.color = '#7dd3fc';
        }
        return;
      }

      const street = data.board.length === 0 ? 'preflop' : data.board.length === 3 ? 'flop' : data.board.length === 4 ? 'turn' : 'river';
      const eq = fastEquity(data.hole, data.board, data.activeCount);
      const cards = data.hole.map(cardToStr).join(' ') + (data.board.length ? ' · ' + data.board.map(cardToStr).join(' ') : ' · preflop');
      panel.querySelector('#tpt-eqline').innerHTML = `${street === 'preflop' ? 'Preflop equity' : 'Equity'} <b>${eq}%</b> vs ${data.activeCount}<div style="font-weight:500;color:#94a3b8;font-size:12.5px">${cards}</div>`;
      if (eqBox.dataset.v !== String(eq)) {
        eqBox.dataset.v = String(eq);
        eqBox.classList.remove('tpt-pop');
        void eqBox.offsetWidth;
        eqBox.classList.add('tpt-pop');
      }
      eqBox.textContent = (eq == null ? '–' : eq) + (eq == null ? '' : '%');
      const v = Number(eq);
      eqBox.style.color = v >= 60 ? '#4ade80' : v >= 40 ? '#7dd3fc' : v >= 25 ? '#fbbf24' : '#f87171';
      const adv = getAdvice(data.hole, data.board, eq, data.activeCount, currentPreset, tableMood(data.players));
      currentPick = adv.pick || '';
      const box = panel.querySelector('#tpt-advice');
      const next = `<div style="margin-bottom:6px">${adv.have}</div><div style="font-weight:700;color:#e2e8f0;margin-bottom:4px">${adv.action}</div><div class="w">${adv.size}</div>`;
      if (box.dataset.last !== next) {
        box.dataset.last = next;
        box.classList.remove('tpt-flash');
        void box.offsetWidth;
        box.classList.add('tpt-flash');
      }
      box.innerHTML = next;
    } catch (err) {}
    if (uiTab === 'you') paintYou();
  }

  function hitChance(outs, left, cards) {
    if (outs <= 0 || left <= 0 || cards <= 0) return 0;
    if (cards === 1) return outs / left;
    const a = Math.max(0, left - outs) / left;
    const b = Math.max(0, left - 1 - outs) / Math.max(1, left - 1);
    return 1 - a * b;
  }

  function drawRows(hole, board) {
    if (!hole || hole.length !== 2 || board.length < 3 || board.length >= 5) return [];
    const tex = readTexture(hole, board);
    const left = 52 - 2 - board.length;
    const cards = 5 - board.length;
    const rows = [];
    const add = (name, outs) => {
      if (!outs) return;
      rows.push({
        name,
        outs,
        next: Math.round(hitChance(outs, left, 1) * 100),
        river: Math.round(hitChance(outs, left, cards) * 100)
      });
    };
    if (tex.flushDraw) add('Flush', 9);
    if (tex.oesd) add('Open-ended straight', 8);
    else if (tex.gutshot) add('Gutshot', 4);
    if (rankOf(hole[0]) === rankOf(hole[1]) && !board.some(c => rankOf(c) === rankOf(hole[0]))) add('Set', 2);
    const top = Math.max(...board.map(rankOf));
    const uniq = [...new Set(hole.filter(c => rankOf(c) > top).map(rankOf))];
    if (uniq.length) add(uniq.length === 2 ? 'Two overcards' : 'One overcard', uniq.length * 3);
    return rows;
  }

  let distCache = { key: '', dist: null };
  function handDist(hole, board) {
    const key = (hole || []).join('.') + '|' + board.join('.');
    if (distCache.key === key && distCache.dist) return distCache.dist;
    const dead = new Set([...(hole || []), ...board]);
    const deck = [];
    for (let i = 0; i < 52; i++) if (!dead.has(i)) deck.push(i);
    const tally = { monster: 0, flush: 0, straight: 0, trips: 0, two: 0, pair: 0, air: 0, flushDraw: 0, straightDraw: 0, total: 0 };
    for (let i = 0; i < deck.length; i++) {
      for (let j = i + 1; j < deck.length; j++) {
        const h = [deck[i], deck[j]];
        const score = bestHand(h, board);
        tally.total++;
        if (score >= 6e12) tally.monster++;
        else if (score >= 5e12) tally.flush++;
        else if (score >= 4e12) tally.straight++;
        else if (score >= 3e12) tally.trips++;
        else if (score >= 2e12) tally.two++;
        else if (score >= 1e12) tally.pair++;
        else tally.air++;
        if (board.length < 5 && score < 5e12) {
          const tex = readTexture(h, board);
          if (tex.flushDraw) tally.flushDraw++;
          if ((tex.oesd || tex.gutshot) && score < 4e12) tally.straightDraw++;
        }
      }
    }
    distCache = { key, dist: tally };
    return tally;
  }

  function playerWeights(pl) {
    const id = pl.name.toLowerCase();
    const acts = (live.actions || []).filter(a => a.who === id);
    const st = getProfile(pl.name) || blankProfile();
    const n = st.hands || 0;
    const vpip = n ? st.vpip / n : 0.35;
    const pfr = n ? st.pfr / n : 0.12;
    const post = (st.postRaises || 0) + (st.postCalls || 0) + (st.postFolds || 0);
    const af = post ? (st.postRaises || 0) / post : 0.3;
    let value = 22, pair = 30, draw = 24, air = 24;
    if (n >= 4) {
      if (pfr < 0.12 && vpip < 0.22) { value = 48; pair = 32; draw = 12; air = 8; }
      else if (vpip > 0.55 && pfr < 0.12) { value = 16; pair = 36; draw = 20; air = 28; }
      else if (pfr > 0.32 || af > 0.55) { value = 18; pair = 22; draw = 24; air = 36; }
      else if (vpip < 0.28 && pfr > 0.16) { value = 34; pair = 30; draw = 18; air = 18; }
    }
    const bets = acts.filter(a => a.kind === 'bet' || a.kind === 'raise');
    const last = bets[bets.length - 1];
    if (last && last.frac > 0) {
      const f = last.frac;
      const near = target => Math.max(0, 1 - Math.abs(Math.log((f + 0.05) / (target + 0.05))));
      const sv = near(1.2), sp = near(0.5), sd = near(0.66), sa = near(0.33);
      const sum = sv + sp + sd + sa || 1;
      value = value * 0.45 + (sv / sum * 100) * 0.55;
      pair = pair * 0.45 + (sp / sum * 100) * 0.55;
      draw = draw * 0.45 + (sd / sum * 100) * 0.55;
      air = air * 0.45 + (sa / sum * 100) * 0.55;
    } else if (acts.some(a => a.kind === 'check') && !bets.length && live.street !== 'preflop') {
      value *= 0.45; air *= 1.35; pair *= 1.1;
    }
    if (bets.some(a => a.kind === 'raise') && live.street !== 'preflop') {
      value *= 1.45; draw *= 1.25; air *= 0.7;
    } else if (acts.some(a => a.kind === 'call') && !bets.length && live.street !== 'preflop') {
      draw *= 1.3; pair *= 1.15; value *= 0.85;
    }
    const tot = value + pair + draw + air || 1;
    const round = x => Math.round(x / tot * 100);
    return { value: round(value), pair: round(pair), draw: round(draw), air: round(air) };
  }

  function paintOdds() {
    const el = panel.querySelector('#tpt-odds');
    if (!el) return;
    let data = { hole: [], board: live.board.slice(), players: [] };
    try { data = readTable(); } catch {}
    const hole = data.hole.length === 2 ? data.hole : (heldHole.length === 2 ? heldHole : []);
    const board = data.board && data.board.length ? data.board : live.board;
    const draws = drawRows(hole, board);
    const dist = board.length >= 3 ? handDist(hole, board) : null;
    const share = (n, d) => d ? Math.round(n / d * 100) : 0;
    let drawHtml = '<div class="sub">No draw. The hand you have is already made, or you have no outs.</div>';
    if (board.length < 3) drawHtml = '<div class="sub">Draw odds show once the flop is out.</div>';
    else if (board.length >= 5) drawHtml = '<div class="sub">River. No cards left to come.</div>';
    else if (!hole.length) drawHtml = '<div class="sub">Waiting on your two cards.</div>';
    else if (draws.length) {
      drawHtml = draws.map(r =>
        `<div class="row"><span>${r.name} · ${r.outs} outs</span><span>${r.next}% next · ${r.river}% river</span></div><div class="bar"><i style="width:${r.river}%"></i></div>`
      ).join('');
    }
    let madeHtml = '<div class="sub">Need a flop before these counts mean anything.</div>';
    if (dist && dist.total) {
      const rows = [
        ['Trips or better', dist.monster + dist.trips],
        ['Flush', dist.flush],
        ['Straight', dist.straight],
        ['Two pair', dist.two],
        ['One pair', dist.pair],
        ['Flush draw', dist.flushDraw],
        ['Straight draw', dist.straightDraw],
        ['Nothing', dist.air]
      ];
      madeHtml = rows.map(([name, n]) => `<div class="row"><span>${name}</span><span>${share(n, dist.total)}%</span></div>`).join('')
        + '<div class="sub">How often a random hand still in the deck has this.</div>';
    }
    const active = (data.players || []).filter(p => p.isActive);
    let who = '<div class="sub">Nobody else is in the pot.</div>';
    if (active.length) {
      who = active.map(pl => {
        const w = playerWeights(pl);
        const mine = (live.actions || []).filter(a => a.who === pl.name.toLowerCase());
        const bets = mine.filter(a => a.kind === 'bet' || a.kind === 'raise');
        const last = bets[bets.length - 1];
        let match = 'No bet yet. This line is just their recorded style.';
        if (last && last.frac > 0) {
          const targets = [['a strong made hand', 1.2], ['one pair', 0.5], ['a draw', 0.66], ['a bluff', 0.33]];
          targets.sort((a, b) => Math.abs(last.frac - a[1]) - Math.abs(last.frac - b[1]));
          const shown = last.bb ? `${last.bb} BB` : fmtChips(last.amt);
          match = `${shown} is ${Math.round(last.frac * 100)}% of the pot. That size matches ${targets[0][0]} in this script.`;
        } else if (mine.some(a => a.kind === 'check') && live.street !== 'preflop') {
          match = 'They checked. This script checks air and weak pairs, not a set.';
        } else if (mine.some(a => a.kind === 'call') && live.street !== 'preflop') {
          match = 'They just called. That is more often a draw or a pair than a monster.';
        }
        return `<div class="who"><div class="row"><b>${pl.name}</b><span>value ${w.value}%</span></div><div class="sub">Pair ${w.pair}% · Draw ${w.draw}% · Air ${w.air}%</div><div class="sub">${match}</div></div>`;
      }).join('');
    }
    el.innerHTML = `<div class="card"><div class="lbl">Your draw</div>${drawHtml}</div><div class="card"><div class="lbl">Hands still out</div>${madeHtml}</div><div class="card"><div class="lbl">Who is in the pot</div>${who}</div>`;
  }

  function parseMoney(text) {
    const m = String(text || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kKmM])?/);
    if (!m) return 0;
    let n = parseFloat(m[1]);
    if (/k/i.test(m[2] || '')) n *= 1000;
    if (/m/i.test(m[2] || '')) n *= 1000000;
    return n;
  }

  const TABLE_BB = {
    newbie_corner: 10, hobo_holdem: 25, broke_jokes: 50, '8_bit': 100, '8bit': 100,
    sprinkles: 250, e_asy_street: 500, easy_street: 500, gatling_gun: 1000,
    quickdraw: 2500, tight_knit: 5000, six_of_the_best: 10000, ballsy: 25000,
    boom_or_bust: 50000, old_n_slow: 100000, periodic: 100000, fourplay: 100000,
    duel_at_dawn: 100000, pound_it: 250000, old_folks_home: 500000,
    river_wizard: 1000000, tripod: 1000000, comatose_cove: 1000000,
    cats_chance: 2500000, juan_on_juan: 5000000, slow_cooker: 5000000,
    high_rollers: 10000000, fire_pit: 25000000, oligarch: 100000000
  };

  function textureBB() {
    const table = document.querySelector('[class^="table___"][style*="tables_colour"]');
    const style = (table && table.getAttribute('style')) || '';
    const m = style.match(/tables_colour\/\d+\/\d+_([a-z0-9_]+)\.png/i);
    if (!m) return 0;
    return TABLE_BB[m[1].toLowerCase()] || 0;
  }

  function cashBB() {
    const tex = textureBB();
    if (tex >= 10) {
      if (live.bb !== tex) {
        live.bb = tex;
        try { sessionStorage.setItem(BB_KEY, String(tex)); } catch {}
      }
      return tex;
    }
    return live.bb >= 10 ? live.bb : 0;
  }

  function fmtChips(n) {
    if (!n || !isFinite(n)) return '';
    const abs = Math.abs(n);
    if (abs >= 1e6) {
      const m = abs / 1e6;
      return (m >= 10 ? Math.round(m) : Math.round(m * 10) / 10) + 'M';
    }
    if (abs >= 1000) {
      const k = abs / 1000;
      return (k >= 100 ? Math.round(k) : Math.round(k * 10) / 10) + 'k';
    }
    return String(Math.round(abs));
  }

  function readPot() {
    const el = document.querySelector('[class*="roundPot___"]');
    const text = el ? el.textContent || '' : '';
    const bbMode = /\bBB\b/.test(text);
    const m = text.replace(/,/g, '').match(/([\d.]+)/);
    return { n: m ? parseFloat(m[1]) : 0, bbMode };
  }

  function uiUsesBB() {
    if (readPot().bbMode) return true;
    const box = document.querySelector('ul[class^="betOptions"], [class*="buttonsWrap___"]');
    return !!(box && /\bBB\b/.test(box.textContent || ''));
  }

  function betInput() {
    return document.querySelector('.input-money-group .input-money:not([type="hidden"])')
      || document.querySelector('input[class*="input-money"]:not([type="hidden"])');
  }

  function setBetValue(val) {
    const input = betInput();
    if (!input || !isFinite(val) || val <= 0) return;
    const maxAttr = parseFloat(String(input.getAttribute('data-money') || '').replace(/,/g, ''));
    let n = val;
    if (!uiUsesBB() && maxAttr > 0) n = Math.min(val, maxAttr);
    const shown = (Math.round(n * 100) / 100).toString();
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (proto && proto.set) proto.set.call(input, shown);
    else input.value = shown;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  }

  function buildSpecs() {
    const pot = readPot();
    const bb = cashBB();
    const uiBB = pot.bbMode || uiUsesBB();
    const potCash = pot.bbMode && bb ? pot.n * bb : pot.n;
    const potUnits = uiBB ? (bb && potCash ? potCash / bb : pot.n) : (potCash || pot.n);
    const frac = (label, f, id) => ({
      label,
      typed: potUnits > 0 ? Math.round(potUnits * f * 100) / 100 : 0,
      sub: potCash > 0 ? fmtChips(potCash * f) : '',
      id
    });
    if (live.street !== 'preflop') {
      return [frac('1/3', 1 / 3, '33'), frac('1/2', 0.5, '50'), frac('2/3', 2 / 3, '66'), frac('Pot', 1, 'pot'), frac('150%', 1.5, '150'), { label: 'All-in', typed: 'max', sub: '', id: 'allin' }];
    }
    const mults = live.villainRaises > 0
      ? [['7 BB', 7, '7bb'], ['8 BB', 8, '8bb'], ['10 BB', 10, '10bb']]
      : [['2 BB', 2, '2bb'], ['2.5 BB', 2.5, '2.5bb'], ['3 BB', 3, '3bb'], ['4 BB', 4, '4bb']];
    const rows = mults.map(([label, m, id]) => ({
      label,
      typed: uiBB || !bb ? m : Math.round(bb * m),
      sub: bb ? fmtChips(bb * m) : '',
      id
    }));
    rows.push({ label: 'All-in', typed: 'max', sub: '', id: 'allin' });
    return rows;
  }

  function mountSizes() {
    const list = document.querySelector('ul[class^="betOptions"]');
    const wrap = document.querySelector('[class*="buttonsWrap___"]');
    const anchor = list || wrap;
    let row = document.getElementById('tpt-sizes');
    if (!anchor || !anchor.parentElement) {
      if (row) row.remove();
      return;
    }
    if (!row) {
      row = document.createElement('div');
      row.id = 'tpt-sizes';
      row.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.amt === 'max') {
          if (uiUsesBB()) {
            const maxBtn = [...document.querySelectorAll('ul[class^="betOptions"] li, [class*="buttonsWrap___"] button')]
              .find(el => /all-?in|max/i.test(el.textContent || ''));
            if (maxBtn) maxBtn.click();
            return;
          }
          const input = betInput();
          const maxAttr = parseFloat(String(input && input.getAttribute('data-money') || '').replace(/,/g, ''));
          if (maxAttr > 0) setBetValue(maxAttr);
          return;
        }
        setBetValue(parseFloat(b.dataset.amt));
      });
    }
    if (row.parentElement !== anchor.parentElement || row.nextElementSibling !== anchor) {
      anchor.parentElement.insertBefore(row, anchor);
    }
    const specs = buildSpecs();
    const key = specs.map(s => s.label + ':' + s.typed + ':' + s.sub).join('|') + '|' + currentPick;
    if (row.dataset.key === key) return;
    row.dataset.key = key;
    row.innerHTML = specs.map(s => {
      const sub = s.sub ? `<i>${s.sub}</i>` : '<i>&nbsp;</i>';
      return `<button type="button" data-amt="${s.typed}" data-pick="${s.id}" class="${currentPick === s.id ? 'on' : ''}">${s.label}${sub}</button>`;
    }).join('');
  }

  function tick() {
    if (!/sid=holdem/i.test(location.href)) return;
    resolveHero();
    scanLog();
    syncBadges();
    paintCoach();
    mountSizes();
    if (uiTab === 'you') paintYou();
    if (uiTab === 'odds') paintOdds();
  }

  const logRoot = document.querySelector('[class*="logListContainer"]') || document.body;
  const logObserver = new MutationObserver(list => {
    list.forEach(m => {
      m.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.matches?.('[class*="message___"]') || node.querySelector?.('i[class*="logIcon___"]')) ingestMessage(node.matches?.('i') ? node.parentElement : node);
        node.querySelectorAll?.('[class*="message___"]').forEach(ingestMessage);
      });
    });
  });
  logObserver.observe(logRoot, { childList: true, subtree: true });

  setInterval(tick, 500);
  setTimeout(tick, 400);
})();
