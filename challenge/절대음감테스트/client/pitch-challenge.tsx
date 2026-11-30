"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDownToLine, ArrowRight, Check, Copy, Headphones, LoaderCircle, LockKeyhole, Play, RotateCcw, Square } from "lucide-react";
import { playMidi } from "../lib/midi-player";

type Session = { stage: 1 | 2; complete: boolean; attempts: number; hints: string[]; flag?: string };
type AnswerResult = Session & { correct: boolean; message?: string; retryAfterSeconds?: number };
type Playback = { stop: () => void; duration: number };
type PitchChallengeProps = {
  request: (action: "reset" | "answer", options: RequestInit) => Promise<Response>;
  midiUrl: (name: string) => string;
  showFlag?: boolean;
};
const files = {
  1: [{ name: "part1", description: "하나씩 들려오는 일곱 개의 음", duration: 14 }],
  2: [
    { name: "part2-1", description: "첫 번째 화음", duration: 4 },
    { name: "part2-2", description: "두 번째 화음", duration: 4 },
    { name: "part2-3", description: "세 번째 화음", duration: 4 },
  ],
};

function time(seconds: number) {
  return `00:${Math.max(0, Math.floor(seconds)).toString().padStart(2, "0")}`;
}

function positiveSeconds(value: unknown) {
  const seconds = typeof value === "number" || typeof value === "string" ? Number(value) : 0;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
}

function useRetryWait() {
  const deadline = useRef(0);
  const [remaining, setRemaining] = useState(0);
  const delay = useCallback((seconds: number) => {
    if (!seconds) return;
    deadline.current = Math.max(deadline.current, Date.now() + seconds * 1000);
    setRemaining(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000)));
  }, []);
  const isBlocked = useCallback(() => Date.now() < deadline.current, []);

  useEffect(() => {
    if (remaining === 0) return;
    const tick = setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))), 250);
    return () => clearInterval(tick);
  }, [remaining]);

  return { remaining, delay, isBlocked };
}

