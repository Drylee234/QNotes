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

  // LaTeX maths → HTML (html = true) or plain readable text.
  function math(s, html) {
    let out = "";
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === "\\") {
        const m = s.slice(i).match(/^\\([A-Za-z]+|.)/);
        const name = m ? m[1] : "";
        i += m ? m[0].length : 1;
        if (/^[dt]?frac$/.test(name)) {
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
  const MATH = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\$(?=\S)([^$\n]*?[\\^_][^$\n]*?)(?<=\S)\$/g;

  function render(text) {
    const parts = [];
    let src = String(text ?? "").replace(MATH, (all, d1, d2, i1, i2) => {
      const block = d1 != null || d2 != null;
      parts.push(block ? `<div class="mblock">${math((d1 ?? d2).trim(), true)}</div>` : `<span class="minline">${math((i1 ?? i2).trim(), true)}</span>`);
      return `\u0001${parts.length - 1}\u0001`;
    });
    src = esc(src);
    const inline = (t) => t
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<b>$1</b>")
      .replace(/__(?=\S)(.+?)(?<=\S)__/g, "<b>$1</b>")
      .replace(/(^|[^*\w])\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)/g, "$1<i>$2</i>")
      .replace(/`([^`\n]+)`/g, "<code>$1</code>");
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
    const out = html.join("").replace(/(<div class="aif-gap"><\/div>)+/g, '<div class="aif-gap"></div>')
      .replace(/\u0001(\d+)\u0001/g, (_, n) => parts[n]);
    const t = document.createElement("template");
    t.innerHTML = out;
    return t.content;
  }

  // Readable plain text (Copy, Keep as note).
  function plain(text) {
    return String(text ?? "")
      .replace(MATH, (all, d1, d2, i1, i2) => math((d1 ?? d2 ?? i1 ?? i2).trim(), false))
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
