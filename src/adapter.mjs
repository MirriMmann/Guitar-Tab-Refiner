import * as alphaTab from '@coderline/alphatab';

const { ScoreLoader } = alphaTab.importer;
const { JsonConverter } = alphaTab.model;

export function importScore(bytes) {
  return ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes));
}

export function scoreToExchange(score) {
  return {
    schema: 'guitar-tab-refiner/alphaTab-score-v1',
    // The complete alphaTab graph is authoritative. The summary is read-only.
    score: JSON.parse(JsonConverter.scoreToJson(score)),
    summary: summarize(score)
  };
}

export function exchangeToScore(exchange) {
  if (exchange?.schema !== 'guitar-tab-refiner/alphaTab-score-v1' || !exchange.score) {
    throw new Error('Unsupported or incomplete exchange document');
  }
  return JsonConverter.jsonToScore(JSON.stringify(exchange.score));
}

export function exportGp7(score) {
  const before = summarize(score);
  const fullBefore = comparableScore(score);
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score);
  const imported = importScore(bytes);
  const after = summarize(imported);
  const difference = firstDifference(before, after);
  if (difference) {
    throw new Error(`GP7 round-trip changed musical data at ${difference}`);
  }
  const fullDifference = firstDifference(fullBefore, comparableScore(imported));
  if (fullDifference) {
    throw new Error(`GP7 round-trip changed score model at ${fullDifference}`);
  }
  return bytes;
}

// Compare the serialized score as well as the readable summary. alphaTab assigns
// fresh beat/note IDs on import, so references to them use stable score positions.
// The GP7 importer also normalizes accidentalMode for ordinary notes.
export function comparableScore(score) {
  const json = JSON.parse(JsonConverter.scoreToJson(score));
  const noteIds = new Map();
  const beatIds = new Map();
  const notes = new Set();
  const beats = new Set();
  json.tracks.forEach((track, t) => track.staves.forEach((staff, s) =>
    staff.bars.forEach((bar, b) => bar.voices.forEach((voice, v) =>
      voice.beats.forEach((beat, e) => {
        const beatPath = `${t}/${s}/${b}/${v}/${e}`;
        beats.add(beat);
        beatIds.set(String(beat.id), beatPath);
        beat.notes.forEach((note, n) => {
          notes.add(note);
          noteIds.set(String(note.id), `${beatPath}/${n}`);
        });
      })
    ))
  ));

  function normalize(value) {
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === 'object') {
      const result = {};
      for (const [key, child] of Object.entries(value)) {
        if (key === 'id' && (beats.has(value) || notes.has(value))) continue;
        if (key === 'accidentalmode' && notes.has(value)) continue;
        if (key.endsWith('noteid')) {
          result[key] = noteIds.get(String(child)) ?? child;
        } else if (key.endsWith('beatid')) {
          result[key] = beatIds.get(String(child)) ?? child;
        } else {
          result[key] = normalize(child);
        }
      }
      return result;
    }
    return value;
  }
  return normalize(json);
}

export function alphaTabStringToInternal(string, count) {
  if (!Number.isInteger(string) || string < 1 || string > count) {
    throw new Error(`Invalid alphaTab string ${string} for ${count} strings`);
  }
  return count + 1 - string;
}

export function internalStringToAlphaTab(string, count) {
  return alphaTabStringToInternal(string, count);
}

export function summarize(score) {
  return {
    tracks: score.tracks.map(track => ({
      name: track.name,
      staves: track.staves.map(staff => {
        const tuning = [...staff.tuning]; // top tablature line (thin string) first
        return {
          tuning,
          capo: staff.capo,
          bars: staff.bars.map(bar => ({
            voices: bar.voices.map(voice => ({
              beats: voice.beats.map(beat => ({
                duration: beat.duration,
                dots: beat.dots,
                tupletNumerator: beat.tupletNumerator,
                tupletDenominator: beat.tupletDenominator,
                isRest: beat.isRest,
                notes: beat.notes.map(note => ({
                  string: tuning.length ? alphaTabStringToInternal(note.string, tuning.length) : note.string,
                  fret: note.fret,
                  pitch: note.realValue,
                  leftHandFinger: note.leftHandFinger,
                  rightHandFinger: note.rightHandFinger,
                  bendType: note.bendType,
                  bendStyle: note.bendStyle,
                  bendPoints: note.bendPoints?.map(point => ({ offset: point.offset, value: point.value })) ?? [],
                  slideInType: note.slideInType,
                  slideOutType: note.slideOutType,
                  isHammerPullOrigin: Boolean(note.hammerPullDestination),
                  isHammerPullDestination: Boolean(note.hammerPullOrigin),
                  isSlurOrigin: Boolean(note.slurDestination),
                  isSlurDestination: Boolean(note.slurOrigin),
                  isTieDestination: note.isTieDestination
                }))
              }))
            }))
          }))
        };
      })
    }))
  };
}

export function firstDifference(left, right, path = '$') {
  if (Object.is(left, right)) return null;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return `${path}.length`;
    for (let index = 0; index < left.length; index++) {
      const found = firstDifference(left[index], right[index], `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      const found = firstDifference(left[key], right[key], `${path}.${key}`);
      if (found) return found;
    }
    return null;
  }
  return path;
}
