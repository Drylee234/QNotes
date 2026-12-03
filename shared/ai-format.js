// Q-notes — makes AI answers readable: the AI often writes maths in LaTeX
// (\( \frac{v_1}{R} \), \[ … \], $$ … $$) and Markdown (### headings, **bold**,
// "* " bullets, ---). Shown raw, that's unreadable, so here it becomes:
//   fractions stacked (numerator over denominator), x² / v₁ as real
//   superscript / subscript, Greek letters and arrows as symbols, \text{}
//   and spacing commands gone, \boxed{} as a framed result; headings bold,
//   bullets as •, --- as a thin line.
// LnAiFormat.render(text) → DocumentFragment (nothing from the answer is run
// as HTML: every character is escaped before any tag is added).
// LnAiFormat.plain(text) → the same, as readable plain text (for Copy and
// "Keep as note"): v1/R_eq, x^2 → x², …
globalThis.LnAiFormat = (() => {
  "use strict";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const SYM = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ",
    iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ",
    phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", approx: "≈",
    equiv: "≡", sim: "∼", propto: "∝", infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", oint: "∮",
    to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐", Longrightarrow: "⟹", Longleftarrow: "⟸",
    longrightarrow: "⟶", leftrightarrow: "↔", Leftrightarrow: "⇔", iff: "⟺", implies: "⟹", uparrow: "↑", downarrow: "↓",
    degree: "°", circ: "°", prime: "′", ldots: "…", cdots: "⋯", dots: "…", angle: "∠", perp: "⊥", parallel: "∥",
    in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨",
    therefore: "∴", because: "∵", hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ", star: "⋆", bullet: "•", checkmark: "✓",
    lt: "<", gt: ">", sin: "sin", cos: "cos", tan: "tan", log: "log", ln: "ln", exp: "exp", lim: "lim", max: "max", min: "min",
  };
  const SPACE = { ",": " ", ";": " ", ":": " ", "!": "", " ": " ", quad: "  ", qquad: "   " };
  const WORD = /^(text|mathrm|mathbf|mathit|mathsf|textbf|textit|operatorname|mbox|textrm|mathbb|mathcal|boldsymbol|bm)$/;
  const DROP = /^(left|right|big|Big|bigg|Bigg|displaystyle|textstyle|limits|nolimits)$/;

  // Read "{…}" (balanced) or a single token at s[i]; returns [content, nextIndex].
  function group(s, i) {
    while (s[i] === " ") i++;
    if (s[i] === "{") {
      let d = 0, j = i;
      for (; j < s.length; j++) { if (s[j] === "{") d++; else if (s[j] === "}" && --d === 0) break; }
      return [s.slice(i + 1, j), j + 1];
    }
    if (s[i] === "\\") { const m = s.slice(i).match(/^\\([A-Za-z]+|.)/); return [m ? m[0] : "\\", i + (m ? m[0].length : 1)]; }
    return [s[i] ?? "", i + 1];
  }

  // Split on a separator ("&" or "\\\\") that is not inside {…} or a nested \begin…\end.
  function splitTop(body, sep) {
    const out = []; let cur = "", d = 0, b = 0;
    for (let i = 0; i < body.length;) {
      if (body.startsWith("\\begin", i)) { d++; cur += "\\begin"; i += 6; continue; }
      if (body.startsWith("\\end", i)) { d--; cur += "\\end"; i += 4; continue; }
      if (sep === "&" && body[i] === "\\" && body[i + 1] === "&") { cur += "\\&"; i += 2; continue; }
      if (sep === "\\\\" && body[i] === "\\" && body[i + 1] === "\\" && !d && !b) {
        out.push(cur); cur = ""; i += 2;
        const sk = body.slice(i).match(/^\s*\[[^\]]*\]/); if (sk) i += sk[0].length;   // \\[2pt]
        continue;
      }
      if (body[i] === "{") b++; else if (body[i] === "}") b--;
      if (sep === "&" && body[i] === "&" && !d && !b) { out.push(cur); cur = ""; i++; continue; }
      cur += body[i]; i++;
    }
    out.push(cur);
    return out;
  }
  const MATRIX = { matrix: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], smallmatrix: ["", ""] };
  const ALIGNED = /^(aligned|align|alignat|alignedat|gather|gathered|split|eqnarray|equation|multline|flalign)\*?$/;

  // \begin{env} … \end{env}: a matrix, a column of aligned equations, cases or an array.
  function environment(env, body, html) {
    const kind = env.replace(/\*$/, "");
    if (/^array$/.test(kind)) body = body.replace(/^\s*\{[^}]*\}/, "");           // {cc|c} column spec
    if (kind === "alignat" || kind === "alignedat") body = body.replace(/^\s*\{\d+\}/, "");
    const rows = splitTop(body, "\\\\").map((r) => r.trim()).filter((r, i, a) => r || i < a.length - 1);
    if (rows.length && !rows[rows.length - 1]) rows.pop();
    if (kind in MATRIX || kind === "array") {
      const [l, r] = MATRIX[kind] || ["", ""];
      const grid = rows.map((row) => splitTop(row, "&").map((c) => math(c.trim(), html)));
      const cols = Math.max(1, ...grid.map((g) => g.length));
      if (html) {
        return `<span class="mmat mmat-${l ? ({ "(": "p", "[": "b", "{": "c", "|": "v", "‖": "v" }[l]) : "n"}"><span class="mmat-g" style="grid-template-columns:repeat(${cols},auto)">` +
          grid.map((g) => Array.from({ length: cols }, (_, i) => `<span>${g[i] ?? ""}</span>`).join("")).join("") + "</span></span>";
      }
      const w = Array.from({ length: cols }, (_, i) => Math.max(...grid.map((g) => (g[i] ?? "").length)));
      return "\n" + grid.map((g) => `${l}${l ? " " : ""}${Array.from({ length: cols }, (_, i) => (g[i] ?? "").padStart(w[i])).join("  ")}${r ? " " : ""}${r}`).join("\n") + "\n";
    }
    const lines = rows.map((row) => splitTop(row, "&").map((c) => math(c, html)).join(html ? " " : ""));
    if (kind === "cases") {
      return html ? `<span class="mcases"><span class="mcases-b">{</span><span class="malign">${lines.map((x) => `<span class="mline">${x.replace(/ {2,}/g, "   ")}</span>`).join("")}</span></span>`
        : "\n" + lines.map((x) => "{ " + x.trim()).join("\n") + "\n";
    }
    if (ALIGNED.test(env)) {
      return html ? `<span class="malign">${lines.map((x) => `<span class="mline">${x}</span>`).join("")}</span>` : "\n" + lines.map((x) => x.trim()).join("\n") + "\n";
    }
    return html ? lines.join("<br>") : lines.join("\n");   // an environment we don't know: its lines
  }
  const ENV_NAME = "matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|smallmatrix|array|cases|aligned|alignedat|align\\*?|alignat\\*?|flalign\\*?|gather\\*?|gathered|split|equation\\*?|multline\\*?|eqnarray\\*?";

  // LaTeX maths → HTML (html = true) or plain readable text.
  function math(s, html) {
    let out = "";
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === "\\") {
        const m = s.slice(i).match(/^\\([A-Za-z]+|.)/);
        const name = m ? m[1] : "";
        i += m ? m[0].length : 1;
        if (name === "begin") {
          const [env, j] = group(s, i);
          const end = s.indexOf(`\\end{${env}}`, j);
          if (end > -1) {
            out += environment(env, s.slice(j, end), html);
            i = end + `\\end{${env}}`.length;
            continue;
          }
        } else if (name === "end") { i = group(s, i)[1]; }
        else if (/^[dt]?frac$/.test(name)) {
          const [a, j] = group(s, i); const [b, k] = group(s, j); i = k;
          const A = math(a, html), B = math(b, html);
          if (html) out += `<span class="mf" data-plain="${esc(lin(math(a, false)))}/${esc(lin(math(b, false)))}"><span class="mf-n">${A}</span><span class="mf-d">${B}</span></span>`;
          else out += `${lin(A)}/${lin(B)}`;
        } else if (name === "sqrt") {
          const [a, j] = group(s, i); i = j;
          out += html ? `√<span class="msq">${math(a, html)}</span>` : `√(${math(a, html)})`;
        } else if (name === "boxed") {
          const [a, j] = group(s, i); i = j;
          out += html ? `<span class="mbox">${math(a, html)}</span>` : `[ ${math(a, html)} ]`;
        } else if (WORD.test(name)) {
          const [a, j] = group(s, i); i = j;
          out += math(a, html);
        } else if (name === "overline" || name === "bar" || name === "vec" || name === "hat" || name === "dot") {
          const [a, j] = group(s, i); i = j;
          const inner = math(a, html);
          out += name === "vec" ? inner + "⃗" : name === "hat" ? inner + "̂" : name === "dot" ? inner + "̇" : html ? `<span style="text-decoration:overline">${inner}</span>` : inner + "̄";
        } else if (DROP.test(name)) { /* sizing words: nothing to show */ }
        else if (name in SPACE) out += SPACE[name];
        else if (name in SYM) out += (/^[a-z]{2,}$/.test(SYM[name]) && /\w$/.test(out) ? " " : "") + SYM[name];
        else if (/^[{}%$&#_|]$/.test(name)) out += html ? esc(name) : name;
        else if (name === "\\") out += html ? "<br>" : "\n";
        else out += name;                                   // unknown command: its name
      } else if (c === "_" || c === "^") {
        const [a, j] = group(s, i + 1); i = j;
        if (c === "^" && /^\\(circ|degree)$/.test(a)) { out += "°"; continue; }
        if (c === "^" && /^\\prime$/.test(a)) { out += "′"; continue; }
        const inner = math(a, html);
        out += html ? `<${c === "_" ? "sub" : "sup"}>${inner}</${c === "_" ? "sub" : "sup"}>` : (c === "^" ? sup(inner) : sub(inner));
      } else if (c === "{" || c === "}") { i++; }
      else if (c === "~") { out += " "; i++; }
      else { out += html ? esc(c) : c; i++; }
    }
    return out.replace(/ {2,}(?=[^ ])/g, (m) => (m.length > 2 ? "   " : "  "));
  }
  const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ" };
  const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎" };
  const sup = (t) => ([...t].every((ch) => ch in SUP) ? [...t].map((ch) => SUP[ch]).join("") : `^${t.length > 1 ? `(${t})` : t}`);
  const sub = (t) => ([...t].every((ch) => ch in SUB) ? [...t].map((ch) => SUB[ch]).join("") : `_${t.length > 1 ? `(${t})` : t}`);
  const lin = (t) => (/^[^\s+\-−=×·/]+$/u.test(t) ? t : `(${t})`);   // brackets only around sums like a+b

  // Maths out first (\[…\], $$…$$, \(…\), $…$ with a \ ^ or _ inside), so
  // the Markdown pass can't touch it; it goes back in at the end.
  // A bare \begin{aligned}…\end{aligned} (models often forget the \[ \]) counts as display maths.
  const MATH = new RegExp(String.raw`\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\$(?=\S)([^$\n]*?[\\^_][^$\n]*?)(?<=\S)\$|\\begin\{(${ENV_NAME})\}[\s\S]+?\\end\{\5\}`, "g");

  // Drawings: a ```svg block becomes a real picture (shown as an image, so
  // nothing in it can run); other ``` blocks and text-art (lines of | + - ─)
  // keep a fixed-width font so the lines line up.
  const FENCE = /```([\w-]*)[ \t]*\n([\s\S]*?)```/g;
  const ARTY = (l) => /[|+│─┌┐└┘├┤┬┴┼╭╮╯╰═║]/.test(l) && (/\S\s{3,}\S/.test(l) || /[-─=]{3,}|^\s*[|│+]/.test(l));
  function svgImg(code) {
    const svg = code.trim();
    if (!/^<svg[\s>]/i.test(svg) || /<script|on\w+\s*=|<foreignObject|href\s*=\s*["']\s*(javascript|https?:)/i.test(svg)) return null;
    const withNs = /xmlns=/.test(svg) ? svg : svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return `<div class="aif-svg"><img alt="Diagram drawn by the AI" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}"></div>`;
  }
  function render(text) {
    const parts = [];
    const pre = (code) => `<pre class="aif-pre">${esc(code.replace(/\s+$/, ""))}</pre>`;
    let raw = String(text ?? "").replace(FENCE, (all, lang, code) => {
      parts.push((/svg|xml|html/i.test(lang) || /^\s*<svg/i.test(code)) && svgImg(code) || pre(code));
      return `\n\u0001${parts.length - 1}\u0001\n`;
    });
    const mathPass = (t) => t.replace(MATH, (all, d1, d2, i1, i2, env) => {
      const block = d1 != null || d2 != null || env != null;
      const tex = (env != null ? all : (d1 ?? d2 ?? i1 ?? i2)).trim();
      parts.push(block ? `<div class="mblock">${math(tex, true)}</div>` : `<span class="minline">${math(tex, true)}</span>`);
      return `\u0001${parts.length - 1}\u0001`;
    });
    const inline = (t) => t
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<b>$1</b>")
      .replace(/__(?=\S)(.+?)(?<=\S)__/g, "<b>$1</b>")
      .replace(/(^|[^*\w])\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)/g, "$1<i>$2</i>")
      .replace(/`([^`\n]+)`/g, "<code>$1</code>");
    // Markdown tables (| a | b | with a |---|---| line under the head) become real tables.
    const TROW = /^\s*\|.*\|\s*$/, TSEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
    const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const pre0 = raw.split("\n"), withTables = [];
    for (let i = 0; i < pre0.length;) {
      if (TROW.test(pre0[i]) && i + 1 < pre0.length && TSEP.test(pre0[i + 1]) && pre0[i + 1].includes("-")) {
        let j = i + 2;
        while (j < pre0.length && TROW.test(pre0[j])) j++;
        const cell = (c) => inline(esc(mathPass(c)));
        parts.push('<div class="aif-tw"><table class="aif-table"><thead><tr>' + cells(pre0[i]).map((c) => `<th>${cell(c)}</th>`).join("") + "</tr></thead><tbody>" +
          pre0.slice(i + 2, j).map((r) => "<tr>" + cells(r).map((c) => `<td>${cell(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table></div>");
        withTables.push(`\u0001${parts.length - 1}\u0001`);
        i = j;
      } else { withTables.push(pre0[i]); i++; }
    }
    raw = withTables.join("\n");
    // Unfenced text-art: 3+ lines in a row that look like a drawing.
    const lines = raw.split("\n"), kept = [];
    for (let i = 0; i < lines.length;) {
      let j = i;
      while (j < lines.length && ARTY(lines[j]) && !lines[j].includes("\u0001")) j++;
      if (j - i >= 3) { parts.push(pre(lines.slice(i, j).join("\n"))); kept.push(`\u0001${parts.length - 1}\u0001`); i = j; }
      else { kept.push(lines[i]); i++; }
    }
    raw = kept.join("\n");
    let src = mathPass(raw);
    src = esc(src);
    const html = [];
    let list = null;
    const closeList = () => { if (list) { html.push(`</${list}>`); list = null; } };
    src.split("\n").forEach((line) => {
      let m;
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { closeList(); html.push('<hr class="aif-hr">'); }
      else if ((m = line.match(/^\s*#{1,6}\s+(.*)$/))) { closeList(); html.push(`<div class="aif-h">${inline(m[1])}</div>`); }
      else if ((m = line.match(/^(\s*)[*•+-]\s+(.*)$/))) {
        if (list !== "ul") { closeList(); html.push('<ul class="aif-ul">'); list = "ul"; }
        html.push(`<li${m[1].length >= 2 ? ' class="aif-in"' : ""}>${inline(m[2])}</li>`);
      } else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)$/))) {
        if (list !== "ol") { closeList(); html.push('<ol class="aif-ol">'); list = "ol"; }
        html.push(`<li value="${m[1]}">${inline(m[2])}</li>`);
      } else if (!line.trim()) { closeList(); html.push('<div class="aif-gap"></div>'); }
      else { closeList(); html.push(`<div class="aif-p">${inline(line)}</div>`); }
    });
    closeList();
    let out = html.join("").replace(/(<div class="aif-gap"><\/div>)+/g, '<div class="aif-gap"></div>')
      .replace(/\u0001(\d+)\u0001/g, (_, n) => parts[n]);
    // A table's cells hold maths placeholders of their own: put those back too.
    for (let k = 0; k < 3 && /\u0001\d+\u0001/.test(out); k++) out = out.replace(/\u0001(\d+)\u0001/g, (_, n) => parts[n]);
    const t = document.createElement("template");
    t.innerHTML = out;
    return t.content;
  }

  // Readable plain text (Copy, Keep as note).
  function plain(text) {
    return String(text ?? "")
      .replace(FENCE, (all, lang, code) => (/^\s*<svg/i.test(code) ? "[diagram]" : code.replace(/\s+$/, "")))
      .replace(MATH, (all, d1, d2, i1, i2, env) => math((env != null ? all : (d1 ?? d2 ?? i1 ?? i2)).trim(), false))
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, "")
      .replace(/^(\s*)[*+]\s+/gm, "$1• ")
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
      .replace(/(^|[^*\w])\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)/g, "$1$2")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return { render, plain };
})();
