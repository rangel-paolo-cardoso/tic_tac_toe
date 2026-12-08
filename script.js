/* ==================================================================
    CONSTANTS & STATE
    ================================================================== */

/** All 8 possible winning combinations (cell indices 0–8). */
const WIN_LINES = [
    [0,1,2],[3,4,5],[6,7,8], // rows
    [0,3,6],[1,4,7],[2,5,8], // columns
    [0,4,8],[2,4,6]          // diagonals
];

const STORAGE_KEY = 'ttt_state';

/** Mutable game state — single source of truth. */
const state = {
    board:       Array(9).fill(null), // null | 'X' | 'O'
    current:     'X',                 // whose turn
    gameOver:    false,
    humanMark:   'X',                 // which mark the human controls
    scores:      { X: 0, O: 0, D: 0 },
    muted:       false,
    theme:       'light',
    aiMode:      'none',              // 'none'|'easy'|'medium'|'hard'
    nameX:       'Player X',
    nameO:       'Player O',
};

/* ==================================================================
    DOM REFS
    ================================================================== */
const boardEl       = document.getElementById('board');
const statusEl      = document.getElementById('status');
const aiThinkingEl  = document.getElementById('aiThinking');
const muteBtn       = document.getElementById('muteBtn');
const themeBtn      = document.getElementById('themeBtn');
const resetBtn      = document.getElementById('resetBtn');
const resetScoreBtn = document.getElementById('resetScoreBtn');
const nameXInput    = document.getElementById('nameX');
const nameOInput    = document.getElementById('nameO');
const startMarkSel  = document.getElementById('startMark');
const aiModeSel     = document.getElementById('aiMode');
const scoreValX     = document.getElementById('scoreValX');
const scoreValO     = document.getElementById('scoreValO');
const scoreValD     = document.getElementById('scoreValD');
const scoreNameX    = document.getElementById('scoreNameX');
const scoreNameO    = document.getElementById('scoreNameO');
const scoreBoxX     = document.getElementById('scoreX');
const scoreBoxO     = document.getElementById('scoreO');

/* ==================================================================
    AUDIO — synthesised beeps via Web Audio API (no external files)
    ================================================================== */
let audioCtx = null;

/** Lazily create AudioContext on first interaction (browser policy). */
function getAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
}

/**
 * Play a short tone.
 * @param {number} freq   - frequency in Hz
 * @param {number} dur    - duration in seconds
 * @param {string} type   - oscillator type
 */
function playTone(freq, dur = 0.12, type = 'sine') {
    if (state.muted) return;
    try {
    const ctx  = getAudioCtx();
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type      = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + dur);
    } catch (_) { /* audio not supported — fail silently */ }
}

const sounds = {
    place : () => playTone(440, 0.08, 'square'),
    win   : () => { playTone(523, 0.15); setTimeout(() => playTone(659, 0.15), 160); setTimeout(() => playTone(784, 0.25), 320); },
    draw  : () => { playTone(300, 0.18, 'sawtooth'); setTimeout(() => playTone(250, 0.18, 'sawtooth'), 200); },
};

/* ==================================================================
    BOARD RENDERING
    ================================================================== */

/** Build the 9 cell elements once on load. */
function buildBoard() {
    boardEl.innerHTML = '';
    for (let i = 0; i < 9; i++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.index = i;
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-label', `Cell ${i + 1}`);
    cell.addEventListener('click', () => handleCellClick(i));
    boardEl.appendChild(cell);
    }
}

/** Sync all 9 cells to current state.board (no win highlighting). */
function renderBoard(winLine = null) {
    const cells = boardEl.querySelectorAll('.cell');
    cells.forEach((cell, i) => {
    const mark = state.board[i];
    cell.className = 'cell' +
        (mark              ? ` filled ${mark.toLowerCase()}` : '') +
        (state.gameOver    ? ' disabled' : '') +
        (winLine && winLine.includes(i) ? ' winning' : '');
    cell.textContent = mark || '';
    cell.setAttribute('aria-label', `Cell ${i + 1}${mark ? `: ${mark}` : ''}`);
    });
}

