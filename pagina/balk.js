// Toont een balk bovenaan een website zodra daar iets stuk is.
// Gebruik: <script src="https://status.stavanto.nl/balk.js" data-site="naam" defer></script>
(() => {
  const script = document.currentScript, status = new URL(script.src).origin, naam = encodeURIComponent(script.dataset.site);
  const kijk = async () => {
    let storingen;
    try {
      const r = await fetch(`https://mijn.stavanto.nl/s/${naam}.json`);
      if (!r.ok) return;
      ({ storingen } = await r.json());
    } catch { return; }
    document.getElementById('stavanto-balk')?.remove();
    if (!storingen.length) return;
    const balk = document.createElement('div'), link = document.createElement('a');
    balk.id = 'stavanto-balk';
    balk.setAttribute('role', 'status');
    balk.style.cssText = 'background:#0C0C0E;color:#fff;font:600 16px/1.4 system-ui,sans-serif;padding:14px 20px;text-align:center';
    link.href = `${status}/${naam}`;
    link.textContent = 'Bekijk de status';
    link.style.cssText = 'color:inherit;text-decoration:underline';
    balk.append(`${storingen.map(s => s.naam).join(' en ')} werkt op dit moment niet. ${storingen[0].tekst} `, link);
    document.body.prepend(balk);
  };
  kijk();
  setInterval(kijk, 60000);
})();
