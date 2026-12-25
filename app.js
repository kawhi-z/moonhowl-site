import { STORE, ROLES, board } from './lib/kit.js';
import {
  ROLE_ORDER,
  MIN_PLAYERS,
  MAX_PLAYERS,
  encodeSeatToken,
  decodeSeatToken,
  parseSeatHash,
  shuffleUnbiased,
} from './lib/token.js';
import { LANG_META, getStrings } from './lib/strings.js';
import { buildNightGuideSteps } from './lib/guide.js';
import { track, trackView } from './lib/track.js';

const ROOT_EL = document.documentElement;
const LANG = ROOT_EL.dataset.lang || 'en';
const BASE_PATH = ROOT_EL.dataset.basePath || '/';
const ASSET_PREFIX = ROOT_EL.dataset.assetPrefix || './';
const META = LANG_META[LANG] || LANG_META.en;
const S = getStrings(LANG);

const SESSION_KEY = 'moonhowl_session_v1';
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
const DESKTOP_MQ = window.matchMedia('(min-width: 900px)');

// ==================== DEVICE & HAPTIC HELPERS ====================

function isIPhoneDevice() {
  const ua = navigator.userAgent || '';
  return /iPhone/i.test(ua);
}

function pulseHaptic(ms = 14) {
  if (REDUCED_MOTION.matches) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore blocked or unsupported vibration
    }
  }
}

// ==================== IDLE SCHEDULER & PRELOADS ====================

function scheduleIdle(fn, delayMs = 120) {
  const run = () => {
    window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => fn(), { timeout: 300 });
      } else {
        fn();
      }
    }, delayMs);
  };
  if (document.readyState === 'complete') {
    run();
  } else {
    window.addEventListener('load', run, { once: true });
  }
}

let cardBackPreloadPromise = null;
function ensureCardBackReady() {
  if (!cardBackPreloadPromise) {
    cardBackPreloadPromise = new Promise((resolve) => {
      const img = new Image();
      const finish = () => resolve();
      img.addEventListener('load', () => {
        if (typeof img.decode === 'function') {
          img.decode().catch(() => {}).finally(finish);
        } else {
          finish();
        }
      }, { once: true });
      img.addEventListener('error', finish, { once: true });
      img.src = `${ASSET_PREFIX}img/card_back.jpg`;
      if (img.complete) finish();
    });
  }
  return cardBackPreloadPromise;
}

function applyStackGhostArt() {
  const bgUrl = `url("${ASSET_PREFIX}img/card_back.jpg")`;
  for (const ghost of el.deckStack.querySelectorAll('.stack-ghost')) {
    if (ghost.style.backgroundImage !== bgUrl) {
      ghost.style.backgroundImage = bgUrl;
    }
  }
}
let roleImagesPreloaded = false;
const preloadedRoleImages = [];
const failedRoleImages = new Set();

function preloadAllRoleImages() {
  if (roleImagesPreloaded) return;
  roleImagesPreloaded = true;
  for (const key of ROLE_ORDER) {
    const img = new Image();
    img.decoding = 'async';
    img.addEventListener('error', () => failedRoleImages.add(key));
    img.addEventListener('load', () => failedRoleImages.delete(key));
    img.src = `${ASSET_PREFIX}img/role_${key}.jpg`;
    preloadedRoleImages.push(img);
  }
}

// ==================== ON-DEMAND QR CODE LOADER ====================

let qrFactoryPromise = null;
let qrRetrySeq = 0;

function loadQrFactory() {
  if (!qrFactoryPromise) {
    const specifier = qrRetrySeq > 0 ? `./lib/qrcode.mjs?retry=${qrRetrySeq}` : './lib/qrcode.mjs';
    qrFactoryPromise = import(specifier)
      .then((mod) => {
        const fn = mod.qrcode || mod.default;
        if (typeof fn !== 'function') throw new Error('QR generator unavailable');
        return fn;
      })
      .catch((err) => {
        qrFactoryPromise = null;
        qrRetrySeq += 1;
        throw err;
      });
  }
  return qrFactoryPromise;
}

