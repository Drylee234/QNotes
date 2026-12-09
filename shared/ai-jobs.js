// Q-notes — the AI jobs (tidy, summarise, quiz, mnemonics, find topics, …):
// the system text and each job's wording. One copy for the extension
// (background/bg_ai.js imports this) and the phone app (/shared/ai-jobs.js),
// so a job gives the same kind of answer on both.
//   LnAiJobs.SYSTEM, LnAiJobs.TASKS[name] = { maxTokens, prompt(text, extra) }
globalThis.LnAiJobs = (() => {
  "use strict";
  const SYSTEM = "You help a student keep study notes. Answer with the result only — no greeting, no explanation of what you did, no markdown code fences. Keep the student's own wording wherever it is already fine. Never invent facts that are not in what you were given.";

  const TASKS = {
    // A raw highlight off a PDF → a clean, readable note.
    tidy: {
      maxTokens: 1200,
      prompt: (text) =>
        `Rewrite this highlighted text as one clean study note. Fix broken lines, hyphens split across lines and obvious scanning errors. Do not shorten the meaning, do not add anything, do not explain. Return the note only.\n\n---\n${text}`
    },

    // Notes of a topic → a summary note.
    summarise: {
      maxTokens: 1500,
      prompt: (text) =>
        `Here are a student's notes on one topic. Write a short summary of them: 3 to 6 lines, each a single point, no numbering, no heading. Only use what is in the notes.\n\n---\n${text}`
    },

    // A term → a definition note.
    define: {
      maxTokens: 400,
      prompt: (text, extra) =>
        `Define this term as it is used in ${extra || "a university course"}, in one or two plain sentences a student can revise from. Return the definition only, without repeating the term.\n\n---\n${text}`
    },

    // A highlight the user didn't follow → plain words.
    explain: {
      maxTokens: 800,
      prompt: (text) =>
        `Explain this in plain words a first-year student would follow, in at most 4 short lines. Do not add facts beyond what is here.\n\n---\n${text}`
    },

    // Notes → questions to test yourself with.
    quiz: {
      maxTokens: 1500,
      prompt: (text, extra) =>
        `Write ${extra || 5} short test-yourself questions from these notes, one per line, numbered. Each must be answerable from the notes. No answers.\n\n---\n${text}`
    },

    // Ask your own question about a part of the document. `extra` is the
    // question. The words are the only source it is allowed to use.
    ask: {
      maxTokens: 1200,
      prompt: (text, extra) =>
        `Answer this question about the passage below, for a student revising. Use the passage where it helps and add what you know freely, like a helpful classmate. Keep it under 6 lines.\n\nQuestion: ${extra || "What does this mean?"}\n\n--- passage ---\n${text}`
    },

    // Your own question about the open document (or the page you're on).
    // Same rules as "ask"; the Doc ending makes handleAiRun read the document.
    askDoc: {
      maxTokens: 1500,
      prompt: (text, extra) =>
        `Answer this question about the lecture document below, for a student revising. Use the document where it helps (say which page when the pages are marked) and add what you know freely, like a helpful classmate. Keep it under 10 lines.\n\nQuestion: ${extra || "What is this document about?"}\n\n--- document ---\n${text}`
    },

    // The document itself, not the notes taken from it: the notes are an
    // abridged version, so summarising them would summarise a summary.
    summariseDoc: {
      maxTokens: 2000,
      prompt: (text, extra) =>
        `Summarise this part of a lecture document for a student${extra ? ` (${extra})` : ""}. Give the main points as single lines, no numbering, no heading, at most 10 lines. Use only what is here.\n\n---\n${text}`
    },

    // Memory aids for what's there: lists get an acronym or a sentence from
    // their first letters; facts get a short image or story.
    mnemonic: {
      maxTokens: 1200,
      prompt: (text) =>
        `Make memory aids (mnemonics) a student can use to remember these notes for an exam. For each list or group of related points: give an acronym or a short, catchy sentence built from the first letters, then show which letter stands for what. For single facts or definitions: give a vivid one-line image, rhyme or link. Keep it fun and short, at most 5 mnemonics, plain text, no headings.\n\n---\n${text}`
    },
    mnemonicDoc: {
      maxTokens: 1400,
      prompt: (text) =>
        `Make memory aids (mnemonics) a student can use to remember this lecture material for an exam. Pick the lists and facts most worth memorising. For lists: an acronym or a catchy sentence from the first letters, then which letter stands for what. For facts: a vivid one-line image, rhyme or link. At most 6, plain text, no headings.\n\n---\n${text}`
    },

    // Background for something new (owner, 2026-12-09): what it builds on and
    // what the lecture leaves out. The one job told to add outside facts, so
    // each is marked where unsure. From + › Background in the AI chat, or by
    // itself on a newly opened document (Settings › AI help › lnAiBackground, off).
    background: {
      maxTokens: 1500,
      prompt: (text) =>
        `A student is starting this topic. Using their notes below, give background that helps, including things the notes do not mention. Plain text, exactly these three parts:\nBuilds on: 2 to 3 lines on what to know first.\nNot in your notes: 4 to 6 lines, each one related fact, example or real-world use the notes leave out.\nRead next: 2 to 3 search terms or textbook chapter names.\nAdd (check this) after anything you are not sure of.\n\n---\n${text}`
    },
    backgroundDoc: {
      maxTokens: 1500,
      prompt: (text) =>
        `A student is about to study this lecture document. Give background that helps, including things the document does not mention. Plain text, exactly these three parts:\nBuilds on: 2 to 3 lines on what to know first.\nNot in this lecture: 4 to 6 lines, each one related fact, example or real-world use the document leaves out.\nRead next: 2 to 3 search terms or textbook chapter names.\nAdd (check this) after anything you are not sure of.\n\n---\n${text}`
    },

    // The topics a document covers (lecture PDFs often hold several without
    // saying so). Strict format so the panel can offer to make them topics.
    topicsDoc: {
      maxTokens: 900,
      prompt: (text) =>
        `This lecture document may cover several topics without listing them. Identify the separate topics in it, in order. Answer ONLY with lines in this exact form, one per topic, nothing else:\nTopic name | pages\nUse short topic names (2 to 6 words, like a chapter title) and page ranges like 3-7 (use the [Page n] markers). At most 12 topics.\n\n---\n${text}`
    },

    quizDoc: {
      maxTokens: 2000,
      prompt: (text, extra) =>
        `Write ${extra || 5} test-yourself questions a lecturer might ask from this document, one per line, numbered. Each must be answerable from the document. No answers.\n\n---\n${text}`
    },

    // Which course (and topic) does a newly opened document belong to?
    // `extra` is JSON: [{course, topics:[…], documents:[…]}].
    suggestPlace: {
      maxTokens: 40,
      prompt: (text, extra) =>
        `A student just opened a document. Which of their courses does it belong to, and which topic in that course? Use the document's title and the documents already filed in each course. Answer exactly as: Course | Topic — using the names below exactly. If no topic fits, answer: Course | none. If no course fits, answer: none.\n\nCourses:\n${extra}\n\nDocument:\n${text}`
    },

    // Which of our note types does this highlight look like?
    suggestType: {
      maxTokens: 20,
      prompt: (text) =>
        `Which single label fits this text best? Answer with one word from this list and nothing else: header, subtopic, definition, formula, listpoint, important, summary, listhead, plain.\n\n---\n${text}`
    }
  };

  return { SYSTEM, TASKS };
})();
