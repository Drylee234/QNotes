// Q-notes — links to a file in one of the readers, from another install.
//
// A note taken from a file on the computer keeps a link to the reader:
//   chrome-extension://<this extension's id>/pdfreader.html?local=<file id>#page=3
// The id changes when Q-notes is installed again or its folder is moved, and
// then that link leads to a copy that's gone. lnOwnLink(url) gives the same link
// in THIS copy; any other address comes back untouched. The saved note isn't
// changed. If the file isn't here: readers/find-file.js.
globalThis.lnOwnLink = (url) => {
  const m = String(url || "").match(/^[a-z]+-extension:\/\/[^/]+\/((?:pdf|pptx|docx|epub)reader\.html(?:[?#].*)?)$/i);
  const get = globalThis.chrome?.runtime?.getURL;
  return m && get ? chrome.runtime.getURL(m[1]) : url;
};