function renderQrSvg(qrcodeFactory, url, ariaLabel) {
  const qr = qrcodeFactory(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();

  const count = qr.getModuleCount();
  const quiet = 4; // >= 4 modules quiet zone on all sides
  const size = count + quiet * 2;
  let path = '';

  for (let r = 0; r < count; r += 1) {
    const y = r + quiet;
    for (let c = 0; c < count; c += 1) {
      if (qr.isDark(r, c)) {
        const x = c + quiet;
        path += `M${x},${y}h1v1h-1z`;
      }
    }
  }

  const safeLabel = String(ariaLabel || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${safeLabel}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#FFFFFF"/><path d="${path}" fill="#140406"/></svg>`;
}

// ==================== ROLE LINE ICONS (DRAWER & NIGHT GUIDE) ====================

const ROLE_ICONS = {
  werewolf:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19c1.5-4.5 2.5-9.5 3-14 1.6 2 3 3.2 4 3.2s2.4-1.2 4-3.2c.5 4.5 1.5 9.5 3 14"/><path d="M9 13.5 10.5 15M15 13.5 13.5 15M10 18h4"/></svg>',
  seer:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/></svg>',
  witch:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M10 3v5l-4.5 7.5A3 3 0 0 0 8.1 20h7.8a3 3 0 0 0 2.6-4.5L14 8V3"/><path d="M7.5 14.5h9"/></svg>',
  hunter:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  bodyguard:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v5.5c0 4.6 3 8 7 9.5 4-1.5 7-4.9 7-9.5V6l-7-3Z"/><path d="M12 8v7"/></svg>',
  cupid:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19.5s-6.5-4.1-6.5-9A3.8 3.8 0 0 1 12 7.8a3.8 3.8 0 0 1 6.5 2.7c0 4.9-6.5 9-6.5 9Z"/></svg>',
  villager:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10.5V19h11v-8.5"/><path d="M10.5 19v-4.5h3V19"/></svg>',
  dusk:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true"><path d="M16.8 3.6a8.6 8.6 0 1 0 3.6 15.8A7.2 7.2 0 0 1 16.8 3.6Z" fill="currentColor"/></svg>',
  dawn:
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 16h18"/><path d="M6 16a6 6 0 0 1 12 0"/><path d="M12 4v3M5.6 9.6l2.1 2.1M18.4 9.6l-2.1 2.1"/></svg>',
};

function getRoleThumbUrl(key) {
  return `${ASSET_PREFIX}img/thumbs/${key}.webp`;
}

// ==================== DECK & VALIDATION ====================

const SPECIAL_ROLES = new Set(['seer', 'witch', 'hunter', 'bodyguard', 'cupid']);

function maxWerewolvesFor(players) {
  return Math.max(1, Math.floor((players - 1) / 2));
}

function maxCountForRole(key, players) {
  if (SPECIAL_ROLES.has(key)) return 1;
  if (key === 'werewolf') return maxWerewolvesFor(players);
  return MAX_PLAYERS;
}

function getRoleLimitReason(key, players, count) {
  const max = maxCountForRole(key, players);
  if (count < max) return '';
  if (SPECIAL_ROLES.has(key)) return S.setup.limitSpecialOne(S.roles[key].name);
  if (key === 'werewolf') return S.setup.limitWolvesHalf(max, players);
  return '';
}

function countsFromBoard(players) {
  const counts = Object.fromEntries(ROLE_ORDER.map((k) => [k, 0]));
  for (const r of board(players)) counts[r] += 1;
  return counts;
}

function isRecommendedBoard(players, counts) {
  const rec = countsFromBoard(players);
  return ROLE_ORDER.every((k) => counts[k] === rec[k]);
}

function validateDeck(players, counts) {
  const totalAssigned = ROLE_ORDER.reduce((sum, k) => sum + counts[k], 0);
  if (totalAssigned < players) {
    return {
      ok: false,
      totalAssigned,
      reason: S.setup.errAddMore(players - totalAssigned, players),
    };
  }
  if (totalAssigned > players) {
    return {
      ok: false,
      totalAssigned,
      reason: S.setup.errRemove(totalAssigned - players, players),
    };
  }
  if (counts.werewolf < 1) {
    return { ok: false, totalAssigned, reason: S.setup.errNeedWolf };
  }
  if (counts.werewolf * 2 >= players) {
    return {
      ok: false,
      totalAssigned,
      reason: S.setup.limitWolvesHalf(maxWerewolvesFor(players), players),
    };
  }
  for (const key of SPECIAL_ROLES) {
    if (counts[key] > 1) {
      return { ok: false, totalAssigned, reason: S.setup.limitSpecialOne(S.roles[key].name) };
    }
  }
  return { ok: true, totalAssigned, reason: '' };
}

function buildSeatUrl(token) {
  return `${window.location.origin}${BASE_PATH}#c=${token}`;
}

function buildDealtSeats(players, counts) {
  const pool = [];
  for (const key of ROLE_ORDER) {
    for (let i = 0; i < counts[key]; i += 1) pool.push(key);
  }
  const shuffled = shuffleUnbiased(pool);
  return shuffled.map((roleKey, idx) => {
    const seat = idx + 1;
    const token = encodeSeatToken({ roleKey, seat, total: players });
    return {
      seat,
      total: players,
      token,
      shownHere: false,
    };
  });
}

function getSeatRoleKey(seatObj) {
  if (!seatObj || typeof seatObj.token !== 'string') return null;
  const decoded = decodeSeatToken(seatObj.token);
  return decoded.ok ? decoded.roleKey : null;
}

// ==================== SESSION STORAGE (TOKENS ONLY — ZERO ROLE WORDS) ====================

const SESSION_VERSION = 2;

function saveSession() {
  try {
    if (state.seats.length === 0 && !state.seatsCleared) {
      window.sessionStorage.removeItem(SESSION_KEY);
      return;
    }
    const persistedScreen =
      state.hostScreen === 'pass' || state.hostScreen === 'shuffle'
        ? state.seatsCleared
          ? 'complete'
          : 'deal'
        : state.hostScreen === 'guide'
          ? 'guide'
          : state.hostScreen === 'complete'
            ? 'complete'
            : state.hostScreen === 'setup'
              ? 'setup'
              : state.seatsCleared
                ? 'complete'
                : 'deal';
    const payload = {
      version: SESSION_VERSION,
      hostScreen: persistedScreen,
      currentIndex: state.currentIndex,
      reviewing: state.seatsCleared ? false : state.isReviewing,
      finishedTracked: state.finishedTracked,
      seatsCleared: state.seatsCleared,
      players: state.players,
      roleCounts: ROLE_ORDER.map((k) => state.counts[k] || 0),
      guideNight: state.guideNight,
      guideStepIndex: state.guideStepIndex,
      timerPresetMin: state.timerPresetMin,
      timerRemainingSec: state.timerRemainingSec,
      timerRunning: state.timerRunning,
      timerEndAt: state.timerEndAt,
      tokens: state.seatsCleared ? [] : state.seats.map((s) => s.token),
      shownHere: state.seatsCleared
        ? []
        : state.seats.reduce((acc, s, idx) => {
            if (s.shownHere) acc.push(idx);
            return acc;
          }, []),
    };
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function clearSession() {
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore
  }
}

function restoreSession() {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || data.version !== SESSION_VERSION) {
      return false;
    }

    let total = 0;
    const counts = Object.fromEntries(ROLE_ORDER.map((k) => [k, 0]));
    const seats = [];
    const cleared = Boolean(data.seatsCleared);

    if (cleared) {
      if (!Array.isArray(data.roleCounts) || data.roleCounts.length !== ROLE_ORDER.length) {
        return false;
      }
      ROLE_ORDER.forEach((k, idx) => {
        const n = Math.max(0, Math.min(MAX_PLAYERS, Number(data.roleCounts[idx]) || 0));
        counts[k] = n;
        total += n;
      });
      if (total < MIN_PLAYERS || total > MAX_PLAYERS) return false;
    } else {
      if (!Array.isArray(data.tokens)) return false;
      total = data.tokens.length;
      if (total < MIN_PLAYERS || total > MAX_PLAYERS) return false;

      const shownSet = new Set(Array.isArray(data.shownHere) ? data.shownHere : []);
      for (let i = 0; i < total; i += 1) {
        const token = data.tokens[i];
        if (typeof token !== 'string') return false;
        const decoded = decodeSeatToken(token);
        if (!decoded.ok || decoded.seat !== i + 1 || decoded.total !== total) return false;
        counts[decoded.roleKey] += 1;
        seats.push({
          seat: i + 1,
          total,
          token,
          shownHere: shownSet.has(i),
        });
      }
    }

    state.players = total;
    state.counts = counts;
    state.seats = seats;
    state.seatsCleared = cleared;
    state.currentIndex = cleared ? 0 : Math.max(0, Math.min(total - 1, Number(data.currentIndex) || 0));
    if (data.hostScreen === 'complete') state.hostScreen = 'complete';
    else if (data.hostScreen === 'guide') state.hostScreen = 'guide';
    else if (data.hostScreen === 'setup') state.hostScreen = 'setup';
    else state.hostScreen = cleared ? 'complete' : 'deal';
    state.isReviewing = cleared ? false : Boolean(data.reviewing);
    state.finishedTracked = Boolean(data.finishedTracked);
    state.guideNight = Math.max(1, Number(data.guideNight) || 1);
    const steps = buildNightGuideSteps(counts, state.guideNight);
    state.guideStepIndex = Math.max(0, Math.min(steps.length - 1, Number(data.guideStepIndex) || 0));

    // Restore discussion timer state accurately against current wall clock
    const presetMin = [3, 5, 8].includes(Number(data.timerPresetMin)) ? Number(data.timerPresetMin) : 5;
    state.timerPresetMin = presetMin;
    if (data.timerRunning && Number.isFinite(Number(data.timerEndAt))) {
      const endAt = Number(data.timerEndAt);
      const remMs = endAt - Date.now();
      if (remMs <= 0) {
        state.timerRunning = false;
        state.timerEndAt = null;
        state.timerRemainingSec = 0;
      } else {
        state.timerRunning = true;
        state.timerEndAt = endAt;
        state.timerRemainingSec = Math.ceil(remMs / 1000);
      }
    } else {
      state.timerRunning = false;
      state.timerEndAt = null;
      state.timerRemainingSec =
        Number.isFinite(Number(data.timerRemainingSec)) && Number(data.timerRemainingSec) >= 0
          ? Math.round(Number(data.timerRemainingSec))
          : presetMin * 60;
    }
    return true;
  } catch {
    return false;
  }
}

// ==================== APPLICATION STATE ====================

const state = {
  mode: 'host', // 'host' | 'player'
  players: 8,
  counts: countsFromBoard(8),
  selectedRole: null,
  roleDrawerOpen: false,
  hostScreen: 'setup', // 'setup' | 'shuffle' | 'deal' | 'pass' | 'complete' | 'guide'
  seats: [],
  seatsCleared: false,
  currentIndex: 0,
  isReviewing: false,
  finishedTracked: false,
  guideNight: 1,
  guideStepIndex: 0,
  timerPresetMin: 5,
  timerRemainingSec: 300,
  timerRunning: false,
  timerEndAt: null,
  narratorVoice: META.defaultVoice || 'keeper',
  playerResult: null,
  playerHasPeeked: false,
  playerTucked: false,
  lastTrackedSeatToken: '',
  isAnimatingCard: false,
  qrRenderSeq: 0,
  activeViewKey: '',
  hasRenderedOnce: false,
};

let cardAnimTimer = null;
let cardAnimSeq = 0;
let activeCardWebAnim = null;
let shuffleTimer = null;
let shuffleSeq = 0;
let playerCoverTimer = null;
let hostCoverTimer = null;
let discussionInterval = null;
let lastFanCounts = { ...state.counts };
const fanCardEls = new Map();

// ==================== DOM REFERENCES ====================

const el = {
  siteShell: document.getElementById('siteShell'),
  seoContent: document.getElementById('seoContent'),
  brandLink: document.getElementById('brandLink'),

  // Setup
  hostSetupView: document.getElementById('hostSetupView'),
  mainHeading: document.getElementById('mainHeading'),
  playersMinus: document.getElementById('playersMinus'),
  playersPlus: document.getElementById('playersPlus'),
  playerCountValue: document.getElementById('playerCountValue'),
  fanStage: document.getElementById('fanStage'),
  deckFan: document.getElementById('deckFan'),
  fanEmptyNote: document.getElementById('fanEmptyNote'),
  cardInspector: document.getElementById('cardInspector'),
  inspectorRoleName: document.getElementById('inspectorRoleName'),
  inspectorRoleTeam: document.getElementById('inspectorRoleTeam'),
  inspectorRoleTip: document.getElementById('inspectorRoleTip'),
  inspectorMinus: document.getElementById('inspectorMinus'),
  inspectorQty: document.getElementById('inspectorQty'),
  inspectorPlus: document.getElementById('inspectorPlus'),
  inspectorCloseBtn: document.getElementById('inspectorCloseBtn'),
  inspectorLimitNote: document.getElementById('inspectorLimitNote'),
  rosterTally: document.getElementById('rosterTally'),
  resetBoardBtn: document.getElementById('resetBoardBtn'),
  toggleRoleDrawerBtn: document.getElementById('toggleRoleDrawerBtn'),
  roleDrawer: document.getElementById('roleDrawer'),
  roleList: document.getElementById('roleList'),
  setupError: document.getElementById('setupError'),
  dealBtn: document.getElementById('dealBtn'),

  // Shuffle
  hostShuffleView: document.getElementById('hostShuffleView'),
  shuffleStage: document.getElementById('shuffleStage'),
  shuffleHeading: document.getElementById('shuffleHeading'),
  shuffleSubcopy: document.getElementById('shuffleSubcopy'),
  skipShuffleBtn: document.getElementById('skipShuffleBtn'),

  // Deal
  hostDealView: document.getElementById('hostDealView'),
  dealNewDealBtn: document.getElementById('dealNewDealBtn'),
  dealSeatTitle: document.getElementById('dealSeatTitle'),
  seatPips: document.getElementById('seatPips'),
  deckStack: document.getElementById('deckStack'),
  activeDealCard: document.getElementById('activeDealCard'),
  cardSeatPlate: document.getElementById('cardSeatPlate'),
  cardSeenMark: document.getElementById('cardSeenMark'),
  seatQrBox: document.getElementById('seatQrBox'),
  qrCaption: document.getElementById('qrCaption'),
  swipeCue: document.getElementById('swipeCue'),
  showHereBtn: document.getElementById('showHereBtn'),
  prevSeatBtn: document.getElementById('prevSeatBtn'),
  nextSeatBtn: document.getElementById('nextSeatBtn'),
  nextSeatLabel: document.getElementById('nextSeatLabel'),

  // Pass (Show here)
  hostPassView: document.getElementById('hostPassView'),
  passSeatLabel: document.getElementById('passSeatLabel'),
  cancelPassBtn: document.getElementById('cancelPassBtn'),
  passHeading: document.getElementById('passHeading'),
  hostPeekCard: document.getElementById('hostPeekCard'),
  hostPeekFront: document.getElementById('hostPeekFront'),
  hostPeekArt: document.getElementById('hostPeekArt'),
  hostPeekReadout: document.getElementById('hostPeekReadout'),
  hostReadoutHidden: document.getElementById('hostReadoutHidden'),
  hostReadoutShown: document.getElementById('hostReadoutShown'),
  hostRoleName: document.getElementById('hostRoleName'),
  hostRoleFaction: document.getElementById('hostRoleFaction'),
  hostRoleTip: document.getElementById('hostRoleTip'),
  hostHoldBtn: document.getElementById('hostHoldBtn'),
  hostDonePassBtn: document.getElementById('hostDonePassBtn'),

  // Complete
  hostCompleteView: document.getElementById('hostCompleteView'),
  completeHeading: document.getElementById('completeHeading'),
  completeSubtitle: document.getElementById('completeSubtitle'),
  completeRosterSummary: document.getElementById('completeRosterSummary'),
  completeGuidePreview: document.getElementById('completeGuidePreview'),
  openGuideBtn: document.getElementById('openGuideBtn'),
  voiceKeeperBtn: document.getElementById('voiceKeeperBtn'),
  voiceCroneBtn: document.getElementById('voiceCroneBtn'),
  narratorPlayBtn: document.getElementById('narratorPlayBtn'),
  narratorPlayIcon: document.getElementById('narratorPlayIcon'),
  narratorPlayLabel: document.getElementById('narratorPlayLabel'),
  narratorProgressFill: document.getElementById('narratorProgressFill'),
  narratorTime: document.getElementById('narratorTime'),
  narratorStatus: document.getElementById('narratorStatus'),
  storeLinkBtn: document.getElementById('storeLinkBtn'),
  completeNonIphoneNote: document.getElementById('completeNonIphoneNote'),
  reviewSeatsBtn: document.getElementById('reviewSeatsBtn'),
  reviewSeatsSep: document.getElementById('reviewSeatsSep'),
  clearSeatsBtn: document.getElementById('clearSeatsBtn'),
  seatsClearedNote: document.getElementById('seatsClearedNote'),
  dealAgainBtn: document.getElementById('dealAgainBtn'),

  // Night Guide
  hostGuideView: document.getElementById('hostGuideView'),
  guideNightBadge: document.getElementById('guideNightBadge'),
  guideStepCounter: document.getElementById('guideStepCounter'),
  guideCloseBtn: document.getElementById('guideCloseBtn'),
  guidePips: document.getElementById('guidePips'),
  guideBody: document.querySelector('#hostGuideView .guide-body'),
  guideStepEmblem: document.getElementById('guideStepEmblem'),
  guideHeading: document.getElementById('guideHeading'),
  guideRoleTag: document.getElementById('guideRoleTag'),
  guideReadAloud: document.getElementById('guideReadAloud'),
  guideModCue: document.getElementById('guideModCue'),
  guideDawnExtras: document.getElementById('guideDawnExtras'),
  guideDawnNotes: document.getElementById('guideDawnNotes'),
  timerDisplay: document.getElementById('timerDisplay'),
  timerPresetBtns: Array.from(document.querySelectorAll('.timer-preset-btn')),
  timerToggleBtn: document.getElementById('timerToggleBtn'),
  timerPlusBtn: document.getElementById('timerPlusBtn'),
  timerResetBtn: document.getElementById('timerResetBtn'),
  timerDoneMsg: document.getElementById('timerDoneMsg'),
  guidePrevBtn: document.getElementById('guidePrevBtn'),
  guideNextBtn: document.getElementById('guideNextBtn'),
  guideNextLabel: document.getElementById('guideNextLabel'),

  // Player
  playerActiveView: document.getElementById('playerActiveView'),
  playerSeatHeading: document.getElementById('playerSeatHeading'),
  playerSubcopy: document.getElementById('playerSubcopy'),
  playerLiveWrap: document.getElementById('playerLiveWrap'),
  playerPeekCard: document.getElementById('playerPeekCard'),
  playerPeekFront: document.getElementById('playerPeekFront'),
  playerPeekArt: document.getElementById('playerPeekArt'),
  playerPeekReadout: document.getElementById('playerPeekReadout'),
  playerReadoutHidden: document.getElementById('playerReadoutHidden'),
  playerReadoutShown: document.getElementById('playerReadoutShown'),
  playerRoleName: document.getElementById('playerRoleName'),
  playerRoleFaction: document.getElementById('playerRoleFaction'),
  playerRoleTip: document.getElementById('playerRoleTip'),
  playerHoldBtn: document.getElementById('playerHoldBtn'),
  playerAckBtn: document.getElementById('playerAckBtn'),
  playerHostPrompt: document.getElementById('playerHostPrompt'),
  playerHostOwnBtn: document.getElementById('playerHostOwnBtn'),
  playerTuckedView: document.getElementById('playerTuckedView'),
  playerTuckedTitle: document.getElementById('playerTuckedTitle'),
  playerPeekAgainBtn: document.getElementById('playerPeekAgainBtn'),
  playerTuckedHostBtn: document.getElementById('playerTuckedHostBtn'),

  // Player error
  playerErrorView: document.getElementById('playerErrorView'),
  playerErrorTitle: document.getElementById('playerErrorTitle'),
  playerErrorBody: document.getElementById('playerErrorBody'),
  errorHostBtn: document.getElementById('errorHostBtn'),

  // SEO App CTA
  seoStoreBtn: document.getElementById('seoStoreBtn'),
  seoNonIphoneNote: document.getElementById('seoNonIphoneNote'),

  // Confirm Dialogs
  newDealDialog: document.getElementById('newDealDialog'),
  cancelNewDealBtn: document.getElementById('cancelNewDealBtn'),
  confirmNewDealBtn: document.getElementById('confirmNewDealBtn'),
  showHereDialog: document.getElementById('showHereDialog'),
  confirmShowHereTitle: document.getElementById('confirmShowHereTitle'),
  confirmShowHereBody: document.getElementById('confirmShowHereBody'),
  cancelShowHereBtn: document.getElementById('cancelShowHereBtn'),
  confirmShowHereBtn: document.getElementById('confirmShowHereBtn'),
  clearSeatsDialog: document.getElementById('clearSeatsDialog'),
  cancelClearSeatsBtn: document.getElementById('cancelClearSeatsBtn'),
  confirmClearSeatsBtn: document.getElementById('confirmClearSeatsBtn'),

  // Language switcher
  langLinks: Array.from(document.querySelectorAll('.lang-nav .lang-link')),
};

// ==================== INITIALIZE STORE CTA VISIBILITY ====================

function initAppStoreCtas() {
  const iphone = isIPhoneDevice();
  const ctas = [
    { btn: el.storeLinkBtn, note: el.completeNonIphoneNote, position: 'complete' },
    { btn: el.seoStoreBtn, note: el.seoNonIphoneNote, position: 'seo' },
  ];

  for (const item of ctas) {
    if (!item.btn || !item.note) continue;
    if (iphone) {
      item.btn.href = STORE;
      item.btn.hidden = false;
      item.note.hidden = true;
      item.btn.addEventListener('click', () => {
        track('store_clicked', { position: item.position });
      });
    } else {
      item.btn.remove();
      item.note.hidden = false;
    }
  }
}

// ==================== IMAGE FALLBACK & LANGUAGE LINKS ====================

function attachImageGuard(img) {
  if (!img) return;
  img.addEventListener('error', () => {
    if (img.getAttribute('src')) {
      img.classList.add('is-broken');
    }
  });
  img.addEventListener('load', () => {
    img.classList.remove('is-broken');
  });
  if (img.getAttribute('src') && img.complete && img.naturalWidth === 0) {
    img.classList.add('is-broken');
  }
}

function initImageErrorHandling() {
  const images = document.querySelectorAll('img');
  for (const img of images) attachImageGuard(img);
}

function initLangLinks() {
  for (const link of el.langLinks) {
    const rawHref = link.getAttribute('href') || '/';
    link.dataset.baseHref = rawHref.split('#')[0];
    link.addEventListener('click', () => {
      const hash = window.location.hash || '';
      const base = link.dataset.baseHref || '/';
      link.setAttribute('href', hash ? `${base}${hash}` : base);
    });
  }
}

function syncLangLinks() {
  const hash = window.location.hash || '';
  for (const link of el.langLinks) {
    const base = link.dataset.baseHref || (link.getAttribute('href') || '/').split('#')[0];
    link.setAttribute('href', hash ? `${base}${hash}` : base);
  }
}

// ==================== WOODCUT DECK FAN & ROLE LEDGER ====================

function initRoleListDom() {
  el.roleList.innerHTML = ROLE_ORDER.map((key) => {
    const roleMeta = ROLES[key];
    const roleText = S.roles[key];
    const isWolves = roleMeta.team === 'wolves';
    const teamLabel = isWolves ? S.teams.wolves : S.teams.village;
    return `
      <li class="role-row" data-role="${key}">
        <div class="role-info">
          <div class="role-emblem ${isWolves ? 'is-wolves' : 'is-village'}" aria-hidden="true">
            ${ROLE_ICONS[key]}
          </div>
          <div class="role-meta">
            <div class="role-name">${roleText.name}</div>
            <div class="role-team ${isWolves ? 'is-wolves' : 'is-village'}">${teamLabel}</div>
          </div>
        </div>
        <div class="stepper">
          <button type="button" class="step-btn" data-role-step="${key}" data-delta="-1" aria-label="${S.setup.removeRole(roleText.name)}">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>
          </button>
          <span class="role-qty serif-num" data-role-qty="${key}">0</span>
          <button type="button" class="step-btn" data-role-step="${key}" data-delta="1" aria-label="${S.setup.addRole(roleText.name)}">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          </button>
        </div>
        <p class="role-limit-note" data-role-limit="${key}" hidden></p>
      </li>
    `;
  }).join('');
}

function createFanCardNode(key) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fan-card';
  btn.dataset.role = key;
  btn.innerHTML = `
    <span class="fan-card-under fan-card-under-2" aria-hidden="true" hidden></span>
    <span class="fan-card-under fan-card-under-1" aria-hidden="true" hidden></span>
    <span class="fan-card-face">
      <img class="fan-card-art" src="${getRoleThumbUrl(key)}" alt="" width="240" height="320" decoding="async" draggable="false" />
      <span class="fan-card-head">
        <span class="fan-card-title">${S.roles[key].name}</span>
        <span class="fan-card-qty">×1</span>
      </span>
    </span>
  `;
  attachImageGuard(btn.querySelector('.fan-card-art'));
  return btn;
}

