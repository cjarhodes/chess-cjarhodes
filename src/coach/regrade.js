// Re-check saved mistakes: Settings → Training data. Grades given before
// tiers went by winning chances (classify.js) called good moves in decided
// games mistakes, and the practice queue is built from those. This grades each
// saved mistake again with the engine and lowers the ones that no longer
// count, here and in the account. Nothing is deleted: games, moves and drill
// attempts stay. It runs only while Settings is open, so it never competes
// with a live game for the engine.
// Classic script; its top-level declarations are shared globals (see index.html).

const REGRADE_SEVERITY = { best: 0, excellent: 0, good: 0, inaccuracy: 1, mistake: 2, blunder: 3 };
const REGRADE_ABORT_RETRIES = 20;
let regradeRun = null;                 // { stop } while a check is running
const regradeChecked = new Set();      // moves already checked on this page, so a stopped check resumes

// Reads the sheet itself as well: the browser sends the dialog's close event a
// little after it closes, and a result can land in between.
function regradeStopped(run) { return run.stop || !SettingsSheet.isOpen(); }

function regradeKey(entry) { return `${entry.fenBefore}|${entry.userUci}`; }
function regradeCandidate(entry) {
  return !!(entry && isInsightProblem(entry.tier) && entry.fenBefore && entry.userUci);
}

// Lowers an entry to the new grade. A grade is never raised: the check exists
// to take false mistakes out, not to add new ones.
function applyRegrade(entry, result) {
  if (!(REGRADE_SEVERITY[result.tier] < REGRADE_SEVERITY[entry.tier])) return false;
  entry.tier = result.tier;
  entry.loss = Math.round(result.loss || 0);
  if (!isInsightProblem(result.tier)) entry.tags = [];
  return true;
}

async function regradeClassify(entry, run) {
  const after = new Chess(entry.fenBefore);
  const uci = entry.userUci;
  if (!after.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined })) return null;
  for (let attempt = 1; !regradeStopped(run); attempt++) {
    // The opponent may still be replying when Settings opens.
    while (coachThinking && !regradeStopped(run)) await new Promise(resolve => setTimeout(resolve, 200));
    if (regradeStopped(run)) return null;
    try {
      return await classifyMove(entry.fenBefore, uci, after.fen());
    } catch (err) {
      if (!isAbortError(err) || attempt >= REGRADE_ABORT_RETRIES) throw err;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  return null;
}

async function saveRegrade(key, result, ownerId) {
  const local = loadInsights();
  const remote = coachRemoteInsightEntries || [];
  const matches = entry => regradeCandidate(entry) && regradeKey(entry) === key && REGRADE_SEVERITY[result.tier] < REGRADE_SEVERITY[entry.tier];
  const targets = local.entries.concat(remote).filter(matches);
  if (!targets.length) return false;
  // The account goes first: if that write fails, nothing changes here either
  // and the move is checked again next time.
  if (hasCoachDbSession()) {
    for (const id of new Set(targets.map(entry => entry.id).filter(Boolean))) {
      const change = { classification: result.tier, centipawn_loss: Math.round(result.loss || 0) };
      if (!isInsightProblem(result.tier)) change.tags = [];
      const { data, error } = await coachDbClient.from('coach_moves').update(change)
        .eq('id', id).eq('user_id', activePracticeOwnerId()).select('id');
      if (error) throw error;
      if (coachMemoryOwnerId() !== ownerId) return false;
      // An update that matches no row is not an error to Supabase. A move the
      // account just listed must be there; an older local id may be gone.
      if (!(data || []).length && remote.some(entry => entry.id === id)) throw new Error('the account did not accept the change');
    }
  }
  // Read again: a sync may have saved entries while the account was written.
  const latest = loadInsights();
  if (latest.entries.filter(matches).map(entry => applyRegrade(entry, result)).length && !saveInsights(latest)) {
    throw new Error('this browser could not save the change');
  }
  (coachRemoteInsightEntries || []).filter(matches).forEach(entry => applyRegrade(entry, result));
  return true;
}

function setRegradeStatus(text) { byId('regrade-status').textContent = text; }

async function recheckSavedMistakes() {
  if (regradeRun) { regradeRun.stop = true; return; }
  if (importedGameAnalysisActive) { setRegradeStatus('A game is being analysed. Try again when it finishes.'); return; }
  const run = regradeRun = { stop: false };
  const button = byId('btn-regrade-mistakes');
  const ownerId = coachMemoryOwnerId();
  let removed = 0, eased = 0, ungraded = 0, done = 0;
  const outcome = () => `${removed} no longer count${removed === 1 ? 's as a mistake' : ' as mistakes'} and left practice` +
    (eased ? `, ${eased} got a milder grade` : '') + (ungraded ? `, ${ungraded} could not be checked` : '') + '.';
  button.textContent = 'Stop';
  setRegradeStatus('Starting…');
  try {
    // Moves still waiting to upload would arrive later with their old grade.
    if (hasCoachDbSession()) await flushPendingAccountReviews();
    const byKey = new Map();
    loadInsights().entries.concat(hasCoachDbSession() ? coachRemoteInsightEntries || [] : [])
      .filter(regradeCandidate).forEach(entry => byKey.set(regradeKey(entry), entry));
    const queue = Array.from(byKey).filter(([key]) => !regradeChecked.has(`${ownerId}|${key}`));
    if (!queue.length) { setRegradeStatus('No saved mistakes left to check.'); return; }
    for (const [key, entry] of queue) {
      setRegradeStatus(`Checking ${done + 1} of ${queue.length} saved mistakes…`);
      const result = await regradeClassify(entry, run);
      if (regradeStopped(run) || coachMemoryOwnerId() !== ownerId) break;
      done++;
      if (!result || result.tier === 'unknown') { ungraded++; continue; }
      if (await saveRegrade(key, result, ownerId)) {
        if (isInsightProblem(result.tier)) eased++; else removed++;
      }
      regradeChecked.add(`${ownerId}|${key}`);
    }
    setRegradeStatus((done < queue.length ? `Stopped after ${done} of ${queue.length}: ` : `Checked ${done}: `) + outcome());
  } catch (err) {
    setRegradeStatus(`The check stopped after ${done}: ${(err && err.message) || 'something went wrong'}. Changes so far are saved; try again to continue.`);
  } finally {
    regradeRun = null;
    button.textContent = 'Re-check old mistakes';
    renderInsights();
    renderCoachDailyPlan();
  }
}

onReady(() => {
  on(byId('btn-regrade-mistakes'), 'click', () => { recheckSavedMistakes(); });
  on(byId('settings-sheet'), 'close', () => { if (regradeRun) regradeRun.stop = true; });
});
