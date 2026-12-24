// Statusmelding van Stavanto. Gebruik:
// <script src="https://status.stavanto.nl/widget.js" async></script>
// <stavanto-status vorm="knop|zwevend|balk" dienst="website" thema="licht|donker"></stavanto-status>
(() => {
  if (customElements.get('stavanto-status')) return;
  const basis = new URL('.', document.currentScript.src).href;
  let gegevens;
  let gehaaldOp = 0;
  const haal = () => {
    if (!gegevens || Date.now() - gehaaldOp > 60000) {
      gehaaldOp = Date.now();
      gegevens = fetch(basis + 'status.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
      gegevens.catch(() => { gegevens = undefined; });
    }
    return gegevens;
  };
  const ernst = { goed: 0, traag: 1, storing: 2 };
  const kleur = { goed: '#19E68C', traag: '#FFC23D', storing: '#FF6B5E', onbekend: '#A5A3B3' };
  const stijl = `:host{display:inline-block;font:600 15px/1.3 system-ui,sans-serif}:host([hidden]){display:none}
a{display:inline-flex;align-items:center;gap:10px;min-height:44px;padding:0 20px;border-radius:22px 0 22px 22px;background:#EDEAFF;color:#0C0C0E;text-decoration:none;box-sizing:border-box}
a:focus-visible{outline:3px solid #19E68C;outline-offset:2px}
:host([thema=donker]) a{background:#26242F;color:#fff}
i{flex:none;width:11px;height:11px;border-radius:50%;background:var(--k)}
:host([vorm=zwevend]:not([proef])){position:fixed;right:16px;bottom:16px;z-index:9999}
:host([vorm=zwevend]) a{box-shadow:0 8px 28px #0c0c0e33}
:host([vorm=balk]){display:block;width:100%}:host([vorm=balk][hidden]){display:none}
:host([vorm=balk]) a{display:flex;justify-content:center;border-radius:0;width:100%;padding-block:10px;background:#0C0C0E;color:#fff}`;

  customElements.define('stavanto-status', class extends HTMLElement {
    connectedCallback() {
      if (!this.shadowRoot) {
        const s = document.createElement('style');
        s.textContent = stijl;
        this.link = document.createElement('a');
        this.link.href = basis;
        this.link.target = '_blank';
        this.link.rel = 'noopener';
        this.link.append(document.createElement('i'), document.createElement('span'));
        this.attachShadow({ mode: 'open' }).append(s, this.link);
      }
      this.toon();
      this.klok = setInterval(() => this.toon(), 300000);
    }
    disconnectedCallback() { clearInterval(this.klok); }
    async toon() {
      const balk = this.getAttribute('vorm') === 'balk';
      const zet = (status, tekst) => {
        this.link.style.setProperty('--k', kleur[status]);
        this.link.lastChild.textContent = tekst;
        // De balk verschijnt alleen als er iets aan de hand is. In de proefweergave is hij altijd te zien.
        this.hidden = balk && !this.hasAttribute('proef') && !(ernst[status] > 0);
      };
      try {
        const alles = await haal();
        const id = this.getAttribute('dienst');
        const lijst = id ? alles.diensten.filter(d => d.id === id) : alles.diensten;
        if (!lijst.length) return zet('onbekend', 'Status onbekend');
        const ergste = lijst.reduce((a, b) => ernst[b.status] > ernst[a.status] ? b : a);
        const melding = alles.meldingen.find(m => m.open && (!id || m.dienst === id));
        const tekst = ergste.status === 'goed' ? (id ? `${ergste.naam} werkt` : 'Alles werkt')
          : ergste.status === 'traag' ? `${ergste.naam} is traag` : `${ergste.naam} heeft een storing`;
        zet(melding && ergste.status === 'goed' ? 'traag' : ergste.status, melding ? melding.titel : tekst);
      } catch {
        zet('onbekend', 'Status onbekend');
      }
    }
  });
})();