function spawnFanGhost(key, slot, mode) {
  if (REDUCED_MOTION.matches) return;
  const ghost = document.createElement('div');
  ghost.className = `fan-ghost ${mode === 'in' ? 'is-tucking' : 'is-leaving'}`;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.setProperty('--fan-w', `${slot.w}px`);
  ghost.style.setProperty('--fan-h', `${slot.h}px`);
  ghost.style.setProperty('--fan-bottom', `${slot.bottom}px`);
  ghost.style.setProperty('--fan-x', `${slot.x.toFixed(1)}px`);
  ghost.style.setProperty('--fan-y', `${slot.y.toFixed(1)}px`);
  ghost.style.setProperty('--fan-angle', `${slot.angle.toFixed(2)}deg`);
  ghost.innerHTML = `<span class="fan-card-face"><img class="fan-card-art" src="${getRoleThumbUrl(key)}" alt="" width="240" height="320" draggable="false" /></span>`;
  el.deckFan.appendChild(ghost);
  const cleanup = () => ghost.remove();
  ghost.addEventListener('animationend', cleanup, { once: true });
  window.setTimeout(cleanup, 340);
}

function computeRowArc({ count, containerWidth, cardW, cardH, maxAngle, archDrop, preferredStep, bottomOffset, zBase }) {
  if (count <= 0) return [];
  if (count === 1) {
    return [{ x: 0, y: 0, angle: 0, w: cardW, h: cardH, bottom: bottomOffset, z: zBase }];
  }
  const rad = (maxAngle * Math.PI) / 180;
  const rotSwing = Math.sin(rad) * cardH;
  const rotatedWidth = cardW * Math.cos(rad);
  const edgeMargin = containerWidth < 350 ? 4 : 10;
  const safeSpan = Math.max(80, containerWidth - rotatedWidth - rotSwing * 2 - edgeMargin);
  const maxSpan = Math.min(safeSpan, (count - 1) * preferredStep);
  const halfSpan = maxSpan / 2;

  const slots = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i / (count - 1)) * 2 - 1; // -1 .. +1
    slots.push({
      x: t * halfSpan,
      y: t * t * archDrop,
      angle: t * maxAngle,
      w: cardW,
      h: cardH,
      bottom: bottomOffset,
      z: zBase + i,
    });
  }
  return slots;
}

function computeFanLayout(count, containerWidth) {
  const isDesktop = containerWidth >= 820;
  const isTablet = containerWidth >= 560 && containerWidth < 820;
  const isMobile = !isDesktop && !isTablet;
  const isShortMobile = isMobile && window.innerHeight <= 700;

  if (count === 0) {
    return { height: 140, slots: [], twoTier: false };
  }

  // Mobile with 6-7 cards (e.g. 11..20 players): natural two-tier hand spread so EVERY card's name & badge stays 100% uncovered
  if (isMobile && count >= 6) {
    const backCount = 3;
    const frontCount = count - backCount;
    const isNarrow = containerWidth < 350;
    const backW = isNarrow ? 92 : isShortMobile ? 96 : containerWidth < 360 ? 102 : 110;
    const backH = Math.round((backW * 4) / 3);
    const frontW = isNarrow ? 76 : isShortMobile ? 90 : containerWidth < 360 ? 94 : 100;
    const frontH = Math.round((frontW * 4) / 3);
    const backBottom = isNarrow ? 76 : isShortMobile ? 78 : 90;
    const frontBottom = isNarrow ? 8 : 10;

    const backSlots = computeRowArc({
      count: backCount,
      containerWidth,
      cardW: backW,
      cardH: backH,
      maxAngle: isNarrow ? 5 : 8,
      archDrop: isNarrow ? 5 : 8,
      preferredStep: isNarrow ? backW + 6 : backW + 10,
      bottomOffset: backBottom,
      zBase: 1,
    });

    const frontSlots = computeRowArc({
      count: frontCount,
      containerWidth,
      cardW: frontW,
      cardH: frontH,
      maxAngle: isNarrow ? 2 : 9.5,
      archDrop: isNarrow ? 4 : 10,
      preferredStep: isNarrow ? frontW + 2 : frontW + 2,
      bottomOffset: frontBottom,
      zBase: 12,
    });

    const totalHeight = backBottom + backH + 16;
    return {
      height: totalHeight,
      slots: [...backSlots, ...frontSlots],
      twoTier: true,
    };
  }

  // Single sweeping fan arc (Mobile 1-5 cards, Tablet 1-7 cards, Desktop 1-7 cards)
  let cardW;
  let maxAngle;
  let archDrop;
  let preferredStep;

  if (isDesktop) {
    const dense = count >= 6;
    cardW = dense ? 148 : 166;
    maxAngle = count <= 1 ? 0 : dense ? 13.5 : Math.min(12.5, 3.5 + count * 1.8);
    archDrop = dense ? 28 : 24;
    preferredStep = dense ? 124 : 150;
  } else if (isTablet) {
    const dense = count >= 6;
    cardW = dense ? 114 : 136;
    maxAngle = count <= 1 ? 0 : Math.min(12, 3.5 + count * 1.6);
    archDrop = dense ? 20 : 18;
    preferredStep = dense ? 94 : 114;
  } else {
    if (count <= 3) {
      cardW = isShortMobile ? 110 : containerWidth < 375 ? 114 : 122;
      maxAngle = count <= 1 ? 0 : 8.5;
      archDrop = isShortMobile ? 12 : 16;
      preferredStep = cardW - 6;
    } else if (count === 4) {
      cardW = isShortMobile ? 104 : containerWidth < 375 ? 108 : 116;
      maxAngle = 9;
      archDrop = isShortMobile ? 13 : 16;
      preferredStep = Math.round(cardW * 0.72);
    } else {
      // 5 cards on mobile: keep step > cardW * 0.52 so every card's center, title & badge are fully exposed
      cardW = isShortMobile ? 96 : containerWidth < 375 ? 98 : 112;
      maxAngle = 7.5;
      archDrop = isShortMobile ? 12 : 16;
      preferredStep = Math.round(cardW * 0.62);
    }
  }

  const cardH = Math.round((cardW * 4) / 3);
  const bottomOffset = 10;
  const slots = computeRowArc({
    count,
    containerWidth,
    cardW,
    cardH,
    maxAngle,
    archDrop,
    preferredStep,
    bottomOffset,
    zBase: 1,
  });

  return {
    height: cardH + archDrop + bottomOffset + 12,
    slots,
    twoTier: false,
  };
}

function renderDeckFan({ animateDiff = false } = {}) {
  const activeRoles = ROLE_ORDER.filter((k) => state.counts[k] > 0);
  const containerWidth = el.deckFan.clientWidth || (DESKTOP_MQ.matches ? 940 : 366);
  const layout = computeFanLayout(activeRoles.length, containerWidth);

  el.deckFan.classList.toggle('is-two-tier', layout.twoTier);
  el.deckFan.style.setProperty('--fan-height', `${layout.height}px`);
  el.fanEmptyNote.hidden = activeRoles.length > 0;

  const selectedIndex = state.selectedRole ? activeRoles.indexOf(state.selectedRole) : -1;

  // Remove cards whose count dropped to 0 (with smooth draw-out ghost)
  for (const [key, node] of Array.from(fanCardEls.entries())) {
    if (state.counts[key] <= 0) {
      if (animateDiff && lastFanCounts[key] > 0) {
        const prevSlot = {
          w: parseFloat(node.style.getPropertyValue('--fan-w')) || 114,
          h: parseFloat(node.style.getPropertyValue('--fan-h')) || 152,
          bottom: parseFloat(node.style.getPropertyValue('--fan-bottom')) || 10,
          x: parseFloat(node.style.getPropertyValue('--fan-x')) || 0,
          y: parseFloat(node.style.getPropertyValue('--fan-y')) || 0,
          angle: parseFloat(node.style.getPropertyValue('--fan-angle')) || 0,
        };
        spawnFanGhost(key, prevSlot, 'out');
      }
      node.remove();
      fanCardEls.delete(key);
    }
  }

  // Add / update remaining active role stacks in canonical ROLE_ORDER
  activeRoles.forEach((key, idx) => {
    const qty = state.counts[key];
    const prevQty = lastFanCounts[key] || 0;
    const slot = layout.slots[idx];

    let node = fanCardEls.get(key);
    const isNewCard = !node;
    if (!node) {
      node = createFanCardNode(key);
      fanCardEls.set(key, node);
      el.deckFan.appendChild(node);
    }

    // Gently part adjacent cards on single-row fan when one card is lifted
    let nudge = 0;
    if (!layout.twoTier && selectedIndex !== -1 && idx !== selectedIndex) {
      const dist = idx - selectedIndex;
      if (dist === -1) nudge = -8;
      else if (dist === 1) nudge = 8;
      else if (dist < -1) nudge = -3;
      else nudge = 3;
    }

    node.style.setProperty('--fan-w', `${slot.w}px`);
    node.style.setProperty('--fan-h', `${slot.h}px`);
    node.style.setProperty('--fan-bottom', `${slot.bottom}px`);
    node.style.setProperty('--fan-x', `${slot.x.toFixed(1)}px`);
    node.style.setProperty('--fan-y', `${slot.y.toFixed(1)}px`);
    node.style.setProperty('--fan-angle', `${slot.angle.toFixed(2)}deg`);
    node.style.setProperty('--fan-nudge', `${nudge}px`);
    node.style.setProperty('--fan-z', String(slot.z));
    node.dataset.count = String(qty);

    const roleName = S.roles[key].name;
    node.setAttribute('aria-label', S.setup.cardBtnAria(roleName, qty));
    node.setAttribute('aria-pressed', state.selectedRole === key ? 'true' : 'false');
    node.classList.toggle('is-selected', state.selectedRole === key);

    const qtyBadge = node.querySelector('.fan-card-qty');
    qtyBadge.textContent = `×${qty}`;
    qtyBadge.classList.toggle('is-multi', qty > 1);

    const under1 = node.querySelector('.fan-card-under-1');
    const under2 = node.querySelector('.fan-card-under-2');
    under1.hidden = qty < 2;
    under2.hidden = qty < 3;

    if (animateDiff && !REDUCED_MOTION.matches) {
      const ghostSlot =
        state.selectedRole === key
          ? { ...slot, y: slot.y - 18, angle: slot.angle * 0.3 }
          : slot;
      if (isNewCard && prevQty === 0) {
        node.classList.remove('is-entering');
        void node.offsetWidth;
        node.classList.add('is-entering');
        const clearEnter = () => node.classList.remove('is-entering');
        node.addEventListener('animationend', clearEnter, { once: true });
        window.setTimeout(clearEnter, 360);
      } else if (qty > prevQty && prevQty > 0) {
        spawnFanGhost(key, ghostSlot, 'in');
        node.classList.remove('is-bumping');
        void node.offsetWidth;
        node.classList.add('is-bumping');
        const clearBump = () => node.classList.remove('is-bumping');
        node.addEventListener('animationend', clearBump, { once: true });
        window.setTimeout(clearBump, 300);
      } else if (qty < prevQty && qty > 0) {
        spawnFanGhost(key, ghostSlot, 'out');
      }
    }
  });

  // Ensure DOM tab order matches visual order ONLY if order actually changed (never restart animations)
  let orderMatches = el.deckFan.children.length === activeRoles.length;
  if (orderMatches) {
    for (let i = 0; i < activeRoles.length; i += 1) {
      if (el.deckFan.children[i] !== fanCardEls.get(activeRoles[i])) {
        orderMatches = false;
        break;
      }
    }
  }
  if (!orderMatches) {
    for (const key of activeRoles) {
      const node = fanCardEls.get(key);
      if (node) el.deckFan.appendChild(node);
    }
  }

  lastFanCounts = { ...state.counts };
}

