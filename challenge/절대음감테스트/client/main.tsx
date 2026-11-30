import { createRoot } from "react-dom/client";
import PitchChallenge from "./pitch-challenge";

function request(action: "reset" | "answer", options: RequestInit) {
  return fetch(`/api/${action}`, options);
}

function midiUrl(name: string) {
  return `/audio/${name}.mid`;
}

createRoot(document.getElementById("root")!).render(
  <PitchChallenge request={request} midiUrl={midiUrl} />,
);
