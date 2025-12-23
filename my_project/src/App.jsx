import { useEffect, useRef, useState } from "react";
import { GoogleGenerativeAI } from "@google/generative-ai";

export default function App() {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef(null);

  // Update CSS vars for blob position (smoothed)
  useEffect(() => {
    const el = document.documentElement;
    let raf = null;
    let lastX = window.innerWidth * 0.5;
    let lastY = window.innerHeight * 0.5;
    let targetX = lastX;
    let targetY = lastY;

    function onMove(e) {
      const rect = containerRef.current?.getBoundingClientRect();
      // if inside container use local coords, else global
      const clientX = e.clientX;
      const clientY = e.clientY;
      targetX = `${(clientX / window.innerWidth) * 100}%`;
      targetY = `${(clientY / window.innerHeight) * 100}%`;
      // set intensity based on proximity to center
      const dx = Math.abs(clientX - (window.innerWidth / 2));
      const dy = Math.abs(clientY - (window.innerHeight / 2));
      const dist = Math.sqrt(dx*dx + dy*dy);
      const max = Math.sqrt((window.innerWidth/2)**2 + (window.innerHeight/2)**2);
      const intensity = 0.08 + 0.2 * (1 - Math.min(1, dist / max)); // 0.08 - 0.28
      el.style.setProperty("--blob-intensity", String(intensity));
      // set raw values directly (they will be smoothed by RAF)
      el.style.setProperty("--blob-target-x", targetX);
      el.style.setProperty("--blob-target-y", targetY);
      if (!raf) {
        raf = requestAnimationFrame(smoothStep);
      }
    }

    function smoothStep() {
      // read target
      const tx = getComputedStyle(el).getPropertyValue("--blob-target-x") || "50%";
      const ty = getComputedStyle(el).getPropertyValue("--blob-target-y") || "50%";
      // simple lerp on numeric percent values
      function toNumPercent(str) { return parseFloat(str.replace("%","")) || 50; }
      const tnx = toNumPercent(tx), tny = toNumPercent(ty);
      lastX += (tnx - lastX) * 0.18;
      lastY += (tny - lastY) * 0.18;
      el.style.setProperty("--blob-x", `${lastX}%`);
      el.style.setProperty("--blob-y", `${lastY}%`);
      raf = requestAnimationFrame(smoothStep);
      // stop when close
      if (Math.abs(lastX - tnx) < 0.1 && Math.abs(lastY - tny) < 0.1) {
        cancelAnimationFrame(raf);
        raf = null;
      }
    }

    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // parsing helper (robust)
  function parseModelOutput(raw) {
    if (!raw) return null;
    const out = String(raw).trim();
    let cleaned = out.replace(/```json|```/gi, "").trim();
    // try json
    try { const j = JSON.parse(cleaned); return { isAI: typeof j.isAI === "boolean" ? j.isAI : (j.type ? (/ai/i).test(String(j.type)) : false), confidence: Number(j.confidence ?? 0), explanation: j.explanation ?? j.reason ?? "" , raw: out }; } catch {}
    // key:value lines
    const lines = (cleaned||"").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const kv = {};
    for (const line of lines) {
      const m = line.match(/^([A-Za-z ]+):\s*(.+)$/);
      if (m) kv[m[1].toLowerCase()] = m[2];
    }
    if (kv.type || kv.percent || kv.confidence) {
      const typ = kv.type || "";
      const pct = kv.percent ?? kv.confidence ?? "0";
      return { isAI: (/ai/i).test(typ), confidence: Number(String(pct).replace(/[^0-9.]/g,"")), explanation: (kv.explanation ?? kv.reason ?? lines.slice(2).join(" ")) || "", raw: out };
    }
    // fallback: find percentage and ai/human word
    const num = cleaned.match(/(\d{1,3})(?=\s*%)/);
    const aiWord = /(\bAI\b|\bHuman\b)/i.test(cleaned);
    return { isAI: /ai/i.test(cleaned), confidence: num ? Number(num[1]) : 0, explanation: cleaned.length>200? cleaned.slice(0,200)+ "..." : cleaned, raw: out };
  }

  async function analyze() {
    if (!text) return alert("Enter some text!");
    setLoading(true);
    setResult(null);
    try {
      // do NOT commit your key to source control — paste locally
      const ai = new GoogleGenerativeAI("YOUR_API_KEY_HERE");
      const model = ai.getGenerativeModel({ model: "gemini-2.5-flash" });
     const prompt = `You are an expert AI-detection system. Analyze the text below and decide whether it was written by an AI model or a human.

Do the following steps and then OUTPUT only the short result (no backticks, no JSON fences) in this exact format:
Type: AI or Human
Percent: <integer 0-100>   // probability that the text is AI-generated
Confidence: <low|medium|high>  // how confident you are in this percent
Reasons: <comma-separated short bullet reasons, max 6 items>

Also compute and mention (briefly) 3 evidence scores from 0-100 (these help you make the final percent):
- StyleScore (fluency, sentence variety)
- RepetitionScore (repeated phrases, n-gram recycling)
- JargonScore (heavy technical/rare vocabulary)

Use these rules when calculating Percent:
- Start with the average of the three evidence scores.
- If multiple strong indicators (e.g., near-zero personal detail, exact repeated tokens, explicit self-referential phrasing), add up to +15 points.
- If clear human signals (distractors, typos, local references, personal anecdotes), subtract up to -20 points.
Round Percent to nearest integer and clamp to 0–100.

DO NOT output anything else besides the 5 lines below (exactly these labels and order):
Type: ...
Percent: ...
Confidence: ...
Reasons: ...
Evidence: Style=<0-100> Repetition=<0-100> Jargon=<0-100>

Text:
"""${text}"""`;

      const response = await model.generateContent(prompt);
      const output = response.response.text();
      const parsed = parseModelOutput(output);
      const normalized = {
        isAI: parsed && typeof parsed.isAI === "boolean" ? parsed.isAI : !!parsed.isAI,
        confidence: parsed && Number.isFinite(parsed.confidence) ? Math.max(0, Math.min(100, Math.round(parsed.confidence))) : 0,
        explanation: parsed && parsed.explanation ? parsed.explanation : (parsed && parsed.raw ? parsed.raw : "No explanation provided."),
        raw: parsed && parsed.raw ? parsed.raw : String(output)
      };
      setResult(normalized);
    } catch (e) {
      setResult({ isAI: false, confidence: 0, explanation: "Error: " + (e.message || e.toString()), raw: "" });
    }
    setLoading(false);
  }

  return (
    <>
      {/* reactive background */}
      <div className="app-bg" aria-hidden="true">
        <div className="blob" />
        <div className="blob-2" />
      </div>

      <div className="app" ref={containerRef}>
        <h2>AI Checker</h2>

        <textarea
          className="textarea"
          aria-label="Text to analyze"
          placeholder="Paste text to analyze..."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />

        <div className="controls">
          <button className="btn btn-primary" onClick={analyze} disabled={loading}>{loading ? "Checking..." : "Check"}</button>
          <button className="btn btn-ghost" onClick={() => { setText(""); setResult(null); }}>Clear</button>
        </div>

        <div className="result-wrap">
          {result ? (
            <div className={`result-card ${result.isAI ? "ai" : "human"}`} tabIndex={0}>
              <h3>{result.isAI ? "🔴 AI-Generated" : "🟢 Human-Written"}</h3>

              <div className="confidence">
                <div className="value">{result.confidence}%</div>
                <div className="bar"><div className="fill" style={{ width: `${result.confidence}%`, background: result.isAI ? "linear-gradient(90deg,#ff7b7b,#ff4d4d)" : "linear-gradient(90deg,#6ce9a1,#16a34a)" }} /></div>
              </div>

              <div className="explanation"><strong>Explanation</strong><br />{result.explanation}</div>

              <details style={{ marginTop: 12 }}>
                <summary>Show raw model output</summary>
                <pre className="raw-box">{result.raw}</pre>
              </details>
            </div>
          ) : (
            <div className="result-card" style={{ borderStyle: "dashed", color: "var(--muted)" }}>
              Results will appear here after you click <strong>Check</strong>.
            </div>
          )}
        </div>

        <p className="hint">Tip: move your mouse — the background reacts. For production hide your API key server-side.</p>
      </div>
    </>
  );
}