function renderCardInspector() {
  const key = state.selectedRole;
  if (!key) {
    el.cardInspector.hidden = true;
    return;
  }
  const roleMeta = ROLES[key];
  const roleText = S.roles[key];
  const qty = state.counts[key];
  const maxAllowed = maxCountForRole(key, state.players);
  const limitReason = getRoleLimitReason(key, state.players, qty);
  const isWolves = roleMeta.team === 'wolves';

  el.cardInspector.hidden = false;
  el.inspectorRoleName.textContent = roleText.name;
  el.inspectorRoleTeam.textContent = isWolves ? S.teams.wolves : S.teams.village;
  el.inspectorRoleTeam.className = `inspector-team ${isWolves ? 'is-wolves' : 'is-village'}`;
  el.inspectorRoleTip.textContent = roleText.tip;
  el.inspectorQty.textContent = String(qty);
  el.inspectorMinus.disabled = qty <= 0;
  el.inspectorPlus.disabled = qty >= maxAllowed;
  el.inspectorMinus.setAttribute('aria-label', S.setup.removeRole(roleText.name));
  el.inspectorPlus.setAttribute('aria-label', S.setup.addRole(roleText.name));
  if (el.inspectorLimitNote) {
    el.inspectorLimitNote.hidden = !limitReason;
    el.inspectorLimitNote.textContent = limitReason;
  }
}

function animatePlayerCountTick(direction) {
  if (REDUCED_MOTION.matches || !direction) return;
  const cls = direction > 0 ? 'is-tick-up' : 'is-tick-down';
  el.playerCountValue.classList.remove('is-tick-up', 'is-tick-down');
  void el.playerCountValue.offsetWidth;
  el.playerCountValue.classList.add(cls);
}

function renderSetup({ animateFan = false, countDir = 0 } = {}) {
  el.playerCountValue.textContent = String(state.players);
  if (countDir !== 0) animatePlayerCountTick(countDir);
  el.playersMinus.disabled = state.players <= MIN_PLAYERS;
  el.playersPlus.disabled = state.players >= MAX_PLAYERS;

  const check = validateDeck(state.players, state.counts);
  el.rosterTally.textContent = S.setup.rosterTally(check.totalAssigned, state.players);
  el.rosterTally.classList.toggle('is-mismatch', !check.ok);

  el.resetBoardBtn.hidden = isRecommendedBoard(state.players, state.counts);

  el.roleDrawer.dataset.open = state.roleDrawerOpen ? 'true' : 'false';
  el.toggleRoleDrawerBtn.setAttribute('aria-expanded', state.roleDrawerOpen ? 'true' : 'false');
  el.toggleRoleDrawerBtn.textContent = state.roleDrawerOpen
    ? S.setup.allRolesClose
    : S.setup.allRolesOpen;

  for (const key of ROLE_ORDER) {
    const qty = state.counts[key];
    const maxAllowed = maxCountForRole(key, state.players);
    const limitReason = getRoleLimitReason(key, state.players, qty);
    const row = el.roleList.querySelector(`[data-role="${key}"]`);
    if (!row) continue;
    row.classList.toggle('is-zero', qty === 0);
    row.classList.toggle('is-selected', state.selectedRole === key);
    row.querySelector(`[data-role-qty="${key}"]`).textContent = String(qty);
    row.querySelector(`[data-role-step="${key}"][data-delta="-1"]`).disabled = qty <= 0;
    row.querySelector(`[data-role-step="${key}"][data-delta="1"]`).disabled = qty >= maxAllowed;
    const limitNode = row.querySelector(`[data-role-limit="${key}"]`);
    if (limitNode) {
      limitNode.hidden = !limitReason;
      limitNode.textContent = limitReason;
    }
  }

  renderDeckFan({ animateDiff: animateFan });
  renderCardInspector();

  el.setupError.hidden = check.ok;
  el.setupError.textContent = check.reason;
  el.dealBtn.disabled = !check.ok;
  el.dealBtn.textContent = S.setup.dealBtn(state.players);
}

// ==================== SHUFFLE SEQUENCE (~600ms, SKIPPABLE) ====================

function cancelShuffle() {
  shuffleSeq += 1;
  if (shuffleTimer !== null) {
    window.clearTimeout(shuffleTimer);
    shuffleTimer = null;
  }
  el.hostShuffleView.classList.remove('is-shuffling');
}

function finishShuffleToDeal() {
  cancelShuffle();
  if (state.mode !== 'host' || state.seats.length === 0) return;
  state.hostScreen = 'deal';
  saveSession();
  pushHostHistory('deal', state.currentIndex + 1);
  renderView({ scrollTop: true, animateDealEnter: true });
}

function beginShuffleSequence() {
  cancelShuffle();
  if (REDUCED_MOTION.matches) {
    finishShuffleToDeal();
    return;
  }
  const seq = (shuffleSeq += 1);
  state.hostScreen = 'shuffle';
  el.shuffleSubcopy.textContent = S.shuffle.subcopy(state.seats.length);
  renderView({ scrollTop: true });
  el.hostShuffleView.classList.remove('is-shuffling');
  void el.hostShuffleView.offsetWidth;
  el.hostShuffleView.classList.add('is-shuffling');

  shuffleTimer = window.setTimeout(() => {
    shuffleTimer = null;
    if (seq !== shuffleSeq) return;
    finishShuffleToDeal();
  }, 620);
}

// ==================== DEALING STACK + SEATED TABLE RING ====================

/**
 * Place N seats at uniform arc-length around an ellipse starting at 12 o'clock clockwise,
 * preventing tight vertical bunching on the left/right ends of wide mobile ovals.
 */
function sampleUniformEllipsePoints(total, widthPx, heightPx, rxPct, ryPct) {
  const a = (widthPx * rxPct) / 100;
  const b = (heightPx * ryPct) / 100;
  const samples = 720;
  const cumLen = new Float64Array(samples + 1);
  let prevX = a * Math.cos(-Math.PI / 2);
  let prevY = b * Math.sin(-Math.PI / 2);

  for (let i = 1; i <= samples; i += 1) {
    const theta = -Math.PI / 2 + (i / samples) * Math.PI * 2;
    const x = a * Math.cos(theta);
    const y = b * Math.sin(theta);
    cumLen[i] = cumLen[i - 1] + Math.hypot(x - prevX, y - prevY);
    prevX = x;
    prevY = y;
  }

  const perimeter = cumLen[samples];
  const points = [];
  let cursor = 0;

  for (let idx = 0; idx < total; idx += 1) {
    const targetLen = (idx / total) * perimeter;
    while (cursor < samples && cumLen[cursor + 1] < targetLen) {
      cursor += 1;
    }
    const segLen = Math.max(1e-6, cumLen[cursor + 1] - cumLen[cursor]);
    const frac = (targetLen - cumLen[cursor]) / segLen;
    const theta = -Math.PI / 2 + ((cursor + frac) / samples) * Math.PI * 2;
    points.push({
      xPct: 50 + rxPct * Math.cos(theta),
      yPct: 50 + ryPct * Math.sin(theta),
    });
  }
  return points;
}

function renderTableRing(total, currentIndex, { justLandedSeat = null } = {}) {
  const isDense = total > 12;
  const isDesktop = DESKTOP_MQ.matches;
  const counterText = S.deal.seatCounter(currentIndex + 1, total);

  el.seatPips.classList.toggle('is-dense', isDense);
  el.seatPips.setAttribute('aria-valuemin', '1');
  el.seatPips.setAttribute('aria-valuemax', String(total));
  el.seatPips.setAttribute('aria-valuenow', String(currentIndex + 1));
  el.seatPips.setAttribute('aria-valuetext', counterText);

  const ringW = el.seatPips.clientWidth || (isDesktop ? (isDense ? 332 : 312) : 344);
  const ringH = el.seatPips.clientHeight || (isDesktop ? (isDense ? 222 : 196) : isDense ? 134 : 112);
  const rootFont = parseFloat(getComputedStyle(ROOT_EL).fontSize) || 16;
  const nodeRadius = ((isDense ? 1.35 : 1.55) * rootFont) / 2;
  const maxRx = Math.max(28, ((ringW / 2 - nodeRadius - 4) / ringW) * 100);
  const maxRy = Math.max(26, ((ringH / 2 - nodeRadius - 4) / ringH) * 100);
  const rx = Math.min(isDesktop ? 42.5 : 44.5, maxRx);
  const ry = Math.min(isDesktop ? 41 : isDense ? 41 : 38, maxRy);
  const pts = sampleUniformEllipsePoints(total, ringW, ringH, rx, ry);

  const nodes = state.seats
    .map((s, idx) => {
      const pt = pts[idx];
      const cls = ['seat-node'];
      if (idx < currentIndex || s.shownHere) cls.push('is-passed');
      if (idx === currentIndex) cls.push('is-current');
      if (justLandedSeat !== null && s.seat === justLandedSeat) cls.push('is-landed');
      return `<span class="${cls.join(' ')}" data-ring-seat="${s.seat}" style="inset-inline-start:${pt.xPct.toFixed(2)}%;inset-block-start:${pt.yPct.toFixed(2)}%" aria-hidden="true">${s.seat}</span>`;
    })
    .join('');

  el.seatPips.innerHTML = `<div class="table-ring-surface serif-num" aria-hidden="true">${currentIndex + 1} / ${total}</div>${nodes}`;
}

async function renderDealCard({ animateEnter = false, justLandedSeat = null } = {}) {
  const seatObj = state.seats[state.currentIndex];
  if (!seatObj) return;

  const total = state.seats.length;
  const remainingAfter = total - 1 - state.currentIndex;
  const seatUrl = buildSeatUrl(seatObj.token);
  const counterText = S.deal.seatCounter(seatObj.seat, total);

  el.dealSeatTitle.textContent = counterText;
  el.cardSeatPlate.textContent = S.deal.seatPlate(seatObj.seat);
  el.cardSeenMark.hidden = !seatObj.shownHere;
  el.qrCaption.textContent = S.deal.qrCaption(seatObj.seat);
  el.activeDealCard.setAttribute('aria-label', S.deal.cardAria(seatObj.seat));
  el.activeDealCard.dataset.seat = String(seatObj.seat);
  el.activeDealCard.dataset.url = seatUrl;

  const isLast = state.currentIndex === total - 1;
  el.swipeCue.textContent = isLast ? S.deal.swipeFinish : S.deal.swipeNext;
  el.prevSeatBtn.disabled = state.currentIndex === 0;
  el.nextSeatLabel.textContent = isLast ? S.deal.finishDealing : S.deal.nextSeat;

  el.deckStack.classList.remove('is-promoting');
  applyStackGhostArt();
  const ghost1 = el.deckStack.querySelector('.stack-ghost-1');
  const ghost2 = el.deckStack.querySelector('.stack-ghost-2');
  ghost1.classList.toggle('is-empty', remainingAfter < 1);
  ghost2.classList.toggle('is-empty', remainingAfter < 2);

  renderTableRing(total, state.currentIndex, { justLandedSeat });

  el.activeDealCard.style.transform = '';
  el.activeDealCard.style.opacity = '';
  el.activeDealCard.style.removeProperty('--throw-x');
  el.activeDealCard.style.removeProperty('--throw-rot');
  el.activeDealCard.classList.remove(
    'is-leaving-up',
    'is-leaving-left',
    'is-leaving-right',
    'is-dragging',
    'is-entering',
  );
  if (animateEnter && !REDUCED_MOTION.matches) {
    void el.activeDealCard.offsetWidth;
    el.activeDealCard.classList.add('is-entering');
  }

  const seq = (state.qrRenderSeq += 1);
  try {
    const qrcodeFactory = await loadQrFactory();
    if (seq !== state.qrRenderSeq) return;
    el.seatQrBox.innerHTML = renderQrSvg(qrcodeFactory, seatUrl, S.deal.qrAria(seatObj.seat));
  } catch {
    if (seq !== state.qrRenderSeq) return;
    el.seatQrBox.innerHTML = '';
    const errWrap = document.createElement('div');
    errWrap.className = 'qr-error-box';
    errWrap.setAttribute('role', 'alert');
    const msg = document.createElement('p');
    msg.textContent = S.deal.qrLoadError;
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'qr-retry-btn';
    retryBtn.textContent = S.deal.qrRetry;
    retryBtn.addEventListener('click', () => {
      void renderDealCard();
    });
    errWrap.append(msg, retryBtn);
    el.seatQrBox.appendChild(errWrap);
  }
}

function renderHostPass() {
  const seatObj = state.seats[state.currentIndex];
  if (!seatObj) return;
  const isLast = state.currentIndex === state.seats.length - 1;

  el.passSeatLabel.textContent = S.pass.badge(seatObj.seat);
  el.passHeading.textContent = S.pass.heading(seatObj.seat);
  el.hostPeekCard.setAttribute('aria-label', S.pass.cardAria(seatObj.seat));
  el.hostDonePassBtn.textContent = isLast ? S.pass.doneFinish : S.pass.doneNext;

  setHostPeekRevealed(false, { instant: true });
  scheduleIdle(preloadAllRoleImages, 40);
}

// ==================== COMPLETE VIEW & NARRATOR AUDIO PREVIEW ====================

const PLAY_ICON_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>';
const PAUSE_ICON_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

let narratorAudio = null;
let narratorLoadedSrc = '';

