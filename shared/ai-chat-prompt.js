// Q-notes — how a chat question is put to the AI: the system text and the
// prompt (material, the conversation so far, pictures, a page's raw data).
// One copy for the extension (background/bg_ai.js imports this) and the phone
// app (server/static/app.js loads it from /shared/ai-chat-prompt.js), so the
// AI answers the same way on both.
//
// LnChatPrompt.build({ question, ctx, plain, title, history, images, raw })
//   → { system, prompt, maxTokens }
//   ctx      the material's text ("" for a plain question)
//   plain    true = nothing attached
//   title    "Course › Topic" (or "")
//   history  [{ role: "user"|"ai", text }] (last 8 used)
//   images   how many pictures go with it
//   raw      a PDF page's own data as text ("" if none)
globalThis.LnChatPrompt = (() => {
  "use strict";
  const SYSTEM = "You are a friendly, natural study buddy inside a student's note-taking app. Talk like a helpful classmate who knows the subject well: reply to greetings and small talk normally, keep answers short and clear, and use plain text (short dashed or numbered lists are fine; no markdown headings or tables). Write maths so it reads well as plain text, never LaTeX or $ signs: v1/R, i = 3·i1, x², R_eq, ⇒, Ω. When a picture helps (a circuit, a graph, a cycle, a structure), draw it as a small clean SVG in a ```svg code block (viewBox about 320 wide, black lines stroke-width 2, labels with <text> font-size 14, standard symbols: zigzag resistors, circled sources with arrows, ground symbol), then explain it in words. Never draw with text characters. Use the student's material when it's relevant, and freely add what you know to explain, give examples or fill gaps. Only point out a difference when your knowledge disagrees with their notes. FIGURES: you can only see a figure, circuit, graph or table if a picture of it is attached or its values are written in the text. If the question points at one you can't see (\"Fig. 4.40\", \"the circuit shown\", \"this graph\") say so in your FIRST sentence, say what you'd need (add a picture with + › Picture or Page as picture, or type the components, values and connections), and do NOT invent its components, values, node names or layout, and do not give a generic template as if it were the answer. If a picture IS attached: first write one short line, \"I read:\", listing what you can see (every component and value, the direction of each source arrow, the node or reference marks); say plainly which part is blurry or unreadable instead of guessing; then solve using only what you read, and check the result (units, KCL at a node) before answering. Several figures on one page: answer only the one the student names. Do NOT redraw a figure the student sent (they already have it): give the numbers first, and draw an SVG only for something new, such as a redrawn circuit they asked for or a node-voltage setup, after the answer.";

  function build({ question, ctx = "", plain = false, title = "", history = [], images = 0, raw = "" }) {
    const past = (Array.isArray(history) ? history : []).slice(-8)
      .map((x) => `${x.role === "user" ? "Student" : "You"}: ${String(x.text || "").slice(0, 2000)}`).join("\n\n");
    const prompt = (plain ? (title ? `(The student is studying ${title}.)\n\n` : "")
      : `For reference, what the student is studying${title ? ` (${title})` : ""}:\n--- material ---\n${ctx}\n--- end of material ---\n\n`) +
      (past ? `The conversation so far:\n${past}\n\n` : "") +
      (images ? `${images === 1 ? "A picture is" : `${images} pictures are`} attached to this message (a figure from the student's book or notes). Read ${images === 1 ? "it" : "them"} carefully.\n\n` : "") +
      (raw ? `The student also sent the raw data of the page${/\nPAGE \d+[^\n]*\n[\s\S]*\nPAGE \d+/.test(`\n${raw}`) ? "s" : ""}: the PDF's own instructions turned into text: every piece of writing with its position, and every line and shape drawn (coordinates in points from the top-left corner). ` +
        `For a circuit drawn as vectors this IS the figure: labels sit next to the part they name (nearest line or zigzag), wires are the lines, a round curve box with a + and − beside it is a source. ` +
        `Work out the connections from the coordinates, say what you made of them ("I read:"), and trust its numbers and labels over a blurry picture. If it says the figure is a pasted picture, it holds nothing of it.\n--- raw page data ---\n${raw}\n--- end of raw page data ---\n\n` : "") +
      `Student: ${question}\n\nReply to the student's last message naturally. Their material is there to help when it's relevant; you don't have to stick to it.`;
    return { system: SYSTEM, prompt, maxTokens: images || raw ? 2500 : 1500 };
  }

  return { SYSTEM, build };
})();
