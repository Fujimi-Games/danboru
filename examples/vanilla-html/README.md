# Vanilla HTML example (no build tool)

A tiny clicker whose points, bonus round and theme are knobs, with a consent banner and a simulated operator. Everything runs in the browser against `mockTransport`; there is no Metaru server yet, and all data is mock.

Run from the `danboru/` folder so the page can import `../../web/src/danboru.js`:

```bash
python3 -m http.server 8766 --directory sdk
# open http://localhost:8766/examples/vanilla-html/
```

Files: `manifest.js` (what the game exposes), `app.js` (init, register, read knobs, consent), `index.html`.