function formatSeconds(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function getSelectedAudioUrl() {
  const rel = META.audioFiles?.[state.narratorVoice] || META.audioFiles?.keeper || 'audio/en-keeper.m4a';
  return `${ASSET_PREFIX}${rel}`;
}

function syncNarratorUi({ playing = false, loading = false, errorMsg = '' } = {}) {
  const isKeeper = state.narratorVoice === 'keeper';
  el.voiceKeeperBtn.classList.toggle('is-active', isKeeper);
  el.voiceKeeperBtn.setAttribute('aria-pressed', isKeeper ? 'true' : 'false');
  el.voiceCroneBtn.classList.toggle('is-active', !isKeeper);
  el.voiceCroneBtn.setAttribute('aria-pressed', !isKeeper ? 'true' : 'false');

  el.narratorPlayBtn.classList.toggle('is-playing', playing);
  el.narratorPlayBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
  el.narratorPlayIcon.innerHTML = playing ? PAUSE_ICON_SVG : PLAY_ICON_SVG;
  el.narratorPlayLabel.textContent = loading
    ? S.complete.loadingPreview
    : playing
      ? S.complete.pausePreview
      : S.complete.playPreview;

  if (errorMsg) {
    el.narratorStatus.hidden = false;
    el.narratorStatus.textContent = errorMsg;
  } else {
    el.narratorStatus.hidden = true;
    el.narratorStatus.textContent = '';
  }

  const cur = narratorAudio && narratorLoadedSrc === getSelectedAudioUrl() ? narratorAudio.currentTime || 0 : 0;
  const dur =
    narratorAudio && narratorLoadedSrc === getSelectedAudioUrl() && Number.isFinite(narratorAudio.duration) && narratorAudio.duration > 0
      ? narratorAudio.duration
      : 10;
  const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
  el.narratorProgressFill.style.width = `${pct.toFixed(1)}%`;
  el.narratorTime.textContent = `${formatSeconds(cur)} / ${formatSeconds(dur)}`;
}

function safeResetAudioTime(audio) {
  if (!audio || audio.readyState === 0) return;
  try {
    audio.currentTime = 0;
  } catch {
    // Ignore InvalidStateError on iOS Safari when media metadata is not ready
  }
}

function stopNarratorAudio() {
  if (narratorAudio) {
    try {
      narratorAudio.pause();
    } catch {
      // Ignore audio pause errors
    }
    safeResetAudioTime(narratorAudio);
  }
  syncNarratorUi({ playing: false });
}

function ensureNarratorAudio() {
  if (narratorAudio) return narratorAudio;
  const audio = new Audio();
  audio.preload = 'none';
  audio.addEventListener('timeupdate', () => {
    syncNarratorUi({ playing: !audio.paused && !audio.ended });
  });
  audio.addEventListener('loadedmetadata', () => {
    syncNarratorUi({ playing: !audio.paused && !audio.ended });
  });
  audio.addEventListener('ended', () => {
    safeResetAudioTime(audio);
    syncNarratorUi({ playing: false });
  });
  audio.addEventListener('error', () => {
    narratorLoadedSrc = '';
    syncNarratorUi({ playing: false, errorMsg: S.complete.audioError });
  });
  narratorAudio = audio;
  return audio;
}

async function toggleNarratorPreview() {
  const targetUrl = getSelectedAudioUrl();
  const audio = ensureNarratorAudio();

  if (narratorLoadedSrc === targetUrl && !audio.paused && !audio.ended) {
    audio.pause();
    syncNarratorUi({ playing: false });
    return;
  }

  if (narratorLoadedSrc !== targetUrl) {
    audio.pause();
    audio.src = targetUrl;
    narratorLoadedSrc = targetUrl;
    syncNarratorUi({ loading: true });
  }

  try {
    await audio.play();
    syncNarratorUi({ playing: true });
  } catch {
    syncNarratorUi({ playing: false, errorMsg: S.complete.audioError });
  }
}

function selectNarratorVoice(voice) {
  if (voice !== 'keeper' && voice !== 'crone') return;
  if (state.narratorVoice === voice) return;
  const wasPlaying = Boolean(narratorAudio && !narratorAudio.paused && !narratorAudio.ended);
  state.narratorVoice = voice;
  if (narratorAudio) {
    narratorAudio.pause();
    safeResetAudioTime(narratorAudio);
  }
  narratorLoadedSrc = '';
  syncNarratorUi({ playing: false });
  if (wasPlaying) {
    void toggleNarratorPreview();
  }
}

function renderComplete() {
  const total = state.seatsCleared ? state.players : state.seats.length || state.players;
  el.completeSubtitle.textContent = S.complete.subtitle(total);

  const parts = ROLE_ORDER.filter((k) => state.counts[k] > 0).map((k) =>
    S.complete.ledgerItem(state.counts[k], S.roles[k].name),
  );
  el.completeRosterSummary.textContent = parts.join(' · ');

  if (el.completeGuidePreview) {
    const night1Steps = buildNightGuideSteps(state.counts, 1);
    el.completeGuidePreview.textContent = night1Steps
      .map((st) => S.guide.steps[st.kind]?.title || '')
      .filter(Boolean)
      .join(' → ');
  }

  const cleared = Boolean(state.seatsCleared || state.seats.length === 0);
  if (el.reviewSeatsBtn) el.reviewSeatsBtn.hidden = cleared;
  if (el.reviewSeatsSep) el.reviewSeatsSep.hidden = cleared;
  if (el.clearSeatsBtn) el.clearSeatsBtn.hidden = cleared;
  if (el.seatsClearedNote) el.seatsClearedNote.hidden = !cleared;

  syncNarratorUi({ playing: Boolean(narratorAudio && !narratorAudio.paused && !narratorAudio.ended) });

  if (!state.finishedTracked) {
    state.finishedTracked = true;
    saveSession();
    track('host_finished');
  }
}

// ==================== HUMAN MODERATOR NIGHT GUIDE & TIMER ====================

function clearDiscussionInterval() {
  if (discussionInterval !== null) {
    window.clearInterval(discussionInterval);
    discussionInterval = null;
  }
}

function stopDiscussionTimer() {
  state.timerRunning = false;
  state.timerEndAt = null;
  clearDiscussionInterval();
}

function syncDiscussionTimerFromClock({ notify = false } = {}) {
  if (!state.timerRunning || !Number.isFinite(state.timerEndAt)) return;
  const remainingMs = state.timerEndAt - Date.now();
  if (remainingMs <= 0) {
    stopDiscussionTimer();
    state.timerRemainingSec = 0;
    saveSession();
    if (notify) pulseHaptic(40);
    renderTimerUi();
    return;
  }
  const nextSec = Math.ceil(remainingMs / 1000);
  if (nextSec !== state.timerRemainingSec) {
    state.timerRemainingSec = nextSec;
    renderTimerUi();
  }
}

function ensureDiscussionTimerTicking() {
  if (!state.timerRunning || !Number.isFinite(state.timerEndAt)) return;
  if (discussionInterval !== null) return;
  discussionInterval = window.setInterval(() => {
    syncDiscussionTimerFromClock({ notify: true });
  }, 250);
}

function renderTimerUi() {
  const sec = Math.max(0, state.timerRemainingSec);
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  el.timerDisplay.textContent = `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  el.timerToggleBtn.textContent = state.timerRunning ? S.guide.timerPause : S.guide.timerStart;
  el.timerDoneMsg.hidden = sec > 0;
  for (const btn of el.timerPresetBtns) {
    const m = Number(btn.dataset.timerMin);
    btn.classList.toggle('is-selected', m === state.timerPresetMin);
    btn.setAttribute('aria-pressed', m === state.timerPresetMin ? 'true' : 'false');
  }
}

function setTimerPreset(minutes) {
  stopDiscussionTimer();
  state.timerPresetMin = minutes;
  state.timerRemainingSec = minutes * 60;
  saveSession();
  renderTimerUi();
}

function toggleDiscussionTimer() {
  if (state.timerRunning) {
    if (Number.isFinite(state.timerEndAt)) {
      state.timerRemainingSec = Math.max(0, Math.ceil((state.timerEndAt - Date.now()) / 1000));
    }
    stopDiscussionTimer();
    saveSession();
    renderTimerUi();
    return;
  }
  if (state.timerRemainingSec <= 0) {
    state.timerRemainingSec = state.timerPresetMin * 60;
  }
  state.timerRunning = true;
  state.timerEndAt = Date.now() + state.timerRemainingSec * 1000;
  saveSession();
  renderTimerUi();
  ensureDiscussionTimerTicking();
}

function renderGuide() {
  const steps = buildNightGuideSteps(state.counts, state.guideNight);
  const idx = Math.max(0, Math.min(steps.length - 1, state.guideStepIndex));
  state.guideStepIndex = idx;
  const step = steps[idx];
  const stepText = S.guide.steps[step.kind];

  el.guideNightBadge.textContent = S.guide.nightLabel(state.guideNight);
  el.guideStepCounter.textContent = S.guide.stepCounter(idx + 1, steps.length);

  el.guidePips.setAttribute('aria-label', S.guide.nightLabel(state.guideNight));
  el.guidePips.setAttribute('aria-valuemin', '1');
  el.guidePips.setAttribute('aria-valuemax', String(steps.length));
  el.guidePips.setAttribute('aria-valuenow', String(idx + 1));
  el.guidePips.innerHTML = steps
    .map((_, i) => {
      const cls = ['seat-pip'];
      if (i < idx) cls.push('is-passed');
      if (i === idx) cls.push('is-current');
      return `<span class="${cls.join(' ')}" aria-hidden="true"></span>`;
    })
    .join('');

  const iconKey = step.roleKey || step.kind;
  el.guideStepEmblem.innerHTML = ROLE_ICONS[iconKey] || ROLE_ICONS.dusk;
  el.guideStepEmblem.classList.toggle('is-wolves', step.kind === 'wolves');

  el.guideHeading.textContent = stepText.title;
  el.guideRoleTag.textContent =
    typeof stepText.roleTag === 'function' ? stepText.roleTag(step.wolfCount || 1) : stepText.roleTag;
  el.guideReadAloud.textContent = stepText.readAloud;
  el.guideModCue.textContent = stepText.cue;

  const isDawn = step.kind === 'dawn';
  el.guideDawnExtras.hidden = !isDawn;
  el.guideBody.classList.toggle('has-dawn', isDawn);

  if (isDawn) {
    const notes = [];
    if (step.hasBodyguard && step.hasWitch) notes.push(S.guide.dawnNotes.bodyguardAndWitch);
    if (step.hasCupid) notes.push(S.guide.dawnNotes.cupid);
    if (step.hasHunter) notes.push(S.guide.dawnNotes.hunter);
    notes.push(S.guide.dawnNotes.aliveReminder);
    el.guideDawnNotes.innerHTML = notes.map((n) => `<li>${n}</li>`).join('');
    if (state.timerRunning && Number.isFinite(state.timerEndAt)) {
      syncDiscussionTimerFromClock({ notify: false });
      ensureDiscussionTimerTicking();
    }
    renderTimerUi();
  } else {
    clearDiscussionInterval();
  }

  el.guidePrevBtn.disabled = idx === 0;
  el.guideNextLabel.textContent = isDawn
    ? S.guide.startNextNight(state.guideNight + 1)
    : S.guide.nextStep;
}

// ==================== VIEW ROUTER & FOCUS MANAGEMENT ====================

function scrollToToolTop() {
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function getHeadingForViewKey(viewKey) {
  switch (viewKey) {
    case 'host:setup':
      return el.mainHeading;
    case 'host:shuffle':
      return el.shuffleHeading;
    case 'host:deal':
      return el.dealSeatTitle;
    case 'host:pass':
      return el.passHeading;
    case 'host:complete':
      return el.completeHeading;
    case 'host:guide':
      return el.guideHeading;
    case 'player:active':
      return el.playerSeatHeading;
    case 'player:error':
      return el.playerErrorTitle;
    default:
      return null;
  }
}

function renderView({ scrollTop = false, animateDealEnter = false } = {}) {
  cancelCardAnimation();

  const isPlayer = state.mode === 'player';
  el.siteShell.dataset.mode = state.mode;
  el.seoContent.hidden = isPlayer;

  if (isPlayer || state.hostScreen !== 'complete') {
    stopNarratorAudio();
  }
  if (isPlayer || state.hostScreen !== 'guide') {
    clearDiscussionInterval();
  }
  if (isPlayer || state.hostScreen !== 'shuffle') {
    cancelShuffle();
  }

  el.hostSetupView.hidden = isPlayer || state.hostScreen !== 'setup';
  el.hostShuffleView.hidden = isPlayer || state.hostScreen !== 'shuffle';
  el.hostDealView.hidden = isPlayer || state.hostScreen !== 'deal';
  el.hostPassView.hidden = isPlayer || state.hostScreen !== 'pass';
  el.hostCompleteView.hidden = isPlayer || state.hostScreen !== 'complete';
  el.hostGuideView.hidden = isPlayer || state.hostScreen !== 'guide';

  const playerOk = isPlayer && state.playerResult?.ok === true;
  const playerErr = isPlayer && state.playerResult?.ok === false;
  el.playerActiveView.hidden = !playerOk;
  el.playerErrorView.hidden = !playerErr;

  const nextViewKey = isPlayer
    ? playerOk
      ? 'player:active'
      : 'player:error'
    : `host:${state.hostScreen}`;
  const viewChanged = state.hasRenderedOnce && state.activeViewKey !== nextViewKey;
  state.activeViewKey = nextViewKey;
  state.hasRenderedOnce = true;

  if (scrollTop) scrollToToolTop();

  if (!isPlayer) {
    setPlayerPeekRevealed(false, { instant: true });
    if (state.hostScreen === 'setup') renderSetup();
    if (state.hostScreen === 'deal') void renderDealCard({ animateEnter: animateDealEnter });
    if (state.hostScreen === 'pass') renderHostPass();
    if (state.hostScreen === 'complete') renderComplete();
    if (state.hostScreen === 'guide') renderGuide();
  } else {
    setHostPeekRevealed(false, { instant: true });
    if (playerOk) {
      renderPlayerActive(state.playerResult);
    } else if (playerErr) {
      renderPlayerError(state.playerResult);
    }
  }

  if (viewChanged) {
    const heading = getHeadingForViewKey(nextViewKey);
    if (heading && typeof heading.focus === 'function') {
      heading.focus({ preventScroll: true });
    }
  }
}

function renderPlayerActive(payload) {
  el.playerSeatHeading.textContent = S.player.seatHeading(payload.seat, payload.total);
  el.playerTuckedTitle.textContent = S.player.tuckedTitle(payload.seat);
  el.playerAckBtn.hidden = !state.playerHasPeeked;
  el.playerHostPrompt.hidden = !state.playerHasPeeked;
  el.playerLiveWrap.hidden = state.playerTucked;
  el.playerSubcopy.hidden = state.playerTucked;
  el.playerTuckedView.hidden = !state.playerTucked;
  setPlayerPeekRevealed(false, { instant: true });
  scheduleIdle(preloadAllRoleImages, 40);
}

function renderPlayerError(result) {
  setPlayerPeekRevealed(false, { instant: true });
  if (result.error === 'unsupported_version') {
    el.playerErrorTitle.textContent = S.player.errorVersionTitle;
    el.playerErrorBody.textContent = S.player.errorVersionBody;
  } else {
    el.playerErrorTitle.textContent = S.player.errorInvalidTitle;
    el.playerErrorBody.textContent = S.player.errorInvalidBody;
  }
}

// ==================== HOLD-TO-PEEL INTERACTIONS (AIRTIGHT PRIVACY + SMOOTH TRACKING) ====================

function resetPeelVars(card) {
  card.classList.remove('is-peeling');
  card.style.removeProperty('--peel-tx');
  card.style.removeProperty('--peel-ty');
  card.style.removeProperty('--peel-rx');
  card.style.removeProperty('--peel-rz');
  card.style.removeProperty('--card-rx');
  card.style.removeProperty('--card-ry');
}

function updatePeelTracking(card, clientX, clientY, { enableDragMode = false } = {}) {
  if (REDUCED_MOTION.matches) return;
  const rect = card.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  // Lifting upward increases peel clearance while staying tightly within the card stage
  const liftFactor = 1 - ny * 0.35; // 0.65 .. 1.0
  const tx = -4 - (1 - nx) * 8;
  const ty = -(18 + liftFactor * 12);
  const rx = 56 + liftFactor * 14;
  const rz = -7 - (1 - nx) * 6;
  const cardRx = (0.5 - ny) * 4.5;
  const cardRy = (nx - 0.5) * 5.5;

  if (enableDragMode) {
    card.classList.add('is-peeling');
  }
  card.style.setProperty('--peel-tx', `${tx.toFixed(1)}%`);
  card.style.setProperty('--peel-ty', `${ty.toFixed(1)}%`);
  card.style.setProperty('--peel-rx', `${rx.toFixed(1)}deg`);
  card.style.setProperty('--peel-rz', `${rz.toFixed(1)}deg`);
  card.style.setProperty('--card-rx', `${cardRx.toFixed(2)}deg`);
  card.style.setProperty('--card-ry', `${cardRy.toFixed(2)}deg`);
}

function clearPeekDom(cfg, { instant = false } = {}) {
  const wasRevealed = cfg.card.classList.contains('is-revealed');
  cfg.clearCoverTimer();
  resetPeelVars(cfg.card);
  cfg.card.classList.remove('is-revealed', 'is-covering');
  cfg.front.setAttribute('aria-hidden', 'true');
  cfg.art.removeAttribute('src');
  cfg.art.alt = '';
  cfg.art.classList.remove('is-broken');
  cfg.roleName.textContent = '';
  cfg.roleFaction.textContent = '';
  cfg.roleFaction.className = 'faction-tag';
  cfg.roleTip.textContent = '';
  cfg.readout.classList.remove('is-revealed');
  cfg.hiddenBox.hidden = false;
  cfg.shownBox.hidden = true;
  cfg.holdBtn.classList.remove('is-holding');
  cfg.holdBtn.textContent = cfg.holdLabel;
  cfg.card.setAttribute('aria-pressed', 'false');
  cfg.holdBtn.setAttribute('aria-pressed', 'false');

  if (wasRevealed && !instant && !REDUCED_MOTION.matches) {
    void cfg.card.offsetWidth;
    cfg.card.classList.add('is-covering');
    cfg.setCoverTimer(
      window.setTimeout(() => {
        cfg.card.classList.remove('is-covering');
      }, 210),
    );
  }
}

function revealPeekDom(cfg, roleKey) {
  const roleMeta = ROLES[roleKey];
  const roleText = S.roles[roleKey];
  if (!roleMeta || !roleText) return false;
  const isWolves = roleMeta.team === 'wolves';

  cfg.clearCoverTimer();
  cfg.card.classList.remove('is-covering');
  cfg.art.classList.toggle('is-broken', failedRoleImages.has(roleKey));
  cfg.art.src = `${ASSET_PREFIX}img/role_${roleKey}.jpg`;
  cfg.art.alt = S.player.roleCardAlt(roleText.name);
  cfg.front.setAttribute('aria-hidden', 'false');

  cfg.roleName.textContent = roleText.name;
  cfg.roleFaction.textContent = isWolves ? S.teams.wolves : S.teams.village;
  cfg.roleFaction.className = `faction-tag ${isWolves ? 'is-wolves' : 'is-village'}`;
  cfg.roleTip.textContent = roleText.tip;

  cfg.card.classList.add('is-revealed');
  cfg.readout.classList.add('is-revealed');
  cfg.hiddenBox.hidden = true;
  cfg.shownBox.hidden = false;
  cfg.holdBtn.classList.add('is-holding');
  cfg.holdBtn.textContent = cfg.releaseLabel;
  cfg.card.setAttribute('aria-pressed', 'true');
  cfg.holdBtn.setAttribute('aria-pressed', 'true');
  pulseHaptic(14);
  return true;
}

const playerPeekCfg = {
  card: el.playerPeekCard,
  front: el.playerPeekFront,
  art: el.playerPeekArt,
  readout: el.playerPeekReadout,
  hiddenBox: el.playerReadoutHidden,
  shownBox: el.playerReadoutShown,
  roleName: el.playerRoleName,
  roleFaction: el.playerRoleFaction,
  roleTip: el.playerRoleTip,
  holdBtn: el.playerHoldBtn,
  holdLabel: S.player.holdBtn,
  releaseLabel: S.player.releaseBtn,
  clearCoverTimer: () => {
    if (playerCoverTimer !== null) {
      window.clearTimeout(playerCoverTimer);
      playerCoverTimer = null;
    }
  },
  setCoverTimer: (id) => {
    playerCoverTimer = id;
  },
};

const hostPeekCfg = {
  card: el.hostPeekCard,
  front: el.hostPeekFront,
  art: el.hostPeekArt,
  readout: el.hostPeekReadout,
  hiddenBox: el.hostReadoutHidden,
  shownBox: el.hostReadoutShown,
  roleName: el.hostRoleName,
  roleFaction: el.hostRoleFaction,
  roleTip: el.hostRoleTip,
  holdBtn: el.hostHoldBtn,
  holdLabel: S.pass.holdBtn,
  releaseLabel: S.pass.releaseBtn,
  clearCoverTimer: () => {
    if (hostCoverTimer !== null) {
      window.clearTimeout(hostCoverTimer);
      hostCoverTimer = null;
    }
  },
  setCoverTimer: (id) => {
    hostCoverTimer = id;
  },
};

function setPlayerPeekRevealed(revealed, { instant = false } = {}) {
  if (!revealed) {
    clearPeekDom(playerPeekCfg, { instant });
    return;
  }
  if (state.mode !== 'player' || !state.playerResult?.ok || state.playerTucked) return;
  if (!revealPeekDom(playerPeekCfg, state.playerResult.roleKey)) return;

  if (!state.playerHasPeeked) {
    state.playerHasPeeked = true;
    el.playerAckBtn.hidden = false;
    el.playerHostPrompt.hidden = false;
  }
}

function setHostPeekRevealed(revealed, { instant = false } = {}) {
  if (!revealed) {
    clearPeekDom(hostPeekCfg, { instant });
    return;
  }
  if (state.mode !== 'host' || state.hostScreen !== 'pass') return;
  const seatObj = state.seats[state.currentIndex];
  const roleKey = getSeatRoleKey(seatObj);
  if (!roleKey || !revealPeekDom(hostPeekCfg, roleKey)) return;

  seatObj.shownHere = true;
  saveSession();
}

function isPointInsideRect(clientX, clientY, rect) {
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
}

function getOrientationKey() {
  const aspect = window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
  if (window.screen?.orientation?.type) {
    return `${window.screen.orientation.type}:${window.screen.orientation.angle ?? 0}:${aspect}`;
  }
  return aspect;
}

function bindHoldControl(targets, cardNode, onToggle) {
  let activeTouchId = null;
  let activePointerId = null;
  let activeTarget = null;
  let downX = 0;
  let downY = 0;
  let hasMoved = false;
  let keyHeld = false;
  let lastWidth = window.innerWidth;
  let lastOrientation = getOrientationKey();

  const forceHide = ({ instant = false } = {}) => {
    if (activeTouchId === null && activePointerId === null && !keyHeld) return;
    activeTouchId = null;
    activePointerId = null;
    activeTarget = null;
    hasMoved = false;
    keyHeld = false;
    onToggle(false, { instant });
  };

  const syncViewportBaseline = () => {
    lastWidth = window.innerWidth;
    lastOrientation = getOrientationKey();
  };

  const findTouchById = (touchList, id) => {
    if (!touchList) return null;
    for (let i = 0; i < touchList.length; i += 1) {
      if (touchList[i].identifier === id) return touchList[i];
    }
    return null;
  };

  const handleTouchStart = (e) => {
    // Non-passive listener on peek targets ONLY: suppresses iOS Safari callout/scroll without blocking page scroll elsewhere
    if (e.cancelable) e.preventDefault();
    if (activeTouchId !== null) return; // Ignore 2nd+ fingers completely
    const first = e.changedTouches && e.changedTouches[0];
    if (!first) return;
    syncViewportBaseline();
    activeTouchId = first.identifier;
    activePointerId = null;
    activeTarget = e.currentTarget;
    downX = first.clientX;
    downY = first.clientY;
    hasMoved = false;
    onToggle(true);
    if (activeTarget === cardNode) {
      updatePeelTracking(cardNode, first.clientX, first.clientY, { enableDragMode: false });
    }
  };

  const handleTouchMove = (e) => {
    if (activeTouchId === null || !activeTarget) return;
    const touch = findTouchById(e.touches, activeTouchId) || findTouchById(e.changedTouches, activeTouchId);
    if (!touch) return;
    const rect = activeTarget.getBoundingClientRect();
    if (!isPointInsideRect(touch.clientX, touch.clientY, rect)) {
      forceHide({ instant: false });
      return;
    }
    if (activeTarget === cardNode) {
      if (!hasMoved && Math.hypot(touch.clientX - downX, touch.clientY - downY) > 6) {
        hasMoved = true;
      }
      updatePeelTracking(cardNode, touch.clientX, touch.clientY, { enableDragMode: hasMoved });
    }
  };

  const handleTouchEnd = (e) => {
    if (activeTouchId === null) return;
    // Only release if the FIRST tracked finger ended/cancelled; 2nd finger lift has zero effect
    if (!findTouchById(e.changedTouches, activeTouchId)) return;
    forceHide({ instant: false });
  };

  const startPointer = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (activeTouchId !== null || activePointerId !== null) return;
    e.preventDefault();
    syncViewportBaseline();
    activePointerId = e.pointerId;
    activeTarget = e.currentTarget;
    downX = e.clientX;
    downY = e.clientY;
    hasMoved = false;
    onToggle(true);
    // Keep CSS's weighty 240ms lift-open curve on initial press (no teleport)
    if (activeTarget === cardNode) {
      updatePeelTracking(cardNode, e.clientX, e.clientY, { enableDragMode: false });
    }
  };

  const handlePointerMove = (e) => {
    if (activeTouchId !== null || activePointerId === null || e.pointerId !== activePointerId || !activeTarget) return;
    const rect = activeTarget.getBoundingClientRect();
    if (!isPointInsideRect(e.clientX, e.clientY, rect)) {
      forceHide({ instant: false });
      return;
    }
    if (activeTarget === cardNode) {
      if (!hasMoved && Math.hypot(e.clientX - downX, e.clientY - downY) > 6) {
        hasMoved = true;
      }
      updatePeelTracking(cardNode, e.clientX, e.clientY, { enableDragMode: hasMoved });
    }
  };

  const handlePointerEnd = (e) => {
    if (activeTouchId !== null || activePointerId === null) return;
    if (e.pointerId !== undefined && e.pointerId !== activePointerId) return;
    forceHide({ instant: false });
  };

  const handleResize = () => {
    const nextWidth = window.innerWidth;
    const nextOrientation = getOrientationKey();
    if (nextWidth !== lastWidth || nextOrientation !== lastOrientation) {
      lastWidth = nextWidth;
      lastOrientation = nextOrientation;
      forceHide({ instant: true });
    }
  };

  const handleOrientationChange = () => {
    syncViewportBaseline();
    forceHide({ instant: true });
  };

  for (const node of targets) {
    node.addEventListener('touchstart', handleTouchStart, { passive: false });
    node.addEventListener('pointerdown', startPointer);
    node.addEventListener('pointerleave', (e) => {
      if (activeTouchId === null && activePointerId !== null && e.pointerId === activePointerId && activeTarget === node) {
        forceHide({ instant: false });
      }
    });
    node.addEventListener('pointercancel', handlePointerEnd);
    node.addEventListener('contextmenu', (e) => e.preventDefault());
    node.addEventListener('selectstart', (e) => e.preventDefault());
    node.addEventListener('dragstart', (e) => e.preventDefault());

    node.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        syncViewportBaseline();
        keyHeld = true;
        onToggle(true);
      }
    });
    node.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        forceHide({ instant: false });
      }
    });
    node.addEventListener('blur', () => forceHide({ instant: true }));
  }

  window.addEventListener('touchmove', handleTouchMove, { passive: true });
  window.addEventListener('touchend', handleTouchEnd, { passive: true });
  window.addEventListener('touchcancel', handleTouchEnd, { passive: true });
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  window.addEventListener('pointerup', handlePointerEnd);
  window.addEventListener('pointercancel', handlePointerEnd);
  window.addEventListener('resize', handleResize, { passive: true });
  window.addEventListener('orientationchange', handleOrientationChange);
  if (window.screen?.orientation?.addEventListener) {
    window.screen.orientation.addEventListener('change', handleOrientationChange);
  }
  window.addEventListener('blur', () => forceHide({ instant: true }));
  window.addEventListener('pagehide', () => forceHide({ instant: true }));
  window.addEventListener('beforeunload', () => forceHide({ instant: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || document.visibilityState !== 'visible') {
      forceHide({ instant: true });
    }
  });
}

for (const surface of [el.playerActiveView, el.hostPassView]) {
  surface.addEventListener('contextmenu', (e) => e.preventDefault());
  surface.addEventListener('selectstart', (e) => e.preventDefault());
  surface.addEventListener('dragstart', (e) => e.preventDefault());
}

// ==================== DEALING CARD FLICK & FLY-TO-SEAT PHYSICS (ZERO JUMP) ====================

function cancelCardAnimation() {
  cardAnimSeq += 1;
  if (cardAnimTimer !== null) {
    window.clearTimeout(cardAnimTimer);
    cardAnimTimer = null;
  }
  if (activeCardWebAnim) {
    try {
      activeCardWebAnim.cancel();
    } catch {
      // Ignore Web Animation cancellation errors
    }
    activeCardWebAnim = null;
  }
  state.isAnimatingCard = false;
  el.deckStack.classList.remove('is-promoting');
  el.activeDealCard.style.transform = '';
  el.activeDealCard.style.opacity = '';
  el.activeDealCard.style.removeProperty('--throw-x');
  el.activeDealCard.style.removeProperty('--throw-rot');
  el.activeDealCard.classList.remove(
    'is-leaving-up',
    'is-leaving-left',
    'is-leaving-right',
    'is-dragging',
    'is-entering',
  );
}

function stepSeat(direction, { fromPose = null, vx = 0, vy = 0 } = {}) {
  if (state.isAnimatingCard || state.mode !== 'host' || state.hostScreen !== 'deal') return;
  const total = state.seats.length;
  if (total === 0) return;

  const dealtSeatNum = state.seats[state.currentIndex]?.seat || null;

  if (direction > 0) {
    if (state.currentIndex >= total - 1) {
      animateCardOut('seat', { fromPose, vx, vy }, () => {
        state.hostScreen = 'complete';
        saveSession();
        pushHostHistory('complete', 0);
        renderView({ scrollTop: true });
      });
      return;
    }
    animateCardOut('seat', { fromPose, vx, vy }, () => {
      state.currentIndex += 1;
      saveSession();
      pushHostHistory('deal', state.currentIndex + 1);
      void renderDealCard({ animateEnter: true, justLandedSeat: dealtSeatNum });
    });
  } else if (direction < 0 && state.currentIndex > 0) {
    animateCardOut('right', { fromPose, vx, vy }, () => {
      state.currentIndex -= 1;
      saveSession();
      pushHostHistory('deal', state.currentIndex + 1);
      void renderDealCard({ animateEnter: true });
    });
  }
}

function animateCardOut(mode, { fromPose = null, vx = 0, vy = 0 } = {}, onDone) {
  if (REDUCED_MOTION.matches) {
    onDone();
    return;
  }
  const seq = (cardAnimSeq += 1);
  state.isAnimatingCard = true;
  const card = el.activeDealCard;
  const pose = fromPose || { dx: 0, dy: 0, rot: 0, scale: 1 };

  card.classList.remove('is-dragging', 'is-entering');

  if (mode === 'seat') {
    const targetNode = el.seatPips.querySelector('.seat-node.is-current');
    el.deckStack.classList.add('is-promoting');

    if (targetNode && typeof card.animate === 'function') {
      const cardRect = card.getBoundingClientRect();
      const seatRect = targetNode.getBoundingClientRect();
      // Compute card's resting center (un-applying current drag pose)
      const restCx = cardRect.left + cardRect.width / 2 - pose.dx;
      const restCy = cardRect.top + cardRect.height / 2 - pose.dy;
      const targetCx = seatRect.left + seatRect.width / 2;
      const targetCy = seatRect.top + seatRect.height / 2;
      const flyX = targetCx - restCx;
      const flyY = targetCy - restCy;
      const flyRot = Math.max(-22, Math.min(22, flyX * 0.065 + pose.rot * 0.35));

      // Natural weighted arc mid-point blending user release velocity with destination
      const midX = pose.dx + (flyX - pose.dx) * 0.42 + Math.max(-36, Math.min(36, vx * 45));
      const midY = pose.dy + (flyY - pose.dy) * 0.38 - 28 + Math.max(-32, Math.min(18, vy * 35));
      const midRot = pose.rot + (flyRot - pose.rot) * 0.45;

      card.style.transform = '';
      activeCardWebAnim = card.animate(
        [
          {
            transform: `translate3d(${pose.dx.toFixed(1)}px, ${pose.dy.toFixed(1)}px, 0) rotate(${pose.rot.toFixed(2)}deg) scale(${pose.scale.toFixed(4)})`,
            opacity: 1,
          },
          {
            offset: 0.42,
            transform: `translate3d(${midX.toFixed(1)}px, ${midY.toFixed(1)}px, 0) rotate(${midRot.toFixed(2)}deg) scale(0.68)`,
            opacity: 0.94,
          },
          {
            transform: `translate3d(${flyX.toFixed(1)}px, ${flyY.toFixed(1)}px, 0) rotate(${flyRot.toFixed(2)}deg) scale(0.14)`,
            opacity: 0,
          },
        ],
        {
          duration: 210,
          easing: 'cubic-bezier(0.32, 0, 0.18, 1)',
          fill: 'forwards',
        },
      );
    } else {
      card.style.transform = '';
      card.classList.add('is-leaving-up');
    }
  } else if (typeof card.animate === 'function') {
    const dirSign = mode === 'left' ? -1 : 1;
    card.style.transform = '';
    activeCardWebAnim = card.animate(
      [
        {
          transform: `translate3d(${pose.dx.toFixed(1)}px, ${pose.dy.toFixed(1)}px, 0) rotate(${pose.rot.toFixed(2)}deg) scale(${pose.scale.toFixed(4)})`,
          opacity: 1,
        },
        {
          transform: `translate3d(${(dirSign * 340).toFixed(0)}px, -16px, 0) rotate(${(dirSign * 11).toFixed(1)}deg) scale(0.95)`,
          opacity: 0,
        },
      ],
      {
        duration: 200,
        easing: 'cubic-bezier(0.32, 0, 0.2, 1)',
        fill: 'forwards',
      },
    );
  } else {
    card.style.transform = '';
    card.classList.add(mode === 'left' ? 'is-leaving-left' : 'is-leaving-right');
  }

  cardAnimTimer = window.setTimeout(() => {
    cardAnimTimer = null;
    if (activeCardWebAnim) {
      try {
        activeCardWebAnim.cancel();
      } catch {
        // Ignore
      }
      activeCardWebAnim = null;
    }
    state.isAnimatingCard = false;
    if (seq !== cardAnimSeq) return;
    if (state.mode !== 'host' || state.hostScreen !== 'deal' || state.seats.length === 0) return;
    onDone();
  }, 210);
}

function bindCardSwipe() {
  const card = el.activeDealCard;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let dy = 0;
  let tilt = 0;
  let liftScale = 1;
  let vx = 0;
  let vy = 0;
  let lastX = 0;
  let lastY = 0;
  let lastTime = 0;

  card.addEventListener('pointerdown', (e) => {
    if (state.isAnimatingCard) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    lastX = startX;
    lastY = startY;
    lastTime = performance.now();
    dx = 0;
    dy = 0;
    tilt = 0;
    liftScale = 1;
    vx = 0;
    vy = 0;
    card.classList.add('is-dragging');
    try {
      card.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic capture
    }
  });

  card.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (state.isAnimatingCard) {
      dragging = false;
      card.classList.remove('is-dragging');
      return;
    }
    const now = performance.now();
    const dt = Math.max(1, now - lastTime);
    const instVx = (e.clientX - lastX) / dt;
    const instVy = (e.clientY - lastY) / dt;
    vx = vx * 0.4 + instVx * 0.6;
    vy = vy * 0.4 + instVy * 0.6;
    lastX = e.clientX;
    lastY = e.clientY;
    lastTime = now;

    const rawX = e.clientX - startX;
    const rawY = e.clientY - startY;

    const resistRight = rawX > 0 && state.currentIndex === 0 ? 0.25 : 1;
    const resistDown = rawY > 0 && state.currentIndex === 0 ? 0.22 : rawY > 0 ? 0.65 : 1;
    dx = rawX * resistRight;
    dy = rawY * resistDown;

    tilt = Math.max(-14, Math.min(14, dx * 0.055));
    liftScale = dy < 0 ? 1 + Math.min(0.03, Math.abs(dy) / 1400) : 1;
    card.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg) scale(${liftScale.toFixed(4)})`;
  });

  const finishDrag = () => {
    if (!dragging) return;
    dragging = false;
    card.classList.remove('is-dragging');
    if (state.isAnimatingCard) {
      dx = 0;
      dy = 0;
      return;
    }
    const projectedY = dy + vy * 140;
    const projectedX = dx + vx * 120;
    const fromPose = { dx, dy, rot: tilt, scale: liftScale };

    if (dy <= -64 || projectedY <= -110 || vy <= -0.42 || dx <= -74 || projectedX <= -120) {
      stepSeat(1, { fromPose, vx, vy });
    } else if ((dx >= 74 || dy >= 86) && state.currentIndex > 0) {
      stepSeat(-1, { fromPose, vx, vy });
    } else {
      card.style.transform = '';
    }
    dx = 0;
    dy = 0;
    tilt = 0;
    liftScale = 1;
  };

  card.addEventListener('pointerup', finishDrag);
  card.addEventListener('pointercancel', finishDrag);
  card.addEventListener('keydown', (e) => {
    if (state.isAnimatingCard) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      stepSeat(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      stepSeat(-1);
    }
  });
}