/* ==================================================================
    STATUS & SCOREBOARD UI
    ================================================================== */

function playerName(mark) {
    return mark === 'X' ? state.nameX : state.nameO;
}

function updateStatus(winLine = null, winner = null) {
    if (winner) {
    statusEl.textContent = `🎉 ${playerName(winner)} wins!`;
    statusEl.className   = 'status win';
    } else if (state.gameOver) {
    statusEl.textContent = "It's a draw!";
    statusEl.className   = 'status draw';
    } else {
    const name = playerName(state.current);
    statusEl.textContent = `${name}'s turn (${state.current})`;
    statusEl.className   = `status ${state.current.toLowerCase()}-turn`;
    }
}

function updateScoreboard() {
    scoreValX.textContent = state.scores.X;
    scoreValO.textContent = state.scores.O;
    scoreValD.textContent = state.scores.D;
    scoreNameX.textContent = state.nameX;
    scoreNameO.textContent = state.nameO;

    // Highlight the currently active player box
    scoreBoxX.classList.toggle('active-player', !state.gameOver && state.current === 'X');
    scoreBoxO.classList.toggle('active-player', !state.gameOver && state.current === 'O');
}

/* ==================================================================
    GAME LOGIC
    ================================================================== */

/**
 * Check if a given mark has won.
 * @returns {number[]|null} winning cell indices, or null
 */
function checkWin(board, mark) {
    for (const line of WIN_LINES) {
    if (line.every(i => board[i] === mark)) return line;
    }
    return null;
}

/** Returns true if the board is completely filled. */
function isBoardFull(board) {
    return board.every(cell => cell !== null);
}

/** Returns all indices of empty cells. */
function emptyCells(board) {
    return board.reduce((acc, v, i) => (v === null ? [...acc, i] : acc), []);
}

/* ==================================================================
    AI LOGIC
    ================================================================== */

/**
 * Minimax algorithm with alpha-beta pruning.
 * Returns a score: +10 AI wins, -10 human wins, 0 draw.
 */
function minimax(board, isMaximising, aiMark, humanMark, alpha = -Infinity, beta = Infinity, depth = 0) {
    const winAI    = checkWin(board, aiMark);
    const winHuman = checkWin(board, humanMark);

    if (winAI)             return 10 - depth;
    if (winHuman)          return depth - 10;
    if (isBoardFull(board)) return 0;

    const moves = emptyCells(board);
    let best = isMaximising ? -Infinity : Infinity;

    for (const idx of moves) {
    board[idx] = isMaximising ? aiMark : humanMark;
    const score = minimax(board, !isMaximising, aiMark, humanMark, alpha, beta, depth + 1);
    board[idx] = null;

    if (isMaximising) {
        best  = Math.max(best, score);
        alpha = Math.max(alpha, best);
    } else {
        best = Math.min(best, score);
        beta = Math.min(beta, best);
    }
    if (beta <= alpha) break; // prune
    }
    return best;
}

/**
 * Choose the AI's next move index.
 * @param {'easy'|'medium'|'hard'} difficulty
 * @param {string} aiMark - 'X' or 'O'
 */
function chooseAIMove(difficulty, aiMark) {
    const humanMark = aiMark === 'X' ? 'O' : 'X';
    const empty     = emptyCells(state.board);

    if (empty.length === 0) return null;

    if (difficulty === 'easy') {
    // Purely random
    return empty[Math.floor(Math.random() * empty.length)];
    }

    if (difficulty === 'medium') {
    // 50% chance to play optimally, otherwise random
    if (Math.random() < 0.5) {
        return bestMinimaxMove(state.board, aiMark, humanMark);
    }
    return empty[Math.floor(Math.random() * empty.length)];
    }

    // Hard: always optimal
    return bestMinimaxMove(state.board, aiMark, humanMark);
}

