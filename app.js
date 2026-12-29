const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const wavBuffers = {};
const otoMap = {};

let notes = [
  { id: 1, midi: 60, step: 0, len: 2, lyric: "あ" },
  { id: 2, midi: 62, step: 2, len: 2, lyric: "い" },
  { id: 3, midi: 64, step: 4, len: 2, lyric: "う" },
  { id: 4, midi: 65, step: 6, len: 2, lyric: "え" },
  { id: 5, midi: 67, step: 8, len: 4, lyric: "お" }
];
let activeSources = [];

const TOP_MIDI = 71;
const ROWS = 24;
const STEP_W = 40;
const ROW_H = 24;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

const keysEl = document.getElementById("keys");
const gridEl = document.getElementById("grid");

for (let r = 0; r < ROWS; r++) {
  const midi = TOP_MIDI - r;
  const name = NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
  const div = document.createElement("div");
  div.className = "key" + (name.includes("#") ? " black" : "");
  div.textContent = name;
  keysEl.appendChild(div);
}

function renderNotes() {
  gridEl.innerHTML = "";
  notes.forEach((n) => {
    const row = TOP_MIDI - n.midi;
    if (row < 0 || row >= ROWS) return;

    const el = document.createElement("div");
    el.className = "note";
    el.style.left = n.step * STEP_W + "px";
    el.style.top = row * ROW_H + "px";
    el.style.width = n.len * STEP_W - 2 + "px";
    el.textContent = n.lyric;

    el.ondblclick = (e) => {
      e.stopPropagation();
      const next = prompt("Enter lyric (e.g. あ, か, a, ka):", n.lyric);
      if (next !== null && next.trim() !== "") {
        n.lyric = next.trim();
        renderNotes();
      }
    };

    el.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      notes = notes.filter((item) => item.id !== n.id);
      renderNotes();
    };

    gridEl.appendChild(el);
  });
}

gridEl.onclick = (e) => {
  const rect = gridEl.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const step = Math.floor(x / STEP_W);
  const row = Math.floor(y / ROW_H);
  const midi = TOP_MIDI - row;
  notes.push({ id: Date.now() + Math.random(), midi, step, len: 2, lyric: "あ" });
  renderNotes();
};

document.getElementById("vbInput").onchange = async (e) => {
  const file = e.target.files.at(0);
  if (!file) return;

  const status = document.getElementById("vbStatus");
  status.textContent = "unzipping voicebank...";

  Object.keys(wavBuffers).forEach((k) => delete wavBuffers[k]);
  Object.keys(otoMap).forEach((k) => delete otoMap[k]);

  try {
    const zip = await JSZip.loadAsync(file);
    let wavCount = 0;
    let otoCount = 0;

    for (const [path, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const baseName = path.split("/").pop().toLowerCase();

      if (baseName.endsWith(".wav")) {
        const arr = await entry.async("arraybuffer");
        try {
          wavBuffers[baseName] = await audioCtx.decodeAudioData(arr);
          wavCount++;
        } catch (err) {}
      } else if (baseName === "oto.ini") {
        const buf = await entry.async("arraybuffer");
        let text = new TextDecoder("utf-8").decode(buf);
        if (text.includes("\uFFFD")) {
          text = new TextDecoder("shift-jis").decode(buf);
        }
        text.split(/\r?\n/).forEach((line) => {
          if (!line.includes("=")) return;
          const eqIdx = line.indexOf("=");
          const wavFile = line.slice(0, eqIdx).split(/[/\\]/).pop();
          const rest = line.slice(eqIdx + 1);
          const parts = rest.split(",");
          const alias = (parts.at(0) || wavFile.replace(/\.wav$/i, "")).trim();
          const offset = parseFloat(parts.at(1)) || 0;
          const preutterance = parseFloat(parts.at(4)) || 0;
          otoMap[alias] = {
            file: wavFile.trim().toLowerCase(),
            offset: offset / 1000,
            preutterance: preutterance / 1000
          };
          otoCount++;
        });
      }
    }

    status.textContent = `loaded ${wavCount} .wavs & ${otoCount} oto aliases from ${file.name}!`;
  } catch (err) {
    status.textContent = "error reading .zip file!";
  }
};

document.getElementById("ustInput").onchange = async (e) => {
  const file = e.target.files.at(0);
  if (!file) return;
  const buf = await file.arrayBuffer();
  let text = new TextDecoder("utf-8").decode(buf);
  if (text.includes("\uFFFD")) text = new TextDecoder("shift-jis").decode(buf);

  const blocks = text.split(/\[#\d+\]/);
  const parsed = [];
  let currentTick = 0;

  blocks.forEach((b) => {
    const lenMatch = b.match(/Length=(\d+)/);
    const lyricMatch = b.match(/Lyric=(.+)/);
    const noteMatch = b.match(/NoteNum=(\d+)/);
    const tempoMatch = b.match(/Tempo=([\d.]+)/);

    if (tempoMatch) {
      document.getElementById("bpmInput").value = Math.round(parseFloat(tempoMatch.at(1)));
    }
    if (lenMatch && lyricMatch && noteMatch) {
      const ticks = parseInt(lenMatch.at(1), 10);
      const lyric = lyricMatch.at(1).trim();
      const midi = parseInt(noteMatch.at(1), 10);

      const steps = Math.max(1, Math.round(ticks / 240));
      if (lyric !== "R" && lyric !== "r") {
        parsed.push({
          id: Math.random(),
          midi,
          step: Math.round(currentTick / 240),
          len: steps,
          lyric
        });
      }
      currentTick += ticks;
    }
  });

  if (parsed.length > 0) {
    notes = parsed;
    renderNotes();
    document.getElementById("ustStatus").textContent = `imported ${parsed.length} notes from ${file.name}!`;
  }
};

function stopPlayback() {
  activeSources.forEach((s) => {
    try {
      s.stop();
    } catch (e) {}
  });
  activeSources = [];
}

document.getElementById("stopBtn").onclick = stopPlayback;
document.getElementById("clearBtn").onclick = () => {
  notes = [];
  renderNotes();
};

document.getElementById("playBtn").onclick = async () => {
  if (audioCtx.state === "suspended") await audioCtx.resume();
  stopPlayback();

  const bpm = parseFloat(document.getElementById("bpmInput").value) || 120;
  const secPerStep = 60 / bpm / 2;
  const now = audioCtx.currentTime + 0.05;

  notes.forEach((n) => {
    const start = now + n.step * secPerStep;
    const dur = n.len * secPerStep;

    const oto = otoMap[n.lyric];
    const wavName = oto ? oto.file : n.lyric.toLowerCase() + ".wav";
    const buffer = wavBuffers[wavName];

    if (buffer) {
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = Math.pow(2, (n.midi - 60) / 12);
      src.connect(audioCtx.destination);
      const offset = oto ? Math.max(0, oto.offset) : 0;
      src.start(start, offset, dur + 0.05);
      activeSources.push(src);
    } else {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 440 * Math.pow(2, (n.midi - 69) / 12);
      gain.gain.setValueAtTime(0.15, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + dur);
      activeSources.push(osc);
    }
  });
};

renderNotes();