// ==================== DIALOGS, NEW DEAL & HASH ROUTING ====================

const dialogTriggers = new WeakMap();

function openDialog(dialog, triggerEl) {
  if (!dialog) return;
  if (triggerEl) dialogTriggers.set(dialog, triggerEl);
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
    dialog.classList.add('is-fallback-open');
    const firstBtn = dialog.querySelector('button');
    if (firstBtn) firstBtn.focus();
  }
}

function closeDialog(dialog, { restoreFocus = true } = {}) {
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
    dialog.classList.remove('is-fallback-open');
  }
  if (restoreFocus) {
    const trigger = dialogTriggers.get(dialog);
    if (trigger && typeof trigger.focus === 'function' && !trigger.hidden && document.contains(trigger)) {
      trigger.focus();
    }
  }
}

// ==================== HISTORY NAVIGATION (STAGE + SEAT ONLY, ZERO TOKENS/ROLES) ====================

function getCleanHostUrl() {
  return window.location.pathname + window.location.search;
}

function makeHostHistoryState(screen, seat = 0) {
  return { mh: 1, screen, seat: Number(seat) || 0 };
}

function pushHostHistory(screen, seat = 0) {
  try {
    history.pushState(makeHostHistoryState(screen, seat), '', getCleanHostUrl());
  } catch {
    // Ignore history API restrictions
  }
}

