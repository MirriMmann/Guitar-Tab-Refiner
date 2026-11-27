import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as alphaTab from '@coderline/alphatab';
import {
  alphaTabStringToInternal, internalStringToAlphaTab, summarize,
  importScore, exportGp7, scoreToExchange, exchangeToScore, comparableScore, firstDifference
} from '../src/adapter.mjs';

test('string numbering makes 1 the thinnest string', () => {
  assert.equal(alphaTabStringToInternal(6, 6), 1);
  assert.equal(alphaTabStringToInternal(1, 6), 6);
  assert.equal(internalStringToAlphaTab(1, 6), 6);
  assert.throws(() => alphaTabStringToInternal(0, 6));
});

test('GP7 cycle preserves notes, tuning, capo, durations, tracks and voices', () => {
  const tex = String.raw`\track "Lead" \staff {score tabs} \tuning (E4 B3 G3 D3 A2 E2)
    \voice :4 0.1 2.2 3.3 5.4
    \voice :2 0.6 2.5
    \track "Rhythm" \staff {score tabs} \tuning (E4 B3 G3 D3 A2 E2)
    :4 0.6 2.5 3.4 0.3`;
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
  score.tracks[0].staves[0].capo = 2;
  const before = summarize(score);
  assert.equal(before.tracks.length, 2);
  assert.equal(before.tracks[0].staves[0].bars[0].voices.length, 2);
  assert.equal(before.tracks[0].staves[0].capo, 2);
  assert.deepEqual(before.tracks[0].staves[0].tuning, [64, 59, 55, 50, 45, 40]);
  assert.equal(before.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].string, 1);
  const bytes = exportGp7(score);
  assert.deepEqual(summarize(importScore(bytes)), before);
  assert.deepEqual(summarize(exchangeToScore(scoreToExchange(score))), before);
});

test('semantic comparison names the first changed note', () => {
  const a = { tracks: [{ notes: [{ fret: 2 }] }] };
  const b = { tracks: [{ notes: [{ fret: 3 }] }] };
  assert.equal(firstDifference(a, b), '$.tracks[0].notes[0].fret');
});

test('GP7 cycle checks hammer-ons and slides', () => {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
    String.raw`\track "Guitar" \staff {score tabs} :4 5.3{h} 7.3{h} 5.3{sl} 7.3`
  );
  const before = summarize(score);
  assert.ok(before.tracks[0].staves[0].bars[0].voices[0].beats.some(
    beat => beat.notes.some(note => note.isHammerPullOrigin || note.slideOutType)
  ));
  assert.deepEqual(summarize(importScore(exportGp7(score))), before);
});

test('GP7 cycle checks bend points', () => {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
    String.raw`\track "Guitar" \staff {score tabs} :2 3.3 {b (0 4)} 5.3`
  );
  const before = summarize(score);
  assert.ok(before.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].bendPoints.length > 0);
  assert.deepEqual(summarize(importScore(exportGp7(score))), before);
});

test('exchange rejects unknown schema', () => {
  assert.throws(() => exchangeToScore({ schema: 'other', score: {} }));
});

test('editing one fret in exchange JSON leaves other tracks and voices intact', () => {
  const tex = String.raw`\tempo 132 \track "Lead" \staff {score tabs}
    \voice \ts (3 4) :4 0.1 2.2{dy pp txt "accent"} 3.3{pm}
    \voice :2 0.6 :4 2.5
    \track "Rhythm" \staff {score tabs} :4 0.6 2.5 3.4`;
  const original = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
  const before = summarize(original);
  const beforeModel = comparableScore(original);
  assert.equal(original.tempo, 132);
  assert.equal(original.masterBars[0].timeSignatureNumerator, 3);
  assert.equal(original.tracks[0].staves[0].bars[0].voices[0].beats[1].dynamics,
    alphaTab.model.DynamicValue.PP);
  assert.equal(original.tracks[0].staves[0].bars[0].voices[0].beats[1].text, 'accent');
  assert.ok(original.tracks[0].staves[0].bars[0].voices[0].beats[2].isPalmMute);
  const exchange = scoreToExchange(original);
  const editedNote = exchange.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0];
  editedNote.fret += 1;

  const changed = exchangeToScore(exchange);
  const imported = importScore(exportGp7(changed));
  const after = summarize(imported);
  assert.equal(after.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].fret,
    before.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].fret + 1);
  assert.deepEqual(after.tracks[0].staves[0].bars[0].voices[1],
    before.tracks[0].staves[0].bars[0].voices[1]);
  assert.deepEqual(after.tracks[1], before.tracks[1]);
  assert.deepEqual(after.tracks[0].staves[0].bars[0].voices[0].beats.slice(1),
    before.tracks[0].staves[0].bars[0].voices[0].beats.slice(1));
  const afterModel = comparableScore(imported);
  beforeModel.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0] =
    afterModel.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0];
  assert.deepEqual(afterModel, beforeModel);
});

test('CLI imports and exports a GP7 file without filesystem writes', () => {
  const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
    String.raw`\track "Guitar" \staff {score tabs} :4 0.1 2.2 3.3 5.4`
  );
  const run = (args, input) => {
    const result = spawnSync(process.execPath, [cli, ...args], { input });
    assert.equal(result.status, 0, result.stderr.toString());
    return result.stdout;
  };
  const exchange = run(['import', '-', '-'], Buffer.from(exportGp7(score)));
  const output = run(['export', '-', '-'], exchange);
  const checked = run(['check', '-'], output);
  assert.deepEqual(JSON.parse(checked.toString()), summarize(score));
  assert.deepEqual(summarize(importScore(output)), summarize(score));
});
