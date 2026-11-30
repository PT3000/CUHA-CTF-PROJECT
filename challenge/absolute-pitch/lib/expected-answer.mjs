import { readFileSync } from "node:fs";
import { parseMidi } from "./midi-parser.mjs";

const scale = [
  [60, "도"], [62, "레"], [64, "미"], [65, "파"],
  [67, "솔"], [69, "라"], [71, "시"], [72, "도"],
];

function missingNotes(name) {
  const midi = new URL(`../public/audio/${name}.mid`, import.meta.url);
  const played = new Set(parseMidi(readFileSync(midi)).notes.map(event => event.note));
  return scale.filter(([note]) => !played.has(note)).map(([, syllable]) => syllable).join("");
}

const answers = new Map([
  [1, missingNotes("part1")],
  [2, ["part2-1", "part2-2", "part2-3"].map(missingNotes).join("")],
]);

export function isCorrectAnswer(stage, value) {
  return answers.get(stage) === value;
}