function replaceHostHistory(screen, seat = 0) {
  try {
    history.replaceState(makeHostHistoryState(screen, seat), '', getCleanHostUrl());
  } catch {
    // Ignore history API restrictions
  }
}

function handlePopState(e) {
  cancelCardAnimation();
  cancelShuffle();
  closeDialog(el.newDealDialog, { restoreFocus: false });
  closeDialog(el.showHereDialog, { restoreFocus: false });
  closeDialog(el.clearSeatsDialog, { restoreFocus: false });
  setHostPeekRevealed(false, { instant: true });
  setPlayerPeekRevealed(false, { instant: true });

  const parsed = parseSeatHash(window.location.hash);
  if (parsed.present) {
    syncFromHash();
    return;
  }

  state.mode = 'host';
  state.playerResult = null;
  state.playerHasPeeked = false;
  state.playerTucked = false;

  const st = e.state && e.state.mh === 1 ? e.state : null;
  const targetScreen = st ? st.screen : 'setup';
  const targetSeat = st ? Number(st.seat) || 0 : 0;

  if (targetScreen === 'deal' || targetScreen === 'pass') {
    if (state.seatsCleared || state.seats.length === 0) {
      state.hostScreen = state.seatsCleared ? 'complete' : 'setup';
    } else {
      state.currentIndex = Math.max(0, Math.min(state.seats.length - 1, targetSeat > 0 ? targetSeat - 1 : 0));
      state.hostScreen = targetScreen;
    }
  } else if (targetScreen === 'complete' || targetScreen === 'guide') {
    if (state.seats.length === 0 && !state.seatsCleared) {
      state.hostScreen = 'setup';
    } else {
      state.hostScreen = targetScreen;
    }
  } else {
    // Returning to Setup via Back preserves dealt seats in memory & sessionStorage
    state.hostScreen = 'setup';
  }

  saveSession();
  syncLangLinks();
  renderView({ scrollTop: true });
}

function resetToFreshSetup() {
  const wasPlayer = state.mode === 'player';
  cancelCardAnimation();
  cancelShuffle();
  stopNarratorAudio();
  stopDiscussionTimer();
  closeDialog(el.newDealDialog, { restoreFocus: false });
  closeDialog(el.showHereDialog, { restoreFocus: false });
  closeDialog(el.clearSeatsDialog, { restoreFocus: false });
  clearSession();
  state.seats = [];
  state.seatsCleared = false;
  state.currentIndex = 0;
  state.isReviewing = false;
  state.finishedTracked = false;
  state.guideNight = 1;
  state.guideStepIndex = 0;
  state.selectedRole = null;
  state.hostScreen = 'setup';
  state.mode = 'host';
  state.playerResult = null;
  state.playerHasPeeked = false;
  state.playerTucked = false;
  if (wasPlayer || window.location.hash) {
    // Push (not replace) so a player who tapped "Deal your own table" by mistake can press Back to return to their covered card
    pushHostHistory('setup', 0);
  } else {
    pushHostHistory('setup', 0);
  }
  syncLangLinks();
  renderView({ scrollTop: true });
}

function openNewDealConfirm() {
  if (state.isAnimatingCard) return;
  openDialog(el.newDealDialog, el.dealNewDealBtn);
}

function openShowHereConfirm() {
  const seatObj = state.seats[state.currentIndex];
  if (!seatObj) return;
  el.confirmShowHereTitle.textContent = S.confirmShowHere.title(seatObj.seat);
  el.confirmShowHereBody.textContent = S.confirmShowHere.body(seatObj.seat);
  el.confirmShowHereBtn.textContent = S.confirmShowHere.confirm(seatObj.seat);
  openDialog(el.showHereDialog, el.showHereBtn);
}