/** Find the best move using minimax for the given board state. */
function bestMinimaxMove(board, aiMark, humanMark) {
    const empty  = emptyCells(board);
    let bestScore = -Infinity;
    let bestMove  = empty[0];

    for (const idx of empty) {
    board[idx] = aiMark;
    const score = minimax(board, false, aiMark, humanMark, -Infinity, Infinity, 0);
    board[idx] = null;
    if (score > bestScore) { bestScore = score; bestMove = idx; }
    }
    return bestMove;
}

/* ==================================================================
    TURN HANDLING
    ================================================================== */

/**
 * Apply a move at `index` for `mark`.
 * Triggers animation, win/draw check, score update, AI scheduling.
 */
function applyMove(index, mark) {
    if (state.board[index] !== null || state.gameOver) return;

    state.board[index] = mark;
    sounds.place();

    // Animate the placed mark
    const cells = boardEl.querySelectorAll('.cell');
    cells[index].classList.add('pop');
    cells[index].addEventListener('animationend', () => cells[index].classList.remove('pop'), { once: true });

    // Check for win
    const winLine = checkWin(state.board, mark);
    if (winLine) {
    state.gameOver = true;
    state.scores[mark]++;
    sounds.win();
    renderBoard(winLine);
    updateStatus(winLine, mark);
    updateScoreboard();
    persistState();
    return;
    }

    // Check for draw
    if (isBoardFull(state.board)) {
    state.gameOver = true;
    state.scores.D++;
    sounds.draw();
    renderBoard();
    updateStatus();
    updateScoreboard();
    persistState();
    return;
    }

    // Advance turn
    state.current = mark === 'X' ? 'O' : 'X';
    renderBoard();
    updateStatus();
    updateScoreboard();
    persistState();

    // Schedule AI move if needed
    scheduleAIIfNeeded();
}

/** Handle a human player clicking on a cell. */
function handleCellClick(index) {
    if (state.gameOver)                     return;
    if (state.board[index] !== null)        return;
    // In AI mode, ignore clicks when it's not the human's turn
    if (state.aiMode !== 'none' && state.current !== state.humanMark) return;

    applyMove(index, state.current);
}

/** Trigger the AI move asynchronously so UI can update first. */
function scheduleAIIfNeeded() {
    if (state.aiMode === 'none' || state.gameOver) return;
    if (state.current === state.humanMark) return; // human's turn

    const aiMark = state.humanMark === 'X' ? 'O' : 'X';
    aiThinkingEl.textContent = 'AI is thinking…';

    // Small delay so the last human move renders before AI plays
    setTimeout(() => {
    aiThinkingEl.textContent = '';
    if (!state.gameOver) {
        const move = chooseAIMove(state.aiMode, aiMark);
        if (move !== null) applyMove(move, aiMark);
    }
    }, state.aiMode === 'hard' ? 350 : 200);
}

/* ==================================================================
    GAME RESET
    ================================================================== */

/** Start a fresh game (does NOT reset scores). */
function newGame() {
    state.board    = Array(9).fill(null);
    state.current  = 'X';
    state.gameOver = false;

    // Sync settings from UI controls
    state.nameX    = nameXInput.value.trim()  || 'Player X';
    state.nameO    = nameOInput.value.trim()  || 'Player O';
    state.humanMark = startMarkSel.value;
    state.aiMode   = aiModeSel.value;

    // If AI mode is on and human chose O, AI (X) goes first
    renderBoard();
    updateStatus();
    updateScoreboard();
    aiThinkingEl.textContent = '';
    persistState();

    scheduleAIIfNeeded();
}

/** Zero out score counters. */
function resetScores() {
    state.scores = { X: 0, O: 0, D: 0 };
    updateScoreboard();
    persistState();
}

/* ==================================================================
    SETTINGS CONTROLS
    ================================================================== */

