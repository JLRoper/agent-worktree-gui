// The page the wave press gate measures: the real lane, the real route, no panel around it.
//
// WHY A PAGE MODULE. tools/verify-wave-open-press.mjs serves this string from its own in-process server, with the
// repo's own public/ files and the real routes/waves.js behind /api/waves*. The page is deliberately thin: it draws
// the lane the tab draws from the SAME GET /api/waves answer, and it mirrors the one listener public/assistant.js
// installs - the `wtgui:wave-opened` notice forces a re-read and a repaint from the server. That is the half a
// browser has to prove; everything the press does is the module's own code, loaded unmodified.
export const OPEN_WAVE_PAGE = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>the wave press sentence</title>
  <link rel="stylesheet" href="/assets/base.css" />
  <link rel="stylesheet" href="/assets/chrome.css" />
  <link rel="stylesheet" href="/assets/board-table.css" />
  <link rel="stylesheet" href="/assets/initiatives.css" />
  <style>
    body { margin: 0; background: #0f1115; }
    #as-initiatives { display: block; padding: 18px; }
    #as-initiatives section { display: block; margin-bottom: 20px; }
  </style>
</head>
<body>
  <div id="as-initiatives">
    <section id="init_open"></section>
    <section id="init_shut"></section>
  </div>
  <script src="/assets/core/wave-fold.js"></script>
  <script src="/assets/core/waves-lane.js"></script>
  <script>
    (() => {
      window.__ready = false;
      window.__reads = 0;
      window.__repaints = 0;
      window.__posted = null;
      window.__lastNotice = null;
      const realFetch = window.fetch.bind(window);
      // THE PRESS IS THE MODULE'S OWN fetch, so this wrapper only records what it sent - it never answers for it.
      window.fetch = (url, opts) => {
        try {
          if (String(url).indexOf("/api/waves/open") >= 0 && opts && opts.body) window.__posted = JSON.parse(String(opts.body));
        } catch (err) {
          window.__posted = { error: String((err && err.message) || err) };
        }
        return realFetch(url, opts);
      };
      const lane = globalThis.wtWavesLane;
      const paint = async (id) => {
        window.__reads += 1;
        const answer = await realFetch("/api/waves?initiative=" + encodeURIComponent(id));
        const doc = await answer.json();
        const host = document.getElementById(id);
        host.innerHTML = lane.laneHtml(
          { id, waves: Array.isArray(doc.waves) ? doc.waves : [], waveCurrentId: null },
          doc,
          undefined,
          { canWrite: false },
        );
        return doc;
      };
      // THE LISTENER public/assistant.js OWNS, in the one line it owns: force the read, then draw the server's fold.
      document.addEventListener(lane.WAVE_OPEN_EVENT, async (event) => {
        const detail = event && event.detail ? event.detail : {};
        window.__lastNotice = Object.assign({}, detail);
        try {
          const doc = await paint("init_open");
          await paint("init_shut");
          const wave = (doc.waves || []).find((w) => String(w.id) === String(detail.waveId)) || null;
          window.__lastNotice.laneState = wave ? wave.state : null;
        } catch (err) {
          window.__lastNotice.repaintError = String((err && err.message) || err);
        }
        window.__repaints += 1;
      });
      Promise.all([paint("init_open"), paint("init_shut")]).then(
        () => {
          window.__ready = true;
        },
        (err) => {
          window.__bootError = String((err && err.message) || err);
          window.__ready = true;
        },
      );
    })();
  </script>
</body>
</html>
`;