function syncFromHash() {
  cancelCardAnimation();
  cancelShuffle();
  syncLangLinks();

  const parsed = parseSeatHash(window.location.hash);
  if (!parsed.present) {
    state.mode = 'host';
    state.playerResult = null;
    state.playerHasPeeked = false;
    state.playerTucked = false;
    renderView();
    return;
  }

  state.mode = 'player';
  state.playerHasPeeked = false;
  state.playerTucked = false;
  const decoded = decodeSeatToken(parsed.token);
  state.playerResult = decoded;

  if (decoded.ok && parsed.token !== state.lastTrackedSeatToken) {
    state.lastTrackedSeatToken = parsed.token;
    track('seat_opened');
  }

  renderView({ scrollTop: true });
}

// ==================== EVENT LISTENERS ====================

el.playersMinus.addEventListener('click', () => {
  if (state.players <= MIN_PLAYERS) return;
  state.players -= 1;
  state.counts = countsFromBoard(state.players);
  if (state.selectedRole && state.counts[state.selectedRole] === 0) {
    state.selectedRole = null;
  }
  renderSetup({ animateFan: true, countDir: -1 });
});

el.playersPlus.addEventListener('click', () => {
  if (state.players >= MAX_PLAYERS) return;
  state.players += 1;
  state.counts = countsFromBoard(state.players);
  renderSetup({ animateFan: true, countDir: 1 });
});

el.deckFan.addEventListener('click', (e) => {
  const card = e.target.closest('.fan-card');
  if (!card) return;
  const key = card.dataset.role;
  state.selectedRole = state.selectedRole === key ? null : key;
  renderSetup();
});

el.inspectorMinus.addEventListener('click', () => {
  const key = state.selectedRole;
  if (!key) return;
  state.counts[key] = Math.max(0, state.counts[key] - 1);
  renderSetup({ animateFan: true });
});

el.inspectorPlus.addEventListener('click', () => {
  const key = state.selectedRole;
  if (!key) return;
  const maxAllowed = maxCountForRole(key, state.players);
  if (state.counts[key] >= maxAllowed) return;
  state.counts[key] = Math.min(maxAllowed, state.counts[key] + 1);
  renderSetup({ animateFan: true });
});

el.inspectorCloseBtn.addEventListener('click', () => {
  state.selectedRole = null;
  renderSetup();
});

el.toggleRoleDrawerBtn.addEventListener('click', () => {
  state.roleDrawerOpen = !state.roleDrawerOpen;
  renderSetup();
});

el.resetBoardBtn.addEventListener('click', () => {
  state.counts = countsFromBoard(state.players);
  if (state.selectedRole && state.counts[state.selectedRole] === 0) {
    state.selectedRole = null;
  }
  renderSetup({ animateFan: true });
});

el.roleList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-role-step]');
  if (!btn) return;
  const key = btn.dataset.roleStep;
  const delta = Number(btn.dataset.delta);
  const maxAllowed = maxCountForRole(key, state.players);
  state.counts[key] = Math.max(0, Math.min(maxAllowed, state.counts[key] + delta));
  renderSetup({ animateFan: true });
});

el.dealBtn.addEventListener('click', async () => {
  const check = validateDeck(state.players, state.counts);
  if (!check.ok) return;
  el.dealBtn.disabled = true;
  el.setupError.hidden = true;
  el.setupError.textContent = '';
  try {
    await Promise.all([loadQrFactory(), ensureCardBackReady()]);
    state.seats = buildDealtSeats(state.players, state.counts);
    state.seatsCleared = false;
    state.currentIndex = 0;
    state.isReviewing = false;
    state.finishedTracked = false;
    state.guideNight = 1;
    state.guideStepIndex = 0;
    stopDiscussionTimer();
    state.timerRemainingSec = state.timerPresetMin * 60;
    saveSession();
    track('table_dealt', { players: state.players });
    beginShuffleSequence();
  } catch {
    el.setupError.textContent = S.setup.errQrLoad;
    el.setupError.hidden = false;
  } finally {
    const latestCheck = validateDeck(state.players, state.counts);
    el.dealBtn.disabled = !latestCheck.ok;
  }
});

el.skipShuffleBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  finishShuffleToDeal();
});
el.shuffleStage.addEventListener('click', () => {
  if (state.hostScreen === 'shuffle') finishShuffleToDeal();
});

el.dealNewDealBtn.addEventListener('click', openNewDealConfirm);

el.cancelNewDealBtn.addEventListener('click', () => closeDialog(el.newDealDialog));
el.confirmNewDealBtn.addEventListener('click', () => {
  closeDialog(el.newDealDialog, { restoreFocus: false });
  resetToFreshSetup();
});
el.newDealDialog.addEventListener('click', (e) => {
  if (e.target === el.newDealDialog) closeDialog(el.newDealDialog);
});

el.cancelShowHereBtn.addEventListener('click', () => closeDialog(el.showHereDialog));
el.confirmShowHereBtn.addEventListener('click', () => {
  closeDialog(el.showHereDialog, { restoreFocus: false });
  if (state.isAnimatingCard || state.mode !== 'host' || state.hostScreen !== 'deal') return;
  state.hostScreen = 'pass';
  pushHostHistory('pass', state.currentIndex + 1);
  renderView({ scrollTop: true });
});
el.showHereDialog.addEventListener('click', (e) => {
  if (e.target === el.showHereDialog) closeDialog(el.showHereDialog);
});

if (el.clearSeatsBtn) {
  el.clearSeatsBtn.addEventListener('click', () => {
    if (state.seatsCleared || state.seats.length === 0) return;
    openDialog(el.clearSeatsDialog, el.clearSeatsBtn);
  });
}
if (el.cancelClearSeatsBtn) {
  el.cancelClearSeatsBtn.addEventListener('click', () => closeDialog(el.clearSeatsDialog));
}
if (el.confirmClearSeatsBtn) {
  el.confirmClearSeatsBtn.addEventListener('click', () => {
    closeDialog(el.clearSeatsDialog, { restoreFocus: false });
    state.seats = [];
    state.seatsCleared = true;
    state.isReviewing = false;
    saveSession();
    renderComplete();
  });
}
if (el.clearSeatsDialog) {
  el.clearSeatsDialog.addEventListener('click', (e) => {
    if (e.target === el.clearSeatsDialog) closeDialog(el.clearSeatsDialog);
  });
}

window.addEventListener('keydown', (e) => {
  if (state.mode === 'host' && state.hostScreen === 'shuffle') {
    if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      finishShuffleToDeal();
      return;
    }
  }
  if (e.key !== 'Escape') return;
  if (state.mode === 'host' && state.hostScreen === 'setup' && state.selectedRole) {
    state.selectedRole = null;
    renderSetup();
    return;
  }
  for (const dlg of [el.newDealDialog, el.showHereDialog, el.clearSeatsDialog]) {
    if (dlg && dlg.classList.contains('is-fallback-open')) {
      e.preventDefault();
      closeDialog(dlg);
    }
  }
});

el.prevSeatBtn.addEventListener('click', () => stepSeat(-1));
el.nextSeatBtn.addEventListener('click', () => stepSeat(1));

el.showHereBtn.addEventListener('click', () => {
  if (state.isAnimatingCard || state.mode !== 'host' || state.hostScreen !== 'deal') return;
  if (state.isReviewing) {
    openShowHereConfirm();
    return;
  }
  state.hostScreen = 'pass';
  pushHostHistory('pass', state.currentIndex + 1);
  renderView({ scrollTop: true });
});

el.cancelPassBtn.addEventListener('click', () => {
  setHostPeekRevealed(false, { instant: true });
  state.hostScreen = 'deal';
  saveSession();
  replaceHostHistory('deal', state.currentIndex + 1);
  renderView({ scrollTop: true });
});

el.hostDonePassBtn.addEventListener('click', () => {
  setHostPeekRevealed(false, { instant: true });
  if (state.currentIndex >= state.seats.length - 1) {
    state.hostScreen = 'complete';
    saveSession();
    pushHostHistory('complete', 0);
  } else {
    state.currentIndex += 1;
    state.hostScreen = 'deal';
    saveSession();
    pushHostHistory('deal', state.currentIndex + 1);
  }
  renderView({ scrollTop: true });
});

// Complete screen actions
el.openGuideBtn.addEventListener('click', () => {
  stopNarratorAudio();
  state.hostScreen = 'guide';
  saveSession();
  pushHostHistory('guide', 0);
  renderView({ scrollTop: true });
});

el.voiceKeeperBtn.addEventListener('click', () => selectNarratorVoice('keeper'));
el.voiceCroneBtn.addEventListener('click', () => selectNarratorVoice('crone'));
el.narratorPlayBtn.addEventListener('click', () => {
  void toggleNarratorPreview();
});

el.reviewSeatsBtn.addEventListener('click', () => {
  if (state.seatsCleared || state.seats.length === 0) return;
  cancelCardAnimation();
  stopNarratorAudio();
  state.currentIndex = 0;
  state.isReviewing = true;
  state.hostScreen = 'deal';
  saveSession();
  pushHostHistory('deal', 1);
  renderView({ scrollTop: true });
});

el.dealAgainBtn.addEventListener('click', resetToFreshSetup);

// Night Guide actions
el.guideCloseBtn.addEventListener('click', () => {
  stopDiscussionTimer();
  state.hostScreen = 'complete';
  saveSession();
  pushHostHistory('complete', 0);
  renderView({ scrollTop: true });
});

el.guidePrevBtn.addEventListener('click', () => {
  if (state.guideStepIndex > 0) {
    state.guideStepIndex -= 1;
    saveSession();
    renderGuide();
    el.guideHeading.focus({ preventScroll: true });
  }
});

el.guideNextBtn.addEventListener('click', () => {
  const steps = buildNightGuideSteps(state.counts, state.guideNight);
  if (state.guideStepIndex < steps.length - 1) {
    state.guideStepIndex += 1;
  } else {
    stopDiscussionTimer();
    state.guideNight += 1;
    state.guideStepIndex = 0;
    state.timerRemainingSec = state.timerPresetMin * 60;
  }
  saveSession();
  renderGuide();
  el.guideHeading.focus({ preventScroll: true });
});

for (const btn of el.timerPresetBtns) {
  btn.addEventListener('click', () => {
    setTimerPreset(Number(btn.dataset.timerMin) || 5);
  });
}

el.timerToggleBtn.addEventListener('click', toggleDiscussionTimer);
el.timerPlusBtn.addEventListener('click', () => {
  if (state.timerRunning && Number.isFinite(state.timerEndAt)) {
    state.timerEndAt += 60 * 1000;
    syncDiscussionTimerFromClock({ notify: false });
  } else {
    state.timerRemainingSec += 60;
    renderTimerUi();
  }
  saveSession();
});
el.timerResetBtn.addEventListener('click', () => {
  stopDiscussionTimer();
  state.timerRemainingSec = state.timerPresetMin * 60;
  saveSession();
  renderTimerUi();
});

const handleTimerForegroundSync = () => {
  if (state.mode === 'host' && state.hostScreen === 'guide' && state.timerRunning) {
    syncDiscussionTimerFromClock({ notify: true });
  }
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && document.visibilityState === 'visible') {
    handleTimerForegroundSync();
  }
});
window.addEventListener('focus', handleTimerForegroundSync);
window.addEventListener('pageshow', handleTimerForegroundSync);

// Player tuck / peek again actions
el.playerAckBtn.addEventListener('click', () => {
  setPlayerPeekRevealed(false, { instant: true });
  state.playerTucked = true;
  el.playerLiveWrap.hidden = true;
  el.playerSubcopy.hidden = true;
  el.playerTuckedView.hidden = false;
  el.playerTuckedTitle.focus({ preventScroll: true });
});

el.playerPeekAgainBtn.addEventListener('click', () => {
  state.playerTucked = false;
  el.playerTuckedView.hidden = true;
  el.playerLiveWrap.hidden = false;
  el.playerSubcopy.hidden = false;
  setPlayerPeekRevealed(false, { instant: true });
  el.playerPeekCard.focus({ preventScroll: true });
});

el.playerHostOwnBtn.addEventListener('click', resetToFreshSetup);
el.playerTuckedHostBtn.addEventListener('click', resetToFreshSetup);
el.errorHostBtn.addEventListener('click', resetToFreshSetup);

el.brandLink.addEventListener('click', (e) => {
  if (state.mode === 'player') {
    e.preventDefault();
    resetToFreshSetup();
  }
});

let resizeRaf = null;
window.addEventListener(
  'resize',
  () => {
    if (state.mode !== 'host') return;
    if (resizeRaf !== null) window.cancelAnimationFrame(resizeRaf);
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = null;
      if (state.hostScreen === 'setup') {
        renderDeckFan({ animateDiff: false });
      } else if (state.hostScreen === 'deal' && state.seats.length > 0) {
        renderTableRing(state.seats.length, state.currentIndex);
      }
    });
  },
  { passive: true },
);

window.addEventListener('hashchange', syncFromHash);
window.addEventListener('popstate', handlePopState);

bindHoldControl([el.playerPeekCard, el.playerHoldBtn], el.playerPeekCard, setPlayerPeekRevealed);
bindHoldControl([el.hostPeekCard, el.hostHoldBtn], el.hostPeekCard, setHostPeekRevealed);
bindCardSwipe();

// ==================== BOOTSTRAP ====================

initImageErrorHandling();
initLangLinks();
initAppStoreCtas();
initRoleListDom();
restoreSession();
syncFromHash();
if (state.mode === 'host') {
  const initialSeat = state.hostScreen === 'deal' || state.hostScreen === 'pass' ? state.currentIndex + 1 : 0;
  replaceHostHistory(state.hostScreen, initialSeat);
}
trackView(state.mode === 'player');

if (state.mode === 'host') {
  scheduleIdle(() => {
    loadQrFactory().catch(() => {});
  }, 150);
}