nameXInput.addEventListener('change', () => {
    state.nameX = nameXInput.value.trim() || 'Player X';
    updateScoreboard();
    updateStatus();
    persistState();
});

nameOInput.addEventListener('change', () => {
    state.nameO = nameOInput.value.trim() || 'Player O';
    updateScoreboard();
    updateStatus();
    persistState();
});

startMarkSel.addEventListener('change', () => {
    state.humanMark = startMarkSel.value;
});

aiModeSel.addEventListener('change', () => {
    state.aiMode = aiModeSel.value;
});

/* ==================================================================
    THEME TOGGLE
    ================================================================== */
function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    themeBtn.textContent = theme === 'dark' ? '☀️' : '🌙';
    themeBtn.title       = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
}

themeBtn.addEventListener('click', () => {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    applyTheme(state.theme);
    persistState();
});

/* ==================================================================
    MUTE TOGGLE
    ================================================================== */
function applyMute(muted) {
    muteBtn.textContent = muted ? '🔇' : '🔊';
    muteBtn.title       = muted ? 'Unmute sounds' : 'Mute sounds';
}

muteBtn.addEventListener('click', () => {
    state.muted = !state.muted;
    applyMute(state.muted);
    persistState();
});

/* ==================================================================
    RESET BUTTONS
    ================================================================== */
resetBtn.addEventListener('click', newGame);
resetScoreBtn.addEventListener('click', () => {
    resetScores();
});

/* ==================================================================
    localStorage PERSISTENCE
    ================================================================== */

/** Serialize relevant state to localStorage. */
function persistState() {
    try {
    const toSave = {
        scores : state.scores,
        theme  : state.theme,
        muted  : state.muted,
        nameX  : state.nameX,
        nameO  : state.nameO,
        aiMode : state.aiMode,
        humanMark: state.humanMark,
        // Also save current game so user can resume
        board    : state.board,
        current  : state.current,
        gameOver : state.gameOver,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch (_) { /* localStorage unavailable — fail silently */ }
}

/** Load saved state from localStorage on startup. */
function loadState() {
    try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);

    if (saved.scores)    Object.assign(state.scores, saved.scores);
    if (saved.theme)     state.theme     = saved.theme;
    if (saved.muted  !== undefined) state.muted = saved.muted;
    if (saved.nameX)     state.nameX     = saved.nameX;
    if (saved.nameO)     state.nameO     = saved.nameO;
    if (saved.aiMode)    state.aiMode    = saved.aiMode;
    if (saved.humanMark) state.humanMark = saved.humanMark;

    // Restore in-progress game
    if (Array.isArray(saved.board)) state.board = saved.board;
    if (saved.current)   state.current  = saved.current;
    if (saved.gameOver !== undefined) state.gameOver = saved.gameOver;

    // Sync UI controls to loaded state
    nameXInput.value     = state.nameX;
    nameOInput.value     = state.nameO;
    startMarkSel.value   = state.humanMark;
    aiModeSel.value      = state.aiMode;
    } catch (_) { /* corrupt data — ignore */ }
}

/* ==================================================================
    INITIALISATION
    ================================================================== */
(function init() {
    buildBoard();   // create cells
    loadState();    // restore from localStorage

    // Apply persisted theme / mute preferences
    applyTheme(state.theme);
    applyMute(state.muted);

    // If we restored a finished game, show result; otherwise check AI turn
    if (state.gameOver) {
    // Re-detect win line for highlight
    const winLine = checkWin(state.board, 'X') || checkWin(state.board, 'O');
    const winner  = winLine ? (checkWin(state.board, 'X') ? 'X' : 'O') : null;
    renderBoard(winLine);
    updateStatus(winLine, winner);
    } else {
    renderBoard();
    updateStatus();
    scheduleAIIfNeeded(); // in case it was AI's turn when page was refreshed
    }

    updateScoreboard();
})();