export default function PitchChallenge({ request, midiUrl, showFlag = true }: PitchChallengeProps) {
  const [session, setSession] = useState<Session>({ stage: 1, complete: false, attempts: 0, hints: [] });
  const [ready, setReady] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audioError, setAudioError] = useState("");
  const [copied, setCopied] = useState(false);
  const playback = useRef<Playback | null>(null);
  const playRequest = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const visitGeneration = useRef(0);
  const apiRequest = useRef<AbortController | null>(null);
  const { remaining: answerWait, delay: delayAnswer, isBlocked: answerIsBlocked } = useRetryWait();
  const { remaining: resetWait, delay: delayReset, isBlocked: resetIsBlocked } = useRetryWait();

  const stopAudio = useCallback(() => {
    playRequest.current += 1;
    playback.current?.stop();
    playback.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setActiveFile(null);
    setLoadingFile(null);
    setElapsed(0);
  }, []);

  const cancelVisitRequests = useCallback(() => {
    visitGeneration.current += 1;
    apiRequest.current?.abort();
    apiRequest.current = null;
    stopAudio();
  }, [stopAudio]);

  const startSession = useCallback(async () => {
    if (resetIsBlocked()) return;
    cancelVisitRequests();
    const generation = visitGeneration.current;
    const controller = new AbortController();
    apiRequest.current = controller;
    setReady(false);
    setSubmitting(false);
    setSession({ stage: 1, complete: false, attempts: 0, hints: [] });
    setAnswer("");
    setNotice(null);
    setCopied(false);
    setAudioError("");
    setSessionError("");
    try {
      const response = await request("reset", { method: "POST", credentials: "same-origin", signal: controller.signal, cache: "no-store" });
      const data = await response.json() as Session & { message?: string; retryAfterSeconds?: number };
      if (controller.signal.aborted || generation !== visitGeneration.current) return;
      if (!response.ok) {
        delayReset(positiveSeconds(response.headers.get("Retry-After")) || positiveSeconds(data.retryAfterSeconds));
        throw new Error(data.message || "문제를 불러오지 못했습니다. 다시 시도해 주세요.");
      }
      setSession({ ...data, attempts: data.attempts ?? 0, hints: data.hints ?? [] });
      setReady(true);
    } catch (error) {
      if (controller.signal.aborted || generation !== visitGeneration.current) return;
      setSessionError(error instanceof Error ? error.message : "연결을 확인한 뒤 다시 시도해 주세요.");
    } finally {
      if (apiRequest.current === controller) apiRequest.current = null;
    }
  }, [cancelVisitRequests, delayReset, request, resetIsBlocked]);

  useEffect(() => {
    void startSession();
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void startSession();
    };
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("pagehide", cancelVisitRequests);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("pagehide", cancelVisitRequests);
      cancelVisitRequests();
    };
  }, [startSession, cancelVisitRequests]);

  async function toggleAudio(name: string) {
    if (activeFile === name || loadingFile === name) { stopAudio(); return; }
    stopAudio();
    const request = playRequest.current;
    setAudioError("");
    setLoadingFile(name);
    try {
      const handle = await playMidi(midiUrl(name), () => {
        if (playRequest.current === request) stopAudio();
      });
      if (playRequest.current !== request) { handle.stop(); return; }
      playback.current = handle;
      setLoadingFile(null);
      setActiveFile(name);
      setDuration(handle.duration);
      const startedAt = performance.now();
      timer.current = setInterval(() => setElapsed(Math.min(handle.duration, (performance.now() - startedAt) / 1000)), 80);
    } catch {
      if (playRequest.current !== request) return;
      stopAudio();
      setAudioError("재생할 수 없습니다. 다시 시도하거나 파일을 내려받아 MIDI 플레이어에서 들어 보세요.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!answer.trim() || submitting || !ready || answerIsBlocked()) return;
    const generation = visitGeneration.current;
    const controller = new AbortController();
    apiRequest.current = controller;
    setSubmitting(true);
    setNotice(null);
    try {
      const response = await request("answer", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: session.stage, answer }),
        signal: controller.signal,
      });
      const data = await response.json() as AnswerResult;
      if (controller.signal.aborted || generation !== visitGeneration.current) return;
      delayAnswer(Math.max(
        positiveSeconds(response.headers.get("X-Answer-Cooldown")),
        positiveSeconds(response.headers.get("Retry-After")) || positiveSeconds(data.retryAfterSeconds),
      ));
      if (!response.ok) throw new Error(data.message || "제출에 실패했습니다. 잠시 후 다시 시도해 주세요.");
      setSession({ stage: data.stage, complete: data.complete, attempts: data.attempts ?? 0, hints: data.hints ?? [], flag: data.flag });
      if (!data.correct) {
        setNotice({ text: data.message || "아직 정답이 아닙니다. 빠진 음과 순서를 다시 확인해 주세요.", error: true });
        requestAnimationFrame(() => input.current?.focus());
        return;
      }
      stopAudio();
      setAnswer("");
      if (!data.complete || showFlag) {
        setNotice({ text: data.complete ? "두 테스트를 모두 통과했습니다." : "첫 번째 테스트 통과. 이제 세 개의 화음을 분석해 보세요.", error: false });
      }
      requestAnimationFrame(() => heading.current?.focus());
    } catch (error) {
      if (controller.signal.aborted || generation !== visitGeneration.current) return;
      setNotice({ text: error instanceof Error ? error.message : "연결을 확인한 뒤 다시 제출해 주세요.", error: true });
    } finally {
      if (apiRequest.current === controller) apiRequest.current = null;
      if (generation === visitGeneration.current && !controller.signal.aborted) setSubmitting(false);
    }
  }

  async function reset() {
    if (submitting) return;
    await startSession();
    requestAnimationFrame(() => heading.current?.focus());
  }

  async function copyFlag() {
    if (!session.flag) return;
    const generation = visitGeneration.current;
    try {
      await navigator.clipboard.writeText(session.flag);
      if (generation !== visitGeneration.current) return;
      setCopied(true);
    } catch {
      if (generation !== visitGeneration.current) return;
      setNotice({ text: "자동 복사가 지원되지 않습니다. 아래 플래그를 선택해 직접 복사해 주세요.", error: true });
    }
  }

  const stage = session.stage;

  return (
    <div className="site-shell">
      <main id="main-content">
        <section className="hero" aria-labelledby="challenge-title">
          <div className="hero-copy">
            <p className="eyebrow"><span className="tiny-rule" /> Perfect Pitch Challenge</p>
            <h1 id="challenge-title">절대음감 테스트<span className="title-period">.</span></h1>
            <p className="hero-description">모든 음이 들리는 것 같나요?<br className="mobile-break" /> 빠진 음을 찾아, 두 번의 테스트를 통과하세요.</p>
            <div className="challenge-meta"><span><Headphones size={15} /> 헤드폰 권장</span></div>
          </div>
          <div className="hero-graphic" aria-hidden="true"><div className="staff-lines"><span /><span /><span /><span /><span /></div><span className="graphic-note note-a">♪</span><span className="graphic-note note-b">♪</span><span className="missing-note">?</span><span className="graphic-caption">LISTEN. INSPECT. DISCOVER.</span></div>
        </section>

        <nav className="stage-nav" aria-label="테스트 진행 상태">
          <div className={`stage-item ${stage === 1 ? "is-active" : "is-done"}`} aria-current={stage === 1 ? "step" : undefined}><span className="stage-number">{stage === 2 ? <Check size={17} /> : "01"}</span><span>빠진 한 음<span className="stage-detail">Single notes</span></span><span className="stage-state">{stage === 2 ? "통과" : "진행 중"}</span></div>
          <span className="stage-connector" aria-hidden="true" />
          <div className={`stage-item ${stage === 2 ? (session.complete ? "is-done" : "is-active") : "is-locked"}`} aria-current={stage === 2 ? "step" : undefined}>{stage === 1 ? <span className="stage-number" role="img" aria-label="두 번째 테스트 잠김"><LockKeyhole size={15} aria-hidden="true" /></span> : <><span className="stage-number">{session.complete ? <Check size={17} /> : "02"}</span><span>화음 속의 빈자리<span className="stage-detail">Chords</span></span><span className="stage-state">{session.complete ? "통과" : "진행 중"}</span></>}</div>
        </nav>

        <div className="challenge-grid">
          <section className="question-area" aria-busy={!ready || submitting}>
            <div className="section-heading"><p className="eyebrow">TEST 0{stage} <span>/ 02</span></p>{stage === 2 && <button className="text-button" onClick={reset} disabled={submitting}><RotateCcw size={13} /> 처음부터</button>}</div>
            <h2 ref={heading} tabIndex={-1}>{stage === 1 ? "빠진 한 음을 찾아라" : "화음 속의 빈자리를 찾아라"}</h2>
            <p className="question-description">{stage === 1 ? <>음계에서 한 음이 사라졌습니다.<br />파일을 듣거나 분석하고, 빠진 음의 이름을 입력하세요.</> : <>세 파일에는 각각 여섯 개의 음이 동시에 담겨 있습니다.<br />각 화음에서 빠진 두 음을 찾아 순서대로 이어 적으세요.</>}</p>

            {!ready && <div className={`connection-state ${sessionError ? "has-error" : ""}`} role="status">{sessionError ? <><span>{sessionError}</span><button className="text-button" onClick={() => void startSession()} disabled={resetWait > 0}>{resetWait > 0 ? `${resetWait}초 후 다시 연결` : <>다시 연결 <RotateCcw size={14} /></>}</button></> : <><LoaderCircle className="spin" size={16} /> 테스트를 준비하고 있습니다.</>}</div>}

            <div className="audio-files">
              {files[stage].map((file, index) => {
                const playing = activeFile === file.name;
                const loading = loadingFile === file.name;
                return <article className={`audio-card ${playing ? "is-playing" : ""}`} key={file.name}>
                  <div className="audio-topline"><span className="file-index">FILE 0{stage === 1 ? 1 : index + 2}</span><a href={midiUrl(file.name)} download={`${file.name}.mid`} className="download-link" aria-label={`${file.name}.mid 다운로드`}><ArrowDownToLine size={14} /> 다운로드</a></div>
                  <div className="audio-body"><button className="play-button" onClick={() => void toggleAudio(file.name)} aria-label={`${file.name} ${playing || loading ? "정지" : "재생"}`} aria-pressed={playing} disabled={!ready}>{loading ? <LoaderCircle className="spin" size={19} /> : playing ? <Square size={15} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</button><div className="audio-info"><h3>{file.name}<span>.mid</span></h3><p>{file.description}</p></div><span className="audio-time">{playing ? `${time(elapsed)} / ` : ""}{time(playing ? duration : file.duration)}</span></div>
                  <div className="audio-track" aria-hidden="true"><span style={{ width: playing ? `${Math.min(100, elapsed / duration * 100)}%` : "0%" }} /></div>
                </article>;
              })}
            </div>
            {audioError && <p className="audio-error" role="alert">{audioError}</p>}

            <div className="feedback-region" aria-live="polite" aria-atomic="true">{notice && <p className={`feedback ${notice.error ? "is-error" : "is-success"}`}>{!notice.error && <Check size={15} />}{notice.text}</p>}</div>

            {session.complete ? (
              <div className="completion-panel">
                <span className="completion-label"><Check size={17} /> CHALLENGE COMPLETE</span>
                <h3>빈자리를 모두 찾았습니다.</h3>
                {showFlag ? (
                  <>
                    <p>아래 플래그를 복사해 제출하세요.</p>
                    <div className="flag-field"><code>{session.flag || "플래그를 불러오는 중입니다."}</code><button className="copy-button" onClick={copyFlag} disabled={!session.flag} aria-label="플래그 복사">{copied ? <Check size={18} /> : <Copy size={18} />}</button></div>
                    <span className="copy-status" role="status">{copied ? "플래그를 복사했습니다." : ""}</span>
                  </>
                ) : <p>두 테스트를 모두 통과했습니다.</p>}
              </div>
            ) : (
              <form className="answer-form" onSubmit={submit}>
                <label htmlFor="answer">{stage === 1 ? "빠진 음은 무엇인가요?" : "빠진 음을 순서대로 입력하세요."}{stage === 1 && <span>한 글자</span>}</label>
                <div className="answer-row">
                  <input ref={input} id="answer" name="answer" value={answer} onChange={event => setAnswer(event.target.value)} placeholder={stage === 1 ? "계이름을 입력하세요" : "파일 순서대로 이어 적으세요"} autoComplete="off" spellCheck={false} maxLength={40} required disabled={!ready || submitting} aria-describedby={stage === 2 ? "answer-help answer-example" : "answer-help"} aria-invalid={notice?.error || undefined} />
                  <button className="submit-button" type="submit" disabled={!ready || submitting || !answer.trim() || answerWait > 0}>{submitting ? <LoaderCircle className="spin" size={17} /> : answerWait > 0 ? `${answerWait}초 후 제출` : <>{stage === 1 ? "정답 확인" : "최종 제출"}<ArrowRight size={17} /></>}</button>
                </div>
                <p id="answer-help" className="answer-help">{stage === 1 ? "한글 계이름으로 입력하세요." : "각 파일의 빠진 음을 순서대로 입력하세요."}</p>
                {stage === 2 && (
                  <div id="answer-example" className="answer-example">
                    <p className="example-label">입력 형식 예시 <span>(실제 정답과 무관)</span></p>
                    <div className="example-files"><span><code>part2-1</code> 도레</span><span><code>part2-2</code> 미파</span><span><code>part2-3</code> 솔라</span></div>
                    <p className="example-result"><ArrowRight size={13} aria-hidden="true" /> 입력: <strong>도레미파솔라</strong></p>
                  </div>
                )}
              </form>
            )}
          </section>

          <aside className={`reference-column ${stage === 2 ? "has-hints" : ""}`}>
            <section className="reference-card"><p className="eyebrow">REFERENCE</p><h3>기준 음계</h3><p className="reference-description">모든 테스트는 아래 여덟 음을<br />기준으로 합니다.</p><div className="scale" aria-label="낮은 도, 레, 미, 파, 솔, 라, 시, 높은 도">{["도", "레", "미", "파", "솔", "라", "시", "도"].map((note, index) => <span key={index} className={index === 0 || index === 7 ? "octave-note" : ""}>{note}</span>)}</div><div className="scale-range"><span>낮은 도</span><span>높은 도</span></div><p className="octave-note-help">높은 도나 낮은 도나 같은 도로 통일합니다.</p><div className="reference-divider" /><h4>풀이 규칙</h4><ol className="rules"><li><span>01</span><p>{stage === 1 ? "각 음은 2초 간격으로 한 번씩 들려옵니다." : "각 파일에서는 여섯 개의 음이 동시에 울립니다."}</p></li><li><span>02</span><p>{stage === 1 ? "기준 음계와 비교해 빠진 한 음을 찾으세요." : "빠진 두 음은 기준 음계의 낮은 음부터 적으세요."}</p></li><li><span>03</span><p>{stage === 1 ? "정답을 맞히면 두 번째 테스트가 열립니다." : "파일 순서대로 이어 붙여 총 여섯 글자를 제출하세요."}</p></li></ol></section>
            {stage === 2 && (
              <section className="attempt-hints" aria-labelledby="hint-title">
                <div className="hint-heading"><h3 id="hint-title">hint</h3></div>
                <div className="unlocked-hints" aria-live="polite" aria-relevant="additions">
                  {session.hints.map(hint => <p key={hint}>{hint}</p>)}
                </div>
              </section>
            )}
          </aside>
        </div>
      </main>
      <footer className="site-footer"><span>절대음감 테스트</span><span>THE ANSWER IS IN THE SILENCE.</span></footer>
    </div>
  );
}
