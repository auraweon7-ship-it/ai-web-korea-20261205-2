/* 실시간 퀴즈 배경음악 — 교수자 진행 화면(프로젝터)에서 문항이 제시되는 동안 재생
   음원 파일 없이 Web Audio 로 경쾌한 반복곡(약 140BPM, C장조 I–V–vi–IV)을 만들어 연주합니다.
   QuizMusic.unlock()  버튼 클릭 때 호출 (브라우저 자동 재생 제한 해제)
   QuizMusic.start() / stop()   재생 · 정지 (부드럽게 페이드)
   QuizMusic.setMuted(bool) / muted()   음소거 (이 브라우저에 기억) */
window.QuizMusic = (() => {
  const KEY = "cjh-quiz-music-muted";
  const BPM = 140;
  const STEP = 60 / BPM / 4;            // 16분음표 길이(초)
  const LOOKAHEAD = 0.12;               // 미리 예약할 시간(초)
  // 코드 진행: C – G – Am – F (한 마디씩)
  const CHORDS = [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]];
  const BASS = [36, 43, 45, 41];
  // 리드 멜로디 (마디별 16칸, null = 쉼)
  const LEAD = [
    [72, null, 76, null, 79, null, 76, 77, 79, null, 84, null, 79, null, 76, null],
    [74, null, 79, null, 83, null, 79, 81, 83, null, 86, null, 83, null, 79, null],
    [76, null, 81, null, 84, null, 81, 83, 84, null, 88, null, 84, null, 81, null],
    [77, null, 81, null, 84, null, 81, 79, 77, null, 76, null, 74, null, 72, 74]
  ];
  let ctx = null, master = null, noise = null, timer = null, step = 0, nextAt = 0, playing = false;
  let isMuted = localStorage.getItem(KEY) === "1";

  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    // 하이햇용 짧은 잡음
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  function tone(t, freq, dur, { type = "square", vol = 0.08, attack = 0.005 } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function kick(t) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + 0.2);
  }
  function hat(t, vol) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise;
    f.type = "highpass"; f.frequency.value = 7000;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f).connect(g).connect(master);
    s.start(t); s.stop(t + 0.06);
  }

  function play(i, t) {
    const bar = Math.floor(i / 16) % 4, s = i % 16;
    if (s % 4 === 0) kick(t);                                       // 4비트 킥
    hat(t, s % 4 === 2 ? 0.09 : 0.035);                              // 오프비트 강조 하이햇
    if (s % 2 === 0) tone(t, hz(BASS[bar] + (s % 8 === 6 ? 12 : 0)), STEP * 1.6, { type: "triangle", vol: 0.22 });   // 통통 튀는 베이스
    if (s === 2 || s === 6 || s === 10 || s === 14)                  // 오프비트 코드 스탭
      CHORDS[bar].forEach((m) => tone(t, hz(m), STEP * 0.9, { type: "sawtooth", vol: 0.025 }));
    const n = LEAD[bar][s];
    if (n != null) tone(t, hz(n), STEP * 1.8, { type: "square", vol: 0.045 });
  }

  function schedule() {
    while (nextAt < ctx.currentTime + LOOKAHEAD) {
      play(step, nextAt);
      step = (step + 1) % 64;
      nextAt += STEP;
    }
  }

  function fade(to, sec) {
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(to, t + sec);
  }

  function unlock() {
    if (ensure() && ctx.state === "suspended") ctx.resume().catch(() => {});
  }

  function start() {
    if (isMuted || playing || !ensure()) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    playing = true;
    step = 0;
    nextAt = ctx.currentTime + 0.06;
    fade(0.8, 0.4);
    schedule();
    timer = setInterval(schedule, 25);
  }

  function stop() {
    if (!playing) return;
    playing = false;
    clearInterval(timer); timer = null;
    fade(0, 0.35);
  }

  function setMuted(v) {
    isMuted = !!v;
    localStorage.setItem(KEY, isMuted ? "1" : "0");
    if (isMuted) stop();
  }

  return { unlock, start, stop, setMuted, muted: () => isMuted, playing: () => playing };
})();
